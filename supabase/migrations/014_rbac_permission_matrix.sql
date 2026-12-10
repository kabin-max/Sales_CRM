-- ============================================================================
-- Digo Employee Platform - Migration 014: RBAC Permission Matrix Foundation
-- ============================================================================
-- Phase 1 of the company-workflow plan. Additive + idempotent.
--   1. Seeds all new module permissions used by the approved PLAN.md.
--   2. Grants them to the correct departments (Admin is implicit).
--   3. Adds a role-aware permission resolver used by get_my_rbac_context().
-- Leave approval hardening lives in 015_hr_only_leave_enforcement.sql.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. New permission codes (must stay in sync with permissions.ts; a Vitest
--    parity test parses every migration and fails on drift).
-- ---------------------------------------------------------------------------
INSERT INTO public.permissions (code, module, description) VALUES
  -- HR / recruitment / evaluation
  ('leave.comment',          'hr',       'View department leave requests and add a comment'),
  ('hire_request.create',    'hr',       'Submit Employee ID & Email requests to Admin'),
  ('hire_request.manage',    'admin',    'Approve, reject and provision employee hire requests'),
  ('recruitment.manage',     'hr',       'Move applicants through the recruitment pipeline'),
  ('evaluation.write_hr',    'hr',       'Write HR weekly evaluations and feedback for any employee'),
  ('evaluation.write_team',  'hr',       'Team Lead evaluations for own department members'),
  ('evaluation.read_all',    'admin',    'Read all employee evaluations and feedback'),
  ('salary.view_own',        'common',   'View and download own salary statement'),
  ('salary.manage',          'hr',       'Manage employee salary structures'),
  ('payroll.run',            'hr',       'Run and submit monthly payroll'),
  ('payroll.approve',        'admin',    'Approve or hold monthly payroll'),
  ('attendance.manage',      'hr',       'Manage attendance, holidays and leave balance rules'),
  ('lifecycle.manage',       'hr',       'Manage probation, transfers, resignation and offboarding'),
  ('notification.manage',    'admin',    'Manage system notification delivery'),
  -- Marketing projects
  ('project.manage',         'marketing','Create projects and assign marketing employees'),
  ('project_report.write',   'marketing','Submit daily project reports'),
  -- Finance follow-up
  ('invoice_followup.manage','finance',  'Manage overdue invoice follow-up tasks')
ON CONFLICT (code) DO UPDATE SET module = EXCLUDED.module, description = EXCLUDED.description;

-- ---------------------------------------------------------------------------
-- 2. Department grants. Admin is implicit via has_permission() and receives
--    every code from get_my_rbac_context(). Common permissions go to every
--    department. Team-Lead-only permissions are granted by role in section 3.
-- ---------------------------------------------------------------------------
INSERT INTO public.department_permissions (department_id, permission_code)
SELECT d.id, g.code
FROM (VALUES
  -- HR employees (requirement: HR is a department with HR-specific rights)
  ('hr', 'employee.view_directory'), ('hr', 'employee.edit_hr'),
  ('hr', 'email_request.create'), ('hr', 'job_application.manage'),
  ('hr', 'leave.approve'),
  ('hr', 'hire_request.create'), ('hr', 'recruitment.manage'),
  ('hr', 'evaluation.write_hr'), ('hr', 'salary.manage'),
  ('hr', 'payroll.run'), ('hr', 'attendance.manage'),
  ('hr', 'lifecycle.manage'),
  -- Marketing employees
  ('marketing', 'project_report.write'),
  -- Finance employees
  ('finance', 'invoice_followup.manage'), ('finance', 'payroll.run')
) AS g(dept, code)
JOIN public.departments d ON d.code = g.dept
ON CONFLICT (department_id, permission_code) DO NOTHING;

-- Common permissions for every non-admin department
INSERT INTO public.department_permissions (department_id, permission_code)
SELECT d.id, p.code
FROM public.departments d
CROSS JOIN public.permissions p
WHERE p.module = 'common' AND d.code <> 'admin'
ON CONFLICT (department_id, permission_code) DO NOTHING;
-- ---------------------------------------------------------------------------
-- 3. Role-aware permission helper for Team Leads.
--    Server-side RLS must grant TL permissions without requiring an admin to
--    manually grant them per department.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.role_scoped_permissions()
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(array_agg(DISTINCT code), '{}'::text[])
  FROM (
    -- Base department grants
    SELECT dp.permission_code AS code
    FROM public.profiles p
    JOIN public.department_permissions dp ON dp.department_id = p.department_id
    WHERE p.id = auth.uid() AND p.status = 'active'
    UNION
    -- Team Lead additions (never include admin-only approval powers)
    SELECT p.code
    FROM public.profiles me
    CROSS JOIN (VALUES
      ('target.manage'),
      ('leave.comment'),
      ('evaluation.write_team'),
      ('project.manage')
    ) AS p(code)
    WHERE me.id = auth.uid()
      AND me.status = 'active'
      AND me.org_role = 'team_lead'
      AND (
        p.code <> 'project.manage'
        OR me.department_code = 'marketing'
      )
    UNION
    -- Common permissions for every active user
    SELECT perm.code
    FROM public.profiles me
    CROSS JOIN public.permissions perm
    WHERE me.id = auth.uid()
      AND me.status = 'active'
      AND perm.module = 'common'
  ) grants;
$$;

-- Make the core RLS helper role-aware as well. Without this, a Team Lead's
-- role-scoped grants (leave.comment, target.manage, etc.) would work in the
-- frontend RBAC context but not in RLS policies.
CREATE OR REPLACE FUNCTION public.has_permission(p_code text)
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
    WHERE p.id = auth.uid()
      AND p.status = 'active'
      AND (
        d.code = 'admin'
        OR p_code = ANY (public.role_scoped_permissions())
      )
  );
$$;

-- Note: role_scoped_permissions() is defined above; this replacement keeps the
-- same signature/behavior as 006 and only adds role-scoped grants.
-- Update the frontend RBAC context RPC to use role-scoped permissions.
CREATE OR REPLACE FUNCTION public.get_my_rbac_context()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile record;
  v_perms text[];
BEGIN
  SELECT
    p.id, p.email, p.full_name, p.avatar_url, p.status, p.job_title,
    p.manager_id, p.phone, p.joined_on, p.org_role,
    d.id AS department_id, d.code AS department_code,
    d.name AS department_name, d.home_path
  INTO v_profile
  FROM public.profiles p
  JOIN public.departments d ON d.id = p.department_id
  WHERE p.id = auth.uid();

  IF NOT FOUND OR v_profile.status <> 'active' THEN
    RETURN jsonb_build_object('active', false, 'permissions', '[]'::jsonb);
  END IF;

  IF v_profile.department_code = 'admin' OR v_profile.org_role = 'admin' THEN
    SELECT coalesce(array_agg(code ORDER BY code), '{}') INTO v_perms FROM public.permissions;
  ELSE
    v_perms := public.role_scoped_permissions();
  END IF;

  RETURN jsonb_build_object(
    'active', true,
    'profile', to_jsonb(v_profile),
    'permissions', to_jsonb(v_perms)
  );
END;
$$;

-- Defensive: leave approval belongs to HR only. Remove it from any other
-- department that might have received it through an admin override.
DELETE FROM public.department_permissions dp
USING public.departments d
WHERE dp.department_id = d.id
  AND d.code NOT IN ('hr', 'admin')
  AND dp.permission_code = 'leave.approve';