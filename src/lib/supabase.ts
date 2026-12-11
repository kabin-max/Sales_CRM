import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const rawUrl = import.meta.env.VITE_SUPABASE_URL?.trim() || '';
const rawAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() || '';
const useSupabaseBackend = import.meta.env.VITE_USE_SUPABASE_BACKEND === 'true';

const isTestEnv =
  import.meta.env.MODE === 'test' ||
  (typeof process !== 'undefined' && Boolean(process.env?.VITEST));

const hasValidPublicSupabaseCreds =
  !isTestEnv &&
  Boolean(rawUrl) &&
  Boolean(rawAnonKey) &&
  rawUrl.startsWith('https://') &&
  !rawUrl.includes('your-crm-project.supabase.co') &&
  rawAnonKey !== 'your-public-anon-key';

export const isSupabaseConfigured =
  useSupabaseBackend && hasValidPublicSupabaseCreds;

/**
 * True when public Supabase credentials exist even if the full Supabase
 * backend mode is not enabled. Used for narrow, read-only integrations such
 * as resolving an employee's directory profile during production login.
 */
export const hasPublicSupabaseCreds = hasValidPublicSupabaseCreds;

/** Pre-auth, read-only profile directory client (anon key, no session). */
export const loginDirectoryClient: SupabaseClient | null = hasValidPublicSupabaseCreds
  ? createClient(rawUrl, rawAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    })
  : null;

export const isCmsBridgeEnabled =
  hasValidPublicSupabaseCreds &&
  import.meta.env.VITE_DISABLE_CMS_BRIDGE !== 'true' &&
  typeof window !== 'undefined';

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(rawUrl, rawAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

export const cmsRealtimeClient: SupabaseClient | null = hasValidPublicSupabaseCreds
  ? (supabase ??
      createClient(rawUrl, rawAnonKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
      }))
  : null;

export function parseAllowedEmailDomains(rawEnv?: string): string[] {
  const source =
    rawEnv !== undefined
      ? rawEnv
      : (import.meta.env.VITE_ALLOWED_EMAIL_DOMAIN ?? 'digosolution.com');
  return source
    .split(',')
    .map((entry) => entry.trim().toLowerCase().replace(/^@+/, ''))
    .filter(Boolean);
}

export function getPrimaryAllowedDomain(rawEnv?: string): string | null {
  return parseAllowedEmailDomains(rawEnv)[0] ?? null;
}

export function isAllowedCompanyEmail(
  email: string | null | undefined,
  rawEnv?: string
): boolean {
  const norm = (email ?? '').trim().toLowerCase();
  if (!norm || /\s/.test(norm)) return false;
  const parts = norm.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  const allowedDomains = parseAllowedEmailDomains(rawEnv);
  if (allowedDomains.length === 0) return false;
  return allowedDomains.includes(parts[1]);
}

const DESIGNATED_ADMIN_LOCAL_PARTS = new Set(['admin', 'kabin']);

export function isDesignatedAdminEmail(
  email: string | null | undefined,
  rawEnv?: string
): boolean {
  if (!isAllowedCompanyEmail(email, rawEnv)) return false;
  const localPart = (email ?? '').trim().toLowerCase().split('@')[0];
  return DESIGNATED_ADMIN_LOCAL_PARTS.has(localPart);
}

export function assertAllowedCompanyEmail(
  email: string | null | undefined,
  rawEnv?: string
): string {
  const domains = parseAllowedEmailDomains(rawEnv);
  if (domains.length === 0) {
    throw new Error('DOMAIN_CONFIG_MISSING: VITE_ALLOWED_EMAIL_DOMAIN is not configured.');
  }
  if (!isAllowedCompanyEmail(email, rawEnv)) {
    throw new Error(
      `DOMAIN_NOT_ALLOWED: Access denied for ${email?.trim() || 'this account'}. Only @${domains.join(', @')} Google accounts are allowed.`
    );
  }
  return (email ?? '').trim().toLowerCase();
}
