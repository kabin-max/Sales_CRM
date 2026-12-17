-- =============================================================================
-- 027 — HRMS foundation + recruitment (shared Digo project)
--
-- Job openings ARE public.careers rows (what digosolution.com/careers reads) and
-- applications ARE public.career_applications rows (what the careers form
-- writes). This migration extends those tables in a backward-compatible way —
-- Digo-CMS and the current website keep working unchanged — and adds the
-- recruitment workflow tables.
--
-- Access model
--   * hr_* tables: RLS on, no policies, privileges revoked from anon and
--     authenticated. Only the `hrms` Edge Function (SUPABASE_DB_URL, which
--     enforces roles in code) reads or writes them.
--   * careers: anyone may read active rows (policy from 006) — so it holds only
--     public-safe columns. Hiring manager, recruiter, unpublished salary band
--     and creator live in hr_job_private.
--   * career_applications: the website may INSERT (policy from 006). The intake
--     trigger forces every workflow column for such inserts, so an anonymous
--     caller cannot choose a status, code or reviewer.
--   * Status changes are validated by trigger for every writer (Edge Function,
--     CMS bridge, Digo-CMS): the graph mirrors pipeline.ts TRANSITIONS.
-- Idempotent: safe to re-run.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 0. Counters (job / application / candidate / offer codes)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hr_counters (
  name  text PRIMARY KEY,
  value bigint NOT NULL DEFAULT 0
);

CREATE OR REPLACE FUNCTION public.hr_next_number(p_name text)
RETURNS bigint
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.hr_counters AS c (name, value) VALUES (p_name, 1)
  ON CONFLICT (name) DO UPDATE SET value = c.value + 1
  RETURNING value;
$$;

-- True for website visitors and browser sessions arriving through the Data API
-- (PostgREST sets the JWT role). Inside SECURITY DEFINER functions current_user
-- is the owner, so the role must be read from the request claims.
CREATE OR REPLACE FUNCTION public.hr_is_untrusted_caller()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::json ->> 'role',
    nullif(current_setting('request.jwt.claim.role', true), ''),
    ''
  ) IN ('anon', 'authenticated')
$$;

CREATE OR REPLACE FUNCTION public.hr_kathmandu_today()
RETURNS date
LANGUAGE sql
STABLE
AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date $$;

-- -----------------------------------------------------------------------------
-- 1. Organisational departments and designations
--    (separate from public.departments, which are CRM workspace/access areas)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hr_org_departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  head_profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  parent_id uuid REFERENCES public.hr_org_departments(id) ON DELETE SET NULL,
  workspace_department_code text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_org_departments_name_uq ON public.hr_org_departments (lower(name));

