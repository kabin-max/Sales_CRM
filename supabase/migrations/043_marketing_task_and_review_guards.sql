-- =============================================================================
-- 043: marketing task updates by assignees, and no self-approval
--
-- 1. Tasks and projects have the upsert problem fixed for social content in 042:
--    dm_apply_changeset saves with INSERT ... ON CONFLICT DO UPDATE, and both the
--    INSERT policy and the guard trigger treated a change as a new row. An
--    assignee could not update a task and a project owner who is not the lead
--    could not update the project. Rows whose id exists now go on to the UPDATE
--    checks, which are unchanged.
-- 2. tg_social_contents_guard: with no reviewer set, "is the reviewer" was NULL
--    and the status check was skipped, so authors could approve their own posts
--    through the API. They also cannot name themselves as reviewer.
--
-- Function bodies are otherwise those of 026 (projects, tasks) and 032 (content).
-- Deploy after 034 and 042. Idempotent.
-- =============================================================================

BEGIN;

DROP POLICY IF EXISTS dm_projects_insert ON public.dm_projects;
CREATE POLICY dm_projects_insert ON public.dm_projects FOR INSERT TO authenticated
  WITH CHECK (
    (public.dm_is_lead() AND created_by = auth.uid())
    OR EXISTS (SELECT 1 FROM public.dm_projects x WHERE x.id = dm_projects.id));

DROP POLICY IF EXISTS dm_tasks_insert ON public.dm_tasks;
CREATE POLICY dm_tasks_insert ON public.dm_tasks FOR INSERT TO authenticated
  WITH CHECK (
    (public.dm_can_manage_project(project_id) AND created_by = auth.uid())
    OR EXISTS (SELECT 1 FROM public.dm_tasks x WHERE x.id = dm_tasks.id));

CREATE OR REPLACE FUNCTION public.tg_dm_projects_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  m uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF; -- service role / migrations
  -- INSERT pass of an upsert on an existing row: the UPDATE pass does every check.
  IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.dm_projects WHERE id = NEW.id) THEN
    RETURN NEW;
  END IF;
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

CREATE OR REPLACE FUNCTION public.tg_dm_tasks_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_members uuid[];
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  -- INSERT pass of an upsert on an existing row: the UPDATE pass does every check.
  IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.dm_tasks WHERE id = NEW.id) THEN
    RETURN NEW;
  END IF;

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

CREATE OR REPLACE FUNCTION public.tg_social_contents_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_is_owner boolean;
  v_is_reviewer boolean;
  v_ok boolean;
BEGIN
  -- The service role (auth.uid() IS NULL) is the publishing / AI service.
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;

  -- dm_apply_changeset upserts with INSERT … ON CONFLICT: the INSERT pass for a
  -- row that already exists is followed by an UPDATE pass with every check.
  IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.social_contents WHERE id = NEW.id) THEN
    RETURN NEW;
  END IF;

  -- AI fields are written only by the AI service.
  IF TG_OP = 'INSERT' THEN
    IF NEW.ai_status IS NOT NULL OR NEW.ai_generation_id IS NOT NULL THEN
      RAISE EXCEPTION 'FORBIDDEN: AI generation results are set only by the AI service.';
    END IF;
  ELSIF (NEW.ai_status, NEW.ai_generation_id) IS DISTINCT FROM (OLD.ai_status, OLD.ai_generation_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: AI generation results are set only by the AI service.';
  END IF;

  IF NEW.status IN ('queued', 'publishing', 'partially_published', 'failed')
     AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN
    RAISE EXCEPTION 'FORBIDDEN: % is set only by the publishing service.', NEW.status;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('queued', 'publishing') THEN
    RAISE EXCEPTION 'FORBIDDEN: This post is being published. Wait for the result before changing it.';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Locked while the automation is generating.
    IF OLD.ai_status = 'requested' AND (
         NEW.status IS DISTINCT FROM OLD.status
      OR (NEW.title, NEW.brand, NEW.brands, NEW.platform, NEW.platforms, NEW.caption, NEW.hashtags,
          NEW.asset_url, NEW.asset_name) IS DISTINCT FROM
         (OLD.title, OLD.brand, OLD.brands, OLD.platform, OLD.platforms, OLD.caption, OLD.hashtags,
          OLD.asset_url, OLD.asset_name)) THEN
      RAISE EXCEPTION 'FORBIDDEN: AI generation is in progress for this content. Wait for the result.';
    END IF;
    -- Editing an AI-approved draft voids the AI approval.
    IF OLD.ai_status = 'ai_approved'
       AND (NEW.brand, NEW.brands, NEW.platform, NEW.platforms, NEW.caption, NEW.hashtags, NEW.asset_url)
           IS DISTINCT FROM
           (OLD.brand, OLD.brands, OLD.platform, OLD.platforms, OLD.caption, OLD.hashtags, OLD.asset_url) THEN
      NEW.ai_status := 'stale';
    END IF;
  END IF;

  -- An AI draft moves towards publication only after passing QC and AI review.
  IF NEW.status IN ('internal_review', 'approved', 'scheduled', 'published')
     AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status)
     AND NEW.ai_status IS NOT NULL AND NEW.ai_status <> 'ai_approved' THEN
    RAISE EXCEPTION 'FORBIDDEN: This AI draft has not passed QC and AI review (%). Generate it again first.', NEW.ai_status;
  END IF;

  IF public.dm_is_lead() THEN RETURN NEW; END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.created_by <> auth.uid() OR NEW.creator_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'FORBIDDEN: Only the Lead Marketer can assign content to other creators.';
    END IF;
    IF NEW.reviewer_id = auth.uid() THEN
      RAISE EXCEPTION 'FORBIDDEN: You cannot be the reviewer of your own content.';
    END IF;
    IF NEW.status NOT IN ('idea', 'planned') THEN
      RAISE EXCEPTION 'VALIDATION: New content starts as Idea or Planned.';
    END IF;
    RETURN NEW;
  END IF;

  v_is_owner := coalesce(OLD.creator_id = auth.uid(), false) OR OLD.created_by = auth.uid();
  -- No reviewer set must mean "not the reviewer" (NULL skipped the check below).
  v_is_reviewer := coalesce(OLD.reviewer_id = auth.uid(), false);

  IF NEW.creator_id IS DISTINCT FROM OLD.creator_id OR NEW.reviewer_id IS DISTINCT FROM OLD.reviewer_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the Lead Marketer can change creator or reviewer.';
  END IF;

  IF (NEW.title, NEW.brand, NEW.brands, NEW.platform, NEW.platforms, NEW.caption, NEW.hashtags,
      NEW.asset_url, NEW.asset_name, NEW.project_id, NEW.planned_publish_at)
     IS DISTINCT FROM
     (OLD.title, OLD.brand, OLD.brands, OLD.platform, OLD.platforms, OLD.caption, OLD.hashtags,
      OLD.asset_url, OLD.asset_name, OLD.project_id, OLD.planned_publish_at) THEN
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
         (OLD.status = 'internal_review' AND NEW.status IN ('approved', 'changes_requested', 'rejected'))
      OR (OLD.status = 'approved' AND NEW.status IN ('scheduled', 'published', 'changes_requested'))
      OR (OLD.status = 'scheduled' AND NEW.status IN ('approved', 'published'))
      OR (OLD.status = 'failed' AND NEW.status IN ('approved', 'published'))
      OR (OLD.status = 'partially_published' AND NEW.status = 'published')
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

COMMIT;
