-- 027: Team Lead weekly reports.
--
-- Each department's Team Lead submits one report per Nepal week
-- (Sunday–Saturday). Admins read every department; a Team Lead reads and
-- writes only their own department's reports, for this week or last week.

CREATE TABLE IF NOT EXISTS public.weekly_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_code text NOT NULL
    CHECK (department_code IN ('sales', 'marketing', 'hr', 'finance', 'support')),
  team_lead_id uuid NOT NULL REFERENCES public.profiles(id),
  team_lead_name text NOT NULL,
  week_start date NOT NULL CHECK (extract(dow FROM week_start) = 0),
  week_end date NOT NULL,
  work_completed text NOT NULL CHECK (char_length(btrim(work_completed)) >= 10
                                      AND char_length(work_completed) <= 4000),
  pending_items text NOT NULL DEFAULT '' CHECK (char_length(pending_items) <= 4000),
  comments text NOT NULL DEFAULT '' CHECK (char_length(comments) <= 4000),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT weekly_reports_week_end_check CHECK (week_end = week_start + 6),
  CONSTRAINT weekly_reports_department_week_key UNIQUE (department_code, week_start)
);

CREATE INDEX IF NOT EXISTS weekly_reports_week_idx
  ON public.weekly_reports (week_start DESC, department_code);

DROP TRIGGER IF EXISTS weekly_reports_set_updated_at ON public.weekly_reports;
CREATE TRIGGER weekly_reports_set_updated_at
  BEFORE UPDATE ON public.weekly_reports
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

-- Sunday of the current Kathmandu week.
CREATE OR REPLACE FUNCTION public.current_report_week_start()
RETURNS date
LANGUAGE sql
STABLE
AS $$
  SELECT ((now() AT TIME ZONE 'Asia/Kathmandu')::date
          - extract(dow FROM (now() AT TIME ZONE 'Asia/Kathmandu'))::int);
$$;

ALTER TABLE public.weekly_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS weekly_reports_select ON public.weekly_reports;
CREATE POLICY weekly_reports_select ON public.weekly_reports
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (
      public.current_org_role() = 'team_lead'
      AND department_code = public.current_department_code()
    )
  );

-- Team Leads write only their own department, as themselves, for this week or last week.
DROP POLICY IF EXISTS weekly_reports_insert ON public.weekly_reports;
CREATE POLICY weekly_reports_insert ON public.weekly_reports
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_org_role() = 'team_lead'
    AND department_code = public.current_department_code()
    AND team_lead_id = auth.uid()
    AND week_start IN (public.current_report_week_start(), public.current_report_week_start() - 7)
  );

DROP POLICY IF EXISTS weekly_reports_update ON public.weekly_reports;
CREATE POLICY weekly_reports_update ON public.weekly_reports
  FOR UPDATE TO authenticated
  USING (
    public.current_org_role() = 'team_lead'
    AND department_code = public.current_department_code()
    AND week_start IN (public.current_report_week_start(), public.current_report_week_start() - 7)
  )
  WITH CHECK (
    public.current_org_role() = 'team_lead'
    AND department_code = public.current_department_code()
    AND team_lead_id = auth.uid()
    AND week_start IN (public.current_report_week_start(), public.current_report_week_start() - 7)
  );

-- No DELETE policy: reports are kept as a record.
