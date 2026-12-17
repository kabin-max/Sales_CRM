/**
 * HRMS — templates, previews and candidate emails; settings; role grants;
 * the caller's notifications.
 *
 * Candidate emails are rendered only from `candidateContext` — name, job,
 * reference and company. Internal notes, rejection reasons and interview
 * feedback are not in it, so no template (system or HR-edited) can expose them.
 */
import type { HrContext } from './context.ts';
import { normalizeJob } from './jobs.ts';
import { ensure } from './policy.ts';
import { loadApp } from './recruitment.ts';
import { DEFAULT_TEMPLATES, renderTemplate, unknownVariables, type Rendered, type TemplateContext } from './templates.ts';
import { fields } from './validate.ts';
import {
  conflict,
  DEFAULT_SETTINGS,
  GRANTABLE_ROLES,
  HrError,
  notFound,
  TEMPLATE_KEYS,
  type Application,
  type EmailMessage,
  type EmailTemplate,
  type HrSettings,
  type JobOpening,
  type Notification,
  type RoleGrant,
  type TemplateKey,
} from './types.ts';

export async function candidateContext(ctx: HrContext, app: Application): Promise<TemplateContext> {
  const settings = await ctx.settings();
  const job = await ctx.repo.get<JobOpening>('careers', app.career_id);
  return {
    company_name: settings.company_name,
    candidate_name: app.full_name,
    job_title: job ? normalizeJob(job).title : '',
    position: job ? normalizeJob(job).title : '',
    application_code: app.application_code ?? '',
  };
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

/** System templates that have never been edited are served from DEFAULT_TEMPLATES. */
export async function listTemplates(ctx: HrContext): Promise<Array<EmailTemplate & { is_default: boolean }>> {
  const roles = await ctx.roles();
  ensure(roles.isRecruiter, 'Only the HR team can see email templates.');
  const stored = await ctx.repo.list<EmailTemplate>('hr_email_templates');
  const out: Array<EmailTemplate & { is_default: boolean }> = stored.map((t) => ({ ...t, is_default: false }));
  for (const seed of DEFAULT_TEMPLATES) {
    if (!stored.some((t) => t.key === seed.key)) {
      out.push({ ...seed, id: `default:${seed.key}`, is_active: true, updated_by: null, updated_at: '', is_default: true });
    }
  }
  return out.sort((a, b) => a.category.localeCompare(b.category) || a.key.localeCompare(b.key) || a.name.localeCompare(b.name));
}

export async function saveTemplate(ctx: HrContext, id: string | null, body: unknown): Promise<EmailTemplate> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin, 'Only an HR administrator can edit email templates.');
  const f = fields(body);
  const key = f.oneOf('key', TEMPLATE_KEYS, { required: !id, label: 'Template type' });
  const name = f.requiredText('name', 'Template name', 120);
  const subject = f.requiredText('subject', 'Subject', 300);
  const text = f.requiredText('body', 'Message', 20000);
  const isActive = f.bool('is_active', true);
  const unknown = [...unknownVariables(subject), ...unknownVariables(text)];
  if (unknown.length) f.addError('body', `Unknown variables: ${unknown.map((u) => `{{${u}}}`).join(', ')}`);
  f.done();

  // Editing a default for the first time stores it.
  if (id && id.startsWith('default:')) {
    const seedKey = id.slice('default:'.length) as TemplateKey;
    const seed = DEFAULT_TEMPLATES.find((t) => t.key === seedKey);
    if (!seed) throw notFound('The template');
    return ctx.repo.insert<EmailTemplate>('hr_email_templates', {
      key: seed.key,
      name,
      category: seed.category,
      subject,
      body: text,
      is_active: true,
      updated_by: ctx.actor.email,
      updated_at: ctx.iso(),
    });
  }
  if (id) {
    const current = await ctx.repo.get<EmailTemplate>('hr_email_templates', id);
    if (!current) throw notFound('The template');
    if (!isActive && current.key !== 'rejection') throw conflict('Only extra rejection templates can be switched off.');
    return ctx.repo.update<EmailTemplate>('hr_email_templates', id, { name, subject, body: text, is_active: isActive, updated_by: ctx.actor.email, updated_at: ctx.iso() });
  }
  // New templates: only additional rejection variants.
  if (key !== 'rejection') throw conflict('Add new variants for rejection emails only; edit the other templates in place.');
  const seed = DEFAULT_TEMPLATES.find((t) => t.key === 'rejection')!;
  return ctx.repo.insert<EmailTemplate>('hr_email_templates', {
    key: 'rejection',
    name,
    category: seed.category,
    subject,
    body: text,
    is_active: isActive,
    updated_by: ctx.actor.email,
    updated_at: ctx.iso(),
  });
}

