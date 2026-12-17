/**
 * HRMS — Phase 9: Performance Management (Goals & KPIs, Reviews, Appraisals, PIPs).
 *
 * Confidentiality:
 *   * Performance reviews and PIPs are restricted to the employee (own records),
 *     their reporting manager / reviewer, HR administrators, and Authorized
 *     Management (for appraisal approvals).
 *   * HR internal notes on an in-progress review are hidden from the employee
 *     until the review is completed.
 */
import type { HrContext } from './context.ts';
import { directReportIds, isManagerOf, logEmployeeHistory } from './employees.ts';
import { ensure } from './policy.ts';
import { fields } from './validate.ts';
import {
  conflict,
  forbidden,
  invalid,
  notFound,
  type Designation,
  type Goal,
  type GoalStatus,
  type OrgDepartment,
  type PerformanceReview,
  type Pip,
  type PipObjective,
  type PipProgressReview,
  type PipStatus,
  type ReviewCycle,
  type ReviewCycleType,
} from './types.ts';

const GOAL_STATUSES: readonly GoalStatus[] = ['not_started', 'in_progress', 'completed', 'at_risk', 'cancelled'];
const CYCLE_TYPES: readonly ReviewCycleType[] = ['quarterly', 'half_yearly', 'annual'];
const PIP_STATUSES: readonly PipStatus[] = ['active', 'extended', 'completed_success', 'completed_failed', 'cancelled'];

// ---------------------------------------------------------------------------
// Goals & KPIs
// ---------------------------------------------------------------------------

export interface GoalView extends Goal {
  employee_name: string | null;
  department_name: string | null;
  designation_name: string | null;
  assigned_by_name: string | null;
}

export async function listGoals(
  ctx: HrContext,
  query: { profile_id?: string; org_department_id?: string; mine?: boolean; status?: string } = {},
): Promise<GoalView[]> {
  const roles = await ctx.roles();
  const isHr = roles.isHrAdmin || roles.isAdmin || roles.isFinalApprover;
  const [goals, dir, depts, desigs] = await Promise.all([
    ctx.repo.list<Goal>('hr_goals'),
    ctx.directory(),
    ctx.repo.list<OrgDepartment>('hr_org_departments'),
    ctx.repo.list<Designation>('hr_designations'),
  ]);

  const profById = new Map(dir.map((p) => [p.id, p]));
  const deptById = new Map(depts.map((d) => [d.id, d.name]));
  const desigById = new Map(desigs.map((d) => [d.id, d.name]));
  const myReports = ctx.actor.profile_id ? new Set(await directReportIds(ctx, ctx.actor.profile_id)) : new Set<string>();

  let rows = goals;
  if (query.mine) {
    rows = rows.filter((g) => g.profile_id === ctx.actor.profile_id || g.scope === 'department');
  } else if (query.profile_id) {
    if (query.profile_id !== ctx.actor.profile_id && !isHr && !myReports.has(query.profile_id)) {
      throw forbidden('You cannot view goals for that employee.');
    }
    rows = rows.filter((g) => g.profile_id === query.profile_id);
  } else if (!isHr) {
    rows = rows.filter(
      (g) => g.profile_id === ctx.actor.profile_id || (g.profile_id && myReports.has(g.profile_id)) || g.assigned_by === ctx.actor.profile_id || g.scope === 'department',
    );
  }

  if (query.org_department_id) rows = rows.filter((g) => g.org_department_id === query.org_department_id);
  if (query.status) rows = rows.filter((g) => g.status === query.status);

  return rows
    .sort((a, b) => a.due_date.localeCompare(b.due_date))
    .map((g) => ({
      ...g,
      target_value: g.target_value !== null ? Number(g.target_value) : null,
      actual_value: Number(g.actual_value ?? 0),
      progress_pct: Number(g.progress_pct ?? 0),
      employee_name: g.profile_id ? profById.get(g.profile_id)?.full_name ?? null : null,
      department_name: g.org_department_id ? deptById.get(g.org_department_id) ?? null : null,
      designation_name: g.designation_id ? desigById.get(g.designation_id) ?? null : null,
      assigned_by_name: g.assigned_by ? profById.get(g.assigned_by)?.full_name ?? null : null,
    }));
}

