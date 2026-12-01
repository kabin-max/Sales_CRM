-- ============================================================================
-- Digo Employee Platform - Migration 005: Departments, Permissions & New Tables
-- ============================================================================
-- Target: the shared Digo Supabase project (the one the CMS, website and
-- Partner Portal already use). Apply 001 -> 006 in one session.
--
-- Decisions applied (Phase 0 sign-off):
--   D2  single DB = CMS project       D4  accounts -> finance, ops -> support
--   D5  keep the 7 CRM deal stages     D7  partner portal tables untouched
--
-- This file is additive and idempotent. It never drops a CMS / partner table.
-- Security (RLS, has_permission, auth trigger) lives in 006.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. Generic helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. Enums: keep the 7 deal stages (D5) + support 'invited' profile status
-- ---------------------------------------------------------------------------
ALTER TYPE public.deal_stage ADD VALUE IF NOT EXISTS 'discovery' AFTER 'contacted';
ALTER TYPE public.deal_stage ADD VALUE IF NOT EXISTS 'quoted' AFTER 'discovery';
ALTER TYPE public.user_status ADD VALUE IF NOT EXISTS 'invited' BEFORE 'active';

-- ---------------------------------------------------------------------------
-- 2. Departments
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z_]{2,32}$'),
  name text NOT NULL,
  home_path text NOT NULL DEFAULT '/',
  sort_order int NOT NULL DEFAULT 100,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.departments (code, name, home_path, sort_order) VALUES
  ('admin',     'Admin',             '/admin',     10),
  ('marketing', 'Digital Marketing', '/marketing', 20),
  ('hr',        'Human Resources',   '/hr',        30),
  ('sales',     'Sales',             '/dashboard', 40),
  ('finance',   'Finance',           '/finance',   50),
  ('support',   'Support',           '/support',   60)
ON CONFLICT (code) DO NOTHING;

