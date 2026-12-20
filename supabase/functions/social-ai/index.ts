/**
 * Supabase Edge Function: social-ai — AI social content generation (migration 032).
 * Deploy with verify_jwt = false: CRM users send a Google access token in
 * `x-google-access-token` (verified inside), n8n calls /callback with the
 * one-time X-Digo-Callback-Token, pg_cron may call /sweep with x-cron-secret.
 * All logic lives in ../_shared/marketing (runtime-neutral, unit-tested).
 *
 * Secrets (server-only):
 *   GOOGLE_CLIENT_ID, ALLOWED_EMAIL_DOMAINS, CORS_ALLOWED_ORIGINS,
 *   N8N_SOCIAL_AI_WEBHOOK_URL   (= https://n8n.digosolution.com/webhook/crm-social-generate)
 *   N8N_SOCIAL_AI_WEBHOOK_TOKEN (= value of the n8n Header Auth credential, header X-Digo-Webhook-Token)
 *   N8N_SOCIAL_AI_WEBHOOK_SECRET (optional; adds X-Digo-Signature for future verification)
 *   SOCIAL_AI_CALLBACK_URL      (= <SUPABASE_URL>/functions/v1/social-ai/callback)
 *   SOCIAL_AI_TIMEOUT_MINUTES (default 20), SOCIAL_AI_CRON_SECRET, SOCIAL_AI_ENABLED,
 *   SOCIAL_AI_MEDIA_BUCKETS (default blog-images).
 * Injected by Supabase: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY.
 *
 * Posters: only objects in this project's Storage (allowed buckets) are sent,
 * as signed URLs valid for 15 minutes; any other URL is refused.
 */
import { resolveMarketingRequest, splitList } from '../_shared/marketing/identity.ts';
import { createSupabaseStorageMediaResolver } from '../_shared/marketing/socialMedia.ts';
import { readAiConfig, SocialAiGenerationService } from '../_shared/marketing/socialAi.ts';
import { createPostgrestAiRepo } from '../_shared/marketing/socialAiRepos.ts';
import { createSocialAiHandler } from '../_shared/marketing/socialAiHandler.ts';

const get = (k: string) => Deno.env.get(k);
const supabaseUrl = get('SUPABASE_URL');
const serviceKey = get('SUPABASE_SERVICE_ROLE_KEY');
const anonKey = get('SUPABASE_ANON_KEY');
if (!supabaseUrl || !serviceKey || !anonKey) throw new Error('SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are required.');

const service = new SocialAiGenerationService({
  repo: createPostgrestAiRepo({ supabaseUrl, serviceRoleKey: serviceKey }),
  media: createSupabaseStorageMediaResolver({
    supabaseUrl,
    serviceRoleKey: serviceKey,
    expiresInSeconds: 900,
    rejectExternal: true,
    allowedBuckets: splitList(get('SOCIAL_AI_MEDIA_BUCKETS') ?? 'blog-images'),
  }),
  config: { ...readAiConfig(get), mediaSigning: true },
});

Deno.serve(
  createSocialAiHandler({
    service,
    enabled: get('SOCIAL_AI_ENABLED') !== 'false',
    corsOrigins: splitList(get('CORS_ALLOWED_ORIGINS')),
    cronSecret: get('SOCIAL_AI_CRON_SECRET') || null,
    resolveActor: (_token, req) =>
      resolveMarketingRequest(req, {
        googleClientId: get('GOOGLE_CLIENT_ID') ?? '',
        allowedDomains: splitList(get('ALLOWED_EMAIL_DOMAINS') ?? 'digosolution.com'),
        supabaseUrl,
        supabaseAnonKey: anonKey,
        testLoginEmails: get('TEST_LOGIN_EMAILS'),
      }),
  })
);