export async function createGoal(ctx: HrContext, body: unknown): Promise<Goal> {
  const roles = await ctx.roles();
  const f = fields(body);
  const scope = f.oneOf('scope', ['individual', 'department'] as const) ?? 'individual';
  const profileId = f.text('profile_id', { max: 64 });
  const orgDeptId = f.text('org_department_id', { max: 64 });
  const desigId = f.text('designation_id', { max: 64 });
  const title = f.requiredText('title', 'Goal title', 200);
  const kpiName = f.requiredText('kpi_name', 'KPI name', 200);
  const description = f.text('description', { max: 2000 });
  const measurementMethod = f.text('measurement_method', { max: 300 });
  const targetValue = f.number('target_value', { min: 0, max: 1_000_000_000 });
  const unit = f.text('unit', { max: 40 });
  const startDate = f.date('start_date', { required: true, label: 'Start date' })!;
  const dueDate = f.date('due_date', { required: true, label: 'Due date' })!;
  const managerComments = f.text('manager_comments', { max: 1000 });
  f.done();

  if (dueDate < startDate) throw invalid({ due_date: 'Due date must be on or after the start date.' });

  if (scope === 'individual') {
    if (!profileId) throw invalid({ profile_id: 'Select an employee for an individual goal.' });
    await ctx.activeProfile(profileId, 'Employee');
    const isMgr = await isManagerOf(ctx, profileId);
    ensure(roles.isHrAdmin || roles.isAdmin || isMgr, 'Only HR administrators or the employee’s reporting manager can assign individual goals.');
  } else {
    if (!orgDeptId) throw invalid({ org_department_id: 'Select a department for a department goal.' });
    if (!(await ctx.repo.get('hr_org_departments', orgDeptId))) throw notFound('The department');
    ensure(roles.isHrAdmin || roles.isAdmin || ctx.actor.org_role === 'team_lead', 'Only HR administrators, admins, or department leads can create department goals.');
  }

  const nowIso = ctx.iso();
  const created = await ctx.repo.insert<Goal>('hr_goals', {
    scope,
    profile_id: scope === 'individual' ? profileId : null,
    org_department_id: orgDeptId,
    designation_id: desigId,
    assigned_by: ctx.actor.profile_id,
    title,
    kpi_name: kpiName,
    description,
    measurement_method: measurementMethod,
    target_value: targetValue,
    actual_value: 0,
    unit,
    start_date: startDate,
    due_date: dueDate,
    progress_pct: 0,
    status: 'not_started',
    manager_comments: managerComments,
    created_at: nowIso,
    updated_at: nowIso,
  });

  if (profileId) {
    await ctx.notify([profileId], 'hr.performance.goal', `New goal assigned: ${title}`, `KPI: ${kpiName} · Due ${dueDate}`, '/me/performance');
    await logEmployeeHistory(ctx, profileId, 'performance', `Goal assigned: ${title} (due ${dueDate})`);
  }
  return created;
}

export async function updateGoal(ctx: HrContext, id: string, body: unknown): Promise<Goal> {
  const goal = await ctx.repo.get<Goal>('hr_goals', id);
  if (!goal) throw notFound('The goal');

  const roles = await ctx.roles();
  const isSelf = goal.profile_id === ctx.actor.profile_id;
  const isMgr = goal.profile_id ? await isManagerOf(ctx, goal.profile_id) : false;
  const canManage = roles.isHrAdmin || roles.isAdmin || isMgr || goal.assigned_by === ctx.actor.profile_id;
  ensure(isSelf || canManage, 'You do not have permission to update this goal.');

  const f = fields(body);
  const actualValue = f.number('actual_value', { min: 0, max: 1_000_000_000 });
  const explicitProgress = f.number('progress_pct', { int: true, min: 0, max: 100 });
  const status = f.oneOf('status', GOAL_STATUSES);
  const managerComments = f.text('manager_comments', { max: 1000 });
  const title = f.text('title', { max: 200 });
  const targetValue = f.number('target_value', { min: 0, max: 1_000_000_000 });
  const dueDate = f.date('due_date', { label: 'Due date' });
  f.done();

  const nextTarget = canManage && targetValue !== null ? targetValue : goal.target_value !== null ? Number(goal.target_value) : null;
  const nextActual = actualValue !== null ? actualValue : Number(goal.actual_value ?? 0);
  let nextProgress = explicitProgress !== null ? explicitProgress : Number(goal.progress_pct ?? 0);
  if (explicitProgress === null && actualValue !== null && nextTarget && nextTarget > 0) {
    nextProgress = Math.min(100, Math.max(0, Math.round((nextActual / nextTarget) * 100)));
  }
  let nextStatus = status ?? goal.status;
  if (!status) {
    if (nextProgress >= 100) nextStatus = 'completed';
    else if (nextProgress > 0 && goal.status === 'not_started') nextStatus = 'in_progress';
  }

  const patch: Record<string, unknown> = {
    actual_value: nextActual,
    progress_pct: nextProgress,
    status: nextStatus,
    updated_at: ctx.iso(),
  };
  if (canManage) {
    if (title) patch.title = title;
    if (targetValue !== null) patch.target_value = targetValue;
    if (dueDate) patch.due_date = dueDate;
    if (managerComments !== null) patch.manager_comments = managerComments;
  }

  return ctx.repo.update<Goal>('hr_goals', id, patch, goal.version);
}

