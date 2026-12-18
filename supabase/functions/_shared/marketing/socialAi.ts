/**
 * AI social content generation service (CRM side of the n8n integration).
 *
 * Runtime-neutral (Web Crypto + fetch), like socialPublishing.ts: the same code
 * runs in the `social-ai` Edge Function (Deno), the Vite dev API (Node) and
 * Vitest. Persistence and media signing are injected.
 *
 * Flow:
 *   CRM UI → requestGeneration → generation row (status `requested`, one per
 *   content at a time) + content.ai_status = 'requested' → POST to the n8n
 *   "CRM Social AI Generate" webhook (Header Auth token) with a short-lived
 *   signed poster URL and a one-time callback token → n8n generates, runs QC and
 *   AI review → POST to the CRM callback with that token → handleCallback.
 *
 * Callback authentication (decided with the owner; n8n holds no HMAC secret):
 *   - The CRM creates 32 random bytes per request, sends them once to n8n and
 *     stores only their SHA-256. The callback must present the token for the
 *     same request_id and content_id.
 *   - Single use: the generation moves out of `requested` with a
 *     compare-and-set, so a replayed or duplicate callback changes nothing.
 *   - Expiry: a request (and its token) is void after `expires_at`.
 *
 * Guarantees:
 *   - AI approval is never human approval: this service never touches
 *     status/approved_at; it only writes the AI fields (and the draft text when
 *     the result is ai_approved).
 *   - A result is applied to the content only while it is the content's latest
 *     request (ai_generation_id), so an old result cannot overwrite a new one.
 *   - Missing AI output is never invented: an "ai_approved" result without the
 *     full draft, a passed QC and an approving review is stored as
 *     generation_failed.
 */
import {
  AUTOMATED_SOCIAL_PLATFORMS,
  SOCIAL_BRAND_KEYS,
  SUPPORTED_SOCIAL_BRANDS,
  AI_GENERATION_OUTCOMES,
  toPublicAiGeneration,
  type AiGenerationOutcome,
  type AiIntegrationStatus,
  type AutomatedSocialPlatform,
  type ContentAiStatus,
  type SocialAiGeneration,
  type SocialAiGenerationRow,
  type SupportedSocialBrand,
} from './socialTypes.ts';
import {
  AUTOMATED_CAPTION_LIMITS,
  PublishError,
  SIGNATURE_HEADER,
  contentBrands,
  contentPlatforms,
  sha256Hex,
  signBody,
  type FetchLike,
  type MediaResolver,
  type PublishActivity,
  type PublishActor,
  type PublishMedia,
} from './socialPublishing.ts';

export const AI_PAYLOAD_VERSION = '2026-12-17';
export const AI_REQUEST_EVENT = 'social.ai.generate.requested';
export const AI_CALLBACK_EVENT = 'social.ai.generate.completed';
export const AI_CALLBACK_TOKEN_HEADER = 'X-Digo-Callback-Token';
export const AI_WEBHOOK_TOKEN_HEADER = 'X-Digo-Webhook-Token';
const DEFAULT_TIMEOUT_MIN = 20;
const DEFAULT_WEBHOOK_TIMEOUT_MS = 20_000;
export const AI_INSTRUCTION_MAX = 2000;

