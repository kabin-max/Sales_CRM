-- =============================================================================
-- 028 — HRMS onboarding (shared Digo project; after 027)
--
-- From an accepted offer to an employee account:
--   * hr_onboarding               one record per hire, worked through by the new
--                                 hire on a personal link (token stored hashed)
--   * hr_document_requirements    configurable list of documents to collect
--   * hr_onboarding_documents     uploads (private bucket hr-private), reviewed by HR
--   * hr_sensitive_info           citizenship / PAN / bank details, kept apart
--   * hr_sensitive_access_log     append-only record of every reveal
--
-- No employee is created here. Completing onboarding files a row in the
-- existing public.email_provisioning_requests (migration 010) — the same path
-- HR already uses for new hires — and the administrator's provisioning creates
-- the single public.profiles row. The hrms function then links it back.
--
-- Every table is reachable only through the hrms Edge Function: RLS forced,
-- nothing granted to anon / authenticated. Idempotent.
-- =============================================================================

-- 1. Timeline: allow onboarding events -----------------------------------------
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.hr_application_events'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%kind%';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE public.hr_application_events DROP CONSTRAINT %I', c); END IF;
  ALTER TABLE public.hr_application_events ADD CONSTRAINT hr_application_events_kind_check
    CHECK (kind IN ('status','note','assignment','screening','interview','evaluation','decision','offer','email','onboarding','system'));
END $$;

