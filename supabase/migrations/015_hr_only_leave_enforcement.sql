-- ============================================================================
-- Digo Employee Platform - Migration 015: HR-only Leave Enforcement
-- ============================================================================
-- Requirement: HR employee and the employee's Team Lead can SEE leave
-- applications. Only HR can approve/reject. A Team Lead may view and comment.
-- This must be enforced at the database layer regardless of UI/role overrides.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.can_approve_leave()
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
      AND (
        d.code = 'admin'
        OR (d.code = 'hr' AND public.has_permission('leave.approve'))
      )
  );
$$;

-- Rebuild the leave state machine with the HR-only approver check.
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
      IF NOT public.can_approve_leave() THEN
        RAISE EXCEPTION 'Only HR can approve or reject leave requests';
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
-- Keep read access for Team Leads (view + optional comment) while approval
-- stays HR-only. Comments are added in the HR leave phase.
DROP POLICY IF EXISTS leave_requests_select ON public.leave_requests;
CREATE POLICY leave_requests_select ON public.leave_requests
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.can_approve_leave()
    OR public.has_permission('leave.comment')
    OR (public.is_active_user() AND user_id = auth.uid())
  );

DROP POLICY IF EXISTS leave_requests_update ON public.leave_requests;
CREATE POLICY leave_requests_update ON public.leave_requests
  FOR UPDATE TO authenticated
  USING (
    public.can_approve_leave()
    OR (public.is_active_user() AND user_id = auth.uid() AND status = 'pending')
  )
  WITH CHECK (
    public.can_approve_leave()
    OR (public.is_active_user() AND user_id = auth.uid() AND status IN ('pending', 'cancelled'))
  );
  END IF;

  RETURN NEW;
END;
$$;