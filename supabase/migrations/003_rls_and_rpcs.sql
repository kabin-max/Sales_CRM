-- ============================================================================
-- Digo Sales CRM - Migration 003: RLS Policies, Auth Bootstrap & Safe RPCs
-- ============================================================================

-- 1. Enable & Force Row-Level Security on Every Table
ALTER TABLE public.crm_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deal_stage_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_progress_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ownership_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- 2. RLS Policies

-- crm_settings
CREATE POLICY settings_select ON public.crm_settings
  FOR SELECT TO authenticated USING (public.is_active_user());
CREATE POLICY settings_admin_update ON public.crm_settings
  FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- profiles: active users can read basic directory names (needed for avatars/duplicate owner labels); only admin mutates roles/status
CREATE POLICY profiles_select ON public.profiles
  FOR SELECT TO authenticated USING (public.is_active_user() OR id = auth.uid());
CREATE POLICY profiles_admin_update ON public.profiles
  FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- user_invitations: Admin only
CREATE POLICY invitations_admin_all ON public.user_invitations
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- clients: Admin sees all (including Trash); Active Sales sees strictly own non-deleted rows
CREATE POLICY clients_select ON public.clients
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (public.is_active_user() AND owner_id = auth.uid() AND is_deleted = false)
  );

CREATE POLICY clients_insert ON public.clients
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (public.is_active_user() AND owner_id = auth.uid() AND is_deleted = false)
  );

CREATE POLICY clients_update ON public.clients
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR (public.is_active_user() AND owner_id = auth.uid() AND is_deleted = false)
  )
  WITH CHECK (
    public.is_admin()
    OR (public.is_active_user() AND owner_id = auth.uid())
  );

-- deals: Admin sees all; Active Sales sees strictly own non-deleted rows
CREATE POLICY deals_select ON public.deals
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (public.is_active_user() AND owner_id = auth.uid() AND is_deleted = false)
  );

CREATE POLICY deals_insert ON public.deals
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (public.is_active_user() AND owner_id = auth.uid() AND is_deleted = false)
  );

CREATE POLICY deals_update ON public.deals
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR (public.is_active_user() AND owner_id = auth.uid() AND is_deleted = false)
  )
  WITH CHECK (
    public.is_admin()
    OR (public.is_active_user() AND owner_id = auth.uid())
  );

-- deal_stage_history: visible if parent deal is visible
CREATE POLICY stage_history_select ON public.deal_stage_history
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (
      public.is_active_user()
      AND EXISTS (
        SELECT 1 FROM public.deals d
        WHERE d.id = deal_stage_history.deal_id AND d.owner_id = auth.uid() AND d.is_deleted = false
      )
    )
  );

-- activities: visible if parent client is owned by rep (preserves complete client timeline after reassignment)
CREATE POLICY activities_select ON public.activities
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (
      public.is_active_user()
      AND is_deleted = false
      AND (
        user_id = auth.uid()
        OR EXISTS (
          SELECT 1 FROM public.clients c
          WHERE c.id = activities.client_id AND c.owner_id = auth.uid() AND c.is_deleted = false
        )
      )
    )
  );

CREATE POLICY activities_insert ON public.activities
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (
      public.is_active_user()
      AND user_id = auth.uid()
      AND EXISTS (
        SELECT 1 FROM public.clients c
        WHERE c.id = activities.client_id AND c.owner_id = auth.uid() AND c.is_deleted = false
      )
    )
  );

CREATE POLICY activities_update ON public.activities
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR (public.is_active_user() AND user_id = auth.uid() AND is_deleted = false)
  )
  WITH CHECK (
    public.is_admin()
    OR (public.is_active_user() AND user_id = auth.uid())
  );

-- daily_progress_logs
CREATE POLICY daily_logs_select ON public.daily_progress_logs
  FOR SELECT TO authenticated
  USING (public.is_admin() OR (public.is_active_user() AND user_id = auth.uid()));

CREATE POLICY daily_logs_write ON public.daily_progress_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.is_active_user() AND user_id = auth.uid());

CREATE POLICY daily_logs_update ON public.daily_progress_logs
  FOR UPDATE TO authenticated
  USING (public.is_active_user() AND user_id = auth.uid())
  WITH CHECK (public.is_active_user() AND user_id = auth.uid());

-- sales_targets
CREATE POLICY targets_select ON public.sales_targets
  FOR SELECT TO authenticated
  USING (public.is_admin() OR (public.is_active_user() AND user_id = auth.uid()));

