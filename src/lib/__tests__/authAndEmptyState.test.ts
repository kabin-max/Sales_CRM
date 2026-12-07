import { beforeEach, describe, expect, it } from 'vitest';
import { crmService, crmStore, loadLocalDb } from '../crmStore';
import { cmsService } from '../cmsService';
import { assertAllowedCompanyEmail, isAllowedCompanyEmail, isDesignatedAdminEmail } from '../supabase';
import {
  PERMISSIONS,
  departmentHomePath,
  hasPermission,
  profileRoleBadgeLabel,
  resolveDepartmentCode,
  resolveOrgRole,
  resolvePermissions,
} from '../rbac';
import {
  clearGoogleSession,
  isGoogleClientConfigured,
  loadSavedGoogleSession,
  verifyGoogleAccessToken,
} from '../googleAuth';
import { DepartmentCode, UserRole } from '@/types/crm';
import { shouldAdoptRemoteProfile } from '../profileAuthority';

function mockUserinfoFetch(payload: Record<string, unknown>, ok = true): typeof fetch {
  return (async () =>
    ({
      ok,
      json: async () => payload,
    }) as Response) as typeof fetch;
}

describe('Zero Dummy Data & Direct Google Domain Auth', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    clearGoogleSession();
    await crmStore.resetLocalDb();
    cmsService.resetLocalDb();
  });

  it('starts completely empty with zero dummy CRM or CMS records', async () => {
    const admin = await crmService.authenticateGoogleUser('admin@digosolution.com', 'Company Admin');
    expect(admin.role).toBe('admin');
    expect(admin.email).toBe('admin@digosolution.com');

    expect(await crmStore.getClients()).toEqual([]);
    expect(await crmStore.getDeals()).toEqual([]);
    expect(await crmStore.getLeads()).toEqual([]);
    expect(await crmStore.getActivities()).toEqual([]);
    expect(await crmStore.getHandoffTasks()).toEqual([]);
    expect(await crmStore.getQuotations()).toEqual([]);
    expect(await crmStore.getMonthlySalesHistory()).toEqual([]);

    expect(await cmsService.listBlogs()).toEqual([]);
    expect(await cmsService.listCareers()).toEqual([]);
    expect(await cmsService.listCareerApplications()).toEqual([]);
    expect(await cmsService.listPartnerLogos()).toEqual([]);
    expect(await cmsService.listSupportTickets()).toEqual([]);
    expect(await cmsService.listInquiries(admin)).toEqual([]);
    expect(await cmsService.listConsultations()).toEqual([]);
    expect(await cmsService.listProductQueries()).toEqual([]);
  });

  it('enforces exact company email domain matching and fails closed when unconfigured', () => {
    expect(isAllowedCompanyEmail('sita@digosolution.com')).toBe(true);
    expect(isAllowedCompanyEmail('  ADMIN@DigoSolution.com ')).toBe(true);

    expect(isAllowedCompanyEmail('user@gmail.com')).toBe(false);
    expect(isAllowedCompanyEmail('user@outlook.com')).toBe(false);
    expect(isAllowedCompanyEmail('spoof@notdigosolution.com')).toBe(false);
    expect(isAllowedCompanyEmail('spoof@digosolution.com.evil.org')).toBe(false);
    expect(isAllowedCompanyEmail('invalid-email')).toBe(false);
    expect(isAllowedCompanyEmail('')).toBe(false);

    // Fails closed if allowed domain config is empty
    expect(isAllowedCompanyEmail('sita@digosolution.com', '')).toBe(false);
    expect(() => assertAllowedCompanyEmail('sita@digosolution.com', '')).toThrow(/DOMAIN_CONFIG_MISSING/);
  });

  it('validates Google Client ID format cleanly', () => {
    expect(isGoogleClientConfigured('')).toBe(false);
    expect(isGoogleClientConfigured('your-google-client-id.apps.googleusercontent.com')).toBe(false);
    expect(isGoogleClientConfigured('not-a-google-id')).toBe(false);
    expect(isGoogleClientConfigured('1234567890-abc.apps.googleusercontent.com')).toBe(true);
  });

  it('verifies Google access token userinfo, persists company-domain sessions, and denies external domains', async () => {
    const companyUser = await verifyGoogleAccessToken(
      'valid-token',
      mockUserinfoFetch({
        sub: 'google-sub-1',
        email: 'sita@digosolution.com',
        email_verified: true,
        name: 'Sita Sharma',
        hd: 'digosolution.com',
      }),
      'digosolution.com'
    );

    expect(companyUser.email).toBe('sita@digosolution.com');
    expect(companyUser.name).toBe('Sita Sharma');
    expect(loadSavedGoogleSession('digosolution.com')?.email).toBe('sita@digosolution.com');

    // Changing allowed domain invalidates previously saved session
    expect(loadSavedGoogleSession('othercompany.com')).toBeNull();
    expect(loadSavedGoogleSession('digosolution.com')).toBeNull();

    // External @gmail.com userinfo is rejected and not saved
    await expect(
      verifyGoogleAccessToken(
        'gmail-token',
        mockUserinfoFetch({
          sub: 'google-sub-2',
          email: 'outsider@gmail.com',
          email_verified: true,
          name: 'Outsider',
        }),
        'digosolution.com'
      )
    ).rejects.toThrow(/DOMAIN_NOT_ALLOWED/);
    expect(loadSavedGoogleSession('digosolution.com')).toBeNull();

    // Unverified Google email is rejected
    await expect(
      verifyGoogleAccessToken(
        'unverified-token',
        mockUserinfoFetch({
          sub: 'google-sub-3',
          email: 'sita@digosolution.com',
          email_verified: false,
          name: 'Sita Sharma',
          hd: 'digosolution.com',
        }),
        'digosolution.com'
      )
    ).rejects.toThrow(/GOOGLE_EMAIL_UNVERIFIED/);
  });

  it('blocks unlisted company accounts and allows only employees registered in /admin/team (plus designated admins)', async () => {
    await expect(
      crmService.authenticateGoogleUser('personal@gmail.com', 'Personal User')
    ).rejects.toThrow(/DOMAIN_NOT_ALLOWED/);

    // Unlisted @digosolution.com user cannot sign in until Admin adds them on /admin/team
    await expect(
      crmService.authenticateGoogleUser('sushanaryal@digosolution.com', 'Sushan Aryal')
    ).rejects.toThrow(/EMPLOYEE_NOT_REGISTERED/);
    expect(loadLocalDb().profiles).toHaveLength(0);

    // Designated admin bootstraps as Admin even on an empty DB
    const admin = await crmService.authenticateGoogleUser('admin@digosolution.com', 'Company Admin');
    expect(admin.role).toBe('admin');
    expect(departmentHomePath(admin.department_code ?? admin.role)).toBe('/admin');

    // External invitations remain blocked
    await expect(
      crmService.createInvitation(admin.id, 'external@gmail.com', UserRole.SALES_REP)
    ).rejects.toThrow(/DOMAIN_NOT_ALLOWED/);

    // Still-unlisted @digosolution.com user with only an un-registered email is blocked
    await expect(
      crmService.authenticateGoogleUser('colleague@digosolution.com', 'Colleague')
    ).rejects.toThrow(/EMPLOYEE_NOT_REGISTERED/);

    // Admin adds employees across departments via /admin/team
    const deptCases: Array<{ email: string; name: string; dept: Exclude<DepartmentCode, 'admin'>; expectedHome: string }> = [
      { email: 'sales.rep@digosolution.com', name: 'Sales Rep', dept: 'sales', expectedHome: '/dashboard' },
      { email: 'mkt.rep@digosolution.com', name: 'Marketing Rep', dept: 'marketing', expectedHome: '/marketing' },
      { email: 'hr.rep@digosolution.com', name: 'HR Rep', dept: 'hr', expectedHome: '/hr' },
      { email: 'fin.rep@digosolution.com', name: 'Finance Rep', dept: 'finance', expectedHome: '/finance' },
      { email: 'kaka@digosolution.com', name: 'kaka', dept: 'support', expectedHome: '/support' },
    ];

    for (const c of deptCases) {
      await crmService.addTeamUser(admin.id, {
        fullName: c.name,
        companyEmail: c.email,
        password: 'TempPassword!99',
        departmentCode: c.dept,
        orgRole: 'employee',
      });
      const authed = await crmService.authenticateGoogleUser(c.email, 'Google Display Override');
      // Directory name & department are preserved and map straight to their department dashboard
      expect(authed.full_name).toBe(c.name);
      expect(authed.department_code).toBe(c.dept);
      expect(departmentHomePath(authed.department_code ?? authed.role)).toBe(c.expectedHome);
    }

    // Deactivated directory employee cannot log in
    const kakaProfile = loadLocalDb().profiles.find((p) => p.email === 'kaka@digosolution.com')!;
    await crmService.setUserActiveStatus(admin.id, kakaProfile.id, false);
    await expect(
      crmService.authenticateGoogleUser('kaka@digosolution.com', 'kaka')
    ).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
  });

  it('reconciles a stale self-bootstrapped Sales profile with an Admin Support correction on login', async () => {
    // 1. Admin exists
    const admin = await crmService.authenticateGoogleUser('kabin@digosolution.com', 'Kabin Shrestha');

    // 2. Sushan first self-bootstraps by logging in before being added by Admin.
    //    Because he is not in the directory yet, auth must reject him.
    await expect(
      crmService.authenticateGoogleUser('sushanaryal@digosolution.com', 'Sushan Aryal')
    ).rejects.toThrow(/EMPLOYEE_NOT_REGISTERED/);

    // 3. Admin adds Sushan to Support.
    const added = await crmService.addTeamUser(admin.id, {
      fullName: 'Sushan Aryal',
      companyEmail: 'sushanaryal@digosolution.com',
      password: 'TempPassword!99',
      departmentCode: 'support',
      orgRole: 'employee',
    });
    expect(added.profile.department_code).toBe('support');

    // 4. Login resolves to Support and redirects to the Support dashboard.
    const firstLogin = await crmService.authenticateGoogleUser(
      'sushanaryal@digosolution.com',
      'Sushan Aryal'
    );
    expect(firstLogin.department_code).toBe('support');
    expect(departmentHomePath(firstLogin.department_code ?? firstLogin.role)).toBe('/support');

    // 5. Simulate the browser's stale self-bootstrap Sales profile (the exact
    //    legacy state caused by the old sync bug) and an Admin correction in
    //    the shared dev DB.
    const db = loadLocalDb();
    const target = db.profiles.find((p) => p.email === 'sushanaryal@digosolution.com')!;
    const stale = structuredClone(target);
    stale.role = 'sales';
    stale.department_code = 'sales';
    stale.department_id = 'sales';
    stale.org_role = 'employee';
    const staleAudit = {
      id: 9999,
      table_name: 'profiles' as const,
      record_id: target.id,
      action: 'INSERT' as const,
      actor_id: target.id,
      new_data: stale as unknown as Record<string, unknown>,
      created_at: target.created_at,
    };
    const correctedAudit = {
      id: 10000,
      table_name: 'profiles' as const,
      record_id: target.id,
      action: 'UPDATE' as const,
      actor_id: admin.id,
      old_data: stale as unknown as Record<string, unknown>,
      new_data: target as unknown as Record<string, unknown>,
      created_at: '2026-12-06T12:00:00.000Z',
    };

    expect(
      shouldAdoptRemoteProfile(
        target,
        [staleAudit, correctedAudit],
        stale,
        [staleAudit],
      )
    ).toBe(true);

    // Reverse direction must not let the stale Sales copy win.
    expect(
      shouldAdoptRemoteProfile(stale, [staleAudit], target, [staleAudit, correctedAudit])
    ).toBe(false);

    // 6. Final stored record must stay Support, not get rewritten to Sales.
    const finalDb = loadLocalDb();
    const stored = finalDb.profiles.find((p) => p.email === 'sushanaryal@digosolution.com')!;
    expect(stored.department_code).toBe('support');
    expect(stored.role).toBe('support');
    expect(departmentHomePath(stored.department_code ?? stored.role)).toBe('/support');
  });

  it('recognizes admin and kabin under allowed company domain as designated admins', () => {
    expect(isDesignatedAdminEmail('admin@digosolution.com')).toBe(true);
    expect(isDesignatedAdminEmail('kabin@digosolution.com')).toBe(true);
    expect(isDesignatedAdminEmail('  KABIN@DigoSolution.com ')).toBe(true);

    expect(isDesignatedAdminEmail('sita@digosolution.com')).toBe(false);
    expect(isDesignatedAdminEmail('kabin@gmail.com')).toBe(false);
    expect(isDesignatedAdminEmail('admin@other.com')).toBe(false);
  });

  it('assigns admin role only to kabin and admin company accounts regardless of login order', async () => {
    // Unregistered non-designated user is blocked before any profile is created
    await expect(
      crmService.authenticateGoogleUser('first@digosolution.com', 'First User')
    ).rejects.toThrow(/EMPLOYEE_NOT_REGISTERED/);

    // Designated admin accounts become Admin cleanly
    const kabin = await crmService.authenticateGoogleUser('kabin@digosolution.com', 'Kabin');
    expect(kabin.role).toBe('admin');

    const secondAdmin = await crmService.authenticateGoogleUser('admin@digosolution.com', 'Admin Account');
    expect(secondAdmin.role).toBe('admin');
  });

  it('never promotes a registered sales@digosolution.com to admin and self-heals a previously mis-promoted sales profile', async () => {
    // Register sales@digosolution.com as sales Team Lead
    const kabin = await crmService.authenticateGoogleUser('kabin@digosolution.com', 'Kabin Shrestha');
    await crmService.addTeamUser(kabin.id, {
      fullName: 'Sales',
      companyEmail: 'sales@digosolution.com',
      password: 'TempPassword!99',
      departmentCode: 'sales',
      orgRole: 'team_lead',
    });

    const freshSales = await crmService.authenticateGoogleUser('sales@digosolution.com', 'Sales digo');
    expect(freshSales.role).toBe('sales');
    expect(departmentHomePath(freshSales.department_code ?? freshSales.role)).toBe('/dashboard');

    // Reset and simulate a browser window that previously mis-promoted sales@digosolution.com as Admin
    await crmStore.resetLocalDb();
    const db = loadLocalDb();
    const nowIso = new Date().toISOString();
    db.profiles.push({
      id: 'usr-mispromoted-sales',
      email: 'sales@digosolution.com',
      full_name: 'Sales digo',
      avatar_url: null,
      role: 'admin',
      department_id: 'admin',
      department_code: 'admin',
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    });
    db.auditLogs.push({
      id: 1001,
      table_name: 'profiles',
      record_id: 'usr-mispromoted-sales',
      action: 'INSERT',
      actor_id: 'usr-mispromoted-sales',
      new_data: { email: 'sales@digosolution.com', role: 'admin' },
      created_at: nowIso,
    });
    window.localStorage.setItem('digo_sales_crm_db_v5', JSON.stringify(db));

    const repairedSales = await crmService.authenticateGoogleUser('sales@digosolution.com', 'Sales digo');
    expect(repairedSales.role).toBe('sales');
    expect(repairedSales.department_code).toBe('sales');

    const storedDb = loadLocalDb();
    const storedProfile = storedDb.profiles.find((p) => p.email === 'sales@digosolution.com');
    expect(storedProfile?.role).toBe('sales');
  });

  it('upgrades an existing stored non-admin kabin profile in DB to admin with an UPDATE audit log', async () => {
    const db = loadLocalDb();
    const nowIso = new Date().toISOString();
    db.profiles.push(
      {
        id: 'usr-first',
        email: 'first@digosolution.com',
        full_name: 'First Admin',
        avatar_url: null,
        role: 'admin',
        status: 'active',
        created_at: nowIso,
        updated_at: nowIso,
      },
      {
        id: 'usr-kabin',
        email: 'kabin@digosolution.com',
        full_name: 'Kabin',
        avatar_url: null,
        role: 'sales',
        status: 'active',
        created_at: nowIso,
        updated_at: nowIso,
      }
    );
    window.localStorage.setItem('digo_sales_crm_db_v5', JSON.stringify(db));

    const authedKabin = await crmService.authenticateGoogleUser('kabin@digosolution.com', 'Kabin');
    expect(authedKabin.role).toBe('admin');

    const updatedDb = loadLocalDb();
    const storedKabin = updatedDb.profiles.find((p) => p.email === 'kabin@digosolution.com');
    expect(storedKabin?.role).toBe('admin');

    const upgradeAudit = updatedDb.auditLogs.find(
      (log) =>
        log.table_name === 'profiles' &&
        log.record_id === 'usr-kabin' &&
        log.action === 'UPDATE'
    );
    expect(upgradeAudit).toBeDefined();
  });

  it('syncs Sushan Aryal Support Employee from shared server DB over stale browser Sales cache and isolates permissions', async () => {
    const admin = await crmService.authenticateGoogleUser('kabin@digosolution.com', 'Kabin Shrestha');

    const addedSalesLead = await crmService.addTeamUser(admin.id, {
      fullName: 'Sales',
      companyEmail: 'sales@digosolution.com',
      password: 'TempPassword!99',
      departmentCode: 'sales',
      orgRole: 'team_lead',
    });
    const addedSalesEmp = await crmService.addTeamUser(admin.id, {
      fullName: 'susu',
      companyEmail: 'sushan@digosolution.com',
      password: 'TempPassword!99',
      departmentCode: 'sales',
      orgRole: 'employee',
    });
    const addedMarketing = await crmService.addTeamUser(admin.id, {
      fullName: 'Maya Marketing',
      companyEmail: 'maya@digosolution.com',
      password: 'TempPassword!99',
      departmentCode: 'marketing',
      orgRole: 'employee',
    });
    const addedSushanSupport = await crmService.addTeamUser(admin.id, {
      fullName: 'Sushan Aryal',
      companyEmail: 'sushanaryal@digosolution.com',
      password: 'TempPassword!99',
      departmentCode: 'support',
      orgRole: 'employee',
    });

    expect(addedSushanSupport.profile.role).toBe('support');
    expect(addedSushanSupport.profile.department_code).toBe('support');
    expect(addedSushanSupport.profile.org_role).toBe('employee');

    // Snapshot authoritative server DB state
    const serverState = loadLocalDb();

    // Simulate Sushan's friend laptop having a stale localStorage Sales copy
    // with a different profile ID, newer updated_at (e.g. avatar bump), and NO local audit logs
    const staleLocalDb = loadLocalDb();
    staleLocalDb.auditLogs = [];
    staleLocalDb.profiles = staleLocalDb.profiles.map((p) =>
      p.email === 'sushanaryal@digosolution.com'
        ? {
            ...p,
            id: 'usr-stale-friend-laptop',
            role: 'sales',
            department_code: 'sales',
            department_id: 'sales',
            org_role: 'employee',
            updated_at: '2099-01-01T00:00:00.000Z',
          }
        : p,
    );
    window.localStorage.setItem('digo_sales_crm_db_v5', JSON.stringify(staleLocalDb));

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/__local_crm_db') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          json: async () => ({ exists: true, state: serverState }),
        } as Response;
      }
      return { ok: true, json: async () => ({ ok: true }) } as Response;
    }) as typeof fetch;

    try {
      await crmStore.syncFromDevServerDb(true);
      const authedSushan = await crmService.authenticateGoogleUser(
        'sushanaryal@digosolution.com',
        'Sushan Aryal',
        'https://lh3.googleusercontent.com/avatar.png',
      );

      expect(authedSushan.id).toBe(addedSushanSupport.profile.id);
      expect(authedSushan.role).toBe('support');
      expect(authedSushan.department_code).toBe('support');
      expect(resolveDepartmentCode(authedSushan)).toBe('support');
      expect(resolveOrgRole(authedSushan)).toBe('employee');
      expect(profileRoleBadgeLabel(authedSushan)).toBe('Support · Employee');
      expect(departmentHomePath(resolveDepartmentCode(authedSushan))).toBe('/support');

      const sushanPerms = resolvePermissions(authedSushan);
      expect(hasPermission(sushanPerms, PERMISSIONS.TICKET_MANAGE)).toBe(true);
      expect(hasPermission(sushanPerms, PERMISSIONS.INQUIRY_MANAGE)).toBe(true);
      expect(hasPermission(sushanPerms, PERMISSIONS.CONSULTATION_MANAGE)).toBe(true);
      expect(hasPermission(sushanPerms, PERMISSIONS.PRODUCT_QUERY_MANAGE)).toBe(true);
      expect(hasPermission(sushanPerms, PERMISSIONS.LEAD_MANAGE)).toBe(false);
      expect(hasPermission(sushanPerms, PERMISSIONS.EMPLOYEE_MANAGE)).toBe(false);
      expect(hasPermission(sushanPerms, PERMISSIONS.TARGET_MANAGE)).toBe(false);

      // Existing users in other departments remain cleanly scoped to their departments
      expect(departmentHomePath(resolveDepartmentCode(addedSalesLead.profile))).toBe('/dashboard');
      expect(departmentHomePath(resolveDepartmentCode(addedSalesEmp.profile))).toBe('/dashboard');
      expect(departmentHomePath(resolveDepartmentCode(addedMarketing.profile))).toBe('/marketing');
      expect(departmentHomePath(resolveDepartmentCode(admin))).toBe('/admin');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
