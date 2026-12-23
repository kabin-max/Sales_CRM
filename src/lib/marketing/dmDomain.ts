/**
 * Digital Marketing domain rules — the single source of truth for validation,
 * role permissions, workflow transitions and activity logging.
 *
 * Pure and side-effect free (no browser/Node APIs, no path aliases) so that the
 * exact same rules are enforced:
 *   - server-side by the dev API (server/marketingApi.ts) using the token-verified actor,
 *   - before writes in Supabase mode (backed by RLS + triggers in migration 026),
 *   - in the offline/local fallback.
 *
 * Every command returns a changeset (rows to upsert / ids to delete) which the
 * persistence layer applies atomically.
 */
import {
  DM_PRIORITIES,
  DM_PRIORITY_LABELS,
  DM_PROJECT_STATUSES,
  DM_PROJECT_STATUS_LABELS,
  DM_TASK_STATUSES,
  DM_TASK_STATUS_LABELS,
  SOCIAL_CONTENT_STATUSES,
  SOCIAL_CONTENT_STATUS_LABELS,
  SOCIAL_PLATFORMS,
  type DmActivity,
  type DmActivityEntity,
  type DmActor,
  type DmAttachment,
  type DmCapabilities,
  type DmComment,
  type DmCommentEntity,
  type DmMember,
  type DmPriority,
  type DmProject,
  type DmProjectStatus,
  type DmState,
  type DmTask,
  type DmTaskStatus,
  type SocialContent,
  type SocialContentStatus,
  type SocialPlatform,
} from '../../types/marketing';
import { toPublicAiGeneration } from '../../../supabase/functions/_shared/marketing/socialTypes.ts';

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type DmErrorCode = 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION' | 'CONFLICT';

export class DmError extends Error {
  readonly code: DmErrorCode;
  constructor(code: DmErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.code = code;
    this.name = 'DmError';
  }
}

const forbid = (msg: string): never => {
  throw new DmError('FORBIDDEN', msg);
};
const invalid = (msg: string): never => {
  throw new DmError('VALIDATION', msg);
};
const notFound = (msg: string): never => {
  throw new DmError('NOT_FOUND', msg);
};

// ---------------------------------------------------------------------------
// Inputs & commands
// ---------------------------------------------------------------------------

export interface ProjectInput {
  name: string;
  key?: string;
  description?: string;
  owner_id?: string | null;
  member_ids?: string[];
  status?: DmProjectStatus;
  priority?: DmPriority;
  start_date?: string | null;
  due_date?: string | null;
}

export interface TaskInput {
  project_id: string;
  title: string;
  description?: string;
  assignee_id?: string | null;
  priority?: DmPriority;
  status?: DmTaskStatus;
  start_date?: string | null;
  due_date?: string | null;
}

export type TaskPatch = Partial<
  Pick<DmTask, 'title' | 'description' | 'assignee_id' | 'priority' | 'start_date' | 'due_date' | 'progress'>
>;

export interface ContentInput {
  title: string;
  /** Primary brand; ignored when `brands` is given (the first brand becomes primary). */
  brand: string;
  brands?: string[];
  /** Primary platform; ignored when `platforms` is given. */
  platform: SocialPlatform;
  platforms?: SocialPlatform[];
  caption?: string;
  hashtags?: string[] | string;
  asset_url?: string | null;
  asset_name?: string | null;
  project_id?: string | null;
  creator_id?: string | null;
  reviewer_id?: string | null;
  planned_publish_at?: string | null;
  status?: SocialContentStatus;
}

export type ContentPatch = Partial<Omit<ContentInput, 'status'>>;

export type DmCommand =
  | { type: 'project.create'; input: ProjectInput }
  | { type: 'project.update'; id: string; patch: Partial<ProjectInput> }
  | { type: 'project.delete'; id: string }
  | { type: 'task.create'; input: TaskInput }
  | { type: 'task.update'; id: string; patch: TaskPatch }
  | { type: 'task.move'; id: string; status: DmTaskStatus; note?: string }
  | { type: 'task.review'; id: string; decision: 'approve' | 'request_changes'; note?: string }
  | { type: 'task.delete'; id: string }
  | { type: 'task.attach'; id: string; attachment: { name: string; url: string; content_type?: string | null } }
  | { type: 'task.detach'; id: string; attachmentId: string }
  | { type: 'comment.add'; entity_type: DmCommentEntity; entity_id: string; body: string; kind?: 'comment' | 'progress' }
  | { type: 'content.create'; input: ContentInput }
  | { type: 'content.update'; id: string; patch: ContentPatch }
  | {
      type: 'content.move';
      id: string;
      status: SocialContentStatus;
      note?: string;
      published_url?: string | null;
    }
  | { type: 'content.review'; id: string; decision: 'approve' | 'request_changes' | 'reject'; note?: string }
  | { type: 'content.delete'; id: string }
  | { type: 'handover.reassign'; from_user_id: string; items: DmHandoverItemInput[] };

/**
 * One record moved by an employee handover. `from_user_id` must still hold it.
 * Projects: ownership moves and only the departing person's seat on the team is
 * swapped (shared projects keep everyone else). `keep_from_member` keeps the
 * previous holder on the team (used by undo when the receiver was already a member).
 */
export interface DmHandoverItemInput {
  table: 'projects' | 'tasks' | 'contents';
  id: string;
  to_user_id: string;
  keep_from_member?: boolean;
}

/** Content that is still in progress (anything not yet out of the creator's hands). */
export const DM_OPEN_CONTENT_STATUSES: readonly SocialContentStatus[] = [
  'idea',
  'planned',
  'content_creation',
  'internal_review',
  'changes_requested',
  'approved',
  'scheduled',
  'failed',
];

export type DmTable = keyof DmState;

export interface DmChangeset {
  upsert: { [K in DmTable]?: DmState[K] };
  remove: { [K in DmTable]?: string[] };
}

export interface DmExecContext {
  now: string;
  newId: () => string;
}

export interface DmExecResult {
  changes: DmChangeset;
  /** Primary record affected by the command (null for deletes). */
  record: DmProject | DmTask | DmComment | SocialContent | null;
}

// ---------------------------------------------------------------------------
// Roles & visibility
// ---------------------------------------------------------------------------

export function isDmLead(actor: DmActor): boolean {
  return actor.orgRole === 'admin' || (actor.orgRole === 'team_lead' && actor.departmentCode === 'marketing');
}

export function isDmParticipant(actor: DmActor): boolean {
  return actor.orgRole === 'admin' || actor.departmentCode === 'marketing';
}

export function getDmCapabilities(actor: DmActor): DmCapabilities {
  const lead = isDmLead(actor);
  return {
    isLead: lead,
    isAdmin: actor.orgRole === 'admin',
    canCreateProject: lead,
    canManageTeam: lead,
  };
}

export function assertParticipant(actor: DmActor): void {
  if (!isDmParticipant(actor)) {
    forbid('The Digital Marketing workspace is only available to the Marketing department and Admins.');
  }
}

export function canViewProject(actor: DmActor, project: DmProject): boolean {
  return (
    isDmLead(actor) ||
    project.owner_id === actor.id ||
    project.created_by === actor.id ||
    project.member_ids.includes(actor.id)
  );
}

/** Lead Marketer/Admin, or the designated project owner. */
export function canManageProject(actor: DmActor, project: DmProject): boolean {
  return isDmLead(actor) || (Boolean(project.owner_id) && project.owner_id === actor.id);
}

export function canViewTask(actor: DmActor, task: DmTask, project: DmProject | undefined): boolean {
  if (isDmLead(actor)) return true;
  if (task.assignee_id === actor.id || task.created_by === actor.id) return true;
  return project ? canViewProject(actor, project) : false;
}

