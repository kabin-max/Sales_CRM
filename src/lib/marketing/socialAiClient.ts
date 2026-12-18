/**
 * Browser client for the server-side AI content generation service
 * (supabase/functions/_shared/marketing/socialAi.ts).
 *
 * The browser never talks to n8n, never sees the webhook token, the callback
 * token or n8n resume URLs: it only asks the CRM server to start a generation
 * and then re-reads the workspace (the result arrives through the server-side
 * callback).
 */
import type { AiIntegrationStatus, SocialAiGeneration } from '@/types/marketing';
import { DM_DATA_EVENT } from './dmService';
import { marketingServerCall, MarketingServerError } from './serverCall';

const TARGET = { fn: 'social-ai', devPath: '/__dm_api' };

export const AI_NOT_CONFIGURED_STATUS: AiIntegrationStatus = {
  configured: false,
  missing: [],
  provider: 'n8n',
  timeout_minutes: 0,
};

async function call<T>(devAction: string, fnAction: string, body: Record<string, unknown> = {}): Promise<T> {
  const { isSupabaseConfigured } = await import('../supabase');
  return marketingServerCall<T>(TARGET, { ...body, action: isSupabaseConfigured ? fnAction : devAction });
}

export const socialAiClient = {
  async status(): Promise<AiIntegrationStatus> {
    try {
      return await call<AiIntegrationStatus>('ai.status', 'status');
    } catch (err) {
      if (err instanceof MarketingServerError && (err.status === 0 || err.status === 503 || err.status === 404)) {
        return AI_NOT_CONFIGURED_STATUS;
      }
      throw err;
    }
  },

  async generate(contentId: string, instruction: string): Promise<SocialAiGeneration> {
    try {
      return await call<SocialAiGeneration>('ai.generate', 'generate', { content_id: contentId, instruction });
    } finally {
      // The content changed either way (requested / failed to start).
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(DM_DATA_EVENT));
    }
  },
};
