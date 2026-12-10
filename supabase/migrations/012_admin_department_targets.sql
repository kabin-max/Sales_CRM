-- ============================================================================
-- Migration 012: Admin Department Dashboards & Targets
-- ============================================================================
-- Adds first-class department-level targets and extends employee_targets so the
-- /admin/<department>/dashboard views can track target vs. actual for every
-- department. Admin-only writes; employees can read their own targets.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.department_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_code text NOT NULL,
  period_type text NOT NULL CHECK (period_type IN ('month', 'quarter', 'year')),
  period_start date NOT NULL,
  metric text NOT NULL,
  target_value numeric NOT NULL DEFAULT 0 CHECK (target_value >= 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  notes text,
  set_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT department_targets_unique_period_metric
    UNIQUE (department_code, period_type, period_start, metric)
);

CREATE INDEX IF NOT EXISTS idx_department_targets_dept_period
  ON public.department_targets (department_code, period_type, period_start);
CREATE INDEX IF NOT EXISTS idx_department_targets_metric
  ON public.department_targets (metric);

-- Extend employee_targets for Admin management dashboards.
ALTER TABLE public.employee_targets
  ADD COLUMN IF NOT EXISTS department_code text,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS notes text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'employee_targets_status_check'
  ) THEN
    ALTER TABLE public.employee_targets
      ADD CONSTRAINT employee_targets_status_check
      CHECK (status IN ('active', 'paused', 'archived'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'employee_targets_unique_period_metric'
  ) THEN
    ALTER TABLE public.employee_targets
      ADD CONSTRAINT employee_targets_unique_period_metric
      UNIQUE (user_id, period_type, period_start, metric);
  END IF;
END $$;

-- updated_at trigger helper (safe to re-run)
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_department_targets_updated_at ON public.department_targets;
CREATE TRIGGER trg_department_targets_updated_at
  BEFORE UPDATE ON public.department_targets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_employee_targets_updated_at ON public.employee_targets;
CREATE TRIGGER trg_employee_targets_updated_at
  BEFORE UPDATE ON public.employee_targets
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- RLS: Admin writes; Admin reads all; employees read own targets.
ALTER TABLE public.department_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employee_targets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS department_targets_select ON public.department_targets;
CREATE POLICY department_targets_select ON public.department_targets
  FOR SELECT USING (public.is_admin());

DROP POLICY IF EXISTS department_targets_insert ON public.department_targets;
CREATE POLICY department_targets_insert ON public.department_targets
  FOR INSERT WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS department_targets_update ON public.department_targets;
CREATE POLICY department_targets_update ON public.department_targets
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS department_targets_delete ON public.department_targets;
CREATE POLICY department_targets_delete ON public.department_targets
  FOR DELETE USING (public.is_admin());

DROP POLICY IF EXISTS employee_targets_select_admin_or_own ON public.employee_targets;
CREATE POLICY employee_targets_select_admin_or_own ON public.employee_targets
  FOR SELECT USING (public.is_admin() OR user_id = auth.uid());

DROP POLICY IF EXISTS employee_targets_admin_insert ON public.employee_targets;
CREATE POLICY employee_targets_admin_insert ON public.employee_targets
  FOR INSERT WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS employee_targets_admin_update ON public.employee_targets;
CREATE POLICY employee_targets_admin_update ON public.employee_targets
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS employee_targets_admin_delete ON public.employee_targets;
CREATE POLICY employee_targets_admin_delete ON public.employee_targets
  FOR DELETE USING (public.is_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.department_targets TO authenticated;
GRANT SELECT ON public.employee_targets TO authenticated;