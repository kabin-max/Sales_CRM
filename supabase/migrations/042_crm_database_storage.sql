-- =============================================================================
-- 042: keep every CRM record in the database
--
-- Leads, notes, follow-ups, quotations, products, finance / support handoffs,
-- targets and workspace requests were saved only in the browser that made them.
-- This adds the missing tables and columns, the access rules, and one function
-- (crm_apply_changes) that saves a whole action at once or not at all.
--
-- crm_apply_changes runs as the signed-in user, so row security always applies.
-- Additive and idempotent: no rows are deleted. Deploy after 041 and before the
-- matching web app version.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Columns the app uses that were never created
-- ---------------------------------------------------------------------------
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS pan text,
  ADD COLUMN IF NOT EXISTS onboarded_value_npr numeric(16,2);

ALTER TABLE public.activities
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS calendar_status text,
  ADD COLUMN IF NOT EXISTS calendar_lead_text text,
  ADD COLUMN IF NOT EXISTS calendar_other_status text,
  ADD COLUMN IF NOT EXISTS calendar_description text;

-- A follow-up may belong to a lead that is not a client yet.
ALTER TABLE public.activities ALTER COLUMN client_id DROP NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'activities_lead_or_client') THEN
    ALTER TABLE public.activities ADD CONSTRAINT activities_lead_or_client
      CHECK (client_id IS NOT NULL OR lead_id IS NOT NULL) NOT VALID;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Access helpers. SECURITY DEFINER so policies do not recurse.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_is_sales_lead()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_department_team_lead('sales');
$$;

-- Admin, the Sales Team Lead, or the Sales person who owns the client / lead.
CREATE OR REPLACE FUNCTION public.crm_can_work_sales_record(p_client uuid, p_lead uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin()
    OR public.crm_is_sales_lead()
    OR (public.has_permission('lead.manage') AND (
      EXISTS (SELECT 1 FROM public.clients c WHERE c.id = p_client AND c.owner_id = auth.uid() AND NOT c.is_deleted)
      OR EXISTS (SELECT 1 FROM public.leads l WHERE l.id = p_lead AND l.owner_id = auth.uid() AND NOT l.is_deleted)
    ));
$$;

-- Handoffs: 'ops' is worked by Support, 'accounts' by Finance.
CREATE OR REPLACE FUNCTION public.crm_works_handoff(p_department text, p_assigned uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.status = 'active'
      AND public.handover_department_of(p.id) = CASE p_department WHEN 'ops' THEN 'support' WHEN 'accounts' THEN 'finance' END
      AND (p.org_role = 'team_lead' OR p_assigned IS NULL OR p_assigned = p.id)
  );
$$;

CREATE OR REPLACE FUNCTION public.crm_leads_department(p_department text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_active_user() AND public.is_department_team_lead(p_department);
$$;

-- ---------------------------------------------------------------------------
-- 3. Clients: the Sales Team Lead manages the whole team's clients
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS clients_sales_lead_select ON public.clients;
CREATE POLICY clients_sales_lead_select ON public.clients
  FOR SELECT TO authenticated USING (public.crm_is_sales_lead());
DROP POLICY IF EXISTS clients_sales_lead_insert ON public.clients;
CREATE POLICY clients_sales_lead_insert ON public.clients
  FOR INSERT TO authenticated WITH CHECK (public.crm_is_sales_lead());
DROP POLICY IF EXISTS clients_sales_lead_update ON public.clients;
CREATE POLICY clients_sales_lead_update ON public.clients
  FOR UPDATE TO authenticated USING (public.crm_is_sales_lead()) WITH CHECK (public.crm_is_sales_lead());

-- Same as 002, except that the Sales Team Lead may also choose the owner,
-- as long as the owner is an active Sales member.
CREATE OR REPLACE FUNCTION public.tg_clients_before_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_bypass boolean := coalesce(current_setting('digo.bypass_owner_lock', true), '') = 'on';
  v_lead boolean := public.crm_is_sales_lead();
BEGIN
  NEW.email_normalized := public.normalize_email(NEW.email);
  NEW.phone_normalized := public.normalize_phone(NEW.phone);
  NEW.updated_at := now();

  IF TG_OP = 'INSERT' THEN
    IF NOT public.is_admin() AND NOT v_lead THEN
      NEW.owner_id := auth.uid();
    END IF;
    NEW.created_by := coalesce(auth.uid(), NEW.owner_id);
  ELSE
    IF NOT public.is_admin() AND NOT v_bypass THEN
      IF NEW.owner_id IS DISTINCT FROM OLD.owner_id AND NOT v_lead THEN
        RAISE EXCEPTION 'Only a Team Lead or Admin can reassign client ownership';
      END IF;
      IF NEW.is_deleted = false AND OLD.is_deleted = true THEN
        RAISE EXCEPTION 'Only Admin can restore deleted client records';
      END IF;
    END IF;
    IF NEW.is_deleted = true AND OLD.is_deleted = false THEN
      NEW.deleted_at := now();
      NEW.deleted_by := auth.uid();
    ELSIF NEW.is_deleted = false AND OLD.is_deleted = true THEN
      NEW.deleted_at := NULL;
      NEW.deleted_by := NULL;
    END IF;
  END IF;

  IF v_lead AND NOT v_bypass
     AND (TG_OP = 'INSERT' OR NEW.owner_id IS DISTINCT FROM OLD.owner_id)
     AND NOT EXISTS (
       SELECT 1 FROM public.profiles p
       WHERE p.id = NEW.owner_id AND p.status = 'active' AND public.handover_department_of(p.id) = 'sales'
     ) THEN
    RAISE EXCEPTION 'FORBIDDEN: Clients can only be assigned to an active Sales team member.';
  END IF;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Leads: Team Lead may create for the team; normalise contact fields
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS leads_sales_lead_insert ON public.leads;
CREATE POLICY leads_sales_lead_insert ON public.leads
  FOR INSERT TO authenticated WITH CHECK (public.crm_is_sales_lead());

CREATE OR REPLACE FUNCTION public.tg_leads_before_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.email_normalized := public.normalize_email(NEW.email);
  NEW.phone_normalized := public.normalize_phone(NEW.phone);
  NEW.updated_at := now();
  IF public.crm_is_sales_lead()
     AND coalesce(current_setting('digo.bypass_owner_lock', true), '') <> 'on'
     AND (TG_OP = 'INSERT' OR NEW.owner_id IS DISTINCT FROM OLD.owner_id)
     AND NOT EXISTS (
       SELECT 1 FROM public.profiles p
       WHERE p.id = NEW.owner_id AND p.status = 'active' AND public.handover_department_of(p.id) = 'sales'
     ) THEN
    RAISE EXCEPTION 'FORBIDDEN: Leads can only be assigned to an active Sales team member.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_leads_before_write ON public.leads;
CREATE TRIGGER trg_leads_before_write BEFORE INSERT OR UPDATE ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.tg_leads_before_write();

-- ---------------------------------------------------------------------------
-- 5. Follow-ups: lead follow-ups count, not only client ones
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS activities_select ON public.activities;
CREATE POLICY activities_select ON public.activities
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.crm_is_sales_lead()
    OR (public.has_permission('lead.manage') AND is_deleted = false
        AND (user_id = auth.uid() OR public.crm_can_work_sales_record(client_id, lead_id)))
  );
DROP POLICY IF EXISTS activities_insert ON public.activities;
CREATE POLICY activities_insert ON public.activities
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR public.crm_is_sales_lead()
    OR (public.has_permission('lead.manage') AND user_id = auth.uid()
        AND public.crm_can_work_sales_record(client_id, lead_id))
  );
