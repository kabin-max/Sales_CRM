-- ============================================================================
-- Digo Sales CRM - Migration 025: Backfill Sushan Aryal's CRM profile
--
-- Sushan was added through the local /admin/team flow before production
-- login was directory-backed. His Supabase Auth user exists but the CRM
-- profile row was never created, so login failed with EMPLOYEE_NOT_REGISTERED.
--
-- This is idempotent: it only creates the row if the auth user exists and the
-- profile is still missing. It never resets role/department on re-run.
-- ============================================================================

INSERT INTO public.profiles (
  id,
  email,
  full_name,
  department_id,
  department_code,
  role,
  org_role,
  status
)
SELECT
  u.id,
  'sushanaryal@digosolution.com',
  'Sushan Aryal',
  d.id,
  'support',
  'support',
  'employee',
  'active'
FROM auth.users u
JOIN public.departments d ON d.code = 'support'
WHERE lower(trim(u.email)) = 'sushanaryal@digosolution.com'
  AND NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE lower(trim(p.email)) = 'sushanaryal@digosolution.com'
  );

COMMENT ON TABLE public.profiles IS
  'Employee directory. Login reads via lookup_login_profile until Supabase Auth/RLS is fully wired.';