-- Migration 022: Sales Lead Pipeline (board, notes, activity timeline)
-- Additive and idempotent. Local mode parity lives in crmStore.ts.

BEGIN;

-- 1. Pipeline fields on leads
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'medium'
  CHECK (priority IN ('low', 'medium', 'high', 'urgent'));
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS expected_value_npr numeric;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}';
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS board_position numeric NOT NULL DEFAULT 0;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS denied_reason text;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS denied_at timestamptz;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS denied_by uuid REFERENCES public.profiles(id);

CREATE INDEX IF NOT EXISTS idx_leads_board_column
  ON public.leads (status, board_position) WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_leads_followup_date
  ON public.leads (followup_date) WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_leads_owner_followup
  ON public.leads (owner_id, followup_date) WHERE is_deleted = false;

-- 2. Lead notes
CREATE TABLE IF NOT EXISTS public.lead_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES public.profiles(id),
  body text NOT NULL CHECK (length(btrim(body)) > 0),
  kind text NOT NULL DEFAULT 'note' CHECK (kind IN ('note', 'system')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  is_deleted boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS idx_lead_notes_lead_created
  ON public.lead_notes (lead_id, created_at DESC);

-- 3. Lead activity timeline (append-only)
CREATE TABLE IF NOT EXISTS public.lead_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.profiles(id),
  type text NOT NULL CHECK (type IN (
    'created', 'status_changed', 'note_added', 'followup_added',
    'followup_completed', 'field_edited', 'reassigned', 'converted',
    'denied', 'reopened'
  )),
  body text NOT NULL DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lead_activities_lead_created
  ON public.lead_activities (lead_id, created_at DESC);

-- 4. RLS: same visibility as leads (admin, owner, Sales team lead)
ALTER TABLE public.lead_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_activities ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS lead_notes_select ON public.lead_notes;
CREATE POLICY lead_notes_select ON public.lead_notes
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.is_department_team_lead('sales')
    OR EXISTS (
      SELECT 1 FROM public.leads l
      WHERE l.id = lead_notes.lead_id AND l.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS lead_notes_insert ON public.lead_notes;
CREATE POLICY lead_notes_insert ON public.lead_notes
  FOR INSERT TO authenticated
  WITH CHECK (
    author_id = auth.uid()
    AND (
      public.is_admin()
      OR public.is_department_team_lead('sales')
      OR EXISTS (
        SELECT 1 FROM public.leads l
        WHERE l.id = lead_notes.lead_id AND l.owner_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS lead_notes_update ON public.lead_notes;
CREATE POLICY lead_notes_update ON public.lead_notes
  FOR UPDATE TO authenticated
  USING (author_id = auth.uid() OR public.is_admin())
  WITH CHECK (author_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS lead_activities_select ON public.lead_activities;
CREATE POLICY lead_activities_select ON public.lead_activities
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.is_department_team_lead('sales')
    OR EXISTS (
      SELECT 1 FROM public.leads l
      WHERE l.id = lead_activities.lead_id AND l.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS lead_activities_insert ON public.lead_activities;
CREATE POLICY lead_activities_insert ON public.lead_activities
  FOR INSERT TO authenticated
  WITH CHECK (
    actor_id = auth.uid()
    AND (
      public.is_admin()
      OR public.is_department_team_lead('sales')
      OR EXISTS (
        SELECT 1 FROM public.leads l
        WHERE l.id = lead_activities.lead_id AND l.owner_id = auth.uid()
      )
    )
  );

-- 5. Ensure clients has the pipeline/conversion columns used by the app.
--    (These are present in the local CrmDatabaseState but not in 001.)
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS city text;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS services text[] NOT NULL DEFAULT '{}';
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS source_lead_id uuid
  REFERENCES public.leads(id) ON DELETE SET NULL;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS converted_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_clients_source_lead
  ON public.clients (source_lead_id) WHERE source_lead_id IS NOT NULL;

-- The conversion below links a lead's earlier activities to the new client.
ALTER TABLE public.activities ADD COLUMN IF NOT EXISTS lead_id uuid
  REFERENCES public.leads(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_activities_lead
  ON public.activities (lead_id) WHERE lead_id IS NOT NULL;

-- 6. Transactional conversion RPC (mirrors crmStore.convertLeadToClientDeal)
CREATE OR REPLACE FUNCTION public.convert_lead_to_client(
  p_lead_id uuid,
  p_deal_title text DEFAULT NULL,
  p_deal_value_npr numeric DEFAULT 250000,
  p_currency text DEFAULT 'NPR',
  p_expected_close_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_actor uuid := auth.uid();
  v_lead leads%ROWTYPE;
  v_client clients%ROWTYPE;
  v_deal deals%ROWTYPE;
  v_now timestamptz := now();
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED';
  END IF;

  SELECT * INTO v_lead FROM public.leads WHERE id = p_lead_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LEAD_NOT_FOUND';
  END IF;

  IF NOT (
    public.is_admin()
    OR v_lead.owner_id = v_actor
    OR public.is_department_team_lead('sales')
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;

  -- Idempotent: return the existing conversion.
  IF v_lead.converted_client_id IS NOT NULL THEN
    SELECT * INTO v_client FROM public.clients WHERE id = v_lead.converted_client_id;
    SELECT * INTO v_deal FROM public.deals WHERE id = v_lead.converted_deal_id;
    RETURN jsonb_build_object(
      'client', to_jsonb(v_client),
      'deal', to_jsonb(v_deal),
      'lead', to_jsonb(v_lead),
      'already_converted', true
    );
  END IF;

  IF v_lead.status = 'disqualified' THEN
    RAISE EXCEPTION 'LEAD_NOT_INTERESTED';
  END IF;

  INSERT INTO public.clients (
    owner_id, contact_name, company_name, phone, phone_normalized,
    email, email_normalized, city, source, services, notes,
    source_lead_id, converted_at, created_by, created_at, updated_at
  ) VALUES (
    v_lead.owner_id, v_lead.name, v_lead.company_name, v_lead.phone,
    v_lead.phone_normalized, v_lead.email, v_lead.email_normalized,
    v_lead.city, v_lead.source, v_lead.interests,
    'Converted from lead ' || v_lead.id::text,
    v_lead.id, v_now, v_actor, v_now, v_now
  )
  RETURNING * INTO v_client;

  INSERT INTO public.deals (
    client_id, owner_id, title, stage, currency, deal_value,
    exchange_rate_to_npr, expected_close_date, created_by, created_at, updated_at
  ) VALUES (
    v_client.id, v_lead.owner_id,
    COALESCE(p_deal_title, v_lead.company_name || ' - ' || COALESCE(v_lead.interests[1], 'Engagement')),
    'contacted',
    COALESCE(p_currency, 'NPR')::public.currency_code,
    COALESCE(p_deal_value_npr, 250000),
    1.0,
    p_expected_close_date,
    v_actor, v_now, v_now
  )
  RETURNING * INTO v_deal;

  UPDATE public.leads
  SET status = 'converted',
      converted_client_id = v_client.id,
      converted_deal_id = v_deal.id,
      converted_at = v_now,
      updated_at = v_now
  WHERE id = v_lead.id
  RETURNING * INTO v_lead;

  UPDATE public.activities
  SET client_id = v_client.id,
      deal_id = COALESCE(deal_id, v_deal.id),
      updated_at = v_now
  WHERE lead_id = v_lead.id;

  INSERT INTO public.lead_activities (lead_id, actor_id, type, body, metadata)
  VALUES (
    v_lead.id, v_actor, 'converted',
    'Converted to client ' || v_client.company_name,
    jsonb_build_object('client_id', v_client.id, 'deal_id', v_deal.id)
  );

  RETURN jsonb_build_object(
    'client', to_jsonb(v_client),
    'deal', to_jsonb(v_deal),
    'lead', to_jsonb(v_lead),
    'already_converted', false
  );
END;
$fn$;

GRANT EXECUTE ON FUNCTION public.convert_lead_to_client(uuid, text, numeric, text, date)
  TO authenticated;

COMMIT;
