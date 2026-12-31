-- =============================================================================
-- 046: website inquiries and consultations go to the Sales Team Lead
--
-- The Sales Team Lead sees new (unassigned) inquiries and every consultation and
-- assigns them to Sales employees, who see only their own. Support keeps its
-- access. Deleting stays with the Support Team Lead and Admin.
-- Safe to run more than once.
-- =============================================================================
BEGIN;

INSERT INTO public.department_permissions (department_id, permission_code)
SELECT d.id, g.permission_code
FROM (VALUES
  ('sales', 'consultation.manage')
) AS g(dept_code, permission_code)
JOIN public.departments d ON d.code = g.dept_code
WHERE NOT EXISTS (
  SELECT 1 FROM public.department_permissions p
  WHERE p.department_id = d.id AND p.permission_code = g.permission_code
);

-- The same policies as 034, plus the new-inquiry rule.
DROP POLICY IF EXISTS inquiries_staff_select ON public.inquiries;
CREATE POLICY inquiries_staff_select ON public.inquiries
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (public.has_permission('inquiry.manage') AND public.support_row_is_mine_or_lead(assigned_to, assigned_email))
    OR (public.has_permission('inquiry.view_assigned') AND assigned_to = auth.uid())
    OR (public.has_permission('inquiry.view_assigned') AND public.is_my_department_member(assigned_to))
    -- New website inquiry: a Sales or Support Team Lead hands it out.
    OR (assigned_to IS NULL AND public.is_inquiry_team_lead((SELECT auth.uid())))
    -- Whoever transferred it: without this the database refuses the transfer itself,
    -- because the record leaves the sender's view.
    OR transferred_by = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS inquiries_staff_update ON public.inquiries;
CREATE POLICY inquiries_staff_update ON public.inquiries
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR (public.has_permission('inquiry.manage') AND public.support_row_is_mine_or_lead(assigned_to, assigned_email))
    OR (public.has_permission('inquiry.view_assigned') AND assigned_to = auth.uid())
    OR (public.has_permission('inquiry.view_assigned') AND public.is_my_department_member(assigned_to))
    -- New website inquiry: a Sales or Support Team Lead hands it out.
    OR (assigned_to IS NULL AND public.is_inquiry_team_lead((SELECT auth.uid())))
  )
  WITH CHECK (
    public.is_admin()
    OR (public.has_permission('inquiry.manage') AND public.support_row_is_mine_or_lead(assigned_to, assigned_email))
    OR (public.has_permission('inquiry.view_assigned') AND assigned_to = auth.uid())
    OR (public.has_permission('inquiry.view_assigned') AND public.is_my_department_member(assigned_to))
    -- New website inquiry: a Sales or Support Team Lead hands it out.
    OR (assigned_to IS NULL AND public.is_inquiry_team_lead((SELECT auth.uid())))
    -- Team Lead transfers it to the other inquiry department's Team Lead, with a reason.
    OR (
      public.current_org_role() = 'team_lead'
      AND public.is_inquiry_team_lead(assigned_to)
      AND coalesce(btrim(transfer_reason), '') <> ''
    )
  );

DROP POLICY IF EXISTS consultations_support_delete ON public.consultations;
CREATE POLICY consultations_support_delete ON public.consultations
  FOR DELETE TO authenticated
  USING (
    public.is_admin()
    OR (public.has_permission('consultation.manage') AND public.support_is_lead() AND public.current_department_code() = 'support')
  );

COMMIT;