export function canViewContent(actor: DmActor, content: SocialContent, project: DmProject | undefined): boolean {
  if (isDmLead(actor)) return true;
  if (
    content.creator_id === actor.id ||
    content.reviewer_id === actor.id ||
    content.created_by === actor.id
  ) {
    return true;
  }
  return project ? canViewProject(actor, project) : false;
}

/** Content reviewers: the assigned reviewer, or the Lead Marketer / Admin. */
export function canReviewContent(actor: DmActor, content: SocialContent): boolean {
  return isDmLead(actor) || (Boolean(content.reviewer_id) && content.reviewer_id === actor.id);
}

export function canEditContentBody(actor: DmActor, content: SocialContent): boolean {
  if (isAiGenerating(content)) return false;
  if (isDmLead(actor)) return true;
  const isOwner = content.creator_id === actor.id || content.created_by === actor.id;
  return isOwner && CONTENT_EDITABLE_STATUSES.includes(content.status);
}

/** Returns only the records the actor may read. */
export function selectVisibleState(state: DmState, actor: DmActor): DmState {
  assertParticipant(actor);
  if (isDmLead(actor)) return { ...state, ai_generations: (state.ai_generations ?? []).map(toPublicAiGeneration) };
  const projects = state.projects.filter((p) => canViewProject(actor, p));
  const projectById = new Map(state.projects.map((p) => [p.id, p]));
  const tasks = state.tasks.filter((t) => canViewTask(actor, t, projectById.get(t.project_id)));
  const contents = state.contents.filter((c) =>
    canViewContent(actor, c, c.project_id ? projectById.get(c.project_id) : undefined)
  );
  const visibleProjectIds = new Set(projects.map((p) => p.id));
  const visibleTaskIds = new Set(tasks.map((t) => t.id));
  const visibleContentIds = new Set(contents.map((c) => c.id));
  const isEntityVisible = (type: DmActivityEntity | DmCommentEntity, id: string): boolean =>
    type === 'project'
      ? visibleProjectIds.has(id)
      : type === 'task'
        ? visibleTaskIds.has(id)
        : visibleContentIds.has(id);
  return {
    projects,
    tasks,
    contents,
    comments: state.comments.filter((c) => isEntityVisible(c.entity_type, c.entity_id)),
    activities: state.activities.filter((a) => isEntityVisible(a.entity_type, a.entity_id)),
    publish_targets: (state.publish_targets ?? []).filter((t) => visibleContentIds.has(t.content_id)),
    ai_generations: (state.ai_generations ?? []).filter((g) => visibleContentIds.has(g.content_id)).map(toPublicAiGeneration),
  };
}

// ---------------------------------------------------------------------------
// Workflow rules
// ---------------------------------------------------------------------------

/** Transitions an assignee (non-manager) may perform on their own task. */
const ASSIGNEE_TASK_TRANSITIONS: Partial<Record<DmTaskStatus, DmTaskStatus[]>> = {
  backlog: ['todo', 'in_progress'],
  todo: ['in_progress'],
  in_progress: ['todo', 'in_review'],
  changes_requested: ['in_progress', 'in_review'],
};

export function allowedTaskTransitions(
  actor: DmActor,
  task: DmTask,
  project: DmProject | undefined
): DmTaskStatus[] {
  if (project && canManageProject(actor, project)) {
    return DM_TASK_STATUSES.filter((s) => s !== task.status);
  }
  if (task.assignee_id === actor.id) {
    return ASSIGNEE_TASK_TRANSITIONS[task.status] ?? [];
  }
  return [];
}

const CONTENT_EDITABLE_STATUSES: SocialContentStatus[] = [
  'idea',
  'planned',
  'content_creation',
  'changes_requested',
];

const CREATOR_CONTENT_TRANSITIONS: Partial<Record<SocialContentStatus, SocialContentStatus[]>> = {
  idea: ['planned'],
  planned: ['idea', 'content_creation'],
  content_creation: ['planned', 'internal_review'],
  changes_requested: ['content_creation', 'internal_review'],
};

const REVIEWER_CONTENT_TRANSITIONS: Partial<Record<SocialContentStatus, SocialContentStatus[]>> = {
  internal_review: ['approved', 'changes_requested', 'rejected'],
  approved: ['scheduled', 'published', 'changes_requested'],
  scheduled: ['approved', 'published'],
  failed: ['approved', 'published'],
  partially_published: ['published'],
};

/**
 * Statuses only the server publishing service sets (after a verified response
 * or while a request is in flight). Never reachable through a client command.
 */
export const SERVER_ONLY_CONTENT_STATUSES: readonly SocialContentStatus[] = [
  'queued',
  'publishing',
  'partially_published',
  'failed',
];

/** While the automation is working on a post, only the server may change it. */
export function isContentInFlight(content: Pick<SocialContent, 'status'>): boolean {
  return content.status === 'queued' || content.status === 'publishing';
}

/** While AI generation runs, the content is locked (mirrors the 032 guard trigger). */
export function isAiGenerating(content: Pick<SocialContent, 'ai_status'>): boolean {
  return content.ai_status === 'requested';
}

/**
 * An AI draft that has not passed QC and AI review (or was edited afterwards)
 * cannot be submitted, approved, scheduled or published. Manual content
 * (ai_status null) is not affected. AI approval is never human approval.
 */
export function isAiBlocked(content: Pick<SocialContent, 'ai_status'>): boolean {
  return Boolean(content.ai_status) && content.ai_status !== 'ai_approved';
}

const AI_GATED_STATUSES: readonly SocialContentStatus[] = ['internal_review', 'approved', 'scheduled', 'published'];

export function aiBlockReason(content: Pick<SocialContent, 'ai_status'>): string {
  switch (content.ai_status) {
    case 'requested':
      return 'AI generation is in progress for this content. Wait for the result.';
    case 'qc_failed':
      return 'This AI draft failed the quality check. Generate it again before it can move forward.';
    case 'ai_rejected':
      return 'This AI draft was rejected by the AI review. Generate it again before it can move forward.';
    case 'generation_failed':
      return 'AI generation failed for this content. Generate it again before it can move forward.';
    case 'stale':
      return 'This AI draft was edited after its AI review. Generate it again so the final text passes QC and AI review.';
    default:
      return '';
  }
}

export function allowedContentTransitions(actor: DmActor, content: SocialContent): SocialContentStatus[] {
  if (isContentInFlight(content) || isAiGenerating(content)) return [];
  const gated = (s: SocialContentStatus) => isAiBlocked(content) && AI_GATED_STATUSES.includes(s);
  if (isDmLead(actor)) {
    return SOCIAL_CONTENT_STATUSES.filter((s) => s !== content.status && !SERVER_ONLY_CONTENT_STATUSES.includes(s) && !gated(s));
  }
  const next = new Set<SocialContentStatus>();
  if (content.creator_id === actor.id || content.created_by === actor.id) {
    for (const s of CREATOR_CONTENT_TRANSITIONS[content.status] ?? []) next.add(s);
  }
  if (canReviewContent(actor, content)) {
    for (const s of REVIEWER_CONTENT_TRANSITIONS[content.status] ?? []) next.add(s);
  }
  return SOCIAL_CONTENT_STATUSES.filter((s) => next.has(s) && !SERVER_ONLY_CONTENT_STATUSES.includes(s) && !gated(s));
}

// ---------------------------------------------------------------------------
// Derived metrics
// ---------------------------------------------------------------------------

export function isTaskOverdue(task: DmTask, today: string): boolean {
  return Boolean(task.due_date) && task.status !== 'completed' && String(task.due_date) < today;
}

export function isProjectOverdue(project: DmProject, today: string): boolean {
  return (
    Boolean(project.due_date) &&
    project.status !== 'completed' &&
    project.status !== 'cancelled' &&
    String(project.due_date) < today
  );
}

/** Completion percentage: completed tasks / all tasks (0 when no tasks). */
export function projectProgress(projectId: string, tasks: readonly DmTask[]): {
  total: number;
  completed: number;
  percent: number;
} {
  const list = tasks.filter((t) => t.project_id === projectId);
  const completed = list.filter((t) => t.status === 'completed').length;
  return {
    total: list.length,
    completed,
    percent: list.length ? Math.round((completed / list.length) * 100) : 0,
  };
}

