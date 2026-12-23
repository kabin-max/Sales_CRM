import { beforeEach, describe, expect, it } from 'vitest';
import {
  DmError,
  allowedTaskTransitions,
  applyDmChanges,
  createEmptyDmState,
  executeDmCommand,
  isTaskOverdue,
  normalizeHashtags,
  projectMemberContributions,
  projectProgress,
  selectVisibleState,
  toDmMember,
  type DmCommand,
} from '../marketing/dmDomain';
import { dmService, resetLocalDmState, __setDmServerUnavailableForTests } from '../marketing/dmService';
import { loadLocalDb, saveLocalDb, resetLocalDb } from '../crmStore';
import type { DmActor, DmMember, DmProject, DmState, DmTask, SocialContent } from '@/types/marketing';
import type { Profile } from '@/types/crm';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const LEAD: DmActor = { id: 'lead-1', email: 'lead@digosolution.com', fullName: 'Lena Lead', departmentCode: 'marketing', orgRole: 'team_lead' };
const EMP_A: DmActor = { id: 'emp-a', email: 'a@digosolution.com', fullName: 'Asha A', departmentCode: 'marketing', orgRole: 'employee' };
const EMP_B: DmActor = { id: 'emp-b', email: 'b@digosolution.com', fullName: 'Bibek B', departmentCode: 'marketing', orgRole: 'employee' };
const ADMIN: DmActor = { id: 'admin-1', email: 'admin@digosolution.com', fullName: 'Admin', departmentCode: 'admin', orgRole: 'admin' };
const SALES: DmActor = { id: 'sales-1', email: 's@digosolution.com', fullName: 'Sam Sales', departmentCode: 'sales', orgRole: 'employee' };
const SALES_LEAD: DmActor = { ...SALES, id: 'sales-lead', orgRole: 'team_lead' };

const member = (a: DmActor): DmMember => ({
  id: a.id,
  full_name: a.fullName,
  email: a.email,
  job_title: null,
  org_role: a.orgRole,
  department_code: 'marketing',
  avatar_url: null,
});
const MEMBERS: DmMember[] = [member(LEAD), member(EMP_A), member(EMP_B)];

let seq = 0;
let state: DmState;
const ctx = () => ({ now: new Date(Date.UTC(2026, 0, 1, 0, 0, seq)).toISOString(), newId: () => `id-${++seq}` });

function run<T>(actor: DmActor, command: DmCommand): T {
  const result = executeDmCommand(state, actor, MEMBERS, command, ctx());
  state = applyDmChanges(state, result.changes);
  return result.record as T;
}

function expectError(fn: () => unknown, code: DmError['code'], match?: RegExp) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(DmError);
    expect((err as DmError).code).toBe(code);
    if (match) expect((err as DmError).message).toMatch(match);
    return;
  }
  throw new Error(`Expected ${code} error`);
}

function makeProject(extra: Partial<Parameters<typeof run>[1]> = {}): DmProject {
  return run<DmProject>(LEAD, {
    type: 'project.create',
    input: { name: 'Spring SEO Campaign', member_ids: [EMP_A.id], due_date: '2026-03-31', start_date: '2026-01-05' },
    ...extra,
  } as DmCommand);
}

beforeEach(() => {
  seq = 0;
  state = createEmptyDmState();
});

// ---------------------------------------------------------------------------
// Projects & team management
// ---------------------------------------------------------------------------

