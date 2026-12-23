-- =============================================================================
-- 037 — Working time per department, set by its team lead
--
-- Office hours and the daily limit after which overtime counts towards the
-- stipend. Each change is a new row that applies from its date, so days already
-- worked keep the limit they were worked under. A department without a row uses
-- hr_attendance_settings, which HR maintains.
--
-- Reached only through the hrms Edge Function, like every other hr_* table.
-- Deploy after 035, before redeploying the `hrms` function. Idempotent.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.hr_department_working_time (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_code text NOT NULL CHECK (department_code IN ('sales','marketing','hr','finance','support')),
  effective_from date NOT NULL,
  work_start_time text NOT NULL CHECK (work_start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  work_end_time text NOT NULL CHECK (work_end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  stipend_after_hours numeric(4,2) NOT NULL CHECK (stipend_after_hours >= 1 AND stipend_after_hours <= 16),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (department_code, effective_from),
  CHECK (work_end_time > work_start_time)
);

ALTER TABLE public.hr_department_working_time ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_department_working_time FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.hr_department_working_time FROM anon, authenticated;
