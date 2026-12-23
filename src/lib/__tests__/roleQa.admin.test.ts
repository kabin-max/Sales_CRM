/**
 * Role QA: Admin, plus cross-checks of every department's Team Lead and
 * Employee, one user from another department and inactive users.
 *
 * Layers, in order:
 *   1. permission set        (resolvePermissions / resolveOrgRole / canViewDepartmentRecords)
 *   2. visible nav           (getVisibleNavItems, computed the way Sidebar.tsx does)
 *   3. route guards          (full <App/> render with a mocked AuthContext)
 *   4. service reads         (data isolation between departments and teams)
 *   5. service writes        (team management, audit, portfolio transfer, handover,
 *                             and a 6-department write matrix)
 *
 * Tests named "BUG:" use `it.fails`: they assert the correct behaviour and
 * currently fail because of a real access bug (see the comment on each).
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DepartmentCode, OrgRole, Profile } from '@/types/crm';

const authState: { profile: Profile | null } = { profile: null };

vi.mock('@/context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
  useAuth: () => ({
    user: authState.profile,
    profile: authState.profile,
    isLoading: false,
    loading: false,
    authError: null,
    signInWithGoogle: async () => authState.profile,
    signInWithDevTestUser: async () => authState.profile,
    signInWithTestPassword: async () => authState.profile,
    signOut: async () => {},
    clearAuthError: () => {},
    refreshCurrentUser: async () => {},
  }),
}));

import { App } from '../../App';
import { ToastProvider } from '@/context/ToastContext';
import { crmService, crmStore, loadLocalDb, saveLocalDb, setAuthenticatedActorProfile } from '@/lib/crmStore';
import {
  ALL_PERMISSION_CODES,
  EMPLOYEE_RESTRICTED_PERMISSIONS,
  PERMISSIONS,
  canViewDepartmentRecords,
  departmentHomePath,
  isAdminProfile,
  resolveOrgRole,
  resolvePermissions,
  type PermissionCode,
} from '@/lib/rbac/permissions';
import { NAV_ITEMS, getVisibleNavItems } from '@/lib/rbac/navConfig';
import { crmHandover } from '@/lib/handover/crmHandover';
import { manageableEmployees, receiversFor } from '@/lib/handover/handoverService';
import { dmService, resetLocalDmState, __setDmServerUnavailableForTests } from '@/lib/marketing/dmService';
import { cmsService, loadCmsDb } from '@/lib/cmsService';
import { __setHrActorForTests } from '@/lib/hrms/client';
import { seedCmsTestState, seedCrmTestState, TEST_USERS } from './testFixtures';

// ---------------------------------------------------------------------------
// Cast of profiles
// ---------------------------------------------------------------------------

const NON_ADMIN_DEPTS = ['sales', 'marketing', 'hr', 'finance', 'support'] as const;
type NonAdminDept = (typeof NON_ADMIN_DEPTS)[number];
const ALL_DEPTS: DepartmentCode[] = ['admin', 'sales', 'marketing', 'hr', 'finance', 'support'];

const IDS = {
  admin: TEST_USERS.ADMIN_AARAV,
  sales_tl: TEST_USERS.SALES_RAMESH,
  sales_emp: TEST_USERS.SALES_SITA,
  sales_emp2: TEST_USERS.SALES_BIKASH,
  marketing_tl: 'a1a1a1a1-0000-4000-8000-000000000001',
  marketing_emp: TEST_USERS.MARKETING_AAYUSHA,
  hr_tl: 'a1a1a1a1-0000-4000-8000-000000000002',
  hr_emp: TEST_USERS.HR_PRAKASH,
  finance_tl: 'a1a1a1a1-0000-4000-8000-000000000003',
  finance_emp: TEST_USERS.ACCOUNTS_SARITA,
  support_tl: 'a1a1a1a1-0000-4000-8000-000000000004',
  support_emp: TEST_USERS.OPS_NITESH,
  inactive_admin: 'a1a1a1a1-0000-4000-8000-000000000005',
  inactive_sales_emp: 'a1a1a1a1-0000-4000-8000-000000000006',
} as const;
type Key = keyof typeof IDS;

const SPEC: Record<Key, { dept: DepartmentCode; org: OrgRole; status: Profile['status']; name: string }> = {
  admin: { dept: 'admin', org: 'admin', status: 'active', name: 'Dipak Gautam (MD)' },
  sales_tl: { dept: 'sales', org: 'team_lead', status: 'active', name: 'Ramesh KC' },
  sales_emp: { dept: 'sales', org: 'employee', status: 'active', name: 'Sita Sharma' },
  sales_emp2: { dept: 'sales', org: 'employee', status: 'active', name: 'Bikash Thapa' },
  marketing_tl: { dept: 'marketing', org: 'team_lead', status: 'active', name: 'Mira Marketing Lead' },
  marketing_emp: { dept: 'marketing', org: 'employee', status: 'active', name: 'Aayusha Koirala' },
  hr_tl: { dept: 'hr', org: 'team_lead', status: 'active', name: 'Hari HR Lead' },
  hr_emp: { dept: 'hr', org: 'employee', status: 'active', name: 'Prakash Joshi' },
  finance_tl: { dept: 'finance', org: 'team_lead', status: 'active', name: 'Fulmaya Finance Lead' },
  finance_emp: { dept: 'finance', org: 'employee', status: 'active', name: 'Sarita Aryal (CA)' },
  support_tl: { dept: 'support', org: 'team_lead', status: 'active', name: 'Suraj Support Lead' },
  support_emp: { dept: 'support', org: 'employee', status: 'active', name: 'Er. Nitesh Regmi' },
  inactive_admin: { dept: 'admin', org: 'admin', status: 'deactivated', name: 'Old Admin' },
  inactive_sales_emp: { dept: 'sales', org: 'employee', status: 'deactivated', name: 'Old Sales Rep' },
};

const tlKey = (d: NonAdminDept) => `${d}_tl` as Key;
const empKey = (d: NonAdminDept) => `${d}_emp` as Key;

/** Seeds the CRM fixture and normalises department, org role and status for every profile. */
async function seedCast(): Promise<void> {
  window.localStorage.clear();
  await seedCrmTestState();
  seedCmsTestState();
  const db = loadLocalDb();
  const nowIso = new Date().toISOString();
  for (const key of Object.keys(IDS) as Key[]) {
    const s = SPEC[key];
    const existing = db.profiles.find((p) => p.id === IDS[key]);
    const base: Profile = existing ?? {
      id: IDS[key],
      email: `${key.replace(/_/g, '.')}@digosolution.com`,
      full_name: s.name,
      role: s.dept,
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    };
    const next: Profile = {
      ...base,
      full_name: s.name,
      role: s.dept,
      department_code: s.dept,
      department_id: s.dept,
      org_role: s.org,
      status: s.status,
      updated_at: nowIso,
    };
    if (existing) Object.assign(existing, next);
    else db.profiles.push(next);
  }
  saveLocalDb(db);
  setAuthenticatedActorProfile(null);
}

