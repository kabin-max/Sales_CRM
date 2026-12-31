/**
 * HRMS — per-request context shared by every service module: who is calling,
 * their resolved roles, the clock, and the helpers that keep side effects
 * consistent (timeline events, notifications, recorded emails, status changes).
 */
import { assertTransition, legacyStageFor } from './pipeline.ts';
import { isHiringPanelEligible, resolveRoles, type ResolvedRoles } from './policy.ts';
import type { AtsProvider, FileStore, HrRepo, Mailer } from './repo.ts';
import { renderTemplate, type TemplateContext } from './templates.ts';
import { DEFAULT_TEMPLATES } from './templates.ts';
import {
  DEFAULT_SETTINGS,
  HrError,
  type Actor,
  type Application,
  type ApplicationEvent,
  type DirectoryProfile,
  type EmailMessage,
  type EmailTemplate,
  type EventKind,
  type HrSettings,
  type PipelineStatus,
  type RoleGrant,
  type TemplateKey,
} from './types.ts';

/** Nepal has no DST: UTC+05:45 all year. */
export const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000;

export interface HrDeps {
  actor: Actor;
  repo: HrRepo;
  files: FileStore;
  mailer: Mailer;
  ats?: AtsProvider | null;
  now?: () => Date;
  /** Random bytes as hex (tokens). Injected so tests are deterministic. */
  randomHex?: (bytes: number) => string;
  sha256Hex?: (text: string) => Promise<string>;
  requestId?: string;
  /** Domains a company email may use (ALLOWED_EMAIL_DOMAINS). */
  companyDomains?: string[];
}

function defaultRandomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function defaultSha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Removes offer / onboarding link tokens (64 hex characters) from text that is kept. */
export function redactLinkTokens(text: string): string {
  return text.replace(/[a-f0-9]{64,}/gi, '[link removed]');
}

export class HrContext {
  readonly actor: Actor;
  readonly repo: HrRepo;
  readonly files: FileStore;
  readonly mailer: Mailer;
  readonly ats: AtsProvider | null;
  readonly now: () => Date;
  readonly randomHex: (bytes: number) => string;
  readonly sha256Hex: (text: string) => Promise<string>;
  readonly companyDomains: string[];
  private rolesCache: ResolvedRoles | null = null;
  private directoryCache: DirectoryProfile[] | null = null;
  private settingsCache: HrSettings | null = null;

  constructor(deps: HrDeps) {
    this.actor = deps.actor;
    this.repo = deps.repo;
    this.files = deps.files;
    this.mailer = deps.mailer;
    this.ats = deps.ats ?? null;
    this.now = deps.now ?? (() => new Date());
    this.randomHex = deps.randomHex ?? defaultRandomHex;
    this.sha256Hex = deps.sha256Hex ?? defaultSha256Hex;
    this.companyDomains = deps.companyDomains?.length ? deps.companyDomains : ['digosolution.com'];
  }

  // ---- time ---------------------------------------------------------------

  iso(): string {
    return this.now().toISOString();
  }

  /** Today's date in Nepal (YYYY-MM-DD). */
  today(): string {
    return new Date(this.now().getTime() + NEPAL_OFFSET_MS).toISOString().slice(0, 10);
  }

  year(): number {
    return Number(this.today().slice(0, 4));
  }

  // ---- who ----------------------------------------------------------------

  async roles(): Promise<ResolvedRoles> {
    if (!this.rolesCache) {
      const grants = await this.repo.list<RoleGrant>('hr_role_grants');
      this.rolesCache = resolveRoles(this.actor, grants);
    }
    return this.rolesCache;
  }

  async directory(): Promise<DirectoryProfile[]> {
    if (!this.directoryCache) this.directoryCache = await this.repo.profiles();
    return this.directoryCache;
  }

  async profile(id: string | null | undefined): Promise<DirectoryProfile | null> {
    if (!id) return null;
    return (await this.directory()).find((p) => p.id === id) ?? null;
  }

  async activeProfile(id: string, label: string): Promise<DirectoryProfile> {
    const p = await this.profile(id);
    if (!p || p.status !== 'active') throw new HrError(422, 'VALIDATION', `${label} must be an active employee.`, { fields: {} });
    return p;
  }

  /** An active team lead, HR member or admin (interviewers and hiring managers). */
  async hiringPanelProfile(id: string, label: string, field?: string): Promise<DirectoryProfile> {
    const p = await this.activeProfile(id, label);
    if (!isHiringPanelEligible(p)) {
      const message = `${label} must be a department team lead, an HR member or an admin.`;
      throw new HrError(422, 'VALIDATION', message, { fields: field ? { [field]: message } : {} });
    }
    return p;
  }

  async actorName(): Promise<string> {
    if (this.actor.full_name) return this.actor.full_name;
    const p = await this.profile(this.actor.profile_id);
    return p?.full_name || this.actor.email;
  }

  // ---- settings -----------------------------------------------------------

  async settings(): Promise<HrSettings> {
    if (!this.settingsCache) {
      const rows = await this.repo.list<HrSettings & { id: string }>('hr_settings');
      this.settingsCache = { ...DEFAULT_SETTINGS, ...(rows[0] ?? {}) };
    }
    return this.settingsCache;
  }

  // ---- codes --------------------------------------------------------------

