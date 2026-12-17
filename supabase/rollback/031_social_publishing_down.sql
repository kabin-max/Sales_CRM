-- Rollback for migration 031 (social publishing).
--
-- Safe order: first make sure no content row uses a status that migration 026
-- does not know, then drop the publishing table and restore the 026 functions.
-- Publishing results (social_publish_targets) are dropped: export them first if
-- you need the history:  COPY public.social_publish_targets TO STDOUT CSV HEADER;

BEGIN;

UPDATE public.social_contents SET status = 'approved'
  WHERE status IN ('queued', 'publishing', 'failed', 'partially_published');
UPDATE public.social_contents SET status = 'changes_requested' WHERE status = 'rejected';

DROP TABLE IF EXISTS public.social_publish_targets;

ALTER TABLE public.social_contents DROP CONSTRAINT IF EXISTS social_contents_status_check;
ALTER TABLE public.social_contents ADD CONSTRAINT social_contents_status_check
  CHECK (status IN ('idea', 'planned', 'content_creation', 'internal_review',
                    'changes_requested', 'approved', 'scheduled', 'published'));
ALTER TABLE public.social_contents DROP CONSTRAINT IF EXISTS social_contents_platforms_check;
ALTER TABLE public.social_contents DROP COLUMN IF EXISTS brands;
ALTER TABLE public.social_contents DROP COLUMN IF EXISTS platforms;

COMMIT;

-- Then re-run sections 3 (tg_social_contents_guard) and 5 (dm_apply_changeset)
-- of supabase/migrations/026_digital_marketing_workspace.sql to restore the
-- previous function bodies.