-- Legacy role label -> department code (D4: accounts -> finance, ops -> support)
CREATE OR REPLACE FUNCTION public.legacy_role_to_department(p_role text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE lower(coalesce(p_role, 'sales'))
    WHEN 'accounts' THEN 'finance'
    WHEN 'ops'      THEN 'support'
    WHEN 'admin'    THEN 'admin'
    WHEN 'marketing' THEN 'marketing'
    WHEN 'hr'       THEN 'hr'
    WHEN 'finance'  THEN 'finance'
    WHEN 'support'  THEN 'support'
    ELSE 'sales'
  END;
$$;

CREATE OR REPLACE FUNCTION public.department_id_for_code(p_code text)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT id FROM public.departments WHERE code = p_code;
$$;

-- ---------------------------------------------------------------------------
-- 3. Role column: enum ('admin','sales') -> text label kept in sync with
--    department. department_id is now the source of truth.
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles ALTER COLUMN role DROP DEFAULT;
ALTER TABLE public.profiles ALTER COLUMN role TYPE text USING role::text;
ALTER TABLE public.profiles ALTER COLUMN role SET DEFAULT 'sales';

ALTER TABLE public.user_invitations ALTER COLUMN role DROP DEFAULT;
ALTER TABLE public.user_invitations ALTER COLUMN role TYPE text USING role::text;
ALTER TABLE public.user_invitations ALTER COLUMN role SET DEFAULT 'sales';

DROP TYPE IF EXISTS public.user_role;

-- 3a. Employee fields on profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS department_id uuid REFERENCES public.departments(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS job_title text,
  ADD COLUMN IF NOT EXISTS manager_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS joined_on date;

-- 3b. Invitations carry the full employee record so the profile can be
--     created on first Google sign-in (allowlist, spec section 1).
ALTER TABLE public.user_invitations
  ADD COLUMN IF NOT EXISTS full_name text,
  ADD COLUMN IF NOT EXISTS department_id uuid REFERENCES public.departments(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS job_title text,
  ADD COLUMN IF NOT EXISTS manager_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS joined_on date;

-- 3c. Keep role <-> department in sync (old UI still writes `role`)
CREATE OR REPLACE FUNCTION public.tg_sync_role_department()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.department_id IS NULL THEN
      NEW.department_id := public.department_id_for_code(public.legacy_role_to_department(NEW.role));
    END IF;
  ELSIF NEW.department_id IS NOT DISTINCT FROM OLD.department_id
        AND NEW.role IS DISTINCT FROM OLD.role THEN
    NEW.department_id := public.department_id_for_code(public.legacy_role_to_department(NEW.role));
  END IF;

  SELECT code INTO NEW.role FROM public.departments WHERE id = NEW.department_id;
  IF NEW.role IS NULL THEN
    RAISE EXCEPTION 'Unknown department for % row', TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_sync_role ON public.profiles;
CREATE TRIGGER trg_profiles_sync_role
  BEFORE INSERT OR UPDATE OF role, department_id ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_sync_role_department();

DROP TRIGGER IF EXISTS trg_invitations_sync_role ON public.user_invitations;
CREATE TRIGGER trg_invitations_sync_role
  BEFORE INSERT OR UPDATE OF role, department_id ON public.user_invitations
  FOR EACH ROW EXECUTE FUNCTION public.tg_sync_role_department();

-- 3d. Backfill existing rows, then lock the columns down
UPDATE public.profiles
SET department_id = public.department_id_for_code(public.legacy_role_to_department(role))
WHERE department_id IS NULL;

UPDATE public.user_invitations
SET department_id = public.department_id_for_code(public.legacy_role_to_department(role))
WHERE department_id IS NULL;

ALTER TABLE public.profiles ALTER COLUMN department_id SET NOT NULL;
ALTER TABLE public.user_invitations ALTER COLUMN department_id SET NOT NULL;

DO $$ BEGIN
  ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_label_check
    CHECK (role IN ('admin', 'marketing', 'hr', 'sales', 'finance', 'support'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.user_invitations ADD CONSTRAINT invitations_role_label_check
    CHECK (role IN ('admin', 'marketing', 'hr', 'sales', 'finance', 'support'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_profiles_department ON public.profiles (department_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_profiles_manager ON public.profiles (manager_id);

-- ---------------------------------------------------------------------------
-- 4. Permissions (editable by Admin, spec section 5)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.permissions (
  code text PRIMARY KEY CHECK (code ~ '^[a-z_]+\.[a-z_]+$'),
  module text NOT NULL,
  description text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.department_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id uuid NOT NULL REFERENCES public.departments(id) ON DELETE CASCADE,
  permission_code text NOT NULL REFERENCES public.permissions(code) ON DELETE CASCADE,
  granted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (department_id, permission_code)
);

-- Keep this list identical to PERMISSIONS in src/lib/rbac/permissions.ts
-- (a Vitest test parses this file and fails on drift).
INSERT INTO public.permissions (code, module, description) VALUES
  -- Admin
  ('employee.manage',          'admin',     'Create, edit, deactivate employees and invitations'),
  ('permission.manage',        'admin',     'Edit departments and their permissions'),
  ('target.manage',            'admin',     'Set monthly / quarterly / yearly targets'),
  ('audit.view',               'admin',     'View audit logs and exports'),
  ('blog.publish',             'marketing', 'Approve and publish blog posts'),
  -- Marketing
  ('blog.write',               'marketing', 'Create and edit blog drafts, submit for approval'),
  ('career.manage',            'marketing', 'Create and publish job posts'),
  ('partner_listing.manage',   'marketing', 'Manage partner listings and reviews on the website'),
  -- HR
  ('employee.view_directory',  'hr',        'View the full employee directory'),
  ('employee.edit_hr',         'hr',        'Edit HR fields (job title, manager, phone, joined date)'),
  ('job_application.manage',   'hr',        'Review and move job applications'),
  ('leave.approve',            'hr',        'Approve or reject leave and manage balances'),
  -- Sales
  ('lead.manage',              'sales',     'Own leads, clients, deals and follow-ups'),
  ('quotation.manage',         'sales',     'Create and send quotations'),
  ('partner_onboarding.manage','sales',     'Partner onboarding (KYC, contracts) and announcements'),
  ('incentive.view',           'sales',     'View own incentive calculation'),
  ('invoice.view_own_clients', 'sales',     'View invoice status for own clients'),
  ('inquiry.view_assigned',    'sales',     'View inquiries assigned to me'),
  -- Finance
  ('quotation.view',           'finance',   'View all quotations'),
  ('invoice.manage',           'finance',   'Create invoices, record payments, manage client accounts'),
  ('client.view_all',          'finance',   'Read all client records for billing'),
  -- Support
  ('inquiry.manage',           'support',   'Handle and assign website inquiries'),
  ('ticket.manage',            'support',   'Handle support tickets'),
  ('consultation.manage',      'support',   'Schedule and manage consultations'),
  ('product_query.manage',     'support',   'Handle product queries'),
  -- Common (every department)
  ('leave.apply',              'common',    'Apply for leave and see own history'),
  ('request.create',           'common',    'Submit internal requests'),
  ('notification.read',        'common',    'Receive notifications'),
  ('profile.view_own',         'common',    'View own profile and targets')
ON CONFLICT (code) DO UPDATE SET module = EXCLUDED.module, description = EXCLUDED.description;

-- Default grants. Admin is implicit (has_permission() returns true for admin).
INSERT INTO public.department_permissions (department_id, permission_code)
SELECT d.id, g.code
FROM (VALUES
  ('marketing', 'blog.write'), ('marketing', 'career.manage'), ('marketing', 'partner_listing.manage'),
  ('hr', 'employee.view_directory'), ('hr', 'employee.edit_hr'), ('hr', 'job_application.manage'), ('hr', 'leave.approve'),
  ('sales', 'lead.manage'), ('sales', 'quotation.manage'), ('sales', 'partner_onboarding.manage'),
  ('sales', 'incentive.view'), ('sales', 'invoice.view_own_clients'), ('sales', 'inquiry.view_assigned'),
  ('finance', 'quotation.view'), ('finance', 'invoice.manage'), ('finance', 'client.view_all'),
  ('support', 'inquiry.manage'), ('support', 'ticket.manage'), ('support', 'consultation.manage'), ('support', 'product_query.manage')
) AS g(dept, code)
JOIN public.departments d ON d.code = g.dept
ON CONFLICT (department_id, permission_code) DO NOTHING;

INSERT INTO public.department_permissions (department_id, permission_code)
SELECT d.id, p.code
FROM public.departments d
CROSS JOIN public.permissions p
WHERE p.module = 'common' AND d.code <> 'admin'
ON CONFLICT (department_id, permission_code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 5. Targets for every employee (extends sales_targets)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.employee_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  period_type text NOT NULL CHECK (period_type IN ('month', 'quarter', 'year')),
  period_start date NOT NULL,
  metric text NOT NULL CHECK (char_length(trim(metric)) >= 2),
  target_value numeric(16, 2) NOT NULL CHECK (target_value >= 0),
  set_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, period_type, period_start, metric)
);

-- ---------------------------------------------------------------------------
-- 6. Leave
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.leave_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  default_days numeric(5, 1) NOT NULL DEFAULT 0 CHECK (default_days >= 0),
  requires_balance boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.leave_types (code, name, default_days, requires_balance) VALUES
  ('annual', 'Annual leave', 18, true),
  ('sick',   'Sick leave',   12, true),
  ('unpaid', 'Unpaid leave',  0, false)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.leave_balances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  leave_type_id uuid NOT NULL REFERENCES public.leave_types(id) ON DELETE RESTRICT,
  year int NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  allotted_days numeric(5, 1) NOT NULL DEFAULT 0 CHECK (allotted_days >= 0),
  used_days numeric(5, 1) NOT NULL DEFAULT 0 CHECK (used_days >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, leave_type_id, year)
);

CREATE TABLE IF NOT EXISTS public.leave_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  leave_type_id uuid NOT NULL REFERENCES public.leave_types(id) ON DELETE RESTRICT,
  start_date date NOT NULL,
  end_date date NOT NULL,
  days numeric(5, 1) GENERATED ALWAYS AS ((end_date - start_date + 1)::numeric) STORED,
  reason text NOT NULL CHECK (char_length(trim(reason)) >= 3),
  attachment_path text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  approver_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT leave_dates_order CHECK (end_date >= start_date),
  CONSTRAINT leave_same_year CHECK (extract(year FROM start_date) = extract(year FROM end_date))
);

CREATE INDEX IF NOT EXISTS idx_leave_requests_user ON public.leave_requests (user_id, start_date DESC);
CREATE INDEX IF NOT EXISTS idx_leave_requests_pending ON public.leave_requests (status) WHERE status = 'pending';

-- ---------------------------------------------------------------------------
-- 7. Internal requests (spec section 4 "Employee Applications")
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.internal_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  type text NOT NULL CHECK (type IN ('equipment', 'document', 'reimbursement', 'access', 'other')),
  subject text NOT NULL CHECK (char_length(trim(subject)) >= 3),
  body text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_review', 'approved', 'rejected', 'closed')),
  handled_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  history jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_internal_requests_user ON public.internal_requests (user_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 8. Notifications (delivered with Supabase Realtime)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type text NOT NULL,
  title text NOT NULL,
  body text,
  link text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_unread ON public.notifications (user_id, created_at DESC) WHERE read_at IS NULL;

-- ---------------------------------------------------------------------------
-- 9. Support tickets
-- ---------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.support_ticket_no_seq START 1001;

CREATE TABLE IF NOT EXISTS public.support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_no text NOT NULL UNIQUE DEFAULT ('TCK-' || nextval('public.support_ticket_no_seq')::text),
  subject text NOT NULL CHECK (char_length(trim(subject)) >= 3),
  description text,
  priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'open', 'pending', 'resolved', 'closed')),
  requester_name text,
  requester_email text,
  client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  assignee_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  first_response_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tickets_status ON public.support_tickets (status, priority);
CREATE INDEX IF NOT EXISTS idx_tickets_assignee ON public.support_tickets (assignee_id) WHERE status NOT IN ('resolved', 'closed');

CREATE TABLE IF NOT EXISTS public.ticket_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  body text NOT NULL CHECK (char_length(trim(body)) >= 1),
  is_internal boolean NOT NULL DEFAULT true,
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ticket_comments_ticket ON public.ticket_comments (ticket_id, created_at);

-- ---------------------------------------------------------------------------
-- 10. Invoices, items, payments (generalizes partner_billing to all clients)
-- ---------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.invoice_no_seq START 1;

CREATE TABLE IF NOT EXISTS public.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_no text NOT NULL UNIQUE
    DEFAULT ('INV-' || lpad(nextval('public.invoice_no_seq')::text, 6, '0')),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  deal_id uuid REFERENCES public.deals(id) ON DELETE SET NULL,
  currency public.currency_code NOT NULL DEFAULT 'NPR',
  issue_date date NOT NULL DEFAULT current_date,
  due_date date,
  subtotal numeric(16, 2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_amount numeric(16, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  tax_rate numeric(5, 2) NOT NULL DEFAULT 13 CHECK (tax_rate >= 0 AND tax_rate <= 100),
  tax_amount numeric(16, 2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  total numeric(16, 2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  amount_paid numeric(16, 2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'sent', 'partially_paid', 'paid', 'overdue', 'void')),
  notes text,
  sent_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invoices_due_after_issue CHECK (due_date IS NULL OR due_date >= issue_date)
);

CREATE INDEX IF NOT EXISTS idx_invoices_client ON public.invoices (client_id);
CREATE INDEX IF NOT EXISTS idx_invoices_status_due ON public.invoices (status, due_date);

CREATE TABLE IF NOT EXISTS public.invoice_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  description text NOT NULL CHECK (char_length(trim(description)) >= 2),
  quantity numeric(12, 2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price numeric(16, 2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  line_total numeric(18, 2) GENERATED ALWAYS AS (ROUND(quantity * unit_price, 2)) STORED,
  sort_order int NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON public.invoice_items (invoice_id, sort_order);

CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE RESTRICT,
  amount numeric(16, 2) NOT NULL CHECK (amount > 0),
  paid_on date NOT NULL DEFAULT current_date,
  method text NOT NULL DEFAULT 'bank_transfer'
    CHECK (method IN ('bank_transfer', 'cash', 'cheque', 'card', 'esewa', 'khalti', 'other')),
  reference text,
  recorded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_payments_invoice ON public.payments (invoice_id);

-- Totals are always computed on the server.
CREATE OR REPLACE FUNCTION public.recalc_invoice_totals(p_invoice_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_subtotal numeric(16, 2);
  v_paid numeric(16, 2);
  v_inv record;
  v_taxable numeric(16, 2);
  v_tax numeric(16, 2);
  v_total numeric(16, 2);
BEGIN
  SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT coalesce(sum(line_total), 0) INTO v_subtotal FROM public.invoice_items WHERE invoice_id = p_invoice_id;
  SELECT coalesce(sum(amount), 0) INTO v_paid FROM public.payments WHERE invoice_id = p_invoice_id;

  v_taxable := GREATEST(v_subtotal - v_inv.discount_amount, 0);
  v_tax := ROUND(v_taxable * v_inv.tax_rate / 100, 2);
  v_total := v_taxable + v_tax;

  UPDATE public.invoices
  SET subtotal = v_subtotal,
      tax_amount = v_tax,
      total = v_total,
      amount_paid = v_paid,
      status = CASE
        WHEN status IN ('void', 'draft') THEN status
        WHEN v_total > 0 AND v_paid >= v_total THEN 'paid'
        WHEN v_paid > 0 THEN 'partially_paid'
        WHEN status IN ('paid', 'partially_paid') THEN 'sent'
        ELSE status
      END
  WHERE id = p_invoice_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.tg_invoice_children_recalc()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.recalc_invoice_totals(coalesce(NEW.invoice_id, OLD.invoice_id));
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_invoice_items_recalc ON public.invoice_items;
CREATE TRIGGER trg_invoice_items_recalc
  AFTER INSERT OR UPDATE OR DELETE ON public.invoice_items
  FOR EACH ROW EXECUTE FUNCTION public.tg_invoice_children_recalc();

DROP TRIGGER IF EXISTS trg_payments_recalc ON public.payments;
CREATE TRIGGER trg_payments_recalc
  AFTER INSERT OR UPDATE OR DELETE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.tg_invoice_children_recalc();

CREATE OR REPLACE FUNCTION public.tg_invoice_rate_recalc()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.recalc_invoice_totals(NEW.id);
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_invoice_rate_recalc ON public.invoices;
CREATE TRIGGER trg_invoice_rate_recalc
  AFTER UPDATE OF discount_amount, tax_rate, status ON public.invoices
  FOR EACH ROW WHEN (pg_trigger_depth() = 0)
  EXECUTE FUNCTION public.tg_invoice_rate_recalc();

-- ---------------------------------------------------------------------------
-- 11. Incentive rules (sales incentive dashboard)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.incentive_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  department_id uuid NOT NULL REFERENCES public.departments(id) ON DELETE RESTRICT,
  rule jsonb NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  effective_from date NOT NULL DEFAULT current_date,
  effective_to date,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT incentive_rule_is_object CHECK (jsonb_typeof(rule) = 'object')
);

-- ---------------------------------------------------------------------------
-- 12. updated_at + audit triggers for the new tables
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'departments', 'employee_targets', 'leave_balances', 'leave_requests',
    'internal_requests', 'support_tickets', 'invoices', 'incentive_rules'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_updated_at_%I ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_updated_at_%I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();',
      tbl, tbl
    );
  END LOOP;

  FOREACH tbl IN ARRAY ARRAY[
    'departments', 'department_permissions', 'employee_targets', 'leave_balances',
    'leave_requests', 'internal_requests', 'support_tickets', 'invoices', 'payments', 'incentive_rules'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%I ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_audit_%I AFTER INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.tg_append_audit_log();',
      tbl, tbl
    );
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 13. Existing CMS tables: add workflow columns where missing.
--     Guarded: does nothing if a table does not exist in the target project.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['inquiries', 'consultations', 'product_queries', 'career_applications', 'blogs', 'careers']
  LOOP
    IF to_regclass(format('public.%I', tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;', tbl);
      IF tbl IN ('inquiries', 'consultations', 'product_queries', 'career_applications') THEN
        EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS assigned_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL;', tbl);
        EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS status text DEFAULT ''new'';', tbl);
        EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (assigned_to);', 'idx_' || tbl || '_assigned_to', tbl);
      END IF;
    END IF;
  END LOOP;
END $$;
