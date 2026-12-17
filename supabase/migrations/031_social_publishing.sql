-- Migration 031: Social media publishing automation (CRM side of the n8n integration)
--
-- Additive and non-destructive:
--   * social_contents gains `brands` / `platforms` (multi-brand, multi-platform
--     posts; backfilled from the existing single brand/platform) and five new
--     status values (rejected, queued, publishing, partially_published, failed).
--     No row is deleted or rewritten other than the backfill.
--   * New table social_publish_targets: one row per content × brand × platform
--     with the platform result (external post id, error, attempts...).
--     Written ONLY by the `social-publish` Edge Function (service role): there
--     are no INSERT/UPDATE/DELETE policies, so a browser can never mark a post
--     as published.
--   * The social_contents guard trigger now also refuses the server-only
--     statuses for every signed-in user (Lead included) and any change while a
--     post is being published.
--   * dm_apply_changeset also saves brands/platforms.
--
-- Rollback: supabase/rollback/031_social_publishing_down.sql (restores the 026
-- definitions; run only after moving rows out of the new statuses).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. social_contents: multi-brand / multi-platform + new statuses
-- ---------------------------------------------------------------------------

-- Nullable on purpose: dm_apply_changeset inserts with jsonb_populate_recordset,
-- so a row from an older client (without these keys) arrives as NULL, which the
-- app reads as "just the primary brand / platform".
ALTER TABLE public.social_contents
  ADD COLUMN IF NOT EXISTS brands text[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS platforms text[] DEFAULT '{}';

UPDATE public.social_contents SET brands = ARRAY[brand] WHERE brands IS NULL OR cardinality(brands) = 0;
UPDATE public.social_contents SET platforms = ARRAY[platform] WHERE platforms IS NULL OR cardinality(platforms) = 0;

ALTER TABLE public.social_contents DROP CONSTRAINT IF EXISTS social_contents_platforms_check;
ALTER TABLE public.social_contents ADD CONSTRAINT social_contents_platforms_check
  CHECK (platforms <@ ARRAY['facebook', 'instagram', 'linkedin', 'x', 'tiktok', 'youtube', 'other']::text[]
         AND cardinality(brands) BETWEEN 0 AND 10);

-- Replace the inline status CHECK from migration 026 (its name is generated).
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.social_contents'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%content_creation%'
  LOOP
    EXECUTE format('ALTER TABLE public.social_contents DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;
ALTER TABLE public.social_contents ADD CONSTRAINT social_contents_status_check
  CHECK (status IN ('idea', 'planned', 'content_creation', 'internal_review', 'changes_requested',
                    'approved', 'rejected', 'scheduled', 'queued', 'publishing', 'published',
                    'partially_published', 'failed'));

-- ---------------------------------------------------------------------------
-- 2. Per brand × platform publishing results
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.social_publish_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_id uuid NOT NULL REFERENCES public.social_contents(id) ON DELETE CASCADE,
  brand text NOT NULL CHECK (brand IN ('HulakZen', 'Digo Solution', 'Digo Academy')),
  platform text NOT NULL CHECK (platform IN ('facebook', 'linkedin')),
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'queued', 'publishing', 'published', 'failed', 'cancelled')),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 120),
  request_id uuid,
  scheduled_for timestamptz,
  external_post_id text CHECK (external_post_id IS NULL OR length(external_post_id) <= 300),
  external_url text CHECK (external_url IS NULL OR external_url ~* '^https://'),
  published_at timestamptz,
  error_message text CHECK (error_message IS NULL OR length(error_message) <= 2000),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 50),
  last_attempt_at timestamptz,
  requested_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- The duplicate guard: one target per content, brand and platform.
  CONSTRAINT social_publish_targets_unique_target UNIQUE (content_id, brand, platform),
  -- "Published" only with a verified platform post id.
  CONSTRAINT social_publish_targets_published_verified
    CHECK (status <> 'published' OR (external_post_id IS NOT NULL AND published_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_social_publish_targets_due
  ON public.social_publish_targets (scheduled_for) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS idx_social_publish_targets_inflight
  ON public.social_publish_targets (last_attempt_at) WHERE status IN ('queued', 'publishing');
CREATE INDEX IF NOT EXISTS idx_social_publish_targets_content ON public.social_publish_targets (content_id);
CREATE INDEX IF NOT EXISTS idx_social_publish_targets_request ON public.social_publish_targets (request_id);

DROP TRIGGER IF EXISTS trg_updated_at_social_publish_targets ON public.social_publish_targets;
CREATE TRIGGER trg_updated_at_social_publish_targets BEFORE UPDATE ON public.social_publish_targets
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

ALTER TABLE public.social_publish_targets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS social_publish_targets_select ON public.social_publish_targets;
CREATE POLICY social_publish_targets_select ON public.social_publish_targets FOR SELECT TO authenticated
  USING (public.dm_can_view_content(content_id));
-- No INSERT/UPDATE/DELETE policies: only the service role (social-publish Edge Function) writes.
REVOKE INSERT, UPDATE, DELETE ON public.social_publish_targets FROM anon, authenticated;
GRANT SELECT ON public.social_publish_targets TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Guard trigger: server-only statuses, rejection, multi-brand fields
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tg_social_contents_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_is_owner boolean;
  v_is_reviewer boolean;
  v_ok boolean;
BEGIN
  -- The service role (auth.uid() IS NULL) is the publishing service.
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;

  IF NEW.status IN ('queued', 'publishing', 'partially_published', 'failed')
     AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN
    RAISE EXCEPTION 'FORBIDDEN: % is set only by the publishing service.', NEW.status;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('queued', 'publishing') THEN
    RAISE EXCEPTION 'FORBIDDEN: This post is being published. Wait for the result before changing it.';
  END IF;

  IF public.dm_is_lead() THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by <> auth.uid() OR NEW.creator_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'FORBIDDEN: Only the Lead Marketer can assign content to other creators.';
    END IF;
    IF NEW.status NOT IN ('idea', 'planned') THEN
      RAISE EXCEPTION 'VALIDATION: New content starts as Idea or Planned.';
    END IF;
    RETURN NEW;
  END IF;

  v_is_owner := OLD.creator_id = auth.uid() OR OLD.created_by = auth.uid();
  v_is_reviewer := OLD.reviewer_id = auth.uid();

  IF NEW.creator_id IS DISTINCT FROM OLD.creator_id OR NEW.reviewer_id IS DISTINCT FROM OLD.reviewer_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the Lead Marketer can change creator or reviewer.';
  END IF;

  IF (NEW.title, NEW.brand, NEW.brands, NEW.platform, NEW.platforms, NEW.caption, NEW.hashtags,
      NEW.asset_url, NEW.asset_name, NEW.project_id, NEW.planned_publish_at)
     IS DISTINCT FROM
     (OLD.title, OLD.brand, OLD.brands, OLD.platform, OLD.platforms, OLD.caption, OLD.hashtags,
      OLD.asset_url, OLD.asset_name, OLD.project_id, OLD.planned_publish_at) THEN
    IF NOT v_is_owner OR OLD.status NOT IN ('idea', 'planned', 'content_creation', 'changes_requested') THEN
      RAISE EXCEPTION 'FORBIDDEN: This content is locked for editing.';
    END IF;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    v_ok := (v_is_owner AND (
         (OLD.status = 'idea' AND NEW.status = 'planned')
      OR (OLD.status = 'planned' AND NEW.status IN ('idea', 'content_creation'))
      OR (OLD.status = 'content_creation' AND NEW.status IN ('planned', 'internal_review'))
      OR (OLD.status = 'changes_requested' AND NEW.status IN ('content_creation', 'internal_review'))
    )) OR (v_is_reviewer AND (
         (OLD.status = 'internal_review' AND NEW.status IN ('approved', 'changes_requested', 'rejected'))
      OR (OLD.status = 'approved' AND NEW.status IN ('scheduled', 'published', 'changes_requested'))
      OR (OLD.status = 'scheduled' AND NEW.status IN ('approved', 'published'))
      OR (OLD.status = 'failed' AND NEW.status IN ('approved', 'published'))
      OR (OLD.status = 'partially_published' AND NEW.status = 'published')
    ));
    IF NOT v_ok THEN
      RAISE EXCEPTION 'FORBIDDEN: Content status change % -> % is not allowed for you.', OLD.status, NEW.status;
    END IF;
  ELSIF (NEW.approved_by, NEW.approved_at, NEW.published_at) IS DISTINCT FROM
        (OLD.approved_by, OLD.approved_at, OLD.published_at) THEN
    RAISE EXCEPTION 'FORBIDDEN: Approval fields change only with a review decision.';
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Changeset apply: also persist brands / platforms
--    (publish_targets in a changeset are ignored: targets are server-written
--    and removed by ON DELETE CASCADE with their content.)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.dm_apply_changeset(p_changes jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_rows jsonb;
BEGIN
  IF NOT public.dm_is_participant() THEN
    RAISE EXCEPTION 'FORBIDDEN: Digital Marketing access required.';
  END IF;

  DELETE FROM public.dm_comments
    WHERE id IN (SELECT (jsonb_array_elements_text(coalesce(p_changes #> '{remove,comments}', '[]')))::uuid);
  DELETE FROM public.dm_activities
    WHERE id IN (SELECT (jsonb_array_elements_text(coalesce(p_changes #> '{remove,activities}', '[]')))::uuid);
  DELETE FROM public.dm_tasks
    WHERE id IN (SELECT (jsonb_array_elements_text(coalesce(p_changes #> '{remove,tasks}', '[]')))::uuid);
  DELETE FROM public.social_contents
    WHERE id IN (SELECT (jsonb_array_elements_text(coalesce(p_changes #> '{remove,contents}', '[]')))::uuid);
  DELETE FROM public.dm_projects
    WHERE id IN (SELECT (jsonb_array_elements_text(coalesce(p_changes #> '{remove,projects}', '[]')))::uuid);

  v_rows := coalesce(p_changes #> '{upsert,projects}', '[]');
  INSERT INTO public.dm_projects AS t
    SELECT * FROM jsonb_populate_recordset(NULL::public.dm_projects, v_rows)
  ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name, description = EXCLUDED.description, owner_id = EXCLUDED.owner_id,
    member_ids = EXCLUDED.member_ids, status = EXCLUDED.status, priority = EXCLUDED.priority,
    start_date = EXCLUDED.start_date, due_date = EXCLUDED.due_date,
    task_seq = GREATEST(t.task_seq, EXCLUDED.task_seq);

  v_rows := coalesce(p_changes #> '{upsert,tasks}', '[]');
  INSERT INTO public.dm_tasks AS t
    SELECT * FROM jsonb_populate_recordset(NULL::public.dm_tasks, v_rows)
  ON CONFLICT (id) DO UPDATE SET
    title = EXCLUDED.title, description = EXCLUDED.description, assignee_id = EXCLUDED.assignee_id,
    priority = EXCLUDED.priority, status = EXCLUDED.status, progress = EXCLUDED.progress,
    start_date = EXCLUDED.start_date, due_date = EXCLUDED.due_date, attachments = EXCLUDED.attachments,
    submitted_at = EXCLUDED.submitted_at, completed_at = EXCLUDED.completed_at,
    reviewed_by = EXCLUDED.reviewed_by, review_note = EXCLUDED.review_note;

  v_rows := coalesce(p_changes #> '{upsert,contents}', '[]');
  INSERT INTO public.social_contents AS t
    SELECT * FROM jsonb_populate_recordset(NULL::public.social_contents, v_rows)
  ON CONFLICT (id) DO UPDATE SET
    title = EXCLUDED.title, brand = EXCLUDED.brand, brands = EXCLUDED.brands,
    platform = EXCLUDED.platform, platforms = EXCLUDED.platforms,
    caption = EXCLUDED.caption, hashtags = EXCLUDED.hashtags, asset_url = EXCLUDED.asset_url,
    asset_name = EXCLUDED.asset_name, project_id = EXCLUDED.project_id, creator_id = EXCLUDED.creator_id,
    reviewer_id = EXCLUDED.reviewer_id, planned_publish_at = EXCLUDED.planned_publish_at,
    status = EXCLUDED.status, approved_by = EXCLUDED.approved_by, approved_at = EXCLUDED.approved_at,
    review_note = EXCLUDED.review_note, published_at = EXCLUDED.published_at,
    published_url = EXCLUDED.published_url;

  v_rows := coalesce(p_changes #> '{upsert,comments}', '[]');
  INSERT INTO public.dm_comments
    SELECT * FROM jsonb_populate_recordset(NULL::public.dm_comments, v_rows)
  ON CONFLICT (id) DO NOTHING;

  v_rows := coalesce(p_changes #> '{upsert,activities}', '[]');
  INSERT INTO public.dm_activities
    SELECT * FROM jsonb_populate_recordset(NULL::public.dm_activities, v_rows)
  ON CONFLICT (id) DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.dm_apply_changeset(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.dm_apply_changeset(jsonb) TO authenticated;

COMMIT;

-- ---------------------------------------------------------------------------
-- Scheduler (run once by an operator, NOT part of this migration because it
-- needs the cron secret). Requires the pg_cron and pg_net extensions:
--
--   SELECT cron.schedule('social-publish-due', '* * * * *', $cron$
--     SELECT net.http_post(
--       url := 'https://<project-ref>.supabase.co/functions/v1/social-publish/run-due',
--       headers := jsonb_build_object('x-cron-secret', '<SOCIAL_PUBLISH_CRON_SECRET>'),
--       body := '{}'::jsonb);
--   $cron$);
-- ---------------------------------------------------------------------------
