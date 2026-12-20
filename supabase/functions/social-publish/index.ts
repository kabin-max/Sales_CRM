/**
 * Supabase Edge Function: social-publish (shared Digo project — same database
 * as migration 026/031). Deploy with verify_jwt = false: CRM users send a Google
 * access token in `x-google-access-token` (verified inside), n8n calls
 * /callback with an HMAC signature, and pg_cron calls /run-due with
 * x-cron-secret. All logic lives in ../_shared/marketing (runtime-neutral,
 * unit-tested).
 *
 * Secrets (server-only):
 *   GOOGLE_CLIENT_ID, ALLOWED_EMAIL_DOMAINS, CORS_ALLOWED_ORIGINS,
 *   N8N_SOCIAL_WEBHOOK_URL, N8N_SOCIAL_WEBHOOK_SECRET, N8N_SOCIAL_WEBHOOK_TOKEN (optional),
 *   SOCIAL_PUBLISH_CALLBACK_URL (= <SUPABASE_URL>/functions/v1/social-publish/callback),
 *   SOCIAL_PUBLISH_CALLBACK_SECRET, SOCIAL_PUBLISH_CRON_SECRET,
 *   SOCIAL_PUBLISH_MAX_ATTEMPTS, SOCIAL_PUBLISH_RESULT_TIMEOUT_MINUTES, SOCIAL_PUBLISH_ENABLED.
 * Injected by Supabase: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY.
 *
 * Media: posters in this project's Storage are re-signed for 1 hour. To move
 * media to MinIO/S3, swap createSupabaseStorageMediaResolver for a resolver that
 * returns presigned GET URLs (see docs/social-media-automation.md).
 */
import { resolveMarketingRequest, splitList } from '../_shared/marketing/identity.ts';
import { createSupabaseStorageMediaResolver } from '../_shared/marketing/socialMedia.ts';
import { readPublishConfig, SocialPublishingService } from '../_shared/marketing/socialPublishing.ts';
import { createPostgrestPublishRepo } from '../_shared/marketing/socialRepos.ts';
import { createSocialPublishHandler } from '../_shared/marketing/socialHandler.ts';

const get = (k: string) => Deno.env.get(k);
const supabaseUrl = get('SUPABASE_URL');
const serviceKey = get('SUPABASE_SERVICE_ROLE_KEY');
const anonKey = get('SUPABASE_ANON_KEY');
if (!supabaseUrl || !serviceKey || !anonKey) throw new Error('SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are required.');

const service = new SocialPublishingService({
  repo: createPostgrestPublishRepo({ supabaseUrl, serviceRoleKey: serviceKey }),
  media: createSupabaseStorageMediaResolver({ supabaseUrl, serviceRoleKey: serviceKey }),
  config: { ...readPublishConfig(get), schedulerEnabled: Boolean(get('SOCIAL_PUBLISH_CRON_SECRET')) },
});

const handler = createSocialPublishHandler({
  service,
  enabled: get('SOCIAL_PUBLISH_ENABLED') !== 'false',
  corsOrigins: splitList(get('CORS_ALLOWED_ORIGINS')),
  cronSecret: get('SOCIAL_PUBLISH_CRON_SECRET') || null,
  resolveActor: (_token, req) =>
    resolveMarketingRequest(req, {
      googleClientId: get('GOOGLE_CLIENT_ID') ?? '',
      allowedDomains: splitList(get('ALLOWED_EMAIL_DOMAINS') ?? 'digosolution.com'),
      supabaseUrl,
      supabaseAnonKey: anonKey,
      testLoginEmails: get('TEST_LOGIN_EMAILS'),
    }),
});

Deno.serve(handler);
