import type { SupabaseClient } from '@supabase/supabase-js';
import type { OrgRole, Profile } from '@/types/crm';
import { normalizeDepartmentCode } from '@/lib/rbac';

export type LoginDirectoryLookup = (email: string) => Promise<Profile | null>;

export function mapDirectoryProfileRow(
  row: Record<string, unknown>,
  fallbackEmail: string
): Profile {
  const dept = normalizeDepartmentCode(
    typeof row.department_code === 'string'
      ? row.department_code
      : typeof row.role === 'string'
        ? row.role
        : undefined
  );
  const orgRole: OrgRole =
    dept === 'admin' || row.org_role === 'admin'
      ? 'admin'
      : row.org_role === 'team_lead'
        ? 'team_lead'
        : 'employee';
  const fullName = String(row.full_name ?? '').trim() || fallbackEmail.split('@')[0];
  const profile: Profile = {
    id: String(row.id ?? ''),
    email: String(row.email ?? fallbackEmail).trim().toLowerCase(),
    full_name: fullName,
    fullName,
    avatar_url: (row.avatar_url as string | null) ?? null,
    department_id: (row.department_id as string | undefined) ?? dept,
    department_code: dept,
    role: dept,
    org_role: orgRole,
    status: (row.status as Profile['status']) || 'active',
    created_at: String(row.created_at ?? new Date().toISOString()),
    updated_at: String(row.updated_at ?? new Date().toISOString()),
  };
  // Only carry optional columns the row actually returned. The login RPC
  // selects a narrow column set, and writing `null` for absent columns would
  // wipe these fields from the cached profile on every login.
  for (const key of OPTIONAL_PROFILE_COLUMNS) {
    if (key in row) profile[key] = (row[key] as string | null) ?? null;
  }
  return profile;
}

const OPTIONAL_PROFILE_COLUMNS = ['job_title', 'manager_id', 'phone', 'joined_on'] as const;

/**
 * Build an exact-email directory lookup from a Supabase client. The client
 * must only be used against the constrained `lookup_login_profile` RPC.
 */
export function createLoginDirectoryLookup(
  client: Pick<SupabaseClient, 'rpc'> | null
): LoginDirectoryLookup {
  return async (email: string) => {
    if (!client) return null;
    const { data, error } = await client.rpc('lookup_login_profile', {
      p_email: email,
    });
    if (error) {
      throw new Error(`AUTH_DIRECTORY_UNAVAILABLE: ${error.message}`);
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return null;
    return mapDirectoryProfileRow(row as Record<string, unknown>, email);
  };
}

/** Merge the authoritative directory identity over any stale local copy. */
export function mergeDirectoryProfile(
  profiles: Profile[],
  remote: Profile,
  canonicalize: (profile: Profile) => Profile
): { profiles: Profile[]; profile: Profile } {
  const next = profiles.slice();
  const idx = next.findIndex(
    (profile) =>
      profile.id === remote.id ||
      profile.email.trim().toLowerCase() === remote.email.trim().toLowerCase()
  );
  const merged =
    idx >= 0
      ? canonicalize({ ...next[idx], ...structuredClone(remote) })
      : canonicalize(structuredClone(remote));
  if (idx >= 0) next[idx] = merged;
  else next.push(merged);
  // Return the merged record so the session sees the same identity as the cache.
  return { profiles: next, profile: structuredClone(merged) };
}