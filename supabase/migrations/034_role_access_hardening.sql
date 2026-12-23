-- 034: Role access hardening
--
-- Closes the database-side gaps found by the role QA suites
-- (src/lib/__tests__/roleQa.*.test.ts). Every statement is idempotent.
--
--  1. Profiles: only Admin may change org_role, department_code or the
--     leaving_* markers (HR could promote itself to Team Lead / Admin).
--  2. role_scoped_permissions(): employees no longer receive the codes the app
--     strips from them; Marketing TL gets blog.publish; Finance TL gets
--     payroll.approve; HR employees lose HR-admin-only codes.
--  3. Blogs: writers may only insert/update their own posts; delete and
--     editing others' posts need blog.publish.
--  4. Leave: Team Leads may read (not approve) leave of their own department.
--     Migration 015 meant to do this, but its policies sat inside a function
--     body and never ran.
--  5. Sales targets: a Team Lead only manages targets of their own department.
--  6. Ownership history: Admin, the department's Team Lead, and the previous /
--     new owner only. Handover undo no longer reverses another person's
--     deactivation.
--  7. Support tables: employees only see and change rows assigned to them;
--     deletes are Team Lead / Admin only.
--  8. Marketing workspace: reads and updates require an active marketing
--     participant (people who left marketing lose access).

-- ---------------------------------------------------------------------------
-- 1. Profiles: protect org_role, department_code and leaving markers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_profiles_protect_privileged()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  -- The SECURITY DEFINER handover functions may change status and the
  -- leaving markers, never the role or department.
  IF current_setting('digo.handover_profile_change', true) = 'on' THEN
    IF NEW.email IS DISTINCT FROM OLD.email
       OR NEW.department_id IS DISTINCT FROM OLD.department_id
       OR NEW.department_code IS DISTINCT FROM OLD.department_code
       OR NEW.role IS DISTINCT FROM OLD.role
       OR NEW.org_role IS DISTINCT FROM OLD.org_role THEN
      RAISE EXCEPTION 'Only Admin can change email, department or role';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.email IS DISTINCT FROM OLD.email
     OR NEW.department_id IS DISTINCT FROM OLD.department_id
     OR NEW.department_code IS DISTINCT FROM OLD.department_code
     OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.org_role IS DISTINCT FROM OLD.org_role
     OR NEW.status IS DISTINCT FROM OLD.status
     OR NEW.deactivated_at IS DISTINCT FROM OLD.deactivated_at
     OR NEW.deactivated_by IS DISTINCT FROM OLD.deactivated_by
     OR NEW.leaving_marked_at IS DISTINCT FROM OLD.leaving_marked_at
     OR NEW.leaving_marked_by IS DISTINCT FROM OLD.leaving_marked_by
     OR NEW.leaving_note IS DISTINCT FROM OLD.leaving_note THEN
    RAISE EXCEPTION 'Only Admin can change email, department, role, leaving status or account status';
  END IF;

  RETURN NEW;
END;
$$;