function P(key: Key): Profile {
  const p = loadLocalDb().profiles.find((x) => x.id === IDS[key]);
  if (!p) throw new Error(`fixture profile ${key} missing`);
  return p;
}

function actAs(key: Key): Profile {
  const p = P(key);
  setAuthenticatedActorProfile(p);
  return p;
}

/** Runs an action and returns 'allowed' or the denial message. */
async function outcome(fn: () => Promise<unknown> | unknown): Promise<string> {
  try {
    await fn();
    return 'allowed';
  } catch (err) {
    return `denied: ${err instanceof Error ? err.message : String(err)}`;
  }
}

const AUTHZ_DENIAL = /FORBIDDEN|PERMISSION_DENIED|ACCOUNT_DEACTIVATED|UNAUTHORIZED|not found|Only the|only available|Administrator/i;

let leadSeq = 0;
const newLead = (owner_id?: string) => {
  leadSeq += 1;
  return {
    name: `QA Admin Lead ${leadSeq}`,
    company_name: `QA Admin Co ${leadSeq}`,
    phone: `+977-985${String(2000000 + leadSeq).padStart(7, '0')}`,
    email: `qa.admin.${leadSeq}.${Date.now()}@example.com`,
    city: 'Kathmandu',
    source: 'website' as const,
    interests: ['AWS resale/billing'] as never,
    owner_id,
  };
};

const sidebarNav = (p: Profile) => {
  // Mirrors Sidebar.tsx: isAdmin = resolveOrgRole(profile) === 'admin'.
  const orgRole = resolveOrgRole(p);
  return getVisibleNavItems(resolvePermissions(p), { isAdmin: orgRole === 'admin', orgRole });
};

beforeEach(async () => {
  leadSeq += 100;
  await seedCast();
  resetLocalDmState();
  __setDmServerUnavailableForTests(true);
});

afterEach(() => {
  setAuthenticatedActorProfile(null);
  authState.profile = null;
});

// ===========================================================================
// 1. Permission set
// ===========================================================================

describe('1. permission set', () => {
  it('Admin gets every permission code and admin org role', () => {
    const admin = P('admin');
    expect(resolveOrgRole(admin)).toBe('admin');
    expect(isAdminProfile(admin)).toBe(true);
    const perms = resolvePermissions(admin);
    expect([...perms].sort()).toEqual([...ALL_PERMISSION_CODES].sort());
  });

  it('an admin-department profile is Admin whatever org_role says', () => {
    const p = { ...P('admin'), org_role: 'employee' as OrgRole };
    expect(resolveOrgRole(p)).toBe('admin');
    expect(resolvePermissions(p).size).toBe(ALL_PERMISSION_CODES.length);
  });

  it('inactive Admin and inactive employee get no permissions and are not admin', () => {
    for (const key of ['inactive_admin', 'inactive_sales_emp'] as Key[]) {
      const p = P(key);
      expect(resolvePermissions(p).size).toBe(0);
      expect(isAdminProfile(p)).toBe(false);
      for (const d of ALL_DEPTS) expect(canViewDepartmentRecords(p, d)).toBe(false);
    }
  });

  const ADMIN_ONLY_POWERS: PermissionCode[] = [
    PERMISSIONS.EMPLOYEE_MANAGE,
    PERMISSIONS.EMAIL_PROVISION_MANAGE,
    PERMISSIONS.PERMISSION_MANAGE,
    PERMISSIONS.AUDIT_VIEW,
    PERMISSIONS.HIRE_REQUEST_MANAGE,
    PERMISSIONS.EVALUATION_READ_ALL,
    PERMISSIONS.PAYROLL_APPROVE,
    PERMISSIONS.NOTIFICATION_MANAGE,
  ];
  const SIGNATURE: Record<NonAdminDept, PermissionCode> = {
    sales: PERMISSIONS.LEAD_MANAGE,
    marketing: PERMISSIONS.BLOG_WRITE,
    hr: PERMISSIONS.EMPLOYEE_EDIT_HR,
    finance: PERMISSIONS.INVOICE_MANAGE,
    support: PERMISSIONS.TICKET_MANAGE,
  };

  for (const dept of NON_ADMIN_DEPTS) {
    it(`${dept} Team Lead: own-department powers + target.manage; no admin-only or other-department powers`, () => {
      const p = P(tlKey(dept));
      const perms = resolvePermissions(p);
      expect(resolveOrgRole(p)).toBe('team_lead');
      expect(perms.has(SIGNATURE[dept])).toBe(true);
      expect(perms.has(PERMISSIONS.TARGET_MANAGE)).toBe(true);
      // The Finance Team Lead approves payroll for payment (HRMS isFinanceApprover, migration 034).
      for (const code of ADMIN_ONLY_POWERS) {
        if (dept === 'finance' && code === PERMISSIONS.PAYROLL_APPROVE) continue;
        expect(perms.has(code), code).toBe(false);
      }
      expect(perms.has(PERMISSIONS.PAYROLL_APPROVE)).toBe(dept === 'finance');
      for (const other of NON_ADMIN_DEPTS) {
        if (other !== dept) expect(perms.has(SIGNATURE[other]), `${dept} TL has ${SIGNATURE[other]}`).toBe(false);
      }
      expect(perms.has(PERMISSIONS.LEAVE_APPROVE)).toBe(dept === 'hr');
      expect(perms.has(PERMISSIONS.BLOG_PUBLISH)).toBe(dept === 'marketing');
      expect(perms.has(PERMISSIONS.PROJECT_MANAGE)).toBe(dept === 'marketing');
      for (const d of ALL_DEPTS) expect(canViewDepartmentRecords(p, d), `${dept} TL view ${d}`).toBe(d === dept);
    });

    it(`${dept} Employee: own-department powers only; no restricted, admin or other-department powers`, () => {
      const p = P(empKey(dept));
      const perms = resolvePermissions(p);
      expect(resolveOrgRole(p)).toBe('employee');
      expect(perms.has(SIGNATURE[dept])).toBe(true);
      for (const code of EMPLOYEE_RESTRICTED_PERMISSIONS) expect(perms.has(code), code).toBe(false);
      expect(perms.has(PERMISSIONS.LEAVE_COMMENT)).toBe(false);
      expect(perms.has(PERMISSIONS.EVALUATION_WRITE_TEAM)).toBe(false);
      for (const other of NON_ADMIN_DEPTS) {
        if (other !== dept) expect(perms.has(SIGNATURE[other])).toBe(false);
      }
      for (const d of ALL_DEPTS) expect(canViewDepartmentRecords(p, d)).toBe(false);
    });
  }
});