/** Content statuses in which a creator may (re)generate. Mirrors the editable statuses. */
const GENERATABLE_STATUSES = ['idea', 'planned', 'content_creation', 'changes_requested'];
const IMAGE_EXT = /\.(png|jpe?g|webp|gif)(\?|#|$)/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------------

/** The content fields this service reads. */
export interface AiContent {
  id: string;
  title: string;
  brand: string;
  brands?: string[] | null;
  platform: string;
  platforms?: string[] | null;
  caption: string;
  hashtags: string[];
  asset_url: string | null;
  asset_name: string | null;
  status: string;
  creator_id: string | null;
  created_by: string;
  reviewer_id: string | null;
  project_id: string | null;
  ai_status?: string | null;
  ai_generation_id?: string | null;
  updated_at: string;
}

export type AiContentPatch = Partial<Pick<AiContent, 'ai_status' | 'ai_generation_id' | 'caption' | 'hashtags' | 'status' | 'updated_at'>>;
export type AiGenerationPatch = Partial<Omit<SocialAiGenerationRow, 'id' | 'content_id' | 'created_at'>>;

export interface AiRepo {
  getContent(id: string): Promise<AiContent | null>;
  getGeneration(id: string): Promise<SocialAiGenerationRow | null>;
  /** Must reject a second `requested` row for the same content (one in flight). */
  insertGeneration(row: SocialAiGenerationRow): Promise<void>;
  /** Compare-and-set on status; returns only the rows it changed. */
  transitionGeneration(id: string, fromStatuses: string[], patch: AiGenerationPatch): Promise<SocialAiGenerationRow[]>;
  /**
   * Updates the content. With `onlyIfGenerationId`, only while the content's
   * ai_generation_id still equals it. Returns whether a row changed.
   */
  updateContent(id: string, patch: AiContentPatch, onlyIfGenerationId?: string): Promise<boolean>;
  addActivity(row: PublishActivity): Promise<void>;
  /** `requested` generations whose expires_at is before `nowIso`. */
  listExpired(nowIso: string, limit: number): Promise<SocialAiGenerationRow[]>;
}

export interface AiConfig {
  /** n8n production webhook URL for /webhook/crm-social-generate (server-only). */
  webhookUrl: string | null;
  /** Value of the n8n Header Auth credential (header X-Digo-Webhook-Token). */
  webhookToken: string | null;
  /** Optional: HMAC key; when set the request also carries X-Digo-Signature. */
  webhookSecret?: string | null;
  /** Public CRM URL n8n posts results to (must equal the URL configured in n8n). */
  callbackUrl: string | null;
  /** Minutes before an unanswered request is failed (and its token void). */
  timeoutMinutes?: number;
  webhookTimeoutMs?: number;
  /** False when no storage signer is configured (the poster cannot be shared safely). */
  mediaSigning?: boolean;
}

export interface AiDeps {
  repo: AiRepo;
  media: MediaResolver;
  config: AiConfig;
  fetch?: FetchLike;
  now?: () => Date;
  newId?: () => string;
  /** Random bytes source (tests). */
  randomBytes?: (n: number) => Uint8Array;
}

// ---------------------------------------------------------------------------
// Payloads
// ---------------------------------------------------------------------------

export interface AiRequestPayload {
  version: string;
  event: typeof AI_REQUEST_EVENT;
  request_id: string;
  content_id: string;
  requested_at: string;
  expires_at: string;
  requested_by: { id: string; name: string };
  brand: SupportedSocialBrand;
  brand_key: string;
  platforms: AutomatedSocialPlatform[];
  instruction: string;
  media: PublishMedia;
  callback: { token: string; token_header: string };
}

/** Body n8n posts back (flat, field names as produced by the workflow). */
export interface AiCallbackBody {
  version?: unknown;
  event?: unknown;
  request_id?: unknown;
  content_id?: unknown;
  brand?: unknown;
  brand_key?: unknown;
  targetPage?: unknown;
  platforms?: unknown;
  generationStatus?: unknown;
  postTopic?: unknown;
  caption?: unknown;
  hashtags?: unknown;
  posterHeadline?: unknown;
  posterSupportingText?: unknown;
  visualDesignPrompt?: unknown;
  callToAction?: unknown;
  imageAltText?: unknown;
  qcStatus?: unknown;
  qcReasons?: unknown;
  reviewStatus?: unknown;
  reviewReasons?: unknown;
  reviewReason?: unknown;
  error?: unknown;
  generatedAt?: unknown;
}

export interface AiCallbackSummary {
  request_id: string;
  content_id: string;
  status: AiGenerationOutcome;
  duplicate: boolean;
  applied_to_content: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const enc = new TextEncoder();

function base64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function timingSafeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

/** Trims, drops control characters (keeps newlines/tabs) and caps the length. */
export function cleanAiText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  return s ? s.slice(0, max) : null;
}

function cleanList(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    const s = cleanAiText(typeof item === 'string' ? item : item == null ? '' : JSON.stringify(item), maxLen);
    if (s) out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

function cleanHashtags(v: unknown): { tags: string[]; invalid: string[] } {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\s+/) : [];
  const tags: string[] = [];
  const invalid: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim()) continue;
    const t = item.trim();
    if (/^#[\p{L}\p{N}_]{1,80}$/u.test(t)) {
      if (!tags.some((x) => x.toLowerCase() === t.toLowerCase())) tags.push(t);
    } else invalid.push(t.slice(0, 80));
    if (tags.length >= 30) break;
  }
  return { tags, invalid };
}

