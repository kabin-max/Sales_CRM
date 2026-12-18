/**
 * Social media publishing service (CRM side of the n8n integration).
 *
 * Runtime-neutral: Web Crypto + fetch only, so the same code runs in the
 * `social-publish` Edge Function (Deno), the Vite dev API (Node) and Vitest.
 * Persistence and media storage are injected (PublishRepo, MediaResolver), so
 * neither Supabase nor a specific storage backend is hard-coded here.
 *
 * Flow:
 *   CRM UI → requestPublish / schedule → targets (brand × platform) claimed
 *   atomically → signed POST to the n8n webhook → n8n publishes → signed
 *   callback (or synchronous results) → applyResults → aggregate content status.
 *
 * Guarantees:
 *   - A target is "published" only with a platform post id from the automation.
 *   - A target is never dispatched twice at once (conditional claim), and a
 *     published target is never dispatched again.
 *   - Retries re-send the same idempotency key so the automation can drop
 *     duplicates of a post it already made.
 */
import {
  AUTOMATED_SOCIAL_PLATFORMS,
  SOCIAL_BRAND_KEYS,
  SUPPORTED_SOCIAL_BRANDS,
  type AutomatedSocialPlatform,
  type PublishableContent,
  type PublishIntegrationStatus,
  type PublishTargetStatus,
  type SocialPublishTarget,
  type SupportedSocialBrand,
} from './socialTypes.ts';

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type PublishErrorCode =
  | 'PUBLISHING_NOT_CONFIGURED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION'
  | 'CONFLICT'
  | 'UNAUTHORIZED'
  | 'MEDIA_UNAVAILABLE';

export class PublishError extends Error {
  readonly status: number;
  readonly code: PublishErrorCode;
  constructor(status: number, code: PublishErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.status = status;
    this.code = code;
    this.name = 'PublishError';
  }
}

// ---------------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------------

export interface PublishActor {
  id: string;
  email: string;
  fullName: string;
  departmentCode: string;
  orgRole: 'admin' | 'team_lead' | 'employee';
}

