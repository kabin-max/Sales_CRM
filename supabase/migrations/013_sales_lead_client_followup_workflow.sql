-- Migration 013: Sales Lead -> Client -> Follow-up Workflow
-- Idempotent schema + transactional convert RPC.

BEGIN;

-- 1. Leads table (previously local-only)
CREATE TABLE IF NOT EXISTS public.leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  name text NOT NULL,
  company_name text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  phone_normalized text,
  email text NOT NULL DEFAULT '',
  email_normalized text,
  city text NOT NULL DEFAULT '',
  pan text,
  source text NOT NULL DEFAULT 'other',
  interests text[] NOT NULL DEFAULT '{}',
  marketing_consent boolean NOT NULL DEFAULT false,
  notes text NOT NULL DEFAULT '',
  estimated_value_npr numeric,
  followup_date date,
  calendar_status text,
  calendar_lead_text text,
  calendar_other_status text,
  calendar_description text,
  status text NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'contacted', 'qualified', 'converted', 'disqualified')),
  first_contacted_at timestamptz,
  converted_client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  converted_deal_id uuid REFERENCES public.deals(id) ON DELETE SET NULL,
  converted_at timestamptz,
  is_deleted boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_leads_owner_status
  ON public.leads (owner_id, status) WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_leads_converted_client
  ON public.leads (converted_client_id) WHERE converted_client_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_unique_phone
  ON public.leads (phone_normalized)
  WHERE phone_normalized IS NOT NULL AND phone_normalized <> '' AND is_deleted = false;
CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_unique_email
  ON public.leads (email_normalized)
  WHERE email_normalized IS NOT NULL AND email_normalized <> '' AND is_deleted = false;

ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS leads_sales_select ON public.leads;
CREATE POLICY leads_sales_select ON public.leads
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR owner_id = auth.uid()
    OR public.is_department_team_lead('sales')
  );

DROP POLICY IF EXISTS leads_sales_insert ON public.leads;
CREATE POLICY leads_sales_insert ON public.leads
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (owner_id = auth.uid() AND public.has_permission('lead.manage'))
  );

DROP POLICY IF EXISTS leads_sales_update ON public.leads;
CREATE POLICY leads_sales_update ON public.leads
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR owner_id = auth.uid()
    OR public.is_department_team_lead('sales')
  )
  WITH CHECK (
    public.is_admin()
    OR (owner_id = auth.uid() AND public.has_permission('lead.manage'))
    OR public.is_department_team_lead('sales')
  );

COMMIT;
