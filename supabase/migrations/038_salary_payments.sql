-- =============================================================================
-- 038 — Salary payments per employee and Social Security Fund deposits
--
-- hr_payslips: how each employee was paid. Only the bank name and the last four
-- digits are copied from hr_sensitive_info, so a payslip keeps showing the
-- account that was really paid after HR changes it.
-- hr_payroll_runs: the month's Social Security Fund deposit.
--
-- Both tables stay reachable only through the hrms Edge Function (029).
-- Deploy after 029, before redeploying the `hrms` function. Idempotent.
-- =============================================================================

ALTER TABLE public.hr_payslips
  ADD COLUMN IF NOT EXISTS payment_method text,
  ADD COLUMN IF NOT EXISTS on_hold boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payment_note text,
  ADD COLUMN IF NOT EXISTS paid_bank_name text,
  ADD COLUMN IF NOT EXISTS paid_account_last4 text
    CHECK (paid_account_last4 IS NULL OR length(paid_account_last4) <= 4);

ALTER TABLE public.hr_payroll_runs
  ADD COLUMN IF NOT EXISTS ssf_deposit_amount numeric(16,2)
    CHECK (ssf_deposit_amount IS NULL OR ssf_deposit_amount > 0),
  ADD COLUMN IF NOT EXISTS ssf_deposit_date date,
  ADD COLUMN IF NOT EXISTS ssf_deposit_reference text,
  ADD COLUMN IF NOT EXISTS ssf_deposited_by uuid,
  ADD COLUMN IF NOT EXISTS ssf_deposited_at timestamptz;

-- Payslips paid before this migration take their run's method.
UPDATE public.hr_payslips s
SET payment_method = r.payment_method
FROM public.hr_payroll_runs r
WHERE r.id = s.run_id AND s.status = 'paid' AND s.payment_method IS NULL AND r.payment_method IS NOT NULL;