-- The leaving marker now needs the handover switch to pass the trigger above.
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
  PERFORM set_config('digo.handover_profile_change', 'on', true);
  UPDATE public.profiles
     SET leaving_marked_at = CASE WHEN p_leaving THEN now() END,
         leaving_marked_by = CASE WHEN p_leaving THEN auth.uid() END,
         leaving_note = CASE WHEN p_leaving THEN nullif(btrim(p_note), '') END,
         updated_at = now()
   WHERE id = p_user;
  PERFORM set_config('digo.handover_profile_change', 'off', true);
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Role-scoped permissions (mirrors resolvePermissions in
--    src/lib/rbac/permissions.ts)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.role_scoped_permissions()
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH me AS (
    SELECT p.id,
           p.department_id,
           coalesce(p.org_role, 'employee') AS org_role,
           coalesce(p.department_code, d.code) AS dept
    FROM public.profiles p
    LEFT JOIN public.departments d ON d.id = p.department_id
    WHERE p.id = auth.uid() AND p.status = 'active'
  )
  SELECT coalesce(array_agg(DISTINCT code), '{}'::text[])
  FROM (
    -- Base department grants, minus what employees must not hold
    -- (EMPLOYEE_RESTRICTED_PERMISSIONS / HR_ADMIN_ONLY_PERMISSIONS).
    SELECT dp.permission_code AS code
    FROM me
    JOIN public.department_permissions dp ON dp.department_id = me.department_id
    WHERE NOT (
      me.org_role = 'employee'
      AND (
        dp.permission_code = ANY (ARRAY[
          'employee.manage', 'email_provision.manage', 'permission.manage',
          'target.manage', 'audit.view', 'blog.publish',
          'partner_onboarding.manage', 'client.view_all', 'hire_request.manage',
          'evaluation.read_all', 'payroll.approve', 'notification.manage'
        ])
        OR (
          me.dept = 'hr'
          AND dp.permission_code = ANY (ARRAY[
            'payroll.run', 'salary.manage', 'evaluation.write_hr', 'attendance.manage'
          ])
        )
      )
    )
    UNION
    -- Team Lead additions
    SELECT t.code
    FROM me
    CROSS JOIN (VALUES
      ('target.manage'),
      ('leave.comment'),
      ('evaluation.write_team'),
      ('project.manage'),
      ('blog.publish'),
      ('payroll.approve')
    ) AS t(code)
    WHERE me.org_role = 'team_lead'
      AND (t.code NOT IN ('project.manage', 'blog.publish') OR me.dept = 'marketing')
      AND (t.code <> 'payroll.approve' OR me.dept = 'finance')
    UNION
    -- Common permissions for every active user
    SELECT perm.code
    FROM me
    CROSS JOIN public.permissions perm
    WHERE perm.module = 'common'
  ) grants;
$$;

-- ---------------------------------------------------------------------------
-- 3. Blogs: own posts only for writers
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.blogs') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'blogs' AND column_name = 'author_id') THEN
    DROP POLICY IF EXISTS blogs_staff_write ON public.blogs;
    DROP POLICY IF EXISTS blogs_staff_insert ON public.blogs;
    DROP POLICY IF EXISTS blogs_staff_update ON public.blogs;
    DROP POLICY IF EXISTS blogs_staff_delete ON public.blogs;

    CREATE POLICY blogs_staff_insert ON public.blogs
      FOR INSERT TO authenticated
      WITH CHECK (
        public.is_admin()
        OR public.has_permission('blog.publish')
        OR (public.has_permission('blog.write') AND author_id = auth.uid())
      );
    CREATE POLICY blogs_staff_update ON public.blogs
      FOR UPDATE TO authenticated
      USING (
        public.is_admin()
        OR public.has_permission('blog.publish')
        OR (public.has_permission('blog.write') AND author_id = auth.uid())
      )
      WITH CHECK (
        public.is_admin()
        OR public.has_permission('blog.publish')
        OR (public.has_permission('blog.write') AND author_id = auth.uid())
      );
    CREATE POLICY blogs_staff_delete ON public.blogs
      FOR DELETE TO authenticated
      USING (public.is_admin() OR public.has_permission('blog.publish'));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Leave: Team Leads read their own department's leave (no approval)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS leave_requests_select ON public.leave_requests;