// ---------------------------------------------------------------------------
// Preview and send (candidate)
// ---------------------------------------------------------------------------

const CANDIDATE_SENDABLE: TemplateKey[] = ['application_shortlisted', 'selection_notification', 'rejection'];

export async function previewEmail(ctx: HrContext, appId: string, body: unknown): Promise<Rendered & { to: string; template_subject: string; template_body: string }> {
  const roles = await ctx.roles();
  ensure(roles.isRecruiter, 'Only the HR team can prepare candidate emails.');
  const f = fields(body);
  const key = f.oneOf('template_key', TEMPLATE_KEYS, { required: true, label: 'Template' });
  const templateId = f.text('template_id', { max: 64 });
  const extraRaw = (f.raw('context') ?? {}) as Record<string, unknown>;
  // HR's edited wording, previewed before sending (same rules as sending).
  const subjectEdit = f.text('subject', { max: 300 });
  const bodyEdit = f.text('body', { max: 20000 });
  f.done();
  const app = await loadApp(ctx, appId);
  const stored = await ctx.template(key!, templateId && !templateId.startsWith('default:') ? templateId : null);
  if (subjectEdit && bodyEdit) {
    const unknown = [...unknownVariables(subjectEdit), ...unknownVariables(bodyEdit)];
    if (unknown.length) throw new HrError(422, 'VALIDATION', `Unknown variables: ${unknown.join(', ')}`, { fields: { body: 'Remove unknown {{variables}}.' } });
  }
  const t = subjectEdit && bodyEdit ? { subject: subjectEdit, body: bodyEdit } : stored;
  // Extra values (interview details on the scheduling form) may fill
  // non-sensitive variables only.
  const allowedExtra = ['interview_round', 'interview_date', 'interview_time', 'interview_mode', 'meeting_details', 'interview_instructions', 'offer_expiry', 'joining_date', 'position'];
  const extra: TemplateContext = {};
  for (const k of allowedExtra) if (typeof extraRaw[k] === 'string') (extra as Record<string, string>)[k] = String(extraRaw[k]).slice(0, 500);
  const rendered = renderTemplate(t.subject, t.body, { ...(await candidateContext(ctx, app)), ...extra });
  return { ...rendered, to: app.email, template_subject: stored.subject, template_body: stored.body };
}

export async function sendCandidateEmail(ctx: HrContext, appId: string, body: unknown): Promise<EmailMessage> {
  const roles = await ctx.roles();
  ensure(roles.isRecruiter, 'Only the HR team can email candidates.');
  const f = fields(body);
  const key = f.oneOf('template_key', CANDIDATE_SENDABLE, { required: true, label: 'Template' });
  const templateId = f.text('template_id', { max: 64 });
  const subject = f.text('subject', { max: 300 });
  const text = f.text('body', { max: 20000 });
  f.done();
  const app = await loadApp(ctx, appId);
  if (key === 'rejection' && app.pipeline_status !== 'rejected') throw conflict('Reject the application before sending a rejection email.');
  if (key === 'selection_notification' && !['selected', 'offer_sent', 'offer_accepted'].includes(app.pipeline_status)) {
    throw conflict('Selection emails can only go to selected candidates.');
  }
  if (key === 'application_shortlisted' && app.pipeline_status === 'rejected') throw conflict('This candidate has been rejected.');
  if ((subject && !text) || (!subject && text)) throw new HrError(422, 'VALIDATION', 'Edit both the subject and the message, or neither.', { fields: { body: 'Required with a subject.' } });
  if (subject && text) {
    const unknown = [...unknownVariables(subject), ...unknownVariables(text)];
    if (unknown.length) throw new HrError(422, 'VALIDATION', `Unknown variables: ${unknown.join(', ')}`, { fields: { body: 'Remove unknown {{variables}}.' } });
  }
  const msg = await ctx.sendEmail({
    key: key!,
    to: app.email,
    applicationId: app.id,
    ctx: await candidateContext(ctx, app),
    templateId: templateId && !templateId.startsWith('default:') ? templateId : null,
    override: subject && text ? { subject, body: text } : null,
  });
  await ctx.event(app, 'email', `Email sent: ${msg.subject}`, { data: { message_id: msg.id, status: msg.status } });
  return msg;
}

