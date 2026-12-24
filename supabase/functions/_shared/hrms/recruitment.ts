/**
 * HRMS — applications: role-scoped reads, HR pipeline actions and the
 * recruitment dashboard.
 *
 * Reads are projected per caller (see policy.applicationAccess): interviewers
 * see the candidate and their own interviews only; internal notes, screening,
 * rejection reasons, other evaluations and offers stay with HR, the hiring
 * manager and the approver.
 */
import type { HrContext } from './context.ts';
import { loadJob, loadJobs, normalizeJob } from './jobs.ts';
import { HOLDABLE_STATUSES, isActiveStatus } from './pipeline.ts';
import { applicationAccess, ensure, isHiringManagerOf, type ApplicationAccess, type ResolvedRoles } from './policy.ts';
import { fields } from './validate.ts';
import {
  conflict,
  HrError,
  notFound,
  SCREENING_CRITERIA,
  STATUS_LABELS,
  type Application,
  type ApplicationAts,
  type ApplicationEvent,
  type Candidate,
  type CriterionRating,
  type EmailMessage,
  type Evaluation,
  type HiringDecision,
  type Interview,
  type JobOpening,
  type Offer,
  type PipelineStatus,
  type Screening,
} from './types.ts';

export function normalizeApp(a: Application): Application {
  return {
    ...a,
    pipeline_status: a.pipeline_status ?? 'applied',
    skills: a.skills ?? [],
    answers: a.answers ?? {},
    source: a.source ?? 'legacy',
    version: a.version ?? 1,
  };
}

export async function loadApp(ctx: HrContext, id: string): Promise<Application> {
  const row = await ctx.repo.get<Application>('career_applications', id);
  if (!row) throw notFound('The application');
  return normalizeApp(row);
}

/** Interview rows that matter for access: everything for this application. */
async function interviewsFor(ctx: HrContext, appId: string): Promise<Interview[]> {
  return ctx.repo.list<Interview>('hr_interviews', { application_id: appId });
}

export async function accessFor(ctx: HrContext, app: Application, interviews?: Interview[]): Promise<ApplicationAccess> {
  const roles = await ctx.roles();
  return applicationAccess(ctx.actor, roles, app, interviews ?? (await interviewsFor(ctx, app.id)));
}

export async function requireAccess(ctx: HrContext, app: Application): Promise<ApplicationAccess> {
  const access = await accessFor(ctx, app);
  if (access === 'none') throw notFound('The application');
  return access;
}

async function requireRecruiter(ctx: HrContext): Promise<ResolvedRoles> {
  const roles = await ctx.roles();
  ensure(roles.isRecruiter, 'Only the HR team can do this.');
  return roles;
}

// ---------------------------------------------------------------------------
// Projection
// ---------------------------------------------------------------------------

export interface ApplicationSummary {
  id: string;
  application_code: string | null;
  candidate_id: string | null;
  career_id: string;
  job_title: string;
  job_code: string | null;
  department: string | null;
  full_name: string;
  email: string;
  phone: string | null;
  skills: string[];
  pipeline_status: PipelineStatus;
  status_changed_at: string | null;
  recruiter_id: string | null;
  recruiter_name: string | null;
  hiring_manager_id: string | null;
  hiring_manager_name: string | null;
  /** True while the candidate's owner is the same person as on the job opening. */
  recruiter_from_job: boolean;
  hiring_manager_from_job: boolean;
  source: string;
  next_interview: { date: string; start_time: string; round_name: string } | null;
  screening_decision: Screening['decision'] | null;
  ats_score: number | null;
  ats_status: ApplicationAts['ats_status'] | null;
  ats_decision: ApplicationAts['decision'] | null;
  created_at: string;
  access: ApplicationAccess;
}

