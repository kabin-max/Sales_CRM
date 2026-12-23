-- =============================================================================
-- 033: Employee handover (offboarding)
--
-- A Team Lead (own-team employees) or an Admin moves a departing employee's
-- work to one or more team members:
--   * clients, open deals, active leads, upcoming meetings, open follow-ups
--     and tasks change owner here (marketing projects and support tickets are
--     moved by their own services and recorded with the same handover);
--   * every move is kept in record_ownership_history ("Owned by X until ...");
--   * past notes, calls, emails and meetings keep their original author;
--   * the handover can be undone for 24 hours;
--   * the employee can then be deactivated (refused while CRM work is still
--     assigned to them, unless the Team Lead confirms the warning).
-- Data is never deleted, only reassigned.
-- =============================================================================
BEGIN;

-- 1. "Leaving" marker on profiles ---------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS leaving_marked_at timestamptz,
  ADD COLUMN IF NOT EXISTS leaving_marked_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS leaving_note text;

-- 2. Tables -------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.employee_handovers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  performed_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  department_code text,
  reason text NOT NULL DEFAULT 'Employee handover',
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'undone')),
  -- [{source, kind, record_id, label, from_user_id, to_user_id, to_was_member?}]
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  recipient_ids uuid[] NOT NULL DEFAULT '{}',
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  draft_client_intro boolean NOT NULL DEFAULT false,
  undo_deadline timestamptz NOT NULL,
  undone_at timestamptz,
  undone_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_employee_handovers_from ON public.employee_handovers (from_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_employee_handovers_dept ON public.employee_handovers (department_code, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_employee_handovers_recipients ON public.employee_handovers USING gin (recipient_ids);

CREATE TABLE IF NOT EXISTS public.record_ownership_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_table text NOT NULL CHECK (record_table IN ('clients', 'deals', 'leads', 'activities')),
  record_id uuid NOT NULL,
  from_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  to_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  owned_until timestamptz NOT NULL DEFAULT now(),
  handover_id uuid REFERENCES public.employee_handovers(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_record_ownership_history_record
  ON public.record_ownership_history (record_table, record_id, owned_until DESC);

ALTER TABLE public.employee_handovers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.record_ownership_history ENABLE ROW LEVEL SECURITY;

-- Writes only happen through the SECURITY DEFINER functions below.
DROP POLICY IF EXISTS employee_handovers_select ON public.employee_handovers;
CREATE POLICY employee_handovers_select ON public.employee_handovers
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (public.current_org_role() = 'team_lead' AND department_code = public.current_department_code())
    OR auth.uid() = ANY (recipient_ids)
  );

DROP POLICY IF EXISTS record_ownership_history_select ON public.record_ownership_history;
CREATE POLICY record_ownership_history_select ON public.record_ownership_history
  FOR SELECT TO authenticated
  USING (public.is_active_user());

GRANT SELECT ON public.employee_handovers, public.record_ownership_history TO authenticated;

-- 3. Let the handover functions change a profile's status ---------------------
-- Same as migration 006, plus a transaction-local switch that only the
-- SECURITY DEFINER handover functions turn on.
CREATE OR REPLACE FUNCTION public.tg_profiles_protect_privileged()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin()
     OR current_setting('digo.handover_profile_change', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF NEW.email IS DISTINCT FROM OLD.email
     OR NEW.department_id IS DISTINCT FROM OLD.department_id
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.deactivated_at IS DISTINCT FROM OLD.deactivated_at
     OR NEW.deactivated_by IS DISTINCT FROM OLD.deactivated_by THEN
    RAISE EXCEPTION 'Only Admin can change email, department, role, or account status';
  END IF;

  RETURN NEW;
END;
$$;

-- 4. Helpers --------------------------------------------------------------------
-- Department of any profile, whatever its status (profile_department_code()
-- only answers for active users, and a departing employee may be inactive).
CREATE OR REPLACE FUNCTION public.handover_department_of(p_user uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(p.department_code, d.code, p.role::text)
  FROM public.profiles p
  LEFT JOIN public.departments d ON d.id = p.department_id
  WHERE p.id = p_user;
$$;

-- Admin: anyone but themselves. Team Lead: employees in their own department.
CREATE OR REPLACE FUNCTION public.handover_can_manage(p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_user IS NOT NULL
    AND p_user IS DISTINCT FROM auth.uid()
    AND public.is_active_user()
    AND (
      public.is_admin()
      OR (
        public.current_org_role() = 'team_lead'
        AND coalesce((SELECT org_role FROM public.profiles WHERE id = p_user), 'employee') = 'employee'
        AND public.handover_department_of(p_user) = public.handover_department_of(auth.uid())
      )
    );
$$;

-- A receiver is an active or invited member of the departing employee's team.
CREATE OR REPLACE FUNCTION public.handover_is_valid_receiver(p_from uuid, p_to uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_to IS NOT NULL
    AND p_to <> p_from
    AND EXISTS (SELECT 1 FROM public.profiles WHERE id = p_to AND status::text IN ('active', 'invited'))
    AND public.handover_department_of(p_to) IS DISTINCT FROM 'admin'
    AND public.handover_department_of(p_to) = public.handover_department_of(p_from);
$$;

CREATE OR REPLACE FUNCTION public.handover_json(p_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT to_jsonb(h)
      || jsonb_build_object(
           'from_user_name', (SELECT coalesce(full_name, email) FROM public.profiles WHERE id = h.from_user_id),
           'performed_by_name', (SELECT coalesce(full_name, email) FROM public.profiles WHERE id = h.performed_by)
         )
  FROM public.employee_handovers h
  WHERE h.id = p_id;
$$;

-- Open CRM work: the same rules as isOpenActivity() in src/lib/handover/crmHandover.ts.
CREATE OR REPLACE FUNCTION public.handover_open_items(p_user uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(x.item ORDER BY x.ord, x.label), '[]'::jsonb)
  FROM (
    SELECT 1 AS ord, coalesce(nullif(c.company_name, ''), c.contact_name, 'Client') AS label,
           jsonb_build_object(
             'source', 'crm', 'kind', 'client', 'category', 'clients', 'record_id', c.id,
             'label', coalesce(nullif(c.company_name, ''), c.contact_name, 'Client'),
             'detail', coalesce(nullif(c.contact_name, ''), c.email)
           ) AS item
    FROM public.clients c
    WHERE c.owner_id = p_user AND c.is_deleted = false

    UNION ALL
    SELECT 2, d.title,
           jsonb_build_object(
             'source', 'crm', 'kind', 'deal', 'category', 'deals', 'record_id', d.id,
             'label', d.title, 'detail', d.stage::text, 'parent_id', d.client_id,
             'due_at', d.expected_close_date
           )
    FROM public.deals d
    WHERE d.owner_id = p_user AND d.is_deleted = false AND d.stage::text NOT IN ('won', 'lost')

    UNION ALL
    SELECT 3, coalesce(nullif(l.company_name, ''), l.name, 'Lead'),
           jsonb_build_object(
             'source', 'crm', 'kind', 'lead', 'category', 'leads', 'record_id', l.id,
             'label', coalesce(nullif(l.company_name, ''), l.name, 'Lead'), 'detail', l.name
           )
    FROM public.leads l
    WHERE l.owner_id = p_user AND l.is_deleted = false AND l.status IN ('new', 'contacted', 'qualified')

    UNION ALL
    SELECT 4, a.summary,
           jsonb_build_object(
             'source', 'crm', 'kind', 'activity',
             'category', CASE a.type::text WHEN 'meeting' THEN 'meetings' WHEN 'follow_up' THEN 'follow_ups' ELSE 'tasks' END,
             'record_id', a.id, 'label', a.summary,
             'detail', coalesce(nullif(c.company_name, ''), nullif(l.company_name, ''), l.name),
             'parent_id', coalesce(a.client_id, a.lead_id),
             'due_at', coalesce(a.due_at, a.occurred_at)
           )
    FROM public.activities a
    LEFT JOIN public.clients c ON c.id = a.client_id
    LEFT JOIN public.leads l ON l.id = a.lead_id
    WHERE a.user_id = p_user
      AND a.is_deleted = false
      AND a.completed_at IS NULL
      AND (a.is_task OR (a.type = 'meeting' AND a.occurred_at > now()))
  ) x;
$$;

-- 5. Summary of an employee's work ---------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_handover_inventory(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_notes int := 0;
  v_comms int := 0;
  v_lead_notes int := 0;
BEGIN
  IF NOT public.handover_can_manage(p_user) THEN
    RAISE EXCEPTION 'FORBIDDEN: Team Leads can only hand over work for employees in their own team.';
  END IF;

  -- History that comes with the records (read-only, keeps its original author).
  SELECT count(*) FILTER (WHERE a.type = 'note'), count(*) FILTER (WHERE a.type <> 'note')
    INTO v_notes, v_comms
  FROM public.activities a
  WHERE a.is_deleted = false
    AND NOT (a.completed_at IS NULL AND (a.is_task OR (a.type = 'meeting' AND a.occurred_at > now())))
    AND (
      a.client_id IN (SELECT id FROM public.clients WHERE owner_id = p_user AND is_deleted = false)
      OR a.lead_id IN (SELECT id FROM public.leads
                       WHERE owner_id = p_user AND is_deleted = false AND status IN ('new', 'contacted', 'qualified'))
    );

  SELECT count(*) INTO v_lead_notes
  FROM public.lead_notes n
  JOIN public.leads l ON l.id = n.lead_id
  WHERE n.is_deleted = false AND l.owner_id = p_user AND l.is_deleted = false
    AND l.status IN ('new', 'contacted', 'qualified');

  RETURN jsonb_build_object(
    'items', public.handover_open_items(p_user),
    'history', jsonb_build_object('notes', v_notes + v_lead_notes, 'communications', v_comms)
  );
END;
$$;

-- 6. Apply a handover -----------------------------------------------------------
-- p_assignments: [{kind: client|deal|lead|activity, record_id, to_user_id}]
-- p_external_items: marketing/support items the client already moved.
CREATE OR REPLACE FUNCTION public.crm_apply_handover(
  p_from uuid,
  p_assignments jsonb,
  p_external_items jsonb DEFAULT '[]'::jsonb,
  p_reason text DEFAULT 'Employee handover',
  p_draft_client_intro boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid := gen_random_uuid();
  v_items jsonb := '[]'::jsonb;
  v_a jsonb;
  v_kind text;
  v_rec uuid;
  v_to uuid;
  v_label text;
  v_from_name text;
  v_to_name text;
  v_task_id uuid;
  v_counts jsonb;
  v_recipients uuid[];
  r record;
BEGIN
  IF NOT public.handover_can_manage(p_from) THEN
    RAISE EXCEPTION 'FORBIDDEN: Team Leads can only hand over work for employees in their own team.';
  END IF;

  FOR v_a IN SELECT value FROM jsonb_array_elements(coalesce(p_assignments, '[]'::jsonb)) LOOP
    IF NOT public.handover_is_valid_receiver(p_from, (v_a->>'to_user_id')::uuid) THEN
      RAISE EXCEPTION 'Work can only be handed to an active member of the same team.';
    END IF;
  END LOOP;
  FOR v_a IN SELECT value FROM jsonb_array_elements(coalesce(p_external_items, '[]'::jsonb)) LOOP
    IF coalesce(v_a->>'source', '') NOT IN ('marketing', 'support')
       OR (v_a->>'from_user_id')::uuid IS DISTINCT FROM p_from
       OR NOT public.handover_is_valid_receiver(p_from, (v_a->>'to_user_id')::uuid) THEN
      RAISE EXCEPTION 'Invalid marketing or support handover item.';
    END IF;
  END LOOP;

  INSERT INTO public.employee_handovers (id, from_user_id, performed_by, department_code, reason,
                                         draft_client_intro, undo_deadline)
  VALUES (v_id, p_from, auth.uid(), public.handover_department_of(p_from),
          coalesce(nullif(btrim(p_reason), ''), 'Employee handover'),
          coalesce(p_draft_client_intro, false), now() + interval '24 hours');

  SELECT coalesce(full_name, email) INTO v_from_name FROM public.profiles WHERE id = p_from;
  PERFORM set_config('digo.bypass_owner_lock', 'on', true);

  FOR v_a IN SELECT value FROM jsonb_array_elements(coalesce(p_assignments, '[]'::jsonb)) LOOP
    v_kind := v_a->>'kind';
    v_rec := (v_a->>'record_id')::uuid;
    v_to := (v_a->>'to_user_id')::uuid;
    v_label := NULL;

    IF v_kind = 'client' THEN
      UPDATE public.clients SET owner_id = v_to
       WHERE id = v_rec AND owner_id = p_from AND is_deleted = false
      RETURNING coalesce(nullif(company_name, ''), contact_name, 'Client') INTO v_label;
    ELSIF v_kind = 'deal' THEN
      UPDATE public.deals SET owner_id = v_to
       WHERE id = v_rec AND owner_id = p_from AND is_deleted = false
      RETURNING title INTO v_label;
    ELSIF v_kind = 'lead' THEN
      UPDATE public.leads SET owner_id = v_to, updated_at = now()
       WHERE id = v_rec AND owner_id = p_from AND is_deleted = false
      RETURNING coalesce(nullif(company_name, ''), name, 'Lead') INTO v_label;
      IF v_label IS NOT NULL THEN
        SELECT coalesce(full_name, email) INTO v_to_name FROM public.profiles WHERE id = v_to;
        INSERT INTO public.lead_activities (lead_id, actor_id, type, body, metadata)
        VALUES (v_rec, auth.uid(), 'reassigned',
                format('Handed over from %s to %s', v_from_name, v_to_name),
                jsonb_build_object('from', p_from, 'to', v_to, 'handover_id', v_id));
      END IF;
    ELSIF v_kind = 'activity' THEN
      UPDATE public.activities SET user_id = v_to, updated_at = now()
       WHERE id = v_rec AND user_id = p_from AND is_deleted = false AND completed_at IS NULL
      RETURNING summary INTO v_label;
    ELSE
      RAISE EXCEPTION 'Unknown handover item kind: %', v_kind;
    END IF;

    IF v_label IS NOT NULL THEN
      INSERT INTO public.record_ownership_history (record_table, record_id, from_user_id, to_user_id, handover_id)
      VALUES (CASE v_kind WHEN 'client' THEN 'clients' WHEN 'deal' THEN 'deals'
                          WHEN 'lead' THEN 'leads' ELSE 'activities' END,
              v_rec, p_from, v_to, v_id);
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'source', 'crm', 'kind', v_kind, 'record_id', v_rec, 'label', v_label,
        'from_user_id', p_from, 'to_user_id', v_to));
    END IF;
  END LOOP;

  -- Drafted "meet your new point of contact" task for each moved client.
  IF coalesce(p_draft_client_intro, false) THEN
    FOR r IN
      SELECT (e->>'record_id')::uuid AS client_id, (e->>'to_user_id')::uuid AS to_id
      FROM jsonb_array_elements(v_items) e
      WHERE e->>'kind' = 'client'
    LOOP
      SELECT coalesce(full_name, email) INTO v_to_name FROM public.profiles WHERE id = r.to_id;
      SELECT coalesce(nullif(company_name, ''), contact_name) INTO v_label FROM public.clients WHERE id = r.client_id;
      INSERT INTO public.activities (client_id, user_id, type, summary, is_task, due_at, occurred_at)
      VALUES (
        r.client_id, r.to_id, 'email',
        format(E'Introduce yourself to %s as their new point of contact\n\nDraft message:\n'
               'Hi, I''m %s and I''ll be your new point of contact at Digo Solution, taking over from %s. '
               'Everything you have discussed with us so far is with me, so nothing needs to be repeated. '
               'Feel free to reach out any time.',
               v_label, v_to_name, v_from_name),
        true, now() + interval '1 day', now()
      )
      RETURNING id INTO v_task_id;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'source', 'crm', 'kind', 'intro_task', 'record_id', v_task_id,
        'label', format('Introduce yourself to %s', v_label),
        'from_user_id', p_from, 'to_user_id', r.to_id));
    END LOOP;
  END IF;

  v_items := v_items || coalesce(p_external_items, '[]'::jsonb);
  IF jsonb_array_length(v_items) = 0 THEN
    RAISE EXCEPTION 'Nothing was handed over: no selected record still belongs to this employee.';
  END IF;

  SELECT coalesce(jsonb_object_agg(k, n), '{}'::jsonb) INTO v_counts
  FROM (SELECT e->>'kind' AS k, count(*) AS n FROM jsonb_array_elements(v_items) e GROUP BY 1) s;
  SELECT coalesce(array_agg(DISTINCT (e->>'to_user_id')::uuid), '{}') INTO v_recipients
  FROM jsonb_array_elements(v_items) e;

  UPDATE public.employee_handovers
     SET items = v_items, counts = v_counts, recipient_ids = v_recipients, updated_at = now()
   WHERE id = v_id;

  RETURN public.handover_json(v_id);
END;
$$;

-- 7. Undo (within 24 hours) -------------------------------------------------------
-- Only records the receiver still holds go back. Marketing and support items
-- are moved back by the client after this returns.
CREATE OR REPLACE FUNCTION public.crm_undo_handover(p_handover uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  h public.employee_handovers%ROWTYPE;
  e jsonb;
  v_rec uuid;
  v_from uuid;
  v_to uuid;
BEGIN
  SELECT * INTO h FROM public.employee_handovers WHERE id = p_handover FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Handover not found.';
  END IF;
  IF NOT public.handover_can_manage(h.from_user_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: Team Leads can only undo handovers for their own team.';
  END IF;
  IF h.status <> 'completed' THEN
    RAISE EXCEPTION 'This handover has already been undone.';
  END IF;
  IF now() > h.undo_deadline THEN
    RAISE EXCEPTION 'The undo window for this handover has passed.';
  END IF;

  PERFORM set_config('digo.bypass_owner_lock', 'on', true);

  FOR e IN SELECT value FROM jsonb_array_elements(h.items) WHERE value->>'source' = 'crm' LOOP
    v_rec := (e->>'record_id')::uuid;
    v_from := (e->>'from_user_id')::uuid;
    v_to := (e->>'to_user_id')::uuid;
    CASE e->>'kind'
      WHEN 'client' THEN
        UPDATE public.clients SET owner_id = v_from WHERE id = v_rec AND owner_id = v_to;
      WHEN 'deal' THEN
        UPDATE public.deals SET owner_id = v_from WHERE id = v_rec AND owner_id = v_to;
      WHEN 'lead' THEN
        UPDATE public.leads SET owner_id = v_from, updated_at = now() WHERE id = v_rec AND owner_id = v_to;
        IF FOUND THEN
          INSERT INTO public.lead_activities (lead_id, actor_id, type, body, metadata)
          VALUES (v_rec, auth.uid(), 'reassigned', 'Handover undone',
                  jsonb_build_object('from', v_to, 'to', v_from, 'handover_id', h.id));
        END IF;
      WHEN 'activity' THEN
        UPDATE public.activities SET user_id = v_from, updated_at = now()
         WHERE id = v_rec AND user_id = v_to AND completed_at IS NULL;
      WHEN 'intro_task' THEN
        UPDATE public.activities
           SET is_deleted = true, deleted_at = now(), deleted_by = auth.uid(), updated_at = now()
         WHERE id = v_rec AND completed_at IS NULL AND is_deleted = false;
      ELSE
        NULL;
    END CASE;
  END LOOP;

  DELETE FROM public.record_ownership_history WHERE handover_id = h.id;

  -- If the employee was deactivated after this handover, give the account back.
  PERFORM set_config('digo.handover_profile_change', 'on', true);
  UPDATE public.profiles
     SET status = 'active', deactivated_at = NULL, deactivated_by = NULL, updated_at = now()
   WHERE id = h.from_user_id AND status = 'deactivated' AND deactivated_at >= h.created_at;
  PERFORM set_config('digo.handover_profile_change', 'off', true);

  UPDATE public.employee_handovers
     SET status = 'undone', undone_at = now(), undone_by = auth.uid(), updated_at = now()
   WHERE id = h.id;

  RETURN public.handover_json(h.id);
END;
$$;

-- 8. History report ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_list_handovers()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(public.handover_json(h.id) ORDER BY h.created_at DESC), '[]'::jsonb)
  FROM public.employee_handovers h
  WHERE public.is_active_user()
    AND (
      public.is_admin()
      OR (public.current_org_role() = 'team_lead'
          AND h.department_code = public.handover_department_of(auth.uid()))
      OR auth.uid() = ANY (h.recipient_ids)
    );
$$;

CREATE OR REPLACE FUNCTION public.crm_ownership_history(p_table text, p_record uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(
           to_jsonb(o) || jsonb_build_object(
             'from_user_name', (SELECT coalesce(full_name, email) FROM public.profiles WHERE id = o.from_user_id),
             'to_user_name', (SELECT coalesce(full_name, email) FROM public.profiles WHERE id = o.to_user_id)
           ) ORDER BY o.owned_until DESC), '[]'::jsonb)
  FROM public.record_ownership_history o
  WHERE public.is_active_user() AND o.record_table = p_table AND o.record_id = p_record;
$$;

-- 9. Leaving marker and deactivation -----------------------------------------------
CREATE OR REPLACE FUNCTION public.crm_set_employee_leaving(p_user uuid, p_leaving boolean, p_note text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.handover_can_manage(p_user) THEN
    RAISE EXCEPTION 'FORBIDDEN: Team Leads can only manage employees in their own team.';
  END IF;
  UPDATE public.profiles
     SET leaving_marked_at = CASE WHEN p_leaving THEN now() END,
         leaving_marked_by = CASE WHEN p_leaving THEN auth.uid() END,
         leaving_note = CASE WHEN p_leaving THEN nullif(btrim(p_note), '') END,
         updated_at = now()
   WHERE id = p_user;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_handover_deactivate(p_user uuid, p_force boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_remaining int;
BEGIN
  IF NOT public.handover_can_manage(p_user) THEN
    RAISE EXCEPTION 'FORBIDDEN: Team Leads can only deactivate employees in their own team.';
  END IF;
  v_remaining := jsonb_array_length(public.handover_open_items(p_user));
  IF v_remaining > 0 AND NOT coalesce(p_force, false) THEN
    RAISE EXCEPTION 'HANDOVER_INCOMPLETE: % item(s) are still assigned to this employee.', v_remaining;
  END IF;

  PERFORM set_config('digo.handover_profile_change', 'on', true);
  UPDATE public.profiles
     SET status = 'deactivated', deactivated_at = now(), deactivated_by = auth.uid(), updated_at = now()
   WHERE id = p_user;
  PERFORM set_config('digo.handover_profile_change', 'off', true);

  RETURN jsonb_build_object('deactivated', true, 'unassigned_items', v_remaining);
END;
$$;

REVOKE ALL ON FUNCTION public.handover_department_of(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.handover_can_manage(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.handover_is_valid_receiver(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.handover_json(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.handover_open_items(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_handover_inventory(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_apply_handover(uuid, jsonb, jsonb, text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_undo_handover(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_list_handovers() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_ownership_history(text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_set_employee_leaving(uuid, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.crm_handover_deactivate(uuid, boolean) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.crm_handover_inventory(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_apply_handover(uuid, jsonb, jsonb, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_undo_handover(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_list_handovers() TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_ownership_history(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_set_employee_leaving(uuid, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.crm_handover_deactivate(uuid, boolean) TO authenticated;

COMMIT;
