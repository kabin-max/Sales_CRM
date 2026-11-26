-- ============================================================================
-- Digo Sales CRM - Migration 001: Initial Schema, Enums & Indexes
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- 1. Domain Enums
DO $$ BEGIN
  CREATE TYPE public.user_role AS ENUM ('admin', 'sales');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.user_status AS ENUM ('active', 'deactivated');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.invite_status AS ENUM ('pending', 'accepted', 'revoked');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.deal_stage AS ENUM ('new', 'contacted', 'negotiation', 'won', 'lost');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.currency_code AS ENUM ('NPR', 'USD');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.activity_type AS ENUM ('call', 'meeting', 'email', 'follow_up', 'note');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.audit_action AS ENUM ('INSERT', 'UPDATE', 'SOFT_DELETE', 'RESTORE', 'REASSIGN', 'EXPORT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Organization Settings (Singleton)
CREATE TABLE IF NOT EXISTS public.crm_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  company_name text NOT NULL DEFAULT 'Digo Solution',
  default_usd_to_npr numeric(10, 4) NOT NULL DEFAULT 135.50 CHECK (default_usd_to_npr > 0),
  timezone text NOT NULL DEFAULT 'Asia/Kathmandu',
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.crm_settings (id, company_name, default_usd_to_npr, timezone)
VALUES (1, 'Digo Solution', 135.50, 'Asia/Kathmandu')
ON CONFLICT (id) DO NOTHING;

-- 3. Profiles (1:1 with auth.users, never deleted)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL,
  avatar_url text,
  role public.user_role NOT NULL DEFAULT 'sales',
  status public.user_status NOT NULL DEFAULT 'active',
  deactivated_at timestamptz,
  deactivated_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4. User Invitations (Invite-Only Onboarding Gate)
CREATE TABLE IF NOT EXISTS public.user_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  role public.user_role NOT NULL DEFAULT 'sales',
  status public.invite_status NOT NULL DEFAULT 'pending',
  invited_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '14 days'),
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 5. Clients (Company-Owned Contact Records)
CREATE TABLE IF NOT EXISTS public.clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  contact_name text NOT NULL CHECK (char_length(trim(contact_name)) >= 2),
  company_name text,
  phone text,
  phone_normalized text,
  email text,
  email_normalized text,
  address text,
  source text NOT NULL DEFAULT 'referral',
  tags text[] NOT NULL DEFAULT '{}',
  notes text,
  last_contacted_at timestamptz,
  is_deleted boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  deleted_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT clients_contact_method_required CHECK (
    (phone_normalized IS NOT NULL AND phone_normalized <> '') OR
    (email_normalized IS NOT NULL AND email_normalized <> '')
  )
);

-- Partial Unique Indexes for Active Duplicate Protection
CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_unique_email
  ON public.clients (email_normalized)
  WHERE email_normalized IS NOT NULL AND email_normalized <> '' AND is_deleted = false;

CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_unique_phone
  ON public.clients (phone_normalized)
  WHERE phone_normalized IS NOT NULL AND phone_normalized <> '' AND is_deleted = false;

CREATE INDEX IF NOT EXISTS idx_clients_owner_active ON public.clients (owner_id) WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_clients_tags_gin ON public.clients USING GIN (tags);
CREATE INDEX IF NOT EXISTS idx_clients_search_trgm ON public.clients USING GIN (
  (coalesce(contact_name, '') || ' ' || coalesce(company_name, '') || ' ' || coalesce(email, '') || ' ' || coalesce(phone, '')) gin_trgm_ops
);

-- 6. Deals (1 Client -> Many Deals, Multi-Currency Normalized to NPR)
CREATE TABLE IF NOT EXISTS public.deals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (char_length(trim(title)) >= 2),
  stage public.deal_stage NOT NULL DEFAULT 'new',
  position float8 NOT NULL DEFAULT 1000,
  currency public.currency_code NOT NULL DEFAULT 'NPR',
  deal_value numeric(14, 2) NOT NULL DEFAULT 0 CHECK (deal_value >= 0),
  exchange_rate_to_npr numeric(10, 4) NOT NULL DEFAULT 1.0 CHECK (exchange_rate_to_npr > 0),
  deal_value_npr numeric(16, 2) GENERATED ALWAYS AS (ROUND(deal_value * exchange_rate_to_npr, 2)) STORED,
  expected_close_date date,
  next_followup_date date,
  closed_at timestamptz,
  lost_reason text,
  notes text,
  is_deleted boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  deleted_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT deals_lost_reason_check CHECK (
    stage <> 'lost' OR (lost_reason IS NOT NULL AND char_length(trim(lost_reason)) >= 3)
  )
);