CREATE POLICY leave_requests_select ON public.leave_requests
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR public.has_permission('leave.approve')
    OR (public.is_active_user() AND user_id = auth.uid())
    OR (
      public.has_permission('leave.comment')
      AND public.current_org_role() = 'team_lead'
      AND public.handover_department_of(user_id) = public.handover_department_of(auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- 5. Sales targets: Team Leads only within their department
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS targets_manage_write ON public.sales_targets;
CREATE POLICY targets_manage_write ON public.sales_targets
  FOR ALL TO authenticated
  USING (
    public.is_admin()
    OR (
      public.has_permission('target.manage')
      AND public.handover_department_of(user_id) = public.handover_department_of(auth.uid())
    )
  )
  WITH CHECK (
    public.is_admin()
    OR (
      public.has_permission('target.manage')
      AND public.handover_department_of(user_id) = public.handover_department_of(auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- 6. Ownership history scope + handover undo
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_view_ownership_row(p_from uuid, p_to uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_active_user()
    AND (
      public.is_admin()
      OR auth.uid() IN (p_from, p_to)
      OR (
        public.current_org_role() = 'team_lead'
        AND public.handover_department_of(auth.uid()) IN (
          public.handover_department_of(p_from),
          public.handover_department_of(p_to)
        )
      )
    );
$$;
REVOKE ALL ON FUNCTION public.can_view_ownership_row(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_view_ownership_row(uuid, uuid) TO authenticated;

DROP POLICY IF EXISTS record_ownership_history_select ON public.record_ownership_history;
CREATE POLICY record_ownership_history_select ON public.record_ownership_history
  FOR SELECT TO authenticated
  USING (public.can_view_ownership_row(from_user_id, to_user_id));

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
  WHERE o.record_table = p_table
    AND o.record_id = p_record
    AND public.can_view_ownership_row(o.from_user_id, o.to_user_id);
$$;

-- Same as 033, except the account is only given back when the person undoing
-- (or an Admin) was the one who deactivated it.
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

  PERFORM set_config('digo.handover_profile_change', 'on', true);
  UPDATE public.profiles
     SET status = 'active', deactivated_at = NULL, deactivated_by = NULL, updated_at = now()
   WHERE id = h.from_user_id
     AND status = 'deactivated'
     AND deactivated_at >= h.created_at
     AND (public.is_admin() OR deactivated_by = auth.uid());
  PERFORM set_config('digo.handover_profile_change', 'off', true);

  UPDATE public.employee_handovers
     SET status = 'undone', undone_at = now(), undone_by = auth.uid(), updated_at = now()
   WHERE id = h.id;

  RETURN public.handover_json(h.id);
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Support tables: employees work only on rows assigned to them
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.support_row_is_mine_or_lead(p_assigned_to uuid, p_assigned_email text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_admin()
    OR public.current_org_role() IN ('team_lead', 'admin')
    OR (p_assigned_to IS NOT NULL AND p_assigned_to = auth.uid())
    OR (
      p_assigned_email IS NOT NULL
      AND lower(p_assigned_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    );
$$;
REVOKE ALL ON FUNCTION public.support_row_is_mine_or_lead(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.support_row_is_mine_or_lead(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.support_is_lead()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_admin() OR public.current_org_role() IN ('team_lead', 'admin');
$$;
REVOKE ALL ON FUNCTION public.support_is_lead() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.support_is_lead() TO authenticated;

DO $$
BEGIN
  -- support_tickets
  IF to_regclass('public.support_tickets') IS NOT NULL THEN
    DROP POLICY IF EXISTS tickets_all ON public.support_tickets;
    DROP POLICY IF EXISTS tickets_select ON public.support_tickets;
    DROP POLICY IF EXISTS tickets_insert ON public.support_tickets;
    DROP POLICY IF EXISTS tickets_update ON public.support_tickets;
    DROP POLICY IF EXISTS tickets_delete ON public.support_tickets;
    CREATE POLICY tickets_select ON public.support_tickets
      FOR SELECT TO authenticated
      USING (public.is_admin() OR (public.has_permission('ticket.manage') AND public.support_row_is_mine_or_lead(assigned_to, NULL)));
    CREATE POLICY tickets_insert ON public.support_tickets
      FOR INSERT TO authenticated
      WITH CHECK (public.is_admin() OR public.has_permission('ticket.manage'));
    CREATE POLICY tickets_update ON public.support_tickets
      FOR UPDATE TO authenticated
      USING (public.is_admin() OR (public.has_permission('ticket.manage') AND public.support_row_is_mine_or_lead(assigned_to, NULL)))
      WITH CHECK (public.is_admin() OR (public.has_permission('ticket.manage') AND public.support_row_is_mine_or_lead(assigned_to, NULL)));
    CREATE POLICY tickets_delete ON public.support_tickets
      FOR DELETE TO authenticated
      USING (public.is_admin() OR (public.has_permission('ticket.manage') AND public.support_is_lead()));
  END IF;

  -- support_ticket_messages: follow the parent ticket
  IF to_regclass('public.support_ticket_messages') IS NOT NULL AND to_regclass('public.support_tickets') IS NOT NULL THEN
    DROP POLICY IF EXISTS support_ticket_messages_rw ON public.support_ticket_messages;
    CREATE POLICY support_ticket_messages_rw ON public.support_ticket_messages
      FOR ALL TO authenticated
      USING (
        public.is_admin()
        OR (
          public.has_permission('ticket.manage')
          AND EXISTS (
            SELECT 1 FROM public.support_tickets t
            WHERE t.id = ticket_id AND public.support_row_is_mine_or_lead(t.assigned_to, NULL)
          )
        )
      )
      WITH CHECK (
        public.is_admin()
        OR (
          public.has_permission('ticket.manage')
          AND EXISTS (
            SELECT 1 FROM public.support_tickets t
            WHERE t.id = ticket_id AND public.support_row_is_mine_or_lead(t.assigned_to, NULL)
          )
        )
      );
  END IF;

  -- consultations
  IF to_regclass('public.consultations') IS NOT NULL THEN
    DROP POLICY IF EXISTS consultations_support_rw ON public.consultations;
    DROP POLICY IF EXISTS consultations_support_select ON public.consultations;
    DROP POLICY IF EXISTS consultations_support_update ON public.consultations;
    DROP POLICY IF EXISTS consultations_support_delete ON public.consultations;
    CREATE POLICY consultations_support_select ON public.consultations
      FOR SELECT TO authenticated
      USING (public.is_admin() OR (public.has_permission('consultation.manage') AND public.support_row_is_mine_or_lead(assigned_to, assigned_email)));
    CREATE POLICY consultations_support_update ON public.consultations
      FOR UPDATE TO authenticated
      USING (public.is_admin() OR (public.has_permission('consultation.manage') AND public.support_row_is_mine_or_lead(assigned_to, assigned_email)))
      WITH CHECK (public.is_admin() OR (public.has_permission('consultation.manage') AND public.support_row_is_mine_or_lead(assigned_to, assigned_email)));
    CREATE POLICY consultations_support_delete ON public.consultations
      FOR DELETE TO authenticated
      USING (public.is_admin() OR (public.has_permission('consultation.manage') AND public.support_is_lead()));
  END IF;

  -- product_queries
  IF to_regclass('public.product_queries') IS NOT NULL THEN
    DROP POLICY IF EXISTS product_queries_support_rw ON public.product_queries;
    DROP POLICY IF EXISTS product_queries_support_select ON public.product_queries;
    DROP POLICY IF EXISTS product_queries_support_update ON public.product_queries;
    DROP POLICY IF EXISTS product_queries_support_delete ON public.product_queries;
    CREATE POLICY product_queries_support_select ON public.product_queries
      FOR SELECT TO authenticated
      USING (public.is_admin() OR (public.has_permission('product_query.manage') AND public.support_row_is_mine_or_lead(assigned_to, assigned_email)));
    CREATE POLICY product_queries_support_update ON public.product_queries
      FOR UPDATE TO authenticated
      USING (public.is_admin() OR (public.has_permission('product_query.manage') AND public.support_row_is_mine_or_lead(assigned_to, assigned_email)))
      WITH CHECK (public.is_admin() OR (public.has_permission('product_query.manage') AND public.support_row_is_mine_or_lead(assigned_to, assigned_email)));
    CREATE POLICY product_queries_support_delete ON public.product_queries
      FOR DELETE TO authenticated
      USING (public.is_admin() OR (public.has_permission('product_query.manage') AND public.support_is_lead()));
  END IF;

  -- inquiries: inquiry.manage employees see only their own; deletes TL/Admin
  IF to_regclass('public.inquiries') IS NOT NULL THEN
    DROP POLICY IF EXISTS inquiries_staff_delete ON public.inquiries;
    CREATE POLICY inquiries_staff_delete ON public.inquiries
      FOR DELETE TO authenticated
      USING (public.is_admin() OR (public.has_permission('inquiry.manage') AND public.support_is_lead()));

    DROP POLICY IF EXISTS inquiries_staff_select ON public.inquiries;
    CREATE POLICY inquiries_staff_select ON public.inquiries
      FOR SELECT TO authenticated
      USING (
        public.is_admin()
        OR (public.has_permission('inquiry.manage') AND public.support_row_is_mine_or_lead(assigned_to, assigned_email))
        OR (public.has_permission('inquiry.view_assigned') AND assigned_to = auth.uid())
        OR (public.has_permission('inquiry.view_assigned') AND public.is_my_department_member(assigned_to))
      );

    DROP POLICY IF EXISTS inquiries_staff_update ON public.inquiries;
    CREATE POLICY inquiries_staff_update ON public.inquiries
      FOR UPDATE TO authenticated
      USING (
        public.is_admin()
        OR (public.has_permission('inquiry.manage') AND public.support_row_is_mine_or_lead(assigned_to, assigned_email))
        OR (public.has_permission('inquiry.view_assigned') AND assigned_to = auth.uid())
        OR (public.has_permission('inquiry.view_assigned') AND public.is_my_department_member(assigned_to))
      )
      WITH CHECK (
        public.is_admin()
        OR (public.has_permission('inquiry.manage') AND public.support_row_is_mine_or_lead(assigned_to, assigned_email))
        OR (public.has_permission('inquiry.view_assigned') AND assigned_to = auth.uid())
        -- Team Lead hands it to someone in their own department.
        OR (public.has_permission('inquiry.view_assigned') AND public.is_my_department_member(assigned_to))
        -- Team Lead transfers it to the other inquiry department's Team Lead, with a reason.
        OR (
          public.current_org_role() = 'team_lead'
          AND public.is_inquiry_team_lead(assigned_to)
          AND coalesce(btrim(transfer_reason), '') <> ''
        )
      );
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 8. Marketing workspace: active marketing participants only
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS dm_projects_select ON public.dm_projects;
CREATE POLICY dm_projects_select ON public.dm_projects FOR SELECT TO authenticated
  USING (public.dm_is_participant()
         AND (public.dm_is_lead() OR owner_id = auth.uid() OR created_by = auth.uid() OR auth.uid() = ANY (member_ids)));

DROP POLICY IF EXISTS dm_projects_update ON public.dm_projects;
CREATE POLICY dm_projects_update ON public.dm_projects FOR UPDATE TO authenticated
  USING (public.dm_is_participant() AND (public.dm_is_lead() OR owner_id = auth.uid()))
  WITH CHECK (public.dm_is_participant() AND (public.dm_is_lead() OR owner_id = auth.uid()));

DROP POLICY IF EXISTS dm_tasks_select ON public.dm_tasks;
CREATE POLICY dm_tasks_select ON public.dm_tasks FOR SELECT TO authenticated
  USING (public.dm_is_participant()
         AND (public.dm_is_lead() OR assignee_id = auth.uid() OR created_by = auth.uid()
              OR public.dm_can_view_project(project_id)));

DROP POLICY IF EXISTS dm_tasks_update ON public.dm_tasks;
CREATE POLICY dm_tasks_update ON public.dm_tasks FOR UPDATE TO authenticated
  USING (public.dm_is_participant() AND (public.dm_can_manage_project(project_id) OR assignee_id = auth.uid()))
  WITH CHECK (public.dm_is_participant() AND (public.dm_can_manage_project(project_id) OR assignee_id = auth.uid()));

DROP POLICY IF EXISTS social_contents_select ON public.social_contents;
CREATE POLICY social_contents_select ON public.social_contents FOR SELECT TO authenticated
  USING (public.dm_is_participant()
         AND (public.dm_is_lead() OR creator_id = auth.uid() OR reviewer_id = auth.uid() OR created_by = auth.uid()
              OR (project_id IS NOT NULL AND public.dm_can_view_project(project_id))));

DROP POLICY IF EXISTS social_contents_update ON public.social_contents;
CREATE POLICY social_contents_update ON public.social_contents FOR UPDATE TO authenticated
  USING (public.dm_is_participant()
         AND (public.dm_is_lead() OR creator_id = auth.uid() OR created_by = auth.uid() OR reviewer_id = auth.uid()))
  WITH CHECK (public.dm_is_participant());
