-- =============================================================================
-- 045: scan a CV as soon as someone applies on the website
--
-- The website inserts straight into career_applications, so until now nothing
-- happened until the scheduled job ran. This trigger calls that same job
-- (hrms /internal/run-scheduled) right after the insert: it sends the
-- acknowledgement, notifies HR and scans the CV.
--
-- pg_net sends the request in the background after the insert commits, so the
-- applicant does not wait, and a failed call never loses the application.
-- Applications made through the hrms function (cv_path is set) are already
-- scanned there and are left out.
--
-- Needs two Vault secrets, created once in the SQL editor (never in git):
--   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/hrms/internal/run-scheduled', 'hrms_run_scheduled_url');
--   select vault.create_secret('<HRMS_CRON_SECRET>', 'hrms_cron_secret');
-- Without them the trigger does nothing.
--
-- Deploy the hrms function first (it stops overlapping runs). Idempotent.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pg_net;

BEGIN;

CREATE OR REPLACE FUNCTION public.tg_career_applications_scan()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url text;
  v_secret text;
BEGIN
  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'hrms_run_scheduled_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'hrms_cron_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN
    RAISE WARNING 'CV scan not started: the hrms Vault secrets are missing.';
    RETURN NULL;
  END IF;
  PERFORM net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-secret', v_secret),
    timeout_milliseconds := 60000
  );
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- Applying must work even when the scan cannot be started.
  RAISE WARNING 'CV scan not started: %', SQLERRM;
  RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.tg_career_applications_scan() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_career_applications_scan ON public.career_applications;
CREATE TRIGGER trg_career_applications_scan
  AFTER INSERT ON public.career_applications
  FOR EACH ROW
  WHEN (NEW.source = 'website' AND NEW.cv_path IS NULL)
  EXECUTE FUNCTION public.tg_career_applications_scan();

COMMIT;
