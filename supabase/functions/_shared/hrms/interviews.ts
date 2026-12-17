/**
 * HRMS — interview scheduling and interviewer evaluations.
 *
 * Interview state drives the candidate's stage automatically (recorded as
 * system-caused transitions on the timeline):
 *   any interview scheduled                         → Interview Scheduled
 *   none scheduled, some completed, feedback missing → Interview Completed
 *   none scheduled, all completed rounds evaluated   → Pending Evaluation (hiring manager)
 *   nothing left (all cancelled)                    → Shortlisted
 * An interviewer's evaluation never selects or rejects anyone.
 */
import type { HrContext } from './context.ts';
import { normalizeJob } from './jobs.ts';
import { ensure, isInterviewerOn } from './policy.ts';
import { loadApp, requireAccess } from './recruitment.ts';
import { fields } from './validate.ts';
import {
  conflict,
  EVALUATION_CRITERIA,
  evaluationFormFor,
  HrError,
  INTERVIEW_TYPE_LABELS,
  INTERVIEW_TYPES,
  notFound,
  type Application,
  type DirectoryProfile,
  type Evaluation,
  type Interview,
  type JobOpening,
  type PipelineStatus,
} from './types.ts';
import type { TemplateContext } from './templates.ts';
import { formatDateLong, to12h } from './format.ts';

const SCHEDULABLE: PipelineStatus[] = ['shortlisted', 'interview_scheduled', 'interview_completed', 'pending_evaluation'];

function minutes(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

export async function interviewEmailContext(ctx: HrContext, app: Application, iv: Interview, job: JobOpening | null): Promise<TemplateContext> {
  const settings = await ctx.settings();
  return {
    company_name: settings.company_name,
    candidate_name: app.full_name,
    job_title: job?.title ?? '',
    application_code: app.application_code ?? '',
    interview_round: iv.round_name,
    interview_date: formatDateLong(iv.date),
    interview_time: `${to12h(iv.start_time)} – ${to12h(iv.end_time)}`,
    interview_mode: iv.mode === 'online' ? 'Online' : 'In person',
    meeting_details: iv.mode === 'online' ? `Meeting link: ${iv.meeting_url ?? ''}` : `Location: ${iv.location ?? ''}`,
    interview_instructions: iv.instructions ?? '',
    portal_link: `${settings.portal_url.replace(/\/+$/, '')}/hr/recruitment/interviews`,
  };
}

interface Slot {
  date: string;
  start_time: string;
  end_time: string;
  mode: 'online' | 'offline';
  meeting_url: string | null;
  location: string | null;
}

function readSlot(f: ReturnType<typeof fields>, today: string): Slot {
  const date = f.date('date', { required: true, label: 'Interview date' });
  const start = f.time('start_time', { required: true, label: 'Start time' });
  const end = f.time('end_time', { required: true, label: 'End time' });
  const mode = f.oneOf('mode', ['online', 'offline'] as const, { required: true, label: 'Interview mode' });
  const meetingUrl = f.url('meeting_url', { label: 'Meeting link' });
  const location = f.text('location', { max: 300, label: 'Location' });
  if (date && date < today) f.addError('date', 'Choose today or a later date.');
  if (start && end && minutes(end) <= minutes(start)) f.addError('end_time', 'End time must be after the start time.');
  if (mode === 'online' && !meetingUrl) f.addError('meeting_url', 'Add the meeting link for an online interview.');
  if (mode === 'offline' && !location) f.addError('location', 'Add the location for an in-person interview.');
  return { date: date!, start_time: start!, end_time: end!, mode: mode!, meeting_url: mode === 'online' ? meetingUrl : null, location: mode === 'offline' ? location : null };
}

async function assertNoClash(ctx: HrContext, slot: Slot, interviewerIds: string[], exceptId?: string): Promise<void> {
  const sameDay = (await ctx.repo.list<Interview>('hr_interviews')).filter(
    (i) => i.id !== exceptId && i.status === 'scheduled' && i.date === slot.date,
  );
  const s = minutes(slot.start_time);
  const e = minutes(slot.end_time);
  for (const iv of sameDay) {
    const overlap = minutes(iv.start_time) < e && s < minutes(iv.end_time);
    if (!overlap) continue;
    const clash = iv.interviewer_ids.filter((p) => interviewerIds.includes(p));
    if (clash.length) {
      const names = (await Promise.all(clash.map((p) => ctx.profile(p)))).map((p) => p?.full_name ?? 'An interviewer');
      throw conflict(`${names.join(', ')} already has an interview at that time (${iv.start_time}–${iv.end_time}).`, 'INTERVIEWER_BUSY');
    }
  }
}

/**
 * New interviewers must be team leads, HR or admins. People already on the
 * interview (`keep`, e.g. when rescheduling) only need to be active.
 */
async function readInterviewers(ctx: HrContext, f: ReturnType<typeof fields>, keep: readonly string[] = []): Promise<DirectoryProfile[]> {
  const ids = f.idList('interviewer_ids', { required: true, label: 'At least one interviewer' });
  f.done();
  return Promise.all(
    ids.map((id) => (keep.includes(id) ? ctx.activeProfile(id, 'Each interviewer') : ctx.hiringPanelProfile(id, 'Each interviewer', 'interviewer_ids'))),
  );
}

function emailOverride(raw: unknown): { subject: string; body: string } | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const subject = typeof r.subject === 'string' ? r.subject.trim() : '';
  const body = typeof r.body === 'string' ? r.body.trim() : '';
  if (!subject || !body) return null;
  if (subject.length > 300 || body.length > 20000) throw new HrError(422, 'VALIDATION', 'The email is too long.', { fields: { email: 'Shorten the email.' } });
  return { subject, body };
}