CREATE POLICY targets_admin_write ON public.sales_targets
  FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ownership_transfers & audit_logs: Strictly Admin Read-Only
CREATE POLICY transfers_admin_select ON public.ownership_transfers
  FOR SELECT TO authenticated USING (public.is_admin());

CREATE POLICY audit_logs_admin_select ON public.audit_logs
  FOR SELECT TO authenticated USING (public.is_admin());

-- ============================================================================
-- 3. First-User Admin Bootstrap & Invite-Only Onboarding Trigger
-- ============================================================================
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
  v_count bigint;
  v_invite record;
BEGIN
  v_email := lower(trim(NEW.email));
  v_name := coalesce(
    NEW.raw_user_meta_data ->> 'full_name',
    NEW.raw_user_meta_data ->> 'name',
    split_part(v_email, '@', 1)
  );
  v_avatar := NEW.raw_user_meta_data ->> 'avatar_url';

  LOCK TABLE public.profiles IN SHARE ROW EXCLUSIVE MODE;
  SELECT count(*) INTO v_count FROM public.profiles;

  IF v_count = 0 THEN
    -- First user ever becomes active Admin
    INSERT INTO public.profiles (id, email, full_name, avatar_url, role, status)
    VALUES (NEW.id, v_email, v_name, v_avatar, 'admin', 'active');
    RETURN NEW;
  END IF;

  SELECT * INTO v_invite
  FROM public.user_invitations
  WHERE lower(trim(email)) = v_email
    AND status = 'pending'
    AND expires_at > now()
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVITE_REQUIRED: Your email (%) has not been invited to Digo Sales CRM.', v_email;
  END IF;

  INSERT INTO public.profiles (id, email, full_name, avatar_url, role, status)
  VALUES (NEW.id, v_email, v_name, v_avatar, v_invite.role, 'active');

  UPDATE public.user_invitations
  SET status = 'accepted', accepted_at = now()
  WHERE id = v_invite.id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- ============================================================================
-- 4. Privileged Cross-Boundary RPCs (SECURITY DEFINER)
-- ============================================================================

