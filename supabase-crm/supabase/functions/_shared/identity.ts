/**
 * Partner custom fields — caller identity for the Edge Function.
 *
 * 1. Verify the Google OAuth access token with Google's tokeninfo endpoint
 *    (same checks as verifyGoogleTokenInfo in server/cmsBridge.ts, but strict:
 *    the client id must be configured).
 * 2. Resolve the employee profile through the shared project's EXISTING
 *    read-only RPC `lookup_login_profile` (migration 024). Nothing in the shared
 *    project is created or changed.
 *
 * `fetch` is injected so this runs unchanged under Deno, Node and Vitest.
 */
import { CustomFieldError, type Actor } from './types.ts';
import { normalizeDept, normalizeOrgRole } from './policy.ts';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface IdentityConfig {
  googleClientId: string;
  allowedDomains: string[];
  sharedSupabaseUrl: string;
  sharedSupabaseAnonKey: string;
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
const CACHE_MAX = 500;

function remember<T>(map: Map<string, CacheEntry<T>>, key: string, value: T, expiresAt: number): void {
  if (map.size >= CACHE_MAX) map.delete(map.keys().next().value as string);
  map.set(key, { value, expiresAt });
}

export function clearIdentityCaches(): void {
  tokenCache.clear();
  profileCache.clear();
}

const unauthorized = (msg: string) => new CustomFieldError(401, 'UNAUTHORIZED', msg);

export async function verifyGoogleAccessToken(token: string, cfg: IdentityConfig): Promise<string> {
  const now = cfg.now ?? Date.now;
  const f = cfg.fetch ?? fetch;
  if (!token) throw unauthorized('Sign in again to continue.');
  if (!cfg.googleClientId) throw new CustomFieldError(500, 'MISCONFIGURED', 'Sign-in is not configured on the server.');
  const cached = tokenCache.get(token);
  if (cached && cached.expiresAt > now()) return cached.value;

  let info: { email?: string; email_verified?: string | boolean; aud?: string; azp?: string; exp?: string; error?: string };
  try {
    const resp = await f(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`);
    if (!resp.ok) throw unauthorized('Your session has expired. Sign in again.');
    info = await resp.json();
  } catch (e) {
    if (e instanceof CustomFieldError) throw e;
    throw new CustomFieldError(503, 'AUTH_UNAVAILABLE', 'Could not verify your sign-in. Try again in a moment.');
  }
  if (info.error || !info.email) throw unauthorized('Your session has expired. Sign in again.');
  if (String(info.email_verified).toLowerCase() !== 'true') throw unauthorized('Your Google email is not verified.');
  if (info.aud !== cfg.googleClientId && info.azp !== cfg.googleClientId) throw unauthorized('This sign-in was not issued for the CRM.');
  const email = info.email.trim().toLowerCase();
  const domain = email.split('@')[1] ?? '';
  if (cfg.allowedDomains.length > 0 && !cfg.allowedDomains.includes(domain)) {
    throw new CustomFieldError(403, 'DOMAIN_NOT_ALLOWED', `Accounts from @${domain} cannot use the CRM.`);
  }
  const exp = info.exp ? Number(info.exp) * 1000 : now() + TOKEN_CACHE_MS;
  if (exp <= now()) throw unauthorized('Your session has expired. Sign in again.');
  remember(tokenCache, token, email, Math.min(exp, now() + TOKEN_CACHE_MS));
  return email;
}

export async function lookupActor(email: string, cfg: IdentityConfig): Promise<Actor> {
  const now = cfg.now ?? Date.now;
  const f = cfg.fetch ?? fetch;
  const cached = profileCache.get(email);
  if (cached && cached.expiresAt > now()) return cached.value;
  if (!cfg.sharedSupabaseUrl || !cfg.sharedSupabaseAnonKey) {
    throw new CustomFieldError(500, 'MISCONFIGURED', 'The employee directory is not configured on the server.');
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
    // Fail closed.
    throw new CustomFieldError(503, 'DIRECTORY_UNAVAILABLE', 'Could not check your employee profile. Try again in a moment.');
  }
  const row = Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
  if (!row || typeof row.email !== 'string') {
    throw new CustomFieldError(403, 'EMPLOYEE_NOT_REGISTERED', 'Your email is not registered as a CRM employee.');
  }
  // Contract check: the RPC must keep returning these columns.
  for (const col of ['id', 'email', 'status']) {
    if (!(col in row)) throw new CustomFieldError(503, 'DIRECTORY_CONTRACT', 'The employee directory changed shape. This feature is unavailable.');
  }
  const dept = normalizeDept(String(row.department_code ?? row.role ?? ''));
  const actor: Actor = {
    profile_id: typeof row.id === 'string' ? row.id : null,
    email,
    department_code: dept,
    org_role: normalizeOrgRole(dept, typeof row.org_role === 'string' ? row.org_role : null),
    status: String(row.status ?? 'inactive'),
  };
  if (actor.status !== 'active') throw new CustomFieldError(403, 'ACCOUNT_DEACTIVATED', 'Your CRM account is deactivated.');
  remember(profileCache, email, actor, now() + PROFILE_CACHE_MS);
  return actor;
}
