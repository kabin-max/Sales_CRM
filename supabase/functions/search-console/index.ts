/**
 * Supabase Edge Function: search-console — Google index status of published posts.
 * Deploy with verify_jwt = false: CRM users send a Google access token in
 * `x-google-access-token` (verified inside). All logic lives in
 * ../_shared/marketing/searchConsole.ts (runtime-neutral, unit-tested).
 *
 * Secrets (server-only):
 *   GOOGLE_CLIENT_ID, ALLOWED_EMAIL_DOMAINS, CORS_ALLOWED_ORIGINS,
 *   GSC_SERVICE_ACCOUNT_JSON (service account key file, as JSON or base64),
 *   GSC_PROPERTY (default sc-domain:digosolution.com),
 *   GSC_SITE_BASE_URL (default https://www.digosolution.com).
 * Injected by Supabase: SUPABASE_URL, SUPABASE_ANON_KEY.
 */
import { resolveMarketingRequest, splitList } from '../_shared/marketing/identity.ts';
import { createSearchConsoleHandler, readSearchConsoleConfig, SearchConsoleService } from '../_shared/marketing/searchConsole.ts';

const get = (k: string) => Deno.env.get(k);
const supabaseUrl = get('SUPABASE_URL');
const anonKey = get('SUPABASE_ANON_KEY');
if (!supabaseUrl || !anonKey) throw new Error('SUPABASE_URL and SUPABASE_ANON_KEY are required.');

Deno.serve(
  createSearchConsoleHandler({
    service: new SearchConsoleService({ config: readSearchConsoleConfig(get) }),
    corsOrigins: splitList(get('CORS_ALLOWED_ORIGINS')),
    resolveActor: (req) =>
      resolveMarketingRequest(req, {
        googleClientId: get('GOOGLE_CLIENT_ID') ?? '',
        allowedDomains: splitList(get('ALLOWED_EMAIL_DOMAINS') ?? 'digosolution.com'),
        supabaseUrl,
        supabaseAnonKey: anonKey,
        testLoginEmails: get('TEST_LOGIN_EMAILS'),
      }),
  })
);