-- 4A. Safe Cross-Rep Duplicate Client Detector (Zero Private Data Leakage)
CREATE OR REPLACE FUNCTION public.check_duplicate_client(
  p_email text DEFAULT NULL,
  p_phone text DEFAULT NULL,
  p_exclude_client_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_norm_email text := public.normalize_email(p_email);
  v_norm_phone text := public.normalize_phone(p_phone);
  v_match record;
BEGIN
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  IF v_norm_email IS NULL AND v_norm_phone IS NULL THEN
    RETURN jsonb_build_object('is_duplicate', false);
  END IF;

  SELECT
    c.id,
    c.owner_id,
    p.full_name AS owner_name,
    CASE
      WHEN v_norm_phone IS NOT NULL AND c.phone_normalized = v_norm_phone THEN 'phone'
      ELSE 'email'
    END AS match_field
  INTO v_match
  FROM public.clients c
  JOIN public.profiles p ON p.id = c.owner_id
  WHERE c.is_deleted = false
    AND (p_exclude_client_id IS NULL OR c.id <> p_exclude_client_id)
    AND (
      (v_norm_phone IS NOT NULL AND c.phone_normalized = v_norm_phone)
      OR (v_norm_email IS NOT NULL AND c.email_normalized = v_norm_email)
    )
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('is_duplicate', false);
  END IF;

  RETURN jsonb_build_object(
    'is_duplicate', true,
    'match_field', v_match.match_field,
    'owner_name', v_match.owner_name,
    'is_mine', (v_match.owner_id = auth.uid() OR public.is_admin()),
    'client_id', CASE WHEN v_match.owner_id = auth.uid() OR public.is_admin() THEN v_match.id ELSE NULL END
  );
END;
$$;

-- 4B. Atomic Portfolio Reassignment RPC (Single, Bulk, or Full Offboarding)
CREATE OR REPLACE FUNCTION public.transfer_user_portfolio(
  p_from_user uuid,
  p_to_user uuid,
  p_client_ids uuid[] DEFAULT NULL,
  p_reason text DEFAULT 'Portfolio reassignment'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_moved_clients uuid[];
  v_moved_deals uuid[];
  v_moved_tasks uuid[];
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only active Admins can transfer client portfolios';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_to_user AND status = 'active') THEN
    RAISE EXCEPTION 'Target assignee must be an active user';
  END IF;

  PERFORM set_config('digo.bypass_owner_lock', 'on', true);

  WITH updated_clients AS (
    UPDATE public.clients
    SET owner_id = p_to_user
    WHERE is_deleted = false
      AND owner_id = p_from_user
      AND (p_client_ids IS NULL OR id = ANY(p_client_ids))
    RETURNING id
  )
  SELECT coalesce(array_agg(id), '{}') INTO v_moved_clients FROM updated_clients;

  WITH updated_deals AS (
    UPDATE public.deals
    SET owner_id = p_to_user
    WHERE is_deleted = false
      AND owner_id = p_from_user
      AND stage NOT IN ('won', 'lost')
      AND (p_client_ids IS NULL OR client_id = ANY(v_moved_clients))
    RETURNING id
  )
  SELECT coalesce(array_agg(id), '{}') INTO v_moved_deals FROM updated_deals;

  WITH updated_tasks AS (
    UPDATE public.activities
    SET user_id = p_to_user
    WHERE is_deleted = false
      AND is_task = true
      AND completed_at IS NULL
      AND user_id = p_from_user
      AND (p_client_ids IS NULL OR client_id = ANY(v_moved_clients))
    RETURNING id
  )
  SELECT coalesce(array_agg(id), '{}') INTO v_moved_tasks FROM updated_tasks;

  INSERT INTO public.ownership_transfers (
    from_user_id, to_user_id, transferred_by,
    clients_count, deals_count, tasks_count, affected_record_ids, reason
  ) VALUES (
    p_from_user, p_to_user, auth.uid(),
    coalesce(array_length(v_moved_clients, 1), 0),
    coalesce(array_length(v_moved_deals, 1), 0),
    coalesce(array_length(v_moved_tasks, 1), 0),
    jsonb_build_object('clients', v_moved_clients, 'deals', v_moved_deals, 'tasks', v_moved_tasks),
    p_reason
  );

  RETURN jsonb_build_object(
    'clients_moved', coalesce(array_length(v_moved_clients, 1), 0),
    'deals_moved', coalesce(array_length(v_moved_deals, 1), 0),
    'tasks_moved', coalesce(array_length(v_moved_tasks, 1), 0)
  );
END;
$$;

-- 4C. Deactivate User Kill-Switch + Optional Portfolio Handoff
CREATE OR REPLACE FUNCTION public.deactivate_user_and_revoke(
  p_user_id uuid,
  p_transfer_to_user_id uuid DEFAULT NULL,
  p_reason text DEFAULT 'Offboarded'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_transfer jsonb := '{}'::jsonb;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admin can deactivate users';
  END IF;
  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot deactivate your own active Admin account';
  END IF;

  UPDATE public.profiles
  SET status = 'deactivated',
      deactivated_at = now(),
      deactivated_by = auth.uid(),
      updated_at = now()
  WHERE id = p_user_id;

  IF p_transfer_to_user_id IS NOT NULL THEN
    v_transfer := public.transfer_user_portfolio(p_user_id, p_transfer_to_user_id, NULL, p_reason);
  END IF;

  RETURN jsonb_build_object('deactivated', true, 'transfer', v_transfer);
END;
$$;

-- 4D. Admin Restore Soft-Deleted Record
CREATE OR REPLACE FUNCTION public.restore_soft_deleted_record(
  p_table_name text,
  p_record_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admin can restore deleted records';
  END IF;

  IF p_table_name = 'clients' THEN
    UPDATE public.clients SET is_deleted = false WHERE id = p_record_id;
  ELSIF p_table_name = 'deals' THEN
    UPDATE public.deals SET is_deleted = false WHERE id = p_record_id;
  ELSIF p_table_name = 'activities' THEN
    UPDATE public.activities SET is_deleted = false WHERE id = p_record_id;
  ELSE
    RAISE EXCEPTION 'Unsupported table for restore: %', p_table_name;
  END IF;
  RETURN true;
END;
$$;

-- 4E. Log Admin Data Export
CREATE OR REPLACE FUNCTION public.log_admin_export(
  p_export_type text,
  p_row_count int,
  p_filters jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admin may export company data';
  END IF;

  INSERT INTO public.audit_logs (table_name, record_id, action, actor_id, new_data)
  VALUES (
    p_export_type,
    auth.uid(),
    'EXPORT',
    auth.uid(),
    jsonb_build_object('row_count', p_row_count, 'filters', p_filters)
  );
END;
$$;
