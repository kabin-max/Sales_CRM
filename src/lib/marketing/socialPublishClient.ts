/**
 * Browser client for the server-side social publishing service
 * (supabase/functions/_shared/marketing/socialPublishing.ts).
 *
 * The browser never talks to n8n and never holds its secrets: it only asks the
 * CRM server to publish, schedule, retry or cancel, then re-reads the workspace.
 */
import type { PublishIntegrationStatus, SocialPublishTarget } from '@/types/marketing';
import { DM_DATA_EVENT } from './dmService';
import { marketingServerCall, MarketingServerError } from './serverCall';

const TARGET = { fn: 'social-publish', devPath: '/__dm_api' };

export interface PublishActionResult {
  content_id: string;
  status: string | null;
  targets: SocialPublishTarget[];
  skipped?: string[];
}

/** Shown when no server publishing integration can be reached or it lacks settings. */
export const NOT_CONFIGURED_STATUS: PublishIntegrationStatus = {
  configured: false,
  missing: [],
  provider: 'n8n',
  scheduler: false,
  max_attempts: 0,
};

function changed(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(DM_DATA_EVENT));
}

async function call<T>(devAction: string, fnAction: string, body: Record<string, unknown> = {}): Promise<T> {
  // The dev API multiplexes on `action`; the Edge Function uses the short names.
  const { isSupabaseConfigured } = await import('../supabase');
  return marketingServerCall<T>(TARGET, { ...body, action: isSupabaseConfigured ? fnAction : devAction });
}

export const socialPublishClient = {
  async status(): Promise<PublishIntegrationStatus> {
    try {
      return await call<PublishIntegrationStatus>('publish.status', 'status');
    } catch (err) {
      if (err instanceof MarketingServerError && (err.status === 0 || err.status === 503 || err.status === 404)) {
        return NOT_CONFIGURED_STATUS;
      }
      throw err;
    }
  },

  async publishNow(contentId: string): Promise<PublishActionResult> {
    const r = await call<PublishActionResult>('publish.request', 'request', { content_id: contentId, mode: 'now' });
    changed();
    return r;
  },

  async schedule(contentId: string, scheduledFor: string): Promise<PublishActionResult> {
    const r = await call<PublishActionResult>('publish.request', 'request', { content_id: contentId, mode: 'schedule', scheduled_for: scheduledFor });
    changed();
    return r;
  },

  async retry(contentId: string, targetIds?: string[]): Promise<PublishActionResult> {
    const r = await call<PublishActionResult>('publish.retry', 'retry', { content_id: contentId, target_ids: targetIds });
    changed();
    return r;
  },

  async cancelSchedule(contentId: string): Promise<PublishActionResult> {
    const r = await call<PublishActionResult>('publish.cancel', 'cancel', { content_id: contentId });
    changed();
    return r;
  },
};
