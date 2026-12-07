-- ============================================================================
-- Digo Sales CRM - Migration 009: Google OAuth & Company Domain Restriction
-- ============================================================================
-- Additive, idempotent migration enforcing:
--   1. Configurable company allowed_email_domain in public.crm_settings.
--   2. Exact email domain validation helper (public.is_allowed_company_email).
--   3. Google-only + company-domain enforcement in handle_new_auth_user().
--   4. Company-domain validation on user_invitations inserts/updates.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Add allowed_email_domain to crm_settings
-- ---------------------------------------------------------------------------
ALTER TABLE public.crm_settings
  ADD COLUMN IF NOT EXISTS allowed_email_domain text NOT NULL DEFAULT 'digosolution.com';

UPDATE public.crm_settings
SET allowed_email_domain = coalesce(nullif(trim(allowed_email_domain), ''), 'digosolution.com')
WHERE id = 1;

-- ---------------------------------------------------------------------------
-- 2. Exact Company Email Domain Check Helper
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_allowed_company_email(p_email text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_norm text;
  v_local text;
  v_domain text;
  v_allowed_raw text;
BEGIN
  v_norm := lower(trim(coalesce(p_email, '')));
  IF v_norm = '' OR v_norm ~ '\s' THEN
    RETURN false;
  END IF;

  -- Must have exactly one '@' with non-empty local and domain parts
  IF strpos(v_norm, '@') <= 1 OR array_length(string_to_array(v_norm, '@'), 1) <> 2 THEN
    RETURN false;
  END IF;

  v_local := split_part(v_norm, '@', 1);
  v_domain := split_part(v_norm, '@', 2);
  IF v_local = '' OR v_domain = '' THEN
    RETURN false;
  END IF;

  SELECT coalesce(nullif(trim(allowed_email_domain), ''), 'digosolution.com')
  INTO v_allowed_raw
  FROM public.crm_settings
  WHERE id = 1;

  IF v_allowed_raw IS NULL OR trim(v_allowed_raw) = '' THEN
    v_allowed_raw := 'digosolution.com';
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM regexp_split_to_table(lower(regexp_replace(v_allowed_raw, '[@\s]+', '', 'g')), ',') AS allowed(dom)
    WHERE allowed.dom <> ''
      AND allowed.dom = v_domain
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.is_designated_admin_email(p_email text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_norm text;
  v_local text;
BEGIN
  IF NOT public.is_allowed_company_email(p_email) THEN
    RETURN false;
  END IF;
  v_norm := lower(trim(coalesce(p_email, '')));
  v_local := split_part(v_norm, '@', 1);
  RETURN v_local IN ('admin', 'kabin');
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Update Auth Bootstrap Trigger: Google + Company Domain Enforcement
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

  -- Enforce Google provider when OAuth provider metadata is present
  IF NEW.raw_app_meta_data IS NOT NULL AND (NEW.raw_app_meta_data ? 'provider') THEN
    v_provider := lower(trim(coalesce(NEW.raw_app_meta_data ->> 'provider', '')));
    IF v_provider <> 'google' THEN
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

  -- Match pending invitation if one exists
  SELECT * INTO v_invite
  FROM public.user_invitations
  WHERE lower(trim(email)) = v_email
    AND status = 'pending'
    AND expires_at > now()
  LIMIT 1;

  IF FOUND THEN
    IF v_is_designated_admin THEN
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

  -- Designated admin (admin/kabin) becomes active Admin
  IF v_is_designated_admin THEN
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

-- ---------------------------------------------------------------------------
-- 4. Enforce Company Domain on User Invitations
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_invitations_enforce_company_domain()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.email := lower(trim(coalesce(NEW.email, '')));
  IF NOT public.is_allowed_company_email(NEW.email) THEN
    RAISE EXCEPTION 'DOMAIN_NOT_ALLOWED: Only company domain email addresses can be invited (%).', NEW.email;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_invitations_enforce_company_domain ON public.user_invitations;
CREATE TRIGGER trg_invitations_enforce_company_domain
  BEFORE INSERT OR UPDATE OF email ON public.user_invitations
  FOR EACH ROW EXECUTE FUNCTION public.tg_invitations_enforce_company_domain();

-- ---------------------------------------------------------------------------
-- 5. Promote Designated Company Admin Accounts (admin / kabin @ company domain)
-- ---------------------------------------------------------------------------
UPDATE public.profiles
SET department_id = public.department_id_for_code('admin'),
    role = 'admin',
    updated_at = now()
WHERE public.is_designated_admin_email(email)
  AND (
    role <> 'admin'
    OR department_id IS DISTINCT FROM public.department_id_for_code('admin')
  );
