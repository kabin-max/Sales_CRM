-- ============================================================================
-- Digo Employee Platform - Migration 008: CMS Parity & Delete RLS Policies
-- ============================================================================
-- Additive, idempotent migration aligning CMS & Partner Portal tables with
-- Sales_CRM RBAC policies and adding missing DELETE RLS policies.
-- Does not alter 005_employee_platform.sql.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Reconcile support_tickets with Digo-CMS / Partner Portal schema
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.support_tickets') IS NOT NULL THEN
    ALTER TABLE public.support_tickets
      ADD COLUMN IF NOT EXISTS ticket_number text,
      ADD COLUMN IF NOT EXISTS partner_id uuid,
      ADD COLUMN IF NOT EXISTS category text DEFAULT 'General',
      ADD COLUMN IF NOT EXISTS handler_mode text DEFAULT 'human',
      ADD COLUMN IF NOT EXISTS assigned_admin_email text,
      ADD COLUMN IF NOT EXISTS escalation_reason text,
      ADD COLUMN IF NOT EXISTS escalated_at timestamptz,
      ADD COLUMN IF NOT EXISTS related_resource text,
      ADD COLUMN IF NOT EXISTS last_message_at timestamptz DEFAULT now();

    -- Backfill ticket_number from ticket_no if present
    UPDATE public.support_tickets
    SET ticket_number = COALESCE(ticket_number, ticket_no)
    WHERE ticket_number IS NULL;

    -- Expand status check to cover Partner Portal / AI support workflow states
    ALTER TABLE public.support_tickets DROP CONSTRAINT IF EXISTS support_tickets_status_check;
    ALTER TABLE public.support_tickets
      ADD CONSTRAINT support_tickets_status_check
      CHECK (status IN (
        'new', 'open', 'ai_responded', 'escalated', 'pending',
        'in_progress', 'waiting_for_partner', 'resolved', 'closed'
      ));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.support_ticket_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets(id) ON DELETE CASCADE,
  sender_type text NOT NULL CHECK (sender_type IN ('partner', 'admin', 'ai', 'system')),
  sender_id uuid,
  sender_name text,
  message text NOT NULL,
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  citations jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_support_ticket_messages_ticket
  ON public.support_ticket_messages (ticket_id, created_at);

ALTER TABLE public.support_ticket_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS support_ticket_messages_rw ON public.support_ticket_messages;
CREATE POLICY support_ticket_messages_rw ON public.support_ticket_messages
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.has_permission('ticket.manage'))
  WITH CHECK (public.is_admin() OR public.has_permission('ticket.manage'));

-- ---------------------------------------------------------------------------
-- 2. Partner Announcements & Admin Settings (if not already provisioned)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.partner_announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  content text NOT NULL,
  type text NOT NULL DEFAULT 'announcement',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.partner_announcements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS partner_announcements_read ON public.partner_announcements;
CREATE POLICY partner_announcements_read ON public.partner_announcements
  FOR SELECT TO authenticated
  USING (public.is_active_user());

DROP POLICY IF EXISTS partner_announcements_manage ON public.partner_announcements;
CREATE POLICY partner_announcements_manage ON public.partner_announcements
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.has_permission('partner_onboarding.manage'))
  WITH CHECK (public.is_admin() OR public.has_permission('partner_onboarding.manage'));

CREATE TABLE IF NOT EXISTS public.admin_settings (
  setting_key text PRIMARY KEY,
  setting_value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS admin_settings_finance_rw ON public.admin_settings;
CREATE POLICY admin_settings_finance_rw ON public.admin_settings
  FOR ALL TO authenticated
  USING (public.is_admin() OR public.has_permission('invoice.manage'))
  WITH CHECK (public.is_admin() OR public.has_permission('invoice.manage'));

-- ---------------------------------------------------------------------------
-- 3. Add missing DELETE RLS policies on career_applications & inquiries
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.career_applications') IS NOT NULL THEN
    DROP POLICY IF EXISTS career_apps_hr_delete ON public.career_applications;
    CREATE POLICY career_apps_hr_delete ON public.career_applications
      FOR DELETE TO authenticated
      USING (public.is_admin() OR public.has_permission('job_application.manage'));
  END IF;

  IF to_regclass('public.inquiries') IS NOT NULL THEN
    DROP POLICY IF EXISTS inquiries_staff_delete ON public.inquiries;
    CREATE POLICY inquiries_staff_delete ON public.inquiries
      FOR DELETE TO authenticated
      USING (public.is_admin() OR public.has_permission('inquiry.manage'));
  END IF;
END $$;