// ===========================================================================
// 2. Visible navigation
// ===========================================================================

describe('2. visible navigation', () => {
  const adminOnlyItems = NAV_ITEMS.filter((i) => i.adminOnly);

  it('Admin sees every adminOnly item plus overview, team, handover and audit', () => {
    const nav = sidebarNav(P('admin'));
    const paths = new Set(nav.map((n) => n.path));
    expect(adminOnlyItems.length).toBeGreaterThan(10);
    for (const item of adminOnlyItems) expect(paths.has(item.path), item.id).toBe(true);
    for (const path of ['/admin', '/admin/team', '/admin/audit-security', '/team/handover']) {
      expect(paths.has(path), path).toBe(true);
    }
    for (const d of ['sales', 'marketing', 'hr', 'finance', 'support']) {
      expect(paths.has(`/admin/${d}/dashboard`), d).toBe(true);
    }
    // Employee portal homes and the personal overview are not in the Admin sidebar.
    for (const path of ['/dashboard', '/marketing', '/hr', '/finance', '/support', '/overview', '/team']) {
      expect(paths.has(path), path).toBe(false);
    }
  });

  const nonAdmins: Key[] = NON_ADMIN_DEPTS.flatMap((d) => [tlKey(d), empKey(d)]);
  for (const key of nonAdmins) {
    it(`${key}: no adminOnly item, no /admin path; handover only for Team Leads`, () => {
      const p = P(key);
      const isTl = SPEC[key].org === 'team_lead';
      for (const nav of [
        sidebarNav(p),
        // Defence: even when the caller omits isAdmin, the heuristic must not promote.
        getVisibleNavItems(resolvePermissions(p), { orgRole: resolveOrgRole(p) }),
      ]) {
        const ids = nav.map((n) => n.id);
        const paths = nav.map((n) => n.path);
        for (const item of adminOnlyItems) expect(ids).not.toContain(item.id);
        expect(paths.filter((x) => x.startsWith('/admin'))).toEqual([]);
        expect(paths.includes('/team/handover')).toBe(isTl);
        expect(paths.includes('/team')).toBe(isTl);
        expect(paths).toContain(departmentHomePath(SPEC[key].dept));
      }
    });
  }

  // BUG (low, defence in depth): getVisibleNavItems never checks profile.status and
  // Sidebar.tsx:255-256 derives isAdmin from resolveOrgRole() only, so a deactivated
  // Admin gets every adminOnly item (they have anyOf: []), and any deactivated user
  // still gets /overview, /me/* items. ProtectedRoute currently hides the layout for
  // inactive users, which is the only thing keeping this from showing.
  it('inactive Admin and inactive employee get no sidebar items', () => {
    expect(sidebarNav(P('inactive_admin'))).toEqual([]);
    expect(sidebarNav(P('inactive_sales_emp'))).toEqual([]);
  });
});

// ===========================================================================
// 3. Route guards (full App render)
// ===========================================================================

let landed = '';
const LocationProbe: React.FC = () => {
  landed = useLocation().pathname;
  return null;
};