DROP POLICY IF EXISTS activities_update ON public.activities;
CREATE POLICY activities_update ON public.activities
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR public.crm_is_sales_lead()
    OR (public.has_permission('lead.manage') AND is_deleted = false
        AND (user_id = auth.uid() OR public.crm_can_work_sales_record(client_id, lead_id)))
  )
  WITH CHECK (
    public.is_admin()
    OR public.crm_is_sales_lead()
    OR (public.has_permission('lead.manage')
        AND (user_id = auth.uid() OR public.crm_can_work_sales_record(client_id, lead_id)))
  );

-- ---------------------------------------------------------------------------
-- 6. Products and price settings (everyone reads, Admin writes)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  business_line text NOT NULL,
  unit text NOT NULL DEFAULT 'unit',
  standard_price numeric(16,2) NOT NULL DEFAULT 0,
  minimum_price numeric(16,2) NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'NPR',
  vat_flag boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  is_aws_line boolean,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.price_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  distributor_discount_pct numeric NOT NULL DEFAULT 8,
  remittance_fx_pct numeric NOT NULL DEFAULT 15,
  minimum_margin_pct numeric NOT NULL DEFAULT 10,
  discount_limit_pct numeric NOT NULL DEFAULT 10,
  auto_send_ceiling_npr numeric NOT NULL DEFAULT 500000,
  validity_days_default int NOT NULL DEFAULT 15,
  validity_days_aws int NOT NULL DEFAULT 7,
  nrb_selling_rate numeric NOT NULL DEFAULT 135.5,
  quote_terms_text text NOT NULL DEFAULT '',
  effective_from date NOT NULL DEFAULT current_date,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL
);
INSERT INTO public.price_settings (id, quote_terms_text) VALUES (1,
  E'1. Validity: 15 days from issuance (7 days for AWS lines subject to USD FX fluctuations).\n'
  '2. Payment Terms: 100% advance for AWS resale credits and SaaS subscriptions; 50% advance for DevOps and consulting milestones.\n'
  '3. Tax: Prices quoted are subject to 13% Nepal Value Added Tax (VAT) unless statutory exemption certificate is provided.\n'
  '4. Currency & Exchange: AWS consumption is denominated in USD and invoiced in NPR at the prevailing NRB selling rate on date of invoice.\n'
  '5. Acceptance: Acceptance of this quotation via digital signature or written confirmation forms a binding agreement.')
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 7. Quotations
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.quotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  client_name text, company_name text, client_email text, client_phone text, client_pan text,
  number text NOT NULL,
  version int NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'draft',
  valid_until date,
  business_line text NOT NULL,
  currency text NOT NULL DEFAULT 'NPR',
  fx_rate numeric NOT NULL DEFAULT 1,
  subtotal numeric NOT NULL DEFAULT 0,
  discount_amount numeric NOT NULL DEFAULT 0,
  discount_pct numeric NOT NULL DEFAULT 0,
  vat_amount numeric NOT NULL DEFAULT 0,
  total numeric NOT NULL DEFAULT 0,
  total_usd numeric,
  cost numeric NOT NULL DEFAULT 0,
  margin numeric NOT NULL DEFAULT 0,
  margin_pct numeric NOT NULL DEFAULT 0,
  is_below_floor boolean NOT NULL DEFAULT false,
  requires_approval boolean NOT NULL DEFAULT false,
  approval_reasons text[] NOT NULL DEFAULT '{}',
  approval_status text NOT NULL DEFAULT 'not_required',
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at timestamptz,
  approval_notes text,
  public_link_token text NOT NULL UNIQUE,
  pdf_link text, notes text, terms_text text,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz, accepted_at timestamptz, accepted_by_name text, signatory_title text,
  UNIQUE (number, version)
);
CREATE INDEX IF NOT EXISTS idx_quotations_client ON public.quotations (client_id);