/**
 * Brings the candidate's stage in line with their interviews (see header).
 * Walks the transition graph one legal step at a time.
 */
export async function syncInterviewStage(ctx: HrContext, appId: string, cause: string): Promise<Application> {
  let app = await loadApp(ctx, appId);
  if (!['interview_scheduled', 'interview_completed', 'pending_evaluation'].includes(app.pipeline_status)) return app;
  const ivs = (await ctx.repo.list<Interview>('hr_interviews', { application_id: appId })).filter(
    (i) => i.status === 'scheduled' || i.status === 'completed',
  );
  const evals = await ctx.repo.list<Evaluation>('hr_interview_evaluations', { application_id: appId });
  const done = new Set(evals.map((e) => `${e.interview_id}:${e.interviewer_id}`));
  const anyScheduled = ivs.some((i) => i.status === 'scheduled');
  const completed = ivs.filter((i) => i.status === 'completed');
  const allEvaluated = completed.length > 0 && completed.every((i) => i.interviewer_ids.every((p) => done.has(`${i.id}:${p}`)));

  let target: PipelineStatus;
  if (anyScheduled) target = 'interview_scheduled';
  else if (completed.length === 0) target = 'shortlisted';
  else target = allEvaluated ? 'pending_evaluation' : 'interview_completed';

  const path: Record<string, PipelineStatus[]> = {
    'interview_scheduled>interview_completed': ['interview_completed'],
    'interview_scheduled>pending_evaluation': ['interview_completed', 'pending_evaluation'],
    'interview_scheduled>shortlisted': ['shortlisted'],
    'interview_completed>pending_evaluation': ['pending_evaluation'],
    'interview_completed>interview_scheduled': ['interview_scheduled'],
    'pending_evaluation>interview_scheduled': ['interview_scheduled'],
  };
  for (const step of path[`${app.pipeline_status}>${target}`] ?? []) {
    const label =
      step === 'pending_evaluation'
        ? 'All interview feedback received — awaiting hiring manager review'
        : step === 'interview_completed'
          ? 'Interview completed'
          : step === 'shortlisted'
            ? 'All interviews cancelled — back to shortlisted'
            : 'Interview scheduled';
    app = await ctx.transition(app, step, label, { data: { cause } });
    if (step === 'pending_evaluation' && app.hiring_manager_id) {
      await ctx.notify([app.hiring_manager_id], 'hr.application.review', `Review needed: ${app.full_name}`, 'All interview feedback is in.', `/hr/recruitment/applications/${app.id}`);
    }
  }
  return app;
}

