-- =============================================================================
-- 029 — HRMS core modules: Employees, Attendance, Leave extensions, Payroll,
--       Performance (Goals/KPIs, Reviews, Appraisals, PIPs)
-- Target: shared Digo project (after 028_hrms_onboarding.sql). Idempotent.
--
-- Design invariants:
--   * Never duplicates public.profiles. hr_employee_records is a 1:1 HR
--     extension keyed by profile_id (UNIQUE FK -> public.profiles).
--   * Reuses public.leave_types, public.leave_balances, public.leave_requests
--     (migration 005) and adapts tg_leave_requests_enforce so the hrms Edge
--     Function (no auth.uid()) can enforce manager -> HR workflow server-side
--     while preserving direct-client protection.
--   * Never fabricates attendance: every attendance row requires a valid source
--     (portal_checkin, manual_hr, correction_approved, leave_sync) and manual /
--     corrected changes are logged in append-only hr_attendance_audit_log.
--   * Nepal tax slabs and SSF rates live in hr_payroll_config (never hardcoded)
--     and must be explicitly validated before generating payroll.
--   * All hr_* tables have RLS enabled & forced and REVOKE ALL from anon and
--     authenticated (reachable only via the hrms Edge Function).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Phase 6: Centralized Employee Records, Documents, Trainings, History
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.hr_employee_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE RESTRICT,
  employee_code text NOT NULL UNIQUE,
  org_department_id uuid REFERENCES public.hr_org_departments(id) ON DELETE SET NULL,
  designation_id uuid REFERENCES public.hr_designations(id) ON DELETE SET NULL,
  employment_type text NOT NULL DEFAULT 'full_time'
    CHECK (employment_type IN ('full_time','part_time','contract','internship','temporary')),
  employment_status text NOT NULL DEFAULT 'active'
    CHECK (employment_status IN ('active','probation','on_leave','notice_period','resigned','terminated')),
  probation_end_date date,
  probation_status text NOT NULL DEFAULT 'not_applicable'
    CHECK (probation_status IN ('not_applicable','in_progress','extended','confirmed')),
  work_location text,
  work_arrangement text CHECK (work_arrangement IS NULL OR work_arrangement IN ('onsite','hybrid','remote')),
  marital_status text NOT NULL DEFAULT 'single' CHECK (marital_status IN ('single','married')),
  ssf_enrolled boolean NOT NULL DEFAULT true,
  ssf_number text,
  personal jsonb,
  onboarding_id uuid REFERENCES public.hr_onboarding(id) ON DELETE SET NULL,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS hr_employee_records_dept_idx ON public.hr_employee_records (org_department_id);
CREATE INDEX IF NOT EXISTS hr_employee_records_status_idx ON public.hr_employee_records (employment_status);

CREATE TABLE IF NOT EXISTS public.hr_employee_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  doc_type text NOT NULL,
  title text NOT NULL CHECK (length(trim(title)) > 0),
  file_path text NOT NULL CHECK (file_path LIKE 'employees/%'),
  file_name text NOT NULL,
  mime text NOT NULL CHECK (mime IN ('application/pdf','image/jpeg','image/png')),
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  sensitive boolean NOT NULL DEFAULT false,
  notes text,
  uploaded_by uuid,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hr_employee_documents_profile_idx ON public.hr_employee_documents (profile_id, uploaded_at DESC);

CREATE TABLE IF NOT EXISTS public.hr_employee_trainings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (length(trim(title)) > 0),
  provider text,
  category text NOT NULL DEFAULT 'training' CHECK (category IN ('training','certification','workshop','compliance')),
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('planned','in_progress','completed','expired')),
  issued_on date,
  expires_on date,
  credential_id text,
  notes text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hr_employee_trainings_profile_idx ON public.hr_employee_trainings (profile_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.hr_employee_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('profile','department','designation','manager','probation','status','salary','document','onboarding','leave','attendance','performance')),
  summary text NOT NULL CHECK (length(trim(summary)) > 0),
  reason text,
  data jsonb,
  actor_id uuid,
  actor_email text NOT NULL,
  actor_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hr_employee_history_profile_idx ON public.hr_employee_history (profile_id, created_at DESC);

