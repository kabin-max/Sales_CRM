export interface ProfileAuditEntry {
  table_name?: string;
  record_id?: string | number | null;
  action?: string;
  actor_id?: string | null;
  created_at?: string;
  new_data?: Record<string, unknown> | null;
  old_data?: Record<string, unknown> | null;
}

export interface ProfileAuthorityState {
  auditLogs?: readonly ProfileAuditEntry[];
}

export interface ProfileAuthorityRecord {
  id: string;
  email?: string;
  updated_at?: string;
}

function normalizeEmailValue(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function isProfileAuditFor(
  log: ProfileAuditEntry,
  profileId: string,
  profileEmail?: string,
): boolean {
  if (log.table_name !== 'profiles') return false;
  if (String(log.record_id ?? '') === String(profileId)) {
    return true;
  }
  const targetEmail = normalizeEmailValue(profileEmail);
  if (!targetEmail) return false;
  const auditEmail =
    normalizeEmailValue(log.new_data?.email) || normalizeEmailValue(log.old_data?.email);
  return auditEmail !== '' && auditEmail === targetEmail;
}

/**
 * Returns true when a profile has at least one audit entry authored by someone
 * else (Admin/HR/system). Such a profile is authoritative directory data and
 * must not be treated as a user's temporary self-bootstrap profile.
 */
export function hasAdminAuthoredProfileEvent(
  auditLogs: readonly ProfileAuditEntry[] | undefined,
  profileId: string,
  profileEmail?: string,
): boolean {
  return (auditLogs ?? []).some(
    (log) =>
      isProfileAuditFor(log, profileId, profileEmail) &&
      log.actor_id !== null &&
      log.actor_id !== undefined &&
      String(log.actor_id) !== String(profileId),
  );
}

/** Timestamp of the latest Admin/HR-authored audit event for a profile (0 if none). */
export function latestAdminProfileAuditTime(
  auditLogs: readonly ProfileAuditEntry[] | undefined,
  profileId: string,
  profileEmail?: string,
): number {
  let latest = 0;
  for (const log of auditLogs ?? []) {
    if (!isProfileAuditFor(log, profileId, profileEmail)) continue;
    if (log.actor_id === null || log.actor_id === undefined) continue;
    if (String(log.actor_id) === String(profileId)) continue;
    const parsed = Date.parse(String(log.created_at ?? '')) || 0;
    if (parsed > latest) latest = parsed;
  }
  return latest;
}

/**
 * A profile is a self-bootstrapped placeholder only when:
 * 1. its INSERT audit was written by the user themselves, AND
 * 2. no Admin/HR has since created/edited the profile.
 *
 * The second condition is what makes an Admin department correction win over
 * an earlier self-service Sales profile created by the same browser/account.
 */
export function isSelfBootstrappedProfileRecord(
  state: ProfileAuthorityState,
  profile: ProfileAuthorityRecord,
): boolean {
  const logs = state.auditLogs ?? [];
  const hasSelfInsert = logs.some(
    (log) =>
      isProfileAuditFor(log, profile.id, profile.email) &&
      log.action === 'INSERT' &&
      String(log.actor_id ?? '') === String(profile.id),
  );
  if (!hasSelfInsert) return false;
  return !hasAdminAuthoredProfileEvent(logs, profile.id, profile.email);
}

/**
 * Decides whether the shared/server version of a profile should replace the
 * browser-local version.
 *
 * Rules (prevents stale self-service Sales defaults from overriding an
 * Admin's department assignment):
 * - Admin-managed remote + self-bootstrapped local  -> adopt remote.
 * - Self-bootstrapped remote + Admin-managed local  -> keep local.
 * - Both Admin-managed                              -> newest admin audit wins;
 *   equal audit times fall back to newest `updated_at`, then remote.
 * - Neither Admin-managed                           -> newest `updated_at` wins,
 *   ties prefer remote.
 */
export function shouldAdoptRemoteProfile(
  remote: ProfileAuthorityRecord,
  remoteLogs: readonly ProfileAuditEntry[] | undefined,
  local: ProfileAuthorityRecord,
  localLogs: readonly ProfileAuditEntry[] | undefined,
): boolean {
  const remoteIsAdminManaged = hasAdminAuthoredProfileEvent(
    remoteLogs,
    remote.id,
    remote.email,
  );
  const localIsAdminManaged = hasAdminAuthoredProfileEvent(
    localLogs,
    local.id,
    local.email,
  );

  if (remoteIsAdminManaged && !localIsAdminManaged) return true;
  if (!remoteIsAdminManaged && localIsAdminManaged) return false;

  if (remoteIsAdminManaged && localIsAdminManaged) {
    const remoteAdminTime = latestAdminProfileAuditTime(
      remoteLogs,
      remote.id,
      remote.email,
    );
    const localAdminTime = latestAdminProfileAuditTime(
      localLogs,
      local.id,
      local.email,
    );
    if (remoteAdminTime !== localAdminTime) {
      return remoteAdminTime > localAdminTime;
    }
    const remoteUpdatedAt = Date.parse(String(remote.updated_at ?? '')) || 0;
    const localUpdatedAt = Date.parse(String(local.updated_at ?? '')) || 0;
    if (remoteUpdatedAt !== localUpdatedAt) {
      return remoteUpdatedAt > localUpdatedAt;
    }
    return true;
  }

  const remoteIsSelfBootstrap = isSelfBootstrappedProfileRecord(
    { auditLogs: remoteLogs },
    remote,
  );
  const localIsSelfBootstrap = isSelfBootstrappedProfileRecord(
    { auditLogs: localLogs },
    local,
  );
  if (remoteIsSelfBootstrap !== localIsSelfBootstrap) {
    return !remoteIsSelfBootstrap;
  }

  const remoteUpdatedAt = Date.parse(String(remote.updated_at ?? '')) || 0;
  const localUpdatedAt = Date.parse(String(local.updated_at ?? '')) || 0;
  return remoteUpdatedAt >= localUpdatedAt;
}