export async function scheduleInterview(ctx: HrContext, body: unknown): Promise<Interview> {
  const roles = await ctx.roles();
  ensure(roles.isRecruiter, 'Only the HR team can schedule interviews.');
  const f = fields(body);
  const appId = f.text('application_id', { required: true, label: 'Candidate', max: 64 });
  const roundName = f.text('round_name', { max: 120, label: 'Round name' });
  const type = f.oneOf('interview_type', INTERVIEW_TYPES, { required: true, label: 'Interview type' });
  const slot = readSlot(f, ctx.today());
  const instructions = f.text('instructions', { max: 4000 });
  const notes = f.text('notes', { max: 4000 });
  const sendInvite = f.bool('send_invitation', true);
  const interviewers = await readInterviewers(ctx, f);

  let app = await loadApp(ctx, appId!);
  if (!SCHEDULABLE.includes(app.pipeline_status)) {
    throw conflict('Interviews can be scheduled for shortlisted candidates and candidates already in interviews.', 'NOT_SCHEDULABLE');
  }
  await assertNoClash(ctx, slot, interviewers.map((p) => p.id));
  const existing = await ctx.repo.list<Interview>('hr_interviews', { application_id: app.id });
  const roundNo = existing.filter((i) => i.status !== 'cancelled').length + 1;
  const iv = await ctx.repo.insert<Interview>('hr_interviews', {
    application_id: app.id,
    round_no: roundNo,
    round_name: roundName || INTERVIEW_TYPE_LABELS[type!],
    interview_type: type,
    ...slot,
    interviewer_ids: interviewers.map((p) => p.id),
    instructions,
    notes,
    status: 'scheduled',
    reschedule_count: 0,
    cancel_reason: null,
    reminder_sent_at: null,
    completed_at: null,
    created_by: ctx.actor.profile_id,
    created_at: ctx.iso(),
    updated_at: ctx.iso(),
  });
  await ctx.event(app, 'interview', `Scheduled ${iv.round_name} on ${iv.date} ${iv.start_time}`, {
    data: { interview_id: iv.id, interviewers: interviewers.map((p) => p.full_name) },
  });
  if (app.pipeline_status === 'shortlisted') {
    app = await ctx.transition(app, 'interview_scheduled', 'Interview scheduled', { data: { interview_id: iv.id } });
  } else {
    app = await syncInterviewStage(ctx, app.id, 'New interview round');
  }

  const job = await ctx.repo.get<JobOpening>('careers', app.career_id);
  const emailCtx = await interviewEmailContext(ctx, app, iv, job ? normalizeJob(job) : null);
  if (sendInvite) {
    await ctx.sendEmail({ key: 'interview_invitation', to: app.email, ctx: emailCtx, applicationId: app.id, override: emailOverride((body as Record<string, unknown>).email) });
  }
  for (const p of interviewers) {
    await ctx.sendEmail({ key: 'interviewer_assigned', to: p.email, ctx: { ...emailCtx, interviewer_name: p.full_name }, applicationId: app.id });
  }
  await ctx.notify(
    interviewers.map((p) => p.id),
    'hr.interview.assigned',
    `Interview: ${app.full_name}`,
    `${iv.round_name} · ${iv.date} ${iv.start_time}`,
    `/hr/recruitment/applications/${app.id}`,
  );
  return iv;
}

async function loadInterview(ctx: HrContext, id: string): Promise<Interview> {
  const iv = await ctx.repo.get<Interview>('hr_interviews', id);
  if (!iv) throw notFound('The interview');
  return iv;
}

