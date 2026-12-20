/**
 * Supabase Edge Function: blog-ai — AI generation for Blog Automation.
 * Deploy with verify_jwt = false: CRM users send a Google access token in
 * `x-google-access-token` (verified inside). All logic lives in
 * ../_shared/marketing/blogAi.ts (runtime-neutral, unit-tested).
 *
 * Secrets (server-only):
 *   GOOGLE_CLIENT_ID, ALLOWED_EMAIL_DOMAINS, CORS_ALLOWED_ORIGINS,
 *   AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY (or BLOG_AI_AWS_* to use separate keys),
 *   BLOG_AI_REGION (or BEDROCK_REGION / AWS_REGION), BLOG_AI_MODEL_ID
 *   (default amazon.nova-lite-v1:0), BLOG_AI_MAX_TOKENS, BLOG_AI_TEMPERATURE,
 *   BLOG_AI_IMAGE_MODEL_ID + BLOG_AI_IMAGE_REGION (optional image generation),
 *   BLOG_AI_PROVIDER=none to switch the feature off.
 * Injected by Supabase: SUPABASE_URL, SUPABASE_ANON_KEY.
 */
import { BlogAiService, readBlogAiConfig } from '../_shared/marketing/blogAi.ts';
import { createBlogAiHandler } from '../_shared/marketing/blogAiHandler.ts';
import { resolveMarketingRequest, splitList } from '../_shared/marketing/identity.ts';

const get = (k: string) => Deno.env.get(k);
const supabaseUrl = get('SUPABASE_URL');
const anonKey = get('SUPABASE_ANON_KEY');
if (!supabaseUrl || !anonKey) throw new Error('SUPABASE_URL and SUPABASE_ANON_KEY are required.');

const handler = createBlogAiHandler({
  service: new BlogAiService({ config: readBlogAiConfig(get) }),
  corsOrigins: splitList(get('CORS_ALLOWED_ORIGINS')),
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