// ---------------------------------------------------------------------------
// Review Cycles & Performance Reviews / Appraisals
// ---------------------------------------------------------------------------

export async function listReviewCycles(ctx: HrContext): Promise<ReviewCycle[]> {
  const rows = await ctx.repo.list<ReviewCycle>('hr_review_cycles');
  return rows.sort((a, b) => b.period_start.localeCompare(a.period_start));
}

export async function createReviewCycle(ctx: HrContext, body: unknown): Promise<{ cycle: ReviewCycle; reviews_created: number }> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin || roles.isAdmin, 'Only an HR administrator can create performance review cycles.');

  const f = fields(body);
  const name = f.requiredText('name', 'Cycle name', 160);
  const cycleType = f.oneOf('cycle_type', CYCLE_TYPES, { required: true, label: 'Cycle type' })!;
  const periodStart = f.date('period_start', { required: true, label: 'Period start' })!;
  const periodEnd = f.date('period_end', { required: true, label: 'Period end' })!;
  const dueDate = f.date('due_date', { required: true, label: 'Due date' })!;
  const openNow = f.bool('open_now', true);
  f.done();

  if (periodEnd < periodStart) throw invalid({ period_end: 'Period end must be on or after start.' });
  const nowIso = ctx.iso();
  const cycle = await ctx.repo.insert<ReviewCycle>('hr_review_cycles', {
    name,
    cycle_type: cycleType,
    period_start: periodStart,
    period_end: periodEnd,
    due_date: dueDate,
    status: openNow ? 'open' : 'draft',
    created_by: ctx.actor.profile_id,
    created_at: nowIso,
    updated_at: nowIso,
  });

  let createdCount = 0;
  if (openNow) {
    createdCount = await launchReviewsForCycle(ctx, cycle);
  }
  return { cycle, reviews_created: createdCount };
}

export async function setReviewCycleStatus(ctx: HrContext, id: string, body: unknown): Promise<{ cycle: ReviewCycle; reviews_created: number }> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin || roles.isAdmin, 'Only an HR administrator can update review cycles.');
  const cycle = await ctx.repo.get<ReviewCycle>('hr_review_cycles', id);
  if (!cycle) throw notFound('The review cycle');

  const f = fields(body);
  const status = f.oneOf('status', ['open', 'closed'] as const, { required: true, label: 'Status' })!;
  f.done();

  const updated = await ctx.repo.update<ReviewCycle>('hr_review_cycles', id, { status, updated_at: ctx.iso() });
  let createdCount = 0;
  if (status === 'open') createdCount = await launchReviewsForCycle(ctx, updated);
  return { cycle: updated, reviews_created: createdCount };
}

