-- ============================================================================
-- Digo Sales CRM - Migration 002: Normalization, Stage History & Immutable Audit
-- ============================================================================

-- 1. Canonical Email & Phone Normalizers (Nepal +977 & International Safe)
CREATE OR REPLACE FUNCTION public.normalize_email(raw_email text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT NULLIF(lower(trim(coalesce(raw_email, ''))), '');
$$;

CREATE OR REPLACE FUNCTION public.normalize_phone(raw_phone text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  digits text;
BEGIN
  IF raw_phone IS NULL THEN
    RETURN NULL;
  END IF;
  digits := regexp_replace(raw_phone, '[^0-9]', '', 'g');
  IF digits = '' THEN
    RETURN NULL;
  END IF;
  -- Strip Nepal country code 977 or 00977 when followed by 9-10 local digits
  IF digits ~ '^00977[0-9]{9,10}$' THEN
    digits := substring(digits FROM 6);
  ELSIF digits ~ '^977[0-9]{9,10}$' THEN
    digits := substring(digits FROM 4);
  ELSIF digits ~ '^0[0-9]{9,10}$' THEN
    digits := substring(digits FROM 2);
  END IF;
  RETURN digits;
END;
$$;

-- 2. Role Helper Functions (Used by Triggers & RLS)
CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin' AND status = 'active'
  );
$$;

-- 3. Clients Normalization & Ownership Protection Trigger
CREATE OR REPLACE FUNCTION public.tg_clients_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.email_normalized := public.normalize_email(NEW.email);
  NEW.phone_normalized := public.normalize_phone(NEW.phone);
  NEW.updated_at := now();

  IF TG_OP = 'INSERT' THEN
    IF NOT public.is_admin() THEN
      NEW.owner_id := auth.uid();
    END IF;
    NEW.created_by := coalesce(auth.uid(), NEW.owner_id);
  ELSIF TG_OP = 'UPDATE' THEN
    -- Prevent non-admins from changing owner_id or created_by
    IF NOT public.is_admin() AND current_setting('digo.bypass_owner_lock', true) IS DISTINCT FROM 'on' THEN
      IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
        RAISE EXCEPTION 'Only Admin can reassign client ownership';
      END IF;
      IF NEW.is_deleted = false AND OLD.is_deleted = true THEN
        RAISE EXCEPTION 'Only Admin can restore deleted client records';
      END IF;
    END IF;
    IF NEW.is_deleted = true AND OLD.is_deleted = false THEN
      NEW.deleted_at := now();
      NEW.deleted_by := auth.uid();
    ELSIF NEW.is_deleted = false AND OLD.is_deleted = true THEN
      NEW.deleted_at := NULL;
      NEW.deleted_by := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_clients_before_write ON public.clients;
CREATE TRIGGER trg_clients_before_write
  BEFORE INSERT OR UPDATE ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.tg_clients_before_write();

-- 4. Deals Ownership Protection & Closed Timestamp Trigger
CREATE OR REPLACE FUNCTION public.tg_deals_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.currency = 'NPR' THEN
    NEW.exchange_rate_to_npr := 1.0;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT public.is_admin() THEN
      NEW.owner_id := auth.uid();
    END IF;
    NEW.created_by := coalesce(auth.uid(), NEW.owner_id);
    IF NEW.stage IN ('won', 'lost') THEN
      NEW.closed_at := coalesce(NEW.closed_at, now());
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NOT public.is_admin() AND current_setting('digo.bypass_owner_lock', true) IS DISTINCT FROM 'on' THEN
      IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
        RAISE EXCEPTION 'Only Admin can reassign deal ownership';
      END IF;
    END IF;
    IF NEW.stage IN ('won', 'lost') AND OLD.stage NOT IN ('won', 'lost') THEN
      NEW.closed_at := now();
    ELSIF NEW.stage NOT IN ('won', 'lost') THEN
      NEW.closed_at := NULL;
    END IF;
    IF NEW.is_deleted = true AND OLD.is_deleted = false THEN
      NEW.deleted_at := now();
      NEW.deleted_by := auth.uid();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_deals_before_write ON public.deals;
CREATE TRIGGER trg_deals_before_write
  BEFORE INSERT OR UPDATE ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.tg_deals_before_write();

-- 5. Automatic Deal Stage History Trigger
CREATE OR REPLACE FUNCTION public.tg_record_deal_stage_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prev_changed_at timestamptz;
  v_duration bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.deal_stage_history (deal_id, from_stage, to_stage, changed_by, duration_seconds, note)
    VALUES (NEW.id, NULL, NEW.stage, coalesce(auth.uid(), NEW.created_by), 0, 'Deal created');
  ELSIF TG_OP = 'UPDATE' AND NEW.stage IS DISTINCT FROM OLD.stage THEN
    SELECT changed_at INTO v_prev_changed_at
    FROM public.deal_stage_history
    WHERE deal_id = NEW.id
    ORDER BY changed_at DESC
    LIMIT 1;

    v_duration := CASE
      WHEN v_prev_changed_at IS NOT NULL THEN EXTRACT(EPOCH FROM (now() - v_prev_changed_at))::bigint
      ELSE NULL
    END;

    INSERT INTO public.deal_stage_history (deal_id, from_stage, to_stage, changed_by, duration_seconds, note)
    VALUES (
      NEW.id,
      OLD.stage,
      NEW.stage,
      coalesce(auth.uid(), NEW.owner_id),
      v_duration,
      CASE WHEN NEW.stage = 'lost' THEN NEW.lost_reason ELSE NULL END
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_record_deal_stage_history ON public.deals;
CREATE TRIGGER trg_record_deal_stage_history
  AFTER INSERT OR UPDATE OF stage ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.tg_record_deal_stage_history();

-- 6. Update Client Last Contacted Timestamp on Activity
CREATE OR REPLACE FUNCTION public.tg_update_client_last_contacted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.is_deleted = false AND (NEW.is_task = false OR NEW.completed_at IS NOT NULL) THEN
    UPDATE public.clients
    SET last_contacted_at = GREATEST(coalesce(last_contacted_at, NEW.occurred_at), NEW.occurred_at)
    WHERE id = NEW.client_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_update_client_last_contacted ON public.activities;
CREATE TRIGGER trg_update_client_last_contacted
  AFTER INSERT OR UPDATE ON public.activities
  FOR EACH ROW EXECUTE FUNCTION public.tg_update_client_last_contacted();

-- 7. Generic Append-Only Audit Trigger
CREATE OR REPLACE FUNCTION public.tg_append_audit_log()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old jsonb;
  v_new jsonb;
  v_action public.audit_action;
  v_changed text[];
  v_record_id uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_new := to_jsonb(NEW);
    v_record_id := (v_new ->> 'id')::uuid;
    v_action := 'INSERT';
  ELSIF TG_OP = 'UPDATE' THEN
    v_old := to_jsonb(OLD);
    v_new := to_jsonb(NEW);
    v_record_id := (v_new ->> 'id')::uuid;

    SELECT array_agg(n.key)
    INTO v_changed
    FROM jsonb_each(v_new) AS n(key, value)
    WHERE n.key <> 'updated_at'
      AND (v_old -> n.key) IS DISTINCT FROM n.value;

    IF v_changed IS NULL OR array_length(v_changed, 1) IS NULL THEN
      RETURN NEW;
    END IF;

    IF (v_old ->> 'is_deleted') = 'false' AND (v_new ->> 'is_deleted') = 'true' THEN
      v_action := 'SOFT_DELETE';
    ELSIF (v_old ->> 'is_deleted') = 'true' AND (v_new ->> 'is_deleted') = 'false' THEN
      v_action := 'RESTORE';
    ELSIF (v_old ->> 'owner_id') IS DISTINCT FROM (v_new ->> 'owner_id') THEN
      v_action := 'REASSIGN';
    ELSE
      v_action := 'UPDATE';
    END IF;
  END IF;

  INSERT INTO public.audit_logs (table_name, record_id, action, actor_id, old_data, new_data, changed_fields)
  VALUES (TG_TABLE_NAME, v_record_id, v_action, auth.uid(), v_old, v_new, v_changed);

  RETURN NEW;
END;
$$;

DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'profiles', 'user_invitations', 'clients', 'deals',
    'activities', 'daily_progress_logs', 'sales_targets', 'ownership_transfers'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit_%I ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_audit_%I AFTER INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.tg_append_audit_log();',
      tbl, tbl
    );
  END LOOP;
END $$;

-- 8. Block All Mutations on audit_logs & Hard Deletes Across CRM Tables
CREATE OR REPLACE FUNCTION public.tg_block_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only and cannot be modified or deleted';
END;
$$;

DROP TRIGGER IF EXISTS trg_block_audit_mutation ON public.audit_logs;
CREATE TRIGGER trg_block_audit_mutation
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.tg_block_audit_mutation();

REVOKE DELETE ON public.profiles, public.clients, public.deals, public.deal_stage_history,
  public.activities, public.daily_progress_logs, public.ownership_transfers, public.audit_logs
  FROM anon, authenticated;

REVOKE INSERT, UPDATE ON public.audit_logs FROM anon, authenticated;
