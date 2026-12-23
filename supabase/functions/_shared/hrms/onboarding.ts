/**
 * HRMS — onboarding: from an accepted offer to an employee account.
 *
 *   invited ─(new hire submits)─▶ submitted ─HR verifies─▶ verified
 *       ▲                              │
 *       └──── changes_requested ◀──────┘
 *   verified ─HR completes─▶ account_requested ─admin provisions─▶ completed
 *
 * The new hire works through a personal link (64-hex token, stored hashed,
 * expires). HR reviews every document. Completing onboarding does NOT create
 * an employee: it files a request in the existing new-hire path
 * (public.email_provisioning_requests), the same one HR already uses, and the
 * admin's provisioning creates the one and only profile. The scheduled job then
 * links that profile back (manager, joining date) — so an employee can never be
 * created twice, and no second employee database exists.
 *
 * Citizenship, PAN and bank details live in hr_sensitive_info: never listed,
 * masked by default, revealed only to HR administrators with a stated purpose,
 * and every reveal is logged. Identity documents are likewise HR-admin only.
 */
import type { HrContext } from './context.ts';
import { formatDateLong } from './format.ts';
import { readUpload, safeFileName } from './intake.ts';
import { loadApp } from './recruitment.ts';
import type { HrRepo } from './repo.ts';
import { fields } from './validate.ts';
import {
  conflict,
  DEFAULT_DOCUMENT_REQUIREMENTS,
  DEFAULT_ONBOARDING_TASKS,
  EMPLOYMENT_TYPES,
  forbidden,
  HrError,
  invalid,
  notFound,
  SENSITIVE_FIELDS,
  type DirectoryProfile,
  type DocumentRequirement,
  type EmailProvisioningRequest,
  type JobOpening,
  type Offer,
  type Onboarding,
  type OnboardingDocument,
  type OnboardingPersonal,
  type OnboardingStatus,
  type OnboardingTask,
  type OrgDepartment,
  type SensitiveField,
  type SensitiveInfo,
  type WorkspaceDepartment,
} from './types.ts';


export const DOC_TYPES: Record<string, { ext: string; magic: number[] }> = {
  'application/pdf': { ext: 'pdf', magic: [0x25, 0x50, 0x44, 0x46] },
  'image/jpeg': { ext: 'jpg', magic: [0xff, 0xd8, 0xff] },
  'image/png': { ext: 'png', magic: [0x89, 0x50, 0x4e, 0x47] },
};
export const DOC_MAX_BYTES = 5 * 1024 * 1024;
const TOKEN_DAYS = 30;
const EDITABLE: OnboardingStatus[] = ['invited', 'changes_requested'];
const OPEN: OnboardingStatus[] = ['invited', 'submitted', 'changes_requested', 'verified', 'account_requested'];
const WORKSPACES = ['admin', 'marketing', 'hr', 'sales', 'finance', 'support'] as const;

const PERSONAL_REQUIRED: Array<[keyof OnboardingPersonal, string]> = [
  ['date_of_birth', 'Date of birth'],
  ['gender', 'Gender'],
  ['permanent_address', 'Permanent address'],
  ['personal_phone', 'Mobile number'],
  ['emergency_contact_name', 'Emergency contact name'],
  ['emergency_contact_relation', 'Emergency contact relationship'],
  ['emergency_contact_phone', 'Emergency contact phone'],
];
const SENSITIVE_REQUIRED: Array<[SensitiveField, string]> = [
  ['citizenship_no', 'Citizenship number'],
  ['citizenship_issue_district', 'Citizenship issue district'],
  ['bank_name', 'Bank name'],
  ['bank_account_name', 'Bank account name'],
  ['bank_account_no', 'Bank account number'],
];

// ---------------------------------------------------------------------------
// access helpers
// ---------------------------------------------------------------------------

async function requireRecruiter(ctx: HrContext) {
  const roles = await ctx.roles();
  if (!roles.isRecruiter) throw forbidden();
  return roles;
}

async function requireHrAdmin(ctx: HrContext, what = 'do this') {
  const roles = await ctx.roles();
  if (!roles.isHrAdmin) throw new HrError(403, 'FORBIDDEN', `Only an HR administrator can ${what}.`);
  return roles;
}

export async function loadOnboarding(ctx: HrContext, id: string, repo: HrRepo = ctx.repo): Promise<Onboarding> {
  const row = await repo.get<Onboarding>('hr_onboarding', id);
  if (!row) throw notFound('The onboarding record');
  return { ...row, tasks: row.tasks ?? [], personal: row.personal ?? null };
}

type OnboardingView = Omit<Onboarding, 'token_hash'>;
export const strip = (o: Onboarding): OnboardingView => {
  const { token_hash: _t, ...rest } = o;
  return rest;
};