async function launchReviewsForCycle(ctx: HrContext, cycle: ReviewCycle): Promise<number> {
  const [dir, existing] = await Promise.all([
    ctx.directory(),
    ctx.repo.list<PerformanceReview>('hr_performance_reviews', { cycle_id: cycle.id }),
  ]);
  const existingProfiles = new Set(existing.map((r) => r.profile_id));
  const active = dir.filter((p) => p.status === 'active' && !existingProfiles.has(p.id));
  const nowIso = ctx.iso();
  for (const p of active) {
    await ctx.repo.insert<PerformanceReview>('hr_performance_reviews', {
      cycle_id: cycle.id,
      profile_id: p.id,
      reviewer_id: p.manager_id,
      status: 'pending_self',
      self_rating: null,
      self_assessment: null,
      self_submitted_at: null,
      manager_rating: null,
      manager_feedback: null,
      manager_submitted_at: null,
      final_rating: null,
      salary_revision_recommended: false,
      recommended_salary_pct: null,
      promotion_recommended: false,
      recommended_designation_id: null,
      hr_notes: null,
      hr_reviewed_by: null,
      hr_reviewed_at: null,
      approved_by: null,
      approved_at: null,
      approval_notes: null,
      reminder_sent_at: null,
      created_at: nowIso,
      updated_at: nowIso,
    });
  }
  if (active.length) {
    await ctx.notify(
      active.map((p) => p.id),
      'hr.performance.cycle',
      `Performance review opened: ${cycle.name}`,
      `Submit your self-assessment by ${cycle.due_date}`,
      '/me/performance',
    );
  }
  return active.length;
}

export interface PerformanceReviewView extends PerformanceReview {
  cycle_name: string;
  cycle_type: ReviewCycleType;
  due_date: string;
  employee_name: string;
  employee_email: string;
  reviewer_name: string | null;
  recommended_designation_name: string | null;
}

export async function listPerformanceReviews(
  ctx: HrContext,
  query: { cycle_id?: string; mine?: boolean; status?: string; profile_id?: string } = {},
): Promise<PerformanceReviewView[]> {
  const roles = await ctx.roles();
  const isHrOrMgmt = roles.isHrAdmin || roles.isAdmin || roles.isFinalApprover;
  const [reviews, cycles, dir, desigs] = await Promise.all([
    ctx.repo.list<PerformanceReview>('hr_performance_reviews'),
    ctx.repo.list<ReviewCycle>('hr_review_cycles'),
    ctx.directory(),
    ctx.repo.list<Designation>('hr_designations'),
  ]);
  const cycleById = new Map(cycles.map((c) => [c.id, c]));
  const profById = new Map(dir.map((p) => [p.id, p]));
  const desigById = new Map(desigs.map((d) => [d.id, d.name]));
  const myReports = ctx.actor.profile_id ? new Set(await directReportIds(ctx, ctx.actor.profile_id)) : new Set<string>();

  let rows = reviews;
  if (query.mine) {
    rows = rows.filter((r) => r.profile_id === ctx.actor.profile_id);
  } else if (query.profile_id) {
    if (query.profile_id !== ctx.actor.profile_id && !isHrOrMgmt && !myReports.has(query.profile_id)) {
      throw forbidden('Performance records are confidential.');
    }
    rows = rows.filter((r) => r.profile_id === query.profile_id);
  } else if (!isHrOrMgmt) {
    rows = rows.filter((r) => r.profile_id === ctx.actor.profile_id || r.reviewer_id === ctx.actor.profile_id || myReports.has(r.profile_id));
  }

  if (query.cycle_id) rows = rows.filter((r) => r.cycle_id === query.cycle_id);
  if (query.status) rows = rows.filter((r) => r.status === query.status);

  return rows
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((r) => {
      const cycle = cycleById.get(r.cycle_id);
      const emp = profById.get(r.profile_id);
      const isSelfOnly = r.profile_id === ctx.actor.profile_id && !isHrOrMgmt;
      return {
        ...r,
        self_rating: r.self_rating !== null ? Number(r.self_rating) : null,
        manager_rating: r.manager_rating !== null ? Number(r.manager_rating) : null,
        final_rating: r.final_rating !== null ? Number(r.final_rating) : null,
        recommended_salary_pct: r.recommended_salary_pct !== null ? Number(r.recommended_salary_pct) : null,
        // Confidential: hide HR internal notes from employee until review is completed
        hr_notes: isSelfOnly && r.status !== 'completed' ? null : r.hr_notes,
        cycle_name: cycle?.name ?? 'Review Cycle',
        cycle_type: cycle?.cycle_type ?? 'quarterly',
        due_date: cycle?.due_date ?? '',
        employee_name: emp?.full_name ?? 'Unknown',
        employee_email: emp?.email ?? '',
        reviewer_name: r.reviewer_id ? profById.get(r.reviewer_id)?.full_name ?? null : null,
        recommended_designation_name: r.recommended_designation_id ? desigById.get(r.recommended_designation_id) ?? null : null,
      };
    });
}

