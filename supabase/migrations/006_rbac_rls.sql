-- ============================================================================
-- Digo Employee Platform - Migration 006: RBAC Helpers, RLS & Server Triggers
-- ============================================================================
-- Requires 001..005. Enforces department + permission boundaries in Postgres
-- so hiding UI items is never the security boundary.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Core RBAC SQL Functions
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_department_code()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT d.code
  FROM public.profiles p
  JOIN public.departments d ON d.id = p.department_id
  WHERE p.id = auth.uid()
    AND p.status = 'active';
$$;

CREATE OR REPLACE FUNCTION public.has_department(p_code text)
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
      AND d.code = p_code
  );
$$;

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
    LEFT JOIN public.department_permissions dp
      ON dp.department_id = d.id AND dp.permission_code = p_code
    WHERE p.id = auth.uid()
      AND p.status = 'active'
      AND (d.code = 'admin' OR dp.id IS NOT NULL)
  );
$$;

-- Convenience RPC for the frontend RBAC context loader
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
    p.id,
    p.email,
    p.full_name,
    p.avatar_url,
    p.status,
    p.job_title,
    p.manager_id,
    p.phone,
    p.joined_on,
    d.id AS department_id,
    d.code AS department_code,
    d.name AS department_name,
    d.home_path
  INTO v_profile
  FROM public.profiles p
  JOIN public.departments d ON d.id = p.department_id
  WHERE p.id = auth.uid();

  IF NOT FOUND OR v_profile.status <> 'active' THEN
    RETURN jsonb_build_object('active', false, 'permissions', '[]'::jsonb);
  END IF;

  IF v_profile.department_code = 'admin' THEN
    SELECT coalesce(array_agg(code ORDER BY code), '{}') INTO v_perms FROM public.permissions;
  ELSE
    SELECT coalesce(array_agg(dp.permission_code ORDER BY dp.permission_code), '{}')
    INTO v_perms
    FROM public.department_permissions dp
    WHERE dp.department_id = v_profile.department_id;
  END IF;

  RETURN jsonb_build_object(
    'active', true,
    'profile', to_jsonb(v_profile),
    'permissions', to_jsonb(v_perms)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Update Auth Bootstrap Trigger for Department-Based Invitations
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
  v_count bigint;
  v_invite record;
  v_admin_dept uuid;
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
    v_admin_dept := public.department_id_for_code('admin');
    INSERT INTO public.profiles (id, email, full_name, avatar_url, department_id, role, status)
    VALUES (NEW.id, v_email, v_name, v_avatar, v_admin_dept, 'admin', 'active');
    RETURN NEW;
  END IF;

  SELECT * INTO v_invite
  FROM public.user_invitations
  WHERE lower(trim(email)) = v_email
    AND status = 'pending'
    AND expires_at > now()
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVITE_REQUIRED: Your email (%) has not been invited to Digo Platform.', v_email;
  END IF;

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

  UPDATE public.user_invitations
  SET status = 'accepted', accepted_at = now()
  WHERE id = v_invite.id;

  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Server-Side Guards (Prevent Privilege Escalation & Enforce Leave Rules)
-- ---------------------------------------------------------------------------

-- 3a. HR can edit HR fields on profiles, never role/department/status/email.
CREATE OR REPLACE FUNCTION public.tg_profiles_protect_privileged()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.email IS DISTINCT FROM OLD.email
     OR NEW.department_id IS DISTINCT FROM OLD.department_id
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.deactivated_at IS DISTINCT FROM OLD.deactivated_at
     OR NEW.deactivated_by IS DISTINCT FROM OLD.deactivated_by THEN
    RAISE EXCEPTION 'Only Admin can change email, department, role, or account status';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_protect_privileged ON public.profiles;
CREATE TRIGGER trg_profiles_protect_privileged
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_profiles_protect_privileged();

-- 3b. Leave request balance check + atomic balance deduction on approval
CREATE OR REPLACE FUNCTION public.tg_leave_requests_enforce()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_type record;
  v_bal record;
  v_year int;
  v_days numeric;
BEGIN
  SELECT * INTO v_type FROM public.leave_types WHERE id = NEW.leave_type_id;
  IF NOT FOUND OR NOT v_type.is_active THEN
    RAISE EXCEPTION 'Invalid or inactive leave type';
  END IF;

  v_year := extract(year FROM NEW.start_date)::int;
  v_days := (NEW.end_date - NEW.start_date + 1)::numeric;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'New leave requests must start in pending status';
    END IF;
    IF v_type.requires_balance THEN
      SELECT * INTO v_bal
      FROM public.leave_balances
      WHERE user_id = NEW.user_id AND leave_type_id = NEW.leave_type_id AND year = v_year;

      IF NOT FOUND OR (v_bal.allotted_days - v_bal.used_days) < v_days THEN
        RAISE EXCEPTION 'Insufficient % balance for %', v_type.name, v_year;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status <> 'pending' THEN
      RAISE EXCEPTION 'Only pending leave requests can change status';
    END IF;

    IF NEW.status = 'cancelled' THEN
      IF auth.uid() IS DISTINCT FROM OLD.user_id AND NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only the requester or Admin can cancel a leave request';
      END IF;
      RETURN NEW;
    END IF;

    IF NEW.status IN ('approved', 'rejected') THEN
      IF NOT (public.is_admin() OR public.has_permission('leave.approve')) THEN
        RAISE EXCEPTION 'You do not have permission to approve or reject leave';
      END IF;
      IF auth.uid() = OLD.user_id AND NOT public.is_admin() THEN
        RAISE EXCEPTION 'You cannot approve or reject your own leave request';
      END IF;
      NEW.approver_id := auth.uid();
      NEW.decided_at := now();

      IF NEW.status = 'approved' AND v_type.requires_balance THEN
        UPDATE public.leave_balances
        SET used_days = used_days + v_days
        WHERE user_id = NEW.user_id
          AND leave_type_id = NEW.leave_type_id
          AND year = v_year
          AND (allotted_days - used_days) >= v_days;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Insufficient leave balance at approval time';
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_leave_requests_enforce ON public.leave_requests;
CREATE TRIGGER trg_leave_requests_enforce
  BEFORE INSERT OR UPDATE ON public.leave_requests
  FOR EACH ROW EXECUTE FUNCTION public.tg_leave_requests_enforce();

-- 3c. Notifications: employees can only toggle read_at on their own rows
CREATE OR REPLACE FUNCTION public.tg_notifications_protect()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.type IS DISTINCT FROM OLD.type
     OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.body IS DISTINCT FROM OLD.body
     OR NEW.link IS DISTINCT FROM OLD.link THEN
    RAISE EXCEPTION 'Only read_at can be updated on notifications';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notifications_protect ON public.notifications;
CREATE TRIGGER trg_notifications_protect
  BEFORE UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.tg_notifications_protect();

-- ---------------------------------------------------------------------------
-- 4. Enable RLS on All New Tables
-- ---------------------------------------------------------------------------
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.department_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leave_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.internal_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ticket_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.incentive_rules ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 5. Update Existing CRM Policies for Department / Permission Model
-- ---------------------------------------------------------------------------

-- profiles: active users see directory; Admin or HR (employee.edit_hr) can update
DROP POLICY IF EXISTS profiles_admin_update ON public.profiles;
CREATE POLICY profiles_hr_or_admin_update ON public.profiles
  FOR UPDATE TO authenticated
  USING (public.is_admin() OR public.has_permission('employee.edit_hr'))
  WITH CHECK (public.is_admin() OR public.has_permission('employee.edit_hr'));

-- user_invitations: Admin or employee.manage
DROP POLICY IF EXISTS invitations_admin_all ON public.user_invitations;
CREATE POLICY invitations_manage_all ON public.user_invitations
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.has_permission('employee.manage'))
  WITH CHECK (public.is_admin() OR public.has_permission('employee.manage'));