export interface ProjectMemberContribution {
  userId: string;
  assignedCount: number;
  completedCount: number;
  openCount: number;
  overdueCount: number;
  taskSharePercent: number;
  contributionPercent: number;
}

/**
 * Computes each member's task division and completed-task contribution
 * percentage for a project.
 */
export function projectMemberContributions(
  projectId: string,
  tasks: readonly DmTask[],
  memberIds: readonly string[],
  today: string
): {
  byUserId: Map<string, ProjectMemberContribution>;
  totalTasks: number;
  totalCompleted: number;
  unassignedCount: number;
} {
  const list = tasks.filter((t) => t.project_id === projectId);
  const totalTasks = list.length;
  const completedList = list.filter((t) => t.status === 'completed');
  const totalCompleted = completedList.length;
  const unassignedCount = list.filter((t) => !t.assignee_id).length;

  const allUserIds = Array.from(
    new Set([
      ...memberIds,
      ...list.map((t) => t.assignee_id).filter((id): id is string => Boolean(id)),
    ])
  );

  const byUserId = new Map<string, ProjectMemberContribution>();
  for (const userId of allUserIds) {
    const mine = list.filter((t) => t.assignee_id === userId);
    const completedCount = mine.filter((t) => t.status === 'completed').length;
    const openCount = mine.length - completedCount;
    const overdueCount = mine.filter((t) => isTaskOverdue(t, today)).length;
    byUserId.set(userId, {
      userId,
      assignedCount: mine.length,
      completedCount,
      openCount,
      overdueCount,
      taskSharePercent: totalTasks > 0 ? Math.round((mine.length / totalTasks) * 100) : 0,
      contributionPercent: totalCompleted > 0 ? Math.round((completedCount / totalCompleted) * 100) : 0,
    });
  }

  return { byUserId, totalTasks, totalCompleted, unassignedCount };
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function cleanText(value: unknown, label: string, max: number, required = false): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (required && !text) invalid(`${label} is required.`);
  if (text.length > max) invalid(`${label} must be at most ${max} characters.`);
  return text;
}

function cleanDate(value: unknown, label: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  if (!DATE_RE.test(text) || Number.isNaN(Date.parse(`${text}T00:00:00Z`))) {
    invalid(`${label} must be a valid date (YYYY-MM-DD).`);
  }
  return text;
}

function cleanDateTime(value: unknown, label: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  const ms = Date.parse(String(value));
  if (Number.isNaN(ms)) invalid(`${label} must be a valid date/time.`);
  return new Date(ms).toISOString();
}

function assertDateOrder(start: string | null, due: string | null): void {
  if (start && due && due < start) invalid('Deadline cannot be earlier than the start date.');
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], label: string): T {
  if (!allowed.includes(value as T)) invalid(`${label} "${String(value)}" is not valid.`);
  return value as T;
}

function cleanUrl(value: unknown, label: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  const url = String(value).trim();
  if (!/^(https?:\/\/|data:)/i.test(url)) invalid(`${label} must be an http(s) URL or uploaded file.`);
  if (url.length > 8_000_000) invalid(`${label} is too large.`);
  return url;
}

export function normalizeHashtags(value: unknown): string[] {
  const raw = Array.isArray(value) ? value.join(' ') : typeof value === 'string' ? value : '';
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(/[\s,]+/)) {
    const tag = part.replace(/^#+/, '').replace(/[^\p{L}\p{M}\p{N}_]/gu, '');
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(`#${tag}`);
  }
  if (out.length > 30) invalid('A post can have at most 30 hashtags.');
  return out;
}

/** Validates the brand list (1–10 unique brands); returns [primary, ...rest]. */
export function normalizeBrands(value: unknown, fallback?: unknown): string[] {
  const raw = Array.isArray(value) && value.length ? value : [fallback];
  const out: string[] = [];
  for (const b of raw) {
    const brand = cleanText(b, 'Brand', 120);
    if (brand && !out.some((x) => x.toLowerCase() === brand.toLowerCase())) out.push(brand);
  }
  if (!out.length) invalid('Brand is required.');
  if (out.length > 10) invalid('A post can target at most 10 brands.');
  return out;
}

/** Validates the platform list (1+ known platforms); returns [primary, ...rest]. */
export function normalizePlatforms(value: unknown, fallback?: unknown): SocialPlatform[] {
  const raw = Array.isArray(value) && value.length ? value : [fallback];
  const out: SocialPlatform[] = [];
  for (const p of raw) {
    const platform = oneOf(p, SOCIAL_PLATFORMS, 'Platform');
    if (!out.includes(platform)) out.push(platform);
  }
  return out;
}