CREATE TABLE IF NOT EXISTS public.quotation_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_id uuid NOT NULL REFERENCES public.quotations(id) ON DELETE CASCADE,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  product_name text NOT NULL,
  description text NOT NULL DEFAULT '',
  business_line text NOT NULL,
  unit text NOT NULL DEFAULT 'unit',
  qty numeric NOT NULL DEFAULT 1,
  unit_price numeric NOT NULL DEFAULT 0,
  unit_cost numeric NOT NULL DEFAULT 0,
  discount_pct numeric NOT NULL DEFAULT 0,
  vat_applicable boolean NOT NULL DEFAULT true,
  subtotal numeric NOT NULL DEFAULT 0,
  is_aws_line boolean,
  aws_specs jsonb,
  sort_order bigint GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX IF NOT EXISTS idx_quotation_items_quote ON public.quotation_items (quotation_id);

CREATE TABLE IF NOT EXISTS public.quote_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quotation_id uuid NOT NULL REFERENCES public.quotations(id) ON DELETE CASCADE,
  event text NOT NULL,
  actor_name text, actor_ip text, notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_quote_events_quote ON public.quote_events (quotation_id, created_at);

CREATE TABLE IF NOT EXISTS public.crm_counters (name text PRIMARY KEY, value bigint NOT NULL);
ALTER TABLE public.crm_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_counters FROM anon, authenticated;

-- Two people quoting at once must not get the same number.
CREATE OR REPLACE FUNCTION public.crm_next_quote_number(p_prefix text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v bigint;
BEGIN
  IF NOT (public.is_admin() OR public.has_permission('quotation.manage')) THEN
    RAISE EXCEPTION 'FORBIDDEN: You cannot create quotations.';
  END IF;
  IF p_prefix !~ '^DS-QT-[0-9]{4}-$' THEN RAISE EXCEPTION 'Invalid quotation prefix.'; END IF;
  INSERT INTO public.crm_counters AS c (name, value) VALUES (p_prefix, 1)
  ON CONFLICT (name) DO UPDATE SET value = c.value + 1 RETURNING value INTO v;
  -- Skip numbers brought in from a browser import.
  WHILE EXISTS (SELECT 1 FROM public.quotations q WHERE q.number = p_prefix || lpad(v::text, 3, '0')) LOOP
    UPDATE public.crm_counters SET value = value + 1 WHERE name = p_prefix RETURNING value INTO v;
  END LOOP;
  RETURN p_prefix || lpad(v::text, greatest(3, length(v::text)), '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_can_edit_quotation(p_quotation uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.quotations q WHERE q.id = p_quotation AND (
      public.crm_can_work_sales_record(q.client_id, NULL)
      OR (q.created_by = auth.uid() AND public.has_permission('quotation.manage'))));
$$;

-- Approval belongs to Admin; acceptance to the customer (or Admin).
CREATE OR REPLACE FUNCTION public.tg_quotations_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  IF auth.uid() IS NULL OR public.is_admin()
     OR coalesce(current_setting('digo.quote_customer', true), '') = 'on' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := auth.uid();
    IF NEW.is_below_floor
       OR NEW.discount_pct > (SELECT discount_limit_pct FROM public.price_settings WHERE id = 1) THEN
      NEW.requires_approval := true;
    END IF;
    IF NEW.requires_approval AND NEW.approval_status <> 'pending' THEN
      NEW.approval_status := 'pending';
    END IF;
    IF NEW.approval_status = 'approved' OR NEW.status = 'accepted' THEN
      RAISE EXCEPTION 'FORBIDDEN: Only an Administrator can approve or accept a quotation.';
    END IF;
  ELSE
    IF NEW.approval_status IS DISTINCT FROM OLD.approval_status
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.requires_approval IS DISTINCT FROM OLD.requires_approval
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.client_id IS DISTINCT FROM OLD.client_id
       OR NEW.total IS DISTINCT FROM OLD.total
       OR NEW.discount_pct IS DISTINCT FROM OLD.discount_pct
       OR NEW.public_link_token IS DISTINCT FROM OLD.public_link_token
       OR (NEW.status = 'accepted' AND OLD.status <> 'accepted') THEN
      RAISE EXCEPTION 'FORBIDDEN: Only an Administrator can change this part of a quotation.';
    END IF;
  END IF;
  IF NEW.status = 'sent' AND NEW.approval_status IN ('pending', 'rejected') THEN
    RAISE EXCEPTION 'APPROVAL_REQUIRED: This quotation must be approved by an Administrator before sending.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_quotations_guard ON public.quotations;