describe('Digital Marketing projects', () => {
  it('lets the Lead Marketer create a project with owner, team and derived key', () => {
    const p = makeProject();
    expect(p.key).toBe('SSC');
    expect(p.owner_id).toBe(LEAD.id);
    expect(p.member_ids.sort()).toEqual([EMP_A.id, LEAD.id].sort());
    expect(state.activities.some((a) => a.action === 'project.created')).toBe(true);
  });

  it('rejects project creation by employees, other departments and other team leads', () => {
    for (const actor of [EMP_A, SALES_LEAD]) {
      expectError(() => run(actor, { type: 'project.create', input: { name: 'X' } }), 'FORBIDDEN');
    }
    expectError(() => run(SALES, { type: 'project.create', input: { name: 'X' } }), 'FORBIDDEN', /Marketing department/);
  });

  it('allows Admin full Lead Marketer rights', () => {
    const p = run<DmProject>(ADMIN, { type: 'project.create', input: { name: 'Admin Project', owner_id: LEAD.id } });
    expect(p.owner_id).toBe(LEAD.id);
  });

  it('validates assignments, dates and unique keys', () => {
    expectError(() => run(LEAD, { type: 'project.create', input: { name: 'X', member_ids: ['sales-1'] } }), 'VALIDATION', /Digital Marketing team member/);
    expectError(() => run(LEAD, { type: 'project.create', input: { name: 'X', start_date: '2026-02-01', due_date: '2026-01-01' } }), 'VALIDATION', /Deadline/);
    expectError(() => run(LEAD, { type: 'project.create', input: { name: '  ' } }), 'VALIDATION');
    run(LEAD, { type: 'project.create', input: { name: 'A', key: 'SEO' } });
    expectError(() => run(LEAD, { type: 'project.create', input: { name: 'B', key: 'SEO' } }), 'CONFLICT');
    const auto = run<DmProject>(LEAD, { type: 'project.create', input: { name: 'Spring SEO Campaign' } });
    const auto2 = run<DmProject>(LEAD, { type: 'project.create', input: { name: 'Spring SEO Campaign' } });
    expect(auto.key).not.toBe(auto2.key);
  });

  it('lets an owner edit their project but not ownership or team', () => {
    const p = run<DmProject>(LEAD, { type: 'project.create', input: { name: 'Owned', owner_id: EMP_A.id } });
    const updated = run<DmProject>(EMP_A, { type: 'project.update', id: p.id, patch: { status: 'active', description: 'Go' } });
    expect(updated.status).toBe('active');
    expectError(() => run(EMP_A, { type: 'project.update', id: p.id, patch: { member_ids: [EMP_A.id, EMP_B.id] } }), 'FORBIDDEN');
    expectError(() => run(EMP_A, { type: 'project.update', id: p.id, patch: { owner_id: EMP_B.id } }), 'FORBIDDEN');
    expectError(() => run(EMP_B, { type: 'project.update', id: p.id, patch: { status: 'active' } }), 'NOT_FOUND');
  });

  it('prevents removing a member who still has open tasks', () => {
    const p = makeProject();
    run(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'Write post', assignee_id: EMP_A.id } });
    expectError(
      () => run(LEAD, { type: 'project.update', id: p.id, patch: { member_ids: [LEAD.id] } }),
      'VALIDATION',
      /open tasks/
    );
  });

  it('refuses to delete projects that still have tasks', () => {
    const p = makeProject();
    run(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'T' } });
    expectError(() => run(LEAD, { type: 'project.delete', id: p.id }), 'VALIDATION');
    const empty = run<DmProject>(LEAD, { type: 'project.create', input: { name: 'Empty' } });
    run(LEAD, { type: 'project.delete', id: empty.id });
    expect(state.projects.find((x) => x.id === empty.id)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Tasks: Jira-like lifecycle
// ---------------------------------------------------------------------------

describe('Digital Marketing tasks', () => {
  it('creates sequential task keys and logs creation + assignment', () => {
    const p = makeProject();
    const t1 = run<DmTask>(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'One', assignee_id: EMP_A.id, priority: 'high', due_date: '2026-01-10' } });
    const t2 = run<DmTask>(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'Two' } });
    expect(t1.key).toBe(`${p.key}-1`);
    expect(t2.key).toBe(`${p.key}-2`);
    expect(t1.status).toBe('todo');
    expect(t2.status).toBe('backlog');
    const actions = state.activities.filter((a) => a.entity_id === t1.id).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['task.created', 'task.assigned']));
  });

  it('auto-adds a member to the team when the Lead assigns them; owners must pick team members', () => {
    const p = makeProject();
    const t = run<DmTask>(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'Video', assignee_id: EMP_B.id } });
    expect(state.projects.find((x) => x.id === p.id)!.member_ids).toContain(EMP_B.id);
    expect(t.assignee_id).toBe(EMP_B.id);

    const owned = run<DmProject>(LEAD, { type: 'project.create', input: { name: 'Owned', owner_id: EMP_A.id, member_ids: [] } });
    expectError(
      () => run(EMP_A, { type: 'task.create', input: { project_id: owned.id, title: 'X', assignee_id: EMP_B.id } }),
      'VALIDATION',
      /member of this project/
    );
    const ok = run<DmTask>(EMP_A, { type: 'task.create', input: { project_id: owned.id, title: 'Mine', assignee_id: EMP_A.id } });
    expect(ok.created_by).toBe(EMP_A.id);
  });

  it('blocks employees from creating tasks in projects they do not own', () => {
    const p = makeProject();
    expectError(() => run(EMP_A, { type: 'task.create', input: { project_id: p.id, title: 'X' } }), 'FORBIDDEN');
  });

  it('runs the full employee → review → approval lifecycle with persisted history', () => {
    const p = makeProject();
    const t = run<DmTask>(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'Blog draft', assignee_id: EMP_A.id } });

    expect(allowedTaskTransitions(EMP_A, t, p)).toEqual(['in_progress']);
    run(EMP_A, { type: 'task.move', id: t.id, status: 'in_progress' });
    run(EMP_A, { type: 'task.update', id: t.id, patch: { progress: 60 } });
    run(EMP_A, { type: 'comment.add', entity_type: 'task', entity_id: t.id, body: 'Outline done', kind: 'progress' });

    // Employees cannot approve their own work or skip review.
    expectError(() => run(EMP_A, { type: 'task.move', id: t.id, status: 'completed' }), 'FORBIDDEN', /Lead Marketer/);
    run(EMP_A, { type: 'task.move', id: t.id, status: 'in_review', note: 'Draft link: https://docs' });
    expect(state.tasks[0].submitted_at).toBeTruthy();
    expectError(() => run(EMP_A, { type: 'task.review', id: t.id, decision: 'approve' }), 'FORBIDDEN');

    // Request changes needs feedback.
    expectError(() => run(LEAD, { type: 'task.review', id: t.id, decision: 'request_changes', note: ' ' }), 'VALIDATION');
    run(LEAD, { type: 'task.review', id: t.id, decision: 'request_changes', note: 'Add CTA' });
    expect(state.tasks[0].status).toBe('changes_requested');
    expect(state.tasks[0].review_note).toBe('Add CTA');

    run(EMP_A, { type: 'task.move', id: t.id, status: 'in_review' });
    run(LEAD, { type: 'task.review', id: t.id, decision: 'approve', note: 'Great' });
    const done = state.tasks[0];
    expect(done.status).toBe('completed');
    expect(done.completed_at).toBeTruthy();
    expect(done.progress).toBe(100);
    expect(done.reviewed_by).toBe(LEAD.id);

    const actions = state.activities.filter((a) => a.entity_id === t.id).map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'task.status_changed',
        'task.progress_updated',
        'progress.updated',
        'task.changes_requested',
        'task.approved',
      ])
    );
    const kinds = state.comments.filter((c) => c.entity_id === t.id).map((c) => c.kind);
    expect(kinds).toEqual(expect.arrayContaining(['progress', 'review']));
  });

  it('prevents non-assignees from moving or progressing a task and employees from editing details', () => {
    const p = makeProject();
    run(LEAD, { type: 'project.update', id: p.id, patch: { member_ids: [EMP_A.id, EMP_B.id] } });
    const t = run<DmTask>(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'X', assignee_id: EMP_A.id } });
    expectError(() => run(EMP_B, { type: 'task.move', id: t.id, status: 'in_progress' }), 'FORBIDDEN');
    expectError(() => run(EMP_B, { type: 'task.update', id: t.id, patch: { progress: 10 } }), 'FORBIDDEN');
    expectError(() => run(EMP_A, { type: 'task.update', id: t.id, patch: { due_date: '2026-12-31' } }), 'FORBIDDEN');
    expectError(() => run(EMP_A, { type: 'task.update', id: t.id, patch: { assignee_id: EMP_B.id } }), 'FORBIDDEN');
    expectError(() => run(EMP_A, { type: 'task.delete', id: t.id }), 'FORBIDDEN');
    expectError(() => run(EMP_A, { type: 'task.update', id: t.id, patch: { progress: 120 } }), 'VALIDATION');
  });

  it('records reassignment, priority and deadline changes in history', () => {
    const p = makeProject();
    const t = run<DmTask>(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'X', assignee_id: EMP_A.id } });
    run(LEAD, { type: 'task.update', id: t.id, patch: { assignee_id: EMP_B.id, priority: 'critical', due_date: '2026-02-01' } });
    const actions = state.activities.filter((a) => a.entity_id === t.id).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['task.reassigned', 'task.priority_changed', 'task.deadline_changed']));
    expect(state.tasks[0].assignee_id).toBe(EMP_B.id);
  });

  it('requires an assignee before work starts and blocks tasks in cancelled projects', () => {
    const p = makeProject();
    const t = run<DmTask>(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'Unassigned' } });
    expectError(() => run(LEAD, { type: 'task.move', id: t.id, status: 'in_progress' }), 'VALIDATION');
    run(LEAD, { type: 'project.update', id: p.id, patch: { status: 'cancelled' } });
    expectError(() => run(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'Late' } }), 'VALIDATION');
  });

  it('computes project progress and overdue state', () => {
    const p = makeProject();
    const a = run<DmTask>(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'A', assignee_id: EMP_A.id, due_date: '2026-01-02' } });
    run<DmTask>(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'B', assignee_id: EMP_A.id } });
    run(LEAD, { type: 'task.move', id: a.id, status: 'completed' });
    expect(projectProgress(p.id, state.tasks)).toEqual({ total: 2, completed: 1, percent: 50 });
    const late = { ...state.tasks.find((t) => t.id === a.id)!, status: 'in_progress' as const };
    expect(isTaskOverdue(late, '2026-01-05')).toBe(true);
    expect(isTaskOverdue(state.tasks.find((t) => t.id === a.id)!, '2026-01-05')).toBe(false);
  });

  it('distributes task share and completed contribution percentages per employee', () => {
    const p = run<DmProject>(LEAD, { type: 'project.create', input: { name: 'Launch', member_ids: [EMP_A.id, EMP_B.id] } });
    const a1 = run<DmTask>(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'A1', assignee_id: EMP_A.id } });
    const a2 = run<DmTask>(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'A2', assignee_id: EMP_A.id } });
    const a3 = run<DmTask>(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'A3', assignee_id: EMP_A.id } });
    const b1 = run<DmTask>(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'B1', assignee_id: EMP_B.id } });
    run<DmTask>(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'Open unassigned' } });

    run(LEAD, { type: 'task.move', id: a1.id, status: 'completed' });
    run(LEAD, { type: 'task.move', id: a2.id, status: 'completed' });
    run(LEAD, { type: 'task.move', id: a3.id, status: 'in_progress' });
    run(LEAD, { type: 'task.move', id: b1.id, status: 'completed' });

    const contrib = projectMemberContributions(p.id, state.tasks, [EMP_A.id, EMP_B.id], '2026-01-10');
    expect(contrib.totalTasks).toBe(5);
    expect(contrib.totalCompleted).toBe(3);
    expect(contrib.unassignedCount).toBe(1);

    const empA = contrib.byUserId.get(EMP_A.id)!;
    expect(empA.assignedCount).toBe(3);
    expect(empA.completedCount).toBe(2);
    expect(empA.taskSharePercent).toBe(60);
    expect(empA.contributionPercent).toBe(67);

    const empB = contrib.byUserId.get(EMP_B.id)!;
    expect(empB.assignedCount).toBe(1);
    expect(empB.completedCount).toBe(1);
    expect(empB.taskSharePercent).toBe(20);
    expect(empB.contributionPercent).toBe(33);
  });

  it('supports attachments by assignee and removes them safely', () => {
    const p = makeProject();
    const t = run<DmTask>(LEAD, { type: 'task.create', input: { project_id: p.id, title: 'Poster', assignee_id: EMP_A.id } });
    const withFile = run<DmTask>(EMP_A, { type: 'task.attach', id: t.id, attachment: { name: 'poster.png', url: 'https://cdn.example/poster.png' } });
    expect(withFile.attachments).toHaveLength(1);
    expectError(() => run(EMP_A, { type: 'task.attach', id: t.id, attachment: { name: 'x', url: 'javascript:alert(1)' } }), 'VALIDATION');
    run(EMP_A, { type: 'task.detach', id: t.id, attachmentId: withFile.attachments[0].id });
    expect(state.tasks[0].attachments).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Visibility
// ---------------------------------------------------------------------------

describe('Digital Marketing visibility', () => {
  it('limits employees to their projects, tasks and related records', () => {
    const p1 = makeProject(); // EMP_A member
    const p2 = run<DmProject>(LEAD, { type: 'project.create', input: { name: 'Secret Launch', member_ids: [EMP_B.id] } });
    run(LEAD, { type: 'task.create', input: { project_id: p1.id, title: 'A task', assignee_id: EMP_A.id } });
    const secret = run<DmTask>(LEAD, { type: 'task.create', input: { project_id: p2.id, title: 'B task', assignee_id: EMP_B.id } });

    const forA = selectVisibleState(state, EMP_A);
    expect(forA.projects.map((p) => p.id)).toEqual([p1.id]);
    expect(forA.tasks.every((t) => t.project_id === p1.id)).toBe(true);
    expect(forA.activities.some((a) => a.entity_id === secret.id || a.entity_id === p2.id)).toBe(false);

    expectError(() => run(EMP_A, { type: 'task.move', id: secret.id, status: 'in_progress' }), 'NOT_FOUND');
    expectError(() => run(EMP_A, { type: 'comment.add', entity_type: 'task', entity_id: secret.id, body: 'hi' }), 'NOT_FOUND');

    expect(selectVisibleState(state, LEAD).projects).toHaveLength(2);
    expect(() => selectVisibleState(state, SALES)).toThrow(/FORBIDDEN/);
  });

  it('builds the directory from active marketing profiles only, without sensitive fields', () => {
    const m = toDmMember({ id: 'x', full_name: 'X', email: 'x@d.com', role: 'marketing', status: 'active', phone: '98', org_role: 'employee' });
    expect(m).toMatchObject({ id: 'x', department_code: 'marketing' });
    expect(m && 'phone' in m).toBe(false);
    expect(toDmMember({ id: 'y', role: 'sales', status: 'active' })).toBeNull();
    expect(toDmMember({ id: 'z', role: 'marketing', status: 'inactive' })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Social media content
// ---------------------------------------------------------------------------

describe('Social media content workflow', () => {
  const base = { title: 'AWS tips carousel', brand: 'Digo Solution', platform: 'linkedin' as const };

  it('runs idea → review → approval → schedule → published with permissions', () => {
    const c = run<SocialContent>(EMP_A, { type: 'content.create', input: { ...base, hashtags: 'aws, #Cloud cloud' } });
    expect(c.creator_id).toBe(EMP_A.id);
    expect(c.reviewer_id).toBe(LEAD.id); // defaults to Lead Marketer
    expect(c.hashtags).toEqual(['#aws', '#Cloud']);

    run(EMP_A, { type: 'content.move', id: c.id, status: 'planned' });
    run(EMP_A, { type: 'content.move', id: c.id, status: 'content_creation' });
    expectError(() => run(EMP_A, { type: 'content.move', id: c.id, status: 'internal_review' }), 'VALIDATION', /caption or creative/);
    run(EMP_A, { type: 'content.update', id: c.id, patch: { caption: 'Cut your AWS bill', asset_url: 'https://cdn.example/a.png', asset_name: 'a.png' } });
    run(EMP_A, { type: 'content.move', id: c.id, status: 'internal_review' });

    // Creator cannot approve or edit while in review.
    expectError(() => run(EMP_A, { type: 'content.review', id: c.id, decision: 'approve' }), 'FORBIDDEN');
    expectError(() => run(EMP_A, { type: 'content.update', id: c.id, patch: { caption: 'x' } }), 'FORBIDDEN', /locked/);

    run(LEAD, { type: 'content.review', id: c.id, decision: 'request_changes', note: 'Shorter copy' });
    expect(state.contents[0].status).toBe('changes_requested');
    run(EMP_A, { type: 'content.update', id: c.id, patch: { caption: 'Cut AWS costs' } });
    run(EMP_A, { type: 'content.move', id: c.id, status: 'internal_review' });
    run(LEAD, { type: 'content.review', id: c.id, decision: 'approve' });
    expect(state.contents[0].approved_by).toBe(LEAD.id);

    expectError(() => run(LEAD, { type: 'content.move', id: c.id, status: 'scheduled' }), 'VALIDATION', /publishing date/);
    run(LEAD, { type: 'content.update', id: c.id, patch: { planned_publish_at: '2026-02-01T09:00:00Z' } });
    run(LEAD, { type: 'content.move', id: c.id, status: 'scheduled' });
    expectError(() => run(EMP_A, { type: 'content.move', id: c.id, status: 'published' }), 'FORBIDDEN');
    run(LEAD, { type: 'content.move', id: c.id, status: 'published', published_url: 'https://linkedin.com/post/1' });
    const final = state.contents[0];
    expect(final.status).toBe('published');
    expect(final.published_url).toBe('https://linkedin.com/post/1');
    const msg = state.activities.find((a) => a.entity_id === c.id && (a.metadata as { to?: string }).to === 'published')!.message;
    expect(msg).toMatch(/manually/);
  });

  it('lets an assigned reviewer approve and restricts assignment changes to the Lead', () => {
    const c = run<SocialContent>(LEAD, { type: 'content.create', input: { ...base, caption: 'Hi', creator_id: EMP_A.id, reviewer_id: EMP_B.id } });
    expectError(() => run(EMP_A, { type: 'content.update', id: c.id, patch: { reviewer_id: EMP_A.id } }), 'FORBIDDEN');
    expectError(() => run(EMP_A, { type: 'content.create', input: { ...base, creator_id: EMP_B.id } }), 'FORBIDDEN');
    run(EMP_A, { type: 'content.move', id: c.id, status: 'planned' });
    run(EMP_A, { type: 'content.move', id: c.id, status: 'content_creation' });
    run(EMP_A, { type: 'content.move', id: c.id, status: 'internal_review' });
    run(EMP_B, { type: 'content.review', id: c.id, decision: 'approve' });
    expect(state.contents[0].status).toBe('approved');
  });

  it('hides unrelated content from employees and restricts deletion', () => {
    const mine = run<SocialContent>(EMP_A, { type: 'content.create', input: base });
    const other = run<SocialContent>(LEAD, { type: 'content.create', input: { ...base, creator_id: EMP_B.id, reviewer_id: LEAD.id } });
    expect(selectVisibleState(state, EMP_A).contents.map((c) => c.id)).toEqual([mine.id]);
    expectError(() => run(EMP_A, { type: 'content.delete', id: other.id }), 'NOT_FOUND');
    run(EMP_A, { type: 'content.delete', id: mine.id }); // own idea
    expect(state.contents.map((c) => c.id)).toEqual([other.id]);
    run(EMP_B, { type: 'content.move', id: other.id, status: 'planned' });
    run(EMP_B, { type: 'content.move', id: other.id, status: 'content_creation' });
    expectError(() => run(EMP_B, { type: 'content.delete', id: other.id }), 'FORBIDDEN');
  });

  it('validates platform, brand and hashtag input', () => {
    expectError(() => run(EMP_A, { type: 'content.create', input: { ...base, platform: 'myspace' as never } }), 'VALIDATION');
    expectError(() => run(EMP_A, { type: 'content.create', input: { ...base, brand: '' } }), 'VALIDATION');
    expect(normalizeHashtags('#नेपाल #a-b')).toEqual(['#नेपाल', '#ab']);
  });
});

// ---------------------------------------------------------------------------
// Service persistence (offline backend)
// ---------------------------------------------------------------------------

describe('dmService persistence', () => {
  const nowIso = new Date().toISOString();
  const profile = (id: string, email: string, org_role: Profile['org_role'], role: Profile['role'] = 'marketing'): Profile =>
    ({ id, email, full_name: email.split('@')[0], role, department_code: role, org_role, status: 'active', created_at: nowIso, updated_at: nowIso }) as Profile;
  const leadProfile = profile('p-lead', 'lead@digosolution.com', 'team_lead');
  const empProfile = profile('p-emp', 'emp@digosolution.com', 'employee');
  const salesProfile = profile('p-sales', 'sales@digosolution.com', 'employee', 'sales');

  beforeEach(() => {
    resetLocalDb();
    resetLocalDmState();
    __setDmServerUnavailableForTests(true);
    const db = loadLocalDb();
    db.profiles = [leadProfile, empProfile, salesProfile];
    saveLocalDb(db, { skipDevSync: true });
  });

  it('persists projects/tasks across reads and filters by role', async () => {
    const project = await dmService.execute<DmProject>(leadProfile, {
      type: 'project.create',
      input: { name: 'Launch', member_ids: [empProfile.id] },
    });
    const task = await dmService.execute<DmTask>(leadProfile, {
      type: 'task.create',
      input: { project_id: project.id, title: 'Teaser', assignee_id: empProfile.id },
    });
    await dmService.execute(empProfile, { type: 'task.move', id: task.id, status: 'in_progress' });

    const leadSnap = await dmService.getSnapshot(leadProfile);
    expect(leadSnap.backend).toBe('local');
    expect(leadSnap.capabilities.isLead).toBe(true);
    expect(leadSnap.members.map((m) => m.id).sort()).toEqual([empProfile.id, leadProfile.id].sort());
    expect(leadSnap.tasks[0].status).toBe('in_progress');

    const empSnap = await dmService.getSnapshot(empProfile);
    expect(empSnap.capabilities.canCreateProject).toBe(false);
    expect(empSnap.projects).toHaveLength(1);

    await expect(dmService.getSnapshot(salesProfile)).rejects.toThrow(/FORBIDDEN/);
    await expect(
      dmService.execute(empProfile, { type: 'project.create', input: { name: 'Nope' } })
    ).rejects.toThrow(/FORBIDDEN/);
  });
});