-- clients: Admin sees all; Finance (client.view_all) reads active clients for billing;
-- Sales (lead.manage) sees/writes strictly own active rows; other depts get 0 rows.
DROP POLICY IF EXISTS clients_select ON public.clients;
CREATE POLICY clients_select ON public.clients
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (public.has_permission('client.view_all') AND is_deleted = false)
    OR (public.has_permission('lead.manage') AND owner_id = auth.uid() AND is_deleted = false)
  );

DROP POLICY IF EXISTS clients_insert ON public.clients;
CREATE POLICY clients_insert ON public.clients
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (public.has_permission('lead.manage') AND owner_id = auth.uid() AND is_deleted = false)
  );

DROP POLICY IF EXISTS clients_update ON public.clients;
CREATE POLICY clients_update ON public.clients
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR (public.has_permission('lead.manage') AND owner_id = auth.uid() AND is_deleted = false)
  )
  WITH CHECK (
    public.is_admin()
    OR (public.has_permission('lead.manage') AND owner_id = auth.uid())
  );

-- deals: Admin sees all; Sales (lead.manage) sees/writes strictly own rows.
DROP POLICY IF EXISTS deals_select ON public.deals;
CREATE POLICY deals_select ON public.deals
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (public.has_permission('lead.manage') AND owner_id = auth.uid() AND is_deleted = false)
  );

