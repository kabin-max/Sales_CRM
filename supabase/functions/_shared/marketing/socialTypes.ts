/**
 * Social media publishing — shared types.
 *
 * Runtime-neutral (no Node, Deno or browser APIs, no path aliases): imported by
 * the CRM browser code (src/types/marketing.ts re-exports these), the Vite dev
 * API (server/marketingApi.ts) and the `social-publish` Edge Function.
 */

/** Brands the publishing automation (n8n) can route to. */
export const SUPPORTED_SOCIAL_BRANDS = ['HulakZen', 'Digo Solution', 'Digo Academy'] as const;
export type SupportedSocialBrand = (typeof SUPPORTED_SOCIAL_BRANDS)[number];

/** Stable routing keys sent to n8n (its "brand-based routing" switch matches on these). */
export const SOCIAL_BRAND_KEYS: Record<SupportedSocialBrand, string> = {
  HulakZen: 'hulakzen',
  'Digo Solution': 'digo_solution',
  'Digo Academy': 'digo_academy',
};

/** Platforms the publishing automation can post to. Others stay planning-only (manual). */
export const AUTOMATED_SOCIAL_PLATFORMS = ['facebook', 'linkedin'] as const;
export type AutomatedSocialPlatform = (typeof AUTOMATED_SOCIAL_PLATFORMS)[number];

/** Per brand × platform publishing state. */
export type PublishTargetStatus =
  | 'scheduled' // waiting for its publishing time
  | 'queued' // claimed, about to be sent to the automation
  | 'publishing' // accepted by the automation, waiting for its result
  | 'published' // verified: the platform returned a post id
  | 'failed' // the automation or platform reported an error (retry allowed)
  | 'cancelled'; // schedule cancelled before it ran

export const PUBLISH_TARGET_STATUSES: readonly PublishTargetStatus[] = [
  'scheduled',
  'queued',
  'publishing',
  'published',
  'failed',
  'cancelled',
];

export const PUBLISH_TARGET_STATUS_LABELS: Record<PublishTargetStatus, string> = {
  scheduled: 'Scheduled',
  queued: 'Queued',
  publishing: 'Publishing',
  published: 'Published',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

/** Content statuses only the publishing service may set. */
export const SERVER_PUBLISH_STATUSES = ['queued', 'publishing', 'partially_published', 'failed'] as const;
export type ServerPublishStatus = (typeof SERVER_PUBLISH_STATUSES)[number];

export interface SocialPublishTarget {
  id: string;
  content_id: string;
  brand: SupportedSocialBrand;
  platform: AutomatedSocialPlatform;
  status: PublishTargetStatus;
  /**
   * Stable per content revision + brand + platform. Re-sent unchanged on every
   * retry so the automation can drop duplicates of a post it already made.
   */
  idempotency_key: string;
  /** Request id of the latest dispatch (matches callbacks to the attempt). */
  request_id: string | null;
  scheduled_for: string | null;
  external_post_id: string | null;
  external_url: string | null;
  published_at: string | null;
  error_message: string | null;
  attempts: number;
  last_attempt_at: string | null;
  requested_by: string | null;
  created_at: string;
  updated_at: string;
}

/** The fields of a social content row the publishing service reads and writes. */
export interface PublishableContent {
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
  approved_at: string | null;
  approved_by: string | null;
  reviewer_id: string | null;
  creator_id: string | null;
  created_by: string;
  project_id: string | null;
  planned_publish_at: string | null;
  published_at: string | null;
  published_url: string | null;
  /** AI draft state (migration 032); null/absent for manually written content. */
  ai_status?: string | null;
  updated_at: string;
}

/** Whether the server can publish, without revealing any secret. */
export interface PublishIntegrationStatus {
  configured: boolean;
  /** Names of the missing settings (never their values). */
  missing: string[];
  provider: 'n8n';
  scheduler: boolean;
  /** Max automatic + manual attempts per target. */
  max_attempts: number;
}

// ---------------------------------------------------------------------------
// AI content generation (CRM → n8n "CRM Social AI Generate" → signed-token callback)
// ---------------------------------------------------------------------------

/** Terminal results reported by the AI generation automation. */
export const AI_GENERATION_OUTCOMES = ['ai_approved', 'qc_failed', 'ai_rejected', 'generation_failed'] as const;
export type AiGenerationOutcome = (typeof AI_GENERATION_OUTCOMES)[number];

/** A generation request is `requested` until its (single) result arrives. */
export type AiGenerationStatus = 'requested' | AiGenerationOutcome;

/**
 * The AI state of a content item (server-written only):
 *   null       — not an AI draft; the normal manual workflow applies
 *   requested  — waiting for the automation; the content is locked
 *   ai_approved — passed QC and AI review; still needs human approval
 *   qc_failed / ai_rejected / generation_failed — blocked until regenerated
 *   stale      — edited after AI approval; must be regenerated
 */
export type ContentAiStatus = AiGenerationStatus | 'stale';

export const CONTENT_AI_STATUS_LABELS: Record<ContentAiStatus, string> = {
  requested: 'AI generating',
  ai_approved: 'AI approved',
  qc_failed: 'QC failed',
  ai_rejected: 'AI rejected',
  generation_failed: 'Generation failed',
  stale: 'Edited after AI review',
};

/** One AI generation request and its result, as the browser may read it (no token hash). */
export interface SocialAiGeneration {
  id: string; // = request_id
  content_id: string;
  status: AiGenerationStatus;
  brand: SupportedSocialBrand;
  brand_key: string;
  platforms: AutomatedSocialPlatform[];
  instruction: string;
  asset_url: string | null;
  asset_name: string | null;
  requested_by: string | null;
  requested_at: string;
  expires_at: string;
  completed_at: string | null;
  post_topic: string | null;
  caption: string | null;
  hashtags: string[];
  poster_headline: string | null;
  poster_supporting_text: string | null;
  visual_design_prompt: string | null;
  call_to_action: string | null;
  image_alt_text: string | null;
  qc_status: string | null;
  qc_reasons: string[];
  review_status: string | null;
  review_reasons: string[];
  review_reason: string | null;
  error_code: string | null;
  error_message: string | null;
  generated_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Server-side row: also holds the SHA-256 of the one-time callback token. */
export interface SocialAiGenerationRow extends SocialAiGeneration {
  callback_token_hash: string | null;
}

/** Columns browsers may select (everything except callback_token_hash). */
export const AI_GENERATION_PUBLIC_COLUMNS =
  'id,content_id,status,brand,brand_key,platforms,instruction,asset_url,asset_name,requested_by,requested_at,expires_at,completed_at,post_topic,caption,hashtags,poster_headline,poster_supporting_text,visual_design_prompt,call_to_action,image_alt_text,qc_status,qc_reasons,review_status,review_reasons,review_reason,error_code,error_message,generated_at,created_at,updated_at';

export function toPublicAiGeneration(row: SocialAiGeneration | SocialAiGenerationRow): SocialAiGeneration {
  const { callback_token_hash: _hash, ...rest } = row as SocialAiGenerationRow;
  return rest;
}

/** Whether the server can request AI generation, without revealing any secret. */
export interface AiIntegrationStatus {
  configured: boolean;
  missing: string[];
  provider: 'n8n';
  timeout_minutes: number;
  /** Browser only: why the status could not be read (e.g. sign-in refused). */
  error?: string;
}
