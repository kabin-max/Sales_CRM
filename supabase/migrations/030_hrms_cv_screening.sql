-- =============================================================================
-- 030 — HRMS Automated CV Screening (Amazon Textract + Amazon Nova Lite)
--
-- Adds configurable ATS pass threshold / email behavior to hr_settings and a
-- locked-down hr_application_ats table (unreachable by anon / authenticated;
-- only the `hrms` Edge Function reads or writes it).
-- Idempotent: safe to re-run.
-- =============================================================================

ALTER TABLE public.hr_settings
  ADD COLUMN IF NOT EXISTS ats_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS ats_pass_threshold integer NOT NULL DEFAULT 70,
  ADD COLUMN IF NOT EXISTS ats_auto_shortlist_email boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS ats_auto_reject_email boolean NOT NULL DEFAULT false;

DO $$ BEGIN
  ALTER TABLE public.hr_settings
    ADD CONSTRAINT hr_settings_ats_pass_threshold_chk CHECK (ats_pass_threshold BETWEEN 1 AND 100);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS public.hr_application_ats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL UNIQUE REFERENCES public.career_applications(id) ON DELETE CASCADE,
  ats_status text NOT NULL DEFAULT 'pending' CHECK (ats_status IN ('pending', 'processing', 'scored', 'failed', 'skipped')),
  score integer CHECK (score IS NULL OR (score BETWEEN 0 AND 100)),
  threshold_used integer NOT NULL DEFAULT 70 CHECK (threshold_used BETWEEN 1 AND 100),
  decision text CHECK (decision IS NULL OR decision IN ('suitable', 'unsuitable')),
  matched_skills text[] NOT NULL DEFAULT '{}',
  missing_skills text[] NOT NULL DEFAULT '{}',
  analysis jsonb,
  extracted_text text,
  provider_meta jsonb,
  error text,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hr_application_ats_status_idx
  ON public.hr_application_ats (ats_status, score DESC);

ALTER TABLE public.hr_application_ats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_application_ats FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.hr_application_ats FROM anon, authenticated;