export async function rescheduleInterview(ctx: HrContext, id: string, body: unknown): Promise<Interview> {
  const roles = await ctx.roles();
  ensure(roles.isRecruiter, 'Only the HR team can reschedule interviews.');
  const iv = await loadInterview(ctx, id);
  if (iv.status !== 'scheduled') throw conflict('Only a scheduled interview can be rescheduled.');
  const f = fields(body);
  const slot = readSlot(f, ctx.today());
  const reason = f.requiredText('reason', 'A reason for rescheduling', 2000);
  const notify = f.bool('notify_candidate', true);
  const interviewers = f.has('interviewer_ids') ? await readInterviewers(ctx, f, iv.interviewer_ids) : (f.done(), await Promise.all(iv.interviewer_ids.map((p) => ctx.activeProfile(p, 'Each interviewer'))));
  await assertNoClash(ctx, slot, interviewers.map((p) => p.id), iv.id);
  const updated = await ctx.repo.update<Interview>(
    'hr_interviews',
    iv.id,
    { ...slot, interviewer_ids: interviewers.map((p) => p.id), reschedule_count: iv.reschedule_count + 1, reminder_sent_at: null, updated_at: ctx.iso() },
    iv.version,
  );
  const app = await loadApp(ctx, iv.application_id);
  await ctx.event(app, 'interview', `Rescheduled ${iv.round_name} to ${slot.date} ${slot.start_time}`, { reason, data: { interview_id: iv.id, previous: { date: iv.date, start_time: iv.start_time } } });
  const job = await ctx.repo.get<JobOpening>('careers', app.career_id);
  const emailCtx = await interviewEmailContext(ctx, app, updated, job ? normalizeJob(job) : null);
  if (notify) {
    await ctx.sendEmail({ key: 'interview_rescheduled', to: app.email, ctx: emailCtx, applicationId: app.id, override: emailOverride((body as Record<string, unknown>).email) });
  }
  for (const p of interviewers) {
    await ctx.sendEmail({ key: 'interviewer_assigned', to: p.email, ctx: { ...emailCtx, interviewer_name: p.full_name }, applicationId: app.id });
  }
  await ctx.notify(interviewers.map((p) => p.id), 'hr.interview.rescheduled', `Rescheduled: ${app.full_name}`, `${slot.date} ${slot.start_time}`, `/hr/recruitment/applications/${app.id}`);
  return updated;
}

export async function cancelInterview(ctx: HrContext, id: string, body: unknown): Promise<Interview> {
  const roles = await ctx.roles();
  ensure(roles.isRecruiter, 'Only the HR team can cancel interviews.');
  const iv = await loadInterview(ctx, id);
  if (iv.status !== 'scheduled') throw conflict('Only a scheduled interview can be cancelled.');
  const f = fields(body);
  const reason = f.requiredText('reason', 'A reason for cancelling', 2000);
  const notify = f.bool('notify_candidate', true);
  f.done();
  const updated = await ctx.repo.update<Interview>('hr_interviews', iv.id, { status: 'cancelled', cancel_reason: reason, updated_at: ctx.iso() }, iv.version);
  let app = await loadApp(ctx, iv.application_id);
  await ctx.event(app, 'interview', `Cancelled ${iv.round_name}`, { reason, data: { interview_id: iv.id } });
  app = await syncInterviewStage(ctx, app.id, 'Interview cancelled');
  if (notify) {
    const job = await ctx.repo.get<JobOpening>('careers', app.career_id);
    await ctx.sendEmail({ key: 'interview_cancelled', to: app.email, ctx: await interviewEmailContext(ctx, app, iv, job ? normalizeJob(job) : null), applicationId: app.id });
  }
  await ctx.notify(iv.interviewer_ids, 'hr.interview.cancelled', `Cancelled: ${app.full_name}`, iv.round_name, `/hr/recruitment/interviews`);
  return updated;
}