DROP POLICY IF EXISTS deals_insert ON public.deals;
CREATE POLICY deals_insert ON public.deals
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (public.has_permission('lead.manage') AND owner_id = auth.uid() AND is_deleted = false)
  );

DROP POLICY IF EXISTS deals_update ON public.deals;
CREATE POLICY deals_update ON public.deals
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR (public.has_permission('lead.manage') AND owner_id = auth.uid() AND is_deleted = false)
  )
  WITH CHECK (
    public.is_admin()
    OR (public.has_permission('lead.manage') AND owner_id = auth.uid())
  );

-- deal_stage_history
DROP POLICY IF EXISTS stage_history_select ON public.deal_stage_history;
CREATE POLICY stage_history_select ON public.deal_stage_history
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (
      public.has_permission('lead.manage')
      AND EXISTS (
        SELECT 1 FROM public.deals d
        WHERE d.id = deal_stage_history.deal_id AND d.owner_id = auth.uid() AND d.is_deleted = false
      )
    )
  );

-- activities
DROP POLICY IF EXISTS activities_select ON public.activities;
CREATE POLICY activities_select ON public.activities
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (
      public.has_permission('lead.manage')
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

DROP POLICY IF EXISTS activities_insert ON public.activities;
CREATE POLICY activities_insert ON public.activities
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (
      public.has_permission('lead.manage')
      AND user_id = auth.uid()
      AND EXISTS (
        SELECT 1 FROM public.clients c
        WHERE c.id = activities.client_id AND c.owner_id = auth.uid() AND c.is_deleted = false
      )
    )
  );

DROP POLICY IF EXISTS activities_update ON public.activities;
CREATE POLICY activities_update ON public.activities
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR (public.has_permission('lead.manage') AND user_id = auth.uid() AND is_deleted = false)
  )
  WITH CHECK (
    public.is_admin()
    OR (public.has_permission('lead.manage') AND user_id = auth.uid())
  );

-- sales_targets & audit_logs
DROP POLICY IF EXISTS targets_admin_write ON public.sales_targets;
CREATE POLICY targets_manage_write ON public.sales_targets
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.has_permission('target.manage'))
  WITH CHECK (public.is_admin() OR public.has_permission('target.manage'));

DROP POLICY IF EXISTS audit_logs_admin_select ON public.audit_logs;
CREATE POLICY audit_logs_select ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.is_admin() OR public.has_permission('audit.view'));

-- ---------------------------------------------------------------------------
-- 6. Policies for New Platform Tables
-- ---------------------------------------------------------------------------

-- departments, permissions, department_permissions
CREATE POLICY departments_select ON public.departments
  FOR SELECT TO authenticated USING (public.is_active_user());
CREATE POLICY departments_write ON public.departments
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.has_permission('permission.manage'))
  WITH CHECK (public.is_admin() OR public.has_permission('permission.manage'));

CREATE POLICY permissions_select ON public.permissions
  FOR SELECT TO authenticated USING (public.is_active_user());
CREATE POLICY permissions_write ON public.permissions
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY dept_perms_select ON public.department_permissions
  FOR SELECT TO authenticated USING (public.is_active_user());
CREATE POLICY dept_perms_write ON public.department_permissions
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.has_permission('permission.manage'))
  WITH CHECK (public.is_admin() OR public.has_permission('permission.manage'));

-- employee_targets
CREATE POLICY emp_targets_select ON public.employee_targets
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('target.manage')
    OR (public.is_active_user() AND user_id = auth.uid())
  );
CREATE POLICY emp_targets_write ON public.employee_targets
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.has_permission('target.manage'))
  WITH CHECK (public.is_admin() OR public.has_permission('target.manage'));

-- leave_types, leave_balances, leave_requests
CREATE POLICY leave_types_select ON public.leave_types
  FOR SELECT TO authenticated USING (public.is_active_user());
CREATE POLICY leave_types_write ON public.leave_types
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.has_permission('leave.approve'))
  WITH CHECK (public.is_admin() OR public.has_permission('leave.approve'));

