-- Rollback for migration 032 (AI social content generation).
-- Restores the 031 guard trigger, then drops the AI table and columns.
-- AI drafts already copied into social_contents.caption/hashtags stay.

BEGIN;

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

DROP TABLE IF EXISTS public.social_ai_generations;
ALTER TABLE public.social_contents DROP CONSTRAINT IF EXISTS social_contents_ai_status_check;
ALTER TABLE public.social_contents DROP COLUMN IF EXISTS ai_generation_id;
ALTER TABLE public.social_contents DROP COLUMN IF EXISTS ai_status;

COMMIT;
