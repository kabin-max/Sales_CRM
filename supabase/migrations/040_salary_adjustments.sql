-- =============================================================================
-- 040 — Monthly salary exceptions
--
-- Finance pays salaries straight from the salary structures HR sets, so no
-- payslip exists before payment. This table keeps the exceptions for one
-- employee and month: HR's one-off change (NULL = automatic value) and
-- Finance's hold.
--
-- Reached only through the hrms Edge Function, like every other hr_* table.
-- Deploy after 038, before redeploying the `hrms` function. Idempotent.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.hr_salary_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  year integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  month integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  bonus numeric(14,2) CHECK (bonus >= 0),
  incentive numeric(14,2) CHECK (incentive >= 0),
  absent_days numeric(5,1) CHECK (absent_days BETWEEN 0 AND 31),
  unpaid_leave_days numeric(5,1) CHECK (unpaid_leave_days BETWEEN 0 AND 31),
  note text,
  adjusted_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  on_hold boolean NOT NULL DEFAULT false,
  hold_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (profile_id, year, month)
);

ALTER TABLE public.hr_salary_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_salary_adjustments FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.hr_salary_adjustments FROM anon, authenticated;
