/**
 * Marketing Edge Functions — caller identity. Same contract as the HRMS and
 * partner-billing identity modules, kept self-contained so each function
 * bundles on its own:
 *
 * 1. Verify the Google OAuth access token (`x-google-access-token`) with
 *    Google's tokeninfo endpoint (audience = CRM client id, verified email,
 *    allowed domain, not expired).
 * 2. Resolve the employee through the read-only RPC `lookup_login_profile`
 *    (migration 024). Inactive accounts are refused.
 */
import { verifyTestLoginRequest } from '../testLogin.ts';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface MarketingActor {
  id: string;
  email: string;
  fullName: string;
  departmentCode: string;
  orgRole: 'admin' | 'team_lead' | 'employee';
}

export interface IdentityConfig {
  googleClientId: string;
  allowedDomains: string[];
  supabaseUrl: string;
  supabaseAnonKey: string;
  /** TEST_LOGIN_EMAILS secret (see ../testLogin.ts). */
  testLoginEmails?: string;
  fetch?: FetchLike;
  now?: () => number;
}

export class IdentityError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(`${code}: ${message}`);
    this.status = status;
    this.code = code;
  }
}

const tokenCache = new Map<string, { email: string; expiresAt: number }>();
const actorCache = new Map<string, { actor: MarketingActor; expiresAt: number }>();

function normalizeDept(raw: string): string {
  const d = raw.trim().toLowerCase();
  if (d === 'digital marketing' || d === 'digital_marketing') return 'marketing';
  return d;
}

export async function resolveMarketingActor(token: string, cfg: IdentityConfig): Promise<MarketingActor> {
  const now = cfg.now ?? Date.now;
  const f = cfg.fetch ?? ((i: string, init?: RequestInit) => fetch(i, init));
  if (!token) throw new IdentityError(401, 'UNAUTHORIZED', 'Sign in again to continue.');
  if (!cfg.googleClientId) throw new IdentityError(500, 'MISCONFIGURED', 'Sign-in is not configured on the server.');

  const hit = tokenCache.get(token);
  let email = hit && hit.expiresAt > now() ? hit.email : '';
  if (!email) {
    let info: { email?: string; email_verified?: string | boolean; aud?: string; azp?: string; exp?: string; error?: string };
    try {
      const resp = await f(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`);
      if (!resp.ok) throw new IdentityError(401, 'UNAUTHORIZED', 'Your session has expired. Sign in again.');
      info = await resp.json();
    } catch (e) {
      if (e instanceof IdentityError) throw e;
      throw new IdentityError(503, 'AUTH_UNAVAILABLE', 'Could not verify your sign-in. Try again in a moment.');
    }
    if (info.error || !info.email) throw new IdentityError(401, 'UNAUTHORIZED', 'Your session has expired. Sign in again.');
    if (String(info.email_verified).toLowerCase() !== 'true') throw new IdentityError(401, 'UNAUTHORIZED', 'Your Google email is not verified.');
    if (info.aud !== cfg.googleClientId && info.azp !== cfg.googleClientId) throw new IdentityError(401, 'UNAUTHORIZED', 'This sign-in was not issued for the CRM.');
    email = info.email.trim().toLowerCase();
    const domain = email.split('@')[1] ?? '';
    if (cfg.allowedDomains.length && !cfg.allowedDomains.includes(domain)) {
      throw new IdentityError(403, 'DOMAIN_NOT_ALLOWED', `Accounts from @${domain} cannot use the CRM.`);
    }
    const exp = info.exp ? Number(info.exp) * 1000 : now() + 300_000;
    if (exp <= now()) throw new IdentityError(401, 'UNAUTHORIZED', 'Your session has expired. Sign in again.');
    if (tokenCache.size > 500) tokenCache.clear();
    tokenCache.set(token, { email, expiresAt: Math.min(exp, now() + 300_000) });
  }

  return lookupMarketingActor(email, cfg);
}

/** Google token, or an allowed test account's Supabase session. */
export async function resolveMarketingRequest(req: Request, cfg: IdentityConfig): Promise<MarketingActor> {
  const testEmail = await verifyTestLoginRequest(req, {
    supabaseUrl: cfg.supabaseUrl,
    supabaseAnonKey: cfg.supabaseAnonKey,
    emails: cfg.testLoginEmails,
    fetch: cfg.fetch,
  });
  if (testEmail) return lookupMarketingActor(testEmail, cfg);
  return resolveMarketingActor(req.headers.get('x-google-access-token') ?? '', cfg);
}

async function lookupMarketingActor(email: string, cfg: IdentityConfig): Promise<MarketingActor> {
  const now = cfg.now ?? Date.now;
  const f = cfg.fetch ?? ((i: string, init?: RequestInit) => fetch(i, init));
  const cached = actorCache.get(email);
  if (cached && cached.expiresAt > now()) return cached.actor;
  let rows: unknown;
  try {
    const resp = await f(`${cfg.supabaseUrl.replace(/\/+$/, '')}/rest/v1/rpc/lookup_login_profile`, {
      method: 'POST',
      headers: { apikey: cfg.supabaseAnonKey, Authorization: `Bearer ${cfg.supabaseAnonKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_email: email }),
    });
    if (!resp.ok) throw new Error(String(resp.status));
    rows = await resp.json();
  } catch {
    throw new IdentityError(503, 'DIRECTORY_UNAVAILABLE', 'Could not check your employee profile. Try again in a moment.');
  }
  const row = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
  if (!row || typeof row.id !== 'string') throw new IdentityError(403, 'EMPLOYEE_NOT_REGISTERED', 'Your email is not registered as a CRM employee.');
  if (String(row.status ?? 'inactive') !== 'active') throw new IdentityError(403, 'ACCOUNT_DEACTIVATED', 'Your CRM account is deactivated.');
  const dept = normalizeDept(String(row.department_code ?? row.role ?? ''));
  const rawRole = typeof row.org_role === 'string' ? row.org_role : '';
  const actor: MarketingActor = {
    id: row.id,
    email,
    fullName: typeof row.full_name === 'string' && row.full_name ? row.full_name : email,
    departmentCode: dept,
    orgRole: dept === 'admin' || rawRole === 'admin' ? 'admin' : rawRole === 'team_lead' ? 'team_lead' : 'employee',
  };
  if (actorCache.size > 500) actorCache.clear();
  actorCache.set(email, { actor, expiresAt: now() + 60_000 });
  return actor;
}

export function isMarketingParticipant(actor: MarketingActor): boolean {
  return actor.orgRole === 'admin' || actor.departmentCode === 'marketing';
}

/** CORS headers for an allowed CRM origin (none for others). */
export function corsHeaders(origin: string | null, allowed: string[]): Record<string, string> {
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'content-type, x-google-access-token, authorization, apikey, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

export function splitList(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}