CREATE TABLE IF NOT EXISTS public.hr_designations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  department_id uuid REFERENCES public.hr_org_departments(id) ON DELETE SET NULL,
  description text,
  reporting_level text NOT NULL DEFAULT 'employee'
    CHECK (reporting_level IN ('ceo', 'department_head', 'manager', 'team_leader', 'employee')),
  required_skills text[] NOT NULL DEFAULT '{}',
  employment_category text CHECK (employment_category IN ('full_time', 'part_time', 'contract', 'internship', 'temporary')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_designations_name_uq
  ON public.hr_designations (lower(name), coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- -----------------------------------------------------------------------------
-- 2. Job openings: extend public.careers (created by Digo-CMS; created here only
--    on a fresh database)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.careers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  title text NOT NULL,
  department text,
  location text,
  type text,
  description text,
  requirements text,
  benefits text,
  is_active boolean NOT NULL DEFAULT true,
  salary_range text,
  application_link text,
  updated_by text
);

ALTER TABLE public.careers
  ADD COLUMN IF NOT EXISTS department text,
  ADD COLUMN IF NOT EXISTS location text,
  ADD COLUMN IF NOT EXISTS type text,
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS requirements text,
  ADD COLUMN IF NOT EXISTS benefits text,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS salary_range text,
  ADD COLUMN IF NOT EXISTS application_link text,
  ADD COLUMN IF NOT EXISTS updated_by text,
  ADD COLUMN IF NOT EXISTS job_code text,
  ADD COLUMN IF NOT EXISTS department_id uuid REFERENCES public.hr_org_departments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS designation_id uuid REFERENCES public.hr_designations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS responsibilities text,
  ADD COLUMN IF NOT EXISTS qualifications text,
  ADD COLUMN IF NOT EXISTS skills text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS experience_min_years numeric(4,1),
  ADD COLUMN IF NOT EXISTS experience_max_years numeric(4,1),
  ADD COLUMN IF NOT EXISTS employment_type text,
  ADD COLUMN IF NOT EXISTS positions integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS deadline date,
  ADD COLUMN IF NOT EXISTS job_status text,
  ADD COLUMN IF NOT EXISTS work_arrangement text,
  ADD COLUMN IF NOT EXISTS salary_currency text NOT NULL DEFAULT 'NPR',
  ADD COLUMN IF NOT EXISTS salary_visible boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS published_at timestamptz,
  ADD COLUMN IF NOT EXISTS closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

-- Backfill existing postings (written by Digo-CMS before this module).
UPDATE public.careers
   SET job_status = CASE WHEN is_active THEN 'published' ELSE 'closed' END,
       published_at = CASE WHEN is_active THEN coalesce(published_at, created_at) ELSE published_at END
 WHERE job_status IS NULL;
UPDATE public.careers SET qualifications = requirements WHERE qualifications IS NULL AND requirements IS NOT NULL;
UPDATE public.careers
   SET employment_type = CASE lower(coalesce(type, ''))
         WHEN 'full-time' THEN 'full_time' WHEN 'part-time' THEN 'part_time'
         WHEN 'contract' THEN 'contract' WHEN 'internship' THEN 'internship' ELSE NULL END
 WHERE employment_type IS NULL;
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id, created_at FROM public.careers WHERE job_code IS NULL ORDER BY created_at LOOP
    UPDATE public.careers
       SET job_code = 'JOB-' || extract(year FROM r.created_at AT TIME ZONE 'Asia/Kathmandu')::int || '-' ||
                      lpad(public.hr_next_number('job:' || extract(year FROM r.created_at AT TIME ZONE 'Asia/Kathmandu')::int)::text, 4, '0')
     WHERE id = r.id;
  END LOOP;
END $$;

-- No column default on purpose: defaults apply before BEFORE triggers, and the
-- trigger must see NULL to derive the status from is_active for Digo-CMS inserts.
ALTER TABLE public.careers ALTER COLUMN job_status DROP DEFAULT;
ALTER TABLE public.careers ALTER COLUMN job_status SET NOT NULL;
DO $$ BEGIN
  ALTER TABLE public.careers ADD CONSTRAINT careers_job_status_chk CHECK (job_status IN ('draft', 'published', 'closed', 'archived'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.careers ADD CONSTRAINT careers_employment_type_chk
    CHECK (employment_type IS NULL OR employment_type IN ('full_time', 'part_time', 'contract', 'internship', 'temporary'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.careers ADD CONSTRAINT careers_work_arrangement_chk
    CHECK (work_arrangement IS NULL OR work_arrangement IN ('onsite', 'hybrid', 'remote'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.careers ADD CONSTRAINT careers_positions_chk CHECK (positions BETWEEN 1 AND 500);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE UNIQUE INDEX IF NOT EXISTS careers_job_code_uq ON public.careers (job_code) WHERE job_code IS NOT NULL;

-- Internal job fields (never readable by the website).
CREATE TABLE IF NOT EXISTS public.hr_job_private (
  id uuid PRIMARY KEY REFERENCES public.careers(id) ON DELETE CASCADE,
  hiring_manager_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  recruiter_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  salary_min numeric(14,2),
  salary_max numeric(14,2),
  created_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (salary_min IS NULL OR salary_max IS NULL OR salary_max >= salary_min)
);

-- Keep the legacy columns the website and Digo-CMS use in step:
--   is_active = published and not past the deadline;
--   Digo-CMS toggling is_active (without touching job_status) publishes/closes.
CREATE OR REPLACE FUNCTION public.tg_careers_sync_legacy()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.job_status IS NULL THEN
      NEW.job_status := CASE WHEN NEW.is_active THEN 'published' ELSE 'draft' END;
    END IF;
    IF NEW.job_code IS NULL THEN
      NEW.job_code := 'JOB-' || extract(year FROM public.hr_kathmandu_today())::int || '-' ||
        lpad(public.hr_next_number('job:' || extract(year FROM public.hr_kathmandu_today())::int)::text, 4, '0');
    END IF;
  ELSE
    IF NEW.is_active IS DISTINCT FROM OLD.is_active AND NEW.job_status IS NOT DISTINCT FROM OLD.job_status THEN
      NEW.job_status := CASE WHEN NEW.is_active THEN 'published' WHEN OLD.job_status = 'published' THEN 'closed' ELSE OLD.job_status END;
    END IF;
    IF NEW.requirements IS DISTINCT FROM OLD.requirements AND NEW.qualifications IS NOT DISTINCT FROM OLD.qualifications THEN
      NEW.qualifications := NEW.requirements;
    END IF;
    -- writers that do not manage `version` (Digo-CMS) still invalidate stale HR edits
    IF NEW.version IS NOT DISTINCT FROM OLD.version THEN NEW.version := OLD.version + 1; END IF;
  END IF;
  IF NEW.job_status = 'published' AND NEW.published_at IS NULL THEN NEW.published_at := now(); END IF;
  NEW.is_active := NEW.job_status = 'published' AND (NEW.deadline IS NULL OR NEW.deadline >= public.hr_kathmandu_today());
  NEW.updated_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_careers_sync_legacy ON public.careers;
CREATE TRIGGER trg_careers_sync_legacy
  BEFORE INSERT OR UPDATE ON public.careers
  FOR EACH ROW EXECUTE FUNCTION public.tg_careers_sync_legacy();

-- -----------------------------------------------------------------------------
-- 3. Candidates (one per person, by email) and applications
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hr_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_code text NOT NULL UNIQUE,
  full_name text NOT NULL,
  email text NOT NULL,
  phone text,
  address text,
  linkedin_url text,
  portfolio_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_candidates_email_uq ON public.hr_candidates (lower(email));

CREATE TABLE IF NOT EXISTS public.career_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  career_id uuid NOT NULL REFERENCES public.careers(id),
  full_name text NOT NULL,
  email text NOT NULL,
  phone text,
  cv_url text,
  status text DEFAULT 'New',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.career_applications
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS cv_url text,
  ADD COLUMN IF NOT EXISTS status text DEFAULT 'New',
  ADD COLUMN IF NOT EXISTS application_code text,
  ADD COLUMN IF NOT EXISTS candidate_id uuid REFERENCES public.hr_candidates(id),
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS education text,
  ADD COLUMN IF NOT EXISTS experience text,
  ADD COLUMN IF NOT EXISTS skills text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS linkedin_url text,
  ADD COLUMN IF NOT EXISTS portfolio_url text,
  ADD COLUMN IF NOT EXISTS cover_letter text,
  ADD COLUMN IF NOT EXISTS answers jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS cv_path text,
  ADD COLUMN IF NOT EXISTS cv_file_name text,
  ADD COLUMN IF NOT EXISTS cv_mime text,
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'website',
  ADD COLUMN IF NOT EXISTS pipeline_status text,
  ADD COLUMN IF NOT EXISTS status_changed_at timestamptz,
  ADD COLUMN IF NOT EXISTS recruiter_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS hiring_manager_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS screening jsonb,
  ADD COLUMN IF NOT EXISTS on_hold_from text,
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS ack_email_status text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

-- Legacy 5-stage column (Digo-CMS reads it), derived from pipeline_status.
CREATE OR REPLACE FUNCTION public.hr_legacy_stage(p_status text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_status IN ('applied', 'under_screening') THEN 'New'
    WHEN p_status = 'shortlisted' THEN 'Shortlisted'
    WHEN p_status IN ('offer_sent', 'offer_accepted', 'hired') THEN 'Offered'
    WHEN p_status IN ('rejected', 'withdrawn', 'offer_declined') THEN 'Rejected'
    ELSE 'Interview' END
$$;

-- Backfill applications received before this module. They never get a late
-- acknowledgement email (ack_email_status = 'skipped'). Legacy stages map to
-- the nearest status from which HR can continue the real workflow.
INSERT INTO public.hr_candidates (candidate_code, full_name, email, phone, created_at, updated_at)
SELECT 'CAN-' || lpad(public.hr_next_number('candidate')::text, 6, '0'), x.full_name, x.email, x.phone, x.created_at, now()
  FROM (
    SELECT DISTINCT ON (lower(email)) full_name, lower(email) AS email, phone, created_at
      FROM public.career_applications
     WHERE candidate_id IS NULL AND email IS NOT NULL
     ORDER BY lower(email), created_at DESC
  ) x
 WHERE NOT EXISTS (SELECT 1 FROM public.hr_candidates c WHERE lower(c.email) = x.email);

UPDATE public.career_applications a
   SET candidate_id = c.id
  FROM public.hr_candidates c
 WHERE a.candidate_id IS NULL AND lower(a.email) = lower(c.email);

UPDATE public.career_applications
   SET pipeline_status = CASE status
         WHEN 'Shortlisted' THEN 'shortlisted'
         WHEN 'Interview'   THEN 'shortlisted'
         WHEN 'Offered'     THEN 'selected'
         WHEN 'Rejected'    THEN 'rejected'
         ELSE 'applied' END,
       status_changed_at = coalesce(status_changed_at, created_at),
       ack_email_status = coalesce(ack_email_status, 'skipped'),
       source = 'legacy'
 WHERE pipeline_status IS NULL;
UPDATE public.career_applications SET status = public.hr_legacy_stage(pipeline_status)
 WHERE status IS DISTINCT FROM public.hr_legacy_stage(pipeline_status)
   AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_career_applications_transition');

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id, created_at FROM public.career_applications WHERE application_code IS NULL ORDER BY created_at LOOP
    UPDATE public.career_applications
       SET application_code = 'APP-' || extract(year FROM r.created_at AT TIME ZONE 'Asia/Kathmandu')::int || '-' ||
                              lpad(public.hr_next_number('application:' || extract(year FROM r.created_at AT TIME ZONE 'Asia/Kathmandu')::int)::text, 5, '0')
     WHERE id = r.id;
  END LOOP;
END $$;

ALTER TABLE public.career_applications ALTER COLUMN pipeline_status SET DEFAULT 'applied';
ALTER TABLE public.career_applications ALTER COLUMN pipeline_status SET NOT NULL;
DO $$ BEGIN
  ALTER TABLE public.career_applications ADD CONSTRAINT career_applications_pipeline_status_chk CHECK (pipeline_status IN (
    'applied', 'under_screening', 'shortlisted', 'interview_scheduled', 'interview_completed', 'pending_evaluation',
    'recommended', 'pending_final_approval', 'selected', 'offer_sent', 'offer_accepted', 'hired',
    'rejected', 'withdrawn', 'on_hold', 'offer_declined'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.career_applications ADD CONSTRAINT career_applications_source_chk CHECK (source IN ('website', 'hr_portal', 'legacy'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE UNIQUE INDEX IF NOT EXISTS career_applications_code_uq ON public.career_applications (application_code) WHERE application_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS career_applications_status_idx ON public.career_applications (pipeline_status, created_at DESC);
CREATE INDEX IF NOT EXISTS career_applications_candidate_idx ON public.career_applications (candidate_id);
CREATE INDEX IF NOT EXISTS career_applications_career_idx ON public.career_applications (career_id);

-- One live application per person per opening. Created only when existing data
-- allows it; otherwise the intake trigger below still blocks new duplicates.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.career_applications
     WHERE pipeline_status <> 'withdrawn'
     GROUP BY career_id, lower(email) HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS career_applications_one_live_per_job
      ON public.career_applications (career_id, lower(email)) WHERE pipeline_status <> 'withdrawn';
  ELSE
    RAISE NOTICE 'career_applications has historic duplicates; unique index skipped (trigger still prevents new ones).';
  END IF;
END $$;

-- Intake: normalises every insert. Inserts made by website visitors (anon) or
-- signed-in browser sessions (authenticated) can never choose workflow values.
CREATE OR REPLACE FUNCTION public.tg_career_applications_intake()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job public.careers%ROWTYPE;
  v_priv public.hr_job_private%ROWTYPE;
  v_candidate uuid;
  v_year int := extract(year FROM public.hr_kathmandu_today())::int;
  v_untrusted boolean := public.hr_is_untrusted_caller();
BEGIN
  NEW.email := lower(trim(NEW.email));
  SELECT * INTO v_job FROM public.careers WHERE id = NEW.career_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'JOB_NOT_FOUND: This position does not exist.' USING ERRCODE = 'P0001';
  END IF;
  IF v_untrusted AND NOT (v_job.job_status = 'published' AND (v_job.deadline IS NULL OR v_job.deadline >= public.hr_kathmandu_today())) THEN
    RAISE EXCEPTION 'JOB_CLOSED: This position is no longer accepting applications.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.career_applications
     WHERE career_id = NEW.career_id AND lower(email) = NEW.email AND pipeline_status <> 'withdrawn'
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_APPLICATION: You have already applied for this position.' USING ERRCODE = '23505';
  END IF;

  IF v_untrusted OR NEW.application_code IS NULL THEN
    SELECT * INTO v_priv FROM public.hr_job_private WHERE id = NEW.career_id;
    INSERT INTO public.hr_candidates (candidate_code, full_name, email, phone, address, linkedin_url, portfolio_url)
    VALUES ('CAN-' || lpad(public.hr_next_number('candidate')::text, 6, '0'), NEW.full_name, NEW.email, NEW.phone,
            NEW.address, NEW.linkedin_url, NEW.portfolio_url)
    ON CONFLICT ((lower(email))) DO UPDATE
      SET full_name = EXCLUDED.full_name,
          phone = coalesce(EXCLUDED.phone, hr_candidates.phone),
          address = coalesce(EXCLUDED.address, hr_candidates.address),
          linkedin_url = coalesce(EXCLUDED.linkedin_url, hr_candidates.linkedin_url),
          portfolio_url = coalesce(EXCLUDED.portfolio_url, hr_candidates.portfolio_url),
          updated_at = now()
    RETURNING id INTO v_candidate;

    NEW.application_code := 'APP-' || v_year || '-' || lpad(public.hr_next_number('application:' || v_year)::text, 5, '0');
    NEW.candidate_id := v_candidate;
    NEW.pipeline_status := 'applied';
    NEW.status_changed_at := now();
    NEW.recruiter_id := v_priv.recruiter_id;
    NEW.hiring_manager_id := v_priv.hiring_manager_id;
    NEW.screening := NULL;
    NEW.on_hold_from := NULL;
    NEW.rejection_reason := NULL;
    NEW.ack_email_status := NULL;      -- acknowledgement still to send (hrms scheduled job)
    NEW.version := 1;
    IF v_untrusted THEN
      NEW.source := 'website';
      NEW.cv_path := NULL;              -- private paths are only set by the hrms function
      NEW.created_at := now();
    END IF;
  END IF;
  NEW.status := public.hr_legacy_stage(NEW.pipeline_status);
  NEW.updated_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_career_applications_intake ON public.career_applications;
CREATE TRIGGER trg_career_applications_intake
  BEFORE INSERT ON public.career_applications
  FOR EACH ROW EXECUTE FUNCTION public.tg_career_applications_intake();

-- The status graph. Keep identical to TRANSITIONS in
-- supabase/functions/_shared/hrms/pipeline.ts (a unit test compares them).
CREATE OR REPLACE FUNCTION public.hr_pipeline_transition_allowed(p_from text, p_to text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT (p_from, p_to) IN (
    ('applied','under_screening'), ('applied','rejected'), ('applied','withdrawn'), ('applied','on_hold'),
    ('under_screening','shortlisted'), ('under_screening','rejected'), ('under_screening','withdrawn'), ('under_screening','on_hold'),
    ('shortlisted','interview_scheduled'), ('shortlisted','rejected'), ('shortlisted','withdrawn'), ('shortlisted','on_hold'),
    ('interview_scheduled','interview_completed'), ('interview_scheduled','shortlisted'), ('interview_scheduled','rejected'), ('interview_scheduled','withdrawn'), ('interview_scheduled','on_hold'),
    ('interview_completed','interview_scheduled'), ('interview_completed','pending_evaluation'), ('interview_completed','rejected'), ('interview_completed','withdrawn'), ('interview_completed','on_hold'),
    ('pending_evaluation','recommended'), ('pending_evaluation','shortlisted'), ('pending_evaluation','interview_scheduled'), ('pending_evaluation','rejected'), ('pending_evaluation','withdrawn'), ('pending_evaluation','on_hold'),
    ('recommended','pending_final_approval'), ('recommended','rejected'), ('recommended','withdrawn'), ('recommended','on_hold'),
    ('pending_final_approval','selected'), ('pending_final_approval','rejected'), ('pending_final_approval','pending_evaluation'), ('pending_final_approval','withdrawn'), ('pending_final_approval','on_hold'),
    ('selected','offer_sent'), ('selected','rejected'), ('selected','withdrawn'),
    ('offer_sent','offer_accepted'), ('offer_sent','offer_declined'), ('offer_sent','withdrawn'),
    ('offer_accepted','hired'), ('offer_accepted','withdrawn'),
    ('rejected','under_screening'),
    ('on_hold','applied'), ('on_hold','under_screening'), ('on_hold','shortlisted'), ('on_hold','interview_scheduled'), ('on_hold','interview_completed'), ('on_hold','pending_evaluation'), ('on_hold','recommended'), ('on_hold','pending_final_approval'), ('on_hold','rejected'), ('on_hold','withdrawn'),
    ('offer_declined','selected')
  )
$$;

CREATE OR REPLACE FUNCTION public.tg_career_applications_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.pipeline_status IS DISTINCT FROM OLD.pipeline_status THEN
    IF NOT public.hr_pipeline_transition_allowed(OLD.pipeline_status, NEW.pipeline_status) THEN
      RAISE EXCEPTION 'INVALID_TRANSITION: % -> % is not allowed', OLD.pipeline_status, NEW.pipeline_status USING ERRCODE = 'P0001';
    END IF;
    NEW.status_changed_at := now();
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    -- Old screens (5-stage column) may no longer move candidates: the HR portal owns the workflow.
    RAISE EXCEPTION 'LEGACY_STATUS_READ_ONLY: Change recruitment status in the HR portal.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.version IS NOT DISTINCT FROM OLD.version THEN NEW.version := OLD.version + 1; END IF;
  NEW.status := public.hr_legacy_stage(NEW.pipeline_status);
  NEW.updated_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_career_applications_transition ON public.career_applications;
CREATE TRIGGER trg_career_applications_transition
  BEFORE UPDATE ON public.career_applications
  FOR EACH ROW EXECUTE FUNCTION public.tg_career_applications_transition();

-- -----------------------------------------------------------------------------
-- 4. Workflow tables
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hr_application_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.career_applications(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('status','note','assignment','screening','interview','evaluation','decision','offer','email','system')),
  from_status text,
  to_status text,
  summary text NOT NULL,
  reason text,
  data jsonb,
  actor_id uuid,
  actor_email text NOT NULL,
  actor_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hr_application_events_app_idx ON public.hr_application_events (application_id, created_at);

-- Interviews, evaluations, decisions and offers RESTRICT deletion of an
-- application: recruitment history is kept for the retention period.
CREATE TABLE IF NOT EXISTS public.hr_interviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.career_applications(id) ON DELETE RESTRICT,
  round_no integer NOT NULL CHECK (round_no >= 1),
  round_name text NOT NULL,
  interview_type text NOT NULL CHECK (interview_type IN ('hr','technical','practical','management','other')),
  date date NOT NULL,
  start_time text NOT NULL CHECK (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time text NOT NULL CHECK (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  mode text NOT NULL CHECK (mode IN ('online','offline')),
  meeting_url text,
  location text,
  interviewer_ids uuid[] NOT NULL CHECK (cardinality(interviewer_ids) >= 1),
  instructions text,
  notes text,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','cancelled','no_show')),
  reschedule_count integer NOT NULL DEFAULT 0,
  cancel_reason text,
  reminder_sent_at timestamptz,
  completed_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CHECK (end_time > start_time),
  CHECK ((mode = 'online' AND meeting_url IS NOT NULL) OR (mode = 'offline' AND location IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS hr_interviews_app_idx ON public.hr_interviews (application_id);
CREATE INDEX IF NOT EXISTS hr_interviews_date_idx ON public.hr_interviews (date, start_time) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS hr_interviews_interviewers_idx ON public.hr_interviews USING gin (interviewer_ids);

CREATE TABLE IF NOT EXISTS public.hr_interview_evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  interview_id uuid NOT NULL REFERENCES public.hr_interviews(id) ON DELETE RESTRICT,
  application_id uuid NOT NULL REFERENCES public.career_applications(id) ON DELETE RESTRICT,
  interviewer_id uuid NOT NULL,
  interviewer_name text NOT NULL,
  form text NOT NULL CHECK (form IN ('technical','hr','general')),
  scores jsonb NOT NULL,
  overall_score numeric(3,2) NOT NULL CHECK (overall_score BETWEEN 1 AND 5),
  feedback text NOT NULL,
  strengths text NOT NULL,
  weaknesses text NOT NULL,
  recommendation text NOT NULL CHECK (recommendation IN ('select','reject','further_evaluation')),
  salary_expectation text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (interview_id, interviewer_id)
);

CREATE TABLE IF NOT EXISTS public.hr_hiring_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES public.career_applications(id) ON DELETE RESTRICT,
  stage text NOT NULL CHECK (stage IN ('hiring_manager','submission','final_approval')),
  decision text NOT NULL CHECK (decision IN ('recommend_select','recommend_reject','request_interview','hold','submitted','approve','reject','request_evaluation')),
  justification text NOT NULL,
  proposed_compensation jsonb,
  decided_by_id uuid,
  decided_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hr_hiring_decisions_app_idx ON public.hr_hiring_decisions (application_id, created_at);

CREATE TABLE IF NOT EXISTS public.hr_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_code text NOT NULL UNIQUE,
  application_id uuid NOT NULL REFERENCES public.career_applications(id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('draft','pending_approval','approved','sent','accepted','declined','expired','withdrawn')),
  details jsonb NOT NULL,
  approved_by_id uuid,
  approved_by_name text,
  approved_at timestamptz,
  sent_at timestamptz,
  responded_at timestamptz,
  response_note text,
  response_channel text CHECK (response_channel IN ('candidate_link','manual')),
  response_recorded_by text,
  response_token_hash text,
  pdf_path text,
  signed_document_path text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_offers_token_uq ON public.hr_offers (response_token_hash) WHERE response_token_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS hr_offers_one_open_per_app ON public.hr_offers (application_id)
  WHERE status IN ('draft','pending_approval','approved','sent','accepted');

-- -----------------------------------------------------------------------------
-- 5. Communication, roles, settings
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hr_email_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL,
  name text NOT NULL,
  category text NOT NULL CHECK (category IN ('recruitment','onboarding','leave','payroll','performance')),
  subject text NOT NULL,
  body text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Exactly one template per type, except rejection (several variants).
CREATE UNIQUE INDEX IF NOT EXISTS hr_email_templates_one_per_key ON public.hr_email_templates (key) WHERE key <> 'rejection';

CREATE TABLE IF NOT EXISTS public.hr_email_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid REFERENCES public.career_applications(id) ON DELETE CASCADE,
  employee_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  template_key text NOT NULL,
  to_email text NOT NULL,
  subject text NOT NULL,
  body_text text NOT NULL,
  status text NOT NULL CHECK (status IN ('sent','failed','not_configured')),
  error text,
  provider text,
  sent_by_id uuid,
  sent_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hr_email_messages_app_idx ON public.hr_email_messages (application_id, created_at);

CREATE TABLE IF NOT EXISTS public.hr_role_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('hr_admin','recruiter','final_approver','finance_approver')),
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (profile_id, role)
);

CREATE TABLE IF NOT EXISTS public.hr_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  singleton boolean NOT NULL DEFAULT true UNIQUE CHECK (singleton),
  company_name text NOT NULL DEFAULT 'Digo Solution',
  portal_url text NOT NULL DEFAULT 'https://crm.digosolution.com',
  offers_require_approval boolean NOT NULL DEFAULT true,
  retention_days integer NOT NULL DEFAULT 730 CHECK (retention_days BETWEEN 30 AND 3650),
  hr_notification_email text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 6. Lockdown: hr_* tables are reachable only through the hrms function
-- -----------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'hr_counters','hr_org_departments','hr_designations','hr_job_private','hr_candidates','hr_application_events',
    'hr_interviews','hr_interview_evaluations','hr_hiring_decisions','hr_offers','hr_email_templates',
    'hr_email_messages','hr_role_grants','hr_settings'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.hr_next_number(text) FROM PUBLIC, anon, authenticated;

-- The old "HR can update" policy let browser sessions edit workflow columns
-- directly; the workflow now runs only through the hrms function.
DROP POLICY IF EXISTS career_apps_hr_update ON public.career_applications;

-- -----------------------------------------------------------------------------
-- 7. Private storage for CVs, offers and (later) onboarding documents
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('hr-private', 'hr-private', false, 15728640, ARRAY[
      'application/pdf', 'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'image/jpeg', 'image/png'])
    ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;
  -- No storage.objects policies are created for hr-private: anon and
  -- authenticated cannot list, read or write it. The hrms function uses the
  -- service role and hands out short-lived signed URLs after checking access.
END $$;

-- -----------------------------------------------------------------------------
-- 8. Scheduled work (deadline closing, acknowledgement emails for direct
--    website inserts, interview reminders, offer expiry) calls the function:
--      POST <SUPABASE_URL>/functions/v1/hrms/internal/run-scheduled
--      header x-cron-secret: <HRMS_CRON_SECRET>
--    Schedule it every 15 minutes with pg_cron + pg_net (see supabase/README.md);
--    it is not created here because the secret must not live in a migration.
-- -----------------------------------------------------------------------------
