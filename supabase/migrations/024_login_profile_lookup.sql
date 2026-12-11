-- ============================================================================
-- Digo Sales CRM - Migration 024: Login profile lookup
--
-- Production login resolves an employee's profile from the directory using
-- the Google-verified email. A direct table read cannot do this because RLS
-- on profiles requires an authenticated Supabase session (auth.uid()), which
-- this app does not create during Google sign-in.
--
-- This function:
--   * accepts an email, never a user id
--   * is case-insensitive and ignores surrounding whitespace
--   * returns at most one row for an exact email match
--   * returns only the fields needed to establish a client session
--
-- NOTE: This is a pragmatic bridge for the current client-session model.
-- It is not a replacement for Supabase Auth + RLS on business tables.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.lookup_login_profile(p_email text)
RETURNS TABLE (
  id uuid,
  email text,
  full_name text,
  avatar_url text,
  role text,
  department_id uuid,
  department_code text,
  org_role text,
  status text,
  created_at timestamptz,
  updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.id,
    p.email,
    p.full_name,
    p.avatar_url,
    p.role,
    p.department_id,
    p.department_code,
    p.org_role,
    p.status,
    p.created_at,
    p.updated_at
  FROM public.profiles p
  WHERE lower(trim(p.email)) = lower(trim(p_email))
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.lookup_login_profile(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_login_profile(text) TO anon, authenticated;

COMMENT ON FUNCTION public.lookup_login_profile(text) IS
  'Exact-email login profile lookup for the current client-session auth model. Not an authorization boundary for business data.';