/** HR or an assigned interviewer marks the interview as held (or a no-show). */
export async function completeInterview(ctx: HrContext, id: string, body: unknown): Promise<Interview> {
  const roles = await ctx.roles();
  const iv = await loadInterview(ctx, id);
  ensure(roles.isRecruiter || isInterviewerOn(ctx.actor, iv), 'Only HR or an assigned interviewer can update this interview.');
  if (iv.status !== 'scheduled') throw conflict('This interview is not scheduled.');
  if (iv.date > ctx.today()) throw conflict('An interview cannot be completed before its date.');
  const f = fields(body);
  const outcome = f.oneOf('outcome', ['completed', 'no_show'] as const) ?? 'completed';
  const note = f.text('note', { max: 2000 });
  f.done();
  const updated = await ctx.repo.update<Interview>('hr_interviews', iv.id, { status: outcome, completed_at: ctx.iso(), updated_at: ctx.iso() }, iv.version);
  const app = await loadApp(ctx, iv.application_id);
  await ctx.event(app, 'interview', outcome === 'completed' ? `${iv.round_name} held` : `${iv.round_name}: candidate did not attend`, { reason: note, data: { interview_id: iv.id } });
  await syncInterviewStage(ctx, app.id, outcome === 'completed' ? 'Interview held' : 'No-show');
  return updated;
}

export async function submitEvaluation(ctx: HrContext, interviewId: string, body: unknown): Promise<Evaluation> {
  const iv = await loadInterview(ctx, interviewId);
  if (!isInterviewerOn(ctx.actor, iv)) throw new HrError(403, 'FORBIDDEN', 'Only an interviewer assigned to this interview can evaluate it.');
  if (iv.status === 'cancelled' || iv.status === 'no_show') throw conflict('This interview did not take place.');
  if (iv.date > ctx.today()) throw conflict('Evaluate the interview after it has taken place.');
  const me = ctx.actor.profile_id!;
  const existing = await ctx.repo.list<Evaluation>('hr_interview_evaluations', { interview_id: iv.id, interviewer_id: me });
  if (existing.length) throw conflict('You have already submitted your evaluation for this interview.', 'ALREADY_EVALUATED');

  const form = evaluationFormFor(iv.interview_type);
  const f = fields(body);
  const scoresRaw = (f.raw('scores') ?? {}) as Record<string, unknown>;
  const scores: Record<string, number> = {};
  for (const c of EVALUATION_CRITERIA[form]) {
    const n = Number(scoresRaw[c.key]);
    if (!Number.isInteger(n) || n < 1 || n > 5) f.addError(`scores.${c.key}`, `Rate ${c.label.toLowerCase()} from 1 to 5.`);
    else scores[c.key] = n;
  }
  const feedback = f.requiredText('feedback', 'Written feedback', 8000);
  const strengths = f.requiredText('strengths', 'Strengths', 4000);
  const weaknesses = f.requiredText('weaknesses', 'Weaknesses', 4000);
  const recommendation = f.oneOf('recommendation', ['select', 'reject', 'further_evaluation'] as const, { required: true, label: 'Recommendation' });
  const salary = form === 'hr' ? f.text('salary_expectation', { max: 200 }) : null;
  f.done();

  // Holding the interview is implied by an evaluation.
  if (iv.status === 'scheduled') {
    await ctx.repo.update('hr_interviews', iv.id, { status: 'completed', completed_at: ctx.iso(), updated_at: ctx.iso() }, iv.version);
  }
  const values = Object.values(scores);
  const evaluation = await ctx.repo.insert<Evaluation>('hr_interview_evaluations', {
    interview_id: iv.id,
    application_id: iv.application_id,
    interviewer_id: me,
    interviewer_name: await ctx.actorName(),
    form,
    scores,
    overall_score: Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 100) / 100,
    feedback,
    strengths,
    weaknesses,
    recommendation,
    salary_expectation: salary,
    submitted_at: ctx.iso(),
  });
  const app = await loadApp(ctx, iv.application_id);
  await ctx.event(app, 'evaluation', `Evaluation submitted for ${iv.round_name}`, { data: { interview_id: iv.id, overall_score: evaluation.overall_score } });
  await syncInterviewStage(ctx, app.id, 'Evaluation submitted');
  const hrIds = new Set<string>();
  if (app.recruiter_id) hrIds.add(app.recruiter_id);
  await ctx.notify(hrIds, 'hr.evaluation.submitted', `Feedback in: ${app.full_name}`, iv.round_name, `/hr/recruitment/applications/${app.id}`);
  return evaluation;
}

