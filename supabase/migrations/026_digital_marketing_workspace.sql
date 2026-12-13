-- Migration 026: Digital Marketing workspace
--   Projects, Jira-like tasks (Kanban), comments, activity history and
--   social media content planning/approval.
--
-- Additive and idempotent: only NEW tables/functions are created. No existing
-- table, policy or data is modified. Local/dev-server parity lives in
-- src/lib/marketing/dmDomain.ts (shared rules) and server/marketingApi.ts.
--
-- Roles (reusing existing profiles/org_role — no new accounts):
--   Lead Marketer  = Admin, or the Marketing department Team Lead
--                    (one per department, enforced by migration 011).
--   Project owner  = may manage tasks of their own project.
--   Employee       = Marketing department member; sees projects they belong to
--                    and their own tasks/content; may only progress own work.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.dm_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE CHECK (key ~ '^[A-Z][A-Z0-9]{1,5}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '',
  owner_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  member_ids uuid[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'planning'
    CHECK (status IN ('planning', 'active', 'on_hold', 'completed', 'cancelled')),
  priority text NOT NULL DEFAULT 'medium'
    CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  start_date date,
  due_date date,
  task_seq integer NOT NULL DEFAULT 0 CHECK (task_seq >= 0),
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (due_date IS NULL OR start_date IS NULL OR due_date >= start_date)
);
CREATE INDEX IF NOT EXISTS idx_dm_projects_status ON public.dm_projects (status);
CREATE INDEX IF NOT EXISTS idx_dm_projects_members ON public.dm_projects USING gin (member_ids);

CREATE TABLE IF NOT EXISTS public.dm_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  project_id uuid NOT NULL REFERENCES public.dm_projects(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '',
  assignee_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  priority text NOT NULL DEFAULT 'medium'
    CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  status text NOT NULL DEFAULT 'backlog'
    CHECK (status IN ('backlog', 'todo', 'in_progress', 'in_review', 'changes_requested', 'completed')),
  progress integer NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  start_date date,
  due_date date,
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  submitted_at timestamptz,
  completed_at timestamptz,
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (due_date IS NULL OR start_date IS NULL OR due_date >= start_date)
);
CREATE INDEX IF NOT EXISTS idx_dm_tasks_project_status ON public.dm_tasks (project_id, status);
CREATE INDEX IF NOT EXISTS idx_dm_tasks_assignee ON public.dm_tasks (assignee_id, status);
CREATE INDEX IF NOT EXISTS idx_dm_tasks_due ON public.dm_tasks (due_date) WHERE status <> 'completed';

CREATE TABLE IF NOT EXISTS public.social_contents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  brand text NOT NULL CHECK (length(btrim(brand)) BETWEEN 1 AND 120),
  platform text NOT NULL
    CHECK (platform IN ('facebook', 'instagram', 'linkedin', 'x', 'tiktok', 'youtube', 'other')),
  caption text NOT NULL DEFAULT '',
  hashtags text[] NOT NULL DEFAULT '{}',
  asset_url text,
  asset_name text,
  project_id uuid REFERENCES public.dm_projects(id) ON DELETE SET NULL,
  creator_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewer_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  planned_publish_at timestamptz,
  status text NOT NULL DEFAULT 'idea'
    CHECK (status IN ('idea', 'planned', 'content_creation', 'internal_review',
                      'changes_requested', 'approved', 'scheduled', 'published')),
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at timestamptz,
  review_note text,
  published_at timestamptz,
  published_url text,
  created_by uuid NOT NULL REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'scheduled' OR planned_publish_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_social_contents_status ON public.social_contents (status);
CREATE INDEX IF NOT EXISTS idx_social_contents_creator ON public.social_contents (creator_id);
CREATE INDEX IF NOT EXISTS idx_social_contents_planned ON public.social_contents (planned_publish_at);

CREATE TABLE IF NOT EXISTS public.dm_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL CHECK (entity_type IN ('task', 'content')),
  entity_id uuid NOT NULL,
  author_id uuid NOT NULL REFERENCES public.profiles(id),
  author_name text NOT NULL DEFAULT '',
  kind text NOT NULL DEFAULT 'comment' CHECK (kind IN ('comment', 'progress', 'review')),
  body text NOT NULL CHECK (length(btrim(body)) BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_dm_comments_entity ON public.dm_comments (entity_type, entity_id, created_at);

-- Append-only activity history
CREATE TABLE IF NOT EXISTS public.dm_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL CHECK (entity_type IN ('project', 'task', 'content')),
  entity_id uuid NOT NULL,
  project_id uuid,
  actor_id uuid NOT NULL REFERENCES public.profiles(id),
  actor_name text NOT NULL DEFAULT '',
  action text NOT NULL,
  message text NOT NULL DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_dm_activities_entity ON public.dm_activities (entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dm_activities_project ON public.dm_activities (project_id, created_at DESC);

-- updated_at maintenance
DROP TRIGGER IF EXISTS trg_updated_at_dm_projects ON public.dm_projects;
CREATE TRIGGER trg_updated_at_dm_projects BEFORE UPDATE ON public.dm_projects
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();
DROP TRIGGER IF EXISTS trg_updated_at_dm_tasks ON public.dm_tasks;
CREATE TRIGGER trg_updated_at_dm_tasks BEFORE UPDATE ON public.dm_tasks
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();
DROP TRIGGER IF EXISTS trg_updated_at_social_contents ON public.social_contents;
CREATE TRIGGER trg_updated_at_social_contents BEFORE UPDATE ON public.social_contents
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. Role helpers (SECURITY DEFINER to avoid RLS recursion)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.dm_is_lead()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR public.is_department_team_lead('marketing');
$$;

CREATE OR REPLACE FUNCTION public.dm_is_participant()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.status = 'active'
      AND coalesce(p.department_code, p.role::text) = 'marketing'
  );
$$;

CREATE OR REPLACE FUNCTION public.dm_is_member(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = p_user AND p.status = 'active'
      AND coalesce(p.department_code, p.role::text) = 'marketing'
  );
$$;

CREATE OR REPLACE FUNCTION public.dm_can_view_project(p_project uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.dm_is_lead() OR EXISTS (
    SELECT 1 FROM public.dm_projects pr
    WHERE pr.id = p_project
      AND (pr.owner_id = auth.uid() OR pr.created_by = auth.uid() OR auth.uid() = ANY (pr.member_ids))
  );
$$;

CREATE OR REPLACE FUNCTION public.dm_can_manage_project(p_project uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.dm_is_lead() OR EXISTS (
    SELECT 1 FROM public.dm_projects pr WHERE pr.id = p_project AND pr.owner_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.dm_can_view_task(p_task uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.dm_is_lead() OR EXISTS (
    SELECT 1 FROM public.dm_tasks t
    WHERE t.id = p_task
      AND (t.assignee_id = auth.uid() OR t.created_by = auth.uid() OR public.dm_can_view_project(t.project_id))
  );
$$;

CREATE OR REPLACE FUNCTION public.dm_can_view_content(p_content uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.dm_is_lead() OR EXISTS (
    SELECT 1 FROM public.social_contents c
    WHERE c.id = p_content
      AND (c.creator_id = auth.uid() OR c.reviewer_id = auth.uid() OR c.created_by = auth.uid()
           OR (c.project_id IS NOT NULL AND public.dm_can_view_project(c.project_id)))
  );
$$;

CREATE OR REPLACE FUNCTION public.dm_can_view_entity(p_type text, p_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE p_type
    WHEN 'project' THEN public.dm_can_view_project(p_id)
    WHEN 'task' THEN public.dm_can_view_task(p_id)
    WHEN 'content' THEN public.dm_can_view_content(p_id)
    ELSE false
  END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Guard triggers (field-level & workflow rules that RLS cannot express)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.tg_dm_projects_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  m uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF; -- service role / migrations
  IF TG_OP = 'UPDATE' AND NEW.key IS DISTINCT FROM OLD.key THEN
    RAISE EXCEPTION 'VALIDATION: Project key cannot be changed.';
  END IF;
  IF NOT public.dm_is_lead() THEN
    IF TG_OP = 'INSERT' THEN
      RAISE EXCEPTION 'FORBIDDEN: Only the Lead Marketer can create projects.';
    END IF;
    IF NEW.owner_id IS DISTINCT FROM OLD.owner_id OR NEW.member_ids IS DISTINCT FROM OLD.member_ids THEN
      RAISE EXCEPTION 'FORBIDDEN: Only the Lead Marketer can change ownership or team members.';
    END IF;
  END IF;
  IF NEW.owner_id IS NOT NULL AND NOT public.dm_is_member(NEW.owner_id) THEN
    RAISE EXCEPTION 'VALIDATION: Project owner must be an active Digital Marketing member.';
  END IF;
  FOREACH m IN ARRAY NEW.member_ids LOOP
    IF NOT public.dm_is_member(m) THEN
      RAISE EXCEPTION 'VALIDATION: Team members must be active Digital Marketing members.';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_dm_projects_guard ON public.dm_projects;
CREATE TRIGGER trg_dm_projects_guard BEFORE INSERT OR UPDATE ON public.dm_projects
  FOR EACH ROW EXECUTE FUNCTION public.tg_dm_projects_guard();

CREATE OR REPLACE FUNCTION public.tg_dm_tasks_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_members uuid[];
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;

  IF NEW.assignee_id IS NOT NULL THEN
    SELECT member_ids INTO v_members FROM public.dm_projects WHERE id = NEW.project_id;
    IF NOT (NEW.assignee_id = ANY (coalesce(v_members, '{}'))) THEN
      RAISE EXCEPTION 'VALIDATION: Assignee must be a member of the project team.';
    END IF;
  END IF;

  IF public.dm_can_manage_project(NEW.project_id) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the Lead Marketer or project owner can create tasks.';
  END IF;

  -- Assignee-only path: may change status (limited), progress, attachments.
  IF OLD.assignee_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the assignee can update this task.';
  END IF;
  IF NEW.title IS DISTINCT FROM OLD.title
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.assignee_id IS DISTINCT FROM OLD.assignee_id
     OR NEW.priority IS DISTINCT FROM OLD.priority
     OR NEW.start_date IS DISTINCT FROM OLD.start_date
     OR NEW.due_date IS DISTINCT FROM OLD.due_date
     OR NEW.project_id IS DISTINCT FROM OLD.project_id
     OR NEW.key IS DISTINCT FROM OLD.key
     OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
     OR NEW.review_note IS DISTINCT FROM OLD.review_note
     OR NEW.completed_at IS DISTINCT FROM OLD.completed_at THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the Lead Marketer or project owner can change task details.';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'todo' AND NEW.status = 'in_progress')
    OR (OLD.status = 'in_progress' AND NEW.status IN ('todo', 'in_review'))
    OR (OLD.status = 'changes_requested' AND NEW.status IN ('in_progress', 'in_review'))
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN: Status change % -> % requires the Lead Marketer.', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_dm_tasks_guard ON public.dm_tasks;
CREATE TRIGGER trg_dm_tasks_guard BEFORE INSERT OR UPDATE ON public.dm_tasks
  FOR EACH ROW EXECUTE FUNCTION public.tg_dm_tasks_guard();

CREATE OR REPLACE FUNCTION public.tg_social_contents_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_is_owner boolean;
  v_is_reviewer boolean;
  v_ok boolean;
BEGIN
  IF auth.uid() IS NULL OR public.dm_is_lead() THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by <> auth.uid() OR NEW.creator_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'FORBIDDEN: Only the Lead Marketer can assign content to other creators.';
    END IF;
    IF NEW.status NOT IN ('idea', 'planned') THEN
      RAISE EXCEPTION 'VALIDATION: New content starts as Idea or Planned.';
    END IF;
    RETURN NEW;
  END IF;

  v_is_owner := OLD.creator_id = auth.uid() OR OLD.created_by = auth.uid();
  v_is_reviewer := OLD.reviewer_id = auth.uid();

  IF NEW.creator_id IS DISTINCT FROM OLD.creator_id OR NEW.reviewer_id IS DISTINCT FROM OLD.reviewer_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the Lead Marketer can change creator or reviewer.';
  END IF;

  IF (NEW.title, NEW.brand, NEW.platform, NEW.caption, NEW.hashtags, NEW.asset_url, NEW.asset_name,
      NEW.project_id, NEW.planned_publish_at)
     IS DISTINCT FROM
     (OLD.title, OLD.brand, OLD.platform, OLD.caption, OLD.hashtags, OLD.asset_url, OLD.asset_name,
      OLD.project_id, OLD.planned_publish_at) THEN
    IF NOT v_is_owner OR OLD.status NOT IN ('idea', 'planned', 'content_creation', 'changes_requested') THEN
      RAISE EXCEPTION 'FORBIDDEN: This content is locked for editing.';
    END IF;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    v_ok := (v_is_owner AND (
         (OLD.status = 'idea' AND NEW.status = 'planned')
      OR (OLD.status = 'planned' AND NEW.status IN ('idea', 'content_creation'))
      OR (OLD.status = 'content_creation' AND NEW.status IN ('planned', 'internal_review'))
      OR (OLD.status = 'changes_requested' AND NEW.status IN ('content_creation', 'internal_review'))
    )) OR (v_is_reviewer AND (
         (OLD.status = 'internal_review' AND NEW.status IN ('approved', 'changes_requested'))
      OR (OLD.status = 'approved' AND NEW.status IN ('scheduled', 'published', 'changes_requested'))
      OR (OLD.status = 'scheduled' AND NEW.status IN ('approved', 'published'))
    ));
    IF NOT v_ok THEN
      RAISE EXCEPTION 'FORBIDDEN: Content status change % -> % is not allowed for you.', OLD.status, NEW.status;
    END IF;
  ELSIF (NEW.approved_by, NEW.approved_at, NEW.published_at) IS DISTINCT FROM
        (OLD.approved_by, OLD.approved_at, OLD.published_at) THEN
    RAISE EXCEPTION 'FORBIDDEN: Approval fields change only with a review decision.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_social_contents_guard ON public.social_contents;
CREATE TRIGGER trg_social_contents_guard BEFORE INSERT OR UPDATE ON public.social_contents
  FOR EACH ROW EXECUTE FUNCTION public.tg_social_contents_guard();

-- ---------------------------------------------------------------------------
-- 4. Row-Level Security
-- ---------------------------------------------------------------------------

ALTER TABLE public.dm_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_contents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_activities ENABLE ROW LEVEL SECURITY;

-- Projects
DROP POLICY IF EXISTS dm_projects_select ON public.dm_projects;
CREATE POLICY dm_projects_select ON public.dm_projects FOR SELECT TO authenticated
  USING (public.dm_is_lead() OR owner_id = auth.uid() OR created_by = auth.uid() OR auth.uid() = ANY (member_ids));
DROP POLICY IF EXISTS dm_projects_insert ON public.dm_projects;
CREATE POLICY dm_projects_insert ON public.dm_projects FOR INSERT TO authenticated
  WITH CHECK (public.dm_is_lead() AND created_by = auth.uid());
DROP POLICY IF EXISTS dm_projects_update ON public.dm_projects;
CREATE POLICY dm_projects_update ON public.dm_projects FOR UPDATE TO authenticated
  USING (public.dm_is_lead() OR owner_id = auth.uid())
  WITH CHECK (public.dm_is_lead() OR owner_id = auth.uid());
DROP POLICY IF EXISTS dm_projects_delete ON public.dm_projects;
CREATE POLICY dm_projects_delete ON public.dm_projects FOR DELETE TO authenticated
  USING (public.dm_is_lead());

-- Tasks
DROP POLICY IF EXISTS dm_tasks_select ON public.dm_tasks;
CREATE POLICY dm_tasks_select ON public.dm_tasks FOR SELECT TO authenticated
  USING (public.dm_is_lead() OR assignee_id = auth.uid() OR created_by = auth.uid()
         OR public.dm_can_view_project(project_id));
DROP POLICY IF EXISTS dm_tasks_insert ON public.dm_tasks;
CREATE POLICY dm_tasks_insert ON public.dm_tasks FOR INSERT TO authenticated
  WITH CHECK (public.dm_can_manage_project(project_id) AND created_by = auth.uid());
DROP POLICY IF EXISTS dm_tasks_update ON public.dm_tasks;
CREATE POLICY dm_tasks_update ON public.dm_tasks FOR UPDATE TO authenticated
  USING (public.dm_can_manage_project(project_id) OR assignee_id = auth.uid())
  WITH CHECK (public.dm_can_manage_project(project_id) OR assignee_id = auth.uid());
DROP POLICY IF EXISTS dm_tasks_delete ON public.dm_tasks;
CREATE POLICY dm_tasks_delete ON public.dm_tasks FOR DELETE TO authenticated
  USING (public.dm_can_manage_project(project_id));

-- Social content
DROP POLICY IF EXISTS social_contents_select ON public.social_contents;
CREATE POLICY social_contents_select ON public.social_contents FOR SELECT TO authenticated
  USING (public.dm_is_lead() OR creator_id = auth.uid() OR reviewer_id = auth.uid() OR created_by = auth.uid()
         OR (project_id IS NOT NULL AND public.dm_can_view_project(project_id)));
DROP POLICY IF EXISTS social_contents_insert ON public.social_contents;
CREATE POLICY social_contents_insert ON public.social_contents FOR INSERT TO authenticated
  WITH CHECK (public.dm_is_participant() AND created_by = auth.uid());
DROP POLICY IF EXISTS social_contents_update ON public.social_contents;
CREATE POLICY social_contents_update ON public.social_contents FOR UPDATE TO authenticated
  USING (public.dm_is_lead() OR creator_id = auth.uid() OR created_by = auth.uid() OR reviewer_id = auth.uid())
  WITH CHECK (public.dm_is_participant());
DROP POLICY IF EXISTS social_contents_delete ON public.social_contents;
CREATE POLICY social_contents_delete ON public.social_contents FOR DELETE TO authenticated
  USING (public.dm_is_lead() OR (created_by = auth.uid() AND status IN ('idea', 'planned')));

-- Comments
DROP POLICY IF EXISTS dm_comments_select ON public.dm_comments;
CREATE POLICY dm_comments_select ON public.dm_comments FOR SELECT TO authenticated
  USING (public.dm_can_view_entity(entity_type, entity_id));
DROP POLICY IF EXISTS dm_comments_insert ON public.dm_comments;
CREATE POLICY dm_comments_insert ON public.dm_comments FOR INSERT TO authenticated
  WITH CHECK (author_id = auth.uid() AND public.dm_can_view_entity(entity_type, entity_id));
DROP POLICY IF EXISTS dm_comments_delete ON public.dm_comments;
CREATE POLICY dm_comments_delete ON public.dm_comments FOR DELETE TO authenticated
  USING (public.dm_is_lead()
         OR (entity_type = 'task' AND public.dm_can_manage_project((SELECT project_id FROM public.dm_tasks WHERE id = entity_id)))
         OR (entity_type = 'content' AND EXISTS (
               SELECT 1 FROM public.social_contents c
               WHERE c.id = entity_id AND c.created_by = auth.uid() AND c.status IN ('idea', 'planned'))));

-- Activities (append-only; removed only together with their parent record)
DROP POLICY IF EXISTS dm_activities_select ON public.dm_activities;
CREATE POLICY dm_activities_select ON public.dm_activities FOR SELECT TO authenticated
  USING (public.dm_can_view_entity(entity_type, entity_id)
         OR (project_id IS NOT NULL AND public.dm_can_view_project(project_id) AND entity_type = 'project'));
DROP POLICY IF EXISTS dm_activities_insert ON public.dm_activities;
CREATE POLICY dm_activities_insert ON public.dm_activities FOR INSERT TO authenticated
  WITH CHECK (actor_id = auth.uid() AND public.dm_is_participant());
DROP POLICY IF EXISTS dm_activities_delete ON public.dm_activities;
CREATE POLICY dm_activities_delete ON public.dm_activities FOR DELETE TO authenticated
  USING (public.dm_is_lead()
         OR (entity_type = 'task' AND project_id IS NOT NULL AND public.dm_can_manage_project(project_id))
         OR (entity_type = 'content' AND EXISTS (
               SELECT 1 FROM public.social_contents c
               WHERE c.id = entity_id AND c.created_by = auth.uid() AND c.status IN ('idea', 'planned'))));

-- ---------------------------------------------------------------------------
-- 5. Atomic changeset apply (SECURITY INVOKER: RLS + guard triggers apply)
--    Payload shape: { "upsert": { "<table>": [rows] }, "remove": { "<table>": [ids] } }
--    Table aliases follow the client: projects, tasks, comments, activities, contents.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.dm_apply_changeset(p_changes jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_rows jsonb;
BEGIN
  IF NOT public.dm_is_participant() THEN
    RAISE EXCEPTION 'FORBIDDEN: Digital Marketing access required.';
  END IF;

  -- Deletes: children first.
  DELETE FROM public.dm_comments
    WHERE id IN (SELECT (jsonb_array_elements_text(coalesce(p_changes #> '{remove,comments}', '[]')))::uuid);
  DELETE FROM public.dm_activities
    WHERE id IN (SELECT (jsonb_array_elements_text(coalesce(p_changes #> '{remove,activities}', '[]')))::uuid);
  DELETE FROM public.dm_tasks
    WHERE id IN (SELECT (jsonb_array_elements_text(coalesce(p_changes #> '{remove,tasks}', '[]')))::uuid);
  DELETE FROM public.social_contents
    WHERE id IN (SELECT (jsonb_array_elements_text(coalesce(p_changes #> '{remove,contents}', '[]')))::uuid);
  DELETE FROM public.dm_projects
    WHERE id IN (SELECT (jsonb_array_elements_text(coalesce(p_changes #> '{remove,projects}', '[]')))::uuid);

  -- Upserts: parents first.
  v_rows := coalesce(p_changes #> '{upsert,projects}', '[]');
  INSERT INTO public.dm_projects AS t
    SELECT * FROM jsonb_populate_recordset(NULL::public.dm_projects, v_rows)
  ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name, description = EXCLUDED.description, owner_id = EXCLUDED.owner_id,
    member_ids = EXCLUDED.member_ids, status = EXCLUDED.status, priority = EXCLUDED.priority,
    start_date = EXCLUDED.start_date, due_date = EXCLUDED.due_date,
    task_seq = GREATEST(t.task_seq, EXCLUDED.task_seq);

  v_rows := coalesce(p_changes #> '{upsert,tasks}', '[]');
  INSERT INTO public.dm_tasks AS t
    SELECT * FROM jsonb_populate_recordset(NULL::public.dm_tasks, v_rows)
  ON CONFLICT (id) DO UPDATE SET
    title = EXCLUDED.title, description = EXCLUDED.description, assignee_id = EXCLUDED.assignee_id,
    priority = EXCLUDED.priority, status = EXCLUDED.status, progress = EXCLUDED.progress,
    start_date = EXCLUDED.start_date, due_date = EXCLUDED.due_date, attachments = EXCLUDED.attachments,
    submitted_at = EXCLUDED.submitted_at, completed_at = EXCLUDED.completed_at,
    reviewed_by = EXCLUDED.reviewed_by, review_note = EXCLUDED.review_note;

  v_rows := coalesce(p_changes #> '{upsert,contents}', '[]');
  INSERT INTO public.social_contents AS t
    SELECT * FROM jsonb_populate_recordset(NULL::public.social_contents, v_rows)
  ON CONFLICT (id) DO UPDATE SET
    title = EXCLUDED.title, brand = EXCLUDED.brand, platform = EXCLUDED.platform,
    caption = EXCLUDED.caption, hashtags = EXCLUDED.hashtags, asset_url = EXCLUDED.asset_url,
    asset_name = EXCLUDED.asset_name, project_id = EXCLUDED.project_id, creator_id = EXCLUDED.creator_id,
    reviewer_id = EXCLUDED.reviewer_id, planned_publish_at = EXCLUDED.planned_publish_at,
    status = EXCLUDED.status, approved_by = EXCLUDED.approved_by, approved_at = EXCLUDED.approved_at,
    review_note = EXCLUDED.review_note, published_at = EXCLUDED.published_at,
    published_url = EXCLUDED.published_url;

  v_rows := coalesce(p_changes #> '{upsert,comments}', '[]');
  INSERT INTO public.dm_comments
    SELECT * FROM jsonb_populate_recordset(NULL::public.dm_comments, v_rows)
  ON CONFLICT (id) DO NOTHING;

  v_rows := coalesce(p_changes #> '{upsert,activities}', '[]');
  INSERT INTO public.dm_activities
    SELECT * FROM jsonb_populate_recordset(NULL::public.dm_activities, v_rows)
  ON CONFLICT (id) DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.dm_apply_changeset(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.dm_apply_changeset(jsonb) TO authenticated;

-- Public-safe directory of marketing members (no phone, salary or other HR data).
CREATE OR REPLACE FUNCTION public.dm_list_members()
RETURNS TABLE (id uuid, full_name text, email text, job_title text, org_role text,
               department_code text, avatar_url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, p.full_name, p.email, p.job_title, coalesce(p.org_role::text, 'employee'),
         coalesce(p.department_code, p.role::text), p.avatar_url
  FROM public.profiles p
  WHERE public.dm_is_participant()
    AND p.status = 'active'
    AND coalesce(p.department_code, p.role::text) = 'marketing'
  ORDER BY p.full_name;
$$;
REVOKE ALL ON FUNCTION public.dm_list_members() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.dm_list_members() TO authenticated;

COMMIT;