export async function actOnReview(ctx: HrContext, id: string, body: unknown): Promise<PerformanceReview> {
  const rev = await ctx.repo.get<PerformanceReview>('hr_performance_reviews', id);
  if (!rev) throw notFound('The performance review');
  const roles = await ctx.roles();
  const isSelf = rev.profile_id === ctx.actor.profile_id;
  const isMgr = rev.reviewer_id === ctx.actor.profile_id || (await isManagerOf(ctx, rev.profile_id));
  const nowIso = ctx.iso();

  const f = fields(body);
  const stage = f.oneOf('stage', ['self', 'manager', 'hr', 'approve'] as const, { required: true, label: 'Stage' })!;
  f.done();

  if (stage === 'self') {
    ensure(isSelf, 'Only the employee can submit their self-assessment.');
    if (rev.status !== 'pending_self') throw conflict('Self-assessment has already been submitted.');
    const sf = fields(body);
    const selfRating = sf.number('self_rating', { required: true, min: 1, max: 5, label: 'Self rating (1–5)' })!;
    const selfAssessment = sf.requiredText('self_assessment', 'Self-assessment', 4000);
    sf.done();

    const updated = await ctx.repo.update<PerformanceReview>(
      'hr_performance_reviews',
      id,
      {
        self_rating: selfRating,
        self_assessment: selfAssessment,
        self_submitted_at: nowIso,
        status: rev.reviewer_id ? 'pending_manager' : 'pending_hr',
        updated_at: nowIso,
      },
      rev.version,
    );
    const emp = await ctx.profile(rev.profile_id);
    if (rev.reviewer_id) {
      await ctx.notify([rev.reviewer_id], 'hr.performance.manager', `Manager evaluation needed: ${emp?.full_name ?? 'Employee'}`, 'Self-assessment submitted', '/hr/performance');
    } else {
      await ctx.notify(await ctx.hrTeamIds(), 'hr.performance.hr', `Review ready for HR: ${emp?.full_name ?? 'Employee'}`, 'Self-assessment submitted', '/hr/performance');
    }
    return updated;
  }

  if (stage === 'manager') {
    ensure(isMgr || roles.isHrAdmin || roles.isAdmin, 'Only the reporting manager or HR can submit the manager evaluation.');
    if (isSelf && !roles.isAdmin) throw forbidden('You cannot submit a manager evaluation for your own review.');
    if (rev.status !== 'pending_manager' && rev.status !== 'pending_self') throw conflict('This review is past the manager evaluation stage.');
    const mf = fields(body);
    const managerRating = mf.number('manager_rating', { required: true, min: 1, max: 5, label: 'Manager rating (1–5)' })!;
    const managerFeedback = mf.requiredText('manager_feedback', 'Manager feedback', 4000);
    const salaryRev = mf.bool('salary_revision_recommended', false);
    const salaryPct = mf.number('recommended_salary_pct', { min: 0, max: 100 });
    const promo = mf.bool('promotion_recommended', false);
    const promoDesigId = mf.text('recommended_designation_id', { max: 64 });
    mf.done();

    const updated = await ctx.repo.update<PerformanceReview>(
      'hr_performance_reviews',
      id,
      {
        reviewer_id: rev.reviewer_id ?? ctx.actor.profile_id,
        manager_rating: managerRating,
        manager_feedback: managerFeedback,
        manager_submitted_at: nowIso,
        salary_revision_recommended: salaryRev,
        recommended_salary_pct: salaryRev ? salaryPct : null,
        promotion_recommended: promo,
        recommended_designation_id: promo ? promoDesigId : null,
        status: 'pending_hr',
        updated_at: nowIso,
      },
      rev.version,
    );
    const emp = await ctx.profile(rev.profile_id);
    await ctx.notify(await ctx.hrTeamIds(), 'hr.performance.hr', `Review ready for HR: ${emp?.full_name ?? 'Employee'}`, `Manager rating: ${managerRating}/5`, '/hr/performance');
    return updated;
  }

  if (stage === 'hr') {
    ensure(roles.isHrAdmin || roles.isAdmin, 'Only an HR administrator can review appraisals.');
    if (rev.status !== 'pending_hr') throw conflict('This review is not awaiting HR review.');
    const hf = fields(body);
    const finalRating = hf.number('final_rating', { required: true, min: 1, max: 5, label: 'Final rating (1–5)' })!;
    const hrNotes = hf.text('hr_notes', { max: 4000 });
    const salaryRev = hf.bool('salary_revision_recommended', rev.salary_revision_recommended);
    const salaryPct = hf.number('recommended_salary_pct', { min: 0, max: 100 }) ?? rev.recommended_salary_pct;
    const promo = hf.bool('promotion_recommended', rev.promotion_recommended);
    const promoDesigId = hf.text('recommended_designation_id', { max: 64 }) ?? rev.recommended_designation_id;
    hf.done();

    const needsMgmtApproval = salaryRev || promo;
    const nextStatus = needsMgmtApproval ? 'pending_approval' : 'completed';

    const updated = await ctx.repo.update<PerformanceReview>(
      'hr_performance_reviews',
      id,
      {
        final_rating: finalRating,
        hr_notes: hrNotes,
        salary_revision_recommended: salaryRev,
        recommended_salary_pct: salaryRev ? salaryPct : null,
        promotion_recommended: promo,
        recommended_designation_id: promo ? promoDesigId : null,
        hr_reviewed_by: ctx.actor.profile_id,
        hr_reviewed_at: nowIso,
        status: nextStatus,
        updated_at: nowIso,
      },
      rev.version,
    );

    const emp = await ctx.profile(rev.profile_id);
    if (needsMgmtApproval) {
      const approvers = (await ctx.directory()).filter((p) => p.status === 'active' && p.org_role === 'admin').map((p) => p.id);
      await ctx.notify(approvers, 'hr.performance.approval', `Appraisal approval needed: ${emp?.full_name ?? 'Employee'}`, `${salaryRev ? `Salary +${salaryPct ?? 0}%` : ''} ${promo ? 'Promotion recommended' : ''}`.trim(), '/hr/performance');
    } else {
      await ctx.notify([rev.profile_id], 'hr.performance.completed', 'Performance review completed', `Final rating: ${finalRating}/5`, '/me/performance');
      await logEmployeeHistory(ctx, rev.profile_id, 'performance', `Performance review completed (rating ${finalRating}/5)`);
    }
    return updated;
  }

  // stage === 'approve' (Authorized Management)
  ensure(roles.isFinalApprover || roles.isAdmin, 'Only authorized management can approve appraisal recommendations.');
  if (rev.status !== 'pending_approval') throw conflict('This appraisal is not awaiting management approval.');
  const af = fields(body);
  const approvalNotes = af.requiredText('approval_notes', 'Approval notes', 2000);
  const finalRating = af.number('final_rating', { min: 1, max: 5 }) ?? rev.final_rating;
  af.done();

  const updated = await ctx.repo.update<PerformanceReview>(
    'hr_performance_reviews',
    id,
    {
      final_rating: finalRating,
      approved_by: ctx.actor.profile_id,
      approved_at: nowIso,
      approval_notes: approvalNotes,
      status: 'completed',
      updated_at: nowIso,
    },
    rev.version,
  );
  await ctx.notify([rev.profile_id, ...(await ctx.hrTeamIds())], 'hr.performance.completed', 'Appraisal approved & completed', `Final rating: ${finalRating ?? '—'}/5`, '/me/performance');
  await logEmployeeHistory(ctx, rev.profile_id, 'performance', `Appraisal approved by management (rating ${finalRating ?? '—'}/5)`, { reason: approvalNotes });
  return updated;
}

