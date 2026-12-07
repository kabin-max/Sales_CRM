-- Migration 011: Three-Role Hierarchy (Admin, Team Lead, Employee) & Digo-CMS Assignment Columns

BEGIN;

-- 0. Ensure profiles.department_code exists and stays synchronized with department_id & role
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS department_code text;

UPDATE public.profiles
SET department_code = role
WHERE department_code IS NULL OR department_code <> role;

CREATE OR REPLACE FUNCTION public.tg_sync_role_department()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.department_id IS NULL THEN
      NEW.department_id := public.department_id_for_code(
        public.legacy_role_to_department(coalesce(NEW.department_code, NEW.role))
      );
    END IF;
  ELSIF NEW.department_id IS NOT DISTINCT FROM OLD.department_id THEN
    IF TG_TABLE_NAME = 'profiles' AND NEW.department_code IS DISTINCT FROM OLD.department_code AND NEW.department_code IS NOT NULL THEN
      NEW.department_id := public.department_id_for_code(public.legacy_role_to_department(NEW.department_code));
    ELSIF NEW.role IS DISTINCT FROM OLD.role THEN
      NEW.department_id := public.department_id_for_code(public.legacy_role_to_department(NEW.role));
    END IF;
  END IF;

  SELECT code INTO NEW.role FROM public.departments WHERE id = NEW.department_id;
  IF NEW.role IS NULL THEN
    RAISE EXCEPTION 'Unknown department for % row', TG_TABLE_NAME;
  END IF;

  IF TG_TABLE_NAME = 'profiles' THEN
    NEW.department_code := NEW.role;
  END IF;
  RETURN NEW;
END;
$$;

-- 1. Add org_role to profiles, user_invitations, email_provisioning_requests
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS org_role text NOT NULL DEFAULT 'employee'
  CHECK (org_role IN ('admin', 'team_lead', 'employee'));

UPDATE public.profiles
SET org_role = 'admin'
WHERE lower(role) = 'admin' OR lower(coalesce(department_code, '')) = 'admin';

ALTER TABLE public.user_invitations
  ADD COLUMN IF NOT EXISTS org_role text NOT NULL DEFAULT 'employee'
  CHECK (org_role IN ('admin', 'team_lead', 'employee'));

ALTER TABLE public.email_provisioning_requests
  ADD COLUMN IF NOT EXISTS org_role text NOT NULL DEFAULT 'employee'
  CHECK (org_role IN ('admin', 'team_lead', 'employee'));

-- 2. Add single Team Lead reference per department
ALTER TABLE public.departments
  ADD COLUMN IF NOT EXISTS team_lead_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_team_lead_per_dept
  ON public.profiles (department_code)
  WHERE org_role = 'team_lead' AND status = 'active' AND department_code <> 'admin';

CREATE OR REPLACE FUNCTION public.enforce_department_team_lead_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  NEW.department_code := coalesce(NEW.department_code, NEW.role);
  IF NEW.department_code = 'admin' OR lower(NEW.role) = 'admin' THEN
    NEW.department_code := 'admin';
    NEW.role := 'admin';
    NEW.org_role := 'admin';
    RETURN NEW;
  END IF;

  IF NEW.org_role = 'team_lead' AND NEW.status = 'active' THEN
    UPDATE public.profiles
    SET org_role = 'employee',
        updated_at = now()
    WHERE department_code = NEW.department_code
      AND id <> NEW.id
      AND org_role = 'team_lead';

    UPDATE public.departments
    SET team_lead_id = NEW.id,
        updated_at = now()
    WHERE code = NEW.department_code;

    UPDATE public.profiles
    SET manager_id = NEW.id,
        updated_at = now()
    WHERE department_code = NEW.department_code
      AND id <> NEW.id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_department_team_lead_sync ON public.profiles;
CREATE TRIGGER trg_enforce_department_team_lead_sync
  BEFORE INSERT OR UPDATE OF org_role, department_code, status ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_department_team_lead_sync();

-- 3. Guarded assignment/ownership columns on shared Digo-CMS tables when present
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'blogs') THEN
    ALTER TABLE public.blogs
      ADD COLUMN IF NOT EXISTS author_id uuid,
      ADD COLUMN IF NOT EXISTS author_email text;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'career_applications') THEN
    ALTER TABLE public.career_applications
      ADD COLUMN IF NOT EXISTS assigned_to uuid,
      ADD COLUMN IF NOT EXISTS assigned_email text,
      ADD COLUMN IF NOT EXISTS assigned_name text;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'inquiries') THEN
    ALTER TABLE public.inquiries
      ADD COLUMN IF NOT EXISTS assigned_to uuid,
      ADD COLUMN IF NOT EXISTS assigned_email text,
      ADD COLUMN IF NOT EXISTS assigned_name text;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'consultations') THEN
    ALTER TABLE public.consultations
      ADD COLUMN IF NOT EXISTS assigned_to uuid,
      ADD COLUMN IF NOT EXISTS assigned_email text,
      ADD COLUMN IF NOT EXISTS assigned_name text;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'product_queries') THEN
    ALTER TABLE public.product_queries
      ADD COLUMN IF NOT EXISTS assigned_to uuid,
      ADD COLUMN IF NOT EXISTS assigned_email text,
      ADD COLUMN IF NOT EXISTS assigned_name text;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'support_tickets') THEN
    ALTER TABLE public.support_tickets
      ADD COLUMN IF NOT EXISTS assigned_to uuid,
      ADD COLUMN IF NOT EXISTS assigned_name text;
  END IF;