export interface PublishActivity {
  id: string;
  entity_type: 'content';
  entity_id: string;
  project_id: string | null;
  actor_id: string;
  actor_name: string;
  action: string;
  message: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export type TargetPatch = Partial<
  Pick<
    SocialPublishTarget,
    | 'status'
    | 'request_id'
    | 'scheduled_for'
    | 'external_post_id'
    | 'external_url'
    | 'published_at'
    | 'error_message'
    | 'attempts'
    | 'last_attempt_at'
    | 'requested_by'
    | 'idempotency_key'
    | 'updated_at'
  >
>;

export type ContentPublishPatch = Partial<
  Pick<PublishableContent, 'status' | 'planned_publish_at' | 'published_at' | 'published_url' | 'updated_at'>
>;

export interface PublishRepo {
  getContent(id: string): Promise<PublishableContent | null>;
  listTargets(contentId: string): Promise<SocialPublishTarget[]>;
  getTarget(id: string): Promise<SocialPublishTarget | null>;
  /** Inserts new targets. Must reject a second row for the same content + brand + platform. */
  insertTargets(rows: SocialPublishTarget[]): Promise<void>;
  /**
   * Atomically updates each target whose current status is in `fromStatuses`
   * and returns only the rows it changed (compare-and-set: the duplicate guard).
   */
  transitionTargets(ids: string[], fromStatuses: PublishTargetStatus[], patch: TargetPatch): Promise<SocialPublishTarget[]>;
  updateContent(id: string, patch: ContentPublishPatch): Promise<void>;
  addActivity(row: PublishActivity): Promise<void>;
  /** Targets in `scheduled` whose scheduled_for <= now. */
  listDueTargets(nowIso: string, limit: number): Promise<SocialPublishTarget[]>;
  /** Targets in queued/publishing whose last attempt is older than `beforeIso`. */
  listStaleTargets(beforeIso: string, limit: number): Promise<SocialPublishTarget[]>;
}

export interface PublishMedia {
  url: string;
  /** When a signed URL stops working (null for public URLs). */
  expires_at: string | null;
  content_type: string;
  file_name: string;
}

/** Turns a stored asset reference into a URL the automation can download. */
export interface MediaResolver {
  resolve(assetUrl: string, assetName: string | null): Promise<PublishMedia>;
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface PublishConfig {
  /** n8n production webhook URL (server-only). */
  webhookUrl: string | null;
  /** HMAC key for the outgoing request signature (server-only). */
  webhookSecret: string | null;
  /** Optional static token for an n8n "Header Auth" credential. */
  webhookToken?: string | null;
  /** Public URL n8n posts results back to. */
  callbackUrl: string | null;
  /** HMAC key n8n signs callbacks with (server-only). */
  callbackSecret: string | null;
  maxAttempts?: number;
  /** Minutes without a result before an in-flight target is marked failed. */
  resultTimeoutMinutes?: number;
  /** Whether a scheduler runs `runDue` (pg_cron in production, an interval in dev). */
  schedulerEnabled?: boolean;
  webhookTimeoutMs?: number;
}

export interface PublishDeps {
  repo: PublishRepo;
  media: MediaResolver;
  config: PublishConfig;
  fetch?: FetchLike;
  now?: () => Date;
  newId?: () => string;
}

// ---------------------------------------------------------------------------
// Constants & small helpers
// ---------------------------------------------------------------------------

export const PAYLOAD_VERSION = '2026-12-01';
export const SIGNATURE_HEADER = 'X-Digo-Signature';
export const SIGNATURE_TOLERANCE_SECONDS = 300;
const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_RESULT_TIMEOUT_MIN = 30;
const DEFAULT_WEBHOOK_TIMEOUT_MS = 20_000;

/** Platform caption limits (caption + hashtags as posted). */
export const AUTOMATED_CAPTION_LIMITS: Record<AutomatedSocialPlatform, number> = {
  facebook: 63206,
  linkedin: 3000,
};

/** Statuses from which content may be (re)published. */
const PUBLISHABLE_CONTENT_STATUSES = ['approved', 'scheduled', 'failed', 'partially_published', 'published'];
const IN_FLIGHT: PublishTargetStatus[] = ['queued', 'publishing'];

const enc = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(text: string): Promise<string> {
  return toHex(await globalThis.crypto.subtle.digest('SHA-256', enc.encode(text)));
}

export async function hmacSha256Hex(secret: string, text: string): Promise<string> {
  const key = await globalThis.crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await globalThis.crypto.subtle.sign('HMAC', key, enc.encode(text)));
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** `t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>` */
export async function signBody(secret: string, body: string, nowMs: number): Promise<string> {
  const t = Math.floor(nowMs / 1000);
  return `t=${t},v1=${await hmacSha256Hex(secret, `${t}.${body}`)}`;
}

export async function verifySignature(
  secret: string,
  header: string | null | undefined,
  body: string,
  nowMs: number,
  toleranceSeconds = SIGNATURE_TOLERANCE_SECONDS
): Promise<boolean> {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(
    header.split(',').map((p) => {
      const i = p.indexOf('=');
      return i > 0 ? [p.slice(0, i).trim(), p.slice(i + 1).trim()] : [p.trim(), ''];
    })
  );
  const t = Number(parts.t);
  const v1 = String(parts.v1 ?? '').toLowerCase();
  if (!Number.isFinite(t) || !/^[0-9a-f]{64}$/.test(v1)) return false;
  if (Math.abs(nowMs / 1000 - t) > toleranceSeconds) return false;
  return timingSafeEqualHex(await hmacSha256Hex(secret, `${t}.${body}`), v1);
}

export function isSupportedBrand(value: string): value is SupportedSocialBrand {
  return (SUPPORTED_SOCIAL_BRANDS as readonly string[]).includes(value);
}

export function isAutomatedPlatform(value: string): value is AutomatedSocialPlatform {
  return (AUTOMATED_SOCIAL_PLATFORMS as readonly string[]).includes(value);
}

export function contentBrands(c: Pick<PublishableContent, 'brand' | 'brands'>): string[] {
  const list = Array.isArray(c.brands) && c.brands.length ? c.brands : [c.brand];
  return Array.from(new Set(list.filter(Boolean)));
}

export function contentPlatforms(c: Pick<PublishableContent, 'platform' | 'platforms'>): string[] {
  const list = Array.isArray(c.platforms) && c.platforms.length ? c.platforms : [c.platform];
  return Array.from(new Set(list.filter(Boolean)));
}

/** The brand × platform pairs the automation can publish for this content. */
export function automatedTargetsFor(
  c: Pick<PublishableContent, 'brand' | 'brands' | 'platform' | 'platforms'>
): Array<{ brand: SupportedSocialBrand; platform: AutomatedSocialPlatform }> {
  const out: Array<{ brand: SupportedSocialBrand; platform: AutomatedSocialPlatform }> = [];
  for (const brand of contentBrands(c)) {
    if (!isSupportedBrand(brand)) continue;
    for (const platform of contentPlatforms(c)) {
      if (isAutomatedPlatform(platform)) out.push({ brand, platform });
    }
  }
  return out;
}

export function postText(c: Pick<PublishableContent, 'caption' | 'hashtags'>): string {
  const tags = (c.hashtags ?? []).join(' ');
  return [c.caption.trim(), tags].filter(Boolean).join('\n\n');
}

export async function idempotencyKeyFor(
  c: Pick<PublishableContent, 'id' | 'caption' | 'hashtags' | 'asset_url'>,
  brand: string,
  platform: string
): Promise<string> {
  const digest = await sha256Hex(
    JSON.stringify([c.id, brand, platform, c.caption, c.hashtags ?? [], c.asset_url ?? ''])
  );
  return `sp_${digest.slice(0, 40)}`;
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp)(\?|#|$)/i;
export function guessContentType(nameOrUrl: string): string {
  const m = /\.([a-z0-9]+)(?:\?|#|$)/i.exec(nameOrUrl);
  const ext = (m?.[1] ?? '').toLowerCase();
  return (
    { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' } as Record<string, string>
  )[ext] ?? 'application/octet-stream';
}

/** Aggregates per-target results into the content's publishing status. */
export function aggregatePublishStatus(targets: readonly Pick<SocialPublishTarget, 'status'>[]):
  | 'scheduled'
  | 'queued'
  | 'publishing'
  | 'published'
  | 'partially_published'
  | 'failed'
  | null {
  const live = targets.filter((t) => t.status !== 'cancelled');
  if (!live.length) return null;
  const n = (s: PublishTargetStatus) => live.filter((t) => t.status === s).length;
  const published = n('published');
  const failed = n('failed');
  const queued = n('queued');
  const publishing = n('publishing');
  const scheduled = n('scheduled');
  if (queued + publishing > 0) return queued === live.length ? 'queued' : 'publishing';
  if (published === live.length) return 'published';
  if (published > 0) return 'partially_published';
  if (failed > 0) return 'failed';
  if (scheduled > 0) return 'scheduled';
  return null;
}

export function canPublishContent(actor: PublishActor, c: Pick<PublishableContent, 'reviewer_id'>): boolean {
  if (actor.orgRole === 'admin') return true;
  if (actor.orgRole === 'team_lead' && actor.departmentCode === 'marketing') return true;
  return Boolean(c.reviewer_id) && c.reviewer_id === actor.id && actor.departmentCode === 'marketing';
}

// ---------------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------------

export interface PublishRequestPayload {
  version: string;
  event: 'social.publish.requested';
  request_id: string;
  requested_at: string;
  requested_by: { id: string; name: string; email: string } | { id: 'system'; name: string; email: null };
  trigger: 'manual' | 'scheduled' | 'retry';
  callback: { url: string; signature_header: string } | null;
  content: {
    id: string;
    title: string;
    caption: string;
    hashtags: string[];
    text: string;
    media: PublishMedia | null;
  };
  targets: Array<{
    target_id: string;
    brand: SupportedSocialBrand;
    brand_key: string;
    platform: AutomatedSocialPlatform;
    idempotency_key: string;
    attempt: number;
  }>;
}

export interface PublishResultInput {
  target_id?: unknown;
  brand?: unknown;
  platform?: unknown;
  status?: unknown;
  external_post_id?: unknown;
  external_url?: unknown;
  published_at?: unknown;
  error?: unknown;
}

export interface PublishCallbackBody {
  request_id?: unknown;
  content_id?: unknown;
  results?: unknown;
}

export interface ApplyResultsSummary {
  content_id: string;
  applied: number;
  ignored: Array<{ target_id: string | null; reason: string }>;
  status: string | null;
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export class SocialPublishingService {
  private readonly repo: PublishRepo;
  private readonly media: MediaResolver;
  private readonly cfg: PublishConfig;
  private readonly f: FetchLike;
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(deps: PublishDeps) {
    this.repo = deps.repo;
    this.media = deps.media;
    this.cfg = deps.config;
    this.f = deps.fetch ?? ((input, init) => fetch(input, init));
    this.now = deps.now ?? (() => new Date());
    this.newId = deps.newId ?? (() => globalThis.crypto.randomUUID());
  }

  get maxAttempts(): number {
    return this.cfg.maxAttempts && this.cfg.maxAttempts > 0 ? this.cfg.maxAttempts : DEFAULT_MAX_ATTEMPTS;
  }

  status(): PublishIntegrationStatus {
    const missing: string[] = [];
    if (!this.cfg.webhookUrl) missing.push('N8N_SOCIAL_WEBHOOK_URL');
    else if (!/^https:\/\//i.test(this.cfg.webhookUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(this.cfg.webhookUrl)) {
      missing.push('N8N_SOCIAL_WEBHOOK_URL (must be https)');
    }
    if (!this.cfg.webhookSecret) missing.push('N8N_SOCIAL_WEBHOOK_SECRET');
    if (!this.cfg.callbackSecret) missing.push('SOCIAL_PUBLISH_CALLBACK_SECRET');
    if (!this.cfg.callbackUrl) missing.push('SOCIAL_PUBLISH_CALLBACK_URL');
    return {
      configured: missing.length === 0,
      missing,
      provider: 'n8n',
      scheduler: Boolean(this.cfg.schedulerEnabled),
      max_attempts: this.maxAttempts,
    };
  }

  private assertConfigured(): void {
    const s = this.status();
    if (!s.configured) {
      throw new PublishError(
        503,
        'PUBLISHING_NOT_CONFIGURED',
        `Publishing integration is not configured (missing: ${s.missing.join(', ')}). Nothing was sent.`
      );
    }
  }

  private iso(): string {
    return this.now().toISOString();
  }

  private async loadForActor(actor: PublishActor, contentId: string): Promise<PublishableContent> {
    if (typeof contentId !== 'string' || !contentId) throw new PublishError(400, 'VALIDATION', 'content_id is required.');
    const content = await this.repo.getContent(contentId);
    if (!content) throw new PublishError(404, 'NOT_FOUND', 'Content not found.');
    if (!canPublishContent(actor, content)) {
      throw new PublishError(403, 'FORBIDDEN', 'Only the Lead Marketer, an Admin or the assigned reviewer can publish content.');
    }
    return content;
  }

  private validatePublishable(content: PublishableContent): void {
    if (content.status === 'rejected') throw new PublishError(400, 'VALIDATION', 'Rejected content cannot be published.');
    // AI drafts (migration 032): only a draft that passed QC and AI review — and
    // was not edited afterwards — may be published. Human approval is still
    // required below; AI approval never replaces it.
    if (content.ai_status && content.ai_status !== 'ai_approved') {
      throw new PublishError(400, 'VALIDATION', `This AI draft has not passed QC and AI review (${content.ai_status}). Generate it again before publishing.`);
    }
    if (content.status === 'queued' || content.status === 'publishing') {
      throw new PublishError(409, 'CONFLICT', 'Nothing to publish — this post is already publishing. Wait for the result.');
    }
    if (!content.approved_at || !PUBLISHABLE_CONTENT_STATUSES.includes(content.status)) {
      throw new PublishError(400, 'VALIDATION', 'Content must be approved before it is published.');
    }
    if (!content.caption.trim() && !content.asset_url) {
      throw new PublishError(400, 'VALIDATION', 'Add a caption or a poster before publishing.');
    }
    if (content.asset_url) {
      if (/^(data|blob):/i.test(content.asset_url)) {
        throw new PublishError(400, 'MEDIA_UNAVAILABLE', 'The poster is only stored in this browser. Re-upload it to the CRM media storage before publishing.');
      }
      if (!IMAGE_EXT.test(content.asset_name || content.asset_url) && !IMAGE_EXT.test(content.asset_url)) {
        throw new PublishError(400, 'VALIDATION', 'Automated publishing supports image posters only (PNG, JPEG, GIF or WebP).');
      }
    }
    const text = postText(content);
    for (const platform of contentPlatforms(content)) {
      if (isAutomatedPlatform(platform) && text.length > AUTOMATED_CAPTION_LIMITS[platform]) {
        throw new PublishError(400, 'VALIDATION', `Caption and hashtags exceed the ${platform === 'linkedin' ? 'LinkedIn' : 'Facebook'} limit of ${AUTOMATED_CAPTION_LIMITS[platform]} characters.`);
      }
    }
  }

  /**
   * Makes sure a target row exists for each automated brand × platform pair and
   * returns all current targets. Concurrent callers may race on insert; the
   * unique constraint makes the loser re-read instead of duplicating.
   */
  private async ensureTargets(content: PublishableContent, actor: PublishActor | null, initial: PublishTargetStatus, scheduledFor: string | null): Promise<SocialPublishTarget[]> {
    const wanted = automatedTargetsFor(content);
    if (!wanted.length) {
      throw new PublishError(400, 'VALIDATION', 'Select at least one of HulakZen, Digo Solution or Digo Academy and Facebook or LinkedIn to publish automatically.');
    }
    const existing = await this.repo.listTargets(content.id);
    const now = this.iso();
    const rows: SocialPublishTarget[] = [];
    for (const w of wanted) {
      if (existing.some((t) => t.brand === w.brand && t.platform === w.platform)) continue;
      rows.push({
        id: this.newId(),
        content_id: content.id,
        brand: w.brand,
        platform: w.platform,
        status: initial,
        idempotency_key: await idempotencyKeyFor(content, w.brand, w.platform),
        request_id: null,
        scheduled_for: scheduledFor,
        external_post_id: null,
        external_url: null,
        published_at: null,
        error_message: null,
        attempts: 0,
        last_attempt_at: null,
        requested_by: actor?.id ?? null,
        created_at: now,
        updated_at: now,
      });
    }
    if (rows.length) {
      try {
        await this.repo.insertTargets(rows);
      } catch {
        // Another request created them first; continue with what is stored.
      }
    }
    const all = await this.repo.listTargets(content.id);
    // Only targets that are still selected on the content are acted on.
    return all.filter((t) => wanted.some((w) => w.brand === t.brand && w.platform === t.platform));
  }

  private async log(content: PublishableContent, actor: PublishActor | null, action: string, message: string, metadata: Record<string, unknown> = {}): Promise<void> {
    await this.repo.addActivity({
      id: this.newId(),
      entity_type: 'content',
      entity_id: content.id,
      project_id: content.project_id,
      actor_id: actor?.id ?? content.approved_by ?? content.reviewer_id ?? content.created_by,
      actor_name: actor?.fullName ?? 'Publishing automation',
      action,
      message,
      metadata,
      created_at: this.iso(),
    });
  }

  private async refreshContentStatus(contentId: string): Promise<string | null> {
    const content = await this.repo.getContent(contentId);
    if (!content) return null;
    const targets = await this.repo.listTargets(contentId);
    const agg = aggregatePublishStatus(targets);
    const patch: ContentPublishPatch = {};
    const nextStatus = agg ?? (['scheduled', 'queued', 'publishing'].includes(content.status) ? 'approved' : null);
    if (nextStatus && nextStatus !== content.status) patch.status = nextStatus;
    const firstPublished = targets
      .filter((t) => t.status === 'published' && t.published_at)
      .sort((a, b) => String(a.published_at).localeCompare(String(b.published_at)))[0];
    if (firstPublished && !content.published_at) {
      patch.published_at = firstPublished.published_at;
      patch.published_url = firstPublished.external_url ?? content.published_url;
    }
    if (Object.keys(patch).length) {
      patch.updated_at = this.iso();
      await this.repo.updateContent(contentId, patch);
    }
    return patch.status ?? content.status;
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  /** Publish now (mode 'now') or schedule automatic publishing (mode 'schedule'). */
  async requestPublish(
    actor: PublishActor,
    input: { content_id: string; mode: 'now' | 'schedule'; scheduled_for?: string | null }
  ): Promise<{ content_id: string; status: string | null; targets: SocialPublishTarget[]; skipped: string[] }> {
    this.assertConfigured();
    const content = await this.loadForActor(actor, input.content_id);
    this.validatePublishable(content);

    if (input.mode === 'schedule') {
      const when = typeof input.scheduled_for === 'string' ? new Date(input.scheduled_for) : null;
      if (!when || Number.isNaN(when.getTime())) throw new PublishError(400, 'VALIDATION', 'Choose a valid publishing date and time.');
      const nowMs = this.now().getTime();
      if (when.getTime() < nowMs + 60_000) throw new PublishError(400, 'VALIDATION', 'The publishing time must be at least one minute in the future.');
      if (when.getTime() > nowMs + 366 * 86_400_000) throw new PublishError(400, 'VALIDATION', 'Publishing can be scheduled at most one year ahead.');
      const scheduledFor = when.toISOString();
      const targets = await this.ensureTargets(content, actor, 'scheduled', scheduledFor);
      const movable = targets.filter((t) => t.status === 'scheduled' || t.status === 'cancelled' || (t.status === 'failed' && t.attempts < this.maxAttempts));
      const skipped = targets.filter((t) => !movable.includes(t)).map((t) => `${t.brand} · ${t.platform}: ${t.status}`);
      if (!movable.length) throw new PublishError(409, 'CONFLICT', 'Every selected brand and platform is already published or publishing.');
      await this.repo.transitionTargets(
        movable.map((t) => t.id),
        ['scheduled', 'cancelled', 'failed'],
        { status: 'scheduled', scheduled_for: scheduledFor, requested_by: actor.id, error_message: null, updated_at: this.iso() }
      );
      await this.repo.updateContent(content.id, { planned_publish_at: scheduledFor, updated_at: this.iso() });
      const status = await this.refreshContentStatus(content.id);
      await this.log(content, actor, 'content.publish_scheduled', `scheduled automatic publishing of "${content.title}"`, {
        scheduled_for: scheduledFor,
        targets: movable.map((t) => `${t.brand}/${t.platform}`),
      });
      return { content_id: content.id, status, targets: await this.repo.listTargets(content.id), skipped };
    }

    const targets = await this.ensureTargets(content, actor, 'scheduled', null);
    const inFlight = targets.filter((t) => IN_FLIGHT.includes(t.status));
    const exhausted = targets.filter((t) => t.status === 'failed' && t.attempts >= this.maxAttempts);
    const ready = targets.filter((t) => t.status === 'scheduled' || t.status === 'cancelled' || (t.status === 'failed' && t.attempts < this.maxAttempts));
    const skipped = [
      ...targets.filter((t) => t.status === 'published').map((t) => `${t.brand} · ${t.platform}: already published`),
      ...inFlight.map((t) => `${t.brand} · ${t.platform}: already publishing`),
      ...exhausted.map((t) => `${t.brand} · ${t.platform}: retry limit reached`),
    ];
    if (!ready.length) {
      throw new PublishError(409, 'CONFLICT', skipped.length ? `Nothing to publish — ${skipped.join('; ')}.` : 'Nothing to publish.');
    }
    await this.dispatch(content, ready, actor, 'manual');
    return { content_id: content.id, status: await this.refreshContentStatus(content.id), targets: await this.repo.listTargets(content.id), skipped };
  }

  /** Re-sends failed targets (same idempotency keys). */
  async retry(actor: PublishActor, input: { content_id: string; target_ids?: string[] }) {
    this.assertConfigured();
    const content = await this.loadForActor(actor, input.content_id);
    this.validatePublishable(content);
    const targets = await this.repo.listTargets(content.id);
    const wanted = Array.isArray(input.target_ids) && input.target_ids.length ? new Set(input.target_ids) : null;
    const failed = targets.filter((t) => t.status === 'failed' && (!wanted || wanted.has(t.id)));
    if (!failed.length) throw new PublishError(409, 'CONFLICT', 'There are no failed targets to retry.');
    const allowed = failed.filter((t) => t.attempts < this.maxAttempts);
    if (!allowed.length) throw new PublishError(409, 'CONFLICT', `The retry limit (${this.maxAttempts} attempts) has been reached. Publish manually and record the result.`);
    await this.dispatch(content, allowed, actor, 'retry');
    return { content_id: content.id, status: await this.refreshContentStatus(content.id), targets: await this.repo.listTargets(content.id) };
  }

  /** Cancels targets that are still waiting for their scheduled time. */
  async cancelSchedule(actor: PublishActor, input: { content_id: string }) {
    const content = await this.loadForActor(actor, input.content_id);
    const targets = await this.repo.listTargets(content.id);
    const waiting = targets.filter((t) => t.status === 'scheduled');
    if (!waiting.length) throw new PublishError(409, 'CONFLICT', 'Nothing is waiting to be published.');
    const changed = await this.repo.transitionTargets(waiting.map((t) => t.id), ['scheduled'], { status: 'cancelled', updated_at: this.iso() });
    const status = await this.refreshContentStatus(content.id);
    await this.log(content, actor, 'content.publish_cancelled', `cancelled scheduled publishing of "${content.title}"`, {
      targets: changed.map((t) => `${t.brand}/${t.platform}`),
    });
    return { content_id: content.id, status, targets: await this.repo.listTargets(content.id) };
  }

  /** Scheduler tick: dispatch due targets and time out lost requests. */
  async runDue(limit = 25): Promise<{ dispatched: number; timed_out: number }> {
    let dispatched = 0;
    let timedOut = 0;
    const timeoutMin = this.cfg.resultTimeoutMinutes && this.cfg.resultTimeoutMinutes > 0 ? this.cfg.resultTimeoutMinutes : DEFAULT_RESULT_TIMEOUT_MIN;
    const staleBefore = new Date(this.now().getTime() - timeoutMin * 60_000).toISOString();
    for (const t of await this.repo.listStaleTargets(staleBefore, limit)) {
      const changed = await this.repo.transitionTargets([t.id], IN_FLIGHT, {
        status: 'failed',
        error_message: `No publishing result received within ${timeoutMin} minutes. Check ${t.platform === 'linkedin' ? 'LinkedIn' : 'Facebook'} before retrying; a retry re-sends the same idempotency key.`,
        updated_at: this.iso(),
      });
      if (changed.length) {
        timedOut++;
        await this.refreshContentStatus(t.content_id);
      }
    }
    if (!this.status().configured) return { dispatched, timed_out: timedOut };
    const due = await this.repo.listDueTargets(this.iso(), limit);
    const byContent = new Map<string, SocialPublishTarget[]>();
    for (const t of due) byContent.set(t.content_id, [...(byContent.get(t.content_id) ?? []), t]);
    for (const [contentId, targets] of byContent) {
      const content = await this.repo.getContent(contentId);
      if (!content) continue;
      // Another request for this post is in flight: try again on the next tick.
      if (content.status === 'queued' || content.status === 'publishing') continue;
      try {
        this.validatePublishable(content);
      } catch (err) {
        const msg = err instanceof Error ? err.message.replace(/^[A-Z_]+: /, '') : 'Content can no longer be published.';
        await this.repo.transitionTargets(targets.map((t) => t.id), ['scheduled'], { status: 'failed', error_message: msg, updated_at: this.iso() });
        await this.refreshContentStatus(contentId);
        continue;
      }
      dispatched += await this.dispatch(content, targets, null, 'scheduled');
      await this.refreshContentStatus(contentId);
    }
    return { dispatched, timed_out: timedOut };
  }

  /**
   * Claims the targets (compare-and-set), sends one signed request for them and
   * records the outcome. Returns how many targets were sent.
   */
  private async dispatch(content: PublishableContent, targets: SocialPublishTarget[], actor: PublishActor | null, trigger: PublishRequestPayload['trigger']): Promise<number> {
    const requestId = this.newId();
    const now = this.iso();
    // Every claimed target keeps (or gets) the idempotency key of the current content revision.
    const claimed: SocialPublishTarget[] = [];
    for (const t of targets) {
      const key = await idempotencyKeyFor(content, t.brand, t.platform);
      const rows = await this.repo.transitionTargets([t.id], ['scheduled', 'cancelled', 'failed'], {
        status: 'queued',
        request_id: requestId,
        attempts: t.attempts + 1,
        last_attempt_at: now,
        error_message: null,
        idempotency_key: key,
        requested_by: actor?.id ?? t.requested_by,
        updated_at: now,
      });
      claimed.push(...rows);
    }
    if (!claimed.length) {
      if (actor) throw new PublishError(409, 'CONFLICT', 'This content is already being published.');
      return 0;
    }
    await this.refreshContentStatus(content.id);

    const fail = async (message: string) => {
      await this.repo.transitionTargets(claimed.map((t) => t.id), ['queued'], { status: 'failed', error_message: message, updated_at: this.iso() });
      await this.refreshContentStatus(content.id);
      await this.log(content, actor, 'content.publish_failed', `publishing of "${content.title}" failed: ${message}`, {
        request_id: requestId,
        targets: claimed.map((t) => `${t.brand}/${t.platform}`),
      });
    };

    let media: PublishMedia | null = null;
    if (content.asset_url) {
      try {
        media = await this.media.resolve(content.asset_url, content.asset_name);
      } catch (err) {
        await fail(`The poster could not be prepared for publishing (${err instanceof Error ? err.message : 'storage error'}).`);
        return 0;
      }
    }

    const payload: PublishRequestPayload = {
      version: PAYLOAD_VERSION,
      event: 'social.publish.requested',
      request_id: requestId,
      requested_at: now,
      requested_by: actor ? { id: actor.id, name: actor.fullName, email: actor.email } : { id: 'system', name: 'CRM scheduler', email: null },
      trigger,
      callback: this.cfg.callbackUrl ? { url: this.cfg.callbackUrl, signature_header: SIGNATURE_HEADER } : null,
      content: {
        id: content.id,
        title: content.title,
        caption: content.caption,
        hashtags: content.hashtags ?? [],
        text: postText(content),
        media,
      },
      targets: claimed.map((t) => ({
        target_id: t.id,
        brand: t.brand,
        brand_key: SOCIAL_BRAND_KEYS[t.brand],
        platform: t.platform,
        idempotency_key: t.idempotency_key,
        attempt: t.attempts,
      })),
    };

    await this.log(content, actor, 'content.publish_requested', `sent "${content.title}" to the publishing automation`, {
      request_id: requestId,
      trigger,
      targets: claimed.map((t) => `${t.brand}/${t.platform}`),
    });

    const body = JSON.stringify(payload);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Idempotency-Key': requestId,
      'X-Digo-Request-Id': requestId,
      [SIGNATURE_HEADER]: await signBody(this.cfg.webhookSecret as string, body, this.now().getTime()),
    };
    if (this.cfg.webhookToken) headers['X-Digo-Webhook-Token'] = this.cfg.webhookToken;

    let res: Response;
    try {
      const timeout = this.cfg.webhookTimeoutMs ?? DEFAULT_WEBHOOK_TIMEOUT_MS;
      res = await this.f(this.cfg.webhookUrl as string, {
        method: 'POST',
        headers,
        body,
        ...(typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? { signal: AbortSignal.timeout(timeout) } : {}),
      });
    } catch {
      await fail('The publishing automation did not respond. Retrying is safe: the same idempotency keys are sent again.');
      return claimed.length;
    }
    const text = await res.text().catch(() => '');
    if (!res.ok) {
      await fail(`The publishing automation rejected the request (HTTP ${res.status}).`);
      return claimed.length;
    }

    // Accepted: the result arrives later through the callback, unless the
    // automation answered synchronously with verified results.
    await this.repo.transitionTargets(claimed.map((t) => t.id), ['queued'], { status: 'publishing', updated_at: this.iso() });
    let parsed: PublishCallbackBody | null = null;
    try {
      parsed = text ? (JSON.parse(text) as PublishCallbackBody) : null;
    } catch {
      parsed = null;
    }
    if (parsed && Array.isArray(parsed.results) && parsed.results.length) {
      await this.applyResults({ request_id: requestId, content_id: content.id, results: parsed.results }, 'response');
    } else {
      await this.refreshContentStatus(content.id);
    }
    return claimed.length;
  }

  // -------------------------------------------------------------------------
  // Results
  // -------------------------------------------------------------------------

  /** Verifies a signed callback from the automation and applies its results. */
  async handleCallback(rawBody: string, signatureHeader: string | null | undefined): Promise<ApplyResultsSummary> {
    if (!this.cfg.callbackSecret) throw new PublishError(503, 'PUBLISHING_NOT_CONFIGURED', 'Callbacks are not configured.');
    if (!(await verifySignature(this.cfg.callbackSecret, signatureHeader, rawBody, this.now().getTime()))) {
      throw new PublishError(401, 'UNAUTHORIZED', 'Invalid or expired callback signature.');
    }
    let body: PublishCallbackBody;
    try {
      body = JSON.parse(rawBody) as PublishCallbackBody;
    } catch {
      throw new PublishError(400, 'VALIDATION', 'Callback body must be JSON.');
    }
    return this.applyResults(body, 'callback');
  }

  async applyResults(body: PublishCallbackBody, source: 'callback' | 'response'): Promise<ApplyResultsSummary> {
    const contentId = typeof body.content_id === 'string' ? body.content_id : '';
    const requestId = typeof body.request_id === 'string' ? body.request_id : '';
    if (!contentId) throw new PublishError(400, 'VALIDATION', 'content_id is required.');
    if (!Array.isArray(body.results) || !body.results.length || body.results.length > 50) {
      throw new PublishError(400, 'VALIDATION', 'results must be a non-empty array (max 50).');
    }
    const content = await this.repo.getContent(contentId);
    if (!content) throw new PublishError(404, 'NOT_FOUND', 'Content not found.');
    const targets = await this.repo.listTargets(contentId);
    const summary: ApplyResultsSummary = { content_id: contentId, applied: 0, ignored: [], status: null };
    const now = this.iso();
    const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

    for (const raw of body.results as PublishResultInput[]) {
      const r = raw && typeof raw === 'object' ? raw : {};
      const target =
        (typeof r.target_id === 'string' && targets.find((t) => t.id === r.target_id)) ||
        targets.find((t) => t.brand === r.brand && t.platform === r.platform) ||
        null;
      if (!target) {
        summary.ignored.push({ target_id: typeof r.target_id === 'string' ? r.target_id : null, reason: 'unknown target' });
        continue;
      }
      const status = r.status === 'published' || r.status === 'success' ? 'published' : r.status === 'failed' || r.status === 'error' ? 'failed' : null;
      if (!status) {
        summary.ignored.push({ target_id: target.id, reason: 'status must be "published" or "failed"' });
        continue;
      }
      const externalId = str(r.external_post_id, 300);
      let externalUrl = str(r.external_url, 1000);
      if (externalUrl && !/^https:\/\//i.test(externalUrl)) externalUrl = null;

      if (target.status === 'published') {
        summary.ignored.push({ target_id: target.id, reason: 'already published' });
        continue;
      }

      if (status === 'published') {
        if (!externalId) {
          // Never mark Published without a verified platform response.
          const changed = await this.repo.transitionTargets([target.id], ['queued', 'publishing'], {
            status: 'failed',
            error_message: 'The automation reported success without a platform post id, so it was not marked as published. Check the page before retrying.',
            updated_at: now,
          });
          if (changed.length) summary.applied++;
          else summary.ignored.push({ target_id: target.id, reason: 'not in flight' });
          continue;
        }
        // A late success from an earlier attempt is still a real post: record it
        // (it also stops any further retry from posting a duplicate).
        const publishedAt = typeof r.published_at === 'string' && !Number.isNaN(Date.parse(r.published_at)) ? new Date(r.published_at).toISOString() : now;
        const changed = await this.repo.transitionTargets([target.id], ['queued', 'publishing', 'failed', 'scheduled', 'cancelled'], {
          status: 'published',
          external_post_id: externalId,
          external_url: externalUrl,
          published_at: publishedAt,
          error_message: null,
          updated_at: now,
        });
        if (changed.length) {
          summary.applied++;
          await this.log(content, null, 'content.platform_published', `published "${content.title}" on ${target.brand} · ${target.platform === 'linkedin' ? 'LinkedIn' : 'Facebook'}`, {
            target_id: target.id,
            external_post_id: externalId,
            external_url: externalUrl,
            request_id: requestId || null,
            source,
          });
        }
        continue;
      }

      // Failure: only for the attempt in flight (stale failures are ignored).
      if (requestId && target.request_id && requestId !== target.request_id) {
        summary.ignored.push({ target_id: target.id, reason: 'result for an older attempt' });
        continue;
      }
      const error = str(r.error, 1000) ?? 'The platform reported an error.';
      const changed = await this.repo.transitionTargets([target.id], ['queued', 'publishing'], { status: 'failed', error_message: error, updated_at: now });
      if (changed.length) {
        summary.applied++;
        await this.log(content, null, 'content.platform_failed', `publishing "${content.title}" on ${target.brand} · ${target.platform === 'linkedin' ? 'LinkedIn' : 'Facebook'} failed: ${error}`, {
          target_id: target.id,
          request_id: requestId || null,
          source,
        });
      } else {
        summary.ignored.push({ target_id: target.id, reason: 'not in flight' });
      }
    }
    summary.status = await this.refreshContentStatus(contentId);
    return summary;
  }
}

/** Reads the publishing configuration from environment variables (server-only names). */
export function readPublishConfig(get: (key: string) => string | undefined): PublishConfig {
  const num = (k: string) => {
    const n = Number(get(k));
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  return {
    webhookUrl: get('N8N_SOCIAL_WEBHOOK_URL')?.trim() || null,
    webhookSecret: get('N8N_SOCIAL_WEBHOOK_SECRET')?.trim() || null,
    webhookToken: get('N8N_SOCIAL_WEBHOOK_TOKEN')?.trim() || null,
    callbackUrl: get('SOCIAL_PUBLISH_CALLBACK_URL')?.trim() || null,
    callbackSecret: get('SOCIAL_PUBLISH_CALLBACK_SECRET')?.trim() || null,
    maxAttempts: num('SOCIAL_PUBLISH_MAX_ATTEMPTS'),
    resultTimeoutMinutes: num('SOCIAL_PUBLISH_RESULT_TIMEOUT_MINUTES'),
  };
}