// ---------------------------------------------------------------------------
// Performance Improvement Plans (PIPs) — Confidential
// ---------------------------------------------------------------------------

export interface PipView extends Pip {
  employee_name: string;
  manager_name: string | null;
}

export async function listPips(ctx: HrContext, query: { profile_id?: string; mine?: boolean } = {}): Promise<PipView[]> {
  const roles = await ctx.roles();
  const isHrOrMgmt = roles.isHrAdmin || roles.isAdmin || roles.isFinalApprover;
  const [pips, dir] = await Promise.all([
    ctx.repo.list<Pip>('hr_pips'),
    ctx.directory(),
  ]);
  const profById = new Map(dir.map((p) => [p.id, p]));
  const myReports = ctx.actor.profile_id ? new Set(await directReportIds(ctx, ctx.actor.profile_id)) : new Set<string>();

  let rows = pips;
  if (query.mine) {
    rows = rows.filter((p) => p.profile_id === ctx.actor.profile_id);
  } else if (query.profile_id) {
    if (query.profile_id !== ctx.actor.profile_id && !isHrOrMgmt && !myReports.has(query.profile_id)) {
      throw forbidden('Performance improvement plans are confidential.');
    }
    rows = rows.filter((p) => p.profile_id === query.profile_id);
  } else if (!isHrOrMgmt) {
    rows = rows.filter((p) => p.profile_id === ctx.actor.profile_id || p.manager_id === ctx.actor.profile_id || myReports.has(p.profile_id));
  }

  return rows
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((p) => ({
      ...p,
      objectives: Array.isArray(p.objectives) ? p.objectives : [],
      progress_reviews: Array.isArray(p.progress_reviews) ? p.progress_reviews : [],
      employee_name: profById.get(p.profile_id)?.full_name ?? 'Unknown',
      manager_name: p.manager_id ? profById.get(p.manager_id)?.full_name ?? null : null,
    }));
}

