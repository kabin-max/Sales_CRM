-- Migration 032: AI social content generation (CRM ⇄ n8n "CRM Social AI Generate")
--
-- Additive and non-destructive (requires 026 and 031):
--   * social_contents gains ai_status / ai_generation_id (NULL for every
--     existing row, so manually written content keeps today's workflow).
--   * New table social_ai_generations: one row per AI generation request with
--     its result (draft, QC and AI-review outcome, error). Written ONLY by the
--     `social-ai` Edge Function (service role). Browsers may read rows of
--     content they can see, but never the callback token hash.
--   * The social_contents guard trigger now also:
--       - keeps ai_status / ai_generation_id server-only;
--       - locks content while AI generation is running;
--       - voids an AI approval when caption, hashtags, poster, brands or
--         platforms are edited (ai_status → 'stale');
--       - blocks submit-for-review, approval, scheduling and publishing of an
--         AI draft that is not 'ai_approved' (QC failed, AI rejected,
--         generation failed, stale or still generating);
--       - lets the INSERT pass of dm_apply_changeset's INSERT … ON CONFLICT
--         through for rows that already exist (the UPDATE pass that follows
--         applies every check). Previously the insert-only checks rejected
--         ordinary edits of existing content in Supabase mode.
--   * AI approval is not human approval: nothing here sets approved_at.
--
-- Rollback: supabase/rollback/032_social_ai_generation_down.sql

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. social_contents: AI draft state
-- ---------------------------------------------------------------------------

ALTER TABLE public.social_contents
  ADD COLUMN IF NOT EXISTS ai_status text,
  ADD COLUMN IF NOT EXISTS ai_generation_id uuid;

ALTER TABLE public.social_contents DROP CONSTRAINT IF EXISTS social_contents_ai_status_check;
ALTER TABLE public.social_contents ADD CONSTRAINT social_contents_ai_status_check
  CHECK (ai_status IS NULL OR ai_status IN ('requested', 'ai_approved', 'qc_failed', 'ai_rejected', 'generation_failed', 'stale'));

-- ---------------------------------------------------------------------------
-- 2. AI generation requests and results
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.social_ai_generations (
  id uuid PRIMARY KEY,                                  -- = request_id sent to n8n
  content_id uuid NOT NULL REFERENCES public.social_contents(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested', 'ai_approved', 'qc_failed', 'ai_rejected', 'generation_failed')),
  brand text NOT NULL CHECK (brand IN ('HulakZen', 'Digo Solution', 'Digo Academy')),
  brand_key text NOT NULL CHECK (brand_key IN ('hulakzen', 'digo_solution', 'digo_academy')),
  platforms text[] NOT NULL CHECK (cardinality(platforms) BETWEEN 1 AND 2 AND platforms <@ ARRAY['facebook', 'linkedin']::text[]),
  instruction text NOT NULL DEFAULT '' CHECK (length(instruction) <= 2000),
  asset_url text,
  asset_name text,
  -- SHA-256 (hex) of the one-time callback token. Never readable by browsers.
  callback_token_hash text CHECK (callback_token_hash IS NULL OR callback_token_hash ~ '^[0-9a-f]{64}$'),
  requested_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  completed_at timestamptz,
  -- Draft as returned by the automation (never filled in by the CRM).
  post_topic text CHECK (post_topic IS NULL OR length(post_topic) <= 300),
  caption text CHECK (caption IS NULL OR length(caption) <= 5000),
  hashtags text[] NOT NULL DEFAULT '{}',
  poster_headline text CHECK (poster_headline IS NULL OR length(poster_headline) <= 300),
  poster_supporting_text text CHECK (poster_supporting_text IS NULL OR length(poster_supporting_text) <= 1000),
  visual_design_prompt text CHECK (visual_design_prompt IS NULL OR length(visual_design_prompt) <= 4000),
  call_to_action text CHECK (call_to_action IS NULL OR length(call_to_action) <= 500),
  image_alt_text text CHECK (image_alt_text IS NULL OR length(image_alt_text) <= 1000),
  qc_status text,
  qc_reasons text[] NOT NULL DEFAULT '{}',
  review_status text,
  review_reasons text[] NOT NULL DEFAULT '{}',
  review_reason text CHECK (review_reason IS NULL OR length(review_reason) <= 1000),
  error_code text CHECK (error_code IS NULL OR length(error_code) <= 80),
  error_message text CHECK (error_message IS NULL OR length(error_message) <= 1000),
  generated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- "ai_approved" only with a complete draft that passed QC and AI review.
  CONSTRAINT social_ai_generations_approved_complete CHECK (
    status <> 'ai_approved' OR (
      caption IS NOT NULL AND post_topic IS NOT NULL AND poster_headline IS NOT NULL
      AND poster_supporting_text IS NOT NULL AND visual_design_prompt IS NOT NULL
      AND call_to_action IS NOT NULL AND image_alt_text IS NOT NULL AND cardinality(hashtags) > 0
      AND qc_status = 'PASSED' AND review_status = 'APPROVED'
    )
  ),
  CONSTRAINT social_ai_generations_completed CHECK (status = 'requested' OR completed_at IS NOT NULL)
);

-- At most one request in flight per content (the duplicate-request guard).
CREATE UNIQUE INDEX IF NOT EXISTS uq_social_ai_generations_inflight
  ON public.social_ai_generations (content_id) WHERE status = 'requested';
CREATE INDEX IF NOT EXISTS idx_social_ai_generations_content ON public.social_ai_generations (content_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_social_ai_generations_expiry
  ON public.social_ai_generations (expires_at) WHERE status = 'requested';

DROP TRIGGER IF EXISTS trg_updated_at_social_ai_generations ON public.social_ai_generations;
CREATE TRIGGER trg_updated_at_social_ai_generations BEFORE UPDATE ON public.social_ai_generations
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

ALTER TABLE public.social_ai_generations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS social_ai_generations_select ON public.social_ai_generations;
CREATE POLICY social_ai_generations_select ON public.social_ai_generations FOR SELECT TO authenticated
  USING (public.dm_can_view_content(content_id));
-- No INSERT/UPDATE/DELETE policies or grants: only the service role writes.
REVOKE ALL ON public.social_ai_generations FROM anon, authenticated;
-- Column-level read access: everything except callback_token_hash.
GRANT SELECT (id, content_id, status, brand, brand_key, platforms, instruction, asset_url, asset_name,
              requested_by, requested_at, expires_at, completed_at, post_topic, caption, hashtags,
              poster_headline, poster_supporting_text, visual_design_prompt, call_to_action, image_alt_text,
              qc_status, qc_reasons, review_status, review_reasons, review_reason, error_code, error_message,
              generated_at, created_at, updated_at)
  ON public.social_ai_generations TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Guard trigger (031 definition + AI rules)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tg_social_contents_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_is_owner boolean;
  v_is_reviewer boolean;
  v_ok boolean;
BEGIN
  -- The service role (auth.uid() IS NULL) is the publishing / AI service.
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;

  -- dm_apply_changeset upserts with INSERT … ON CONFLICT: the INSERT pass for a
  -- row that already exists is followed by an UPDATE pass with every check.
  IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.social_contents WHERE id = NEW.id) THEN
    RETURN NEW;
  END IF;

  -- AI fields are written only by the AI service.
  IF TG_OP = 'INSERT' THEN
    IF NEW.ai_status IS NOT NULL OR NEW.ai_generation_id IS NOT NULL THEN
      RAISE EXCEPTION 'FORBIDDEN: AI generation results are set only by the AI service.';
    END IF;
  ELSIF (NEW.ai_status, NEW.ai_generation_id) IS DISTINCT FROM (OLD.ai_status, OLD.ai_generation_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: AI generation results are set only by the AI service.';
  END IF;

  IF NEW.status IN ('queued', 'publishing', 'partially_published', 'failed')
     AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN
    RAISE EXCEPTION 'FORBIDDEN: % is set only by the publishing service.', NEW.status;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('queued', 'publishing') THEN
    RAISE EXCEPTION 'FORBIDDEN: This post is being published. Wait for the result before changing it.';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Locked while the automation is generating.
    IF OLD.ai_status = 'requested' AND (
         NEW.status IS DISTINCT FROM OLD.status
      OR (NEW.title, NEW.brand, NEW.brands, NEW.platform, NEW.platforms, NEW.caption, NEW.hashtags,
          NEW.asset_url, NEW.asset_name) IS DISTINCT FROM
         (OLD.title, OLD.brand, OLD.brands, OLD.platform, OLD.platforms, OLD.caption, OLD.hashtags,
          OLD.asset_url, OLD.asset_name)) THEN
      RAISE EXCEPTION 'FORBIDDEN: AI generation is in progress for this content. Wait for the result.';
    END IF;
    -- Editing an AI-approved draft voids the AI approval.
    IF OLD.ai_status = 'ai_approved'
       AND (NEW.brand, NEW.brands, NEW.platform, NEW.platforms, NEW.caption, NEW.hashtags, NEW.asset_url)
           IS DISTINCT FROM
           (OLD.brand, OLD.brands, OLD.platform, OLD.platforms, OLD.caption, OLD.hashtags, OLD.asset_url) THEN
      NEW.ai_status := 'stale';
    END IF;
  END IF;

  -- An AI draft moves towards publication only after passing QC and AI review.
  IF NEW.status IN ('internal_review', 'approved', 'scheduled', 'published')
     AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status)
     AND NEW.ai_status IS NOT NULL AND NEW.ai_status <> 'ai_approved' THEN
    RAISE EXCEPTION 'FORBIDDEN: This AI draft has not passed QC and AI review (%). Generate it again first.', NEW.ai_status;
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

COMMIT;

-- ---------------------------------------------------------------------------
-- Optional sweeper (run once by an operator; needs the cron secret, so it is
-- NOT part of this migration). Requires pg_cron and pg_net:
--
--   SELECT cron.schedule('social-ai-sweep', '*/5 * * * *', $cron$
--     SELECT net.http_post(
--       url := 'https://<project-ref>.supabase.co/functions/v1/social-ai/sweep',
--       headers := jsonb_build_object('x-cron-secret', '<SOCIAL_AI_CRON_SECRET>'),
--       body := '{}'::jsonb);
--   $cron$);
--
-- Without it, expired requests are failed the next time anyone requests a
-- generation (requestGeneration sweeps first).
-- ---------------------------------------------------------------------------
