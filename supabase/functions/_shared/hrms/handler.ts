/**
 * HRMS — HTTP handler for the `hrms` Edge Function. Web-standard
 * Request/Response only, so it runs in Deno and in Vitest.
 *
 * Pipeline: CORS → kill switch → (public | cron | employee identity) →
 * one database transaction per mutating request → router.
 *
 * CORS: /public/* accepts the careers site origins (PUBLIC_CORS_ORIGINS);
 * everything else only the CRM origins (CORS_ALLOWED_ORIGINS).
 */
import { HrContext } from './context.ts';
import { resolveHrRequest, type IdentityConfig } from './identity.ts';
import type { AtsProvider, FileStore, HrRepo, Mailer } from './repo.ts';
import { hrErrorResponse, isMutation, isPublicPath, routeHr, routePublic, runScheduled } from './router.ts';
import { HrError, PUBLIC_ACTOR, SYSTEM_ACTOR, type Actor } from './types.ts';

export const HRMS_FUNCTION_NAME = 'hrms';

/** Room for a 5 MB CV (base64 ≈ 6.7 MB) plus the form. */
const PUBLIC_BODY_BYTES = 8 * 1024 * 1024;
const UPLOAD_BODY_BYTES = 14 * 1024 * 1024;
const DEFAULT_BODY_BYTES = 256 * 1024;

export interface HrmsEnv {
  enabled: boolean;
  corsAllowedOrigins: string[];
  publicCorsOrigins: string[];
  identity: IdentityConfig;
  cronSecret: string | null;
  /** Max public applications per IP per hour (per function instance). */
  applyRateLimit: number;
}

export function readHrmsEnv(get: (k: string) => string | undefined): HrmsEnv {
  const list = (v?: string) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    enabled: (get('HRMS_ENABLED') ?? 'false').toLowerCase() === 'true',
    corsAllowedOrigins: list(get('CORS_ALLOWED_ORIGINS')),
    publicCorsOrigins: list(get('PUBLIC_CORS_ORIGINS') || 'https://digosolution.com,https://www.digosolution.com'),
    identity: {
      googleClientId: get('GOOGLE_CLIENT_ID') ?? '',
      allowedDomains: list(get('ALLOWED_EMAIL_DOMAINS')).map((d) => d.replace(/^@/, '').toLowerCase()),
      sharedSupabaseUrl: get('SUPABASE_URL') ?? '',
      sharedSupabaseAnonKey: get('SUPABASE_ANON_KEY') ?? '',
      testLoginEmails: get('TEST_LOGIN_EMAILS'),
    },
    cronSecret: get('HRMS_CRON_SECRET') || null,
    applyRateLimit: Number(get('HRMS_APPLY_RATE_LIMIT') || 10),
  };
}

export interface HrmsDeps {
  repo: () => HrRepo;
  files: () => FileStore;
  mailer: () => Mailer;
  ats?: () => AtsProvider | null;
  now?: () => Date;
  /** Tests: skip Google and use this actor. */
  resolveActor?: (req: Request) => Promise<Actor>;
}

function corsHeaders(allowed: string[], origin: string | null): Record<string, string> {
  const h: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, x-google-access-token, authorization, apikey, x-client-info',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
  if (origin && allowed.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}

function json(status: number, body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

export function functionSubPath(pathname: string): string {
  const marker = `/${HRMS_FUNCTION_NAME}`;
  const idx = pathname.indexOf(marker);
  const rest = idx >= 0 ? pathname.slice(idx + marker.length) : pathname;
  return rest || '/';
}

async function readBody(req: Request, maxBytes: number): Promise<unknown> {
  if (!isMutation(req.method)) return null;
  const len = Number(req.headers.get('content-length') || 0);
  if (len > maxBytes) throw new HrError(413, 'BODY_TOO_LARGE', 'The upload is too large.');
  const text = await req.text();
  if (text.length > maxBytes) throw new HrError(413, 'BODY_TOO_LARGE', 'The upload is too large.');
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HrError(400, 'BAD_JSON', 'The request body is not valid JSON.');
  }
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const applyHits = new Map<string, number[]>();
function rateLimited(ip: string, limit: number, now: number): boolean {
  const hour = 3600_000;
  const hits = (applyHits.get(ip) ?? []).filter((t) => now - t < hour);
  if (hits.length >= limit) {
    applyHits.set(ip, hits);
    return true;
  }
  hits.push(now);
  applyHits.set(ip, hits);
  if (applyHits.size > 5000) applyHits.delete(applyHits.keys().next().value as string);
  return false;
}

export function createHrmsHandler(env: HrmsEnv, deps: HrmsDeps): (req: Request) => Promise<Response> {
  return async (req: Request) => {
    const url = new URL(req.url);
    const path = functionSubPath(url.pathname);
    const pub = isPublicPath(path);
    const origin = req.headers.get('origin');
    const allowed = pub ? [...env.publicCorsOrigins, ...env.corsAllowedOrigins] : env.corsAllowedOrigins;
    const cors = corsHeaders(allowed, origin);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (origin && !allowed.includes(origin)) return json(403, { error: 'Origin not allowed.', code: 'ORIGIN_NOT_ALLOWED' }, cors);
    if (!env.enabled) return json(503, { error: 'The HR system is turned off.', code: 'FEATURE_DISABLED' }, cors);

    const requestId = globalThis.crypto.randomUUID();
    const headers = { ...cors, 'x-request-id': requestId };
    try {
      const body = await readBody(req, pub ? PUBLIC_BODY_BYTES : /\/(signed|documents?|leave\/requests)$/.test(path) ? UPLOAD_BODY_BYTES : DEFAULT_BODY_BYTES);
      const repo = deps.repo();
      const make = (actor: Actor, r: HrRepo) =>
        new HrContext({ actor, repo: r, files: deps.files(), mailer: deps.mailer(), ats: deps.ats?.() ?? null, now: deps.now, requestId, companyDomains: env.identity.allowedDomains });

      if (path === '/internal/run-scheduled' && req.method === 'POST') {
        const secret = req.headers.get('x-cron-secret') ?? '';
        if (!env.cronSecret || !timingSafeEqual(secret, env.cronSecret)) throw new HrError(401, 'UNAUTHORIZED', 'Not allowed.');
        // New applications also start this job, so runs can overlap: one at a
        // time, or an applicant could be emailed twice.
        const out = await repo.transaction(async (r) => {
          await r.lock?.('hrms-scheduled');
          return runScheduled(make(SYSTEM_ACTOR, r));
        });
        return json(200, out, headers);
      }

      if (pub) {
        if (path === '/public/apply') {
          const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
          if (rateLimited(ip, env.applyRateLimit, Date.now())) {
            throw new HrError(429, 'RATE_LIMITED', 'Too many applications from this connection. Try again later.');
          }
        }
        const run = (r: HrRepo) => routePublic(make(PUBLIC_ACTOR, r), { method: req.method, path, query: url.searchParams, body });
        const res = isMutation(req.method) ? await repo.transaction(run) : await run(repo);
        return json(res.status, res.body, headers);
      }

      const actor = deps.resolveActor
        ? await deps.resolveActor(req)
        : await resolveHrRequest(req, env.identity);
      const run = (r: HrRepo) => routeHr(make(actor, r), { method: req.method, path, query: url.searchParams, body });
      const res = isMutation(req.method) ? await repo.transaction(run) : await run(repo);
      return json(res.status, res.body, headers);
    } catch (err) {
      const res = hrErrorResponse(err);
      return json(res.status, res.body, headers);
    }
  };
}