function deriveProjectKey(name: string): string {
  const words = name.toUpperCase().replace(/[^A-Z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  let key = words.length > 1 ? words.map((w) => w[0]).join('') : (words[0] || 'DM');
  key = key.slice(0, 5);
  return key.length >= 2 ? key : `${key}M`.slice(0, 5);
}

function memberIndex(members: readonly DmMember[]): Map<string, DmMember> {
  return new Map(members.map((m) => [m.id, m]));
}

function requireMember(members: Map<string, DmMember>, id: string, label: string): DmMember {
  const m = members.get(id);
  if (!m) invalid(`${label} must be an active Digital Marketing team member.`);
  return m as DmMember;
}

function nameOf(members: Map<string, DmMember>, id: string | null | undefined): string {
  if (!id) return 'Unassigned';
  return members.get(id)?.full_name || 'Former member';
}

// ---------------------------------------------------------------------------
// Command execution
// ---------------------------------------------------------------------------

class ChangeBuilder {
  readonly changes: DmChangeset = { upsert: {}, remove: {} };

  put<K extends DmTable>(table: K, row: DmState[K][number]): void {
    const list = (this.changes.upsert[table] ?? []) as Array<{ id: string }>;
    const idx = list.findIndex((r) => r.id === (row as { id: string }).id);
    if (idx >= 0) list[idx] = row as { id: string };
    else list.push(row as { id: string });
    this.changes.upsert[table] = list as DmState[K];
  }

  drop(table: DmTable, id: string): void {
    const list = this.changes.remove[table] ?? [];
    if (!list.includes(id)) list.push(id);
    this.changes.remove[table] = list;
  }
}

export function executeDmCommand(
  state: DmState,
  actor: DmActor,
  directory: readonly DmMember[],
  command: DmCommand,
  ctx: DmExecContext
): DmExecResult {
  assertParticipant(actor);
  const members = memberIndex(directory);
  const cb = new ChangeBuilder();
  const actorName = actor.fullName || actor.email;
  const projectById = new Map(state.projects.map((p) => [p.id, p]));

  const log = (
    entity_type: DmActivityEntity,
    entity_id: string,
    project_id: string | null,
    action: string,
    message: string,
    metadata: Record<string, unknown> = {}
  ): void => {
    const activity: DmActivity = {
      id: ctx.newId(),
      entity_type,
      entity_id,
      project_id,
      actor_id: actor.id,
      actor_name: actorName,
      action,
      message,
      metadata,
      created_at: ctx.now,
    };
    cb.put('activities', activity);
  };

  const comment = (
    entity_type: DmCommentEntity,
    entity_id: string,
    body: string,
    kind: DmComment['kind']
  ): DmComment => {
    const row: DmComment = {
      id: ctx.newId(),
      entity_type,
      entity_id,
      author_id: actor.id,
      author_name: actorName,
      kind,
      body,
      created_at: ctx.now,
    };
    cb.put('comments', row);
    return row;
  };

  const getProject = (id: string): DmProject => {
    const p = projectById.get(id);
    if (!p || !canViewProject(actor, p)) notFound('Project not found.');
    return p as DmProject;
  };

  const getTask = (id: string): { task: DmTask; project: DmProject | undefined } => {
    const task = state.tasks.find((t) => t.id === id);
    const project = task ? projectById.get(task.project_id) : undefined;
    if (!task || !canViewTask(actor, task, project)) notFound('Task not found.');
    return { task: task as DmTask, project };
  };

  const getContent = (id: string): SocialContent => {
    const content = state.contents.find((c) => c.id === id);
    if (!content || !canViewContent(actor, content, content.project_id ? projectById.get(content.project_id) : undefined)) {
      notFound('Content item not found.');
    }
    return content as SocialContent;
  };

  switch (command.type) {
    // -----------------------------------------------------------------------
    // PROJECTS
    // -----------------------------------------------------------------------
    case 'project.create': {
      if (!isDmLead(actor)) forbid('Only the Lead Marketer can create projects.');
      const input = command.input;
      const name = cleanText(input.name, 'Project name', 120, true);
      const description = cleanText(input.description, 'Description', 5000);
      const start_date = cleanDate(input.start_date, 'Start date');
      const due_date = cleanDate(input.due_date, 'Deadline');
      assertDateOrder(start_date, due_date);
      const status = oneOf(input.status ?? 'planning', DM_PROJECT_STATUSES, 'Project status');
      const priority = oneOf(input.priority ?? 'medium', DM_PRIORITIES, 'Priority');

      const existingKeys = new Set(state.projects.map((p) => p.key));
      let key: string;
      if (input.key && input.key.trim()) {
        key = input.key.trim().toUpperCase();
        if (!/^[A-Z][A-Z0-9]{1,5}$/.test(key)) invalid('Project key must be 2–6 letters/digits starting with a letter.');
        if (existingKeys.has(key)) throw new DmError('CONFLICT', `Project key "${key}" is already used.`);
      } else {
        const base = deriveProjectKey(name);
        key = base;
        let n = 2;
        while (existingKeys.has(key)) key = `${base}${n++}`;
      }

      const owner_id = input.owner_id ? requireMember(members, input.owner_id, 'Project owner').id : actor.id;
      const memberIds = new Set<string>();
      for (const id of input.member_ids ?? []) memberIds.add(requireMember(members, id, 'Team member').id);
      if (members.has(owner_id)) memberIds.add(owner_id);

      const project: DmProject = {
        id: ctx.newId(),
        key,
        name,
        description,
        owner_id,
        member_ids: [...memberIds],
        status,
        priority,
        start_date,
        due_date,
        task_seq: 0,
        created_by: actor.id,
        created_at: ctx.now,
        updated_at: ctx.now,
      };
      cb.put('projects', project);
      log('project', project.id, project.id, 'project.created', `created project "${name}"`, {
        owner_id,
        member_ids: project.member_ids,
      });
      return { changes: cb.changes, record: project };
    }

    case 'project.update': {
      const project = getProject(command.id);
      if (!canManageProject(actor, project)) forbid('Only the Lead Marketer or project owner can edit this project.');
      const patch = command.patch;
      const lead = isDmLead(actor);
      const next: DmProject = { ...project };
      const notes: string[] = [];

      if (patch.key !== undefined && patch.key.trim().toUpperCase() !== project.key) {
        invalid('Project key cannot be changed after creation (it is used in task identifiers).');
      }
      if (patch.name !== undefined) next.name = cleanText(patch.name, 'Project name', 120, true);
      if (patch.description !== undefined) next.description = cleanText(patch.description, 'Description', 5000);
      if (patch.status !== undefined) {
        next.status = oneOf(patch.status, DM_PROJECT_STATUSES, 'Project status');
        if (next.status !== project.status) {
          notes.push(`status ${DM_PROJECT_STATUS_LABELS[project.status]} → ${DM_PROJECT_STATUS_LABELS[next.status]}`);
        }
      }
      if (patch.priority !== undefined) {
        next.priority = oneOf(patch.priority, DM_PRIORITIES, 'Priority');
        if (next.priority !== project.priority) notes.push(`priority → ${DM_PRIORITY_LABELS[next.priority]}`);
      }
      if (patch.start_date !== undefined) next.start_date = cleanDate(patch.start_date, 'Start date');
      if (patch.due_date !== undefined) {
        next.due_date = cleanDate(patch.due_date, 'Deadline');
        if (next.due_date !== project.due_date) notes.push(`deadline → ${next.due_date ?? 'none'}`);
      }
      assertDateOrder(next.start_date, next.due_date);

      if (patch.owner_id !== undefined && patch.owner_id !== project.owner_id) {
        if (!lead) forbid('Only the Lead Marketer can change project ownership.');
        next.owner_id = patch.owner_id ? requireMember(members, patch.owner_id, 'Project owner').id : null;
        notes.push(`owner → ${nameOf(members, next.owner_id)}`);
      }

      if (patch.member_ids !== undefined) {
        const requested = new Set<string>();
        for (const id of patch.member_ids) requested.add(requireMember(members, id, 'Team member').id);
        if (next.owner_id && members.has(next.owner_id)) requested.add(next.owner_id);
        const before = new Set(project.member_ids);
        const added = [...requested].filter((id) => !before.has(id));
        const removed = [...before].filter((id) => !requested.has(id));
        if ((added.length || removed.length) && !lead) {
          forbid('Only the Lead Marketer can assign or remove project team members.');
        }
        for (const id of removed) {
          const open = state.tasks.some(
            (t) => t.project_id === project.id && t.assignee_id === id && t.status !== 'completed'
          );
          if (open) {
            invalid(`${nameOf(members, id)} still has open tasks in this project. Reassign them first.`);
          }
        }
        next.member_ids = [...requested];
        if (added.length) {
          log('project', project.id, project.id, 'project.members_added',
            `added ${added.map((id) => nameOf(members, id)).join(', ')} to the team`, { added });
        }
        if (removed.length) {
          log('project', project.id, project.id, 'project.members_removed',
            `removed ${removed.map((id) => nameOf(members, id)).join(', ')} from the team`, { removed });
        }
      }

      next.updated_at = ctx.now;
      cb.put('projects', next);
      log('project', project.id, project.id, 'project.updated',
        notes.length ? `updated project: ${notes.join('; ')}` : 'updated project details');
      return { changes: cb.changes, record: next };
    }

    case 'project.delete': {
      const project = getProject(command.id);
      if (!isDmLead(actor)) forbid('Only the Lead Marketer can delete projects.');
      if (state.tasks.some((t) => t.project_id === project.id)) {
        invalid('This project still has tasks. Delete or move them first, or set the project to Cancelled.');
      }
      cb.drop('projects', project.id);
      for (const a of state.activities) if (a.project_id === project.id) cb.drop('activities', a.id);
      return { changes: cb.changes, record: null };
    }

    // -----------------------------------------------------------------------
    // TASKS
    // -----------------------------------------------------------------------
    case 'task.create': {
      const input = command.input;
      const project = getProject(input.project_id);
      if (!canManageProject(actor, project)) forbid('Only the Lead Marketer or project owner can create tasks.');
      if (project.status === 'cancelled' || project.status === 'completed') {
        invalid(`Cannot add tasks to a ${DM_PROJECT_STATUS_LABELS[project.status].toLowerCase()} project.`);
      }
      const title = cleanText(input.title, 'Task title', 200, true);
      const description = cleanText(input.description, 'Description', 10000);
      const priority = oneOf(input.priority ?? 'medium', DM_PRIORITIES, 'Priority');
      const start_date = cleanDate(input.start_date, 'Start date');
      const due_date = cleanDate(input.due_date, 'Due date');
      assertDateOrder(start_date, due_date);

      let nextProject: DmProject = { ...project };
      let assignee_id: string | null = null;
      if (input.assignee_id) {
        assignee_id = requireMember(members, input.assignee_id, 'Assignee').id;
        if (!nextProject.member_ids.includes(assignee_id)) {
          if (!isDmLead(actor)) invalid('Assignee must be a member of this project team.');
          nextProject = { ...nextProject, member_ids: [...nextProject.member_ids, assignee_id] };
          log('project', project.id, project.id, 'project.members_added',
            `added ${nameOf(members, assignee_id)} to the team`, { added: [assignee_id] });
        }
      }
      const status = oneOf(input.status ?? (assignee_id ? 'todo' : 'backlog'), ['backlog', 'todo'] as const, 'Initial status');

      const seq = (nextProject.task_seq || 0) + 1;
      nextProject = { ...nextProject, task_seq: seq, updated_at: ctx.now };
      const task: DmTask = {
        id: ctx.newId(),
        key: `${project.key}-${seq}`,
        project_id: project.id,
        title,
        description,
        assignee_id,
        created_by: actor.id,
        priority,
        status,
        progress: 0,
        start_date,
        due_date,
        attachments: [],
        submitted_at: null,
        completed_at: null,
        reviewed_by: null,
        review_note: null,
        created_at: ctx.now,
        updated_at: ctx.now,
      };
      cb.put('projects', nextProject);
      cb.put('tasks', task);
      log('task', task.id, project.id, 'task.created', `created ${task.key} "${title}"`, { assignee_id, priority, due_date });
      if (assignee_id) {
        log('task', task.id, project.id, 'task.assigned', `assigned ${task.key} to ${nameOf(members, assignee_id)}`, {
          from: null,
          to: assignee_id,
        });
      }
      return { changes: cb.changes, record: task };
    }

    case 'task.update': {
      const { task, project } = getTask(command.id);
      const manager = project ? canManageProject(actor, project) : isDmLead(actor);
      const isAssignee = task.assignee_id === actor.id;
      const patch = command.patch;
      const next: DmTask = { ...task };
      const managerFields: Array<keyof TaskPatch> = ['title', 'description', 'assignee_id', 'priority', 'start_date', 'due_date'];
      const touchesManagerFields = managerFields.some(
        (f) => patch[f] !== undefined && patch[f] !== task[f]
      );
      if (touchesManagerFields && !manager) {
        forbid('Only the Lead Marketer or project owner can change task details, assignment, priority or deadlines.');
      }
      if (patch.progress !== undefined && !manager && !isAssignee) {
        forbid('Only the assignee can update task progress.');
      }
      if (!touchesManagerFields && patch.progress === undefined) return { changes: cb.changes, record: task };

      if (patch.title !== undefined) next.title = cleanText(patch.title, 'Task title', 200, true);
      if (patch.description !== undefined) next.description = cleanText(patch.description, 'Description', 10000);
      if (patch.priority !== undefined && patch.priority !== task.priority) {
        next.priority = oneOf(patch.priority, DM_PRIORITIES, 'Priority');
        log('task', task.id, task.project_id, 'task.priority_changed',
          `changed ${task.key} priority ${DM_PRIORITY_LABELS[task.priority]} → ${DM_PRIORITY_LABELS[next.priority]}`,
          { from: task.priority, to: next.priority });
      }
      if (patch.start_date !== undefined) next.start_date = cleanDate(patch.start_date, 'Start date');
      if (patch.due_date !== undefined && patch.due_date !== task.due_date) {
        next.due_date = cleanDate(patch.due_date, 'Due date');
        log('task', task.id, task.project_id, 'task.deadline_changed',
          `changed ${task.key} deadline ${task.due_date ?? 'none'} → ${next.due_date ?? 'none'}`,
          { from: task.due_date, to: next.due_date });
      }
      assertDateOrder(next.start_date, next.due_date);

      if (patch.assignee_id !== undefined && patch.assignee_id !== task.assignee_id) {
        const to = patch.assignee_id ? requireMember(members, patch.assignee_id, 'Assignee').id : null;
        if (to && project && !project.member_ids.includes(to)) {
          if (!isDmLead(actor)) invalid('Assignee must be a member of this project team.');
          cb.put('projects', { ...project, member_ids: [...project.member_ids, to], updated_at: ctx.now });
          log('project', project.id, project.id, 'project.members_added',
            `added ${nameOf(members, to)} to the team`, { added: [to] });
        }
        next.assignee_id = to;
        if (to && next.status === 'backlog') next.status = 'todo';
        log('task', task.id, task.project_id, task.assignee_id ? 'task.reassigned' : 'task.assigned',
          to
            ? `${task.assignee_id ? 'reassigned' : 'assigned'} ${task.key} to ${nameOf(members, to)}`
            : `unassigned ${task.key} from ${nameOf(members, task.assignee_id)}`,
          { from: task.assignee_id, to });
      }

      if (patch.progress !== undefined) {
        const progress = Math.round(Number(patch.progress));
        if (!Number.isFinite(progress) || progress < 0 || progress > 100) invalid('Progress must be between 0 and 100.');
        if (progress !== task.progress) {
          next.progress = progress;
          log('task', task.id, task.project_id, 'task.progress_updated',
            `updated ${task.key} progress ${task.progress}% → ${progress}%`, { from: task.progress, to: progress });
        }
      }

      if (patch.title !== undefined || patch.description !== undefined) {
        if (next.title !== task.title || next.description !== task.description) {
          log('task', task.id, task.project_id, 'task.edited', `edited ${task.key} details`);
        }
      }
      next.updated_at = ctx.now;
      cb.put('tasks', next);
      return { changes: cb.changes, record: next };
    }

    case 'task.move': {
      const { task, project } = getTask(command.id);
      const to = oneOf(command.status, DM_TASK_STATUSES, 'Task status');
      if (to === task.status) return { changes: cb.changes, record: task };
      const allowed = allowedTaskTransitions(actor, task, project);
      if (!allowed.includes(to)) {
        forbid(
          `You cannot move ${task.key} from ${DM_TASK_STATUS_LABELS[task.status]} to ${DM_TASK_STATUS_LABELS[to]}.` +
            (to === 'completed' || to === 'changes_requested' ? ' Review decisions are made by the Lead Marketer.' : '')
        );
      }
      if (to !== 'backlog' && to !== 'todo' && !task.assignee_id) {
        invalid('Assign the task to a team member before starting it.');
      }
      const next: DmTask = { ...task, status: to, updated_at: ctx.now };
      if (to === 'in_review') next.submitted_at = ctx.now;
      if (to === 'completed') {
        next.completed_at = ctx.now;
        next.reviewed_by = actor.id;
        next.progress = 100;
      } else if (task.status === 'completed') {
        next.completed_at = null;
      }
      const note = cleanText(command.note, 'Note', 5000);
      if (to === 'changes_requested') {
        next.reviewed_by = actor.id;
        if (note) next.review_note = note;
      }
      cb.put('tasks', next);
      log('task', task.id, task.project_id, 'task.status_changed',
        `moved ${task.key} ${DM_TASK_STATUS_LABELS[task.status]} → ${DM_TASK_STATUS_LABELS[to]}`,
        { from: task.status, to });
      if (note) comment('task', task.id, note, to === 'in_review' ? 'progress' : 'comment');
      return { changes: cb.changes, record: next };
    }

    case 'task.review': {
      const { task, project } = getTask(command.id);
      if (!project || !canManageProject(actor, project)) {
        forbid('Only the Lead Marketer or project owner can review submitted work.');
      }
      if (task.status !== 'in_review') invalid('Only tasks that are In Review can be approved or sent back.');
      const note = cleanText(command.note, 'Review note', 5000, command.decision === 'request_changes');
      const approve = command.decision === 'approve';
      const next: DmTask = {
        ...task,
        status: approve ? 'completed' : 'changes_requested',
        reviewed_by: actor.id,
        review_note: note || null,
        completed_at: approve ? ctx.now : null,
        progress: approve ? 100 : task.progress,
        updated_at: ctx.now,
      };
      cb.put('tasks', next);
      log('task', task.id, task.project_id, approve ? 'task.approved' : 'task.changes_requested',
        approve ? `approved ${task.key}` : `requested changes on ${task.key}`,
        { decision: command.decision, note: note || null });
      comment('task', task.id, `${approve ? 'Approved' : 'Changes requested'}${note ? `: ${note}` : ''}`, 'review');
      return { changes: cb.changes, record: next };
    }

    case 'task.delete': {
      const { task, project } = getTask(command.id);
      if (!project || !canManageProject(actor, project)) forbid('Only the Lead Marketer or project owner can delete tasks.');
      cb.drop('tasks', task.id);
      for (const c of state.comments) if (c.entity_type === 'task' && c.entity_id === task.id) cb.drop('comments', c.id);
      for (const a of state.activities) if (a.entity_type === 'task' && a.entity_id === task.id) cb.drop('activities', a.id);
      log('project', task.project_id, task.project_id, 'task.deleted', `deleted ${task.key} "${task.title}"`);
      return { changes: cb.changes, record: null };
    }

    case 'task.attach': {
      const { task, project } = getTask(command.id);
      const manager = project ? canManageProject(actor, project) : false;
      if (!manager && task.assignee_id !== actor.id) forbid('Only the assignee or project managers can attach files.');
      if (task.attachments.length >= 20) invalid('A task can have at most 20 attachments.');
      const name = cleanText(command.attachment.name, 'File name', 200, true);
      const url = cleanUrl(command.attachment.url, 'Attachment') as string;
      if (!url) invalid('Attachment URL is required.');
      const attachment: DmAttachment = {
        id: ctx.newId(),
        name,
        url,
        content_type: command.attachment.content_type ?? null,
        uploaded_by: actor.id,
        uploaded_at: ctx.now,
      };
      const next: DmTask = { ...task, attachments: [...task.attachments, attachment], updated_at: ctx.now };
      cb.put('tasks', next);
      log('task', task.id, task.project_id, 'task.attachment_added', `attached "${name}" to ${task.key}`);
      return { changes: cb.changes, record: next };
    }

    case 'task.detach': {
      const { task, project } = getTask(command.id);
      const att = task.attachments.find((a) => a.id === command.attachmentId);
      if (!att) notFound('Attachment not found.');
      const manager = project ? canManageProject(actor, project) : false;
      if (!manager && att!.uploaded_by !== actor.id) forbid('You can only remove attachments you uploaded.');
      const next: DmTask = {
        ...task,
        attachments: task.attachments.filter((a) => a.id !== command.attachmentId),
        updated_at: ctx.now,
      };
      cb.put('tasks', next);
      log('task', task.id, task.project_id, 'task.attachment_removed', `removed "${att!.name}" from ${task.key}`);
      return { changes: cb.changes, record: next };
    }

    // -----------------------------------------------------------------------
    // COMMENTS
    // -----------------------------------------------------------------------
    case 'comment.add': {
      const body = cleanText(command.body, 'Comment', 5000, true);
      let projectId: string | null = null;
      let label = '';
      let kind: DmComment['kind'] = command.kind === 'progress' ? 'progress' : 'comment';
      if (command.entity_type === 'task') {
        const { task } = getTask(command.entity_id);
        projectId = task.project_id;
        label = task.key;
        if (kind === 'progress' && task.assignee_id !== actor.id) kind = 'comment';
      } else if (command.entity_type === 'content') {
        const content = getContent(command.entity_id);
        projectId = content.project_id;
        label = `"${content.title}"`;
      } else {
        invalid('Comments can only be added to tasks or content.');
      }
      const row = comment(command.entity_type, command.entity_id, body, kind);
      log(command.entity_type, command.entity_id, projectId,
        kind === 'progress' ? 'progress.updated' : 'comment.added',
        kind === 'progress' ? `posted a progress update on ${label}` : `commented on ${label}`);
      return { changes: cb.changes, record: row };
    }

    // -----------------------------------------------------------------------
    // SOCIAL MEDIA CONTENT
    // -----------------------------------------------------------------------
    case 'content.create': {
      const input = command.input;
      const lead = isDmLead(actor);
      const title = cleanText(input.title, 'Title / topic', 200, true);
      const brands = normalizeBrands(input.brands, input.brand);
      const brand = brands[0];
      const platforms = normalizePlatforms(input.platforms, input.platform);
      const platform = platforms[0];
      const caption = cleanText(input.caption, 'Caption', 5000);
      const hashtags = normalizeHashtags(input.hashtags);
      const asset_url = cleanUrl(input.asset_url, 'Creative asset');
      const asset_name = asset_url ? cleanText(input.asset_name, 'Asset name', 200) || 'creative' : null;
      const planned_publish_at = cleanDateTime(input.planned_publish_at, 'Planned publishing date');
      const status = oneOf(input.status ?? 'idea', ['idea', 'planned'] as const, 'Initial status');

      let project_id: string | null = null;
      if (input.project_id) project_id = getProject(input.project_id).id;

      let creator_id: string | null = actor.id;
      if (input.creator_id !== undefined && input.creator_id !== actor.id) {
        if (!lead) forbid('Only the Lead Marketer can assign content to other creators.');
        creator_id = input.creator_id ? requireMember(members, input.creator_id, 'Content creator').id : null;
      }
      let reviewer_id: string | null =
        directory.find((m) => m.org_role === 'team_lead' && m.department_code === 'marketing')?.id ?? null;
      if (input.reviewer_id !== undefined) {
        if (!lead && input.reviewer_id !== reviewer_id) forbid('Only the Lead Marketer can choose the reviewer.');
        reviewer_id = input.reviewer_id ? requireMember(members, input.reviewer_id, 'Reviewer').id : null;
      }
      if (creator_id && reviewer_id && creator_id === reviewer_id && !lead) {
        invalid('Creator and reviewer must be different people.');
      }

      const content: SocialContent = {
        id: ctx.newId(),
        title,
        brand,
        brands,
        platform,
        platforms,
        caption,
        hashtags,
        asset_url,
        asset_name,
        project_id,
        creator_id,
        reviewer_id,
        planned_publish_at,
        status,
        approved_by: null,
        approved_at: null,
        review_note: null,
        published_at: null,
        published_url: null,
        ai_status: null,
        ai_generation_id: null,
        created_by: actor.id,
        created_at: ctx.now,
        updated_at: ctx.now,
      };
      cb.put('contents', content);
      log('content', content.id, project_id, 'content.created', `created ${platforms.map(SOCIAL_PLATFORM_NAME).join(' + ')} content "${title}"`, {
        creator_id,
        reviewer_id,
      });
      return { changes: cb.changes, record: content };
    }

    case 'content.update': {
      const content = getContent(command.id);
      const lead = isDmLead(actor);
      if (isAiGenerating(content)) invalid(aiBlockReason(content));
      if (!canEditContentBody(actor, content)) {
        forbid(
          CONTENT_EDITABLE_STATUSES.includes(content.status)
            ? 'Only the content creator or the Lead Marketer can edit this content.'
            : `Content in ${SOCIAL_CONTENT_STATUS_LABELS[content.status]} is locked. Ask the Lead Marketer to reopen it.`
        );
      }
      const patch = command.patch;
      const next: SocialContent = { ...content };
      if (patch.title !== undefined) next.title = cleanText(patch.title, 'Title / topic', 200, true);
      if (patch.brands !== undefined || patch.brand !== undefined) {
        next.brands = normalizeBrands(patch.brands, patch.brand ?? content.brand);
        next.brand = next.brands[0];
      }
      if (patch.platforms !== undefined || patch.platform !== undefined) {
        next.platforms = normalizePlatforms(patch.platforms, patch.platform ?? content.platform);
        next.platform = next.platforms[0];
      }
      if (patch.caption !== undefined) next.caption = cleanText(patch.caption, 'Caption', 5000);
      if (patch.hashtags !== undefined) next.hashtags = normalizeHashtags(patch.hashtags);
      if (patch.asset_url !== undefined) {
        next.asset_url = cleanUrl(patch.asset_url, 'Creative asset');
        next.asset_name = next.asset_url ? cleanText(patch.asset_name, 'Asset name', 200) || content.asset_name || 'creative' : null;
        if (next.asset_url !== content.asset_url) {
          log('content', content.id, content.project_id, 'content.asset_updated',
            next.asset_url ? `uploaded a new creative for "${next.title}"` : `removed the creative from "${next.title}"`);
        }
      }
      if (patch.planned_publish_at !== undefined) {
        next.planned_publish_at = cleanDateTime(patch.planned_publish_at, 'Planned publishing date');
        if (next.planned_publish_at !== content.planned_publish_at) {
          log('content', content.id, content.project_id, 'content.schedule_changed',
            `changed planned publishing date of "${next.title}"`, { from: content.planned_publish_at, to: next.planned_publish_at });
        }
      }
      if (patch.project_id !== undefined && patch.project_id !== content.project_id) {
        next.project_id = patch.project_id ? getProject(patch.project_id).id : null;
      }
      if (patch.creator_id !== undefined && patch.creator_id !== content.creator_id) {
        if (!lead) forbid('Only the Lead Marketer can reassign the content creator.');
        next.creator_id = patch.creator_id ? requireMember(members, patch.creator_id, 'Content creator').id : null;
        log('content', content.id, next.project_id, 'content.assigned',
          `assigned "${next.title}" to ${nameOf(members, next.creator_id)}`, { from: content.creator_id, to: next.creator_id });
      }
      if (patch.reviewer_id !== undefined && patch.reviewer_id !== content.reviewer_id) {
        if (!lead) forbid('Only the Lead Marketer can change the reviewer.');
        next.reviewer_id = patch.reviewer_id ? requireMember(members, patch.reviewer_id, 'Reviewer').id : null;
        log('content', content.id, next.project_id, 'content.reviewer_changed',
          `set ${nameOf(members, next.reviewer_id)} as reviewer of "${next.title}"`, { from: content.reviewer_id, to: next.reviewer_id });
      }
      if (
        content.ai_status === 'ai_approved' &&
        (next.caption !== content.caption ||
          next.hashtags.join(' ') !== content.hashtags.join(' ') ||
          next.asset_url !== content.asset_url ||
          next.brands.join('|') !== (content.brands ?? [content.brand]).join('|') ||
          next.platforms.join('|') !== (content.platforms ?? [content.platform]).join('|'))
      ) {
        // Same rule as the 032 guard trigger: the AI approval no longer covers this text.
        next.ai_status = 'stale';
        log('content', content.id, next.project_id, 'content.ai_stale',
          `edited the AI-approved draft "${next.title}" — it must be generated again before review`);
      }
      next.updated_at = ctx.now;
      cb.put('contents', next);
      log('content', content.id, next.project_id, 'content.updated', `updated "${next.title}"`);
      return { changes: cb.changes, record: next };
    }

    case 'content.move': {
      const content = getContent(command.id);
      const to = oneOf(command.status, SOCIAL_CONTENT_STATUSES, 'Content status');
      if (to === content.status) return { changes: cb.changes, record: content };
      if (SERVER_ONLY_CONTENT_STATUSES.includes(to)) {
        invalid(`${SOCIAL_CONTENT_STATUS_LABELS[to]} is set by the publishing service from a verified platform response.`);
      }
      if (isContentInFlight(content)) {
        invalid('This post is being published right now. Wait for the result before changing it.');
      }
      if (isAiGenerating(content) || (isAiBlocked(content) && AI_GATED_STATUSES.includes(to))) {
        invalid(aiBlockReason(content));
      }
      if (!allowedContentTransitions(actor, content).includes(to)) {
        forbid(
          `You cannot move this content from ${SOCIAL_CONTENT_STATUS_LABELS[content.status]} to ${SOCIAL_CONTENT_STATUS_LABELS[to]}.`
        );
      }
      if (to === 'internal_review' && !content.caption.trim() && !content.asset_url) {
        invalid('Add a caption or creative asset before submitting for review.');
      }
      if (to === 'scheduled' && !content.planned_publish_at) {
        invalid('Set a planned publishing date before scheduling.');
      }
      if ((to === 'scheduled' || to === 'published') && !content.approved_at && !isDmLead(actor)) {
        invalid('Content must be approved before it is scheduled or published.');
      }
      const note = cleanText(command.note, 'Note', 5000, to === 'changes_requested' || to === 'rejected');
      const next: SocialContent = { ...content, status: to, updated_at: ctx.now };
      if (to === 'approved' && !content.approved_at) {
        next.approved_by = actor.id;
        next.approved_at = ctx.now;
      }
      if (to === 'changes_requested' || to === 'rejected') {
        next.review_note = note || null;
        next.approved_by = null;
        next.approved_at = null;
      }
      if (to === 'published') {
        next.published_at = ctx.now;
        next.published_url = cleanUrl(command.published_url, 'Published post URL');
      } else if (content.status === 'published' && !(state.publish_targets ?? []).some((t) => t.content_id === content.id && t.status === 'published')) {
        // A manual record can be undone; verified automation results stay.
        next.published_at = null;
        next.published_url = null;
      }
      cb.put('contents', next);
      log('content', content.id, content.project_id, 'content.status_changed',
        to === 'published'
          ? `marked "${content.title}" as published (recorded manually — no platform API call)`
          : `moved "${content.title}" ${SOCIAL_CONTENT_STATUS_LABELS[content.status]} → ${SOCIAL_CONTENT_STATUS_LABELS[to]}`,
        { from: content.status, to, published_url: next.published_url });
      if (note) comment('content', content.id, note, to === 'changes_requested' || to === 'rejected' ? 'review' : 'comment');
      return { changes: cb.changes, record: next };
    }

    case 'content.review': {
      const content = getContent(command.id);
      if (!canReviewContent(actor, content)) forbid('Only the assigned reviewer or the Lead Marketer can review content.');
      if (content.status !== 'internal_review') invalid('Only content Pending Approval can be approved, sent back or rejected.');
      const decision = oneOf(command.decision, ['approve', 'request_changes', 'reject'] as const, 'Review decision');
      const approve = decision === 'approve';
      if (approve && isAiBlocked(content)) invalid(aiBlockReason(content));
      const reject = decision === 'reject';
      const note = cleanText(command.note, 'Review note', 5000, !approve);
      const next: SocialContent = {
        ...content,
        status: approve ? 'approved' : reject ? 'rejected' : 'changes_requested',
        approved_by: approve ? actor.id : null,
        approved_at: approve ? ctx.now : null,
        review_note: note || null,
        updated_at: ctx.now,
      };
      cb.put('contents', next);
      log('content', content.id, content.project_id, approve ? 'content.approved' : reject ? 'content.rejected' : 'content.changes_requested',
        approve ? `approved "${content.title}"` : reject ? `rejected "${content.title}"` : `requested changes on "${content.title}"`,
        { decision, note: note || null });
      comment('content', content.id, `${approve ? 'Approved' : reject ? 'Rejected' : 'Changes requested'}${note ? `: ${note}` : ''}`, 'review');
      return { changes: cb.changes, record: next };
    }

    case 'content.delete': {
      const content = getContent(command.id);
      const ownEarly =
        content.created_by === actor.id && (content.status === 'idea' || content.status === 'planned');
      if (!isDmLead(actor) && !ownEarly) {
        forbid('Only the Lead Marketer can delete content (creators may delete their own ideas/plans).');
      }
      if (isContentInFlight(content)) invalid('This post is being published right now. Wait for the result before deleting it.');
      if (isAiGenerating(content)) invalid('AI generation is in progress for this content. Wait for the result before deleting it.');
      cb.drop('contents', content.id);
      for (const t of state.publish_targets ?? []) if (t.content_id === content.id) cb.drop('publish_targets', t.id);
      for (const g of state.ai_generations ?? []) if (g.content_id === content.id) cb.drop('ai_generations', g.id);
      for (const c of state.comments) if (c.entity_type === 'content' && c.entity_id === content.id) cb.drop('comments', c.id);
      for (const a of state.activities) if (a.entity_type === 'content' && a.entity_id === content.id) cb.drop('activities', a.id);
      return { changes: cb.changes, record: null };
    }

    // -----------------------------------------------------------------------
    // EMPLOYEE HANDOVER
    // -----------------------------------------------------------------------
    case 'handover.reassign': {
      if (!isDmLead(actor)) forbid('Only the Lead Marketer or an Administrator can hand over work.');
      const fromId = command.from_user_id;
      if (!fromId) invalid('The departing team member is required.');
      if (!command.items.length) invalid('Choose at least one item to hand over.');
      const fromName = nameOf(members, fromId);
      const nextProjects = new Map<string, DmProject>();
      const projectOf = (id: string): DmProject => {
        const current = nextProjects.get(id) ?? projectById.get(id);
        if (!current) notFound('Project not found.');
        return current as DmProject;
      };
      const stale = (what: string) =>
        invalid(`${what} no longer belongs to ${fromName}. Refresh the handover summary and try again.`);

      // Projects first, so a receiver joins the team before taking over its tasks.
      const ordered = [...command.items].sort(
        (a, b) => Number(a.table !== 'projects') - Number(b.table !== 'projects')
      );
      const touchedProjects = new Set<string>();
      for (const item of ordered) {
        const to = requireMember(members, item.to_user_id, 'Receiver');
        if (to.id === fromId) invalid('Work must be handed to a different team member.');

        if (item.table === 'projects') {
          const project = { ...projectOf(item.id) };
          const isOwner = project.owner_id === fromId;
          const isMember = project.member_ids.includes(fromId);
          if (!isOwner && !isMember) stale(`Project "${project.name}"`);
          if (isOwner) project.owner_id = to.id;
          const ids = new Set(project.member_ids);
          if (!item.keep_from_member) ids.delete(fromId);
          ids.add(to.id);
          project.member_ids = [...ids];
          project.updated_at = ctx.now;
          nextProjects.set(project.id, project);
          touchedProjects.add(project.id);
          log('project', project.id, project.id, 'project.handover',
            `handed ${isOwner ? 'ownership and ' : ''}${fromName}'s place on the team to ${to.full_name}`,
            { from: fromId, to: to.id });
        } else if (item.table === 'tasks') {
          const task = state.tasks.find((t) => t.id === item.id);
          if (!task) notFound('Task not found.');
          if ((task as DmTask).assignee_id !== fromId) stale(`Task ${(task as DmTask).key}`);
          const project = { ...projectOf((task as DmTask).project_id) };
          if (!project.member_ids.includes(to.id)) {
            project.member_ids = [...project.member_ids, to.id];
            project.updated_at = ctx.now;
            nextProjects.set(project.id, project);
            touchedProjects.add(project.id);
          }
          cb.put('tasks', { ...(task as DmTask), assignee_id: to.id, updated_at: ctx.now });
          log('task', (task as DmTask).id, project.id, 'task.handover',
            `reassigned from ${fromName} to ${to.full_name} (handover)`, { from: fromId, to: to.id });
        } else {
          const content = state.contents.find((c) => c.id === item.id);
          if (!content) notFound('Content item not found.');
          if ((content as SocialContent).creator_id !== fromId) stale(`"${(content as SocialContent).title}"`);
          cb.put('contents', { ...(content as SocialContent), creator_id: to.id, updated_at: ctx.now });
          log('content', (content as SocialContent).id, (content as SocialContent).project_id ?? null,
            'content.handover', `creator changed from ${fromName} to ${to.full_name} (handover)`,
            { from: fromId, to: to.id });
        }
      }
      for (const id of touchedProjects) cb.put('projects', nextProjects.get(id) as DmProject);
      return { changes: cb.changes, record: null };
    }

    default: {
      const unknown = command as { type?: string };
      return invalid(`Unknown command "${String(unknown.type)}".`);
    }
  }
}

function SOCIAL_PLATFORM_NAME(platform: SocialPlatform): string {
  return platform === 'x' ? 'X' : platform.charAt(0).toUpperCase() + platform.slice(1);
}

// ---------------------------------------------------------------------------
// State helpers
// ---------------------------------------------------------------------------

export function createEmptyDmState(): DmState {
  return { projects: [], tasks: [], comments: [], activities: [], contents: [], publish_targets: [], ai_generations: [] };
}

/** Fills multi-brand / multi-platform fields for rows saved before they existed. */
export function normalizeContentRow(c: SocialContent): SocialContent {
  const brands = Array.isArray(c.brands) && c.brands.length ? c.brands : [c.brand];
  const platforms = Array.isArray(c.platforms) && c.platforms.length ? c.platforms : [c.platform];
  return { ...c, brands, platforms, brand: brands[0], platform: platforms[0] };
}

export function normalizeDmState(raw: Partial<DmState> | null | undefined): DmState {
  return {
    projects: Array.isArray(raw?.projects) ? raw!.projects : [],
    tasks: Array.isArray(raw?.tasks) ? raw!.tasks.map((t) => ({ ...t, attachments: t.attachments ?? [] })) : [],
    comments: Array.isArray(raw?.comments) ? raw!.comments : [],
    activities: Array.isArray(raw?.activities) ? raw!.activities : [],
    contents: Array.isArray(raw?.contents) ? raw!.contents.map(normalizeContentRow) : [],
    publish_targets: Array.isArray(raw?.publish_targets) ? raw!.publish_targets : [],
    ai_generations: Array.isArray(raw?.ai_generations) ? raw!.ai_generations : [],
  };
}

/** Applies a changeset immutably. */
export function applyDmChanges(state: DmState, changes: DmChangeset): DmState {
  const next = normalizeDmState(state);
  (Object.keys(next) as DmTable[]).forEach((table) => {
    const removed = new Set(changes.remove[table] ?? []);
    const upserts = (changes.upsert[table] ?? []) as Array<{ id: string }>;
    const upsertIds = new Map(upserts.map((r) => [r.id, r]));
    const rows = (next[table] as Array<{ id: string }>)
      .filter((r) => !removed.has(r.id))
      .map((r) => upsertIds.get(r.id) ?? r);
    const existing = new Set(rows.map((r) => r.id));
    for (const r of upserts) if (!existing.has(r.id) && !removed.has(r.id)) rows.push(r);
    (next as unknown as Record<string, unknown>)[table] = rows;
  });
  return next;
}

/** Maps a CRM profile-like record to a public-safe directory entry, or null if not eligible. */
export function toDmMember(profile: Record<string, unknown>): DmMember | null {
  if (String(profile.status ?? 'active') !== 'active') return null;
  const dept = String(profile.department_code ?? profile.role ?? '').trim().toLowerCase();
  const department_code = dept === 'digital marketing' ? 'marketing' : dept;
  if (department_code !== 'marketing') return null;
  const orgRoleRaw = String(profile.org_role ?? 'employee');
  const org_role = orgRoleRaw === 'team_lead' || orgRoleRaw === 'admin' ? orgRoleRaw : 'employee';
  return {
    id: String(profile.id),
    full_name: String(profile.full_name ?? profile.email ?? 'Team member'),
    email: String(profile.email ?? ''),
    job_title: (profile.job_title as string | null | undefined) ?? null,
    org_role,
    department_code,
    avatar_url: (profile.avatar_url as string | null | undefined) ?? null,
  };
}

export const DM_LABELS = {
  priority: DM_PRIORITY_LABELS,
  projectStatus: DM_PROJECT_STATUS_LABELS,
  taskStatus: DM_TASK_STATUS_LABELS,
  contentStatus: SOCIAL_CONTENT_STATUS_LABELS,
};
