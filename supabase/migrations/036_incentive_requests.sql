-- =============================================================================
-- 036 — Incentive requests
--
-- Until now incentive requests were kept only in the browser that created them,
-- so a team lead or HR on another computer never saw them. This gives them one
-- shared table. Workflow: Employee -> department Team Lead -> HR Team Lead.
--
-- Staff can only read the rows meant for them; every change goes through the
-- two functions below, which check who is asking. Mirrors crmStore.ts.
-- Deploy after 034, before the matching web app version. Idempotent.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.incentive_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  employee_name text NOT NULL,
  employee_email text NOT NULL,
  dept_code text NOT NULL,
  period_month text NOT NULL CHECK (period_month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  requested_amount_npr numeric(14,2) CHECK (requested_amount_npr > 0),
  note text NOT NULL DEFAULT '',
  target_snapshot jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending_team_lead'
    CHECK (status IN ('pending_team_lead','forwarded_to_hr','approved','rejected')),
  team_lead_reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  team_lead_reviewed_by_name text,
  team_lead_reviewed_at timestamptz,
  team_lead_note text,
  hr_reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  hr_reviewed_by_name text,
  hr_reviewed_at timestamptz,
  hr_note text,
  rejection_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One live request per employee and month; a rejected one may be sent again.
CREATE UNIQUE INDEX IF NOT EXISTS incentive_requests_one_active
  ON public.incentive_requests (user_id, period_month) WHERE status <> 'rejected';
CREATE INDEX IF NOT EXISTS incentive_requests_status_idx ON public.incentive_requests (status, dept_code);

-- Runs as owner so the policy does not depend on access to profiles.
CREATE OR REPLACE FUNCTION public.can_view_incentive_request(p_user uuid, p_dept text, p_status text, p_hr_reviewed_at timestamptz)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_active_user() AND (
    public.is_admin()
    OR p_user = auth.uid()
    OR (public.current_org_role() = 'team_lead' AND p_dept = public.handover_department_of(auth.uid()))
    OR (
      (p_status IN ('forwarded_to_hr','approved') OR (p_status = 'rejected' AND p_hr_reviewed_at IS NOT NULL))
      AND (
        public.handover_department_of(auth.uid()) = 'hr'
        OR public.has_permission('payroll.run')
        OR public.has_permission('payroll.approve')
      )
    )
  );
$$;

ALTER TABLE public.incentive_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.incentive_requests FROM anon, authenticated;
GRANT SELECT ON public.incentive_requests TO authenticated;

DROP POLICY IF EXISTS incentive_requests_select ON public.incentive_requests;
CREATE POLICY incentive_requests_select ON public.incentive_requests
  FOR SELECT TO authenticated
  USING (public.can_view_incentive_request(user_id, dept_code, status, hr_reviewed_at));

-- The target figures come from the app, which works them out from clients and
-- leads; the team lead checks them before forwarding.
CREATE OR REPLACE FUNCTION public.crm_request_incentive(p_period_month text, p_amount numeric, p_note text, p_target jsonb)
RETURNS public.incentive_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me public.profiles;
  v_row public.incentive_requests;
BEGIN
  SELECT * INTO v_me FROM public.profiles WHERE id = auth.uid() AND status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active CRM session required.';
  END IF;
  IF (p_target ->> 'targetMet') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'TARGET_NOT_MET: You can only request an incentive after your monthly target is met.';
  END IF;

  INSERT INTO public.incentive_requests (user_id, employee_name, employee_email, dept_code, period_month, requested_amount_npr, note, target_snapshot)
  VALUES (
    v_me.id,
    coalesce(nullif(trim(v_me.full_name), ''), v_me.email),
    v_me.email,
    public.handover_department_of(v_me.id),
    p_period_month,
    CASE WHEN p_amount > 0 THEN round(p_amount) END,
    left(trim(coalesce(p_note, '')), 2000),
    p_target
  )
  RETURNING * INTO v_row;
  RETURN v_row;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'An incentive request for % is already in progress or approved.', p_period_month;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_review_incentive(p_id uuid, p_action text, p_note text)
RETURNS public.incentive_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_me public.profiles;
  v_row public.incentive_requests;
  v_admin boolean := public.is_admin();
  v_is_lead boolean;
  v_dept text;
  v_name text;
  v_note text := nullif(left(trim(coalesce(p_note, '')), 2000), '');
BEGIN
  SELECT * INTO v_me FROM public.profiles WHERE id = auth.uid() AND status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active CRM session required.';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('forward_to_hr','approve','reject') THEN
    RAISE EXCEPTION 'Unknown review action.';
  END IF;

  SELECT * INTO v_row FROM public.incentive_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_view_incentive_request(v_row.user_id, v_row.dept_code, v_row.status, v_row.hr_reviewed_at) THEN
    RAISE EXCEPTION 'Incentive request not found.';
  END IF;
  IF v_row.user_id = v_me.id AND NOT v_admin THEN
    RAISE EXCEPTION 'FORBIDDEN: Self-approval is not allowed for your own incentive request.';
  END IF;

  v_dept := public.handover_department_of(v_me.id);
  v_is_lead := coalesce(v_me.org_role = 'team_lead', false);
  v_name := coalesce(nullif(trim(v_me.full_name), ''), v_me.email);

  IF v_row.status = 'pending_team_lead' AND p_action IN ('forward_to_hr','reject') THEN
    IF NOT (v_admin OR (v_is_lead AND v_row.dept_code = v_dept)) THEN
      RAISE EXCEPTION 'FORBIDDEN: Only the department Team Lead can review this incentive request.';
    END IF;
    UPDATE public.incentive_requests SET
      status = CASE WHEN p_action = 'reject' THEN 'rejected' ELSE 'forwarded_to_hr' END,
      team_lead_reviewed_by = v_me.id,
      team_lead_reviewed_by_name = v_name,
      team_lead_reviewed_at = now(),
      team_lead_note = v_note,
      rejection_reason = CASE WHEN p_action = 'reject' THEN coalesce(v_note, 'Rejected') END,
      updated_at = now()
    WHERE id = p_id RETURNING * INTO v_row;
  ELSIF v_row.status = 'forwarded_to_hr' AND p_action IN ('approve','reject') THEN
    IF NOT (v_admin OR (v_is_lead AND v_dept = 'hr')) THEN
      RAISE EXCEPTION 'FORBIDDEN: Only the HR Team Lead or Admin can decide forwarded incentive requests.';
    END IF;
    UPDATE public.incentive_requests SET
      status = CASE WHEN p_action = 'reject' THEN 'rejected' ELSE 'approved' END,
      hr_reviewed_by = v_me.id,
      hr_reviewed_by_name = v_name,
      hr_reviewed_at = now(),
      hr_note = v_note,
      rejection_reason = CASE WHEN p_action = 'reject' THEN coalesce(v_note, 'Rejected') END,
      updated_at = now()
    WHERE id = p_id RETURNING * INTO v_row;
  ELSIF v_row.status = 'pending_team_lead' THEN
    RAISE EXCEPTION 'This incentive request must be verified and forwarded by a Team Lead first.';
  ELSE
    RAISE EXCEPTION 'This incentive request has already been reviewed.';
  END IF;
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.can_view_incentive_request(uuid, text, text, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_request_incentive(text, numeric, text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.crm_review_incentive(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_incentive_request(uuid, text, text, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_request_incentive(text, numeric, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_review_incentive(uuid, text, text) TO authenticated;
