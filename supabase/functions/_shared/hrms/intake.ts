/**
 * HRMS — application intake from the public careers page.
 *
 * Two paths land in the same table (public.career_applications):
 *   1. POST /public/apply (this module): validated, CV stored privately,
 *      candidate linked, acknowledgement emailed, HR notified.
 *   2. The website's existing direct insert (anon RLS policy). In Postgres the
 *      BEFORE INSERT trigger `hr_intake_career_application` gives those rows the
 *      same code / candidate / status / duplicate check; `processPendingIntake`
 *      then sends the acknowledgement and HR notification that a trigger cannot.
 *
 * Duplicate rule: one live application per person (email) per opening. The
 * same person may apply to different openings, and may re-apply to an opening
 * after withdrawing.
 */
import type { HrContext } from './context.ts';
import { runCvScreening } from './cvScreening.ts';
import type { HrRepo } from './repo.ts';
import { computeIsActive, loadJob } from './jobs.ts';
import { legacyStageFor } from './pipeline.ts';
import { fields } from './validate.ts';
import {
  conflict,
  HrError,
  notFound,
  type Application,
  type Candidate,
  type JobOpening,
} from './types.ts';

export const CV_MAX_BYTES = 5 * 1024 * 1024;

export const CV_TYPES: Record<string, { ext: string; magic: number[] }> = {
  'application/pdf': { ext: 'pdf', magic: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { ext: 'docx', magic: [0x50, 0x4b, 0x03, 0x04] }, // zip
  'application/msword': { ext: 'doc', magic: [0xd0, 0xcf, 0x11, 0xe0] }, // OLE
};

export interface UploadedFile {
  name: string;
  type: string;
  bytes: Uint8Array;
}

export function decodeBase64(data: string): Uint8Array {
  const clean = data.includes(',') && data.startsWith('data:') ? data.slice(data.indexOf(',') + 1) : data;
  const bin = atob(clean.replace(/\s/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export function safeFileName(name: string, fallbackExt: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '').slice(-80);
  return cleaned || `file.${fallbackExt}`;
}

/** Validates a base64 upload against an allow-list of types (by content, not just the name). */
export function readUpload(
  raw: unknown,
  allowed: Record<string, { ext: string; magic: number[] }>,
  maxBytes: number,
  label: string,
): UploadedFile {
  const r = (raw ?? {}) as Record<string, unknown>;
  const name = typeof r.name === 'string' ? r.name : '';
  const type = typeof r.type === 'string' ? r.type : '';
  const data = typeof r.data === 'string' ? r.data : '';
  if (!data) throw new HrError(422, 'VALIDATION', `${label} is required.`, { fields: { [label.toLowerCase()]: `Attach your ${label}.` } });
  const rule = allowed[type];
  if (!rule) {
    throw new HrError(422, 'VALIDATION', `${label}: this file type is not accepted.`, {
      fields: { file: `Accepted: ${Object.values(allowed).map((a) => a.ext.toUpperCase()).join(', ')}.` },
    });
  }
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64(data);
  } catch {
    throw new HrError(422, 'VALIDATION', `${label} could not be read.`, { fields: { file: 'Upload the file again.' } });
  }
  if (bytes.length === 0) throw new HrError(422, 'VALIDATION', `${label} is empty.`, { fields: { file: 'The file is empty.' } });
  if (bytes.length > maxBytes) {
    throw new HrError(413, 'FILE_TOO_LARGE', `${label} must be ${Math.round(maxBytes / 1024 / 1024)} MB or smaller.`, { fields: { file: 'File too large.' } });
  }
  if (!rule.magic.every((b, i) => bytes[i] === b)) {
    throw new HrError(422, 'VALIDATION', `${label} does not look like a ${rule.ext.toUpperCase()} file.`, { fields: { file: 'The file content does not match its type.' } });
  }
  return { name: safeFileName(name, rule.ext), type, bytes };
}

async function findOrCreateCandidate(
  ctx: HrContext,
  input: Pick<Candidate, 'full_name' | 'email' | 'phone' | 'address' | 'linkedin_url' | 'portfolio_url'>,
  repo: HrRepo = ctx.repo,
): Promise<Candidate> {
  const email = input.email.toLowerCase();
  const existing = (await repo.list<Candidate>('hr_candidates', { email }))[0];
  if (existing) {
    // keep the latest contact details the person gave us
    return repo.update<Candidate>('hr_candidates', existing.id, {
      full_name: input.full_name || existing.full_name,
      phone: input.phone ?? existing.phone,
      address: input.address ?? existing.address,
      linkedin_url: input.linkedin_url ?? existing.linkedin_url,
      portfolio_url: input.portfolio_url ?? existing.portfolio_url,
      updated_at: ctx.iso(),
    });
  }
  return repo.insert<Candidate>('hr_candidates', {
    candidate_code: await ctx.code('CAN', 'candidate', 6, false, repo),
    full_name: input.full_name,
    email,
    phone: input.phone,
    address: input.address,
    linkedin_url: input.linkedin_url,
    portfolio_url: input.portfolio_url,
    created_at: ctx.iso(),
    updated_at: ctx.iso(),
  });
}

export async function assertNotDuplicate(ctx: HrContext, careerId: string, email: string, exceptId?: string, repo: HrRepo = ctx.repo): Promise<void> {
  const apps = await repo.list<Application>('career_applications', { career_id: careerId });
  const dup = apps.find(
    (a) => a.id !== exceptId && a.email.toLowerCase() === email.toLowerCase() && (a.pipeline_status ?? 'applied') !== 'withdrawn',
  );
  if (dup) {
    throw conflict(
      'You have already applied for this position. We will contact you about your existing application.',
      'DUPLICATE_APPLICATION',
    );
  }
}

export interface ApplyResult {
  application_code: string;
  job_title: string;
  submitted_at: string;
}

/** Public: careers page form submission. */
export async function applyPublic(ctx: HrContext, body: unknown): Promise<ApplyResult> {
  const f = fields(body);
  // honeypot: real people never fill this hidden field
  if (f.text('website', { max: 500 })) throw new HrError(400, 'REJECTED', 'Your application could not be submitted.');
  const careerId = f.text('career_id', { required: true, label: 'Position', max: 64 });
  const fullName = f.requiredText('full_name', 'Full name', 150);
  const email = f.email('email', { required: true });
  const phone = f.phone('phone', { required: true });
  const address = f.requiredText('address', 'Address', 500);
  const education = f.requiredText('education', 'Education', 5000);
  const experience = f.requiredText('experience', 'Experience', 8000);
  const skills = f.stringList('skills', { required: true, label: 'Skills', max: 40 });
  const linkedin = f.url('linkedin_url', { label: 'LinkedIn profile' });
  const portfolio = f.url('portfolio_url', { label: 'Portfolio / GitHub' });
  const coverLetter = f.requiredText('cover_letter', 'Cover letter', 8000);
  const consent = f.bool('consent');
  if (!consent) f.addError('consent', 'Please agree to the processing of your application data.');
  const answersRaw = (f.raw('answers') ?? {}) as Record<string, unknown>;
  f.done();

  const job = await loadJob(ctx, careerId!);
  if (!job) throw notFound('The position');
  if (!computeIsActive(job.job_status, job.deadline, ctx.today())) {
    throw new HrError(410, 'JOB_CLOSED', 'This position is no longer accepting applications.');
  }

  // per-question answers
  const answers: Record<string, string> = {};
  const answerErrors: Record<string, string> = {};
  for (const q of job.questions) {
    const v = answersRaw && typeof answersRaw === 'object' ? answersRaw[q.id] : undefined;
    const s = v === undefined || v === null ? '' : String(v).trim();
    if (q.required && !s) answerErrors[`answers.${q.id}`] = 'This question is required.';
    if (s.length > 4000) answerErrors[`answers.${q.id}`] = 'At most 4000 characters.';
    if (q.type === 'yes_no' && s && !['yes', 'no'].includes(s.toLowerCase())) answerErrors[`answers.${q.id}`] = 'Answer yes or no.';
    if (q.type === 'number' && s && !Number.isFinite(Number(s))) answerErrors[`answers.${q.id}`] = 'Enter a number.';
    if (s) answers[q.id] = s;
  }
  if (Object.keys(answerErrors).length) throw new HrError(422, 'VALIDATION', 'Some answers need attention.', { fields: answerErrors });

  const cv = readUpload((body as Record<string, unknown>).cv, CV_TYPES, CV_MAX_BYTES, 'CV');
  await assertNotDuplicate(ctx, job.id, email!);

  const appId = globalThis.crypto.randomUUID();
  const cvPath = `cv/${appId}/${ctx.randomHex(6)}-${cv.name}`;
  // Upload first: if it fails nothing is saved. An orphaned file after a failed
  // insert is harmless (private, unreferenced) and is removed by retention.
  await ctx.files.put(cvPath, cv.bytes, cv.type);

  const app = await ctx.repo.transaction(async (repo) => {
    await assertNotDuplicate(ctx, job.id, email!, undefined, repo);
    const candidate = await findOrCreateCandidate(ctx, {
      full_name: fullName,
      email: email!,
      phone,
      address,
      linkedin_url: linkedin,
      portfolio_url: portfolio,
    }, repo);
    const created = await repo.insert<Application>('career_applications', {
      id: appId,
      application_code: await ctx.code('APP', 'application', 5, true, repo),
      career_id: job.id,
      candidate_id: candidate.id,
      full_name: fullName,
      email: email!,
      phone,
      address,
      education,
      experience,
      skills,
      linkedin_url: linkedin,
      portfolio_url: portfolio,
      cover_letter: coverLetter,
      answers,
      cv_url: '',
      cv_path: cvPath,
      cv_file_name: cv.name,
      cv_mime: cv.type,
      source: 'website',
      pipeline_status: 'applied',
      status: legacyStageFor('applied'),
      status_changed_at: ctx.iso(),
      recruiter_id: job.recruiter_id,
      hiring_manager_id: job.hiring_manager_id,
      screening: null,
      on_hold_from: null,
      rejection_reason: null,
      ack_email_status: null,
      created_at: ctx.iso(),
      updated_at: ctx.iso(),
    });
    await ctx.event(created, 'status', 'Application submitted through the careers page', { to: 'applied' }, repo);
    return created;
  });

  await afterIntake(ctx, app, job);
  return { application_code: app.application_code!, job_title: job.title, submitted_at: app.created_at };
}

/** Acknowledgement email + HR notification for one new application. */
async function afterIntake(ctx: HrContext, app: Application, job: JobOpening): Promise<void> {
  const settings = await ctx.settings();
  const msg = await ctx.sendEmail({
    key: 'application_received',
    to: app.email,
    applicationId: app.id,
    ctx: {
      company_name: settings.company_name,
      candidate_name: app.full_name,
      job_title: job.title,
      application_code: app.application_code ?? '',
    },
  });
  await ctx.repo.update('career_applications', app.id, { ack_email_status: msg.status });
  const recipients = new Set(await ctx.hrTeamIds());
  if (job.recruiter_id) recipients.add(job.recruiter_id);
  await ctx.notify(
    recipients,
    'hr.application.new',
    `New application: ${app.full_name}`,
    `${job.title} · ${app.application_code ?? ''}`,
    `/hr/recruitment/applications/${app.id}`,
  );
  if (settings.hr_notification_email) {
    await ctx.mailer.send({
      to: settings.hr_notification_email,
      subject: `New application: ${app.full_name} — ${job.title}`,
      text: `${app.full_name} applied for ${job.title} (${app.application_code}). Open the HR portal to review.`,
      html: `<p>${app.full_name.replace(/[<>&"]/g, '')} applied for ${job.title.replace(/[<>&"]/g, '')} (${app.application_code}). Open the HR portal to review.</p>`,
    });
  }
  await runCvScreening(ctx, app.id, { triggerSource: 'intake' }).catch((err) => {
    console.warn('[hrms ats] afterIntake screening failed:', err instanceof Error ? err.message : err);
  });
}

/**
 * Finishes applications that arrived through the website's direct insert:
 * gives them a code/candidate/status when no database trigger did (memory
 * mode), then sends the acknowledgement and notifies HR exactly once.
 */
export async function processPendingIntake(ctx: HrContext): Promise<number> {
  const pending = (await ctx.repo.list<Application>('career_applications')).filter(
    (a) => !a.application_code || a.ack_email_status === null || a.ack_email_status === undefined,
  );
  let processed = 0;
  for (const raw of pending.sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const job = await loadJob(ctx, raw.career_id);
    if (!job) continue;
    let app = raw;
    if (!app.application_code || !app.candidate_id) {
      const candidate = await findOrCreateCandidate(ctx, {
        full_name: app.full_name,
        email: app.email,
        phone: app.phone ?? null,
        address: app.address ?? null,
        linkedin_url: app.linkedin_url ?? null,
        portfolio_url: app.portfolio_url ?? null,
      });
      app = await ctx.repo.update<Application>('career_applications', app.id, {
        application_code: app.application_code || (await ctx.code('APP', 'application', 5)),
        candidate_id: candidate.id,
        pipeline_status: app.pipeline_status ?? 'applied',
        status: legacyStageFor(app.pipeline_status ?? 'applied'),
        source: app.source ?? 'website',
        skills: app.skills ?? [],
        answers: app.answers ?? {},
        recruiter_id: app.recruiter_id ?? job.recruiter_id,
        hiring_manager_id: app.hiring_manager_id ?? job.hiring_manager_id,
        status_changed_at: app.status_changed_at ?? app.created_at,
        updated_at: ctx.iso(),
      });
      await ctx.event(app, 'status', 'Application received from the careers page', { to: 'applied' });
    }
    if (app.ack_email_status === null || app.ack_email_status === undefined) {
      await afterIntake(ctx, app, job);
    }
    processed += 1;
  }
  return processed;
}