END $$;

-- 4. SQL helpers for RLS policies
CREATE OR REPLACE FUNCTION public.current_org_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT COALESCE(
    (SELECT org_role FROM public.profiles WHERE id = auth.uid()),
    'employee'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_department_team_lead(dept_code text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND status = 'active'
      AND org_role = 'team_lead'
      AND department_code = dept_code
  );
$$;

-- 5. Keep auth bootstrap synchronized with directory-only login, department_code & org_role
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
  v_req_org_role text;
  v_job_title text;
  v_phone text;
  v_invite record;
  v_admin_dept uuid;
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

  IF NEW.raw_app_meta_data IS NOT NULL AND (NEW.raw_app_meta_data ? 'provider') THEN
    v_provider := lower(trim(coalesce(NEW.raw_app_meta_data ->> 'provider', '')));
    IF v_provider <> 'google' AND NOT (v_provider = 'email' AND v_is_provisioned) THEN
      RAISE EXCEPTION 'GOOGLE_AUTH_REQUIRED: Only Google authentication is permitted.';
    END IF;
  END IF;

  IF NOT public.is_allowed_company_email(v_email) THEN
    RAISE EXCEPTION 'DOMAIN_NOT_ALLOWED: Access denied for %. Only company domain Google accounts are permitted.', v_email;
  END IF;

  v_is_designated_admin := public.is_designated_admin_email(v_email);

  LOCK TABLE public.profiles IN SHARE ROW EXCLUSIVE MODE;

  IF v_is_provisioned THEN
    v_req_dept_code := public.legacy_role_to_department(NEW.raw_user_meta_data ->> 'department_code');
    v_req_org_role := lower(trim(coalesce(NEW.raw_user_meta_data ->> 'org_role', 'employee')));
    IF v_is_designated_admin OR v_req_dept_code = 'admin' OR v_req_org_role = 'admin' THEN
      v_req_dept_code := 'admin';
      v_req_org_role := 'admin';
    ELSIF v_req_org_role NOT IN ('team_lead', 'employee') THEN
      v_req_org_role := 'employee';
    END IF;

    v_req_dept_id := public.department_id_for_code(v_req_dept_code);
    IF v_req_dept_id IS NULL THEN
      v_req_dept_code := 'sales';
      v_req_dept_id := public.department_id_for_code('sales');
    END IF;

    v_job_title := nullif(trim(NEW.raw_user_meta_data ->> 'job_title'), '');
    v_phone := nullif(trim(NEW.raw_user_meta_data ->> 'phone'), '');

    INSERT INTO public.profiles (
      id, email, full_name, avatar_url, department_id, department_code, role, org_role,
      job_title, phone, joined_on, status
    )
    VALUES (
      NEW.id,
      v_email,
      v_name,
      v_avatar,
      v_req_dept_id,
      v_req_dept_code,
      v_req_dept_code,
      v_req_org_role,
      v_job_title,
      v_phone,
      current_date,
      'active'
    )
    ON CONFLICT (id) DO UPDATE SET
      department_id = EXCLUDED.department_id,
      department_code = EXCLUDED.department_code,
      role = EXCLUDED.role,
      org_role = EXCLUDED.org_role,
      full_name = EXCLUDED.full_name,
      job_title = coalesce(EXCLUDED.job_title, public.profiles.job_title),
      phone = coalesce(EXCLUDED.phone, public.profiles.phone),
      status = 'active',
      updated_at = now();

    RETURN NEW;
  END IF;

  SELECT * INTO v_invite
  FROM public.user_invitations
  WHERE lower(trim(email)) = v_email
    AND status = 'pending'
    AND expires_at > now()
  LIMIT 1;

  IF FOUND THEN
    IF v_is_designated_admin OR v_invite.role = 'admin' THEN
      v_admin_dept := public.department_id_for_code('admin');
      INSERT INTO public.profiles (
        id, email, full_name, avatar_url, department_id, department_code, role, org_role,
        job_title, manager_id, phone, joined_on, status
      )
      VALUES (
        NEW.id,
        v_email,
        coalesce(nullif(trim(v_invite.full_name), ''), v_name),
        v_avatar,
        v_admin_dept,
        'admin',
        'admin',
        'admin',
        v_invite.job_title,
        v_invite.manager_id,
        v_invite.phone,
        v_invite.joined_on,
        'active'
      );
    ELSE
      INSERT INTO public.profiles (
        id, email, full_name, avatar_url, department_id, department_code, role, org_role,
        job_title, manager_id, phone, joined_on, status
      )
      VALUES (
        NEW.id,
        v_email,
        coalesce(nullif(trim(v_invite.full_name), ''), v_name),
        v_avatar,
        v_invite.department_id,
        v_invite.role,
        v_invite.role,
        coalesce(v_invite.org_role, 'employee'),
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

  IF v_is_designated_admin THEN
    v_admin_dept := public.department_id_for_code('admin');
    INSERT INTO public.profiles (
      id, email, full_name, avatar_url, department_id, department_code, role, org_role, status
    )
    VALUES (NEW.id, v_email, v_name, v_avatar, v_admin_dept, 'admin', 'admin', 'admin', 'active');
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'EMPLOYEE_NOT_REGISTERED: Access denied. Your email is not registered in /admin/team. Please ask an Administrator to add your account first.';
END;
$$;

COMMIT;