-- Allow hr_sensitive_info to exist for employees who were not created via onboarding
ALTER TABLE public.hr_sensitive_info ALTER COLUMN onboarding_id DROP NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. Phase 7: Attendance Management & Existing Leave Table Extensions
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.hr_attendance_settings (
  id text PRIMARY KEY DEFAULT 'default' CHECK (id = 'default'),
  work_start_time text NOT NULL DEFAULT '10:00' CHECK (work_start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  work_end_time text NOT NULL DEFAULT '18:00' CHECK (work_end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  grace_minutes integer NOT NULL DEFAULT 15 CHECK (grace_minutes BETWEEN 0 AND 120),
  standard_hours numeric(4,2) NOT NULL DEFAULT 8.00 CHECK (standard_hours > 0 AND standard_hours <= 16),
  half_day_hours numeric(4,2) NOT NULL DEFAULT 4.00 CHECK (half_day_hours > 0 AND half_day_hours <= 12),
  weekend_days jsonb NOT NULL DEFAULT '[6]'::jsonb,
  overtime_enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.hr_attendance_settings (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.hr_public_holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  holiday_date date NOT NULL UNIQUE,
  year integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  is_optional boolean NOT NULL DEFAULT false,
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hr_public_holidays_year_idx ON public.hr_public_holidays (year, holiday_date);

CREATE TABLE IF NOT EXISTS public.hr_attendance_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  work_date date NOT NULL,
  check_in_at timestamptz,
  check_out_at timestamptz,
  work_mode text NOT NULL DEFAULT 'office' CHECK (work_mode IN ('office','remote','field')),
  status text NOT NULL CHECK (status IN ('present','late','half_day','remote','incomplete','on_leave','absent')),
  worked_minutes integer NOT NULL DEFAULT 0 CHECK (worked_minutes >= 0),
  late_minutes integer NOT NULL DEFAULT 0 CHECK (late_minutes >= 0),
  early_leave_minutes integer NOT NULL DEFAULT 0 CHECK (early_leave_minutes >= 0),
  overtime_minutes integer NOT NULL DEFAULT 0 CHECK (overtime_minutes >= 0),
  source text NOT NULL CHECK (source IN ('portal_checkin','manual_hr','correction_approved','leave_sync')),
  notes text,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  UNIQUE (profile_id, work_date),
  CONSTRAINT hr_attendance_checkout_after_checkin CHECK (check_out_at IS NULL OR check_in_at IS NULL OR check_out_at >= check_in_at)
);
CREATE INDEX IF NOT EXISTS hr_attendance_records_date_idx ON public.hr_attendance_records (work_date DESC, profile_id);
CREATE INDEX IF NOT EXISTS hr_attendance_records_profile_idx ON public.hr_attendance_records (profile_id, work_date DESC);

CREATE TABLE IF NOT EXISTS public.hr_attendance_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  work_date date NOT NULL,
  requested_check_in text CHECK (requested_check_in IS NULL OR requested_check_in ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  requested_check_out text CHECK (requested_check_out IS NULL OR requested_check_out ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  requested_work_mode text NOT NULL DEFAULT 'office' CHECK (requested_work_mode IN ('office','remote','field')),
  reason text NOT NULL CHECK (length(trim(reason)) >= 3),
  status text NOT NULL DEFAULT 'pending_manager'
    CHECK (status IN ('pending_manager','pending_hr','approved','rejected','cancelled')),
  manager_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  manager_note text,
  manager_decided_at timestamptz,
  hr_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  hr_note text,
  hr_decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS hr_attendance_corrections_profile_idx ON public.hr_attendance_corrections (profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hr_attendance_corrections_status_idx ON public.hr_attendance_corrections (status);

CREATE TABLE IF NOT EXISTS public.hr_attendance_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  work_date date NOT NULL,
  action text NOT NULL CHECK (action IN ('manual_entry','manual_update','correction_approved')),
  actor_id uuid,
  actor_email text NOT NULL,
  reason text NOT NULL CHECK (length(trim(reason)) > 0),
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hr_attendance_audit_profile_idx ON public.hr_attendance_audit_log (profile_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_hr_attendance_audit_append_only ON public.hr_attendance_audit_log;
CREATE TRIGGER trg_hr_attendance_audit_append_only
  BEFORE UPDATE OR DELETE ON public.hr_attendance_audit_log
  FOR EACH ROW EXECUTE FUNCTION public.tg_hr_append_only();

-- Extend existing leave tables (migration 005) cleanly without breaking CRM callers
ALTER TABLE public.leave_types
  ADD COLUMN IF NOT EXISTS is_paid boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS carry_forward_max numeric(5,1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS accrual_per_month numeric(4,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS requires_document boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS requires_hr_verification boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS description text;

UPDATE public.leave_types SET is_paid = false WHERE code = 'unpaid';

INSERT INTO public.leave_types (code, name, default_days, requires_balance, is_paid, carry_forward_max, accrual_per_month, requires_document, requires_hr_verification)
VALUES
  ('casual',    'Casual leave',    6,  true, true,  0, 0.5, false, true),
  ('maternity', 'Maternity leave', 98, true, true,  0, 0,   true,  true),
  ('paternity', 'Paternity leave', 15, true, true,  0, 0,   true,  true)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE public.leave_balances
  ADD COLUMN IF NOT EXISTS carried_forward numeric(5,1) NOT NULL DEFAULT 0;

ALTER TABLE public.leave_requests
  ADD COLUMN IF NOT EXISTS working_days numeric(5,1),
  ADD COLUMN IF NOT EXISTS manager_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS manager_status text CHECK (manager_status IS NULL OR manager_status IN ('pending','approved','rejected','skipped')),
  ADD COLUMN IF NOT EXISTS manager_note text,
  ADD COLUMN IF NOT EXISTS manager_decided_at timestamptz,
  ADD COLUMN IF NOT EXISTS hr_verified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS hr_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS hr_note text,
  ADD COLUMN IF NOT EXISTS document_path text,
  ADD COLUMN IF NOT EXISTS document_name text;

-- Cleanly rebuild tg_leave_requests_enforce (fixing migration 015 and allowing
-- the hrms Edge Function — which connects without auth.uid() — to enforce
-- Employee -> Reporting Manager -> HR verification server-side).
CREATE OR REPLACE FUNCTION public.tg_leave_requests_enforce()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_type record;
  v_bal record;
  v_year integer;
  v_days numeric;
BEGIN
  -- When invoked by the HRMS backend (no Supabase user JWT / auth.uid()),
  -- the backend enforces permissions, working-day calculations, manager review,
  -- HR verification, and balance deductions atomically in one transaction.
  IF auth.uid() IS NULL AND current_user IN ('postgres', 'service_role', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_type FROM public.leave_types WHERE id = NEW.leave_type_id;
  IF NOT FOUND OR NOT v_type.is_active THEN
    RAISE EXCEPTION 'Invalid or inactive leave type';
  END IF;

  v_year := extract(year FROM NEW.start_date)::integer;
  v_days := coalesce(NEW.working_days, (NEW.end_date - NEW.start_date + 1)::numeric);

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'New leave requests must start in pending status';
    END IF;
    IF v_type.requires_balance THEN
      SELECT * INTO v_bal
      FROM public.leave_balances
      WHERE user_id = NEW.user_id AND leave_type_id = NEW.leave_type_id AND year = v_year;
      IF NOT FOUND OR (v_bal.allotted_days + coalesce(v_bal.carried_forward, 0) - v_bal.used_days) < v_days THEN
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
          AND (allotted_days + coalesce(carried_forward, 0) - used_days) >= v_days;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Insufficient leave balance at approval time';
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Phase 8: Salary Structures & Monthly Nepal SSF Payroll
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.hr_payroll_config (
  id text PRIMARY KEY DEFAULT 'default' CHECK (id = 'default'),
  currency text NOT NULL DEFAULT 'NPR',
  fiscal_year text NOT NULL DEFAULT '',
  scheme text NOT NULL DEFAULT 'ssf' CHECK (scheme IN ('ssf','pf','none')),
  ssf_employee_rate numeric(5,2) NOT NULL DEFAULT 0 CHECK (ssf_employee_rate >= 0 AND ssf_employee_rate <= 50),
  ssf_employer_rate numeric(5,2) NOT NULL DEFAULT 0 CHECK (ssf_employer_rate >= 0 AND ssf_employer_rate <= 50),
  ssf_apply_on text NOT NULL DEFAULT 'basic' CHECK (ssf_apply_on IN ('basic','gross')),
  working_days_basis integer NOT NULL DEFAULT 26 CHECK (working_days_basis BETWEEN 20 AND 31),
  overtime_multiplier numeric(4,2) NOT NULL DEFAULT 1.50 CHECK (overtime_multiplier >= 1 AND overtime_multiplier <= 3),
  tax_slabs_single jsonb NOT NULL DEFAULT '[]'::jsonb,
  tax_slabs_married jsonb NOT NULL DEFAULT '[]'::jsonb,
  validated_for_payroll boolean NOT NULL DEFAULT false,
  validated_by uuid,
  validated_at timestamptz,
  validation_note text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.hr_payroll_config (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.hr_salary_structures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  effective_from date NOT NULL,
  effective_to date,
  currency text NOT NULL DEFAULT 'NPR',
  basic_salary numeric(14,2) NOT NULL CHECK (basic_salary >= 0),
  house_rent_allowance numeric(14,2) NOT NULL DEFAULT 0 CHECK (house_rent_allowance >= 0),
  transport_allowance numeric(14,2) NOT NULL DEFAULT 0 CHECK (transport_allowance >= 0),
  other_allowances jsonb NOT NULL DEFAULT '[]'::jsonb,
  overtime_hourly_rate numeric(12,2) NOT NULL DEFAULT 0 CHECK (overtime_hourly_rate >= 0),
  default_bonus numeric(14,2) NOT NULL DEFAULT 0 CHECK (default_bonus >= 0),
  default_incentive numeric(14,2) NOT NULL DEFAULT 0 CHECK (default_incentive >= 0),
  custom_deductions jsonb NOT NULL DEFAULT '[]'::jsonb,
  revision_reason text,
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_by uuid,
  is_current boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_salary_structures_one_current
  ON public.hr_salary_structures (profile_id) WHERE is_current;
CREATE INDEX IF NOT EXISTS hr_salary_structures_profile_idx ON public.hr_salary_structures (profile_id, effective_from DESC);

CREATE TABLE IF NOT EXISTS public.hr_payroll_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_code text NOT NULL UNIQUE,
  year integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  month integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  period_start date NOT NULL,
  period_end date NOT NULL,
  currency text NOT NULL DEFAULT 'NPR',
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','hr_verified','finance_approved','paid','cancelled')),
  total_gross numeric(16,2) NOT NULL DEFAULT 0,
  total_deductions numeric(16,2) NOT NULL DEFAULT 0,
  total_employer_ssf numeric(16,2) NOT NULL DEFAULT 0,
  total_net numeric(16,2) NOT NULL DEFAULT 0,
  employee_count integer NOT NULL DEFAULT 0,
  config_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  prepared_by uuid,
  verified_by uuid,
  verified_at timestamptz,
  approved_by uuid,
  approved_at timestamptz,
  paid_by uuid,
  paid_at timestamptz,
  payment_reference text,
  payment_method text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_payroll_runs_one_active_period
  ON public.hr_payroll_runs (year, month) WHERE status <> 'cancelled';

CREATE TABLE IF NOT EXISTS public.hr_payslips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.hr_payroll_runs(id) ON DELETE CASCADE,
  payslip_code text NOT NULL UNIQUE,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  org_department_id uuid REFERENCES public.hr_org_departments(id) ON DELETE SET NULL,
  year integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  month integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  currency text NOT NULL DEFAULT 'NPR',
  working_days integer NOT NULL DEFAULT 0,
  present_days numeric(5,1) NOT NULL DEFAULT 0,
  paid_leave_days numeric(5,1) NOT NULL DEFAULT 0,
  unpaid_leave_days numeric(5,1) NOT NULL DEFAULT 0,
  absent_days numeric(5,1) NOT NULL DEFAULT 0,
  overtime_hours numeric(6,2) NOT NULL DEFAULT 0,
  basic_salary numeric(14,2) NOT NULL DEFAULT 0,
  house_rent_allowance numeric(14,2) NOT NULL DEFAULT 0,
  transport_allowance numeric(14,2) NOT NULL DEFAULT 0,
  other_allowances jsonb NOT NULL DEFAULT '[]'::jsonb,
  overtime_pay numeric(14,2) NOT NULL DEFAULT 0,
  bonus numeric(14,2) NOT NULL DEFAULT 0,
  incentive numeric(14,2) NOT NULL DEFAULT 0,
  gross_salary numeric(14,2) NOT NULL DEFAULT 0,
  ssf_employee numeric(14,2) NOT NULL DEFAULT 0,
  ssf_employer numeric(14,2) NOT NULL DEFAULT 0,
  income_tax numeric(14,2) NOT NULL DEFAULT 0,
  unpaid_leave_deduction numeric(14,2) NOT NULL DEFAULT 0,
  other_deductions jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_deductions numeric(14,2) NOT NULL DEFAULT 0,
  net_salary numeric(14,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','verified','approved','paid','cancelled')),
  payment_reference text,
  paid_at timestamptz,
  pdf_path text CHECK (pdf_path IS NULL OR pdf_path LIKE 'payslips/%'),
  notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, profile_id)
);
CREATE INDEX IF NOT EXISTS hr_payslips_profile_idx ON public.hr_payslips (profile_id, year DESC, month DESC);

-- ---------------------------------------------------------------------------
-- 4. Phase 9: Performance Management — Goals, KPIs, Reviews, Appraisals, PIPs
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.hr_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope text NOT NULL DEFAULT 'individual' CHECK (scope IN ('individual','department')),
  profile_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  org_department_id uuid REFERENCES public.hr_org_departments(id) ON DELETE SET NULL,
  designation_id uuid REFERENCES public.hr_designations(id) ON DELETE SET NULL,
  assigned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (length(trim(title)) > 0),
  kpi_name text NOT NULL CHECK (length(trim(kpi_name)) > 0),
  description text,
  measurement_method text,
  target_value numeric(14,2),
  actual_value numeric(14,2) NOT NULL DEFAULT 0,
  unit text,
  start_date date NOT NULL,
  due_date date NOT NULL,
  progress_pct integer NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
  status text NOT NULL DEFAULT 'not_started'
    CHECK (status IN ('not_started','in_progress','completed','at_risk','cancelled')),
  manager_comments text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT hr_goals_dates_order CHECK (due_date >= start_date)
);
CREATE INDEX IF NOT EXISTS hr_goals_profile_idx ON public.hr_goals (profile_id, due_date DESC);
CREATE INDEX IF NOT EXISTS hr_goals_dept_idx ON public.hr_goals (org_department_id);

CREATE TABLE IF NOT EXISTS public.hr_review_cycles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  cycle_type text NOT NULL CHECK (cycle_type IN ('quarterly','half_yearly','annual')),
  period_start date NOT NULL,
  period_end date NOT NULL,
  due_date date NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hr_review_cycles_dates CHECK (period_end >= period_start)
);

CREATE TABLE IF NOT EXISTS public.hr_performance_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id uuid NOT NULL REFERENCES public.hr_review_cycles(id) ON DELETE RESTRICT,
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  reviewer_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending_self'
    CHECK (status IN ('pending_self','pending_manager','pending_hr','pending_approval','completed')),
  self_rating numeric(3,1) CHECK (self_rating IS NULL OR (self_rating >= 1 AND self_rating <= 5)),
  self_assessment text,
  self_submitted_at timestamptz,
  manager_rating numeric(3,1) CHECK (manager_rating IS NULL OR (manager_rating >= 1 AND manager_rating <= 5)),
  manager_feedback text,
  manager_submitted_at timestamptz,
  final_rating numeric(3,1) CHECK (final_rating IS NULL OR (final_rating >= 1 AND final_rating <= 5)),
  salary_revision_recommended boolean NOT NULL DEFAULT false,
  recommended_salary_pct numeric(5,2),
  promotion_recommended boolean NOT NULL DEFAULT false,
  recommended_designation_id uuid REFERENCES public.hr_designations(id) ON DELETE SET NULL,
  hr_notes text,
  hr_reviewed_by uuid,
  hr_reviewed_at timestamptz,
  approved_by uuid,
  approved_at timestamptz,
  approval_notes text,
  reminder_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  UNIQUE (cycle_id, profile_id)
);
CREATE INDEX IF NOT EXISTS hr_perf_reviews_profile_idx ON public.hr_performance_reviews (profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hr_perf_reviews_reviewer_idx ON public.hr_performance_reviews (reviewer_id, status);

CREATE TABLE IF NOT EXISTS public.hr_pips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  manager_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  gaps text NOT NULL CHECK (length(trim(gaps)) >= 5),
  objectives jsonb NOT NULL DEFAULT '[]'::jsonb,
  start_date date NOT NULL,
  end_date date NOT NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','extended','completed_success','completed_failed','cancelled')),
  progress_reviews jsonb NOT NULL DEFAULT '[]'::jsonb,
  final_evaluation text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT hr_pips_dates CHECK (end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS hr_pips_profile_idx ON public.hr_pips (profile_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 5. Lock down every new hr_* table (reachable only through the hrms function)
-- ---------------------------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'hr_employee_records',
    'hr_employee_documents',
    'hr_employee_trainings',
    'hr_employee_history',
    'hr_attendance_settings',
    'hr_public_holidays',
    'hr_attendance_records',
    'hr_attendance_corrections',
    'hr_attendance_audit_log',
    'hr_payroll_config',
    'hr_salary_structures',
    'hr_payroll_runs',
    'hr_payslips',
    'hr_goals',
    'hr_review_cycles',
    'hr_performance_reviews',
    'hr_pips'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;