export async function createPip(ctx: HrContext, body: unknown): Promise<Pip> {
  const roles = await ctx.roles();
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const f = fields(body);
  const profileId = f.requiredText('profile_id', 'Employee', 64);
  const managerId = f.text('manager_id', { max: 64 });
  const gaps = f.requiredText('gaps', 'Performance gaps', 3000);
  const startDate = f.date('start_date', { required: true, label: 'Start date' })!;
  const endDate = f.date('end_date', { required: true, label: 'End date' })!;
  f.done();

  if (endDate < startDate) throw invalid({ end_date: 'End date must be on or after start date.' });
  const emp = await ctx.activeProfile(profileId, 'Employee');
  const isMgr = await isManagerOf(ctx, profileId);
  ensure(roles.isHrAdmin || roles.isAdmin || isMgr, 'Only HR administrators or the employee’s reporting manager can initiate a PIP.');

  const objectives: PipObjective[] = Array.isArray(raw.objectives)
    ? raw.objectives
        .map((o, i) => {
          const obj = o && typeof o === 'object' ? (o as Record<string, unknown>) : {};
          const text = String(obj.text ?? '').trim();
          const target = String(obj.target ?? '').trim();
          return text ? { id: String(obj.id ?? `obj-${i + 1}`), text, target, done: Boolean(obj.done) } : null;
        })
        .filter((x): x is PipObjective => Boolean(x))
    : [];
  if (!objectives.length) throw invalid({ objectives: 'Add at least one improvement objective.' });

  const nowIso = ctx.iso();
  const created = await ctx.repo.insert<Pip>('hr_pips', {
    profile_id: profileId,
    manager_id: managerId ?? emp.manager_id ?? ctx.actor.profile_id,
    gaps,
    objectives,
    start_date: startDate,
    end_date: endDate,
    status: 'active',
    progress_reviews: [],
    final_evaluation: null,
    created_by: ctx.actor.profile_id,
    created_at: nowIso,
    updated_at: nowIso,
  });

  await ctx.notify([profileId], 'hr.performance.pip', 'Performance Improvement Plan initiated', `${startDate} to ${endDate}`, '/me/performance');
  await logEmployeeHistory(ctx, profileId, 'performance', `Performance Improvement Plan started (${startDate} to ${endDate})`);
  return created;
}