export function mask(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = String(value);
  if (v.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(8, v.length - 4))}${v.slice(-4)}`;
}

function maskedSensitive(info: SensitiveInfo | null): Record<SensitiveField, string | null> {
  const out = {} as Record<SensitiveField, string | null>;
  for (const k of SENSITIVE_FIELDS) {
    const v = info?.[k] ?? null;
    // Dates and bank/district names are not identifiers on their own; numbers are masked.
    out[k] = k === 'citizenship_no' || k === 'pan_no' || k === 'bank_account_no' ? mask(v) : v;
  }
  return out;
}

export async function requirements(ctx: HrContext, repo: HrRepo = ctx.repo): Promise<DocumentRequirement[]> {
  let rows = await repo.list<DocumentRequirement>('hr_document_requirements');
  if (rows.length === 0) {
    // First use (migration 028 seeds these in the database; the memory repo starts empty).
    for (const d of DEFAULT_DOCUMENT_REQUIREMENTS) {
      await repo.insert('hr_document_requirements', { ...d, is_active: true, updated_at: ctx.iso() });
    }
    rows = await repo.list<DocumentRequirement>('hr_document_requirements');
  }
  return rows.sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label));
}

async function currentDocs(ctx: HrContext, onboardingId: string): Promise<OnboardingDocument[]> {
  return (await ctx.repo.list<OnboardingDocument>('hr_onboarding_documents', { onboarding_id: onboardingId })).sort((a, b) =>
    b.uploaded_at.localeCompare(a.uploaded_at),
  );
}

async function sensitiveFor(ctx: HrContext, onboardingId: string): Promise<SensitiveInfo | null> {
  return (await ctx.repo.list<SensitiveInfo>('hr_sensitive_info', { onboarding_id: onboardingId }))[0] ?? null;
}

async function workspaceDepartment(ctx: HrContext, code: string | null): Promise<WorkspaceDepartment | null> {
  if (!code) return null;
  return (await ctx.repo.list<WorkspaceDepartment>('departments', { code }))[0] ?? null;
}

/** What is still missing before the new hire can submit / HR can verify. */
export function missingItems(
  o: Pick<Onboarding, 'personal'>,
  sensitive: SensitiveInfo | null,
  reqs: DocumentRequirement[],
  docs: OnboardingDocument[],
  mode: 'submit' | 'verify',
): string[] {
  const out: string[] = [];
  for (const [k, label] of PERSONAL_REQUIRED) if (!o.personal?.[k]) out.push(label);
  for (const [k, label] of SENSITIVE_REQUIRED) if (!sensitive?.[k]) out.push(label);
  for (const r of reqs.filter((x) => x.is_active && x.required)) {
    const doc = docs.find((d) => d.doc_type === r.doc_type && d.is_current);
    if (!doc || doc.status === 'rejected') out.push(r.label);
    else if (mode === 'verify' && doc.status !== 'verified') out.push(`${r.label} (not yet verified)`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// HR: start, view, edit
// ---------------------------------------------------------------------------

export async function onboardingDefaults(ctx: HrContext, appId: string) {
  await requireRecruiter(ctx);
  const app = await loadApp(ctx, appId);
  const offer = (await ctx.repo.list<Offer>('hr_offers', { application_id: appId })).find((o) => o.status === 'accepted') ?? null;
  const job = await ctx.repo.get<JobOpening & { org_department_id?: string }>('careers', app.career_id);
  const priv = await ctx.repo.get<{ hiring_manager_id: string | null }>('hr_job_private', app.career_id);
  const dept = job?.department_id ? await ctx.repo.get<OrgDepartment>('hr_org_departments', job.department_id) : null;
  return {
    joining_date: offer?.details.joining_date ?? null,
    job_title: offer?.details.designation || offer?.details.position || job?.title || null,
    employment_type: offer?.details.employment_type ?? job?.employment_type ?? 'full_time',
    org_department_id: job?.department_id ?? null,
    designation_id: job?.designation_id ?? null,
    workspace_department_code: dept?.workspace_department_code ?? null,
    // The candidate's own hiring manager (usually the job opening's) becomes the reporting manager.
    manager_id: app.hiring_manager_id ?? priv?.hiring_manager_id ?? null,
    requested_company_email: null as string | null,
  };
}

function readAssignment(ctx: HrContext, body: unknown, partial: boolean) {
  const f = fields(body);
  const out = {
    joining_date: f.date('joining_date', { required: !partial, label: 'Joining date' }),
    workspace_department_code: f.oneOf('workspace_department_code', WORKSPACES, { required: !partial, label: 'Portal workspace' }),
    org_department_id: f.text('org_department_id', { max: 64 }),
    designation_id: f.text('designation_id', { max: 64 }),
    job_title: f.text('job_title', { max: 150, required: !partial, label: 'Job title' }),
    manager_id: f.text('manager_id', { max: 64 }),
    employment_type: f.oneOf('employment_type', EMPLOYMENT_TYPES, { label: 'Employment type' }),
    requested_company_email: f.email('requested_company_email', { label: 'Company email' }),
  };
  // Same rule as the email_provisioning_requests trigger, checked while HR can still correct it.
  if (out.requested_company_email && !ctx.companyDomains.includes(out.requested_company_email.split('@')[1])) {
    f.addError('requested_company_email', `Use a company address (@${ctx.companyDomains.join(' or @')}).`);
  }
  return { f, out };
}

export async function startOnboarding(ctx: HrContext, appId: string, body: unknown): Promise<OnboardingView> {
  await requireRecruiter(ctx);
  const { f, out } = readAssignment(ctx, body, false);
  const send = f.bool('send_invitation', true);
  f.done();
  const app = await loadApp(ctx, appId);
  if (app.pipeline_status !== 'offer_accepted') throw conflict('Onboarding starts after the candidate has accepted the offer.');
  const existing = (await ctx.repo.list<Onboarding>('hr_onboarding', { application_id: appId })).find((o) => o.status !== 'cancelled');
  if (existing) throw conflict('Onboarding has already started for this candidate.', 'ONBOARDING_EXISTS');
  if (out.manager_id) await ctx.activeProfile(out.manager_id, 'The reporting manager');
  if (!(await workspaceDepartment(ctx, out.workspace_department_code))) throw invalid({ workspace_department_code: 'Unknown workspace.' });

  const offer = (await ctx.repo.list<Offer>('hr_offers', { application_id: appId })).find((o) => o.status === 'accepted') ?? null;
  const token = ctx.randomHex(32);
  const now = ctx.iso();
  const tasks: OnboardingTask[] = DEFAULT_ONBOARDING_TASKS.map((label, i) => ({ id: `t${i + 1}`, label, done: false, done_by: null, done_at: null }));
  const row = await ctx.repo.insert<Onboarding>('hr_onboarding', {
    onboarding_code: await ctx.code('ONB', 'onboarding'),
    application_id: app.id,
    candidate_id: app.candidate_id,
    offer_id: offer?.id ?? null,
    full_name: app.full_name,
    personal_email: app.email,
    status: 'invited',
    ...out,
    personal: null,
    tasks,
    token_hash: await ctx.sha256Hex(token),
    token_expires_at: new Date(ctx.now().getTime() + TOKEN_DAYS * 86_400_000).toISOString(),
    invited_at: now,
    created_by: ctx.actor.profile_id,
    created_at: now,
    updated_at: now,
  });
  await ctx.event(app, 'onboarding', `Onboarding ${row.onboarding_code} started`, { data: { onboarding_id: row.id } });
  if (send) await sendInvitation(ctx, row, token);
  return strip(row);
}

async function sendInvitation(ctx: HrContext, o: Onboarding, token: string) {
  const s = await ctx.settings();
  const msg = await ctx.sendEmail({
    key: 'onboarding_invitation',
    to: o.personal_email,
    applicationId: o.application_id,
    ctx: {
      company_name: s.company_name,
      candidate_name: o.full_name,
      position: o.job_title ?? '',
      joining_date: o.joining_date ? formatDateLong(o.joining_date) : '',
      portal_link: `${s.portal_url.replace(/\/+$/, '')}/onboarding/${token}`,
    },
  });
  await ctx.event({ id: o.application_id }, 'email', `Email sent: ${msg.subject}`, { data: { message_id: msg.id, status: msg.status } });
}

export async function listOnboarding(ctx: HrContext, query: { application_id?: string; status?: string }) {
  await requireRecruiter(ctx);
  const where: Record<string, string> = {};
  if (query.application_id) where.application_id = query.application_id;
  if (query.status) where.status = query.status;
  const rows = await ctx.repo.list<Onboarding>('hr_onboarding', where);
  const docs = await ctx.repo.list<OnboardingDocument>('hr_onboarding_documents');
  return rows
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((o) => {
      const mine = docs.filter((d) => d.onboarding_id === o.id && d.is_current);
      return {
        id: o.id,
        onboarding_code: o.onboarding_code,
        application_id: o.application_id,
        full_name: o.full_name,
        job_title: o.job_title,
        joining_date: o.joining_date,
        status: o.status,
        documents_pending: mine.filter((d) => d.status === 'pending').length,
        documents_verified: mine.filter((d) => d.status === 'verified').length,
        tasks_done: (o.tasks ?? []).filter((t) => t.done).length,
        tasks_total: (o.tasks ?? []).length,
        profile_id: o.profile_id,
        created_at: o.created_at,
      };
    });
}

export async function getOnboarding(ctx: HrContext, id: string) {
  const roles = await requireRecruiter(ctx);
  const o = await loadOnboarding(ctx, id);
  const [reqs, docs, sensitive, app] = await Promise.all([requirements(ctx), currentDocs(ctx, id), sensitiveFor(ctx, id), loadApp(ctx, o.application_id)]);
  const emailRequest = o.email_request_id ? await ctx.repo.get<EmailProvisioningRequest>('email_provisioning_requests', o.email_request_id) : null;
  const sensitiveTypes = new Set(reqs.filter((r) => r.sensitive).map((r) => r.doc_type));
  return {
    onboarding: strip(o),
    application: { id: app.id, application_code: app.application_code, pipeline_status: app.pipeline_status },
    requirements: reqs,
    documents: docs.map((d) => ({ ...d, file_path: undefined, sensitive: sensitiveTypes.has(d.doc_type) })),
    sensitive: maskedSensitive(sensitive),
    sensitive_provided: Boolean(sensitive),
    missing_for_verification: missingItems(o, sensitive, reqs, docs, 'verify'),
    email_request: emailRequest
      ? { id: emailRequest.id, status: emailRequest.status, provisioned_email: emailRequest.provisioned_email, rejection_reason: emailRequest.rejection_reason ?? null }
      : null,
    can: { reveal_sensitive: roles.isHrAdmin, view_sensitive_documents: roles.isHrAdmin, cancel: roles.isHrAdmin },
    people: Object.fromEntries((await ctx.directory()).map((p) => [p.id, p.full_name])),
  };
}

/** The administrator rejected (or cancelled) the company-account request: HR may correct it and ask again. */
async function requestWasRefused(ctx: HrContext, o: Onboarding): Promise<boolean> {
  const req = o.email_request_id ? await ctx.repo.get<EmailProvisioningRequest>('email_provisioning_requests', o.email_request_id) : null;
  return req?.status === 'rejected' || req?.status === 'cancelled';
}

export async function updateOnboarding(ctx: HrContext, id: string, body: unknown): Promise<OnboardingView> {
  await requireRecruiter(ctx);
  const { f, out } = readAssignment(ctx, body, true);
  const version = f.number('version', { int: true, min: 1 });
  f.done();
  const o = await loadOnboarding(ctx, id);
  if (!OPEN.includes(o.status) || (o.status === 'account_requested' && !(await requestWasRefused(ctx, o)))) throw conflict('This onboarding can no longer be changed.');
  if (out.manager_id) await ctx.activeProfile(out.manager_id, 'The reporting manager');
  if (out.workspace_department_code && !(await workspaceDepartment(ctx, out.workspace_department_code))) throw invalid({ workspace_department_code: 'Unknown workspace.' });
  const patch: Record<string, unknown> = { updated_at: ctx.iso() };
  for (const [k, v] of Object.entries(out)) if (f.has(k)) patch[k] = v;
  return strip(await ctx.repo.update<Onboarding>('hr_onboarding', id, patch, version ?? o.version));
}

export async function resendInvitation(ctx: HrContext, id: string): Promise<OnboardingView> {
  await requireRecruiter(ctx);
  const o = await loadOnboarding(ctx, id);
  if (!EDITABLE.includes(o.status) && o.status !== 'submitted') throw conflict('The new hire has nothing left to fill in.');
  const token = ctx.randomHex(32);
  const updated = await ctx.repo.update<Onboarding>(
    'hr_onboarding',
    id,
    { token_hash: await ctx.sha256Hex(token), token_expires_at: new Date(ctx.now().getTime() + TOKEN_DAYS * 86_400_000).toISOString(), updated_at: ctx.iso() },
    o.version,
  );
  await sendInvitation(ctx, updated, token);
  await ctx.event({ id: o.application_id }, 'onboarding', 'Onboarding link re-sent (previous link no longer works)');
  return strip(updated);
}

export async function setTask(ctx: HrContext, id: string, body: unknown): Promise<OnboardingView> {
  await requireRecruiter(ctx);
  const f = fields(body);
  const taskId = f.text('task_id', { required: true, max: 40, label: 'Task' });
  const label = f.text('label', { max: 150 });
  const done = f.bool('done');
  const remove = f.bool('remove');
  f.done();
  const o = await loadOnboarding(ctx, id);
  if (o.status === 'cancelled') throw conflict('This onboarding was cancelled.');
  let tasks = [...o.tasks];
  const existing = tasks.find((t) => t.id === taskId);
  if (remove) tasks = tasks.filter((t) => t.id !== taskId);
  else if (existing) {
    tasks = tasks.map((t) =>
      t.id === taskId ? { ...t, label: label ?? t.label, done, done_by: done ? ctx.actor.profile_id : null, done_at: done ? ctx.iso() : null } : t,
    );
  } else {
    if (!label) throw invalid({ label: 'Name the task.' });
    tasks.push({ id: `t${ctx.randomHex(4)}`, label, done: false, done_by: null, done_at: null });
  }
  return strip(await ctx.repo.update<Onboarding>('hr_onboarding', id, { tasks, updated_at: ctx.iso() }, o.version));
}

// ---------------------------------------------------------------------------
// HR: documents, sensitive data, review
// ---------------------------------------------------------------------------

async function loadDoc(ctx: HrContext, docId: string): Promise<{ doc: OnboardingDocument; sensitive: boolean }> {
  const doc = await ctx.repo.get<OnboardingDocument>('hr_onboarding_documents', docId);
  if (!doc) throw notFound('The document');
  const req = (await requirements(ctx)).find((r) => r.doc_type === doc.doc_type);
  return { doc, sensitive: req?.sensitive ?? true };
}

async function logAccess(ctx: HrContext, o: Onboarding, subject: string, purpose: string, fieldsList: string[]) {
  await ctx.repo.insert('hr_sensitive_access_log', {
    onboarding_id: o.id,
    profile_id: o.profile_id,
    subject,
    accessed_by: ctx.actor.profile_id,
    accessed_by_email: ctx.actor.email,
    purpose,
    fields: fieldsList,
    created_at: ctx.iso(),
  });
}

export async function documentLink(ctx: HrContext, docId: string) {
  await requireRecruiter(ctx);
  const { doc, sensitive } = await loadDoc(ctx, docId);
  const o = await loadOnboarding(ctx, doc.onboarding_id);
  if (sensitive) {
    await requireHrAdmin(ctx, 'open identity documents');
    await logAccess(ctx, o, `document:${doc.doc_type}`, 'Document review', [doc.doc_type]);
  }
  return { url: await ctx.files.signedUrl(doc.file_path, 300), file_name: doc.file_name, expires_in: 300 };
}

export async function reviewDocument(ctx: HrContext, docId: string, body: unknown) {
  await requireRecruiter(ctx);
  const f = fields(body);
  const decision = f.oneOf('decision', ['verified', 'rejected'] as const, { required: true, label: 'Decision' });
  const note = f.text('note', { max: 1000 });
  if (decision === 'rejected' && !note) f.addError('note', 'Tell the new hire what is wrong with this document.');
  f.done();
  const { doc, sensitive } = await loadDoc(ctx, docId);
  if (sensitive) await requireHrAdmin(ctx, 'review identity documents');
  if (!doc.is_current) throw conflict('A newer copy of this document has been uploaded.');
  const o = await loadOnboarding(ctx, doc.onboarding_id);
  if (!['submitted', 'changes_requested', 'invited'].includes(o.status)) throw conflict('Documents can be reviewed while onboarding is in progress.');
  const updated = await ctx.repo.update<OnboardingDocument>('hr_onboarding_documents', doc.id, {
    status: decision,
    review_note: note,
    reviewed_by: ctx.actor.profile_id,
    reviewed_at: ctx.iso(),
  });
  await ctx.event({ id: o.application_id }, 'onboarding', `Document ${decision}: ${doc.doc_type.replace(/_/g, ' ')}`, { reason: note });
  return { ...updated, file_path: undefined };
}

export async function revealSensitive(ctx: HrContext, id: string, body: unknown) {
  await requireHrAdmin(ctx, 'view identity and bank details');
  const f = fields(body);
  const purpose = f.requiredText('purpose', 'The reason you need these details', 300);
  f.done();
  const o = await loadOnboarding(ctx, id);
  const info = await sensitiveFor(ctx, id);
  await logAccess(ctx, o, 'sensitive_info', purpose, [...SENSITIVE_FIELDS]);
  const out = {} as Record<SensitiveField, string | null>;
  for (const k of SENSITIVE_FIELDS) out[k] = info?.[k] ?? null;
  return out;
}

export async function accessLog(ctx: HrContext, id: string) {
  await requireHrAdmin(ctx, 'see who viewed sensitive details');
  return (await ctx.repo.list('hr_sensitive_access_log', { onboarding_id: id })).sort((a, b) =>
    String((b as { created_at: string }).created_at).localeCompare(String((a as { created_at: string }).created_at)),
  );
}

export async function requestChanges(ctx: HrContext, id: string, body: unknown): Promise<OnboardingView> {
  await requireRecruiter(ctx);
  const f = fields(body);
  const note = f.requiredText('note', 'A message for the new hire', 2000);
  f.done();
  const o = await loadOnboarding(ctx, id);
  if (o.status !== 'submitted' && o.status !== 'invited') throw conflict('Changes can be requested while the information is being reviewed.');
  const [reqs, docs, sensitive] = await Promise.all([requirements(ctx), currentDocs(ctx, id), sensitiveFor(ctx, id)]);
  const items = missingItems(o, sensitive, reqs, docs, 'submit');
  const token = ctx.randomHex(32);
  const updated = await ctx.repo.update<Onboarding>(
    'hr_onboarding',
    id,
    {
      status: 'changes_requested',
      changes_note: note,
      token_hash: await ctx.sha256Hex(token),
      token_expires_at: new Date(ctx.now().getTime() + TOKEN_DAYS * 86_400_000).toISOString(),
      updated_at: ctx.iso(),
    },
    o.version,
  );
  const s = await ctx.settings();
  const list = [...items.map((i) => `• ${i}`), ...docs.filter((d) => d.is_current && d.status === 'rejected').map((d) => `• ${d.doc_type.replace(/_/g, ' ')}: ${d.review_note ?? 're-upload needed'}`)];
  const msg = await ctx.sendEmail({
    key: 'missing_documents',
    to: o.personal_email,
    applicationId: o.application_id,
    ctx: {
      company_name: s.company_name,
      candidate_name: o.full_name,
      missing_items: [note, ...new Set(list)].join('\n'),
      portal_link: `${s.portal_url.replace(/\/+$/, '')}/onboarding/${token}`,
    },
  });
  await ctx.event({ id: o.application_id }, 'onboarding', 'Changes requested from the new hire', { reason: note, data: { message_id: msg.id } });
  return strip(updated);
}

export async function verifyOnboarding(ctx: HrContext, id: string): Promise<OnboardingView> {
  await requireRecruiter(ctx);
  const o = await loadOnboarding(ctx, id);
  if (o.status !== 'submitted') throw conflict('Verify after the new hire has submitted their information.');
  const [reqs, docs, sensitive] = await Promise.all([requirements(ctx), currentDocs(ctx, id), sensitiveFor(ctx, id)]);
  const missing = missingItems(o, sensitive, reqs, docs, 'verify');
  if (missing.length) throw new HrError(409, 'ONBOARDING_INCOMPLETE', `Still needed: ${missing.join('; ')}.`, { missing });
  const updated = await ctx.repo.update<Onboarding>(
    'hr_onboarding',
    id,
    { status: 'verified', verified_at: ctx.iso(), verified_by: ctx.actor.profile_id, changes_note: null, token_hash: null, updated_at: ctx.iso() },
    o.version,
  );
  await ctx.event({ id: o.application_id }, 'onboarding', 'Onboarding information verified');
  return strip(updated);
}

/**
 * Hand over to the existing new-hire path. Exactly one employee results:
 * an existing account with the requested company email is linked once HR
 * confirms it is the same person (`link_existing`), an open request for the
 * same person is reused, otherwise one request is filed.
 */
export async function completeOnboarding(ctx: HrContext, id: string, body?: unknown): Promise<OnboardingView> {
  await requireRecruiter(ctx);
  const f = fields(body ?? {});
  const linkExisting = f.bool('link_existing', false);
  f.done();
  let o = await loadOnboarding(ctx, id);
  const retry = o.status === 'account_requested' && (await requestWasRefused(ctx, o));
  if (o.status !== 'verified' && !retry) throw conflict('Verify the onboarding information first.');
  if (!o.workspace_department_code || !o.job_title || !o.joining_date) throw invalid({ workspace_department_code: 'Set the workspace, job title and joining date first.' });
  const dept = await workspaceDepartment(ctx, o.workspace_department_code);
  if (!dept) throw invalid({ workspace_department_code: 'Unknown workspace.' });

  // Before anything is saved: linking hands over bank and identity details, so
  // the same email address alone does not prove it is the same person.
  const directory = await ctx.directory();
  const candidates = [o.requested_company_email, o.personal_email].filter(Boolean).map((e) => e!.toLowerCase());
  const existingProfile = directory.find((p) => candidates.includes(p.email.toLowerCase()));
  if (existingProfile && existingProfile.status !== 'active') {
    throw conflict(
      `${existingProfile.email} belongs to the inactive account of ${existingProfile.full_name}. Ask the administrator to reactivate it if this person is returning, or enter another company email.`,
      'ACCOUNT_INACTIVE',
    );
  }
  if (existingProfile && !linkExisting) {
    throw conflict(
      `${existingProfile.email} is already the account of ${existingProfile.full_name}. Link this onboarding to it only if they are the same person; otherwise enter another company email.`,
      'ACCOUNT_EXISTS',
    );
  }

  let app = await loadApp(ctx, o.application_id);
  if (app.pipeline_status === 'offer_accepted') {
    app = await ctx.transition(app, 'hired', 'Hired — onboarding completed', { data: { onboarding_id: o.id } });
  } else if (app.pipeline_status !== 'hired') {
    throw conflict(`The application is ${app.pipeline_status.replace(/_/g, ' ')}; it must be Offer Accepted to hire.`);
  }

  if (existingProfile) {
    o = await linkProfile(ctx, o, existingProfile, false);
    await ctx.event(app, 'onboarding', `Linked to existing employee account ${existingProfile.email}`);
    return strip(o);
  }

  const open = (await ctx.repo.list<EmailProvisioningRequest>('email_provisioning_requests', { personal_email: o.personal_email.toLowerCase() })).find(
    (r) => r.status === 'pending' || r.status === 'provisioned',
  );
  const designation = o.designation_id ? await ctx.repo.get<{ reporting_level: string }>('hr_designations', o.designation_id) : null;
  const leadNote = designation?.reporting_level === 'team_leader' ? ' Hired as Team Lead: choose that role when creating the account.' : '';
  const request =
    open ??
    (await ctx.repo.insert<EmailProvisioningRequest>('email_provisioning_requests', {
      full_name: o.full_name,
      requested_company_email: o.requested_company_email,
      personal_email: o.personal_email.toLowerCase(),
      phone: o.personal?.personal_phone ?? null,
      job_title: o.job_title,
      department_id: dept.id,
      department_code: dept.code,
      requested_by: ctx.actor.profile_id,
      notes: `New hire from onboarding ${o.onboarding_code} (${app.application_code ?? app.id}); joining ${o.joining_date}.${leadNote}`,
      status: 'pending',
      created_at: ctx.iso(),
    }));
  o = await ctx.repo.update<Onboarding>('hr_onboarding', id, { status: 'account_requested', email_request_id: request.id, updated_at: ctx.iso() }, o.version);
  await ctx.event(app, 'onboarding', open ? 'Linked to the existing company-account request' : 'Company account requested from the administrator');
  const admins = directory.filter((p) => p.status === 'active' && p.org_role === 'admin').map((p) => p.id);
  await ctx.notify(admins, 'hr.onboarding.account', `Create account: ${o.full_name}`, `${o.job_title} · joining ${o.joining_date}`, '/admin/hr/email-requests');
  // In case the account was provisioned already (reused request), link now.
  if (request.provisioned_user_id) o = await syncOne(ctx, o);
  return strip(o);
}

async function linkProfile(ctx: HrContext, o: Onboarding, p: DirectoryProfile, newAccount: boolean): Promise<Onboarding> {
  // Provisioning fills in the account's creation day and the department's team
  // lead; what HR agreed with the new hire replaces both. An employee who was
  // already here keeps their own values.
  if (newAccount) {
    await ctx.repo.updateProfileHr(p.id, {
      ...(o.joining_date ? { joined_on: o.joining_date } : {}),
      ...(o.manager_id ? { manager_id: o.manager_id } : {}),
    });
  }
  await ctx.repo.completeProfile(p.id, { manager_id: o.manager_id, joined_on: o.joining_date, job_title: o.job_title });
  const updated = await ctx.repo.update<Onboarding>(
    'hr_onboarding',
    o.id,
    { status: 'completed', profile_id: p.id, completed_at: ctx.iso(), token_hash: null, updated_at: ctx.iso() },
    o.version,
  );
  for (const info of await ctx.repo.list<SensitiveInfo>('hr_sensitive_info', { onboarding_id: o.id })) {
    await ctx.repo.update('hr_sensitive_info', info.id, { profile_id: p.id, updated_at: ctx.iso() });
  }
  // Ensure a centralized hr_employee_records row exists (1:1 with profiles; never duplicates profiles).
  const existingRec = (await ctx.repo.list<{ id: string; version: number; employment_status: string; probation_status: string }>('hr_employee_records', { profile_id: p.id }))[0];
  const marital = o.personal?.marital_status?.toLowerCase() === 'married' ? 'married' : 'single';
  if (existingRec) {
    await ctx.repo.update(
      'hr_employee_records',
      existingRec.id,
      {
        org_department_id: o.org_department_id,
        designation_id: o.designation_id,
        employment_type: o.employment_type ?? 'full_time',
        marital_status: marital,
        personal: o.personal,
        onboarding_id: o.id,
        updated_by: ctx.actor.profile_id,
        updated_at: ctx.iso(),
      },
      existingRec.version,
    );
  } else {
    await ctx.repo.insert('hr_employee_records', {
      profile_id: p.id,
      employee_code: await ctx.code('EMP', 'employee', 4, false),
      org_department_id: o.org_department_id,
      designation_id: o.designation_id,
      employment_type: o.employment_type ?? 'full_time',
      employment_status: 'probation',
      probation_status: 'in_progress',
      probation_end_date: null,
      work_location: null,
      work_arrangement: null,
      marital_status: marital,
      ssf_enrolled: true,
      ssf_number: null,
      personal: o.personal,
      onboarding_id: o.id,
      updated_by: ctx.actor.profile_id,
      created_at: ctx.iso(),
      updated_at: ctx.iso(),
    });
  }
  await ctx.repo.insert('hr_employee_history', {
    profile_id: p.id,
    kind: 'onboarding',
    summary: `Onboarding ${o.onboarding_code} completed and linked to employee profile`,
    reason: null,
    data: { onboarding_id: o.id },
    actor_id: ctx.actor.profile_id,
    actor_email: ctx.actor.email,
    actor_name: await ctx.actorName(),
    created_at: ctx.iso(),
  });
  const s = await ctx.settings();
  await ctx.sendEmail({
    key: 'onboarding_complete',
    to: o.personal_email,
    applicationId: o.application_id,
    employeeId: p.id,
    ctx: { company_name: s.company_name, employee_name: o.full_name, portal_link: s.portal_url },
  });
  await ctx.notify([o.manager_id, ...(await ctx.hrTeamIds())], 'hr.onboarding.completed', `New employee: ${o.full_name}`, o.job_title, `/hr/recruitment/onboarding/${o.id}`);
  return updated;
}

async function syncOne(ctx: HrContext, o: Onboarding): Promise<Onboarding> {
  if (o.status !== 'account_requested' || !o.email_request_id) return o;
  const req = await ctx.repo.get<EmailProvisioningRequest>('email_provisioning_requests', o.email_request_id);
  const directory = await ctx.directory();
  // Normally the provisioned account; also an account an admin created another
  // way (e.g. an invitation) with the requested company email — never a second one.
  const emails = [req?.provisioned_email, o.requested_company_email].filter(Boolean).map((e) => e!.toLowerCase());
  const profile =
    (req?.provisioned_user_id ? directory.find((p) => p.id === req.provisioned_user_id) : undefined) ??
    directory.find((p) => emails.includes(p.email.toLowerCase()));
  if (!profile || profile.status !== 'active') return o;
  const linked = await linkProfile(ctx, o, profile, true);
  await ctx.event({ id: o.application_id }, 'onboarding', `Employee account created: ${profile.email}`);
  return linked;
}

/** The administrator refused the account: back to HR, who can correct it and ask again. */
async function returnToHr(ctx: HrContext, o: Onboarding): Promise<void> {
  const req = await ctx.repo.get<EmailProvisioningRequest>('email_provisioning_requests', o.email_request_id!);
  await ctx.repo.update<Onboarding>('hr_onboarding', o.id, { status: 'verified', updated_at: ctx.iso() }, o.version);
  const reason = req?.rejection_reason ?? null;
  await ctx.event({ id: o.application_id }, 'onboarding', `Company account request ${req?.status}`, { reason });
  await ctx.notify(await ctx.hrTeamIds(), 'hr.onboarding.account_rejected', `Company account ${req?.status}: ${o.full_name}`, reason ?? 'Correct the details and request it again.', `/hr/recruitment/onboarding/${o.id}`);
}

/** Scheduled: link onboarding records whose company account has been provisioned. */
export async function syncProvisionedAccounts(ctx: HrContext): Promise<number> {
  let n = 0;
  for (const o of await ctx.repo.list<Onboarding>('hr_onboarding', { status: 'account_requested' })) {
    // runScheduled already runs inside one transaction.
    if (await requestWasRefused(ctx, o)) {
      await returnToHr(ctx, o);
      continue;
    }
    const after = await syncOne(ctx, await loadOnboarding(ctx, o.id));
    if (after.status === 'completed') n += 1;
  }
  return n;
}

export async function cancelOnboarding(ctx: HrContext, id: string, body: unknown): Promise<OnboardingView> {
  await requireHrAdmin(ctx, 'cancel onboarding');
  const f = fields(body);
  const reason = f.requiredText('reason', 'A reason', 2000);
  f.done();
  const o = await loadOnboarding(ctx, id);
  if (o.status === 'completed' || o.status === 'cancelled' || o.status === 'account_requested') {
    throw conflict('Onboarding can be cancelled before the company account is requested.');
  }
  const updated = await ctx.repo.update<Onboarding>('hr_onboarding', id, { status: 'cancelled', token_hash: null, updated_at: ctx.iso() }, o.version);
  await ctx.event({ id: o.application_id }, 'onboarding', 'Onboarding cancelled', { reason });
  return strip(updated);
}

// ---------------------------------------------------------------------------
// Document requirements (configurable)
// ---------------------------------------------------------------------------

export async function listRequirements(ctx: HrContext) {
  await requireRecruiter(ctx);
  return requirements(ctx);
}

export async function saveRequirement(ctx: HrContext, id: string | null, body: unknown) {
  await requireHrAdmin(ctx, 'change document requirements');
  const f = fields(body);
  const label = f.requiredText('label', 'Document name', 150);
  const description = f.text('description', { max: 500 });
  const required = f.bool('required');
  const sensitive = f.bool('sensitive');
  const isActive = f.bool('is_active', true);
  const sortOrder = f.number('sort_order', { int: true, min: 0, max: 1000 }) ?? 100;
  let docType = f.text('doc_type', { max: 40 });
  f.done();
  const all = await requirements(ctx);
  if (id) {
    const row = all.find((r) => r.id === id);
    if (!row) throw notFound('The document requirement');
    return ctx.repo.update('hr_document_requirements', id, { label, description, required, sensitive, is_active: isActive, sort_order: sortOrder, updated_at: ctx.iso() });
  }
  docType = (docType || label).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
  if (!docType) throw invalid({ label: 'Use letters or numbers in the name.' });
  if (all.some((r) => r.doc_type === docType)) throw conflict('A document with this name already exists.');
  return ctx.repo.insert('hr_document_requirements', { doc_type: docType, label, description, required, sensitive, is_active: isActive, sort_order: sortOrder, updated_at: ctx.iso() });
}

// ---------------------------------------------------------------------------
// Public: the new hire's secure link
// ---------------------------------------------------------------------------

async function byToken(ctx: HrContext, token: string): Promise<Onboarding> {
  const hash = await ctx.sha256Hex(token);
  const row = (await ctx.repo.list<Onboarding>('hr_onboarding', { token_hash: hash }))[0];
  if (!row) throw new HrError(404, 'NOT_FOUND', 'This onboarding link is not valid. Please use the latest link from your email.');
  if (row.token_expires_at && row.token_expires_at < ctx.iso()) {
    throw new HrError(410, 'LINK_EXPIRED', 'This onboarding link has expired. Please ask our HR team for a new one.');
  }
  return loadOnboarding(ctx, row.id);
}

export async function publicGetOnboarding(ctx: HrContext, token: string) {
  const o = await byToken(ctx, token);
  const [reqs, docs, sensitive] = await Promise.all([requirements(ctx), currentDocs(ctx, o.id), sensitiveFor(ctx, o.id)]);
  const s = await ctx.settings();
  return {
    company_name: s.company_name,
    full_name: o.full_name,
    job_title: o.job_title,
    joining_date: o.joining_date,
    status: o.status,
    editable: EDITABLE.includes(o.status),
    changes_note: o.status === 'changes_requested' ? o.changes_note : null,
    personal: o.personal,
    // The new hire never gets identifiers back over the link: only whether each is on file.
    sensitive_on_file: Object.fromEntries(SENSITIVE_FIELDS.map((k) => [k, Boolean(sensitive?.[k])])) as Record<SensitiveField, boolean>,
    requirements: reqs
      .filter((r) => r.is_active)
      .map((r) => {
        const d = docs.find((x) => x.doc_type === r.doc_type && x.is_current);
        return {
          doc_type: r.doc_type,
          label: r.label,
          description: r.description,
          required: r.required,
          uploaded: d ? { file_name: d.file_name, status: d.status, review_note: d.status === 'rejected' ? d.review_note : null, uploaded_at: d.uploaded_at } : null,
        };
      }),
    missing: missingItems(o, sensitive, reqs, docs, 'submit'),
  };
}

function requireEditable(o: Onboarding) {
  if (!EDITABLE.includes(o.status)) {
    throw new HrError(409, 'NOT_EDITABLE', o.status === 'submitted' ? 'You have already submitted your information. HR will contact you if anything else is needed.' : 'This onboarding can no longer be changed.');
  }
}

export async function publicSaveOnboarding(ctx: HrContext, token: string, body: unknown) {
  const o = await byToken(ctx, token);
  requireEditable(o);
  const f = fields(body);
  const today = ctx.today();
  const personal: OnboardingPersonal = {
    date_of_birth: f.date('date_of_birth', { label: 'Date of birth' }),
    gender: f.oneOf('gender', ['female', 'male', 'other', 'prefer_not_to_say'] as const, { label: 'Gender' }),
    marital_status: f.oneOf('marital_status', ['single', 'married', 'other', 'prefer_not_to_say'] as const, { label: 'Marital status' }),
    permanent_address: f.text('permanent_address', { max: 300 }),
    current_address: f.text('current_address', { max: 300 }),
    personal_phone: f.phone('personal_phone'),
    emergency_contact_name: f.text('emergency_contact_name', { max: 150 }),
    emergency_contact_relation: f.text('emergency_contact_relation', { max: 80 }),
    emergency_contact_phone: f.phone('emergency_contact_phone'),
  };
  if (personal.date_of_birth && (personal.date_of_birth > today || personal.date_of_birth < '1940-01-01')) f.addError('date_of_birth', 'Enter a valid date of birth.');
  const sens: Partial<Record<SensitiveField, string | null>> = {};
  const pattern: Partial<Record<SensitiveField, [RegExp, string]>> = {
    citizenship_no: [/^[0-9][0-9/\- ]{2,29}$/, 'Use the number as printed (digits, / or -).'],
    pan_no: [/^[0-9]{9}$/, 'A PAN has 9 digits.'],
    bank_account_no: [/^[A-Za-z0-9 -]{6,34}$/, 'Enter the account number (letters, digits, - only).'],
  };
  for (const k of SENSITIVE_FIELDS) {
    if (!f.has(k)) continue;
    const v = k === 'citizenship_issue_date' ? f.date(k, { label: 'Issue date' }) : f.text(k, { max: 150 });
    if (!v) continue; // blank = keep what is on file (values are never sent back to the browser)
    const rule = pattern[k];
    if (rule && !rule[0].test(v)) f.addError(k, rule[1]);
    sens[k] = v.trim();
  }
  f.done();
  const merged: OnboardingPersonal = { ...(o.personal ?? ({} as OnboardingPersonal)) };
  for (const [k, v] of Object.entries(personal) as Array<[keyof OnboardingPersonal, string | null]>) if (f.has(k)) merged[k] = v;
  await ctx.repo.update<Onboarding>('hr_onboarding', o.id, { personal: merged, updated_at: ctx.iso() }, o.version);
  if (Object.keys(sens).length) {
    const existing = await sensitiveFor(ctx, o.id);
    if (existing) await ctx.repo.update('hr_sensitive_info', existing.id, { ...sens, updated_at: ctx.iso(), updated_by: null });
    else await ctx.repo.insert('hr_sensitive_info', { onboarding_id: o.id, profile_id: null, ...sens, updated_at: ctx.iso(), updated_by: null });
  }
  return publicGetOnboarding(ctx, token);
}

export async function publicUploadDocument(ctx: HrContext, token: string, body: unknown) {
  const o = await byToken(ctx, token);
  requireEditable(o);
  const f = fields(body);
  const docType = f.text('doc_type', { required: true, max: 40, label: 'Document' });
  f.done();
  const req = (await requirements(ctx)).find((r) => r.doc_type === docType && r.is_active);
  if (!req) throw invalid({ doc_type: 'Unknown document.' });
  const file = readUpload((body as Record<string, unknown>).file, DOC_TYPES, DOC_MAX_BYTES, 'Document');
  const ext = DOC_TYPES[file.type].ext;
  const path = `onboarding/${o.id}/${req.doc_type}-${ctx.randomHex(6)}.${ext}`;
  await ctx.files.put(path, file.bytes, file.type);
  for (const d of await ctx.repo.list<OnboardingDocument>('hr_onboarding_documents', { onboarding_id: o.id, doc_type: req.doc_type, is_current: true })) {
    await ctx.repo.update('hr_onboarding_documents', d.id, { is_current: false });
  }
  await ctx.repo.insert('hr_onboarding_documents', {
    onboarding_id: o.id,
    doc_type: req.doc_type,
    file_path: path,
    file_name: safeFileName(file.name, ext),
    mime: file.type,
    size_bytes: file.bytes.length,
    status: 'pending',
    review_note: null,
    reviewed_by: null,
    reviewed_at: null,
    uploaded_at: ctx.iso(),
    is_current: true,
  });
  return publicGetOnboarding(ctx, token);
}

export async function publicSubmit(ctx: HrContext, token: string) {
  const o = await byToken(ctx, token);
  requireEditable(o);
  const [reqs, docs, sensitive] = await Promise.all([requirements(ctx), currentDocs(ctx, o.id), sensitiveFor(ctx, o.id)]);
  const missing = missingItems(o, sensitive, reqs, docs, 'submit');
  if (missing.length) throw new HrError(422, 'INCOMPLETE', `Please complete: ${missing.join('; ')}.`, { missing, fields: {} });
  await ctx.repo.update<Onboarding>('hr_onboarding', o.id, { status: 'submitted', submitted_at: ctx.iso(), updated_at: ctx.iso() }, o.version);
  await ctx.event({ id: o.application_id }, 'onboarding', 'New hire submitted onboarding information');
  await ctx.notify(await ctx.hrTeamIds(), 'hr.onboarding.submitted', `Onboarding to review: ${o.full_name}`, o.onboarding_code, `/hr/recruitment/onboarding/${o.id}`);
  return publicGetOnboarding(ctx, token);
}
