-- 043: The same row security as 042, checked once per request instead of once per row.
--
-- Who may see what does not change. is_admin(), has_permission() and the other
-- checks below give one answer for the whole request, but written directly in a
-- policy they run again for every row (about 2 seconds for a sales employee with
-- 2,000 activities). Inside (SELECT ...) PostgreSQL runs them once.
--
-- "Is this one of my clients or leads?" is likewise answered from one list
-- instead of two look-ups per row. Those lists are read under the policies on
-- clients and leads, which always show an owner their own records.
BEGIN;

ALTER POLICY profiles_select ON public.profiles
  USING ((SELECT public.is_active_user()) OR id = (SELECT auth.uid()));

ALTER POLICY clients_sales_lead_select ON public.clients
  USING ((SELECT public.crm_is_sales_lead()));

ALTER POLICY clients_select ON public.clients
  USING (
    (SELECT public.is_admin())
    OR ((SELECT public.has_permission('client.view_all')) AND is_deleted = false)
    OR ((SELECT public.has_permission('lead.manage')) AND owner_id = (SELECT auth.uid()) AND is_deleted = false)
  );

ALTER POLICY leads_sales_select ON public.leads
  USING (
    (SELECT public.is_admin())
    OR owner_id = (SELECT auth.uid())
    OR (SELECT public.is_department_team_lead('sales'))
  );

ALTER POLICY lead_notes_select ON public.lead_notes
  USING (
    (SELECT public.is_admin())
    OR (SELECT public.is_department_team_lead('sales'))
    OR lead_id IN (SELECT l.id FROM public.leads l WHERE l.owner_id = (SELECT auth.uid()))
  );

ALTER POLICY lead_activities_select ON public.lead_activities
  USING (
    (SELECT public.is_admin())
    OR (SELECT public.is_department_team_lead('sales'))
    OR lead_id IN (SELECT l.id FROM public.leads l WHERE l.owner_id = (SELECT auth.uid()))
  );

ALTER POLICY activities_select ON public.activities
  USING (
    (SELECT public.is_admin())
    OR (SELECT public.crm_is_sales_lead())
    OR (
      (SELECT public.has_permission('lead.manage'))
      AND is_deleted = false
      AND (
        user_id = (SELECT auth.uid())
        OR client_id IN (SELECT c.id FROM public.clients c WHERE c.owner_id = (SELECT auth.uid()) AND NOT c.is_deleted)
        OR lead_id IN (SELECT l.id FROM public.leads l WHERE l.owner_id = (SELECT auth.uid()) AND NOT l.is_deleted)
      )
    )
  );

ALTER POLICY quotations_select ON public.quotations
  USING (
    (SELECT public.is_admin())
    OR (SELECT public.crm_is_sales_lead())
    OR (SELECT public.has_permission('quotation.view'))
    OR ((SELECT public.is_active_user()) AND created_by = (SELECT auth.uid()))
    OR (
      (SELECT public.has_permission('lead.manage'))
      AND client_id IN (SELECT c.id FROM public.clients c WHERE c.owner_id = (SELECT auth.uid()) AND NOT c.is_deleted)
    )
  );

ALTER POLICY handoff_tasks_select ON public.handoff_tasks
  USING (
    (SELECT public.is_admin())
    OR (SELECT public.crm_is_sales_lead())
    OR (
      (SELECT public.has_permission('lead.manage'))
      AND client_id IN (SELECT c.id FROM public.clients c WHERE c.owner_id = (SELECT auth.uid()) AND NOT c.is_deleted)
    )
    OR public.crm_works_handoff(department, assigned_to)
  );

COMMIT;
