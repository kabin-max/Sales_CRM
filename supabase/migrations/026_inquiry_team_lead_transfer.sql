-- 026: Team Lead inquiry assignment and cross-department transfer.
--
-- A Team Lead of an inquiry department (Support, Sales) may:
--   * assign an inquiry to any active member of their own department;
--   * transfer it to the Team Lead of the other inquiry department, with a
--     reason that is stored on the inquiry.
-- Team Leads without inquiry.manage (Sales) see inquiries held by themselves
-- or by members of their own department.

CREATE OR REPLACE FUNCTION public.profile_department_code(p_user uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT d.code
  FROM public.profiles p
  JOIN public.departments d ON d.id = p.department_id
  WHERE p.id = p_user
    AND p.status = 'active';
$$;

-- True when the caller is a Team Lead and p_user is an active member of the
-- caller's own department (the caller included).
CREATE OR REPLACE FUNCTION public.is_my_department_member(p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_user IS NOT NULL
    AND public.current_org_role() = 'team_lead'
    AND public.profile_department_code(p_user) IS NOT NULL
    AND public.profile_department_code(p_user) = public.current_department_code();
$$;

-- True when p_user is the active Team Lead of an inquiry department.
CREATE OR REPLACE FUNCTION public.is_inquiry_team_lead(p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    JOIN public.departments d ON d.id = p.department_id
    WHERE p.id = p_user
      AND p.status = 'active'
      AND p.org_role = 'team_lead'
      AND d.code IN ('support', 'sales')
  );
$$;

DO $$
BEGIN
  IF to_regclass('public.inquiries') IS NOT NULL THEN
    ALTER TABLE public.inquiries
      ADD COLUMN IF NOT EXISTS transfer_reason text,
      ADD COLUMN IF NOT EXISTS transferred_by uuid,
      ADD COLUMN IF NOT EXISTS transferred_by_name text,
      ADD COLUMN IF NOT EXISTS transferred_from_department text,
      ADD COLUMN IF NOT EXISTS transferred_at timestamptz;

    ALTER TABLE public.inquiries DROP CONSTRAINT IF EXISTS inquiries_transfer_reason_len;
    ALTER TABLE public.inquiries
      ADD CONSTRAINT inquiries_transfer_reason_len
      CHECK (transfer_reason IS NULL OR char_length(transfer_reason) <= 500);

    DROP POLICY IF EXISTS inquiries_staff_select ON public.inquiries;
    CREATE POLICY inquiries_staff_select ON public.inquiries
      FOR SELECT TO authenticated
      USING (
        public.is_admin()
        OR public.has_permission('inquiry.manage')
        OR (public.has_permission('inquiry.view_assigned') AND assigned_to = auth.uid())
        OR (public.has_permission('inquiry.view_assigned') AND public.is_my_department_member(assigned_to))
      );

    DROP POLICY IF EXISTS inquiries_staff_update ON public.inquiries;
    CREATE POLICY inquiries_staff_update ON public.inquiries
      FOR UPDATE TO authenticated
      USING (
        public.is_admin()
        OR public.has_permission('inquiry.manage')
        OR (public.has_permission('inquiry.view_assigned') AND assigned_to = auth.uid())
        OR (public.has_permission('inquiry.view_assigned') AND public.is_my_department_member(assigned_to))
      )
      WITH CHECK (
        public.is_admin()
        OR public.has_permission('inquiry.manage')
        OR (public.has_permission('inquiry.view_assigned') AND assigned_to = auth.uid())
        -- Team Lead hands it to someone in their own department.
        OR (public.has_permission('inquiry.view_assigned') AND public.is_my_department_member(assigned_to))
        -- Team Lead transfers it to the other inquiry department's Team Lead, with a reason.
        OR (
          public.current_org_role() = 'team_lead'
          AND public.is_inquiry_team_lead(assigned_to)
          AND coalesce(btrim(transfer_reason), '') <> ''
        )
      );
  END IF;
END $$;