CREATE POLICY leave_balances_select ON public.leave_balances
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('leave.approve')
    OR (public.is_active_user() AND user_id = auth.uid())
  );
CREATE POLICY leave_balances_write ON public.leave_balances
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.has_permission('leave.approve'))
  WITH CHECK (public.is_admin() OR public.has_permission('leave.approve'));

CREATE POLICY leave_requests_select ON public.leave_requests
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('leave.approve')
    OR (public.is_active_user() AND user_id = auth.uid())
  );
CREATE POLICY leave_requests_insert ON public.leave_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_user()
    AND public.has_permission('leave.apply')
    AND user_id = auth.uid()
    AND status = 'pending'
  );
CREATE POLICY leave_requests_update ON public.leave_requests
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('leave.approve')
    OR (public.is_active_user() AND user_id = auth.uid() AND status = 'pending')
  )
  WITH CHECK (
    public.is_admin()
    OR public.has_permission('leave.approve')
    OR (public.is_active_user() AND user_id = auth.uid() AND status = 'cancelled')
  );

-- internal_requests
CREATE POLICY internal_requests_select ON public.internal_requests
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('employee.view_directory')
    OR (public.is_active_user() AND user_id = auth.uid())
  );
CREATE POLICY internal_requests_insert ON public.internal_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_user()
    AND public.has_permission('request.create')
    AND user_id = auth.uid()
    AND status = 'open'
  );
CREATE POLICY internal_requests_update ON public.internal_requests
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('employee.edit_hr')
    OR (public.is_active_user() AND user_id = auth.uid() AND status = 'open')
  )
  WITH CHECK (
    public.is_admin()
    OR public.has_permission('employee.edit_hr')
    OR (public.is_active_user() AND user_id = auth.uid() AND status IN ('open', 'closed'))
  );

-- notifications
CREATE POLICY notifications_select ON public.notifications
  FOR SELECT TO authenticated
  USING (public.is_active_user() AND user_id = auth.uid());
CREATE POLICY notifications_update ON public.notifications
  FOR UPDATE TO authenticated
  USING (public.is_active_user() AND user_id = auth.uid())
  WITH CHECK (public.is_active_user() AND user_id = auth.uid());
CREATE POLICY notifications_admin_insert ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

-- support_tickets & ticket_comments
CREATE POLICY tickets_all ON public.support_tickets
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.has_permission('ticket.manage'))
  WITH CHECK (public.is_admin() OR public.has_permission('ticket.manage'));

CREATE POLICY ticket_comments_all ON public.ticket_comments
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.has_permission('ticket.manage'))
  WITH CHECK (
    (public.is_admin() OR public.has_permission('ticket.manage'))
    AND author_id = auth.uid()
  );

-- invoices, invoice_items, payments
CREATE POLICY invoices_select ON public.invoices
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('invoice.manage')
    OR (
      public.has_permission('invoice.view_own_clients')
      AND EXISTS (
        SELECT 1 FROM public.clients c
        WHERE c.id = invoices.client_id AND c.owner_id = auth.uid() AND c.is_deleted = false
      )
    )
  );
CREATE POLICY invoices_write ON public.invoices
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin() OR public.has_permission('invoice.manage'));
CREATE POLICY invoices_update ON public.invoices
  FOR UPDATE TO authenticated
  USING (public.is_admin() OR public.has_permission('invoice.manage'))
  WITH CHECK (public.is_admin() OR public.has_permission('invoice.manage'));

CREATE POLICY invoice_items_select ON public.invoice_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.invoices i
      WHERE i.id = invoice_items.invoice_id
        AND (
          public.is_admin()
          OR public.has_permission('invoice.manage')
          OR (
            public.has_permission('invoice.view_own_clients')
            AND EXISTS (
              SELECT 1 FROM public.clients c
              WHERE c.id = i.client_id AND c.owner_id = auth.uid() AND c.is_deleted = false
            )
          )
        )
    )
  );
CREATE POLICY invoice_items_write ON public.invoice_items
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.has_permission('invoice.manage'))
  WITH CHECK (public.is_admin() OR public.has_permission('invoice.manage'));

CREATE POLICY payments_select ON public.payments
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.invoices i
      WHERE i.id = payments.invoice_id
        AND (
          public.is_admin()
          OR public.has_permission('invoice.manage')
          OR (
            public.has_permission('invoice.view_own_clients')
            AND EXISTS (
              SELECT 1 FROM public.clients c
              WHERE c.id = i.client_id AND c.owner_id = auth.uid() AND c.is_deleted = false
            )
          )
        )
    )
  );