CREATE TRIGGER trg_quotations_guard BEFORE INSERT OR UPDATE ON public.quotations
  FOR EACH ROW EXECUTE FUNCTION public.tg_quotations_guard();

-- Cost and margin are not readable from the table. The people who work on the
-- quotation get them here, because revising a quotation copies its costs.
CREATE OR REPLACE FUNCTION public.crm_quotation_costs()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH q AS (
    SELECT * FROM public.quotations
    WHERE public.is_active_user()
      AND (created_by = auth.uid() OR public.crm_can_work_sales_record(client_id, NULL))
  )
  SELECT jsonb_build_object(
    'quotations', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'cost', cost, 'margin', margin, 'margin_pct', margin_pct)) FROM q), '[]'),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'unit_cost', i.unit_cost))
                       FROM public.quotation_items i JOIN q ON q.id = i.quotation_id), '[]'));
$$;

-- ---------------------------------------------------------------------------
-- 8. Finance / Support handoff tasks
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.handoff_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  client_name text NOT NULL DEFAULT '',
  company_name text NOT NULL DEFAULT '',
  value_npr numeric NOT NULL DEFAULT 0,
  business_line text NOT NULL DEFAULT 'Digo Solution',
  department text NOT NULL CHECK (department IN ('ops', 'accounts')),
  task_type text NOT NULL,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending',
  assigned_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  assigned_name text,
  due_date date,
  completed_at timestamptz,
  completed_by text,
  notes text,
  aws_account_id text, cohort_name text, seats_count int,
  invoice_number text, invoice_amount_npr numeric, tds_amount_npr numeric,
  payment_status text, payment_due_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_handoff_tasks_queue ON public.handoff_tasks (department, status);
CREATE INDEX IF NOT EXISTS idx_handoff_tasks_client ON public.handoff_tasks (client_id);

CREATE OR REPLACE FUNCTION public.tg_handoff_tasks_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_team text := CASE NEW.department WHEN 'ops' THEN 'support' ELSE 'finance' END;
BEGIN
  NEW.updated_at := now();
  IF auth.uid() IS NULL OR public.is_admin() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'pending';
    NEW.completed_at := NULL;
    NEW.completed_by := NULL;
    IF NEW.department = 'accounts' THEN NEW.payment_status := 'unbilled'; END IF;
  ELSE
    IF NEW.client_id IS DISTINCT FROM OLD.client_id OR NEW.department IS DISTINCT FROM OLD.department THEN
      RAISE EXCEPTION 'FORBIDDEN: A handoff task cannot move to another client or team.';
    END IF;
    IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to AND NOT public.is_department_team_lead(v_team) THEN
      RAISE EXCEPTION 'FORBIDDEN: Only Team Leads or Admin can assign handoff tasks.';
    END IF;
  END IF;
  IF NEW.assigned_to IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to)
     AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = NEW.assigned_to AND p.status = 'active'
                     AND public.handover_department_of(p.id) = v_team) THEN
    RAISE EXCEPTION 'FORBIDDEN: Assign this task to an active member of the team that works it.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_handoff_tasks_guard ON public.handoff_tasks;
CREATE TRIGGER trg_handoff_tasks_guard BEFORE INSERT OR UPDATE ON public.handoff_tasks
  FOR EACH ROW EXECUTE FUNCTION public.tg_handoff_tasks_guard();

-- ---------------------------------------------------------------------------
-- 9. Workspace leave and internal requests (all departments)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workspace_leave_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  employee text NOT NULL, dept text NOT NULL, dept_code text NOT NULL,
  type text NOT NULL, dates text NOT NULL,
  start_date date NOT NULL, end_date date NOT NULL,
  days numeric(5,1) NOT NULL DEFAULT 1,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  decided_at timestamptz
);
CREATE TABLE IF NOT EXISTS public.workspace_internal_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  employee text NOT NULL, dept text NOT NULL, dept_code text NOT NULL,
  type text NOT NULL DEFAULT 'other',
  subject text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  created date NOT NULL DEFAULT current_date,
  handled_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz DEFAULT now()
);

-- The requester's department comes from their profile, never from the browser.
CREATE OR REPLACE FUNCTION public.tg_workspace_request_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.dept_code := public.handover_department_of(NEW.user_id);
  ELSIF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.dept_code IS DISTINCT FROM OLD.dept_code THEN
    RAISE EXCEPTION 'FORBIDDEN: The requester cannot be changed.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_workspace_leave_guard ON public.workspace_leave_requests;
CREATE TRIGGER trg_workspace_leave_guard BEFORE INSERT OR UPDATE ON public.workspace_leave_requests
  FOR EACH ROW EXECUTE FUNCTION public.tg_workspace_request_guard();
DROP TRIGGER IF EXISTS trg_workspace_internal_guard ON public.workspace_internal_requests;
CREATE TRIGGER trg_workspace_internal_guard BEFORE INSERT OR UPDATE ON public.workspace_internal_requests
  FOR EACH ROW EXECUTE FUNCTION public.tg_workspace_request_guard();