  async code(prefix: string, counter: string, width = 4, withYear = true, repo: HrRepo = this.repo): Promise<string> {
    const n = await repo.nextNumber(withYear ? `${counter}:${this.year()}` : counter);
    const num = String(n).padStart(width, '0');
    return withYear ? `${prefix}-${this.year()}-${num}` : `${prefix}-${num}`;
  }

  // ---- timeline -----------------------------------------------------------

  async event(
    app: Pick<Application, 'id'>,
    kind: EventKind,
    summary: string,
    extra: { from?: PipelineStatus | null; to?: PipelineStatus | null; reason?: string | null; data?: Record<string, unknown> | null } = {},
    repo: HrRepo = this.repo,
  ): Promise<ApplicationEvent> {
    return repo.insert<ApplicationEvent>('hr_application_events', {
      application_id: app.id,
      kind,
      from_status: extra.from ?? null,
      to_status: extra.to ?? null,
      summary,
      reason: extra.reason ?? null,
      data: extra.data ?? null,
      actor_id: this.actor.profile_id,
      actor_email: this.actor.email,
      actor_name: await this.actorName(),
      created_at: this.iso(),
    });
  }

  /**
   * The only way an application's status changes. Validates the transition,
   * keeps the legacy column in step and writes the timeline entry.
   */
  async transition(
    app: Application,
    to: PipelineStatus,
    summary: string,
    opts: { reason?: string | null; patch?: Partial<Application>; repo?: HrRepo; data?: Record<string, unknown> } = {},
  ): Promise<Application> {
    const repo = opts.repo ?? this.repo;
    assertTransition(app.pipeline_status, to);
    const updated = await repo.update<Application>(
      'career_applications',
      app.id,
      {
        ...(opts.patch ?? {}),
        pipeline_status: to,
        status: legacyStageFor(to),
        status_changed_at: this.iso(),
        updated_at: this.iso(),
      },
      app.version,
    );
    await this.event(app, 'status', summary, { from: app.pipeline_status, to, reason: opts.reason ?? null, data: opts.data ?? null }, repo);
    return updated;
  }

  // ---- notifications ------------------------------------------------------

  async notify(userIds: Iterable<string | null | undefined>, type: string, title: string, body: string | null, link: string | null): Promise<void> {
    const ids = new Set([...userIds].filter((id): id is string => Boolean(id) && id !== this.actor.profile_id));
    await Promise.all(
      [...ids].map((id) => this.repo.insert('notifications', { user_id: id, type, title, body, link, read_at: null, created_at: this.iso() })),
    );
  }

  async hrTeamIds(): Promise<string[]> {
    const [grants, directory] = await Promise.all([this.repo.list<RoleGrant>('hr_role_grants'), this.directory()]);
    const granted = new Set(grants.filter((g) => g.role === 'hr_admin' || g.role === 'recruiter').map((g) => g.profile_id));
    return directory
      .filter((p) => p.status === 'active' && (p.department_code === 'hr' || granted.has(p.id)))
      .map((p) => p.id);
  }

  // ---- email --------------------------------------------------------------

  async template(key: TemplateKey, templateId?: string | null): Promise<Pick<EmailTemplate, 'subject' | 'body' | 'key' | 'name'>> {
    const rows = await this.repo.list<EmailTemplate>('hr_email_templates', { key });
    const chosen = templateId ? rows.find((r) => r.id === templateId && r.is_active) : rows.find((r) => r.is_active);
    if (templateId && !chosen) throw new HrError(404, 'NOT_FOUND', 'That email template was not found.');
    if (chosen) return chosen;
    const seed = DEFAULT_TEMPLATES.find((t) => t.key === key);
    if (!seed) throw new HrError(500, 'NO_TEMPLATE', `No template for ${key}.`);
    return seed;
  }

  /**
   * Renders (or takes HR's edited subject/body from the preview), sends and
   * records the email against the candidate / employee. Never throws on a
   * delivery failure: the recorded status says what happened. The recorded copy
   * leaves out personal link tokens, which only the recipient may have.
   */
  async sendEmail(params: {
    key: TemplateKey | 'custom';
    to: string;
    ctx: TemplateContext;
    templateId?: string | null;
    override?: { subject: string; body: string } | null;
    applicationId?: string | null;
    employeeId?: string | null;
    attachments?: Array<{ filename: string; content: Uint8Array }>;
  }): Promise<EmailMessage> {
    let subject: string;
    let body: string;
    if (params.override) {
      subject = params.override.subject;
      body = params.override.body;
    } else {
      if (params.key === 'custom') throw new HrError(422, 'VALIDATION', 'A custom email needs a subject and a message.', { fields: {} });
      const t = await this.template(params.key, params.templateId);
      subject = t.subject;
      body = t.body;
    }
    const rendered = renderTemplate(subject, body, params.ctx);
    const result = await this.mailer.send({
      to: params.to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      attachments: params.attachments,
    });
    return this.repo.insert<EmailMessage>('hr_email_messages', {
      application_id: params.applicationId ?? null,
      employee_id: params.employeeId ?? null,
      template_key: params.key,
      to_email: params.to,
      subject: redactLinkTokens(rendered.subject),
      body_text: redactLinkTokens(rendered.text),
      status: result.status,
      error: result.error ?? null,
      provider: result.provider,
      sent_by_id: this.actor.profile_id,
      sent_by_name: await this.actorName(),
      created_at: this.iso(),
    });
  }
}