CREATE POLICY payments_insert ON public.payments
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin() OR public.has_permission('invoice.manage'));
CREATE POLICY payments_update ON public.payments
  FOR UPDATE TO authenticated
  USING (public.is_admin() OR public.has_permission('invoice.manage'))
  WITH CHECK (public.is_admin() OR public.has_permission('invoice.manage'));

-- incentive_rules
CREATE POLICY incentive_rules_select ON public.incentive_rules
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('target.manage')
    OR public.has_permission('incentive.view')
    OR public.has_permission('invoice.manage')
  );
CREATE POLICY incentive_rules_write ON public.incentive_rules
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.has_permission('target.manage'))
  WITH CHECK (public.is_admin() OR public.has_permission('target.manage'));

-- ---------------------------------------------------------------------------
-- 7. Table & Sequence Grants + Protect Financial/Workflow Tables from Deletes
-- ---------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.invoice_no_seq, public.support_ticket_no_seq TO authenticated;

GRANT SELECT ON public.permissions, public.deal_stage_history, public.ownership_transfers, public.audit_logs TO authenticated;
GRANT SELECT, UPDATE ON public.crm_settings, public.profiles, public.notifications TO authenticated;
GRANT INSERT ON public.notifications TO authenticated;
GRANT SELECT, INSERT, UPDATE ON
  public.clients,
  public.deals,
  public.activities,
  public.daily_progress_logs,
  public.employee_targets,
  public.leave_requests,
  public.internal_requests,
  public.support_tickets,
  public.invoices,
  public.payments,
  public.incentive_rules
TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.user_invitations,
  public.sales_targets,
  public.departments,
  public.department_permissions,
  public.leave_types,
  public.leave_balances,
  public.ticket_comments,
  public.invoice_items
TO authenticated;

REVOKE DELETE ON
  public.employee_targets,
  public.leave_requests,
  public.internal_requests,
  public.support_tickets,
  public.invoices,
  public.payments,
  public.incentive_rules
FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. Existing CMS Tables (D7: partner_* left untouched; public website kept working)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_blogs_enforce_publish()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() OR public.has_permission('blog.publish') THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'published' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'published') THEN
    RAISE EXCEPTION 'blog.publish permission is required to publish blog posts';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.blogs') IS NOT NULL THEN
    ALTER TABLE public.blogs ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS blogs_public_read ON public.blogs;
    CREATE POLICY blogs_public_read ON public.blogs
      FOR SELECT TO anon, authenticated USING (status = 'published');
    DROP POLICY IF EXISTS blogs_staff_read ON public.blogs;
    CREATE POLICY blogs_staff_read ON public.blogs
      FOR SELECT TO authenticated
      USING (public.is_admin() OR public.has_permission('blog.write') OR public.has_permission('blog.publish'));
    DROP POLICY IF EXISTS blogs_staff_write ON public.blogs;
    CREATE POLICY blogs_staff_write ON public.blogs
      FOR ALL TO authenticated
      USING (public.is_admin() OR public.has_permission('blog.write') OR public.has_permission('blog.publish'))
      WITH CHECK (public.is_admin() OR public.has_permission('blog.write') OR public.has_permission('blog.publish'));
    DROP TRIGGER IF EXISTS trg_blogs_enforce_publish ON public.blogs;
    CREATE TRIGGER trg_blogs_enforce_publish
      BEFORE INSERT OR UPDATE ON public.blogs
      FOR EACH ROW EXECUTE FUNCTION public.tg_blogs_enforce_publish();
  END IF;

  IF to_regclass('public.careers') IS NOT NULL THEN
    ALTER TABLE public.careers ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS careers_public_read ON public.careers;
    CREATE POLICY careers_public_read ON public.careers
      FOR SELECT TO anon, authenticated USING (is_active = true);
    DROP POLICY IF EXISTS careers_staff_all ON public.careers;
    CREATE POLICY careers_staff_all ON public.careers
      FOR ALL TO authenticated
      USING (public.is_admin() OR public.has_permission('career.manage') OR public.has_permission('job_application.manage'))
      WITH CHECK (public.is_admin() OR public.has_permission('career.manage'));
  END IF;

  IF to_regclass('public.career_applications') IS NOT NULL THEN
    ALTER TABLE public.career_applications ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS career_apps_public_insert ON public.career_applications;
    CREATE POLICY career_apps_public_insert ON public.career_applications
      FOR INSERT TO anon, authenticated WITH CHECK (true);
    DROP POLICY IF EXISTS career_apps_hr_read ON public.career_applications;
    CREATE POLICY career_apps_hr_read ON public.career_applications
      FOR SELECT TO authenticated
      USING (public.is_admin() OR public.has_permission('job_application.manage'));
    DROP POLICY IF EXISTS career_apps_hr_update ON public.career_applications;
    CREATE POLICY career_apps_hr_update ON public.career_applications
      FOR UPDATE TO authenticated
      USING (public.is_admin() OR public.has_permission('job_application.manage'))
      WITH CHECK (public.is_admin() OR public.has_permission('job_application.manage'));
  END IF;

  IF to_regclass('public.partners') IS NOT NULL THEN
    ALTER TABLE public.partners ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS partners_public_read ON public.partners;
    CREATE POLICY partners_public_read ON public.partners
      FOR SELECT TO anon, authenticated USING (true);
    DROP POLICY IF EXISTS partners_mkt_write ON public.partners;
    CREATE POLICY partners_mkt_write ON public.partners
      FOR ALL TO authenticated
      USING (public.is_admin() OR public.has_permission('partner_listing.manage'))
      WITH CHECK (public.is_admin() OR public.has_permission('partner_listing.manage'));
  END IF;

  IF to_regclass('public.reviews') IS NOT NULL THEN
    ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS reviews_public_read ON public.reviews;
    CREATE POLICY reviews_public_read ON public.reviews
      FOR SELECT TO anon, authenticated USING (true);
    DROP POLICY IF EXISTS reviews_mkt_write ON public.reviews;
    CREATE POLICY reviews_mkt_write ON public.reviews
      FOR ALL TO authenticated
      USING (public.is_admin() OR public.has_permission('partner_listing.manage'))
      WITH CHECK (public.is_admin() OR public.has_permission('partner_listing.manage'));
  END IF;

  IF to_regclass('public.inquiries') IS NOT NULL THEN
    ALTER TABLE public.inquiries ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS inquiries_public_insert ON public.inquiries;
    CREATE POLICY inquiries_public_insert ON public.inquiries
      FOR INSERT TO anon, authenticated WITH CHECK (true);
    DROP POLICY IF EXISTS inquiries_staff_select ON public.inquiries;
    CREATE POLICY inquiries_staff_select ON public.inquiries
      FOR SELECT TO authenticated
      USING (
        public.is_admin()
        OR public.has_permission('inquiry.manage')
        OR (public.has_permission('inquiry.view_assigned') AND assigned_to = auth.uid())
      );
    DROP POLICY IF EXISTS inquiries_staff_update ON public.inquiries;
    CREATE POLICY inquiries_staff_update ON public.inquiries
      FOR UPDATE TO authenticated
      USING (
        public.is_admin()
        OR public.has_permission('inquiry.manage')
        OR (public.has_permission('inquiry.view_assigned') AND assigned_to = auth.uid())
      )
      WITH CHECK (
        public.is_admin()
        OR public.has_permission('inquiry.manage')
        OR (public.has_permission('inquiry.view_assigned') AND assigned_to = auth.uid())
      );
  END IF;

  IF to_regclass('public.consultations') IS NOT NULL THEN
    ALTER TABLE public.consultations ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS consultations_public_insert ON public.consultations;
    CREATE POLICY consultations_public_insert ON public.consultations
      FOR INSERT TO anon, authenticated WITH CHECK (true);
    DROP POLICY IF EXISTS consultations_support_rw ON public.consultations;
    CREATE POLICY consultations_support_rw ON public.consultations
      FOR ALL TO authenticated
      USING (public.is_admin() OR public.has_permission('consultation.manage'))
      WITH CHECK (public.is_admin() OR public.has_permission('consultation.manage'));
  END IF;

  IF to_regclass('public.product_queries') IS NOT NULL THEN
    ALTER TABLE public.product_queries ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS product_queries_public_insert ON public.product_queries;
    CREATE POLICY product_queries_public_insert ON public.product_queries
      FOR INSERT TO anon, authenticated WITH CHECK (true);
    DROP POLICY IF EXISTS product_queries_support_rw ON public.product_queries;
    CREATE POLICY product_queries_support_rw ON public.product_queries
      FOR ALL TO authenticated
      USING (public.is_admin() OR public.has_permission('product_query.manage'))
      WITH CHECK (public.is_admin() OR public.has_permission('product_query.manage'));
  END IF;
END $$;
