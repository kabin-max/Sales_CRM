-- =============================================================================
-- 042: let a lead or reviewer approve content another person created
--
-- dm_apply_changeset saves with INSERT ... ON CONFLICT DO UPDATE. Postgres checks
-- the INSERT policy even when the row already exists, and that policy required
-- created_by = auth.uid(), so approving someone else's post failed with
-- "new row violates row-level security policy for table social_contents".
--
-- The policy now also accepts an id that already exists and that the user can
-- see. Such a row can never be inserted (primary key), only updated, and the
-- UPDATE policy and guard trigger still decide whether that is allowed.
--
-- Deploy after 034. Idempotent.
-- =============================================================================

BEGIN;

DROP POLICY IF EXISTS social_contents_insert ON public.social_contents;
CREATE POLICY social_contents_insert ON public.social_contents FOR INSERT TO authenticated
  WITH CHECK (
    public.dm_is_participant()
    AND (created_by = auth.uid()
         OR EXISTS (SELECT 1 FROM public.social_contents x WHERE x.id = social_contents.id)));

COMMIT;
