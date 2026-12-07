-- ============================================================================
-- Digo Sales CRM - Migration 010: HR Email Provisioning Requests
-- ============================================================================
-- Additive, idempotent migration supporting the HR -> Admin employee email
-- provisioning workflow:
--   1. Permissions for requesting & provisioning employee emails.
--   2. public.email_provisioning_requests table with department sync & audit.
--   3. RLS policies: HR creates & views requests; Admin views, provisions, rejects.
--   4. Update handle_new_auth_user() so admin-provisioned email/password users
--      receive their assigned department and profile fields on creation.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Seed RBAC permissions for Email Provisioning
-- ---------------------------------------------------------------------------
INSERT INTO public.permissions (code, module, description) VALUES
  ('email_request.create',    'hr',    'Submit new hire company email requests to Admin'),
  ('email_provision.manage',  'admin', 'Provision company email accounts and send welcome credentials')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.department_permissions (department_id, permission_code)
SELECT d.id, g.perm
FROM (
  VALUES
    ('hr',    'email_request.create'),
    ('admin', 'email_request.create'),
    ('admin', 'email_provision.manage')
) AS g(dept, perm)
JOIN public.departments d ON d.code = g.dept
ON CONFLICT (department_id, permission_code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. Email Provisioning Requests Table
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.email_provisioning_requests (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name                text NOT NULL CHECK (length(trim(full_name)) > 0),
  requested_company_email  text,
  personal_email           text NOT NULL CHECK (personal_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone                 text,
  job_title             text,
  department_id         uuid NOT NULL REFERENCES public.departments(id) ON DELETE RESTRICT,
  department_code       text NOT NULL DEFAULT 'sales',
  requested_by          uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  notes                 text,
  status                text NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending', 'provisioned', 'rejected', 'cancelled')),
  provisioned_email     text,
  provisioned_user_id   uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  provisioned_by        uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  provisioned_at        timestamptz,
  welcome_email_status  text NOT NULL DEFAULT 'not_sent'
                          CHECK (welcome_email_status IN ('not_sent', 'sent', 'failed')),
  welcome_email_error   text,
  rejection_reason      text,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_prov_req_status_created
  ON public.email_provisioning_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_email_prov_req_requested_by
  ON public.email_provisioning_requests (requested_by);

CREATE INDEX IF NOT EXISTS idx_email_prov_req_department_id
  ON public.email_provisioning_requests (department_id);

-- ---------------------------------------------------------------------------
-- 3. Trigger: Sync department_code, normalize emails, enforce updated_at
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_email_prov_req_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_dept_code text;
BEGIN
  NEW.personal_email := lower(trim(coalesce(NEW.personal_email, '')));
  NEW.full_name := trim(coalesce(NEW.full_name, ''));
  IF NEW.requested_company_email IS NOT NULL THEN
    NEW.requested_company_email := lower(trim(NEW.requested_company_email));
    IF NEW.requested_company_email <> '' AND NOT public.is_allowed_company_email(NEW.requested_company_email) THEN
      RAISE EXCEPTION 'DOMAIN_NOT_ALLOWED: Requested company email must belong to an allowed company domain (%).', NEW.requested_company_email;
    END IF;
  END IF;
  IF NEW.provisioned_email IS NOT NULL THEN
    NEW.provisioned_email := lower(trim(NEW.provisioned_email));
    IF NEW.provisioned_email <> '' AND NOT public.is_allowed_company_email(NEW.provisioned_email) THEN
      RAISE EXCEPTION 'DOMAIN_NOT_ALLOWED: Provisioned email must belong to an allowed company domain (%).', NEW.provisioned_email;
    END IF;
  END IF;

  IF NEW.department_id IS NOT NULL THEN
    SELECT code INTO v_dept_code FROM public.departments WHERE id = NEW.department_id;
    IF v_dept_code IS NULL THEN
      RAISE EXCEPTION 'INVALID_DEPARTMENT: Department % not found.', NEW.department_id;
    END IF;
    NEW.department_code := v_dept_code;
  ELSIF NEW.department_code IS NOT NULL THEN
    NEW.department_id := public.department_id_for_code(NEW.department_code);
  END IF;

  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_email_prov_req_before_write ON public.email_provisioning_requests;
CREATE TRIGGER trg_email_prov_req_before_write
  BEFORE INSERT OR UPDATE ON public.email_provisioning_requests
  FOR EACH ROW EXECUTE FUNCTION public.tg_email_prov_req_before_write();

DROP TRIGGER IF EXISTS trg_audit_email_prov_req ON public.email_provisioning_requests;
CREATE TRIGGER trg_audit_email_prov_req
  AFTER INSERT OR UPDATE OR DELETE ON public.email_provisioning_requests
  FOR EACH ROW EXECUTE FUNCTION public.tg_append_audit_log();

-- ---------------------------------------------------------------------------
-- 4. Row-Level Security
-- ---------------------------------------------------------------------------
ALTER TABLE public.email_provisioning_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS email_prov_req_select ON public.email_provisioning_requests;
CREATE POLICY email_prov_req_select ON public.email_provisioning_requests
  FOR SELECT
  USING (
    public.is_admin()
    OR public.has_permission('employee.manage')
    OR public.has_permission('email_provision.manage')
    OR public.has_permission('email_request.create')
    OR public.has_permission('employee.edit_hr')
  );

DROP POLICY IF EXISTS email_prov_req_insert ON public.email_provisioning_requests;
CREATE POLICY email_prov_req_insert ON public.email_provisioning_requests
  FOR INSERT
  WITH CHECK (
    (
      public.is_admin()
      OR public.has_permission('email_request.create')
      OR public.has_permission('employee.edit_hr')
    )
    AND requested_by = auth.uid()
  );

DROP POLICY IF EXISTS email_prov_req_update ON public.email_provisioning_requests;
CREATE POLICY email_prov_req_update ON public.email_provisioning_requests
  FOR UPDATE
  USING (
    public.is_admin()
    OR public.has_permission('employee.manage')
    OR public.has_permission('email_provision.manage')
    OR (requested_by = auth.uid() AND status = 'pending')
  )
  WITH CHECK (
    public.is_admin()
    OR public.has_permission('employee.manage')
    OR public.has_permission('email_provision.manage')
    OR (requested_by = auth.uid() AND status IN ('pending', 'cancelled'))
  );

DROP POLICY IF EXISTS email_prov_req_delete ON public.email_provisioning_requests;
CREATE POLICY email_prov_req_delete ON public.email_provisioning_requests
  FOR DELETE
  USING (
    public.is_admin()
    OR public.has_permission('employee.manage')
  );

-- ---------------------------------------------------------------------------
-- 5. Update handle_new_auth_user() to support Admin-provisioned accounts
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text;
  v_name text;
  v_avatar text;
  v_provider text;
  v_is_provisioned boolean;
  v_req_dept_code text;
  v_req_dept_id uuid;
  v_job_title text;
  v_phone text;
  v_count bigint;
  v_invite record;
  v_admin_dept uuid;
  v_default_dept uuid;
  v_is_designated_admin boolean;
BEGIN
  v_email := lower(trim(coalesce(NEW.email, '')));
  v_name := coalesce(
    nullif(trim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(NEW.raw_user_meta_data ->> 'name'), ''),
    split_part(v_email, '@', 1)
  );
  v_avatar := NEW.raw_user_meta_data ->> 'avatar_url';
  v_is_provisioned := coalesce((NEW.raw_user_meta_data ->> 'provisioned_by_admin')::boolean, false);

  -- Enforce Google provider for self-service OAuth; allow 'email' provider only for
  -- admin-provisioned company accounts.
  IF NEW.raw_app_meta_data IS NOT NULL AND (NEW.raw_app_meta_data ? 'provider') THEN
    v_provider := lower(trim(coalesce(NEW.raw_app_meta_data ->> 'provider', '')));
    IF v_provider <> 'google' AND NOT (v_provider = 'email' AND v_is_provisioned) THEN
      RAISE EXCEPTION 'GOOGLE_AUTH_REQUIRED: Only Google authentication is permitted.';
    END IF;
  END IF;

  -- Enforce company email domain for every user (including first user)
  IF NOT public.is_allowed_company_email(v_email) THEN
    RAISE EXCEPTION 'DOMAIN_NOT_ALLOWED: Access denied for %. Only company domain Google accounts are permitted.', v_email;
  END IF;

  v_is_designated_admin := public.is_designated_admin_email(v_email);

  LOCK TABLE public.profiles IN SHARE ROW EXCLUSIVE MODE;
  SELECT count(*) INTO v_count FROM public.profiles;

  -- Admin-provisioned account with explicit department_code metadata
  IF v_is_provisioned THEN
    v_req_dept_code := lower(trim(coalesce(NEW.raw_user_meta_data ->> 'department_code', 'sales')));
    IF v_is_designated_admin OR v_count = 0 THEN
      v_req_dept_code := 'admin';
    END IF;
    v_req_dept_id := public.department_id_for_code(v_req_dept_code);
    IF v_req_dept_id IS NULL THEN
      v_req_dept_code := 'sales';
      v_req_dept_id := public.department_id_for_code('sales');
    END IF;
    v_job_title := nullif(trim(NEW.raw_user_meta_data ->> 'job_title'), '');
    v_phone := nullif(trim(NEW.raw_user_meta_data ->> 'phone'), '');

    INSERT INTO public.profiles (
      id, email, full_name, avatar_url, department_id, role,
      job_title, phone, joined_on, status
    )
    VALUES (
      NEW.id,
      v_email,
      v_name,
      v_avatar,
      v_req_dept_id,
      v_req_dept_code,
      v_job_title,
      v_phone,
      current_date,
      'active'
    )
    ON CONFLICT (id) DO UPDATE SET
      department_id = EXCLUDED.department_id,
      role = EXCLUDED.role,
      full_name = EXCLUDED.full_name,
      job_title = coalesce(EXCLUDED.job_title, public.profiles.job_title),
      phone = coalesce(EXCLUDED.phone, public.profiles.phone),
      status = 'active',
      updated_at = now();

    RETURN NEW;
  END IF;

  -- Match pending invitation if one exists
  SELECT * INTO v_invite
  FROM public.user_invitations
  WHERE lower(trim(email)) = v_email
    AND status = 'pending'
    AND expires_at > now()
  LIMIT 1;

  IF FOUND THEN
    IF v_count = 0 OR v_is_designated_admin THEN
      v_admin_dept := public.department_id_for_code('admin');
      INSERT INTO public.profiles (
        id, email, full_name, avatar_url, department_id, role,
        job_title, manager_id, phone, joined_on, status
      )
      VALUES (
        NEW.id,
        v_email,
        coalesce(nullif(trim(v_invite.full_name), ''), v_name),
        v_avatar,
        v_admin_dept,
        'admin',
        v_invite.job_title,
        v_invite.manager_id,
        v_invite.phone,
        v_invite.joined_on,
        'active'
      );
    ELSE
      INSERT INTO public.profiles (
        id, email, full_name, avatar_url, department_id, role,
        job_title, manager_id, phone, joined_on, status
      )
      VALUES (
        NEW.id,
        v_email,
        coalesce(nullif(trim(v_invite.full_name), ''), v_name),
        v_avatar,
        v_invite.department_id,
        v_invite.role,
        v_invite.job_title,
        v_invite.manager_id,
        v_invite.phone,
        v_invite.joined_on,
        'active'
      );
    END IF;

    UPDATE public.user_invitations
    SET status = 'accepted', accepted_at = now()
    WHERE id = v_invite.id;

    RETURN NEW;
  END IF;

  -- First company-domain user or designated admin (admin/kabin) becomes active Admin
  IF v_count = 0 OR v_is_designated_admin THEN
    v_admin_dept := public.department_id_for_code('admin');
    INSERT INTO public.profiles (id, email, full_name, avatar_url, department_id, role, status)
    VALUES (NEW.id, v_email, v_name, v_avatar, v_admin_dept, 'admin', 'active');
    RETURN NEW;
  END IF;

  -- Verified company-domain Google user without prior invite defaults to active sales
  v_default_dept := public.department_id_for_code('sales');
  INSERT INTO public.profiles (id, email, full_name, avatar_url, department_id, role, status)
  VALUES (NEW.id, v_email, v_name, v_avatar, v_default_dept, 'sales', 'active');

  RETURN NEW;
END;
$$;