-- ---------------------------------------------------------------------------
-- 10. Row security and grants for the new tables
-- ---------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['products','price_settings','quotations','quotation_items','quote_events',
                           'handoff_tasks','workspace_leave_requests','workspace_internal_requests'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO authenticated', t);
  END LOOP;
END $$;

-- Hide cost columns: replace the table-wide SELECT with a column list.
REVOKE SELECT ON public.quotations, public.quotation_items FROM authenticated;
DO $$
DECLARE v_cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ',') INTO v_cols FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'quotations' AND column_name NOT IN ('cost','margin','margin_pct');
  EXECUTE format('GRANT SELECT (%s) ON public.quotations TO authenticated', v_cols);
  SELECT string_agg(quote_ident(column_name), ',') INTO v_cols FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'quotation_items' AND column_name <> 'unit_cost';
  EXECUTE format('GRANT SELECT (%s) ON public.quotation_items TO authenticated', v_cols);
END $$;

GRANT SELECT, INSERT, UPDATE ON public.leads, public.clients, public.activities, public.lead_notes TO authenticated;
GRANT SELECT, INSERT ON public.lead_activities TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.employee_targets, public.sales_targets TO authenticated;

DROP POLICY IF EXISTS products_select ON public.products;
CREATE POLICY products_select ON public.products FOR SELECT TO authenticated USING (public.is_active_user());
DROP POLICY IF EXISTS products_insert ON public.products;
CREATE POLICY products_insert ON public.products FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS products_update ON public.products;
CREATE POLICY products_update ON public.products FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS price_settings_select ON public.price_settings;
CREATE POLICY price_settings_select ON public.price_settings FOR SELECT TO authenticated USING (public.is_active_user());
DROP POLICY IF EXISTS price_settings_update ON public.price_settings;
CREATE POLICY price_settings_update ON public.price_settings FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS quotations_select ON public.quotations;
CREATE POLICY quotations_select ON public.quotations FOR SELECT TO authenticated USING (
  public.crm_can_work_sales_record(client_id, NULL)
  OR (public.is_active_user() AND created_by = auth.uid())
  OR public.has_permission('quotation.view'));
DROP POLICY IF EXISTS quotations_insert ON public.quotations;
CREATE POLICY quotations_insert ON public.quotations FOR INSERT TO authenticated
  WITH CHECK (public.crm_can_work_sales_record(client_id, NULL));
