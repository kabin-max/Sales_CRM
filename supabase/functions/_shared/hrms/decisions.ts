/**
 * HRMS — hiring decision.
 *
 *   Pending Evaluation ──HM selects──▶ Selected ──▶ offer
 *
 * The hiring manager's (or an admin's) decision is final: selecting a candidate
 * moves them straight to Selected, with no separate management approval. The
 * application still passes through Recommended and Pending Final Approval in
 * one step, because the database's status graph only allows Selected from
 * there; both are recorded as decided by the hiring manager. finalDecision /
 * submitForApproval remain for candidates already waiting on the old route.
 */
import type { HrContext } from './context.ts';
import { ensure, isHiringManagerOf } from './policy.ts';
import { getApplicationDetail, loadApp, type ApplicationDetail } from './recruitment.ts';
import { fields } from './validate.ts';
import { conflict, HrError, type Allowance, type Compensation, type HiringDecision } from './types.ts';

export function readCompensation(raw: unknown, required: boolean): Compensation | null {
  if (raw === undefined || raw === null) {
    if (required) throw new HrError(422, 'VALIDATION', 'Proposed compensation is required.', { fields: { basic_salary: 'Enter the proposed basic salary.' } });
    return null;
  }
  const f = fields(raw);
  const currency = f.oneOf('currency', ['NPR', 'USD'] as const) ?? 'NPR';
  const basic = f.number('basic_salary', { required: true, min: 0, max: 1e9, label: 'Basic salary' });
  const notes = f.text('notes', { max: 2000 });
  const allowancesRaw = f.raw('allowances');
  const allowances: Allowance[] = [];
  if (Array.isArray(allowancesRaw)) {
    if (allowancesRaw.length > 20) f.addError('allowances', 'At most 20 allowances.');
    allowancesRaw.forEach((a, i) => {
      const r = (a ?? {}) as Record<string, unknown>;
      const name = String(r.name ?? '').trim();
      const amount = Number(r.amount);
      if (!name || name.length > 80) f.addError(`allowances.${i}`, 'Each allowance needs a name.');
      else if (!Number.isFinite(amount) || amount < 0) f.addError(`allowances.${i}`, 'Enter a valid amount.');
      else allowances.push({ name, amount });
    });
  }
  f.done();
  return { currency, basic_salary: basic!, allowances, notes };
}

async function record(ctx: HrContext, d: Omit<HiringDecision, 'id' | 'created_at' | 'decided_by_id' | 'decided_by_name'>): Promise<HiringDecision> {
  return ctx.repo.insert<HiringDecision>('hr_hiring_decisions', {
    ...d,
    decided_by_id: ctx.actor.profile_id,
    decided_by_name: await ctx.actorName(),
    created_at: ctx.iso(),
  });
}

export async function hiringManagerDecision(ctx: HrContext, appId: string, body: unknown): Promise<ApplicationDetail> {
  const roles = await ctx.roles();
  let app = await loadApp(ctx, appId);
  ensure(isHiringManagerOf(ctx.actor, app) || roles.isAdmin, 'Only the hiring manager for this position can make this recommendation.');
  if (app.pipeline_status !== 'pending_evaluation') throw conflict('The hiring manager reviews candidates once all interview feedback is in.');
  const f = fields(body);
  const decision = f.oneOf('decision', ['recommend_select', 'recommend_reject', 'request_interview', 'hold'] as const, { required: true, label: 'Decision' });
  const justification = f.requiredText('justification', 'Justification', 8000);
  f.done();
  const compensation = decision === 'recommend_select' ? readCompensation((body as Record<string, unknown>).proposed_compensation, false) : null;
  await record(ctx, { application_id: app.id, stage: 'hiring_manager', decision: decision!, justification, proposed_compensation: compensation });

  switch (decision) {
    case 'recommend_select':
      app = await ctx.transition(app, 'recommended', 'Hiring manager selected the candidate', { reason: justification });
      app = await ctx.transition(app, 'pending_final_approval', 'No separate final approval required', { reason: justification });
      await record(ctx, { application_id: app.id, stage: 'final_approval', decision: 'approve', justification, proposed_compensation: null });
      app = await ctx.transition(app, 'selected', 'Candidate selected — ready for the offer', { reason: justification });
      break;
    case 'recommend_reject':
      app = await ctx.transition(app, 'rejected', 'Hiring manager recommended rejection', { reason: justification, patch: { rejection_reason: justification } });
      break;
    case 'request_interview':
      app = await ctx.transition(app, 'shortlisted', 'Hiring manager requested another interview', { reason: justification });
      break;
    case 'hold':
      app = await ctx.transition(app, 'on_hold', 'Hiring manager put the candidate on hold', { reason: justification, patch: { on_hold_from: 'pending_evaluation' } });
      break;
  }
  const hr = new Set(await ctx.hrTeamIds());
  if (app.recruiter_id) hr.add(app.recruiter_id);
  const selected = decision === 'recommend_select';
  await ctx.notify(
    hr,
    selected ? 'hr.approval.decided' : 'hr.application.hm_decision',
    selected ? `Selected — prepare the offer: ${app.full_name}` : `Hiring manager decision: ${app.full_name}`,
    selected ? app.application_code : decision!.replace(/_/g, ' '),
    `/hr/recruitment/applications/${app.id}`,
  );
  return getApplicationDetail(ctx, app.id);
}

