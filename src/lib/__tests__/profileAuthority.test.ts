import { describe, expect, it } from 'vitest';
import {
  hasAdminAuthoredProfileEvent,
  isSelfBootstrappedProfileRecord,
  shouldAdoptRemoteProfile,
  type ProfileAuditEntry,
} from '../profileAuthority';

const SELF_INSERT: ProfileAuditEntry = {
  table_name: 'profiles',
  record_id: 'usr-sushan-self-bootstrap',
  action: 'INSERT',
  actor_id: 'usr-sushan-self-bootstrap',
  created_at: '2026-12-06T11:21:43.086Z',
};

const ADMIN_DEPT_FIX: ProfileAuditEntry = {
  table_name: 'profiles',
  record_id: 'usr-sushan-self-bootstrap',
  action: 'UPDATE',
  actor_id: 'admin-kabin',
  created_at: '2026-12-06T11:37:54.817Z',
};

const STALE_SALES_BROWSER_PROFILE = {
  id: 'usr-sushan-self-bootstrap',
  email: 'sushanaryal@digosolution.com',
  updated_at: '2026-12-06T11:21:43.086Z',
  role: 'sales',
  department_code: 'sales',
  org_role: 'employee',
};

const CORRECTED_SUPPORT_SERVER_PROFILE = {
  id: 'usr-sushan-self-bootstrap',
  email: 'sushanaryal@digosolution.com',
  updated_at: '2026-12-06T11:37:54.817Z',
  role: 'support',
  department_code: 'support',
  org_role: 'employee',
};

describe('profile authority reconciliation', () => {
  it('recognizes an Admin-authored department correction even when the profile was originally self-bootstrapped', () => {
    expect(isSelfBootstrappedProfileRecord({ auditLogs: [SELF_INSERT] }, STALE_SALES_BROWSER_PROFILE)).toBe(
      true,
    );
    expect(hasAdminAuthoredProfileEvent([SELF_INSERT], STALE_SALES_BROWSER_PROFILE.id)).toBe(false);

    // Once an Admin edits the profile, the old self-INSERT no longer makes the
    // shared/server profile a disposable bootstrap placeholder.
    expect(
      isSelfBootstrappedProfileRecord(
        { auditLogs: [SELF_INSERT, ADMIN_DEPT_FIX] },
        CORRECTED_SUPPORT_SERVER_PROFILE,
      ),
    ).toBe(false);
    expect(hasAdminAuthoredProfileEvent([SELF_INSERT, ADMIN_DEPT_FIX], CORRECTED_SUPPORT_SERVER_PROFILE.id)).toBe(
      true,
    );
  });

  it('adopts an Admin-corrected Support profile over a stale self-bootstrapped Sales profile', () => {
    const staleLocalLogs: ProfileAuditEntry[] = [SELF_INSERT];
    const serverLogs: ProfileAuditEntry[] = [SELF_INSERT, ADMIN_DEPT_FIX];

    expect(
      shouldAdoptRemoteProfile(
        CORRECTED_SUPPORT_SERVER_PROFILE,
        serverLogs,
        STALE_SALES_BROWSER_PROFILE,
        staleLocalLogs,
      ),
    ).toBe(true);
  });

  it('does not let a stale self-bootstrapped Sales profile overwrite an Admin-managed Support profile', () => {
    const staleServerLogs: ProfileAuditEntry[] = [SELF_INSERT];
    const adminManagedLocalLogs: ProfileAuditEntry[] = [SELF_INSERT, ADMIN_DEPT_FIX];

    expect(
      shouldAdoptRemoteProfile(
        STALE_SALES_BROWSER_PROFILE,
        staleServerLogs,
        CORRECTED_SUPPORT_SERVER_PROFILE,
        adminManagedLocalLogs,
      ),
    ).toBe(false);
  });

  it('uses the newest Admin-authored revision when both copies are admin-managed', () => {
    const olderAdminUpdate: ProfileAuditEntry = {
      ...ADMIN_DEPT_FIX,
      created_at: '2026-12-06T11:30:00.000Z',
    };
    const newerAdminUpdate: ProfileAuditEntry = {
      ...ADMIN_DEPT_FIX,
      created_at: '2026-12-06T11:45:00.000Z',
    };

    expect(
      shouldAdoptRemoteProfile(
        { ...CORRECTED_SUPPORT_SERVER_PROFILE },
        [SELF_INSERT, newerAdminUpdate],
        { ...STALE_SALES_BROWSER_PROFILE },
        [SELF_INSERT, olderAdminUpdate],
      ),
    ).toBe(true);

    expect(
      shouldAdoptRemoteProfile(
        { ...STALE_SALES_BROWSER_PROFILE },
        [SELF_INSERT, olderAdminUpdate],
        { ...CORRECTED_SUPPORT_SERVER_PROFILE },
        [SELF_INSERT, newerAdminUpdate],
      ),
    ).toBe(false);
  });

  it('breaks equal-audit ties with the newest updated_at and prefers the server copy on full ties', () => {
    const local = {
      ...CORRECTED_SUPPORT_SERVER_PROFILE,
      updated_at: '2026-12-06T11:37:54.817Z',
    };
    const server = {
      ...CORRECTED_SUPPORT_SERVER_PROFILE,
      updated_at: '2026-12-06T12:00:00.000Z',
    };

    expect(
      shouldAdoptRemoteProfile(
        server,
        [SELF_INSERT, ADMIN_DEPT_FIX],
        local,
        [SELF_INSERT, ADMIN_DEPT_FIX],
      ),
    ).toBe(true);

    // Same timestamps -> keep the server/shared copy (remote=true for the
    // shared candidate passed first in the dev-server merge).
    const equalRemote = { ...CORRECTED_SUPPORT_SERVER_PROFILE, updated_at: '2026-12-06T12:00:00.000Z' };
    const equalLocal = { ...CORRECTED_SUPPORT_SERVER_PROFILE, updated_at: '2026-12-06T12:00:00.000Z' };
    expect(
      shouldAdoptRemoteProfile(
        equalRemote,
        [SELF_INSERT, ADMIN_DEPT_FIX],
        equalLocal,
        [SELF_INSERT, ADMIN_DEPT_FIX],
      ),
    ).toBe(true);
  });

  it('matches admin audit history by email even when profile ids differ, and prefers remote on tie without audits', () => {
    const adminAuditWithNewId: ProfileAuditEntry = {
      table_name: 'profiles',
      record_id: 'emp-new-id',
      action: 'INSERT',
      actor_id: 'admin-kabin',
      created_at: '2026-12-06T11:37:54.817Z',
      new_data: { email: 'sushanaryal@digosolution.com', role: 'support' },
    };

    expect(
      shouldAdoptRemoteProfile(
        { id: 'emp-new-id', email: 'sushanaryal@digosolution.com', updated_at: '2026-12-06T11:37:54.817Z' },
        [adminAuditWithNewId],
        { id: 'usr-old-stale-id', email: 'sushanaryal@digosolution.com', updated_at: '2026-12-07T01:00:00.000Z' },
        [],
      ),
    ).toBe(true);

    expect(
      shouldAdoptRemoteProfile(
        { id: 'emp-a', email: 'sushanaryal@digosolution.com', updated_at: '2026-12-06T12:00:00.000Z' },
        [],
        { id: 'emp-a', email: 'sushanaryal@digosolution.com', updated_at: '2026-12-06T12:00:00.000Z' },
        [],
      ),
    ).toBe(true);
  });
});