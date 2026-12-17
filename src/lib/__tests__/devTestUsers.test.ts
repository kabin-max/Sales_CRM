import { beforeEach, describe, expect, it, vi } from 'vitest';
import { crmService, crmStore, loadLocalDb } from '../crmStore';
import { DEV_TEST_USERS } from '../devTestUsers';
import { findDevProfile, requestDevSessionToken } from '../devTestAuth';
import {
  PERMISSIONS,
  departmentHomePath,
  hasPermission,
  resolveDepartmentCode,
  resolveOrgRole,
  resolvePermissions,
} from '../rbac';

const EXPECTED_HOME: Record<string, string> = {
  admin: '/admin',
  sales: '/dashboard',
  marketing: '/marketing',
  hr: '/hr',
  finance: '/finance',
  support: '/support',
};

const DEPARTMENT_PERMISSIONS = {
  sales: PERMISSIONS.LEAD_MANAGE,
  marketing: PERMISSIONS.BLOG_WRITE,
  hr: PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY,
  finance: PERMISSIONS.INVOICE_MANAGE,
  support: PERMISSIONS.TICKET_MANAGE,
} as const;

const DEPARTMENT_USERS = DEV_TEST_USERS.filter((user) => user.orgRole !== 'admin');

describe('Seeded dev test users', () => {
  beforeEach(async () => {
    await crmStore.resetLocalDb();
    // Mirror the local seed script output in the test DB.
    const nowIso = new Date().toISOString();
    const db = loadLocalDb();
    for (const user of DEV_TEST_USERS) {
      const lead = DEV_TEST_USERS.find(
        (candidate) =>
          candidate.departmentCode === user.departmentCode && candidate.orgRole === 'team_lead'
      );
      db.profiles.push({
        id: `dev-seed-${user.letter}`,
        email: user.email,
        full_name: user.fullName,
        fullName: user.fullName,
        avatar_url: null,
        role: user.departmentCode,
        department_id: user.departmentCode,
        department_code: user.departmentCode,
        org_role: user.orgRole,
        job_title: user.jobTitle,
        manager_id: user.orgRole === 'employee' ? `dev-seed-${lead?.letter}` : null,
        status: 'active',
        dev_seed_id: `digo-dev-seed:${user.letter}`,
        dev_test_password_hash: 'invalid-test-hash',
        created_at: nowIso,
        updated_at: nowIso,
      });
    }
    crmStore.saveLocalDb(db);
  });

  it('has 15 department users (one Team Lead and two Employees each) plus one local admin', () => {
    expect(DEV_TEST_USERS).toHaveLength(16);
    expect(DEPARTMENT_USERS).toHaveLength(15);
    const admins = DEV_TEST_USERS.filter((user) => user.orgRole === 'admin');
    expect(admins.map((user) => user.email)).toEqual(['p@digosolution.com']);
    expect(admins[0].departmentCode).toBe('admin');
    for (const dept of Object.keys(EXPECTED_HOME).filter((code) => code !== 'admin')) {
      const users = DEV_TEST_USERS.filter((user) => user.departmentCode === dept);
      expect(users).toHaveLength(3);
      expect(users.filter((user) => user.orgRole === 'team_lead')).toHaveLength(1);
      expect(users.filter((user) => user.orgRole === 'employee')).toHaveLength(2);
    }
  });

  it('authenticates each seeded user and resolves the correct home and department', async () => {
    for (const user of DEV_TEST_USERS) {
      const profile = await crmService.authenticateGoogleUser(user.email, 'Ignored display name');
      expect(profile.email).toBe(user.email);
      expect(profile.full_name).toBe(user.fullName);
      expect(profile.status).toBe('active');
      expect(resolveDepartmentCode(profile)).toBe(user.departmentCode);
      expect(resolveOrgRole(profile)).toBe(user.orgRole);
      expect(departmentHomePath(resolveDepartmentCode(profile))).toBe(
        EXPECTED_HOME[user.departmentCode]
      );
    }
  });

  it('grants department-appropriate permissions and keeps Team Lead capabilities distinct', async () => {
    for (const user of DEPARTMENT_USERS) {
      const profile = await crmService.authenticateGoogleUser(user.email);
      const permissions = resolvePermissions(profile);
      const deptPermission = DEPARTMENT_PERMISSIONS[user.departmentCode as keyof typeof DEPARTMENT_PERMISSIONS];

      expect(hasPermission(permissions, deptPermission)).toBe(true);
      expect(hasPermission(permissions, PERMISSIONS.EMPLOYEE_MANAGE)).toBe(false);

      if (user.orgRole === 'team_lead') {
        expect(hasPermission(permissions, PERMISSIONS.TARGET_MANAGE)).toBe(true);
        // Team Leads can view/comment on leave, but only HR can approve it.
        expect(hasPermission(permissions, PERMISSIONS.LEAVE_COMMENT)).toBe(true);
        expect(hasPermission(permissions, PERMISSIONS.LEAVE_APPROVE)).toBe(
          user.departmentCode === 'hr'
        );
      } else {
        expect(hasPermission(permissions, PERMISSIONS.TARGET_MANAGE)).toBe(false);
        expect(hasPermission(permissions, PERMISSIONS.LEAVE_APPLY)).toBe(true);
      }
    }
  });

  it('signs the local admin test user into the admin portal with admin permissions', async () => {
    const profile = await crmService.authenticateGoogleUser('p@digosolution.com');
    expect(resolveDepartmentCode(profile)).toBe('admin');
    expect(resolveOrgRole(profile)).toBe('admin');
    expect(departmentHomePath(resolveDepartmentCode(profile))).toBe('/admin');
    expect(hasPermission(resolvePermissions(profile), PERMISSIONS.EMPLOYEE_MANAGE)).toBe(true);
    expect(findDevProfile('p@digosolution.com').email).toBe('p@digosolution.com');
  });

  it('rejects wrong passwords and non-seeded users in the dev credential verifier', async () => {
    const db = loadLocalDb();
    crmStore.saveLocalDb(db);

    // Credential verification now happens on the dev server (POST /__dev_login);
    // the client must surface server rejections and only return a profile after
    // the server has verified the PBKDF2 hash.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}')) as {
          email?: string;
          password?: string;
        };
        if (body.email === 'a@digosolution.com' && body.password === 'DevTest!2026') {
          return {
            ok: true,
            json: async () => ({ token: 'test-token', email: body.email }),
          } as Response;
        }
        return {
          ok: false,
          json: async () => ({ error: 'Invalid test user email or password.' }),
        } as Response;
      })
    );

    try {
      await expect(
        requestDevSessionToken('admin@digosolution.com', 'DevTest!2026')
      ).rejects.toThrow(/invalid test user/i);
      await expect(
        requestDevSessionToken('a@digosolution.com', 'wrong-password')
      ).rejects.toThrow(/invalid test user/i);

      const session = await requestDevSessionToken('a@digosolution.com', 'DevTest!2026');
      expect(session.token).toBe('test-token');
      expect(findDevProfile(session.email).email).toBe('a@digosolution.com');
      expect(() => findDevProfile('admin@digosolution.com')).toThrow(/seeded test user/i);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});