CREATE INDEX IF NOT EXISTS idx_deals_owner_stage ON public.deals (owner_id, stage) WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_deals_client ON public.deals (client_id) WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_deals_followup ON public.deals (next_followup_date) WHERE is_deleted = false AND stage NOT IN ('won', 'lost');

-- 7. Deal Stage History (Immutable Transition Log)
CREATE TABLE IF NOT EXISTS public.deal_stage_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id uuid NOT NULL REFERENCES public.deals(id) ON DELETE RESTRICT,
  from_stage public.deal_stage,
  to_stage public.deal_stage NOT NULL,
  changed_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  duration_seconds bigint,
  note text,
  changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stage_history_deal ON public.deal_stage_history (deal_id, changed_at DESC);

-- 8. Activities (Unified Contact Timeline & Follow-Up Tasks)
CREATE TABLE IF NOT EXISTS public.activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  deal_id uuid REFERENCES public.deals(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  type public.activity_type NOT NULL,
  outcome text,
  summary text NOT NULL CHECK (char_length(trim(summary)) >= 2),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  is_task boolean NOT NULL DEFAULT false,
  due_at timestamptz,
  completed_at timestamptz,
  is_deleted boolean NOT NULL DEFAULT false,
  deleted_at timestamptz,
  deleted_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_activities_client_time ON public.activities (client_id, occurred_at DESC) WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_activities_tasks_due ON public.activities (user_id, due_at) WHERE is_task = true AND completed_at IS NULL AND is_deleted = false;

-- 9. Daily Progress Logs (End-of-Day Rep Check-In)
CREATE TABLE IF NOT EXISTS public.daily_progress_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  log_date date NOT NULL,
  calls_count int NOT NULL DEFAULT 0 CHECK (calls_count >= 0),
  meetings_count int NOT NULL DEFAULT 0 CHECK (meetings_count >= 0),
  followups_completed int NOT NULL DEFAULT 0 CHECK (followups_completed >= 0),
  deals_updated int NOT NULL DEFAULT 0 CHECK (deals_updated >= 0),
  summary_note text NOT NULL CHECK (char_length(trim(summary_note)) >= 5),
  blockers text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, log_date)
);

-- 10. Sales Targets (Monthly Revenue & Daily Activity Quotas)
CREATE TABLE IF NOT EXISTS public.sales_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  period_month date NOT NULL,
  revenue_target_npr numeric(16, 2) NOT NULL DEFAULT 0 CHECK (revenue_target_npr >= 0),
  deals_won_target int NOT NULL DEFAULT 0 CHECK (deals_won_target >= 0),
  daily_calls_target int NOT NULL DEFAULT 15 CHECK (daily_calls_target >= 0),
  daily_meetings_target int NOT NULL DEFAULT 2 CHECK (daily_meetings_target >= 0),
  set_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, period_month)
);

-- 11. Ownership Transfers (Reassignment & Offboarding Ledger)
CREATE TABLE IF NOT EXISTS public.ownership_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  to_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  transferred_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  clients_count int NOT NULL DEFAULT 0,
  deals_count int NOT NULL DEFAULT 0,
  tasks_count int NOT NULL DEFAULT 0,
  affected_record_ids jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 12. Append-Only Audit Logs (Tamper-Proof System Ledger)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id bigserial PRIMARY KEY,
  table_name text NOT NULL,
  record_id uuid NOT NULL,
  action public.audit_action NOT NULL,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  old_data jsonb,
  new_data jsonb,
  changed_fields text[],
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_table_record ON public.audit_logs (table_name, record_id);
