-- =============================================================================
-- 035 — Overtime stipend requests
--
-- An employee whose office days run longer than hr_attendance_settings.
-- stipend_after_hours (default 6) may request a stipend for a finished month.
-- Workflow: Employee -> Team Lead -> HR administrator. An approved stipend is
-- added to the next payroll run (payslip_id is set then, so it is paid once).
--
-- Reached only through the hrms Edge Function, like every other hr_* table.
-- Deploy after 029, before redeploying the `hrms` function. Idempotent.
-- =============================================================================

ALTER TABLE public.hr_attendance_settings
  ADD COLUMN IF NOT EXISTS stipend_after_hours numeric(4,2) NOT NULL DEFAULT 6.00
    CHECK (stipend_after_hours > 0 AND stipend_after_hours <= 16);

CREATE TABLE IF NOT EXISTS public.hr_overtime_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  year integer NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  month integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  status text NOT NULL DEFAULT 'pending_team_lead'
    CHECK (status IN ('pending_team_lead','pending_hr','approved','rejected')),
  -- Calculated from attendance by the server; refreshed at each approval and
  -- frozen once decided.
  days jsonb NOT NULL DEFAULT '[]'::jsonb,
  overtime_minutes integer NOT NULL CHECK (overtime_minutes > 0),
  threshold_hours numeric(4,2) NOT NULL,
  hourly_rate numeric(14,2) NOT NULL DEFAULT 0 CHECK (hourly_rate >= 0),
  amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  currency text NOT NULL DEFAULT 'NPR',
  note text,
  team_lead_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  team_lead_note text,
  team_lead_decided_at timestamptz,
  hr_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  hr_note text,
  hr_decided_at timestamptz,
  payslip_id uuid REFERENCES public.hr_payslips(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT hr_overtime_requests_approved_amount CHECK (status <> 'approved' OR amount > 0)
);

-- One live request per employee and month; a rejected one may be sent again.
CREATE UNIQUE INDEX IF NOT EXISTS hr_overtime_requests_one_active
  ON public.hr_overtime_requests (profile_id, year, month) WHERE status <> 'rejected';
CREATE INDEX IF NOT EXISTS hr_overtime_requests_status_idx ON public.hr_overtime_requests (status);
CREATE INDEX IF NOT EXISTS hr_overtime_requests_payslip_idx ON public.hr_overtime_requests (payslip_id);

ALTER TABLE public.hr_overtime_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_overtime_requests FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.hr_overtime_requests FROM anon, authenticated;