function summary(
  app: Application,
  job: JobOpening | undefined,
  interviews: Interview[],
  access: ApplicationAccess,
  names: ReadonlyMap<string, string>,
  today: string,
  ats: ApplicationAts | undefined,
): ApplicationSummary {
  const next = interviews
    .filter((i) => i.status === 'scheduled' && i.date >= today)
    .sort((a, b) => `${a.date}${a.start_time}`.localeCompare(`${b.date}${b.start_time}`))[0];
  return {
    id: app.id,
    application_code: app.application_code,
    candidate_id: app.candidate_id,
    career_id: app.career_id,
    job_title: job?.title ?? 'Unknown position',
    job_code: job?.job_code ?? null,
    department: job?.department ?? null,
    full_name: app.full_name,
    email: app.email,
    phone: app.phone,
    skills: app.skills,
    pipeline_status: app.pipeline_status,
    status_changed_at: app.status_changed_at,
    recruiter_id: app.recruiter_id,
    recruiter_name: app.recruiter_id ? names.get(app.recruiter_id) ?? null : null,
    hiring_manager_id: app.hiring_manager_id,
    hiring_manager_name: app.hiring_manager_id ? names.get(app.hiring_manager_id) ?? null : null,
    recruiter_from_job: Boolean(app.recruiter_id) && app.recruiter_id === job?.recruiter_id,
    hiring_manager_from_job: Boolean(app.hiring_manager_id) && app.hiring_manager_id === job?.hiring_manager_id,
    source: app.source,
    next_interview: next ? { date: next.date, start_time: next.start_time, round_name: next.round_name } : null,
    screening_decision: access === 'interviewer' ? null : app.screening?.decision ?? null,
    ats_score: access === 'interviewer' ? null : ats?.score ?? null,
    ats_status: access === 'interviewer' ? null : ats?.ats_status ?? null,
    ats_decision: access === 'interviewer' ? null : ats?.decision ?? null,
    created_at: app.created_at,
    access,
  };
}