export interface InterviewListItem extends Interview {
  candidate_name: string;
  application_code: string | null;
  job_title: string;
  my_role: 'hr' | 'interviewer';
  evaluated_by_me: boolean;
  evaluations_submitted: number;
}

export async function listInterviews(ctx: HrContext, query: { from?: string; to?: string; mine?: boolean }): Promise<InterviewListItem[]> {
  const roles = await ctx.roles();
  const me = ctx.actor.profile_id;
  const [ivs, apps, jobs, evals] = await Promise.all([
    ctx.repo.list<Interview>('hr_interviews'),
    ctx.repo.list<Application>('career_applications'),
    ctx.repo.list<JobOpening>('careers'),
    ctx.repo.list<Evaluation>('hr_interview_evaluations'),
  ]);
  const appById = new Map(apps.map((a) => [a.id, a]));
  const jobById = new Map(jobs.map((j) => [j.id, j.title]));
  return ivs
    .filter((iv) => {
      const mine = Boolean(me) && iv.interviewer_ids.includes(me!);
      if (query.mine || !roles.isRecruiter) {
        if (!mine) return false;
      }
      if (query.from && iv.date < query.from) return false;
      if (query.to && iv.date > query.to) return false;
      return true;
    })
    .map((iv) => {
      const app = appById.get(iv.application_id);
      const ivEvals = evals.filter((e) => e.interview_id === iv.id);
      return {
        ...iv,
        candidate_name: app?.full_name ?? 'Unknown',
        application_code: app?.application_code ?? null,
        job_title: app ? jobById.get(app.career_id) ?? '' : '',
        my_role: (me && iv.interviewer_ids.includes(me) ? 'interviewer' : 'hr') as 'hr' | 'interviewer',
        evaluated_by_me: Boolean(me) && ivEvals.some((e) => e.interviewer_id === me),
        evaluations_submitted: ivEvals.length,
      };
    })
    .sort((a, b) => `${a.date}${a.start_time}`.localeCompare(`${b.date}${b.start_time}`));
}

/** Manual reminder (HR) — also used by the scheduled job for tomorrow's interviews. */
export async function sendReminder(ctx: HrContext, id: string): Promise<Interview> {
  const roles = await ctx.roles();
  ensure(roles.isRecruiter || ctx.actor.email === 'system@hrms', 'Only the HR team can send reminders.');
  const iv = await loadInterview(ctx, id);
  if (iv.status !== 'scheduled') throw conflict('Reminders are only sent for scheduled interviews.');
  const app = await loadApp(ctx, iv.application_id);
  await requireAccess(ctx, app);
  const job = await ctx.repo.get<JobOpening>('careers', app.career_id);
  const emailCtx = await interviewEmailContext(ctx, app, iv, job ? normalizeJob(job) : null);
  await ctx.sendEmail({ key: 'interview_reminder', to: app.email, ctx: emailCtx, applicationId: app.id });
  await ctx.notify(iv.interviewer_ids, 'hr.interview.reminder', `Reminder: ${app.full_name}`, `${iv.round_name} · ${iv.date} ${iv.start_time}`, `/hr/recruitment/interviews`);
  return ctx.repo.update<Interview>('hr_interviews', iv.id, { reminder_sent_at: ctx.iso(), updated_at: ctx.iso() }, iv.version);
}

export async function sendDueReminders(ctx: HrContext): Promise<number> {
  const tomorrow = new Date(Date.parse(`${ctx.today()}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);
  const due = (await ctx.repo.list<Interview>('hr_interviews', { status: 'scheduled' })).filter((i) => i.date === tomorrow && !i.reminder_sent_at);
  for (const iv of due) await sendReminder(ctx, iv.id);
  return due.length;
}