async function renderRoute(path: string): Promise<{ landed: string; text: string }> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let root: Root | null = null;
  const origError = console.error;
  console.error = () => {};
  try {
    await act(async () => {
      root = createRoot(container);
      root.render(
        React.createElement(
          QueryClientProvider,
          { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
          React.createElement(
            MemoryRouter,
            { initialEntries: [path] },
            React.createElement(
              ToastProvider,
              null,
              React.createElement(App),
              React.createElement(LocationProbe),
            ),
          ),
        ),
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
    return { landed, text: container.textContent ?? '' };
  } finally {
    await act(async () => root?.unmount());
    container.remove();
    console.error = origError;
  }
}

const ADMIN_ROUTES = [
  '/admin', '/admin/team', '/admin/audit-security',
  '/admin/sales/dashboard', '/admin/marketing/dashboard', '/admin/hr/dashboard',
  '/admin/finance/dashboard', '/admin/support/dashboard', '/admin/workspace/dashboard',
  '/admin/operations/dashboard', '/admin/team-lead-view/sales', '/admin/team-lead-view/hr',
  '/admin/sales/leads', '/admin/sales/clients', '/admin/sales/follow-ups', '/admin/sales/partners',
  '/admin/sales/inquiries', '/admin/support/tickets', '/admin/support/inquiries',
  '/admin/support/consultations', '/admin/support/ops-handoffs', '/admin/marketing/blogs',
  '/admin/marketing/careers', '/admin/marketing/partner-listings', '/admin/hr/applications',
  '/admin/hr/leave-requests', '/admin/hr/email-requests', '/admin/hr/employees',
  '/admin/finance/billing', '/admin/finance/accounts-handoffs', '/admin/workspace/daily-logs',
  '/admin/workspace/leave', '/admin/workspace/requests',
];
const TEAM_ROUTES = ['/team', '/team/handover'];
/** Department route → who may open it (non-admin). */
const DEPT_ROUTES: Record<string, (dept: DepartmentCode, org: OrgRole) => boolean> = {
  '/dashboard': (d) => d === 'sales',
  '/leads/pipeline': (d) => d === 'sales',
  '/sales/partner-onboarding': (d, o) => d === 'sales' && o === 'team_lead',
  '/marketing': (d) => d === 'marketing',
  '/marketing/blogs': (d) => d === 'marketing',
  '/marketing/team': (d, o) => d === 'marketing' && o === 'team_lead',
  '/hr': (d) => d === 'hr',
  '/hr/leave': (d) => d === 'hr',
  '/finance': (d) => d === 'finance',
  '/finance/billing': (d) => d === 'finance',
  '/support': (d) => d === 'support',
  '/support/tickets': (d) => d === 'support',
};
const ADMIN_PORTAL_REDIRECT: Record<string, string> = {
  '/dashboard': '/admin/sales/dashboard',
  '/marketing': '/admin/marketing/dashboard',
  '/hr': '/admin/hr/dashboard',
  '/finance': '/admin/finance/dashboard',
  '/support': '/admin/support/dashboard',
};

function signIn(p: Profile) {
  authState.profile = p;
  setAuthenticatedActorProfile(p);
  __setHrActorForTests(p);
}

describe('3. route guards', () => {
  it('Admin opens every /admin route, /team/handover and every department page', async () => {
    const p = P('admin');
    signIn(p);
    const wrong: string[] = [];
    for (const path of [...ADMIN_ROUTES, ...TEAM_ROUTES, ...Object.keys(DEPT_ROUTES)]) {
      const expected = ADMIN_PORTAL_REDIRECT[path] ?? path;
      const res = await renderRoute(path);
      if (res.landed !== expected) wrong.push(`${path} -> ${res.landed} (expected ${expected})`);
    }
    // /admin/:department and the removed deals page redirect inside the admin area.
    expect((await renderRoute('/admin/sales')).landed).toBe('/admin/sales/dashboard');
    expect((await renderRoute('/admin/sales/deals')).landed).toBe('/admin/sales/clients');
    expect(wrong).toEqual([]);
  }, 120_000);

  const nonAdmins: Key[] = NON_ADMIN_DEPTS.flatMap((d) => [tlKey(d), empKey(d)]);
  for (const key of nonAdmins) {
    it(`${key}: /admin/* bounced home (Team Lead may open /admin/team), other departments bounced home`, async () => {
      const p = P(key);
      const { dept, org } = SPEC[key];
      const home = departmentHomePath(dept);
      signIn(p);
      const wrong: string[] = [];
      for (const path of ADMIN_ROUTES) {
        const res = await renderRoute(path);
        if (res.landed !== home) wrong.push(`${path} -> ${res.landed} (expected ${home})`);
      }
      for (const path of TEAM_ROUTES) {
        const res = await renderRoute(path);
        const expected = org === 'team_lead' ? path : home;
        if (res.landed !== expected) wrong.push(`${path} -> ${res.landed} (expected ${expected})`);
      }
      for (const [path, can] of Object.entries(DEPT_ROUTES)) {
        const res = await renderRoute(path);
        const expected = can(dept, org) ? path : home;
        if (res.landed !== expected) wrong.push(`${path} -> ${res.landed} (expected ${expected})`);
      }
      expect(wrong).toEqual([]);
    }, 120_000);
  }

  for (const key of ['inactive_admin', 'inactive_sales_emp'] as Key[]) {
    it(`${key}: every route shows the "Account deactivated" screen, never the page`, async () => {
      signIn(P(key));
      const wrong: string[] = [];
      for (const path of ['/admin', '/admin/team', '/admin/audit-security', '/admin/sales/leads', '/team/handover', '/dashboard', '/overview']) {
        const res = await renderRoute(path);
        if (!/Account deactivated/.test(res.text)) wrong.push(`${path} -> ${res.landed}: ${res.text.slice(0, 80)}`);
      }
      expect(wrong).toEqual([]);
    }, 60_000);
  }
});

// ===========================================================================
// 4. Service reads: data isolation
// ===========================================================================

describe('4. data isolation (service reads)', () => {
  it('Admin reads every lead, client, handoff task, profile, audit log and transfer', async () => {
    const id = IDS.admin;
    expect((await crmService.listLeads(id)).map((l) => l.id).sort()).toEqual(['lead-001', 'lead-002']);
    expect((await crmService.listClients(id)).map((c) => c.id).sort()).toEqual(['cli-101', 'cli-102']);
    expect((await crmService.listHandoffTasks(id)).map((t) => t.id).sort()).toEqual(['ht-101', 'ht-102']);
    expect((await crmService.listProfiles(id)).length).toBe(Object.keys(IDS).length);
    actAs('admin');
    expect((await crmStore.getAdminLeads()).length).toBe(2);
    expect((await crmStore.getAdminClients()).length).toBe(2);
    expect(Array.isArray(await crmService.listAuditLogs(id))).toBe(true);
    expect(Array.isArray(await crmService.listTransfers(id))).toBe(true);
    expect(Array.isArray(await crmService.listInvitations(id))).toBe(true);
  });

  it('Sales Team Lead sees the whole Sales team; Sales Employee only own leads', async () => {
    const own = { ownOnly: true };
    expect((await crmService.listLeads(IDS.sales_tl, own)).map((l) => l.id).sort()).toEqual(['lead-001', 'lead-002']);
    expect((await crmService.listLeads(IDS.sales_emp, own)).map((l) => l.id)).toEqual(['lead-001']);
    expect((await crmService.listLeads(IDS.sales_emp2, own)).map((l) => l.id)).toEqual(['lead-002']);
    // Without ownOnly a rep sees colleagues' leads, but never their contact details.
    const masked = (await crmService.listLeads(IDS.sales_emp)).find((l) => l.id === 'lead-002')!;
    expect(masked.is_contact_hidden).toBe(true);
    expect(masked.phone).toBe('');
    expect(masked.email).toBe('');
    expect((await crmService.listLeads(IDS.sales_tl)).every((l) => !l.is_contact_hidden)).toBe(true);
    // The pipeline board is backend-scoped to own leads for employees.
    const boardIds = async (id: string) =>
      (await crmService.listLeadBoard(id, {})).columns.flatMap((c) => c.leads.map((l) => l.id)).sort();
    expect(await boardIds(IDS.sales_emp)).toEqual(['lead-001']);
    expect(await boardIds(IDS.sales_tl)).toEqual(['lead-001', 'lead-002']);
    expect(await boardIds(IDS.hr_tl)).toEqual([]);
    // Colleagues' clients are listed with contact details masked.
    const empClients = await crmService.listClients(IDS.sales_emp);
    const other = empClients.find((c) => c.id === 'cli-102')!;
    expect(other.is_contact_hidden).toBe(true);
    expect(other.email).toBe('');
    const tlClients = await crmService.listClients(IDS.sales_tl);
    expect(tlClients.every((c) => !c.is_contact_hidden)).toBe(true);
  });

  for (const dept of ['marketing', 'hr', 'support'] as const) {
    for (const key of [tlKey(dept), empKey(dept)]) {
      it(`${key} reads no Sales leads or clients`, async () => {
        expect(await crmService.listLeads(IDS[key])).toEqual([]);
        expect(await crmService.listClients(IDS[key])).toEqual([]);
        expect(await crmService.getClientById(IDS[key], 'cli-101')).toBeNull();
      });
    }
  }

  it('handoff queues: Finance sees only accounts, Support only ops, Marketing/HR nothing', async () => {
    const ids = async (k: Key) => (await crmService.listHandoffTasks(IDS[k])).map((t) => t.id).sort();
    expect(await ids('finance_tl')).toEqual(['ht-102']);
    expect(await ids('finance_emp')).toEqual(['ht-102']);
    expect(await ids('support_tl')).toEqual(['ht-101']);
    expect(await ids('support_emp')).toEqual(['ht-101']);
    for (const k of ['marketing_tl', 'marketing_emp', 'hr_tl', 'hr_emp'] as Key[]) expect(await ids(k)).toEqual([]);
  });

  it('audit log, transfers and invitations are Admin-only for every Team Lead and Employee', async () => {
    for (const dept of NON_ADMIN_DEPTS) {
      for (const k of [tlKey(dept), empKey(dept)]) {
        await expect(crmService.listAuditLogs(IDS[k]), k).rejects.toThrow(/FORBIDDEN/);
        await expect(crmService.listTransfers(IDS[k]), k).rejects.toThrow(/FORBIDDEN/);
        await expect(crmService.listInvitations(IDS[k]), k).rejects.toThrow(/FORBIDDEN/);
        actAs(k);
        await expect(crmStore.getAdminLeads(), k).rejects.toThrow(/FORBIDDEN/);
        await expect(crmStore.getAdminClients(), k).rejects.toThrow(/FORBIDDEN/);
        await expect(crmStore.getAdminProfiles(), k).rejects.toThrow(/FORBIDDEN/);
        await expect(crmStore.getAuditLogs(), k).rejects.toThrow(/FORBIDDEN/);
        expect(await crmStore.getDeletedRecords()).toEqual({ clients: [], activities: [], leads: [] });
      }
    }
  });

  it('Team Leads see department targets only for their own department; Employees see none', async () => {
    const periodStart = new Date().toISOString().slice(0, 8) + '01';
    for (const department_code of ['sales', 'hr'] as const) {
      await crmService.upsertDepartmentTarget(IDS.admin, {
        department_code,
        period_type: 'monthly',
        period_start: periodStart,
        metric: 'revenue',
        target_value: 100,
      } as never);
    }
    const all = await crmService.listDepartmentTargets(IDS.admin, {});
    expect(all.map((t) => t.department_code).sort()).toEqual(['hr', 'sales']);
    expect((await crmService.listDepartmentTargets(IDS.hr_tl, {})).map((t) => t.department_code)).toEqual(['hr']);
    expect((await crmService.listDepartmentTargets(IDS.sales_tl, {})).map((t) => t.department_code)).toEqual(['sales']);
    await expect(crmService.listDepartmentTargets(IDS.sales_emp, {})).rejects.toThrow(/FORBIDDEN/);
  });

  it('inactive Admin and inactive employee cannot read anything', async () => {
    for (const k of ['inactive_admin', 'inactive_sales_emp'] as Key[]) {
      await expect(crmService.listLeads(IDS[k])).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
      await expect(crmService.listClients(IDS[k])).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
      await expect(crmService.listProfiles(IDS[k])).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
      await expect(crmService.listAuditLogs(IDS[k])).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
      await expect(crmService.listHandoffTasks(IDS[k])).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
    }
  });
});

// ===========================================================================
// 5a. Team management (Admin only)
// ===========================================================================

describe('5a. team management', () => {
  it('Admin can invite, revoke, change role/department, assign a Team Lead and (de)activate', async () => {
    const admin = IDS.admin;
    const inv = await crmService.createInvitation(admin, 'qa.newhire@digosolution.com', 'support', 'team_lead');
    expect(inv.org_role).toBe('team_lead');
    await crmService.revokeInvitation(admin, inv.id);
    expect((await crmService.listInvitations(admin)).find((i) => i.id === inv.id)?.status).toBe('revoked');

    // Promote Bikash to Sales Team Lead: the existing Sales Team Lead is demoted.
    const promoted = await crmService.updateEmployeeRoleAndDepartment(admin, IDS.sales_emp2, {
      departmentCode: 'sales',
      orgRole: 'team_lead',
    });
    expect(promoted.org_role).toBe('team_lead');
    expect(P('sales_tl').org_role).toBe('employee');

    // Move Sita to Marketing as an employee.
    const moved = await crmService.updateEmployeeRoleAndDepartment(admin, IDS.sales_emp, {
      departmentCode: 'marketing',
      orgRole: 'employee',
    });
    expect(moved.department_code).toBe('marketing');

    await crmService.assignDepartmentTeamLead(admin, 'hr', IDS.hr_emp);
    expect(P('hr_emp').org_role).toBe('team_lead');
    expect(P('hr_tl').org_role).toBe('employee');

    await crmService.setUserActiveStatus(admin, IDS.support_emp, false);
    expect(P('support_emp').status).toBe('deactivated');
    await crmService.setUserActiveStatus(admin, IDS.support_emp, true);
    expect(P('support_emp').status).toBe('active');

    // Every change is in the audit log.
    const logs = await crmService.listAuditLogs(admin);
    expect(logs.filter((l) => l.table_name === 'profiles').length).toBeGreaterThanOrEqual(4);
  });

  it('Admin cannot demote or deactivate their own account', async () => {
    await expect(
      crmService.updateEmployeeRoleAndDepartment(IDS.admin, IDS.admin, { departmentCode: 'sales', orgRole: 'employee' }),
    ).rejects.toThrow(/demote your own/);
    await expect(crmService.setUserActiveStatus(IDS.admin, IDS.admin, false)).rejects.toThrow(/deactivate your own/);
    expect(P('admin').status).toBe('active');
  });

  for (const dept of NON_ADMIN_DEPTS) {
    for (const key of [tlKey(dept), empKey(dept)] as Key[]) {
      it(`${key} cannot invite, change roles, assign Team Leads, (de)activate, restore or export`, async () => {
        const id = IDS[key];
        const denied = [
          () => crmService.createInvitation(id, `qa.${key}@digosolution.com`, 'admin'),
          () => crmService.updateEmployeeRoleAndDepartment(id, id, { departmentCode: 'admin', orgRole: 'admin' }),
          () => crmService.updateEmployeeRoleAndDepartment(id, IDS.sales_emp2, { departmentCode: dept, orgRole: 'team_lead' }),
          () => crmService.assignDepartmentTeamLead(id, dept, id),
          () => crmService.setUserActiveStatus(id, IDS.sales_emp2, false),
          () => crmService.deactivateUserAndRevoke(id, { userId: IDS.sales_emp2, reason: 'x' }),
          () => crmService.reactivateUser(id, IDS.inactive_sales_emp),
          () => crmService.restoreSoftDeletedRecord(id, 'clients', 'cli-101'),
          () => crmService.logAdminExport(id, 'clients', 1),
          () => crmService.upsertDepartmentTarget(id, {} as never),
          () => crmService.upsertEmployeeTarget(id, {} as never),
        ];
        for (const fn of denied) expect(await outcome(fn)).toMatch(/^denied: FORBIDDEN/);
        expect(P(key).org_role).toBe(SPEC[key].org);
        expect(P(key).department_code).toBe(SPEC[key].dept);
        expect(P('sales_emp2').status).toBe('active');
        expect(P('inactive_sales_emp').status).toBe('deactivated');
      });
    }
  }

  it('inactive Admin cannot run any team-management action', async () => {
    const id = IDS.inactive_admin;
    for (const fn of [
      () => crmService.createInvitation(id, 'qa.ghost@digosolution.com', 'sales'),
      () => crmService.updateEmployeeRoleAndDepartment(id, IDS.sales_emp, { departmentCode: 'sales', orgRole: 'team_lead' }),
      () => crmService.setUserActiveStatus(id, IDS.sales_emp, false),
      () => crmService.listAuditLogs(id),
      () => crmService.transferUserPortfolio(id, { fromUserId: IDS.sales_emp, toUserId: IDS.sales_emp2, reason: 'x' }),
    ]) {
      expect(await outcome(fn)).toMatch(/^denied: ACCOUNT_DEACTIVATED/);
    }
  });

  // BUG (medium, service layer): crmStore wrappers take the acting user from the
  // payload instead of the signed-in session, so any signed-in user can act as the
  // Admin by passing the Admin's id. src/lib/crmStore.ts:7587 (createInvitation
  // `invitedBy`), :7568 (transferUserPortfolio `performedBy`), :7719 (logAdminExport
  // `actorId`), :7601 (createEmailProvisioningRequest `requestedBy`).
  it('a Sales Employee cannot create an Admin invitation by passing invitedBy=<admin id>', async () => {
    actAs('sales_emp');
    await expect(
      crmStore.createInvitation({ email: 'qa.spoof@digosolution.com', role: 'admin', invitedBy: IDS.admin }),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('a Sales Employee cannot transfer and deactivate a colleague by passing performedBy=<admin id>', async () => {
    actAs('sales_emp');
    await expect(
      crmStore.transferUserPortfolio({
        fromUserId: IDS.sales_emp2,
        toUserId: IDS.sales_emp,
        deactivateSourceUser: true,
        performedBy: IDS.admin,
      }),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('a Marketing Employee cannot write an Admin EXPORT audit entry by passing actorId=<admin id>', async () => {
    actAs('marketing_emp');
    await expect(crmStore.logAdminExport('clients.csv', IDS.admin)).rejects.toThrow(/FORBIDDEN/);
  });
});

// ===========================================================================
// 5b. Portfolio transfer (legacy) and employee handover (new)
// ===========================================================================

describe('5b. portfolio transfer', () => {
  it('Admin transfers a Sales rep portfolio inside Sales; it is audited and listed', async () => {
    const res = await crmService.transferUserPortfolio(IDS.admin, {
      fromUserId: IDS.sales_emp,
      toUserId: IDS.sales_emp2,
      reason: 'QA',
    });
    expect(res.clients_moved).toBe(1);
    const db = loadLocalDb();
    expect(db.clients.find((c) => c.id === 'cli-101')!.owner_id).toBe(IDS.sales_emp2);
    expect(db.leads.find((l) => l.id === 'lead-001')!.owner_id).toBe(IDS.sales_emp2);
    expect((await crmService.listTransfers(IDS.admin)).length).toBe(1);
    expect((await crmService.listAuditLogs(IDS.admin)).some((l) => l.action === 'TRANSFER')).toBe(true);
  });

  it('Sales Team Lead transfers within Sales but not to another department', async () => {
    await expect(
      crmService.transferUserPortfolio(IDS.sales_tl, { fromUserId: IDS.sales_emp, toUserId: IDS.sales_emp2, reason: 'QA' }),
    ).resolves.toMatchObject({ clients_moved: 1 });
    await expect(
      crmService.transferUserPortfolio(IDS.sales_tl, { fromUserId: IDS.sales_emp2, toUserId: IDS.hr_emp, reason: 'QA' }),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('other-department Team Leads and all Employees cannot transfer a Sales portfolio', async () => {
    for (const k of ['hr_tl', 'marketing_tl', 'finance_tl', 'support_tl', 'sales_emp2', 'hr_emp'] as Key[]) {
      expect(
        await outcome(() =>
          crmService.transferUserPortfolio(IDS[k], { fromUserId: IDS.sales_emp, toUserId: IDS.sales_emp2, reason: 'QA' }),
        ),
        k,
      ).toMatch(/^denied: FORBIDDEN/);
    }
    expect(loadLocalDb().clients.find((c) => c.id === 'cli-101')!.owner_id).toBe(IDS.sales_emp);
  });

  it('nobody can transfer to an inactive user', async () => {
    await expect(
      crmService.transferUserPortfolio(IDS.admin, { fromUserId: IDS.sales_emp, toUserId: IDS.inactive_sales_emp, reason: 'QA' }),
    ).rejects.toThrow(/active user/);
  });

  // BUG (low): crmService.transferUserPortfolio (src/lib/crmStore.ts:4248-4262) only
  // checks the receiver's department for Team Leads; for Admin any active user is
  // accepted, so Sales clients/leads can be moved to an HR user who cannot see them
  // and out of reach of the Sales Team Lead. The new handover flow rejects this
  // (isValidReceiver). The Supabase RPC transfer_user_portfolio (003:299) has the same gap.
  it('Admin cannot move a Sales portfolio to a non-Sales user', async () => {
    await expect(
      crmService.transferUserPortfolio(IDS.admin, { fromUserId: IDS.sales_emp, toUserId: IDS.hr_emp, reason: 'QA' }),
    ).rejects.toThrow();
  });
});

describe('5c. employee handover', () => {
  const handOverSita = (actor: Profile) =>
    crmHandover.apply(actor, {
      fromUserId: IDS.sales_emp,
      assignments: [
        { kind: 'client', record_id: 'cli-101', to_user_id: IDS.sales_emp2 },
        { kind: 'lead', record_id: 'lead-001', to_user_id: IDS.sales_emp2 },
      ],
      externalItems: [],
      reason: 'QA handover',
      draftClientIntro: false,
    });

  it('Admin may manage every non-admin employee; Team Lead only own-department employees', () => {
    const profiles = loadLocalDb().profiles;
    const adminList = manageableEmployees(P('admin'), profiles).map((p) => p.id);
    expect(adminList).not.toContain(IDS.admin);
    expect(adminList).not.toContain(IDS.inactive_admin);
    for (const d of NON_ADMIN_DEPTS) {
      expect(adminList).toContain(IDS[empKey(d)]);
      expect(adminList).toContain(IDS[tlKey(d)]);
    }
    const salesTl = manageableEmployees(P('sales_tl'), profiles).map((p) => p.id).sort();
    expect(salesTl).toEqual([IDS.sales_emp, IDS.sales_emp2, IDS.inactive_sales_emp].sort());
    expect(manageableEmployees(P('sales_emp'), profiles)).toEqual([]);
    // Receivers: active same-department members, never Admin, never the leaver.
    const receivers = receiversFor(P('sales_emp'), profiles).map((p) => p.id).sort();
    expect(receivers).toEqual([IDS.sales_tl, IDS.sales_emp2].sort());
  });

  it('Admin: inventory, apply, list, undo, mark leaving and deactivate', async () => {
    const admin = P('admin');
    const inv = await crmHandover.getInventory(admin, IDS.sales_emp);
    expect(inv.items.map((i) => i.record_id)).toEqual(expect.arrayContaining(['cli-101', 'lead-001']));
    const h = await handOverSita(admin);
    expect(h.items.map((i) => i.record_id).sort()).toEqual(['cli-101', 'lead-001']);
    expect(loadLocalDb().clients.find((c) => c.id === 'cli-101')!.owner_id).toBe(IDS.sales_emp2);
    expect((await crmHandover.list(admin)).map((x) => x.id)).toContain(h.id);
    await crmHandover.undo(admin, h.id);
    expect(loadLocalDb().clients.find((c) => c.id === 'cli-101')!.owner_id).toBe(IDS.sales_emp);
    await crmHandover.setLeaving(admin, IDS.support_emp, true, 'Moving abroad');
    expect(P('support_emp').leaving_marked_at).toBeTruthy();
    await expect(crmHandover.deactivate(admin, IDS.sales_emp, false)).rejects.toThrow(/HANDOVER_INCOMPLETE/);
    await crmHandover.deactivate(admin, IDS.sales_emp, true);
    expect(P('sales_emp').status).toBe('deactivated');
  });

  it('Admin cannot hand over their own work, or hand work to another department or to Admin', async () => {
    const admin = P('admin');
    await expect(crmHandover.getInventory(admin, IDS.admin)).rejects.toThrow(/FORBIDDEN/);
    for (const to of [IDS.hr_emp, IDS.admin, IDS.inactive_sales_emp]) {
      await expect(
        crmHandover.apply(admin, {
          fromUserId: IDS.sales_emp,
          assignments: [{ kind: 'client', record_id: 'cli-101', to_user_id: to }],
          externalItems: [],
          reason: 'x',
          draftClientIntro: false,
        }),
      ).rejects.toThrow(/same team/);
    }
    expect(loadLocalDb().clients.find((c) => c.id === 'cli-101')!.owner_id).toBe(IDS.sales_emp);
  });

  it('Sales Team Lead hands over own-team work; sees only Sales handovers', async () => {
    const h = await handOverSita(P('sales_tl'));
    expect(h.department_code).toBe('sales');
    expect((await crmHandover.list(P('sales_tl'))).map((x) => x.id)).toEqual([h.id]);
    expect(await crmHandover.list(P('hr_tl'))).toEqual([]);
    // The receiver sees the handover; an uninvolved employee does not.
    expect((await crmHandover.list(P('sales_emp2'))).map((x) => x.id)).toEqual([h.id]);
    expect(await crmHandover.list(P('marketing_emp'))).toEqual([]);
  });

  for (const k of ['hr_tl', 'marketing_tl', 'finance_tl', 'support_tl', 'sales_emp2', 'hr_emp'] as Key[]) {
    it(`${k} cannot read, apply, undo, mark leaving or deactivate for a Sales employee`, async () => {
      const actor = P(k);
      const admin = P('admin');
      const h = await handOverSita(admin);
      for (const fn of [
        () => crmHandover.getInventory(actor, IDS.sales_emp),
        () => handOverSita(actor),
        () => crmHandover.undo(actor, h.id),
        () => crmHandover.setLeaving(actor, IDS.sales_emp, true),
        () => crmHandover.deactivate(actor, IDS.sales_emp, true),
      ]) {
        expect(await outcome(fn)).toMatch(/^denied: FORBIDDEN/);
      }
      expect(P('sales_emp').status).toBe('active');
    });
  }

  it('a Team Lead cannot hand over another Team Lead or an Admin', async () => {
    await expect(crmHandover.getInventory(P('sales_tl'), IDS.admin)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmHandover.getInventory(P('hr_tl'), IDS.sales_tl)).rejects.toThrow(/FORBIDDEN/);
  });

  it('inactive Admin cannot use handover', async () => {
    await expect(crmHandover.getInventory(P('inactive_admin'), IDS.sales_emp)).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
    await expect(handOverSita(P('inactive_admin'))).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
    await expect(crmHandover.list(P('inactive_admin'))).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
  });

  // BUG (medium): undo reactivates the departing employee whenever they were
  // deactivated after the handover, whoever deactivated them. A Sales Team Lead can
  // therefore reverse an Admin's deactivation, which they cannot otherwise do
  // (reactivateUser is Admin-only). Local: src/lib/handover/crmHandover.ts:470;
  // Supabase: supabase/migrations/033_employee_handover.sql:445-450.
  it("Team Lead undo does not reactivate an employee an Admin deactivated", async () => {
    const h = await handOverSita(P('sales_tl'));
    await crmService.setUserActiveStatus(IDS.admin, IDS.sales_emp, false);
    expect(P('sales_emp').status).toBe('deactivated');
    await crmHandover.undo(P('sales_tl'), h.id);
    expect(P('sales_emp').status).toBe('deactivated');
  });

  // BUG (low, data isolation): ownership history takes no actor at all in the
  // local backend (crmHandover.ts:668) and the Supabase RPC/policy only require an
  // active user (033:478, 033:69), so any employee of any department can read who
  // owned any Sales client and when.
  it('an HR Employee cannot read the ownership history of a Sales client', async () => {
    await handOverSita(P('admin'));
    actAs('hr_emp');
    expect(await crmHandover.ownershipHistory('clients', 'cli-101')).toEqual([]);
  });
});

// ===========================================================================
// 5d. Cross-department write matrix: 6 departments x (Team Lead, Employee)
// ===========================================================================

type Target = DepartmentCode;
let leaveRequestId = '';

const WRITE_ACTION: Record<Target, { label: string; run: (actor: Profile) => Promise<unknown> }> = {
  admin: {
    label: 'invite an employee',
    run: (a) => crmService.createInvitation(a.id, `qa.matrix.${++leadSeq}@digosolution.com`, 'sales'),
  },
  sales: {
    label: 'create a lead',
    // Admin must name a Sales owner (OWNER_REQUIRED); everyone else owns what they create.
    run: (a) => crmService.createLead(a.id, newLead(resolveOrgRole(a) === 'admin' ? IDS.sales_emp : undefined) as never),
  },
  marketing: {
    label: 'create a marketing project',
    run: (a) => dmService.execute(a, { type: 'project.create', input: { name: `QA Project ${++leadSeq}` } }),
  },
  hr: {
    label: 'approve a leave request',
    run: async (a) => {
      setAuthenticatedActorProfile(a);
      return crmStore.decideWorkspaceLeaveRequest(leaveRequestId, 'approved');
    },
  },
  finance: { label: 'update a billing handoff', run: (a) => crmService.updateHandoffTask(a.id, 'ht-102', { notes: 'qa' }) },
  support: { label: 'update a delivery handoff', run: (a) => crmService.updateHandoffTask(a.id, 'ht-101', { notes: 'qa' }) },
};

/** The intended policy. */
function shouldAllow(actor: Key, target: Target): boolean {
  const { dept, org, status } = SPEC[actor];
  if (status !== 'active') return false;
  if (org === 'admin') return true;
  if (target === 'admin' || dept !== target) return false;
  // Only the Lead Marketer creates projects; marketing employees work inside them.
  if (target === 'marketing' && org === 'employee') return false;
  return true;
}

// Cells where the current code does not follow the policy (each is reported).
// inactive_admin x marketing: dmService.toDmActor (src/lib/marketing/dmService.ts:42)
// ignores profile.status, so a deactivated Admin can still run Digital Marketing
// commands through the local fallback (the Supabase/server paths do check status).
const KNOWN_BUG_CELLS = new Set<string>([]);

const MATRIX_ACTORS: Key[] = [
  'admin',
  ...NON_ADMIN_DEPTS.flatMap((d) => [tlKey(d), empKey(d)]),
  'inactive_admin',
  'inactive_sales_emp',
];

describe('5d. cross-department write matrix', () => {
  beforeEach(async () => {
    setAuthenticatedActorProfile(P('sales_emp2'));
    const req = await crmStore.createWorkspaceLeaveRequest({
      startDate: '2027-01-10',
      endDate: '2027-01-11',
      reason: 'QA leave',
    });
    leaveRequestId = req.id;
    setAuthenticatedActorProfile(null);
  });

  for (const actor of MATRIX_ACTORS) {
    for (const target of ALL_DEPTS) {
      const expected = shouldAllow(actor, target);
      const cell = `${actor}|${target}`;
      const title = `${actor} -> ${target}: ${WRITE_ACTION[target].label} is ${expected ? 'allowed' : 'denied'}`;
      const body = async () => {
        const res = await outcome(() => WRITE_ACTION[target].run(P(actor)));
        if (expected) {
          expect(res).toBe('allowed');
        } else {
          expect(res).toMatch(/^denied: /);
          expect(res).toMatch(AUTHZ_DENIAL);
        }
      };
      if (KNOWN_BUG_CELLS.has(cell)) it.fails(`KNOWN BUG: ${title}`, body);
      else it(title, body);
    }
  }

  it('denied writes leave no trace (no lead, no leave decision, no handoff note)', async () => {
    const before = loadLocalDb();
    for (const actor of ['hr_tl', 'marketing_emp', 'finance_tl', 'support_emp'] as Key[]) {
      await outcome(() => WRITE_ACTION.sales.run(P(actor)));
    }
    for (const actor of ['sales_tl', 'marketing_tl', 'finance_emp'] as Key[]) {
      await outcome(() => WRITE_ACTION.hr.run(P(actor)));
      await outcome(() => WRITE_ACTION.support.run(P(actor)));
    }
    const after = loadLocalDb();
    expect(after.leads.length).toBe(before.leads.length);
    expect(after.workspaceLeaveRequests?.find((r) => r.id === leaveRequestId)?.status).toBe('pending');
    expect(after.handoffTasks.find((t) => t.id === 'ht-101')?.notes).toBe(before.handoffTasks.find((t) => t.id === 'ht-101')?.notes);
  });

  // BUG (low, local CMS path): cmsService.assignSupportTicket (src/lib/cmsService.ts:2140,
  // assertCanAssign at :191) checks only the org role, not the department, so any Team
  // Lead (here Sales) can reassign Support tickets when the CMS bridge is off. The dev
  // bridge (vite.config.ts:834) does restrict Team Leads to their department tables.
  it('a Sales Team Lead cannot reassign a Support ticket', async () => {
    const salesTl = actAs('sales_tl');
    await expect(
      cmsService.assignSupportTicket(
        'tck-test-1042',
        { assignedEmail: salesTl.email, assignedTo: salesTl.id, assignedName: 'Ramesh' },
        salesTl,
      ),
    ).rejects.toThrow(/FORBIDDEN/);
    expect(loadCmsDb().supportTickets[0].assigned_to ?? null).toBeNull();
  });

  it('Support Team Lead and Admin can reassign a Support ticket; Support Employee cannot', async () => {
    await expect(
      cmsService.assignSupportTicket('tck-test-1042', { assignedEmail: P('support_emp').email, assignedTo: IDS.support_emp }, P('support_tl')),
    ).resolves.toBeUndefined();
    await expect(
      cmsService.assignSupportTicket('tck-test-1042', { assignedEmail: P('admin').email, assignedTo: IDS.admin }, P('admin')),
    ).resolves.toBeUndefined();
    await expect(
      cmsService.assignSupportTicket('tck-test-1042', { assignedEmail: null }, P('support_emp')),
    ).rejects.toThrow(/FORBIDDEN/);
  });
});