export async function listApplications(
  ctx: HrContext,
  query: { career_id?: string; status?: string; q?: string },
): Promise<ApplicationSummary[]> {
  const roles = await ctx.roles();
  const [apps, jobs, interviews, atsRows, dir] = await Promise.all([
    ctx.repo.list<Application>('career_applications', query.career_id ? { career_id: query.career_id } : undefined),
    loadJobs(ctx),
    ctx.repo.list<Interview>('hr_interviews'),
    ctx.repo.list<ApplicationAts>('hr_application_ats'),
    ctx.directory(),
  ]);
  const jobsById = new Map(jobs.map((j) => [j.id, j]));
  const ivByApp = new Map<string, Interview[]>();
  for (const iv of interviews) ivByApp.set(iv.application_id, [...(ivByApp.get(iv.application_id) ?? []), iv]);
  const atsByApp = new Map(atsRows.map((r) => [r.application_id, r]));
  const names = new Map(dir.map((p) => [p.id, p.full_name]));
  const q = (query.q ?? '').trim().toLowerCase();
  const today = ctx.today();
  const out: ApplicationSummary[] = [];
  for (const raw of apps) {
    const app = normalizeApp(raw);
    const ivs = ivByApp.get(app.id) ?? [];
    const access = applicationAccess(ctx.actor, roles, app, ivs);
    if (access === 'none') continue;
    if (query.status && app.pipeline_status !== query.status) continue;
    const job = jobsById.get(app.career_id);
    if (q && ![app.full_name, app.email, app.application_code ?? '', job?.title ?? '', app.skills.join(' ')].some((s) => s.toLowerCase().includes(q))) {
      continue;
    }
    out.push(summary(app, job, ivs, access, names, today, atsByApp.get(app.id)));
  }
  return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export type ApplicationAction =
  | 'start_screening'
  | 'screen'
  | 'shortlist'
  | 'assign_recruiter'
  | 'assign_hiring_manager'
  | 'note'
  | 'hold'
  | 'resume'
  | 'reject'
  | 'withdraw'
  | 'reopen'
  | 'schedule_interview'
  | 'hm_decision'
  | 'submit_for_approval'
  | 'final_decision'
  | 'create_offer'
  | 'send_rejection_email';

export function allowedActions(
  app: Application,
  access: ApplicationAccess,
  roles: ResolvedRoles,
  ctx: { actorId: string | null },
  hasLiveOffer: boolean,
): ApplicationAction[] {
  const s = app.pipeline_status;
  const out: ApplicationAction[] = [];
  const recruiter = roles.isRecruiter;
  if (recruiter) {
    out.push('note', 'assign_recruiter');
    if (isActiveStatus(s) && s !== 'hired') out.push('assign_hiring_manager');
    if (s === 'applied') out.push('start_screening');
    if (s === 'under_screening') out.push('screen');
    if (s === 'under_screening' && app.screening?.decision === 'suitable') out.push('shortlist');
    if (['shortlisted', 'interview_scheduled', 'interview_completed', 'pending_evaluation'].includes(s)) out.push('schedule_interview');
    if (s === 'recommended') out.push('submit_for_approval');
    if ((s === 'selected' || s === 'offer_sent') && !hasLiveOffer) out.push('create_offer');
    if (HOLDABLE_STATUSES.includes(s)) out.push('hold');
    if (s === 'on_hold') out.push('resume');
    if ([...HOLDABLE_STATUSES, 'on_hold'].includes(s)) out.push('reject');
    if (s === 'selected' && roles.isHrAdmin) out.push('reject');
    if (isActiveStatus(s) && s !== 'hired') out.push('withdraw');
    if (s === 'rejected') out.push('send_rejection_email');
    if (s === 'rejected' && roles.isHrAdmin) out.push('reopen');
  }
  if (s === 'pending_evaluation' && (access === 'hiring_manager' || roles.isAdmin || (recruiter && app.hiring_manager_id === ctx.actorId))) {
    out.push('hm_decision');
  }
  if (s === 'pending_final_approval' && roles.isFinalApprover) out.push('final_decision');
  return [...new Set(out)];
}

export interface ApplicationDetail {
  application: Partial<Application>;
  candidate: Candidate | null;
  job: JobOpening | null;
  ats: ApplicationAts | null;
  interviews: Interview[];
  evaluations: Evaluation[];
  decisions: HiringDecision[];
  offers: Array<Omit<Offer, 'response_token_hash'>>;
  events: ApplicationEvent[];
  emails: Array<Omit<EmailMessage, 'body_text'>>;
  other_applications: Array<{ id: string; job_title: string; pipeline_status: PipelineStatus; created_at: string }>;
  access: ApplicationAccess;
  actions: ApplicationAction[];
  people: Record<string, string>;
  /** Whether offers need management approval before sending (HR settings). */
  offer_approval_required?: boolean;
}

export async function getApplicationDetail(ctx: HrContext, id: string): Promise<ApplicationDetail> {
  const app = await loadApp(ctx, id);
  const interviews = await interviewsFor(ctx, id);
  const roles = await ctx.roles();
  const access = applicationAccess(ctx.actor, roles, app, interviews);
  if (access === 'none') throw notFound('The application');

  const [job, candidate, atsRows, evaluations, decisions, offers, events, emails, dir] = await Promise.all([
    loadJob(ctx, app.career_id),
    app.candidate_id ? ctx.repo.get<Candidate>('hr_candidates', app.candidate_id) : Promise.resolve(null),
    ctx.repo.list<ApplicationAts>('hr_application_ats', { application_id: id }),
    ctx.repo.list<Evaluation>('hr_interview_evaluations', { application_id: id }),
    ctx.repo.list<HiringDecision>('hr_hiring_decisions', { application_id: id }),
    ctx.repo.list<Offer>('hr_offers', { application_id: id }),
    ctx.repo.list<ApplicationEvent>('hr_application_events', { application_id: id }),
    ctx.repo.list<EmailMessage>('hr_email_messages', { application_id: id }),
    ctx.directory(),
  ]);
  const people = Object.fromEntries(dir.map((p) => [p.id, p.full_name]));
  const byTime = <T extends { created_at: string }>(rows: T[]) => rows.sort((a, b) => a.created_at.localeCompare(b.created_at));
  const stripOffer = (o: Offer) => {
    const { response_token_hash: _hidden, ...rest } = o;
    return rest;
  };
  const liveOffer = offers.some((o) => !['declined', 'expired', 'withdrawn'].includes(o.status));

  let others: ApplicationDetail['other_applications'] = [];
  if (access !== 'interviewer' && app.candidate_id) {
    const jobs = new Map((await ctx.repo.list<JobOpening>('careers')).map((j) => [j.id, j.title]));
    others = (await ctx.repo.list<Application>('career_applications', { candidate_id: app.candidate_id }))
      .filter((a) => a.id !== app.id)
      .map((a) => ({ id: a.id, job_title: jobs.get(a.career_id) ?? 'Unknown', pipeline_status: normalizeApp(a).pipeline_status, created_at: a.created_at }));
  }

  if (access === 'interviewer') {
    const mine = interviews.filter((iv) => ctx.actor.profile_id && iv.interviewer_ids.includes(ctx.actor.profile_id));
    const { screening: _s, rejection_reason: _r, on_hold_from: _h, ...visible } = app;
    return {
      application: visible,
      candidate,
      job: job ? { ...job, salary_min: null, salary_max: null, hiring_manager_id: null, recruiter_id: null, created_by: null } : null,
      ats: null,
      interviews: mine,
      evaluations: evaluations.filter((e) => e.interviewer_id === ctx.actor.profile_id),
      decisions: [],
      offers: [],
      events: [],
      emails: [],
      other_applications: [],
      access,
      actions: [],
      people,
    };
  }

  return {
    application: app,
    candidate,
    job,
    ats: atsRows[0] ?? null,
    interviews: interviews.sort((a, b) => a.round_no - b.round_no),
    evaluations: evaluations.sort((a, b) => a.submitted_at.localeCompare(b.submitted_at)),
    decisions: byTime(decisions),
    offers: byTime(offers).map(stripOffer),
    events: byTime(events),
    emails: byTime(emails).map(({ body_text: _body, ...rest }) => rest),
    other_applications: others,
    access,
    actions: allowedActions(app, access, roles, { actorId: ctx.actor.profile_id }, liveOffer),
    people,
    offer_approval_required: (await ctx.settings()).offers_require_approval,
  };
}

/** Short-lived link to the CV. Legacy rows keep the website's original link. */
export async function getCvLink(ctx: HrContext, id: string): Promise<{ url: string; file_name: string | null; expires_in: number | null }> {
  const app = await loadApp(ctx, id);
  await requireAccess(ctx, app);
  if (app.cv_path) {
    return { url: await ctx.files.signedUrl(app.cv_path, 300), file_name: app.cv_file_name, expires_in: 300 };
  }
  if (app.cv_url) return { url: app.cv_url, file_name: null, expires_in: null };
  throw notFound('The CV');
}

// ---------------------------------------------------------------------------
// HR actions
// ---------------------------------------------------------------------------

export async function runAction(ctx: HrContext, id: string, body: unknown): Promise<ApplicationDetail> {
  const f = fields(body);
  const action = f.oneOf(
    'action',
    ['start_screening', 'screen', 'shortlist', 'assign_recruiter', 'assign_hiring_manager', 'note', 'hold', 'resume', 'reject', 'withdraw', 'reopen'] as const,
    { required: true, label: 'Action' },
  );
  const expectVersion = f.number('version', { int: true, min: 1 });
  // validated per action below
  const reasonText = f.text('reason', { max: 4000, label: 'Reason' });
  f.done();

  const roles = await requireRecruiter(ctx);
  let app = await loadApp(ctx, id);
  if (expectVersion !== null && expectVersion !== app.version) {
    throw conflict('Someone else changed this application. Reload and try again.', 'STALE_VERSION');
  }

  const requireReason = (label: string): string => {
    if (!reasonText) throw new HrError(422, 'VALIDATION', `${label} is required.`, { fields: { reason: `${label} is required.` } });
    return reasonText;
  };

  let notifyHm = false;
  switch (action) {
    case 'start_screening':
      app = await ctx.transition(app, 'under_screening', 'Moved to HR screening', {
        patch: { recruiter_id: app.recruiter_id ?? ctx.actor.profile_id },
      });
      break;

    case 'screen': {
      if (app.pipeline_status !== 'under_screening') throw conflict('Screening is recorded while the candidate is under HR screening.');
      const g = fields(body);
      const decision = g.oneOf('decision', ['suitable', 'unsuitable'] as const, { required: true, label: 'Screening decision' });
      const notes = g.requiredText('notes', 'Screening notes', 8000);
      const criteriaRaw = (g.raw('criteria') ?? {}) as Record<string, unknown>;
      const criteria: Screening['criteria'] = {};
      for (const key of SCREENING_CRITERIA) {
        const v = criteriaRaw[key];
        if (v === undefined || v === null || v === '') continue;
        if (!['meets', 'partial', 'not_met'].includes(String(v))) g.addError(`criteria.${key}`, 'Choose meets, partial or not met.');
        else criteria[key] = v as CriterionRating;
      }
      g.done();
      const screening: Screening = { decision: decision!, criteria, notes, by_id: ctx.actor.profile_id, by_name: await ctx.actorName(), at: ctx.iso() };
      app = await ctx.repo.update<Application>('career_applications', app.id, { screening, updated_at: ctx.iso() }, app.version);
      await ctx.event(app, 'screening', `Screening: marked ${decision}`, { reason: notes, data: { criteria } });
      break;
    }

    case 'shortlist': {
      if (app.screening?.decision !== 'suitable') {
        throw conflict('Record a "suitable" screening decision before shortlisting.', 'SCREENING_REQUIRED');
      }
      app = await ctx.transition(app, 'shortlisted', 'Shortlisted for interview', {
        reason: reasonText,
        data: { screened_by: app.screening.by_name },
      });
      notifyHm = true;
      break;
    }

    case 'assign_recruiter': {
      const g = fields(body);
      const recruiterId = g.text('recruiter_id', { required: true, label: 'Recruiter', max: 64 });
      g.done();
      const p = await ctx.activeProfile(recruiterId!, 'Recruiter');
      app = await ctx.repo.update<Application>('career_applications', app.id, { recruiter_id: p.id, updated_at: ctx.iso() }, app.version);
      await ctx.event(app, 'assignment', `Recruiter assigned: ${p.full_name}`);
      await ctx.notify([p.id], 'hr.application.assigned', `Assigned: ${app.full_name}`, app.application_code, `/hr/recruitment/applications/${app.id}`);
      break;
    }

    case 'assign_hiring_manager': {
      const g = fields(body);
      const managerId = g.text('hiring_manager_id', { required: true, label: 'Hiring manager', max: 64 });
      g.done();
      ensure(isActiveStatus(app.pipeline_status) && app.pipeline_status !== 'hired', 'The hiring manager can only be changed while the application is open.');
      const p = await ctx.hiringPanelProfile(managerId!, 'Hiring manager', 'hiring_manager_id');
      app = await ctx.repo.update<Application>('career_applications', app.id, { hiring_manager_id: p.id, updated_at: ctx.iso() }, app.version);
      await ctx.event(app, 'assignment', `Hiring manager assigned: ${p.full_name}`);
      const waiting = app.pipeline_status === 'pending_evaluation';
      await ctx.notify(
        [p.id],
        'hr.application.hiring_manager',
        waiting ? `Hiring decision needed: ${app.full_name}` : `You are hiring manager for ${app.full_name}`,
        app.application_code,
        `/hr/recruitment/applications/${app.id}`,
      );
      break;
    }

    case 'note': {
      const text = requireReason('Note');
      await ctx.event(app, 'note', 'Internal note', { reason: text });
      break;
    }

    case 'hold':
      app = await ctx.transition(app, 'on_hold', 'Put on hold', {
        reason: requireReason('A reason for the hold'),
        patch: { on_hold_from: app.pipeline_status },
      });
      break;

    case 'resume': {
      if (app.pipeline_status !== 'on_hold' || !app.on_hold_from) throw conflict('This application is not on hold.');
      app = await ctx.transition(app, app.on_hold_from, `Resumed (back to ${STATUS_LABELS[app.on_hold_from]})`, {
        reason: reasonText,
        patch: { on_hold_from: null },
      });
      break;
    }

    case 'reject': {
      const reason = requireReason('An internal rejection reason');
      if (app.pipeline_status === 'selected' && !roles.isHrAdmin) {
        throw new HrError(403, 'FORBIDDEN', 'Only an HR administrator can reject an approved candidate.');
      }
      app = await ctx.transition(app, 'rejected', 'Rejected', { reason, patch: { rejection_reason: reason, on_hold_from: null } });
      await cancelOpenInterviews(ctx, app, 'Candidate rejected');
      if (body && typeof body === 'object' && (body as Record<string, unknown>).send_email === true) {
        const settings = await ctx.settings();
        const job = await loadJob(ctx, app.career_id);
        const msg = await ctx.sendEmail({
          key: 'rejection',
          to: app.email,
          applicationId: app.id,
          ctx: {
            company_name: settings.company_name,
            candidate_name: app.full_name,
            job_title: job?.title ?? '',
            position: job?.title ?? '',
            application_code: app.application_code ?? '',
          },
        });
        await ctx.event(app, 'email', `Email sent: ${msg.subject}`, { data: { message_id: msg.id, status: msg.status } });
      }
      break;
    }

    case 'withdraw':
      app = await ctx.transition(app, 'withdrawn', 'Candidate withdrew', { reason: requireReason('A note on the withdrawal'), patch: { on_hold_from: null } });
      await cancelOpenInterviews(ctx, app, 'Candidate withdrew');
      break;

    case 'reopen':
      ensure(roles.isHrAdmin, 'Only an HR administrator can reopen a rejected application.');
      app = await ctx.transition(app, 'under_screening', 'Reopened for screening', { reason: requireReason('A reason to reopen'), patch: { rejection_reason: null } });
      break;
  }

  if (notifyHm && app.hiring_manager_id) {
    await ctx.notify([app.hiring_manager_id], 'hr.application.shortlisted', `Shortlisted: ${app.full_name}`, app.application_code, `/hr/recruitment/applications/${app.id}`);
  }
  return getApplicationDetail(ctx, app.id);
}

async function cancelOpenInterviews(ctx: HrContext, app: Application, reason: string): Promise<void> {
  for (const iv of await interviewsFor(ctx, app.id)) {
    if (iv.status === 'scheduled') {
      await ctx.repo.update('hr_interviews', iv.id, { status: 'cancelled', cancel_reason: reason, updated_at: ctx.iso() }, iv.version);
    }
  }
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

export interface RecruitmentDashboard {
  total: number;
  by_status: Record<PipelineStatus, number>;
  new_last_7_days: number;
  upcoming_interviews: number;
  interviews_awaiting_evaluation: number;
  pending_final_approvals: number;
  offers_sent: number;
  offers_accepted: number;
  hires: number;
  rejected: number;
  open_jobs: number;
  my: { interviews_to_evaluate: number; hm_reviews: number; approvals: number };
}

export async function dashboard(ctx: HrContext): Promise<RecruitmentDashboard> {
  const roles = await ctx.roles();
  const visible = await listApplications(ctx, {});
  const today = ctx.today();
  const weekAgo = new Date(ctx.now().getTime() - 7 * 86400_000).toISOString();
  const byStatus = Object.fromEntries(
    (['applied', 'under_screening', 'shortlisted', 'interview_scheduled', 'interview_completed', 'pending_evaluation', 'recommended', 'pending_final_approval', 'selected', 'offer_sent', 'offer_accepted', 'hired', 'rejected', 'withdrawn', 'on_hold', 'offer_declined'] as PipelineStatus[]).map((s) => [s, 0]),
  ) as Record<PipelineStatus, number>;
  for (const a of visible) byStatus[a.pipeline_status] += 1;
  const visibleIds = new Set(visible.map((a) => a.id));
  const interviews = (await ctx.repo.list<Interview>('hr_interviews')).filter((i) => visibleIds.has(i.application_id));
  const evaluations = await ctx.repo.list<Evaluation>('hr_interview_evaluations');
  const evaluated = new Set(evaluations.map((e) => `${e.interview_id}:${e.interviewer_id}`));
  const awaiting = interviews.filter((i) => i.status === 'completed' && i.interviewer_ids.some((p) => !evaluated.has(`${i.id}:${p}`)));
  const me = ctx.actor.profile_id;
  const allApps = (await ctx.repo.list<Application>('career_applications')).map(normalizeApp);
  const offers = await ctx.repo.list<Offer>('hr_offers');
  const jobs = (await ctx.repo.list<JobOpening>('careers')).map((j) => normalizeJob(j));
  return {
    total: visible.length,
    by_status: byStatus,
    new_last_7_days: visible.filter((a) => a.created_at >= weekAgo).length,
    upcoming_interviews: interviews.filter((i) => i.status === 'scheduled' && i.date >= today).length,
    interviews_awaiting_evaluation: awaiting.length,
    pending_final_approvals: byStatus.pending_final_approval,
    offers_sent: offers.filter((o) => visibleIds.has(o.application_id) && ['sent', 'accepted', 'declined', 'expired'].includes(o.status)).length,
    offers_accepted: offers.filter((o) => visibleIds.has(o.application_id) && o.status === 'accepted').length,
    hires: byStatus.hired,
    rejected: byStatus.rejected,
    open_jobs: roles.isRecruiter ? jobs.filter((j) => j.job_status === 'published').length : 0,
    my: {
      interviews_to_evaluate: me
        ? (await ctx.repo.list<Interview>('hr_interviews')).filter(
            (i) => ['completed', 'scheduled'].includes(i.status) && i.interviewer_ids.includes(me) && !evaluated.has(`${i.id}:${me}`) && i.date <= today,
          ).length
        : 0,
      hm_reviews: allApps.filter((a) => a.pipeline_status === 'pending_evaluation' && isHiringManagerOf(ctx.actor, a)).length,
      approvals: roles.isFinalApprover ? allApps.filter((a) => a.pipeline_status === 'pending_final_approval').length : 0,
    },
  };
}
