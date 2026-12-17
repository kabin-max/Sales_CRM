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
