/**
 * HRMS — caller identity for the Edge Function. Same contract as the
 * partner-billing identity module (supabase-crm/.../_shared/identity.ts), kept
 * self-contained so this function bundles from its own project folder:
 *
 * 1. Verify the Google OAuth access token with Google's tokeninfo endpoint
 *    (audience = the CRM client id, verified email, allowed domain, not expired).
 * 2. Resolve the employee through the existing read-only RPC
 *    `lookup_login_profile` (migration 024). Inactive accounts are refused.
 */
import { HrError, type Actor, type OrgRole } from './types.ts';
import { normalizeDept } from './policy.ts';
import { verifyTestLoginRequest } from '../testLogin.ts';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface IdentityConfig {
  googleClientId: string;
  allowedDomains: string[];
  sharedSupabaseUrl: string;
  sharedSupabaseAnonKey: string;
  /** TEST_LOGIN_EMAILS secret (see ../testLogin.ts). */
  testLoginEmails?: string;
  fetch?: FetchLike;
  now?: () => number;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}
const tokenCache = new Map<string, CacheEntry<string>>();
const profileCache = new Map<string, CacheEntry<Actor>>();
const TOKEN_CACHE_MS = 5 * 60_000;
const PROFILE_CACHE_MS = 60_000;

function remember<T>(map: Map<string, CacheEntry<T>>, key: string, value: T, expiresAt: number): void {
  if (map.size >= 500) map.delete(map.keys().next().value as string);
  map.set(key, { value, expiresAt });
}

export function clearHrIdentityCaches(): void {
  tokenCache.clear();
  profileCache.clear();
}

const unauthorized = (msg: string) => new HrError(401, 'UNAUTHORIZED', msg);

export async function verifyGoogleAccessToken(token: string, cfg: IdentityConfig): Promise<string> {
  const now = cfg.now ?? Date.now;
  const f = cfg.fetch ?? fetch;
  if (!token) throw unauthorized('Sign in again to continue.');
  if (!cfg.googleClientId) throw new HrError(500, 'MISCONFIGURED', 'Sign-in is not configured on the server.');
  const cached = tokenCache.get(token);
  if (cached && cached.expiresAt > now()) return cached.value;
  let info: { email?: string; email_verified?: string | boolean; aud?: string; azp?: string; exp?: string; error?: string };
  try {
    const resp = await f(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`);
    if (!resp.ok) throw unauthorized('Your session has expired. Sign in again.');
    info = await resp.json();
  } catch (e) {
    if (e instanceof HrError) throw e;
    throw new HrError(503, 'AUTH_UNAVAILABLE', 'Could not verify your sign-in. Try again in a moment.');
  }
  if (info.error || !info.email) throw unauthorized('Your session has expired. Sign in again.');
  if (String(info.email_verified).toLowerCase() !== 'true') throw unauthorized('Your Google email is not verified.');
  if (info.aud !== cfg.googleClientId && info.azp !== cfg.googleClientId) throw unauthorized('This sign-in was not issued for the CRM.');
  const email = info.email.trim().toLowerCase();
  const domain = email.split('@')[1] ?? '';
  if (cfg.allowedDomains.length > 0 && !cfg.allowedDomains.includes(domain)) {
    throw new HrError(403, 'DOMAIN_NOT_ALLOWED', `Accounts from @${domain} cannot use the CRM.`);
  }
  const exp = info.exp ? Number(info.exp) * 1000 : now() + TOKEN_CACHE_MS;
  if (exp <= now()) throw unauthorized('Your session has expired. Sign in again.');
  remember(tokenCache, token, email, Math.min(exp, now() + TOKEN_CACHE_MS));
  return email;
}

/** Google token, or an allowed test account's Supabase session. */
export async function resolveHrRequest(req: Request, cfg: IdentityConfig): Promise<Actor> {
  const testEmail = await verifyTestLoginRequest(req, {
    supabaseUrl: cfg.sharedSupabaseUrl,
    supabaseAnonKey: cfg.sharedSupabaseAnonKey,
    emails: cfg.testLoginEmails,
    fetch: cfg.fetch,
  });
  return lookupActor(testEmail ?? (await verifyGoogleAccessToken(req.headers.get('x-google-access-token') ?? '', cfg)), cfg);
}

function orgRole(dept: string, raw: string | null): OrgRole {
  if (dept === 'admin' || raw === 'admin') return 'admin';
  return raw === 'team_lead' ? 'team_lead' : 'employee';
}

export async function lookupActor(email: string, cfg: IdentityConfig): Promise<Actor> {
  const now = cfg.now ?? Date.now;
  const f = cfg.fetch ?? fetch;
  const cached = profileCache.get(email);
  if (cached && cached.expiresAt > now()) return cached.value;
  if (!cfg.sharedSupabaseUrl || !cfg.sharedSupabaseAnonKey) {
    throw new HrError(500, 'MISCONFIGURED', 'The employee directory is not configured on the server.');
  }
  let rows: unknown;
  try {
    const resp = await f(`${cfg.sharedSupabaseUrl.replace(/\/+$/, '')}/rest/v1/rpc/lookup_login_profile`, {
      method: 'POST',
      headers: {
        apikey: cfg.sharedSupabaseAnonKey,
        Authorization: `Bearer ${cfg.sharedSupabaseAnonKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_email: email }),
    });
    if (!resp.ok) throw new Error(`lookup_login_profile ${resp.status}`);
    rows = await resp.json();
  } catch {
    throw new HrError(503, 'DIRECTORY_UNAVAILABLE', 'Could not check your employee profile. Try again in a moment.');
  }
  const row = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
  if (!row || typeof row.email !== 'string') throw new HrError(403, 'EMPLOYEE_NOT_REGISTERED', 'Your email is not registered as a CRM employee.');
  for (const col of ['id', 'email', 'status']) {
    if (!(col in row)) throw new HrError(503, 'DIRECTORY_CONTRACT', 'The employee directory changed shape. This feature is unavailable.');
  }
  const dept = normalizeDept(String(row.department_code ?? row.role ?? ''));
  const actor: Actor = {
    profile_id: typeof row.id === 'string' ? row.id : null,
    email,
    department_code: dept,
    org_role: orgRole(dept, typeof row.org_role === 'string' ? row.org_role : null),
    status: String(row.status ?? 'inactive'),
    full_name: typeof row.full_name === 'string' ? row.full_name : null,
  };
  if (actor.status !== 'active') throw new HrError(403, 'ACCOUNT_DEACTIVATED', 'Your CRM account is deactivated.');
  remember(profileCache, email, actor, now() + PROFILE_CACHE_MS);
  return actor;
}
