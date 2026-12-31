-- =============================================================================
-- 044: let marketing employees submit blogs for approval
--
-- 1. The shared blogs table allowed only 'draft' and 'published', so "Submit for
--    Approval" (status 'awaiting_approval') was refused. The public website reads
--    published posts only and is not affected.
-- 2. The CRM saves existing posts with an upsert that does not send author_id, so
--    the 034 INSERT policy refused every edit of an employee's own saved draft.
--    An id that already exists can only be updated; the UPDATE policy decides.
-- 3. Employees cannot change a post that is already live. Without this, submitting
--    an edit would take the live post off the website.
--
-- Deploy after 034. Idempotent.
-- =============================================================================

BEGIN;

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.conname FROM pg_constraint c
    WHERE c.conrelid = 'public.blogs'::regclass AND c.contype = 'c'
      AND c.conkey = ARRAY[(SELECT a.attnum FROM pg_attribute a
                            WHERE a.attrelid = c.conrelid AND a.attname = 'status')]
  LOOP
    EXECUTE format('ALTER TABLE public.blogs DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;
ALTER TABLE public.blogs ADD CONSTRAINT blogs_status_check
  CHECK (status IN ('draft', 'awaiting_approval', 'published'));

DROP POLICY IF EXISTS blogs_staff_insert ON public.blogs;
CREATE POLICY blogs_staff_insert ON public.blogs FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR public.has_permission('blog.publish')
    OR (public.has_permission('blog.write')
        AND (author_id = auth.uid()
             OR EXISTS (SELECT 1 FROM public.blogs x WHERE x.id = blogs.id))));

CREATE OR REPLACE FUNCTION public.tg_blogs_enforce_publish()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() OR public.has_permission('blog.publish') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'published' THEN
    RAISE EXCEPTION 'This post is already live. Ask the Marketing Lead to change it.';
  END IF;
  -- An upsert of an existing post runs an INSERT pass first; the UPDATE pass checks it.
  IF NEW.status = 'published'
     AND NOT (TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.blogs WHERE id = NEW.id)) THEN
    RAISE EXCEPTION 'blog.publish permission is required to publish blog posts';
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