// ---------------------------------------------------------------------------
// Settings and role grants
// ---------------------------------------------------------------------------

export async function getSettings(ctx: HrContext): Promise<HrSettings> {
  const roles = await ctx.roles();
  ensure(roles.isRecruiter, 'Only the HR team can see HR settings.');
  return ctx.settings();
}

export async function saveSettings(ctx: HrContext, body: unknown): Promise<HrSettings> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin, 'Only an HR administrator can change HR settings.');
  const cur = await ctx.settings();
  const f = fields(body);
  const patch = {
    company_name: f.requiredText('company_name', 'Company name', 150),
    portal_url: f.url('portal_url', { required: true, label: 'Portal URL' })!.replace(/\/+$/, ''),
    offers_require_approval: f.bool('offers_require_approval', cur.offers_require_approval),
    retention_days: f.number('retention_days', { required: true, min: 30, max: 3650, int: true, label: 'Retention period' })!,
    hr_notification_email: f.email('hr_notification_email', { label: 'HR notification email' }),
    ats_enabled: f.bool('ats_enabled', cur.ats_enabled),
    ats_pass_threshold:
      f.number('ats_pass_threshold', { min: 1, max: 100, int: true, label: 'CV screening pass threshold (%)' }) ?? cur.ats_pass_threshold,
    ats_auto_shortlist_email: f.bool('ats_auto_shortlist_email', cur.ats_auto_shortlist_email),
    ats_auto_reject_email: f.bool('ats_auto_reject_email', cur.ats_auto_reject_email),
  };
  f.done();
  const rows = await ctx.repo.list<HrSettings & { id: string }>('hr_settings');
  const saved = rows[0]
    ? await ctx.repo.update<HrSettings>('hr_settings', rows[0].id, { ...patch, updated_at: ctx.iso() })
    : await ctx.repo.insert<HrSettings>('hr_settings', { ...DEFAULT_SETTINGS, ...patch, updated_at: ctx.iso() });
  return { ...DEFAULT_SETTINGS, ...saved };
}

export async function listGrants(ctx: HrContext): Promise<RoleGrant[]> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin, 'Only an HR administrator can see role assignments.');
  return ctx.repo.list<RoleGrant>('hr_role_grants');
}

export async function addGrant(ctx: HrContext, body: unknown): Promise<RoleGrant> {
  const roles = await ctx.roles();
  const f = fields(body);
  const profileId = f.text('profile_id', { required: true, label: 'Employee', max: 64 });
  const role = f.oneOf('role', GRANTABLE_ROLES, { required: true, label: 'Role' });
  f.done();
  // Approval and finance powers are an admin decision; HR admins may add recruiters.
  ensure(roles.isAdmin || (roles.isHrAdmin && role === 'recruiter'), 'Only an administrator can grant this role.');
  await ctx.activeProfile(profileId!, 'The employee');
  const existing = await ctx.repo.list<RoleGrant>('hr_role_grants', { profile_id: profileId!, role: role! });
  if (existing.length) throw conflict('This employee already has that role.');
  return ctx.repo.insert<RoleGrant>('hr_role_grants', { profile_id: profileId, role, created_by: ctx.actor.email, created_at: ctx.iso() });
}

export async function removeGrant(ctx: HrContext, id: string): Promise<void> {
  const roles = await ctx.roles();
  const grant = await ctx.repo.get<RoleGrant>('hr_role_grants', id);
  if (!grant) throw notFound('The role assignment');
  ensure(roles.isAdmin || (roles.isHrAdmin && grant.role === 'recruiter'), 'Only an administrator can remove this role.');
  await ctx.repo.remove('hr_role_grants', id);
}

// ---------------------------------------------------------------------------
// Notifications (the caller's own)
// ---------------------------------------------------------------------------

export async function myNotifications(ctx: HrContext): Promise<Notification[]> {
  if (!ctx.actor.profile_id) return [];
  const rows = await ctx.repo.list<Notification>('notifications', { user_id: ctx.actor.profile_id });
  return rows.filter((n) => n.type.startsWith('hr.')).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 50);
}

export async function markNotificationRead(ctx: HrContext, id: string): Promise<void> {
  const n = await ctx.repo.get<Notification>('notifications', id);
  if (!n || n.user_id !== ctx.actor.profile_id) throw notFound('The notification');
  if (!n.read_at) await ctx.repo.update('notifications', id, { read_at: ctx.iso() });
}

