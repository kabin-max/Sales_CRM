-- ============================================================================
-- Digo Sales CRM - Migration 023: Daily Progress Report History
--
-- Adds the missing `priorities` column used by the daily-report UI and
-- re-asserts the row-level access boundary for report history:
--
--   * a regular user can read/write ONLY their own daily report
--   * an administrator can read every user's daily reports
--
-- The UI may request a page of history for a selected user, but Postgres is
-- the real boundary; hiding a user picker is not access control.
-- ============================================================================

ALTER TABLE public.daily_progress_logs
  ADD COLUMN IF NOT EXISTS priorities text;

-- Supports the history query: WHERE user_id = ? ORDER BY log_date DESC.
CREATE INDEX IF NOT EXISTS idx_daily_progress_logs_user_date
  ON public.daily_progress_logs (user_id, log_date DESC);

-- Recreate the policies deterministically so replaying migrations cannot leave
-- a permissive policy from an older revision in place.
DROP POLICY IF EXISTS daily_logs_select ON public.daily_progress_logs;
CREATE POLICY daily_logs_select ON public.daily_progress_logs
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (public.is_active_user() AND user_id = auth.uid())
  );

DROP POLICY IF EXISTS daily_logs_write ON public.daily_progress_logs;
CREATE POLICY daily_logs_write ON public.daily_progress_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin()
    OR (public.is_active_user() AND user_id = auth.uid())
  );

DROP POLICY IF EXISTS daily_logs_update ON public.daily_progress_logs;
CREATE POLICY daily_logs_update ON public.daily_progress_logs
  FOR UPDATE TO authenticated
  USING (
    public.is_admin()
    OR (public.is_active_user() AND user_id = auth.uid())
  )
  WITH CHECK (
    public.is_admin()
    OR (public.is_active_user() AND user_id = auth.uid())
  );

COMMENT ON TABLE public.daily_progress_logs IS
  'End-of-day report per user per date. RLS: owner or Admin only.';