export async function submitForApproval(ctx: HrContext, appId: string, body: unknown): Promise<ApplicationDetail> {
  const roles = await ctx.roles();
  ensure(roles.isRecruiter, 'Only the HR team can send a candidate for final approval.');
  let app = await loadApp(ctx, appId);
  if (app.pipeline_status !== 'recommended') throw conflict('Only candidates recommended by the hiring manager can be sent for final approval.');
  const f = fields(body);
  const justification = f.requiredText('justification', 'Hiring justification', 8000);
  f.done();
  const compensation = readCompensation((body as Record<string, unknown>).proposed_compensation, true);
  await record(ctx, { application_id: app.id, stage: 'submission', decision: 'submitted', justification, proposed_compensation: compensation });
  app = await ctx.transition(app, 'pending_final_approval', 'Sent for final hiring approval', { reason: justification });
  const approvers = (await ctx.directory()).filter((p) => p.status === 'active');
  const grants = await ctx.repo.list<{ profile_id: string; role: string }>('hr_role_grants');
  const approverIds = approvers
    .filter((p) => p.org_role === 'admin' || p.department_code === 'admin' || grants.some((g) => g.profile_id === p.id && g.role === 'final_approver'))
    .map((p) => p.id);
  await ctx.notify(approverIds, 'hr.approval.requested', `Hiring approval needed: ${app.full_name}`, app.application_code, `/hr/recruitment/approvals`);
  return getApplicationDetail(ctx, app.id);
}

export async function finalDecision(ctx: HrContext, appId: string, body: unknown): Promise<ApplicationDetail> {
  const roles = await ctx.roles();
  ensure(roles.isFinalApprover, 'Only authorized management can make the final hiring decision.');
  let app = await loadApp(ctx, appId);
  if (app.pipeline_status !== 'pending_final_approval') throw conflict('This candidate is not awaiting final approval.');
  const f = fields(body);
  const decision = f.oneOf('decision', ['approve', 'reject', 'request_evaluation'] as const, { required: true, label: 'Decision' });
  const comments = f.requiredText('comments', 'Comments', 8000);
  f.done();
  await record(ctx, { application_id: app.id, stage: 'final_approval', decision: decision!, justification: comments, proposed_compensation: null });
  if (decision === 'approve') {
    app = await ctx.transition(app, 'selected', 'Hiring approved — candidate selected', { reason: comments });
  } else if (decision === 'reject') {
    app = await ctx.transition(app, 'rejected', 'Hiring not approved', { reason: comments, patch: { rejection_reason: comments } });
  } else {
    app = await ctx.transition(app, 'pending_evaluation', 'Approver requested further evaluation', { reason: comments });
  }
  const notifyIds = new Set(await ctx.hrTeamIds());
  if (app.hiring_manager_id) notifyIds.add(app.hiring_manager_id);
  await ctx.notify(notifyIds, 'hr.approval.decided', `Final decision: ${app.full_name}`, decision!.replace(/_/g, ' '), `/hr/recruitment/applications/${app.id}`);
  return getApplicationDetail(ctx, app.id);
}

export interface ApprovalQueues {
  hiring_manager: Array<{ id: string; full_name: string; application_code: string | null; job_title: string; since: string | null }>;
  final_approval: Array<{ id: string; full_name: string; application_code: string | null; job_title: string; since: string | null; proposed: Compensation | null }>;
  offers: Array<{ offer_id: string; application_id: string; full_name: string; position: string; created_at: string }>;
}

export async function approvalQueues(ctx: HrContext): Promise<ApprovalQueues> {
  const roles = await ctx.roles();
  const [apps, jobs, decisions, offers] = await Promise.all([
    ctx.repo.list<import('./types.ts').Application>('career_applications'),
    ctx.repo.list<import('./types.ts').JobOpening>('careers'),
    ctx.repo.list<HiringDecision>('hr_hiring_decisions'),
    ctx.repo.list<import('./types.ts').Offer>('hr_offers', { status: 'pending_approval' }),
  ]);
  const title = new Map(jobs.map((j) => [j.id, j.title]));
  const latestSubmission = (id: string) =>
    decisions.filter((d) => d.application_id === id && d.stage === 'submission').sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const appById = new Map(apps.map((a) => [a.id, a]));
  return {
    hiring_manager: apps
      .filter((a) => a.pipeline_status === 'pending_evaluation' && (isHiringManagerOf(ctx.actor, a) || roles.isAdmin))
      .map((a) => ({ id: a.id, full_name: a.full_name, application_code: a.application_code, job_title: title.get(a.career_id) ?? '', since: a.status_changed_at })),
    final_approval: roles.isFinalApprover
      ? apps
          .filter((a) => a.pipeline_status === 'pending_final_approval')
          .map((a) => ({
            id: a.id,
            full_name: a.full_name,
            application_code: a.application_code,
            job_title: title.get(a.career_id) ?? '',
            since: a.status_changed_at,
            proposed: latestSubmission(a.id)?.proposed_compensation ?? null,
          }))
      : [],
    offers: roles.isFinalApprover
      ? offers.map((o) => ({
          offer_id: o.id,
          application_id: o.application_id,
          full_name: appById.get(o.application_id)?.full_name ?? o.details.candidate_name,
          position: o.details.position,
          created_at: o.created_at,
        }))
      : [],
  };
}