-- 2. Onboarding ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hr_onboarding (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  onboarding_code text NOT NULL UNIQUE,
  application_id uuid NOT NULL REFERENCES public.career_applications(id) ON DELETE RESTRICT,
  candidate_id uuid REFERENCES public.hr_candidates(id) ON DELETE RESTRICT,
  offer_id uuid REFERENCES public.hr_offers(id) ON DELETE RESTRICT,
  full_name text NOT NULL CHECK (length(trim(full_name)) > 0),
  personal_email text NOT NULL CHECK (personal_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  status text NOT NULL CHECK (status IN ('invited','submitted','changes_requested','verified','account_requested','completed','cancelled')),
  joining_date date,
  workspace_department_code text CHECK (workspace_department_code IN ('admin','marketing','hr','sales','finance','support')),
  org_department_id uuid REFERENCES public.hr_org_departments(id) ON DELETE SET NULL,
  designation_id uuid REFERENCES public.hr_designations(id) ON DELETE SET NULL,
  job_title text,
  manager_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  employment_type text CHECK (employment_type IN ('full_time','part_time','contract','internship','temporary')),
  requested_company_email text,
  personal jsonb,
  tasks jsonb NOT NULL DEFAULT '[]'::jsonb,
  token_hash text UNIQUE,
  token_expires_at timestamptz,
  invited_at timestamptz,
  submitted_at timestamptz,
  verified_at timestamptz,
  verified_by uuid,
  changes_note text,
  email_request_id uuid REFERENCES public.email_provisioning_requests(id) ON DELETE SET NULL,
  profile_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  completed_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT hr_onboarding_token_hex CHECK (token_hash IS NULL OR token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT hr_onboarding_completed_has_profile CHECK (status <> 'completed' OR profile_id IS NOT NULL)
);
-- One live onboarding per application; one employee per onboarding.
CREATE UNIQUE INDEX IF NOT EXISTS hr_onboarding_one_open_per_app
  ON public.hr_onboarding (application_id) WHERE status <> 'cancelled';
CREATE UNIQUE INDEX IF NOT EXISTS hr_onboarding_one_per_profile
  ON public.hr_onboarding (profile_id) WHERE profile_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hr_onboarding_status_idx ON public.hr_onboarding (status);

-- 3. Document requirements (configurable) ---------------------------------------
CREATE TABLE IF NOT EXISTS public.hr_document_requirements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_type text NOT NULL UNIQUE CHECK (doc_type ~ '^[a-z0-9_]{1,40}$'),
  label text NOT NULL CHECK (length(trim(label)) > 0),
  description text,
  required boolean NOT NULL DEFAULT false,
  sensitive boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 100,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.hr_document_requirements (doc_type, label, description, required, sensitive, sort_order) VALUES
  ('citizenship', 'Citizenship certificate (both sides)', NULL, true, true, 10),
  ('pan_card', 'PAN card', 'If you have one.', false, true, 20),
  ('photo', 'Passport-size photo', NULL, true, false, 30),
  ('academic', 'Highest academic certificate / transcript', NULL, true, false, 40),
  ('experience_letter', 'Experience / relieving letter', 'From your last employer, if any.', false, false, 50),
  ('signed_offer', 'Signed offer letter', NULL, false, false, 60)
ON CONFLICT (doc_type) DO NOTHING;

-- 4. Uploaded documents ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hr_onboarding_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  onboarding_id uuid NOT NULL REFERENCES public.hr_onboarding(id) ON DELETE RESTRICT,
  doc_type text NOT NULL,
  file_path text NOT NULL CHECK (file_path LIKE 'onboarding/%'),
  file_name text NOT NULL,
  mime text NOT NULL CHECK (mime IN ('application/pdf','image/jpeg','image/png')),
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','rejected')),
  review_note text,
  reviewed_by uuid,
  reviewed_at timestamptz,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  is_current boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS hr_onboarding_documents_one_current
  ON public.hr_onboarding_documents (onboarding_id, doc_type) WHERE is_current;

-- 5. Sensitive identity and bank details --------------------------------------------
CREATE TABLE IF NOT EXISTS public.hr_sensitive_info (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  onboarding_id uuid NOT NULL UNIQUE REFERENCES public.hr_onboarding(id) ON DELETE RESTRICT,
  profile_id uuid UNIQUE REFERENCES public.profiles(id) ON DELETE SET NULL,
  citizenship_no text CHECK (citizenship_no IS NULL OR citizenship_no ~ '^[0-9][0-9/\- ]{2,29}$'),
  citizenship_issue_district text CHECK (length(citizenship_issue_district) <= 150),
  citizenship_issue_date date,
  pan_no text CHECK (pan_no IS NULL OR pan_no ~ '^[0-9]{9}$'),
  bank_name text CHECK (length(bank_name) <= 150),
  bank_branch text CHECK (length(bank_branch) <= 150),
  bank_account_name text CHECK (length(bank_account_name) <= 150),
  bank_account_no text CHECK (bank_account_no IS NULL OR bank_account_no ~ '^[A-Za-z0-9 -]{6,34}$'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
COMMENT ON TABLE public.hr_sensitive_info IS
  'Citizenship, PAN and bank details. Only the hrms function reads it; values are masked unless an HR administrator reveals them with a purpose, which is logged in hr_sensitive_access_log.';

CREATE TABLE IF NOT EXISTS public.hr_sensitive_access_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  onboarding_id uuid REFERENCES public.hr_onboarding(id) ON DELETE RESTRICT,
  profile_id uuid,
  subject text NOT NULL,
  accessed_by uuid,
  accessed_by_email text NOT NULL,
  purpose text NOT NULL CHECK (length(trim(purpose)) > 0),
  fields text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hr_sensitive_access_log_onboarding_idx ON public.hr_sensitive_access_log (onboarding_id, created_at DESC);

-- Append-only: no one (not even the function) can rewrite or remove the log.
CREATE OR REPLACE FUNCTION public.tg_hr_append_only()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'APPEND_ONLY: % rows cannot be changed or deleted.', TG_TABLE_NAME;
END;
$$;
DROP TRIGGER IF EXISTS trg_hr_sensitive_access_log_append_only ON public.hr_sensitive_access_log;
CREATE TRIGGER trg_hr_sensitive_access_log_append_only
  BEFORE UPDATE OR DELETE ON public.hr_sensitive_access_log
  FOR EACH ROW EXECUTE FUNCTION public.tg_hr_append_only();

-- 6. Lock down ------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['hr_onboarding','hr_document_requirements','hr_onboarding_documents','hr_sensitive_info','hr_sensitive_access_log'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.tg_hr_append_only() FROM PUBLIC, anon, authenticated;