DROP POLICY IF EXISTS quotations_update ON public.quotations;
CREATE POLICY quotations_update ON public.quotations FOR UPDATE TO authenticated
  USING (public.crm_can_work_sales_record(client_id, NULL) OR (created_by = auth.uid() AND public.has_permission('quotation.manage')))
  WITH CHECK (public.crm_can_work_sales_record(client_id, NULL) OR (created_by = auth.uid() AND public.has_permission('quotation.manage')));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['quotation_items', 'quote_events'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.quotations q WHERE q.id = quotation_id))', t || '_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.crm_can_edit_quotation(quotation_id))', t || '_insert', t);
    EXECUTE format('REVOKE UPDATE ON public.%I FROM authenticated', t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS handoff_tasks_select ON public.handoff_tasks;
CREATE POLICY handoff_tasks_select ON public.handoff_tasks FOR SELECT TO authenticated USING (
  public.crm_works_handoff(department, assigned_to) OR public.crm_can_work_sales_record(client_id, NULL));
DROP POLICY IF EXISTS handoff_tasks_insert ON public.handoff_tasks;
CREATE POLICY handoff_tasks_insert ON public.handoff_tasks FOR INSERT TO authenticated
  WITH CHECK (public.crm_can_work_sales_record(client_id, NULL));
DROP POLICY IF EXISTS handoff_tasks_update ON public.handoff_tasks;
CREATE POLICY handoff_tasks_update ON public.handoff_tasks FOR UPDATE TO authenticated
  USING (public.crm_works_handoff(department, assigned_to)) WITH CHECK (public.crm_works_handoff(department, assigned_to));

DROP POLICY IF EXISTS workspace_leave_select ON public.workspace_leave_requests;
CREATE POLICY workspace_leave_select ON public.workspace_leave_requests FOR SELECT TO authenticated USING (
  public.is_admin() OR (public.is_active_user() AND user_id = auth.uid())
  OR public.has_permission('leave.approve') OR public.crm_leads_department(dept_code));
DROP POLICY IF EXISTS workspace_leave_insert ON public.workspace_leave_requests;
CREATE POLICY workspace_leave_insert ON public.workspace_leave_requests FOR INSERT TO authenticated WITH CHECK (
  public.is_active_user() AND user_id = auth.uid() AND status = 'pending' AND decided_by IS NULL);
DROP POLICY IF EXISTS workspace_leave_update ON public.workspace_leave_requests;
CREATE POLICY workspace_leave_update ON public.workspace_leave_requests FOR UPDATE TO authenticated
  USING (public.is_admin() OR (public.has_permission('leave.approve') AND user_id <> auth.uid()))
  WITH CHECK (public.is_admin() OR (public.has_permission('leave.approve') AND user_id <> auth.uid()));

DROP POLICY IF EXISTS workspace_internal_select ON public.workspace_internal_requests;
CREATE POLICY workspace_internal_select ON public.workspace_internal_requests FOR SELECT TO authenticated USING (
  public.is_admin() OR (public.is_active_user() AND user_id = auth.uid()) OR public.crm_leads_department(dept_code));
DROP POLICY IF EXISTS workspace_internal_insert ON public.workspace_internal_requests;
CREATE POLICY workspace_internal_insert ON public.workspace_internal_requests FOR INSERT TO authenticated WITH CHECK (
  public.is_active_user() AND user_id = auth.uid() AND status = 'open' AND handled_by IS NULL);
DROP POLICY IF EXISTS workspace_internal_update ON public.workspace_internal_requests;
CREATE POLICY workspace_internal_update ON public.workspace_internal_requests FOR UPDATE TO authenticated
  USING (public.is_admin() OR (public.crm_leads_department(dept_code) AND user_id <> auth.uid()))
  WITH CHECK (public.is_admin() OR (public.crm_leads_department(dept_code) AND user_id <> auth.uid()));

-- Team Leads read their own department's targets. The two policies from 006 let
-- every Team Lead read and change all departments' employee targets; the Admin
-- policies from 012 stay in place.
DROP POLICY IF EXISTS emp_targets_select ON public.employee_targets;
DROP POLICY IF EXISTS emp_targets_write ON public.employee_targets;
DROP POLICY IF EXISTS department_targets_lead_select ON public.department_targets;
CREATE POLICY department_targets_lead_select ON public.department_targets
  FOR SELECT TO authenticated USING (public.crm_leads_department(department_code));
DROP POLICY IF EXISTS employee_targets_lead_select ON public.employee_targets;
CREATE POLICY employee_targets_lead_select ON public.employee_targets
  FOR SELECT TO authenticated USING (public.crm_leads_department(public.handover_department_of(user_id)));

-- Admin uploads records that were saved in a browser before this migration,
-- keeping who originally wrote them.
DROP POLICY IF EXISTS lead_notes_admin_insert ON public.lead_notes;
CREATE POLICY lead_notes_admin_insert ON public.lead_notes FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS lead_activities_admin_insert ON public.lead_activities;
CREATE POLICY lead_activities_admin_insert ON public.lead_activities FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS workspace_leave_admin_insert ON public.workspace_leave_requests;
CREATE POLICY workspace_leave_admin_insert ON public.workspace_leave_requests FOR INSERT TO authenticated WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS workspace_internal_admin_insert ON public.workspace_internal_requests;
CREATE POLICY workspace_internal_admin_insert ON public.workspace_internal_requests FOR INSERT TO authenticated WITH CHECK (public.is_admin());

-- Change history for tables that had none.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['leads','lead_notes','products','quotations','handoff_tasks','department_targets',
                           'employee_targets','workspace_leave_requests','workspace_internal_requests'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%I ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER trg_audit_%I AFTER INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.tg_append_audit_log()', t, t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 11. Lead duplicate check across the whole team (reveals only the owner name)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_check_duplicate_lead(p_phone text, p_email text, p_pan text, p_exclude uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_phone text := nullif(public.normalize_phone(p_phone), '');
  v_email text := nullif(public.normalize_email(p_email), '');
  v_pan text := nullif(upper(regexp_replace(coalesce(p_pan, ''), '\s', '', 'g')), '');
  v_out jsonb;
BEGIN
  IF NOT (public.is_admin() OR public.has_permission('lead.manage')) THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the Sales department can manage leads.';
  END IF;
  SELECT jsonb_build_object('is_duplicate', true, 'match_field', m.field,
      'owner_name', coalesce(p.full_name, 'Another Representative'), 'matched_name', m.name,
      'client_id', CASE WHEN m.client_id IS NOT NULL AND public.crm_can_work_sales_record(m.client_id, NULL) THEN m.client_id END)
  INTO v_out
  FROM (
    SELECT 1 AS ord, l.owner_id, l.name, NULL::uuid AS client_id,
      CASE WHEN upper(regexp_replace(coalesce(l.pan, ''), '\s', '', 'g')) = v_pan THEN 'pan'
           WHEN l.phone_normalized = v_phone THEN 'phone' ELSE 'email' END AS field
    FROM public.leads l
    WHERE NOT l.is_deleted AND l.id IS DISTINCT FROM p_exclude
      AND (l.phone_normalized = v_phone OR l.email_normalized = v_email
           OR upper(regexp_replace(coalesce(l.pan, ''), '\s', '', 'g')) = v_pan)
    UNION ALL
    SELECT 2, c.owner_id, c.contact_name, c.id, CASE WHEN c.phone_normalized = v_phone THEN 'phone' ELSE 'email' END
    FROM public.clients c
    WHERE NOT c.is_deleted AND (c.phone_normalized = v_phone OR c.email_normalized = v_email)
  ) m LEFT JOIN public.profiles p ON p.id = m.owner_id
  ORDER BY m.ord LIMIT 1;
  RETURN coalesce(v_out, jsonb_build_object('is_duplicate', false));
END;
$$;

-- ---------------------------------------------------------------------------
-- 12. Customer quotation link (no login; the 128-bit token is the credential)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_quote_by_token(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE q public.quotations;
BEGIN
  IF length(coalesce(p_token, '')) < 30 THEN RETURN NULL; END IF;
  SELECT * INTO q FROM public.quotations WHERE public_link_token = p_token;
  IF NOT FOUND OR q.status IN ('draft', 'awaiting_approval') OR q.approval_status IN ('pending', 'rejected') THEN RETURN NULL; END IF;
  IF q.status = 'sent' AND q.valid_until < (now() AT TIME ZONE 'Asia/Kathmandu')::date THEN
    PERFORM set_config('digo.quote_customer', 'on', true);
    UPDATE public.quotations SET status = 'expired' WHERE id = q.id RETURNING * INTO q;
    PERFORM set_config('digo.quote_customer', '', true);
  END IF;
  RETURN jsonb_build_object(
    'quotation', to_jsonb(q) - ARRAY['cost','margin','margin_pct','is_below_floor','approval_reasons','approval_notes','approved_by']
                 || '{"cost":0,"margin":0,"margin_pct":0,"is_below_floor":false,"approval_reasons":[]}'::jsonb,
    'items', coalesce((SELECT jsonb_agg(to_jsonb(i) - 'unit_cost' - 'sort_order' || '{"unit_cost":0}'::jsonb ORDER BY i.sort_order)
                       FROM public.quotation_items i WHERE i.quotation_id = q.id), '[]'),
    'settings', (SELECT jsonb_build_object('id', 1, 'quote_terms_text', s.quote_terms_text) FROM public.price_settings s WHERE s.id = 1),
    'events', coalesce((SELECT jsonb_agg(to_jsonb(e) - 'actor_ip' ORDER BY e.created_at) FROM public.quote_events e
                        WHERE e.quotation_id = q.id AND e.event IN ('sent','viewed','accepted','change_requested','expired')), '[]'));
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_quote_respond(p_token text, p_accept boolean, p_name text, p_title text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  q public.quotations;
  v_view jsonb := public.crm_quote_by_token(p_token);
  v_today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
  v_who text := left(nullif(trim(coalesce(p_name, '')), ''), 200);
BEGIN
  IF v_view IS NULL THEN RAISE EXCEPTION 'Invalid or non-existent quotation link.'; END IF;
  SELECT * INTO q FROM public.quotations WHERE public_link_token = p_token FOR UPDATE;
  IF q.status = 'accepted' THEN RETURN v_view -> 'quotation'; END IF;
  IF q.status <> 'sent' THEN RAISE EXCEPTION 'This quotation is no longer open. Please contact Digo Solution for a revised quotation.'; END IF;

  IF p_accept THEN
    IF v_who IS NULL THEN RAISE EXCEPTION 'Enter your name to accept the quotation.'; END IF;
    PERFORM set_config('digo.quote_customer', 'on', true);
    UPDATE public.quotations SET status = 'accepted', accepted_at = now(), accepted_by_name = v_who,
      signatory_title = coalesce(left(nullif(trim(p_title), ''), 200), 'Authorized Signatory') WHERE id = q.id;
    PERFORM set_config('digo.quote_customer', '', true);
    INSERT INTO public.quote_events (quotation_id, event, actor_name, notes)
      VALUES (q.id, 'accepted', v_who, 'Customer accepted online.');
    INSERT INTO public.activities (client_id, user_id, type, summary, outcome, is_task, due_at) VALUES
      (q.client_id, q.created_by, 'follow_up', '[Handoff: Ops] Technical Setup & Kickoff: ' || coalesce(q.company_name, q.client_name, ''),
       'Quotation ' || q.number || ' accepted.', true, v_today + 2),
      (q.client_id, q.created_by, 'follow_up', '[Handoff: Accounts] Tax Invoice Generation: ' || q.number,
       'Quotation ' || q.number || ' accepted by ' || v_who || '. Issue VAT invoice.', true, v_today + 1);
  ELSE
    -- One open change request at a time, so the link cannot be used to flood the rep.
    IF EXISTS (SELECT 1 FROM public.quote_events e WHERE e.quotation_id = q.id AND e.event = 'change_requested'
               AND e.created_at > now() - interval '10 minutes') THEN
      RAISE EXCEPTION 'Your change request was already sent. We will contact you soon.';
    END IF;
    INSERT INTO public.quote_events (quotation_id, event, actor_name, notes)
      VALUES (q.id, 'change_requested', coalesce(q.client_name, 'Customer'), left(coalesce(p_reason, ''), 2000));
    INSERT INTO public.activities (client_id, user_id, type, summary, outcome, is_task, due_at) VALUES
      (q.client_id, q.created_by, 'follow_up', 'Quotation Revision Requested: ' || coalesce(q.company_name, q.client_name, ''),
       'Customer requested changes on ' || q.number || ': ' || left(coalesce(p_reason, ''), 2000), true, v_today + 1);
  END IF;
  RETURN public.crm_quote_by_token(p_token) -> 'quotation';
END;
$$;

-- ---------------------------------------------------------------------------
-- 13. Save one action: every change is stored, or none is.
--     p_changes: [{ "table", "op": insert|update|delete, "id", "row": {col: value} }]
--     SECURITY INVOKER: row security decides what the caller may write.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_apply_changes(p_changes jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  c jsonb;
  v_table text;
  v_row jsonb;
  v_cols text;
  v_count int;
  v_total int := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'UNAUTHORIZED: Please sign in again.'; END IF;
  IF jsonb_typeof(p_changes) IS DISTINCT FROM 'array' OR jsonb_array_length(p_changes) > 20000 THEN
    RAISE EXCEPTION 'Invalid change list.';
  END IF;

  FOR c IN SELECT value FROM jsonb_array_elements(p_changes) LOOP
    v_table := c ->> 'table';
    v_row := coalesce(c -> 'row', '{}'::jsonb);
    IF v_table IS NULL OR v_table NOT IN ('clients','leads','lead_notes','lead_activities','activities','products',
        'price_settings','quotations','quotation_items','quote_events','handoff_tasks','department_targets',
        'employee_targets','sales_targets','workspace_leave_requests','workspace_internal_requests','profiles') THEN
      RAISE EXCEPTION 'Table % cannot be changed here.', v_table;
    END IF;
    IF v_table = 'profiles' AND v_row ? 'department_code' THEN
      v_row := v_row || jsonb_build_object('department_id', public.department_id_for_code(v_row ->> 'department_code'));
    END IF;

    SELECT string_agg(quote_ident(k), ',') INTO v_cols FROM jsonb_object_keys(v_row) AS k;

    IF c ->> 'op' = 'insert' AND v_table NOT IN ('profiles', 'price_settings') THEN
      EXECUTE format('INSERT INTO public.%I (%s) SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1)',
        v_table, v_cols, v_cols, v_table) USING v_row;
      v_count := 1;
    ELSIF c ->> 'op' = 'update' AND v_cols IS NOT NULL THEN
      EXECUTE format('UPDATE public.%I SET (%s) = (SELECT %s FROM jsonb_populate_record(NULL::public.%I, $1)) WHERE id::text = $2',
        v_table, v_cols, v_cols, v_table) USING v_row, c ->> 'id';
      GET DIAGNOSTICS v_count = ROW_COUNT;
    ELSIF c ->> 'op' = 'delete' AND v_table = 'department_targets' THEN
      DELETE FROM public.department_targets WHERE id::text = c ->> 'id';
      GET DIAGNOSTICS v_count = ROW_COUNT;
    ELSE
      RAISE EXCEPTION 'Unsupported change.';
    END IF;

    IF v_count = 0 THEN
      RAISE EXCEPTION 'FORBIDDEN: This record was changed, removed, or is not yours to edit (%).', v_table
        USING ERRCODE = '42501';
    END IF;
    v_total := v_total + v_count;
  END LOOP;
  RETURN v_total;
END;
$$;

-- ---------------------------------------------------------------------------
-- 14. Everything the signed-in person may see, in one request.
--     SECURITY INVOKER: row security filters every list.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_load_state()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_out jsonb := '{}'::jsonb;
  v_rows jsonb;
  v_cols text;
  r record;
BEGIN
  IF NOT public.is_active_user() THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Please sign in again.';
  END IF;
  FOR r IN SELECT * FROM (VALUES
      ('profiles', 'full_name'), ('clients', 'created_at DESC'), ('leads', 'created_at DESC'),
      ('lead_notes', 'created_at'), ('lead_activities', 'created_at'), ('activities', 'created_at DESC'),
      ('products', 'created_at'), ('price_settings', 'id'), ('quotations', 'created_at'),
      ('quotation_items', 'sort_order'), ('quote_events', 'created_at'), ('handoff_tasks', 'created_at DESC'),
      ('department_targets', 'created_at'), ('employee_targets', 'created_at'), ('sales_targets', 'created_at'),
      ('workspace_leave_requests', 'created_at DESC'), ('workspace_internal_requests', 'updated_at DESC')
    ) AS t(name, sort) LOOP
    -- Name the columns, because cost columns are not granted.
    SELECT string_agg(quote_ident(a.attname), ',' ORDER BY a.attnum) INTO v_cols
    FROM pg_attribute a
    WHERE a.attrelid = ('public.' || r.name)::regclass AND a.attnum > 0 AND NOT a.attisdropped
      AND has_column_privilege(a.attrelid, a.attnum, 'SELECT');
    EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(x)), ''[]'') FROM (SELECT %s FROM public.%I ORDER BY %s) x',
      v_cols, r.name, r.sort) INTO v_rows;
    v_out := v_out || jsonb_build_object(r.name, v_rows);
  END LOOP;
  RETURN v_out || jsonb_build_object('quotation_costs', public.crm_quotation_costs());
END;
$$;

-- ---------------------------------------------------------------------------
-- 15. Who may call what
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  public.crm_is_sales_lead(), public.crm_can_work_sales_record(uuid, uuid), public.crm_works_handoff(text, uuid),
  public.crm_leads_department(text), public.crm_next_quote_number(text), public.crm_can_edit_quotation(uuid),
  public.crm_quotation_costs(), public.crm_check_duplicate_lead(text, text, text, uuid), public.crm_apply_changes(jsonb),
  public.crm_load_state(), public.crm_quote_by_token(text), public.crm_quote_respond(text, boolean, text, text, text)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.crm_is_sales_lead(), public.crm_can_work_sales_record(uuid, uuid), public.crm_works_handoff(text, uuid),
  public.crm_leads_department(text), public.crm_next_quote_number(text), public.crm_can_edit_quotation(uuid),
  public.crm_quotation_costs(), public.crm_check_duplicate_lead(text, text, text, uuid), public.crm_apply_changes(jsonb),
  public.crm_load_state()
TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_quote_by_token(text), public.crm_quote_respond(text, boolean, text, text, text)
TO anon, authenticated;

COMMIT;