export function isAiBlocking(aiStatus: string | null | undefined): boolean {
  return Boolean(aiStatus) && aiStatus !== 'ai_approved';
}

export function canGenerateFor(actor: PublishActor, c: Pick<AiContent, 'creator_id' | 'created_by'>): boolean {
  if (actor.orgRole === 'admin') return true;
  if (actor.orgRole === 'team_lead' && actor.departmentCode === 'marketing') return true;
  return actor.departmentCode === 'marketing' && (c.creator_id === actor.id || c.created_by === actor.id);
}

/** Exactly one supported brand and only automated platforms (Facebook/LinkedIn). */
export function aiTargetsFor(c: Pick<AiContent, 'brand' | 'brands' | 'platform' | 'platforms'>): {
  brand: SupportedSocialBrand;
  platforms: AutomatedSocialPlatform[];
} {
  const brands = contentBrands(c);
  if (brands.length !== 1 || !(SUPPORTED_SOCIAL_BRANDS as readonly string[]).includes(brands[0])) {
    throw new PublishError(400, 'VALIDATION', 'AI generation works for one brand at a time: choose exactly one of HulakZen, Digo Solution or Digo Academy.');
  }
  const platforms = contentPlatforms(c);
  if (!platforms.length || platforms.some((p) => !(AUTOMATED_SOCIAL_PLATFORMS as readonly string[]).includes(p))) {
    throw new PublishError(400, 'VALIDATION', 'AI generation supports Facebook and LinkedIn only. Remove other platforms first.');
  }
  return { brand: brands[0] as SupportedSocialBrand, platforms: platforms as AutomatedSocialPlatform[] };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export class SocialAiGenerationService {
  private readonly repo: AiRepo;
  private readonly media: MediaResolver;
  private readonly cfg: AiConfig;
  private readonly f: FetchLike;
  private readonly now: () => Date;
  private readonly newId: () => string;
  private readonly randomBytes: (n: number) => Uint8Array;

  constructor(deps: AiDeps) {
    this.repo = deps.repo;
    this.media = deps.media;
    this.cfg = deps.config;
    this.f = deps.fetch ?? ((input, init) => fetch(input, init));
    this.now = deps.now ?? (() => new Date());
    this.newId = deps.newId ?? (() => globalThis.crypto.randomUUID());
    this.randomBytes = deps.randomBytes ?? ((n) => globalThis.crypto.getRandomValues(new Uint8Array(n)));
  }

  get timeoutMinutes(): number {
    const t = this.cfg.timeoutMinutes;
    return t && t > 0 ? Math.min(t, 24 * 60) : DEFAULT_TIMEOUT_MIN;
  }

  status(): AiIntegrationStatus {
    const missing: string[] = [];
    const httpsOrLocal = (u: string) => /^https:\/\//i.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(u);
    if (!this.cfg.webhookUrl) missing.push('N8N_SOCIAL_AI_WEBHOOK_URL');
    else if (!httpsOrLocal(this.cfg.webhookUrl)) missing.push('N8N_SOCIAL_AI_WEBHOOK_URL (must be https)');
    if (!this.cfg.webhookToken) missing.push('N8N_SOCIAL_AI_WEBHOOK_TOKEN');
    if (!this.cfg.callbackUrl) missing.push('SOCIAL_AI_CALLBACK_URL');
    else if (!httpsOrLocal(this.cfg.callbackUrl)) missing.push('SOCIAL_AI_CALLBACK_URL (must be https)');
    if (this.cfg.mediaSigning === false) missing.push('SUPABASE_SERVICE_ROLE_KEY (poster signing)');
    return { configured: missing.length === 0, missing, provider: 'n8n', timeout_minutes: this.timeoutMinutes };
  }

  private iso(): string {
    return this.now().toISOString();
  }

  private async log(content: AiContent, actor: PublishActor | null, action: string, message: string, metadata: Record<string, unknown>) {
    await this.repo.addActivity({
      id: this.newId(),
      entity_type: 'content',
      entity_id: content.id,
      project_id: content.project_id,
      actor_id: actor?.id ?? content.creator_id ?? content.created_by,
      actor_name: actor?.fullName ?? 'AI content automation',
      action,
      message,
      metadata,
      created_at: this.iso(),
    });
  }

  /** Marks one in-flight generation as failed and, if it is still current, the content too. */
  private async failGeneration(gen: SocialAiGenerationRow, code: string, message: string): Promise<boolean> {
    const now = this.iso();
    const changed = await this.repo.transitionGeneration(gen.id, ['requested'], {
      status: 'generation_failed',
      error_code: code,
      error_message: message.slice(0, 1000),
      completed_at: now,
      updated_at: now,
    });
    if (!changed.length) return false;
    await this.repo.updateContent(gen.content_id, { ai_status: 'generation_failed', updated_at: now }, gen.id);
    return true;
  }

  /** Fails requests that got no result in time (their callback token becomes void). */
  async expireStale(limit = 50): Promise<{ expired: number }> {
    let expired = 0;
    for (const gen of await this.repo.listExpired(this.iso(), limit)) {
      if (await this.failGeneration(gen, 'TIMEOUT', `No AI result received within ${this.timeoutMinutes} minutes. Generate again.`)) {
        expired++;
        const content = await this.repo.getContent(gen.content_id);
        if (content) await this.log(content, null, 'content.ai_failed', `AI generation for "${content.title}" timed out`, { request_id: gen.id });
      }
    }
    return { expired };
  }

  /** Starts AI generation for a content item that has a poster, one brand and FB/LinkedIn. */
  async requestGeneration(actor: PublishActor, input: { content_id: string; instruction?: unknown }): Promise<SocialAiGeneration> {
    const s = this.status();
    if (!s.configured) {
      throw new PublishError(503, 'PUBLISHING_NOT_CONFIGURED', `AI generation is not configured (missing: ${s.missing.join(', ')}). Nothing was sent.`);
    }
    if (typeof input.content_id !== 'string' || !input.content_id) throw new PublishError(400, 'VALIDATION', 'content_id is required.');
    if (input.instruction != null && typeof input.instruction !== 'string') throw new PublishError(400, 'VALIDATION', 'instruction must be text.');
    const rawInstruction = typeof input.instruction === 'string' ? input.instruction : '';
    if (rawInstruction.length > AI_INSTRUCTION_MAX) {
      throw new PublishError(400, 'VALIDATION', `The caption / instruction is limited to ${AI_INSTRUCTION_MAX} characters.`);
    }
    const instruction = cleanAiText(rawInstruction, AI_INSTRUCTION_MAX) ?? '';

    await this.expireStale();
    const content = await this.repo.getContent(input.content_id);
    if (!content) throw new PublishError(404, 'NOT_FOUND', 'Content not found.');
    if (!canGenerateFor(actor, content)) {
      throw new PublishError(403, 'FORBIDDEN', 'Only the content creator or the Lead Marketer can generate content with AI.');
    }
    if (content.ai_status === 'requested') throw new PublishError(409, 'CONFLICT', 'AI generation is already running for this content. Wait for the result.');
    if (!GENERATABLE_STATUSES.includes(content.status)) {
      throw new PublishError(400, 'VALIDATION', 'AI generation is available while the content is an Idea, Planned, In Creation or has Changes Requested.');
    }
    const { brand, platforms } = aiTargetsFor(content);
    if (!content.asset_url) throw new PublishError(400, 'VALIDATION', 'Upload a poster before generating with AI.');
    if (/^(data|blob):/i.test(content.asset_url)) {
      throw new PublishError(400, 'MEDIA_UNAVAILABLE', 'The poster is only stored in this browser. Re-upload it to the CRM media storage.');
    }
    if (!IMAGE_EXT.test(content.asset_name || '') && !IMAGE_EXT.test(content.asset_url)) {
      throw new PublishError(400, 'VALIDATION', 'AI generation needs an image poster (PNG, JPEG, WebP or GIF).');
    }

    // Short-lived signed URL for the poster (own storage only — see the media resolver).
    const media = await this.media.resolve(content.asset_url, content.asset_name);

    const requestId = this.newId();
    const token = base64Url(this.randomBytes(32));
    const now = this.iso();
    const expiresAt = new Date(this.now().getTime() + this.timeoutMinutes * 60_000).toISOString();
    const row: SocialAiGenerationRow = {
      id: requestId,
      content_id: content.id,
      status: 'requested',
      brand,
      brand_key: SOCIAL_BRAND_KEYS[brand],
      platforms,
      instruction,
      asset_url: content.asset_url,
      asset_name: content.asset_name,
      requested_by: actor.id,
      requested_at: now,
      expires_at: expiresAt,
      completed_at: null,
      post_topic: null,
      caption: null,
      hashtags: [],
      poster_headline: null,
      poster_supporting_text: null,
      visual_design_prompt: null,
      call_to_action: null,
      image_alt_text: null,
      qc_status: null,
      qc_reasons: [],
      review_status: null,
      review_reasons: [],
      review_reason: null,
      error_code: null,
      error_message: null,
      generated_at: null,
      created_at: now,
      updated_at: now,
      callback_token_hash: await sha256Hex(token),
    };
    try {
      await this.repo.insertGeneration(row);
    } catch {
      throw new PublishError(409, 'CONFLICT', 'AI generation is already running for this content. Wait for the result.');
    }
    const contentPatch: AiContentPatch = { ai_status: 'requested', ai_generation_id: requestId, updated_at: now };
    if (content.status === 'idea' || content.status === 'planned') contentPatch.status = 'content_creation';
    await this.repo.updateContent(content.id, contentPatch);
    await this.log(content, actor, 'content.ai_requested', `requested AI generation for "${content.title}"`, {
      request_id: requestId,
      brand,
      platforms,
    });

    const payload: AiRequestPayload = {
      version: AI_PAYLOAD_VERSION,
      event: AI_REQUEST_EVENT,
      request_id: requestId,
      content_id: content.id,
      requested_at: now,
      expires_at: expiresAt,
      requested_by: { id: actor.id, name: actor.fullName },
      brand,
      brand_key: SOCIAL_BRAND_KEYS[brand],
      platforms,
      instruction,
      media,
      callback: { token, token_header: AI_CALLBACK_TOKEN_HEADER },
    };
    const body = JSON.stringify(payload);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Idempotency-Key': requestId,
      'X-Digo-Request-Id': requestId,
      [AI_WEBHOOK_TOKEN_HEADER]: this.cfg.webhookToken as string,
    };
    if (this.cfg.webhookSecret) headers[SIGNATURE_HEADER] = await signBody(this.cfg.webhookSecret, body, this.now().getTime());

    let res: Response | null = null;
    try {
      const timeout = this.cfg.webhookTimeoutMs ?? DEFAULT_WEBHOOK_TIMEOUT_MS;
      res = await this.f(this.cfg.webhookUrl as string, {
        method: 'POST',
        headers,
        body,
        ...(typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? { signal: AbortSignal.timeout(timeout) } : {}),
      });
    } catch {
      res = null;
    }
    if (!res || !res.ok) {
      let reason = '';
      if (res) {
        const j = (await res.json().catch(() => null)) as { error?: unknown; message?: unknown } | null;
        reason = cleanAiText(j?.error ?? j?.message, 300) ?? '';
      }
      const msg = res
        ? `The AI automation rejected the request (HTTP ${res.status})${reason ? `: ${reason}` : ''}.`
        : 'The AI automation did not respond. Try again.';
      await this.failGeneration(row, 'DISPATCH_FAILED', msg);
      await this.log(content, actor, 'content.ai_failed', `AI generation for "${content.title}" could not start: ${msg}`, { request_id: requestId });
    }
    const stored = await this.repo.getGeneration(requestId);
    return toPublicAiGeneration(stored ?? row);
  }

  /** Verifies and applies a result posted by the automation. */
  async handleCallback(rawBody: string, tokenHeader: string | null | undefined): Promise<AiCallbackSummary> {
    let body: AiCallbackBody;
    try {
      body = JSON.parse(rawBody) as AiCallbackBody;
    } catch {
      throw new PublishError(400, 'VALIDATION', 'Callback body must be JSON.');
    }
    if (!body || typeof body !== 'object') throw new PublishError(400, 'VALIDATION', 'Callback body must be a JSON object.');
    const requestId = typeof body.request_id === 'string' ? body.request_id : '';
    const contentId = typeof body.content_id === 'string' ? body.content_id : '';
    if (!UUID.test(requestId) && !/^[A-Za-z0-9_-]{1,80}$/.test(requestId)) throw new PublishError(400, 'VALIDATION', 'request_id is required.');
    if (!contentId) throw new PublishError(400, 'VALIDATION', 'content_id is required.');

    // Authenticate before revealing anything about the request.
    const token = typeof tokenHeader === 'string' ? tokenHeader.trim() : '';
    const gen = await this.repo.getGeneration(requestId);
    const ok = Boolean(token) && Boolean(gen?.callback_token_hash) && timingSafeEqual(await sha256Hex(token), gen!.callback_token_hash as string);
    if (!gen || !ok) throw new PublishError(401, 'UNAUTHORIZED', 'Invalid callback token.');
    if (gen.content_id !== contentId) throw new PublishError(400, 'VALIDATION', 'content_id does not match this request.');

    const reported = typeof body.generationStatus === 'string' ? body.generationStatus : '';
    if (!(AI_GENERATION_OUTCOMES as readonly string[]).includes(reported)) {
      throw new PublishError(400, 'VALIDATION', `generationStatus must be one of ${AI_GENERATION_OUTCOMES.join(', ')}.`);
    }
    let outcome = reported as AiGenerationOutcome;

    // Already answered: idempotent for the same outcome, a conflict otherwise.
    if (gen.status !== 'requested') {
      // A CRM-side downgrade (incomplete result, brand mismatch, CRM QC) of the
      // same callback is still a duplicate; a timeout or dispatch failure is not.
      const downgraded =
        (gen.status === 'generation_failed' && (gen.error_code === 'INCOMPLETE_RESULT' || gen.error_code === 'BRAND_MISMATCH')) ||
        (gen.status === 'qc_failed' && outcome === 'ai_approved' && gen.qc_reasons.some((r) => r.startsWith('CRM check:')));
      if (gen.status === outcome || downgraded) {
        return { request_id: gen.id, content_id: gen.content_id, status: gen.status as AiGenerationOutcome, duplicate: true, applied_to_content: false };
      }
      throw new PublishError(409, 'CONFLICT', `This request was already completed as ${gen.status}.`);
    }
    if (Date.parse(gen.expires_at) < this.now().getTime()) {
      await this.failGeneration(gen, 'TIMEOUT', `The AI result arrived after the ${this.timeoutMinutes}-minute limit and was discarded. Generate again.`);
      throw new PublishError(409, 'CONFLICT', 'This request has expired.');
    }

    // Sanitize — never invent missing output.
    const draft = {
      post_topic: cleanAiText(body.postTopic, 300),
      caption: cleanAiText(body.caption, 5000),
      poster_headline: cleanAiText(body.posterHeadline, 300),
      poster_supporting_text: cleanAiText(body.posterSupportingText, 1000),
      visual_design_prompt: cleanAiText(body.visualDesignPrompt, 4000),
      call_to_action: cleanAiText(body.callToAction, 500),
      image_alt_text: cleanAiText(body.imageAltText, 1000),
    };
    const { tags, invalid } = cleanHashtags(body.hashtags);
    const qcReasons = cleanList(body.qcReasons, 30, 500);
    const reviewReasons = cleanList(body.reviewReasons, 30, 500);
    const qcStatus = cleanAiText(body.qcStatus, 40);
    const reviewStatus = cleanAiText(body.reviewStatus, 40);
    const err = body.error && typeof body.error === 'object' ? (body.error as Record<string, unknown>) : null;
    let errorCode = cleanAiText(err?.code, 80);
    let errorMessage = cleanAiText(err?.message ?? (typeof body.error === 'string' ? body.error : null), 1000);
    const generatedAt = typeof body.generatedAt === 'string' && !Number.isNaN(Date.parse(body.generatedAt)) ? new Date(body.generatedAt).toISOString() : null;
    const brandKey = cleanAiText(body.brand_key ?? body.targetPage, 40);

    if (brandKey && brandKey !== gen.brand_key) {
      outcome = 'generation_failed';
      errorCode = 'BRAND_MISMATCH';
      errorMessage = `The automation answered for brand "${brandKey}", but "${gen.brand_key}" was requested.`;
    } else if (outcome === 'ai_approved') {
      const missing = Object.entries(draft).filter(([, v]) => !v).map(([k]) => k);
      if (!tags.length) missing.push('hashtags');
      if (missing.length || qcStatus !== 'PASSED' || reviewStatus !== 'APPROVED') {
        outcome = 'generation_failed';
        errorCode = 'INCOMPLETE_RESULT';
        errorMessage = `The automation reported AI approval without a complete, checked draft (${[
          ...missing.map((m) => `missing ${m}`),
          qcStatus !== 'PASSED' ? `QC ${qcStatus ?? 'missing'}` : '',
          reviewStatus !== 'APPROVED' ? `review ${reviewStatus ?? 'missing'}` : '',
        ].filter(Boolean).join(', ')}).`;
      } else {
        // CRM-side checks on what will actually be posted.
        const extra: string[] = [];
        if (invalid.length) extra.push(`Invalid hashtags: ${invalid.slice(0, 5).join(' ')}`);
        const text = [draft.caption, tags.join(' ')].filter(Boolean).join('\n\n');
        for (const p of gen.platforms) {
          if (text.length > AUTOMATED_CAPTION_LIMITS[p]) extra.push(`Caption and hashtags exceed the ${p === 'linkedin' ? 'LinkedIn' : 'Facebook'} limit of ${AUTOMATED_CAPTION_LIMITS[p]} characters.`);
        }
        if (extra.length) {
          outcome = 'qc_failed';
          qcReasons.push(...extra.map((e) => `CRM check: ${e}`));
        }
      }
    } else if (outcome === 'generation_failed' && !errorMessage) {
      errorMessage = 'The automation reported a failure without details.';
    }

    const now = this.iso();
    const changed = await this.repo.transitionGeneration(gen.id, ['requested'], {
      status: outcome,
      ...draft,
      hashtags: tags,
      qc_status: qcStatus,
      qc_reasons: qcReasons,
      review_status: reviewStatus,
      review_reasons: reviewReasons,
      review_reason: cleanAiText(body.reviewReason, 1000),
      error_code: outcome === 'generation_failed' ? errorCode ?? 'GENERATION_FAILED' : null,
      error_message: outcome === 'generation_failed' ? errorMessage : null,
      generated_at: generatedAt,
      completed_at: now,
      updated_at: now,
    });
    if (!changed.length) {
      // Lost a race with a concurrent duplicate: report what is stored.
      const current = await this.repo.getGeneration(gen.id);
      return { request_id: gen.id, content_id: gen.content_id, status: (current?.status ?? outcome) as AiGenerationOutcome, duplicate: true, applied_to_content: false };
    }

    const patch: AiContentPatch = { ai_status: outcome as ContentAiStatus, updated_at: now };
    if (outcome === 'ai_approved') {
      patch.caption = draft.caption as string;
      patch.hashtags = tags;
    }
    const applied = await this.repo.updateContent(gen.content_id, patch, gen.id);
    const content = await this.repo.getContent(gen.content_id);
    if (content) {
      const label = { ai_approved: 'passed QC and AI review', qc_failed: 'failed the quality check', ai_rejected: 'was rejected by the AI review', generation_failed: 'failed' }[outcome];
      await this.log(content, null, outcome === 'ai_approved' ? 'content.ai_generated' : 'content.ai_failed', `AI draft for "${content.title}" ${label}${outcome === 'ai_approved' ? ' — waiting for human approval' : ''}`, {
        request_id: gen.id,
        status: outcome,
        applied_to_content: applied,
      });
    }
    return { request_id: gen.id, content_id: gen.content_id, status: outcome, duplicate: false, applied_to_content: applied };
  }
}

/** Reads the AI generation configuration from environment variables (server-only names). */
export function readAiConfig(get: (key: string) => string | undefined): AiConfig {
  const n = Number(get('SOCIAL_AI_TIMEOUT_MINUTES'));
  return {
    webhookUrl: get('N8N_SOCIAL_AI_WEBHOOK_URL')?.trim() || null,
    webhookToken: get('N8N_SOCIAL_AI_WEBHOOK_TOKEN')?.trim() || null,
    webhookSecret: get('N8N_SOCIAL_AI_WEBHOOK_SECRET')?.trim() || null,
    callbackUrl: get('SOCIAL_AI_CALLBACK_URL')?.trim() || null,
    timeoutMinutes: Number.isFinite(n) && n > 0 ? n : undefined,
  };
}
