/**
 * Partner custom fields — HTTP handler for the Edge Function.
 * Web-standard Request/Response only, so it runs in Deno and in Vitest.
 *
 * Request pipeline: CORS → kill switch → (internal jobs: cron secret) →
 * Google access token (x-google-access-token) → employee profile (shared,
 * read-only RPC) → policy + FLS in the core → repository (CRM project only).
 */
import { CustomFieldCore, type CustomFieldRepo } from './core.ts';
import { lookupActor, verifyGoogleAccessToken, type IdentityConfig } from './identity.ts';
import { listAllPartnerIds, partnerExists, partnerLookupEnabled, type PartnerLookupConfig } from './partnerLookup.ts';
import { errorResponse, routeCustomFields } from './router.ts';
import { CustomFieldError, SYSTEM_ACTOR } from './types.ts';

export interface HandlerEnv {
  enabled: boolean;
  corsAllowedOrigins: string[];
  cronSecret: string | null;
  identity: IdentityConfig;
  partners: PartnerLookupConfig;
  timeZone?: string;
}

export interface HandlerDeps {
  repo: () => CustomFieldRepo;
  newRequestId?: () => string;
}

const MAX_BODY_BYTES = 256 * 1024;
const FUNCTION_NAME = 'partner-custom-fields';

export function readHandlerEnv(get: (k: string) => string | undefined): HandlerEnv {
  const list = (v?: string) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    enabled: (get('PARTNER_FIELDS_ENABLED') ?? 'false').toLowerCase() === 'true',
    corsAllowedOrigins: list(get('CORS_ALLOWED_ORIGINS')),
    cronSecret: get('CRON_SECRET') || null,
    identity: {
      googleClientId: get('GOOGLE_CLIENT_ID') ?? '',
      allowedDomains: list(get('ALLOWED_EMAIL_DOMAINS')).map((d) => d.replace(/^@/, '').toLowerCase()),
      sharedSupabaseUrl: get('SHARED_SUPABASE_URL') ?? '',
      sharedSupabaseAnonKey: get('SHARED_SUPABASE_ANON_KEY') ?? '',
    },
    partners: {
      sharedSupabaseUrl: get('SHARED_SUPABASE_URL') ?? '',
      partnerReadKey: get('SHARED_SUPABASE_PARTNER_READ_KEY') || null,
    },
    timeZone: get('APP_TIMEZONE') || undefined,
  };
}

export function corsHeaders(env: Pick<HandlerEnv, 'corsAllowedOrigins'>, origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-google-access-token',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
  if (origin && env.corsAllowedOrigins.includes(origin)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

export function json(status: number, body: unknown, extra: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...extra, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** "/functions/v1/partner-custom-fields/fields/x" or "/partner-custom-fields/fields/x" → "/fields/x" */
export function functionSubPath(pathname: string, functionName: string = FUNCTION_NAME): string {
  const i = pathname.indexOf(`/${functionName}`);
  const rest = i >= 0 ? pathname.slice(i + functionName.length + 1) : pathname;
  return rest.startsWith('/') ? rest : `/${rest}`;
}

export async function readBody(req: Request, maxBytes = MAX_BODY_BYTES): Promise<unknown> {
  if (req.method === 'GET' || req.method === 'HEAD') return null;
  const text = await req.text();
  if (text.length > maxBytes) throw new CustomFieldError(413, 'TOO_LARGE', 'The request is too large.');
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new CustomFieldError(400, 'BAD_JSON', 'The request body is not valid JSON.');
  }
}

export function createHandler(env: HandlerEnv, deps: HandlerDeps): (req: Request) => Promise<Response> {
  const newRequestId = deps.newRequestId ?? (() => globalThis.crypto.randomUUID());
  return async (req: Request) => {
    const origin = req.headers.get('origin');
    const cors = corsHeaders(env, origin);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    // Browsers from unknown origins are refused outright.
    if (origin && !env.corsAllowedOrigins.includes(origin)) {
      return json(403, { error: 'Origin not allowed.', code: 'ORIGIN_NOT_ALLOWED' }, cors);
    }
    if (!env.enabled) {
      return json(503, { error: 'Custom fields are turned off.', code: 'FEATURE_DISABLED' }, cors);
    }
    const requestId = newRequestId();
    const url = new URL(req.url);
    const path = functionSubPath(url.pathname);

    try {
      const body = await readBody(req);

      // Internal jobs (scheduled): authenticated by a shared secret, never by a user token.
      if (path.startsWith('/internal/')) {
        const secret = req.headers.get('x-cron-secret') ?? '';
        if (!env.cronSecret || !timingSafeEqual(secret, env.cronSecret)) {
          return json(401, { error: 'Not allowed.', code: 'UNAUTHORIZED' }, cors);
        }
        const core = new CustomFieldCore({ actor: SYSTEM_ACTOR, repo: deps.repo(), requestId, timeZone: env.timeZone });
        if (req.method === 'POST' && path === '/internal/purge') return json(200, await core.purgeExpired(), cors);
        if (req.method === 'POST' && path === '/internal/reconcile-orphans') {
          if (!partnerLookupEnabled(env.partners)) {
            return json(200, { orphaned: 0, aborted: true, reason: 'Partner lookup is not configured.' }, cors);
          }
          const ids = await listAllPartnerIds(env.partners);
          if (!ids) return json(200, { orphaned: 0, aborted: true, reason: 'Partner list could not be read completely.' }, cors);
          return json(200, await core.reconcileOrphans(ids), cors);
        }
        return json(404, { error: 'Unknown endpoint.', code: 'NO_ROUTE' }, cors);
      }

      const token = req.headers.get('x-google-access-token') ?? '';
      const email = await verifyGoogleAccessToken(token, env.identity);
      const actor = await lookupActor(email, env.identity);
      const core = new CustomFieldCore({
        actor,
        repo: deps.repo(),
        requestId,
        timeZone: env.timeZone,
        partnerExists: (id) => partnerExists(env.partners, id),
      });
      const res = await routeCustomFields(core, { method: req.method, path, query: url.searchParams, body });
      return json(res.status, res.body, { ...cors, 'x-request-id': requestId });
    } catch (err) {
      const res = errorResponse(err);
      return json(res.status, res.body, { ...cors, 'x-request-id': requestId });
    }
  };
}