export async function updatePip(ctx: HrContext, id: string, body: unknown): Promise<Pip> {
  const pip = await ctx.repo.get<Pip>('hr_pips', id);
  if (!pip) throw notFound('The PIP');
  const roles = await ctx.roles();
  const isMgr = pip.manager_id === ctx.actor.profile_id || (await isManagerOf(ctx, pip.profile_id));
  ensure(roles.isHrAdmin || roles.isAdmin || isMgr, 'Only HR administrators or the assigned manager can update this PIP.');

  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const f = fields(body);
  const status = f.oneOf('status', PIP_STATUSES);
  const endDate = f.date('end_date', { label: 'End date' });
  const finalEvaluation = f.text('final_evaluation', { max: 3000 });
  const reviewNote = f.text('progress_note', { max: 2000 });
  const reviewRating = f.oneOf('progress_rating', ['on_track', 'needs_improvement', 'at_risk', 'met'] as const);
  f.done();

  const patch: Record<string, unknown> = { updated_at: ctx.iso() };
  if (status) patch.status = status;
  if (endDate) patch.end_date = endDate;
  if (finalEvaluation !== null) patch.final_evaluation = finalEvaluation;
  if (Array.isArray(raw.objectives)) {
    patch.objectives = raw.objectives.map((o, i) => {
      const obj = o && typeof o === 'object' ? (o as Record<string, unknown>) : {};
      return { id: String(obj.id ?? `obj-${i + 1}`), text: String(obj.text ?? '').trim(), target: String(obj.target ?? '').trim(), done: Boolean(obj.done) };
    });
  }
  if (reviewNote) {
    const existingReviews: PipProgressReview[] = Array.isArray(pip.progress_reviews) ? pip.progress_reviews : [];
    patch.progress_reviews = [
      ...existingReviews,
      {
        date: ctx.today(),
        reviewer_id: ctx.actor.profile_id ?? '',
        reviewer_name: await ctx.actorName(),
        notes: reviewNote,
        rating: reviewRating ?? 'on_track',
      },
    ];
  }

  const updated = await ctx.repo.update<Pip>('hr_pips', id, patch, pip.version);
  if (status && status !== pip.status) {
    await logEmployeeHistory(ctx, pip.profile_id, 'performance', `PIP status updated to ${status}`, { reason: finalEvaluation });
  }
  return updated;
}

// ---------------------------------------------------------------------------
// Scheduled Job: Performance Review Reminders
// ---------------------------------------------------------------------------

export async function sendPerformanceReminders(ctx: HrContext): Promise<number> {
  const [cycles, reviews, dir, settings] = await Promise.all([
    ctx.repo.list<ReviewCycle>('hr_review_cycles', { status: 'open' }),
    ctx.repo.list<PerformanceReview>('hr_performance_reviews'),
    ctx.directory(),
    ctx.settings(),
  ]);
  const today = ctx.today();
  const weekAhead = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const dueCycles = new Map(cycles.filter((c) => c.due_date <= weekAhead && c.due_date >= today).map((c) => [c.id, c]));
  if (!dueCycles.size) return 0;

  const profById = new Map(dir.map((p) => [p.id, p]));
  let sent = 0;
  for (const r of reviews) {
    const cycle = dueCycles.get(r.cycle_id);
    if (!cycle || r.reminder_sent_at || r.status === 'completed') continue;
    const targetId = r.status === 'pending_self' ? r.profile_id : r.status === 'pending_manager' ? r.reviewer_id : null;
    const target = targetId ? profById.get(targetId) : null;
    if (!target) continue;

    await ctx.sendEmail({
      key: 'performance_review_reminder',
      to: target.email,
      employeeId: target.id,
      ctx: {
        company_name: settings.company_name,
        employee_name: target.full_name,
        review_name: cycle.name,
        due_date: cycle.due_date,
        portal_link: `${settings.portal_url}/${r.status === 'pending_self' ? 'me/performance' : 'hr/performance'}`,
      },
    });
    await ctx.notify([target.id], 'hr.performance.reminder', `Reminder: ${cycle.name}`, `Due ${cycle.due_date}`, r.status === 'pending_self' ? '/me/performance' : '/hr/performance');
    await ctx.repo.update('hr_performance_reviews', r.id, { reminder_sent_at: ctx.iso(), updated_at: ctx.iso() }, r.version);
    sent += 1;
  }
  return sent;
}
