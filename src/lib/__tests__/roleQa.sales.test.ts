/**
 * Role QA: Sales Team Lead + Sales Employee.
 *
 * Proves, layer by layer, what the two Sales roles can do and that they
 * cannot do anything outside it:
 *   1. permission set      (resolvePermissions / resolveOrgRole / canViewDepartmentRecords)
 *   2. visible nav         (getVisibleNavItems)
 *   3. route guard         (RoleGuard / EmployeePortalGuard as wired in App.tsx)
 *   4. service reads       (data isolation)
 *   5. service writes      (create / update / delete / assign / handover)
 *
 * Negative actors: a Marketing employee, a Marketing Team Lead (another
 * department), an inactive Sales employee and a deactivated Sales Team Lead.
 *
 * Known access bugs are kept as `it.fails` with a BUG comment so the suite
 * stays green while the bug exists and turns red once it is fixed (flip the
 * test back to `it`).
 */
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrgRole, Profile } from '@/types/crm';

const authState = vi.hoisted(() => ({ profile: null as unknown }));

vi.mock('@/context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: unknown }) => children,
  useAuth: () => ({
    user: authState.profile,
    profile: authState.profile,
    isLoading: false,
    loading: false,
    authError: null,
    signOut: async () => {},
    clearAuthError: () => {},
    refreshCurrentUser: async () => {},
  }),
}));

import { crmService, crmStore, setAuthenticatedActorProfile } from '@/lib/crmStore';
import {
  PERMISSIONS,
  canAssignSalesRecordOwner,
  canViewDepartmentRecords,
  resolveOrgRole,
  resolvePermissions,
  type PermissionCode,
} from '@/lib/rbac/permissions';
import { getVisibleNavItems } from '@/lib/rbac/navConfig';
import { RoleGuard } from '@/components/auth/RoleGuard';
import { ToastProvider } from '@/context/ToastContext';
import { AdminGuard } from '@/components/auth/AdminGuard';
import { EmployeePortalGuard } from '@/components/auth/EmployeePortalGuard';
import { crmHandover } from '@/lib/handover/crmHandover';
import { manageableEmployees, receiversFor } from '@/lib/handover/handoverService';
import { currentPeriodStart } from '@/lib/adminDepartments';
import { getKathmanduDateString } from '@/lib/formatters';
import { ActivityType, CurrencyCode } from '@/types/crm';
import { employeeCanWriteTable, type BridgeActorContext } from '../../../server/cmsBridge';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

// ---------------------------------------------------------------------------
// Actors
// ---------------------------------------------------------------------------

const IDS = {
  ADMIN: TEST_USERS.ADMIN_AARAV,
  EMP_A: TEST_USERS.SALES_SITA, // owns lead-001, cli-101, act-101
  EMP_B: TEST_USERS.SALES_BIKASH, // owns lead-002, cli-102, act-102
  TL: TEST_USERS.SALES_RAMESH,
  MKT_EMP: TEST_USERS.MARKETING_AAYUSHA,
  MKT_TL: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
  INACTIVE_EMP: 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2',
  INACTIVE_TL: 'c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3',
} as const;

/** Spec asks for `status: 'inactive'`; the type only knows 'deactivated', so both are covered. */
const INACTIVE_STATUS = 'inactive' as unknown as Profile['status'];

let admin: Profile;
let empA: Profile;
let empB: Profile;
let tl: Profile;
let mktEmp: Profile;
let mktTl: Profile;
let inactiveEmp: Profile;
let inactiveTl: Profile;

function actAs(p: Profile): void {
  setAuthenticatedActorProfile(p);
  authState.profile = p;
}

function mkProfile(id: string, dept: Profile['department_code'], orgRole: OrgRole, extra: Partial<Profile> = {}): Profile {
  const nowIso = new Date().toISOString();
  return {
    id,
    email: `${id.slice(0, 8)}@digosolution.com`,
    full_name: `QA ${dept} ${orgRole} ${id.slice(0, 4)}`,
    role: dept as Profile['role'],
    department_code: dept,
    org_role: orgRole,
    status: 'active',
    created_at: nowIso,
    updated_at: nowIso,
    ...extra,
  } as Profile;
}

function profileById(id: string): Profile {
  const p = crmStore.loadLocalDb().profiles.find((x) => x.id === id);
  if (!p) throw new Error(`fixture profile ${id} missing`);
  return p;
}

beforeEach(async () => {
  window.localStorage.clear();
  await seedCrmTestState();
  const db = crmStore.loadLocalDb();
  const nowIso = new Date().toISOString();

  const patch = (id: string, dept: Profile['department_code'], orgRole: OrgRole) => {
    const p = db.profiles.find((x) => x.id === id)!;
    p.department_code = dept;
    p.role = dept as Profile['role'];
    p.org_role = orgRole;
  };
  patch(IDS.EMP_A, 'sales', 'employee');
  patch(IDS.EMP_B, 'sales', 'employee');
  patch(IDS.TL, 'sales', 'team_lead');
  patch(IDS.MKT_EMP, 'marketing', 'employee');
  db.profiles.push(
    mkProfile(IDS.MKT_TL, 'marketing', 'team_lead'),
    mkProfile(IDS.INACTIVE_EMP, 'sales', 'employee', { status: INACTIVE_STATUS }),
    mkProfile(IDS.INACTIVE_TL, 'sales', 'team_lead', { status: 'deactivated' }),
  );

  const baseLead = db.leads[0];
  db.leads.push(
    {
      ...structuredClone(baseLead),
      id: 'lead-mkt',
      name: 'Marketing Owned Lead',
      company_name: 'Off Department Co',
      phone: '+977-9800000101',
      phone_normalized: '9800000101',
      email: 'offdept@lead.test',
      email_normalized: 'offdept@lead.test',
      pan: '600000001',
      owner_id: IDS.MKT_EMP,
      created_at: nowIso,
      updated_at: nowIso,
    },
    {
      ...structuredClone(baseLead),
      id: 'lead-inactive',
      name: 'Inactive Rep Lead',
      company_name: 'Dormant Co',
      phone: '+977-9800000102',
      phone_normalized: '9800000102',
      email: 'dormant@lead.test',
      email_normalized: 'dormant@lead.test',
      pan: '600000002',
      owner_id: IDS.INACTIVE_EMP,
      created_at: nowIso,
      updated_at: nowIso,
    },
  );
  db.clients.push({
    ...structuredClone(db.clients[0]),
    id: 'cli-mkt',
    owner_id: IDS.MKT_EMP,
    contact_name: 'Off Department Client',
    company_name: 'Off Department Pvt Ltd',
    phone: '+977 980-0000201',
    phone_normalized: '9800000201',
    email: 'offdept@client.test',
    email_normalized: 'offdept@client.test',
    created_by: IDS.MKT_EMP,
  });
  db.dailyLogs = [
    ...(db.dailyLogs || []),
    ...[IDS.EMP_A, IDS.EMP_B, IDS.MKT_EMP].map((uid, i) => ({
      id: `dlog-qa-${i}`,
      user_id: uid,
      log_date: '2026-01-0' + (i + 1),
      calls_count: 1,
      meetings_count: 0,
      followups_completed: 0,
      summary_note: 'QA seeded daily log',
      blockers: null,
      priorities: null,
      submitted_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    })),
  ];
  crmStore.saveLocalDb(db);

  admin = profileById(IDS.ADMIN);
  empA = profileById(IDS.EMP_A);
  empB = profileById(IDS.EMP_B);
  tl = profileById(IDS.TL);
  mktEmp = profileById(IDS.MKT_EMP);
  mktTl = profileById(IDS.MKT_TL);
  inactiveEmp = profileById(IDS.INACTIVE_EMP);
  inactiveTl = profileById(IDS.INACTIVE_TL);
  authState.profile = null;
});

afterEach(() => {
  setAuthenticatedActorProfile(null);
  authState.profile = null;
});

const newLeadInput = (suffix: string, ownerId?: string) => ({
  name: `QA Lead ${suffix}`,
  company_name: `QA Company ${suffix}`,
  phone: `+977-98${String(10000000 + Math.floor(Math.random() * 89999999)).slice(0, 8)}`,
  email: `qa.${suffix}.${Date.now()}@lead.test`,
  city: 'Kathmandu',
  source: 'website' as const,
  interests: ['AWS resale/billing' as const],
  ...(ownerId ? { owner_id: ownerId } : {}),
});

const tomorrowIso = () => new Date(Date.now() + 86400000).toISOString();

// ===========================================================================
// 1. Permission set
// ===========================================================================

const SALES_EMPLOYEE_PERMS: PermissionCode[] = [
  PERMISSIONS.LEAD_MANAGE,
  PERMISSIONS.QUOTATION_MANAGE,
  PERMISSIONS.INCENTIVE_VIEW,
  PERMISSIONS.INVOICE_VIEW_OWN_CLIENTS,
  PERMISSIONS.INQUIRY_VIEW_ASSIGNED,
  PERMISSIONS.CONSULTATION_MANAGE,
  PERMISSIONS.LEAVE_APPLY,
  PERMISSIONS.REQUEST_CREATE,
  PERMISSIONS.NOTIFICATION_READ,
  PERMISSIONS.PROFILE_VIEW_OWN,
  PERMISSIONS.SALARY_VIEW_OWN,
];
const SALES_TL_EXTRA: PermissionCode[] = [
  PERMISSIONS.PARTNER_ONBOARDING_MANAGE,
  PERMISSIONS.TARGET_MANAGE,
  PERMISSIONS.LEAVE_COMMENT,
  PERMISSIONS.EVALUATION_WRITE_TEAM,
];

describe('1. permission set', () => {
  it('Sales Employee: can - exactly the employee Sales permission set', () => {
    expect(resolveOrgRole(empA)).toBe('employee');
    expect([...resolvePermissions(empA)].sort()).toEqual([...SALES_EMPLOYEE_PERMS].sort());
  });

  it('Sales Employee: cannot - TARGET_MANAGE, partner onboarding, admin, other departments', () => {
    const perms = resolvePermissions(empA);
    for (const p of [
      PERMISSIONS.TARGET_MANAGE,
      PERMISSIONS.PARTNER_ONBOARDING_MANAGE,
      PERMISSIONS.CLIENT_VIEW_ALL,
      PERMISSIONS.EMPLOYEE_MANAGE,
      PERMISSIONS.PERMISSION_MANAGE,
      PERMISSIONS.AUDIT_VIEW,
      PERMISSIONS.LEAVE_APPROVE,
      PERMISSIONS.LEAVE_COMMENT,
      PERMISSIONS.EVALUATION_WRITE_TEAM,
      PERMISSIONS.BLOG_WRITE,
      PERMISSIONS.INVOICE_MANAGE,
      PERMISSIONS.TICKET_MANAGE,
      PERMISSIONS.INQUIRY_MANAGE,
    ]) {
      expect(perms.has(p), p).toBe(false);
    }
    expect(canViewDepartmentRecords(empA, 'sales')).toBe(false);
    expect(canAssignSalesRecordOwner(empA)).toBe(false);
  });

  it('Sales Team Lead: can - employee set plus TARGET_MANAGE, partner onboarding, leave comment, team evaluation', () => {
    expect(resolveOrgRole(tl)).toBe('team_lead');
    expect([...resolvePermissions(tl)].sort()).toEqual([...SALES_EMPLOYEE_PERMS, ...SALES_TL_EXTRA].sort());
    expect(canViewDepartmentRecords(tl, 'sales')).toBe(true);
    expect(canAssignSalesRecordOwner(tl)).toBe(true);
  });

  it('Sales Team Lead: cannot - admin powers, leave approval, other departments', () => {
    const perms = resolvePermissions(tl);
    for (const p of [
      PERMISSIONS.EMPLOYEE_MANAGE,
      PERMISSIONS.PERMISSION_MANAGE,
      PERMISSIONS.AUDIT_VIEW,
      PERMISSIONS.LEAVE_APPROVE,
      PERMISSIONS.CLIENT_VIEW_ALL,
      PERMISSIONS.BLOG_PUBLISH,
      PERMISSIONS.PROJECT_MANAGE,
      PERMISSIONS.INVOICE_MANAGE,
      PERMISSIONS.EMAIL_PROVISION_MANAGE,
    ]) {
      expect(perms.has(p), p).toBe(false);
    }
    for (const dept of ['marketing', 'hr', 'finance', 'support', 'admin'] as const) {
      expect(canViewDepartmentRecords(tl, dept), dept).toBe(false);
    }
  });

  it('other department: Marketing employee/TL have no Sales permissions and cannot assign Sales owners', () => {
    for (const p of [mktEmp, mktTl]) {
      const perms = resolvePermissions(p);
      expect(perms.has(PERMISSIONS.LEAD_MANAGE)).toBe(false);
      expect(perms.has(PERMISSIONS.PARTNER_ONBOARDING_MANAGE)).toBe(false);
      expect(canViewDepartmentRecords(p, 'sales')).toBe(false);
      expect(canAssignSalesRecordOwner(p)).toBe(false);
    }
    // A Marketing TL holds TARGET_MANAGE for their own team only.
    expect(resolvePermissions(mktTl).has(PERMISSIONS.TARGET_MANAGE)).toBe(true);
  });

  it('inactive users: no permissions and no department visibility', () => {
    for (const p of [inactiveEmp, inactiveTl]) {
      expect(resolvePermissions(p).size).toBe(0);
      expect(canViewDepartmentRecords(p, 'sales')).toBe(false);
    }
  });

  // BUG (low): canAssignSalesRecordOwner ignores `status`, unlike every other
  // RBAC helper. The owner picker would render for a deactivated Sales TL.
  // The service still rejects the write (requireActiveActor), so impact is UI-only.
  it('inactive Sales Team Lead: cannot choose a record owner (canAssignSalesRecordOwner)', () => {
    expect(canAssignSalesRecordOwner(inactiveTl)).toBe(false);
  });

  // BUG (low, local backend): a Sales profile without an explicit org_role is
  // treated as an employee by resolveOrgRole but keeps the full department set
  // (incl. PARTNER_ONBOARDING_MANAGE), because EMPLOYEE_RESTRICTED_PERMISSIONS
  // are only stripped when org_role === 'employee'. Supabase rows always have
  // org_role (NOT NULL DEFAULT 'employee'), local/legacy rows do not.
  it('legacy Sales profile without org_role: gets exactly the employee permission set', () => {
    const legacy = { ...empA, org_role: undefined } as Profile;
    expect(resolveOrgRole(legacy)).toBe('employee');
    expect([...resolvePermissions(legacy)].sort()).toEqual([...SALES_EMPLOYEE_PERMS].sort());
  });
});

// ===========================================================================
// 2. Visible navigation
// ===========================================================================

const navPaths = (p: Profile) => {
  const orgRole = resolveOrgRole(p);
  return getVisibleNavItems(resolvePermissions(p), { isAdmin: orgRole === 'admin', orgRole }).map((n) => n.path);
};

const SALES_EMPLOYEE_NAV = ['/dashboard', '/leads/pipeline', '/clients', '/follow-ups', '/daily-progress', '/overview', '/me/leave'];
const TL_ONLY_NAV = ['/sales/partner-onboarding', '/team', '/team/handover'];

describe('2. visible navigation', () => {
  it('Sales Employee: can - sees the Sales workspace and self-service items', () => {
    const paths = navPaths(empA);
    for (const p of SALES_EMPLOYEE_NAV) expect(paths, p).toContain(p);
  });

  it('Sales Employee: cannot - no Team Lead, Admin or other-department items', () => {
    const paths = navPaths(empA);
    for (const p of TL_ONLY_NAV) expect(paths, p).not.toContain(p);
    expect(paths.filter((p) => p.startsWith('/admin'))).toEqual([]);
    expect(paths.filter((p) => /^\/(marketing|hr|finance|handoff)/.test(p))).toEqual([]);
    expect(paths).not.toContain('/support/tickets');
  });

  it('Sales Team Lead: can - Sales workspace plus Partner Onboarding, My Team, Employee Handover', () => {
    const paths = navPaths(tl);
    for (const p of [...SALES_EMPLOYEE_NAV, ...TL_ONLY_NAV]) expect(paths, p).toContain(p);
  });

  it('Sales Team Lead: cannot - no Admin or other-department items', () => {
    const paths = navPaths(tl);
    expect(paths.filter((p) => p.startsWith('/admin'))).toEqual([]);
    expect(paths.filter((p) => /^\/(marketing|hr\/(leave|directory|payroll)|finance|handoff)/.test(p))).toEqual([]);
  });

  it('other department: Marketing employee sees no Sales items', () => {
    const paths = navPaths(mktEmp);
    for (const p of [...SALES_EMPLOYEE_NAV.slice(0, 5), ...TL_ONLY_NAV]) expect(paths, p).not.toContain(p);
  });

  it('inactive Sales employee: no Sales items (empty permission set)', () => {
    const paths = navPaths(inactiveEmp);
    for (const p of [...SALES_EMPLOYEE_NAV.slice(0, 5), '/sales/partner-onboarding', '/team']) {
      expect(paths, p).not.toContain(p);
    }
  });
});

// ===========================================================================
// 3. Route guards (the guards App.tsx wires to each route)
// ===========================================================================

type GuardSpec =
  | { kind: 'role'; permission?: PermissionCode | PermissionCode[]; orgRole?: OrgRole[]; portal?: string }
  | { kind: 'admin' };

/** Mirrors src/App.tsx; the drift test below fails if App.tsx changes. */
const ROUTE_GUARDS: Record<string, { spec: GuardSpec; appSource: RegExp }> = {
  '/dashboard': {
    spec: { kind: 'role', permission: PERMISSIONS.LEAD_MANAGE, portal: 'sales' },
    appSource: /EmployeePortalGuard department="sales">\s*<RoleGuard requiredPermission=\{PERMISSIONS\.LEAD_MANAGE\}>/,
  },
  '/leads/pipeline': { spec: { kind: 'role', permission: PERMISSIONS.LEAD_MANAGE }, appSource: /RoleGuard requiredPermission=\{PERMISSIONS\.LEAD_MANAGE\}>/ },
  '/clients': {
    spec: { kind: 'role', permission: [PERMISSIONS.LEAD_MANAGE, PERMISSIONS.CLIENT_VIEW_ALL] },
    appSource: /RoleGuard requiredPermission=\{\[PERMISSIONS\.LEAD_MANAGE, PERMISSIONS\.CLIENT_VIEW_ALL\]\}>/,
  },
  '/follow-ups': { spec: { kind: 'role', permission: PERMISSIONS.LEAD_MANAGE }, appSource: /RoleGuard requiredPermission=\{PERMISSIONS\.LEAD_MANAGE\}>/ },
  '/daily-progress': { spec: { kind: 'role', permission: PERMISSIONS.LEAD_MANAGE }, appSource: /RoleGuard requiredPermission=\{PERMISSIONS\.LEAD_MANAGE\}>/ },
  '/sales/partner-onboarding': {
    spec: { kind: 'role', permission: PERMISSIONS.PARTNER_ONBOARDING_MANAGE },
    appSource: /RoleGuard requiredPermission=\{PERMISSIONS\.PARTNER_ONBOARDING_MANAGE\}>/,
  },
  '/team': { spec: { kind: 'role', orgRole: ['admin', 'team_lead'] }, appSource: /RoleGuard requiredOrgRole=\{\['admin', 'team_lead'\]\}>/ },
  '/team/handover': { spec: { kind: 'role', orgRole: ['admin', 'team_lead'] }, appSource: /RoleGuard requiredOrgRole=\{\['admin', 'team_lead'\]\}>/ },
  '/overview': { spec: { kind: 'role' }, appSource: /<RoleGuard>/ },
  '/me/leave': { spec: { kind: 'role', permission: PERMISSIONS.LEAVE_APPLY }, appSource: /RoleGuard requiredPermission=\{PERMISSIONS\.LEAVE_APPLY\}>/ },
  '/me/payslips': { spec: { kind: 'role', permission: PERMISSIONS.SALARY_VIEW_OWN }, appSource: /RoleGuard requiredPermission=\{PERMISSIONS\.SALARY_VIEW_OWN\}>/ },
  '/admin/team': { spec: { kind: 'admin' }, appSource: /<AdminGuard>/ },
  '/admin/audit-security': { spec: { kind: 'admin' }, appSource: /<AdminGuard>/ },
};

function guardElement(spec: GuardSpec): React.ReactElement {
  const page = React.createElement('main', null, 'PAGE_RENDERED');
  if (spec.kind === 'admin') return React.createElement(AdminGuard, { children: page });
  const role = React.createElement(RoleGuard, {
    requiredPermission: spec.permission,
    requiredOrgRole: spec.orgRole,
    children: page,
  });
  return spec.portal ? React.createElement(EmployeePortalGuard, { department: spec.portal, children: role }) : role;
}

let landed = '';
const LocationProbe: React.FC = () => {
  landed = useLocation().pathname;
  return null;
};

async function canOpen(profile: Profile, path: string): Promise<boolean> {
  authState.profile = profile;
  const container = document.createElement('div');
  document.body.appendChild(container);
  let root: Root | null = null;
  await act(async () => {
    root = createRoot(container);
    root.render(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          MemoryRouter,
          { initialEntries: [path] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path, element: guardElement(ROUTE_GUARDS[path].spec) }),
            React.createElement(Route, { path: '*', element: React.createElement('div', null, 'REDIRECTED') }),
          ),
          React.createElement(LocationProbe),
        ),
      ),
    );
  });
  const rendered = (container.textContent || '').includes('PAGE_RENDERED') && landed === path;
  await act(async () => root?.unmount());
  container.remove();
  return rendered;
}

async function openable(profile: Profile, paths: string[]): Promise<Record<string, boolean>> {
  const out: Record<string, boolean> = {};
  for (const p of paths) out[p] = await canOpen(profile, p);
  return out;
}

describe('3. route guards', () => {
  it('ROUTE_GUARDS table matches the guards in src/App.tsx (drift check)', () => {
    const app = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    for (const [path, { appSource }] of Object.entries(ROUTE_GUARDS)) {
      const start = app.indexOf(`path="${path}"`);
      expect(start, `route ${path} missing in App.tsx`).toBeGreaterThan(-1);
      const end = app.indexOf('<Route', start + 1);
      const block = app.slice(start, end === -1 ? undefined : end);
      expect(block, `${path} guard changed in App.tsx`).toMatch(appSource);
    }
  });

  it('Sales Employee: can open the Sales workspace and self-service routes', async () => {
    const res = await openable(empA, ['/dashboard', '/leads/pipeline', '/clients', '/follow-ups', '/daily-progress', '/overview', '/me/leave', '/me/payslips']);
    expect(Object.entries(res).filter(([, ok]) => !ok)).toEqual([]);
  });

  it('Sales Employee: cannot open Team Lead or Admin routes', async () => {
    const res = await openable(empA, ['/sales/partner-onboarding', '/team', '/team/handover', '/admin/team', '/admin/audit-security']);
    expect(Object.entries(res).filter(([, ok]) => ok)).toEqual([]);
  });

  it('Sales Team Lead: can open Sales, Team, Handover, and Partner Onboarding', async () => {
    const res = await openable(tl, ['/dashboard', '/leads/pipeline', '/clients', '/follow-ups', '/daily-progress', '/sales/partner-onboarding', '/team', '/team/handover', '/overview', '/me/leave']);
    expect(Object.entries(res).filter(([, ok]) => !ok)).toEqual([]);
  });

  it('Sales Team Lead: cannot open Admin-only routes', async () => {
    expect(await canOpen(tl, '/admin/audit-security')).toBe(false);
    expect(await canOpen(tl, '/admin/team')).toBe(false);
  });

  it('every sidebar item visible to a Sales role opens for that role', async () => {
    for (const p of [empA, tl]) {
      const paths = navPaths(p).filter((x) => x in ROUTE_GUARDS);
      expect(paths.length).toBeGreaterThan(5);
      const res = await openable(p, paths);
      expect(Object.entries(res).filter(([, ok]) => !ok), p.full_name).toEqual([]);
    }
  });

  it('other department: Marketing employee cannot open Sales routes', async () => {
    const res = await openable(mktEmp, ['/dashboard', '/leads/pipeline', '/clients', '/follow-ups', '/daily-progress', '/sales/partner-onboarding', '/team', '/team/handover']);
    expect(Object.entries(res).filter(([, ok]) => ok)).toEqual([]);
  });

  it('inactive users: cannot open any Sales, Team or self-service route', async () => {
    for (const p of [inactiveEmp, inactiveTl]) {
      const res = await openable(p, ['/dashboard', '/leads/pipeline', '/clients', '/follow-ups', '/daily-progress', '/team', '/team/handover', '/overview', '/me/leave']);
      expect(Object.entries(res).filter(([, ok]) => ok), p.full_name).toEqual([]);
    }
  });
});

// ===========================================================================
// 4. Service reads (data isolation)
// ===========================================================================

describe('4. service reads', () => {
  it('Sales Employee: can - sees own leads, board, clients, follow-ups, daily logs and targets', async () => {
    actAs(empA);
    expect((await crmStore.getLeads()).map((l) => l.id)).toEqual(['lead-001']);
    const board = await crmStore.listLeadBoard();
    expect(board.totalVisible).toBe(1);
    expect(board.columns.flatMap((c) => c.leads).every((l) => l.owner_id === IDS.EMP_A && !l.is_contact_hidden)).toBe(true);
    expect((await crmStore.getClients()).map((c) => c.id)).toEqual(['cli-101']);
    const acts = await crmStore.getActivities();
    expect(acts.length).toBeGreaterThan(0);
    expect(acts.every((a) => a.user_id === IDS.EMP_A)).toBe(true);
    expect((await crmStore.getDailyProgressLogs()).every((l) => l.user_id === IDS.EMP_A)).toBe(true);
    const targets = await crmService.listTargets(IDS.EMP_A);
    expect(targets.map((t) => t.user_id)).toEqual([IDS.EMP_A]);
    expect(await crmStore.getLeadForActor('lead-001')).not.toBeNull();
  });

  it('Sales Employee: cannot - colleague leads/clients/follow-ups/notes/reports are invisible', async () => {
    actAs(empA);
    expect(await crmStore.getLeadForActor('lead-002')).toBeNull();
    expect(await crmStore.listLeadFollowUps('lead-002')).toEqual([]);
    expect(await crmStore.listLeadNotes('lead-002')).toEqual([]);
    expect(await crmStore.listLeadActivities('lead-002')).toEqual([]);
    expect((await crmStore.getActivities({ clientId: 'cli-102' })).length).toBe(0);
    await expect(crmStore.getAdminDailyProgressReports(IDS.EMP_B)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmService.listEmployeeTargets(IDS.EMP_A, { user_id: IDS.EMP_B })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmService.listDepartmentTargets(IDS.EMP_A)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.getAdminLeads()).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.getAdminClients()).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.getAuditLogs()).rejects.toThrow(/FORBIDDEN/);
  });

  // BUG (medium): getLeadById / getClientById (and listLeads/listClients
  // without ownOnly) return a colleague's record to a Sales employee. Only
  // phone/email are masked; PAN, notes, address, value and company stay
  // visible. Supabase RLS (leads_sales_select, clients_select) returns only
  // the owner's rows, so the local service is looser than both the spec and
  // the database.
  it('Sales Employee: cannot read a colleague lead or client by id', async () => {
    actAs(empA);
    expect(await crmStore.getLeadById('lead-002')).toBeNull();
    expect(await crmStore.getClientById('cli-102')).toBeNull();
  });

  it('Sales Team Lead: can - sees the whole Sales team (incl. inactive member) with full contacts', async () => {
    actAs(tl);
    const leads = await crmStore.getLeads();
    expect(leads.map((l) => l.id).sort()).toEqual(['lead-001', 'lead-002', 'lead-inactive']);
    expect(leads.every((l) => !l.is_contact_hidden && l.phone !== '')).toBe(true);
    const board = await crmStore.listLeadBoard();
    expect(board.totalVisible).toBe(3);
    const clients = await crmStore.getClients();
    expect(clients.map((c) => c.id).sort()).toEqual(['cli-101', 'cli-102']);
    expect(clients.every((c) => !c.is_contact_hidden)).toBe(true);
    const acts = await crmStore.getActivities();
    expect(new Set(acts.map((a) => a.user_id))).toEqual(new Set([IDS.EMP_A, IDS.EMP_B]));
    expect(await crmStore.getLeadForActor('lead-002')).not.toBeNull();
    const logs = await crmStore.getDailyProgressLogs();
    expect(new Set(logs.map((l) => l.user_id))).toEqual(new Set([IDS.EMP_A, IDS.EMP_B]));
    const report = await crmStore.getAdminDailyProgressReports(IDS.EMP_B);
    expect(report.userId).toBe(IDS.EMP_B);
  });

  it("Sales Team Lead: cannot - other departments' records and Admin lists are invisible", async () => {
    actAs(tl);
    expect((await crmStore.getLeads()).some((l) => l.id === 'lead-mkt')).toBe(false);
    expect((await crmStore.getClients()).some((c) => c.id === 'cli-mkt')).toBe(false);
    expect(await crmStore.getLeadForActor('lead-mkt')).toBeNull();
    expect((await crmStore.getDailyProgressLogs()).some((l) => l.user_id === IDS.MKT_EMP)).toBe(false);
    await expect(crmStore.getAdminDailyProgressReports(IDS.MKT_EMP)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.getAdminLeads()).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.getAdminClients()).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.getAdminActivities()).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.getAuditLogs()).rejects.toThrow(/FORBIDDEN/);
  });

  it('other department: Marketing employee and TL see no Sales leads, clients or follow-ups', async () => {
    for (const p of [mktEmp, mktTl]) {
      actAs(p);
      expect(await crmStore.getLeads()).toEqual([]);
      expect((await crmStore.listLeadBoard()).totalVisible).toBe(0);
      expect(await crmStore.getClients()).toEqual([]);
      expect(await crmStore.getLeadById('lead-001')).toBeNull();
      expect(await crmStore.getClientById('cli-101')).toBeNull();
      expect(await crmStore.getActivities()).toEqual([]);
      expect(await crmStore.listLeadNotes('lead-001')).toEqual([]);
    }
  });

  it('inactive users: every Sales read is rejected', async () => {
    for (const p of [inactiveEmp, inactiveTl]) {
      actAs(p);
      await expect(crmStore.getLeads()).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
      await expect(crmStore.listLeadBoard()).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
      await expect(crmStore.getClients()).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
      await expect(crmStore.getActivities()).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
      await expect(crmStore.getDailyProgressLogs()).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
    }
  });
});

// ===========================================================================
// 5a. Service writes - Sales Employee
// ===========================================================================

describe('5a. service writes: Sales Employee', () => {
  it('can create a lead/client but always as owner (cannot choose another owner)', async () => {
    actAs(empA);
    const own = await crmStore.createLead(newLeadInput('own'));
    expect(own.owner_id).toBe(IDS.EMP_A);
    const pushed = await crmStore.createLead(newLeadInput('pushed', IDS.EMP_B));
    expect(pushed.owner_id).toBe(IDS.EMP_A);
    const client = await crmStore.createClient({ name: 'QA Client Own', phone: '+977-9812300001', ownerId: IDS.EMP_B });
    expect(client.owner_id).toBe(IDS.EMP_A);
  });

  it('can edit, transition, note, follow up and convert own leads', async () => {
    actAs(empA);
    expect((await crmStore.updateLead('lead-001', { notes: 'edited by owner' })).notes).toBe('edited by owner');
    expect((await crmStore.transitionLeadStatus('lead-001', 'contacted')).status).toBe('contacted');
    expect((await crmStore.transitionLeadStatus('lead-001', 'qualified')).status).toBe('qualified');
    const note = await crmStore.addLeadNote('lead-001', 'owner note');
    expect(note.author_id).toBe(IDS.EMP_A);
    await crmStore.deleteLeadNote(note.id);
    const fu = await crmStore.scheduleFollowUp({ leadId: 'lead-001', type: ActivityType.CALL, notes: 'call', dueAt: tomorrowIso() });
    expect(fu.user_id).toBe(IDS.EMP_A);
    await crmStore.completeActivity('act-101', 'done');
    await crmStore.rescheduleActivity(fu.id, tomorrowIso());
    const conv = await crmStore.convertLead('lead-001', { valueNpr: 1000 });
    expect(conv.client.owner_id).toBe(IDS.EMP_A);
    expect((await crmService.updateClient(crmStore.getCurrentActorId(), 'cli-101', { notes: 'own client edit' })).notes).toBe('own client edit');
  });

  it('pipeline transitions follow the rules even for the owner', async () => {
    actAs(empA);
    await expect(crmStore.transitionLeadStatus('lead-001', 'converted')).rejects.toThrow(/USE_CONVERT_ACTION/);
    await expect(crmStore.transitionLeadStatus('lead-001', 'disqualified')).rejects.toThrow(/USE_DENY_ACTION/);
    await expect(crmStore.updateLead('lead-001', { status: 'converted' })).rejects.toThrow(/USE_CONVERT_ACTION/);
    await crmStore.transitionLeadStatus('lead-001', 'contacted');
    await crmStore.transitionLeadStatus('lead-001', 'qualified');
    await expect(crmStore.transitionLeadStatus('lead-001', 'new')).rejects.toThrow(/INVALID_TRANSITION/);
  });

  it("cannot touch a colleague's lead, client or follow-up", async () => {
    actAs(empA);
    await expect(crmStore.updateLead('lead-002', { notes: 'x' })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.transitionLeadStatus('lead-002', 'qualified')).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.denyLead('lead-002', 'not a fit')).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.addLeadNote('lead-002', 'hijack')).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.convertLead('lead-002')).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.scheduleFollowUp({ leadId: 'lead-002', type: ActivityType.CALL, notes: 'x', dueAt: tomorrowIso() })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.scheduleFollowUp({ clientId: 'cli-102', type: ActivityType.CALL, notes: 'x', dueAt: tomorrowIso() })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.createActivity({ clientId: 'cli-102', type: ActivityType.NOTE, title: 'hijack note', isCompleted: true })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.completeActivity('act-102', 'hijack')).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.rescheduleActivity('act-102', tomorrowIso())).rejects.toThrow(/FORBIDDEN/);
    await expect(crmService.updateClient(crmStore.getCurrentActorId(), 'cli-102', { notes: 'x' })).rejects.toThrow(/FORBIDDEN/);
    // Untouched
    const db = crmStore.loadLocalDb();
    expect(db.leads.find((l) => l.id === 'lead-002')!.status).toBe('contacted');
    expect(db.activities.find((a) => a.id === 'act-102')!.completed_at).toBeNull();
  });

  it("cannot delete a Team Lead's note on own lead", async () => {
    actAs(tl);
    const tlNote = await crmStore.addLeadNote('lead-001', 'lead note by TL');
    actAs(empA);
    await expect(crmStore.deleteLeadNote(tlNote.id)).rejects.toThrow(/FORBIDDEN/);
  });

  it('cannot reassign, delete, set targets, transfer portfolios or bulk-export', async () => {
    actAs(empA);
    await expect(crmStore.updateLead('lead-001', { owner_id: IDS.EMP_B })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmService.updateClient(crmStore.getCurrentActorId(), 'cli-101', { owner_id: IDS.EMP_B })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.reassignLeadOwner('lead-001', IDS.EMP_B)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.reassignClientOwner('cli-101', IDS.EMP_B)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.deleteLead('lead-001')).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.deleteClient('cli-101')).rejects.toThrow(/FORBIDDEN/);
    await expect(
      crmStore.setSalesTarget({ userId: IDS.EMP_A, periodYear: 2026, periodMonth: 12, targetAmountNpr: 1, currency: CurrencyCode.NPR, setBy: IDS.EMP_A }),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(
      crmService.transferUserPortfolio(IDS.EMP_A, { fromUserId: IDS.EMP_B, toUserId: IDS.EMP_A, reason: 'grab' }),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.exportContactList(IDS.EMP_A)).rejects.toThrow(/CONTACT_DOWNLOAD_DENIED/);
    const db = crmStore.loadLocalDb();
    expect(db.leads.find((l) => l.id === 'lead-001')!.owner_id).toBe(IDS.EMP_A);
    expect(db.clients.find((c) => c.id === 'cli-101')!.is_deleted).toBe(false);
  });

  it('daily progress: can save only own report for today; past days are locked', async () => {
    actAs(empA);
    const today = getKathmanduDateString();
    const saved = await crmStore.saveDailyProgressLog({ userId: IDS.EMP_B, logDate: today, callsCount: 99, meetingsCount: 99, highlights: 'Spoofed for colleague' });
    expect(saved.user_id).toBe(IDS.EMP_A); // userId in the payload is ignored
    expect(saved.calls_count).not.toBe(99); // counts come from logged activities
    await expect(
      crmStore.saveDailyProgressLog({ userId: IDS.EMP_A, logDate: '2026-01-01', callsCount: 1, meetingsCount: 0, highlights: 'Backdated edit' }),
    ).rejects.toThrow(/REPORT_LOCKED/);
  });

  // BUG (low, local backend): softDeleteClient checks the raw `actor.org_role
  // === 'employee'` instead of resolveOrgRole(), so a Sales employee whose
  // profile has no org_role (legacy/local rows) can archive their own client.
  it('legacy Sales employee without org_role: cannot delete own client', async () => {
    const legacy = { ...empA, org_role: undefined } as Profile;
    const db = crmStore.loadLocalDb();
    const row = db.profiles.find((p) => p.id === IDS.EMP_A)!;
    delete (row as Partial<Profile>).org_role;
    crmStore.saveLocalDb(db);
    actAs(legacy);
    expect(resolveOrgRole(profileById(IDS.EMP_A))).toBe('employee');
    await expect(crmStore.deleteClient('cli-101')).rejects.toThrow(/FORBIDDEN/);
  });
});

// ===========================================================================
// 5b. Service writes - Sales Team Lead
// ===========================================================================

describe('5b. service writes: Sales Team Lead', () => {
  it('can choose an owner inside the Sales team when creating leads and clients', async () => {
    actAs(tl);
    expect((await crmStore.createLead(newLeadInput('tl-own'))).owner_id).toBe(IDS.TL);
    expect((await crmStore.createLead(newLeadInput('tl-assign', IDS.EMP_B))).owner_id).toBe(IDS.EMP_B);
    const client = await crmStore.createClient({ name: 'QA Client For B', phone: '+977-9812300002', ownerId: IDS.EMP_B });
    expect(client.owner_id).toBe(IDS.EMP_B);
  });

  it('cannot assign a new record to another department or an inactive member', async () => {
    actAs(tl);
    await expect(crmStore.createLead(newLeadInput('to-mkt', IDS.MKT_EMP))).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.createLead(newLeadInput('to-inactive', IDS.INACTIVE_EMP))).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.createClient({ name: 'QA Client Mkt', phone: '+977-9812300003', ownerId: IDS.MKT_EMP })).rejects.toThrow(/FORBIDDEN/);
  });

  it("can manage team members' leads, notes, follow-ups and clients", async () => {
    actAs(tl);
    expect((await crmStore.transitionLeadStatus('lead-002', 'qualified')).status).toBe('qualified');
    expect((await crmStore.updateLead('lead-002', { notes: 'TL coaching' })).notes).toBe('TL coaching');
    const note = await crmStore.addLeadNote('lead-002', 'TL note');
    await crmStore.deleteLeadNote(note.id);
    const fu = await crmStore.scheduleFollowUp({ leadId: 'lead-002', type: ActivityType.MEETING, notes: 'demo', dueAt: tomorrowIso() });
    expect(fu.user_id).toBe(IDS.EMP_B); // assigned to the record owner, not the TL
    await crmStore.completeActivity('act-102', 'TL closed');
    expect((await crmService.updateClient(crmStore.getCurrentActorId(), 'cli-102', { notes: 'TL edit' })).notes).toBe('TL edit');
    await crmStore.deleteLead('lead-inactive');
    await crmStore.deleteClient('cli-102');
  });

  it("cannot delete a team member's note", async () => {
    actAs(empB);
    const note = await crmStore.addLeadNote('lead-002', 'rep note');
    actAs(tl);
    await expect(crmStore.deleteLeadNote(note.id)).rejects.toThrow(/FORBIDDEN/);
  });

  it('can reassign within the team; open follow-ups move with the record', async () => {
    actAs(tl);
    const moved = await crmStore.reassignLeadOwner('lead-001', IDS.EMP_B);
    expect(moved.owner_id).toBe(IDS.EMP_B);
    await crmStore.reassignClientOwner('cli-101', IDS.EMP_B);
    const db = crmStore.loadLocalDb();
    expect(db.clients.find((c) => c.id === 'cli-101')!.owner_id).toBe(IDS.EMP_B);
    expect(db.activities.find((a) => a.id === 'act-101')!.user_id).toBe(IDS.EMP_B);
    expect((await crmStore.updateLead('lead-002', { owner_id: IDS.EMP_A })).owner_id).toBe(IDS.EMP_A);
  });

  it('cannot reassign outside the team, to inactive members, or touch other departments', async () => {
    actAs(tl);
    await expect(crmStore.reassignLeadOwner('lead-001', IDS.MKT_EMP)).rejects.toThrow(/Sales team members/);
    await expect(crmStore.reassignLeadOwner('lead-001', IDS.INACTIVE_EMP)).rejects.toThrow(/inactive/);
    await expect(crmStore.updateLead('lead-001', { owner_id: IDS.MKT_TL })).rejects.toThrow(/Sales team members/);
    await expect(crmStore.reassignClientOwner('cli-101', IDS.MKT_EMP)).rejects.toThrow(/Sales team members/);
    await expect(crmStore.updateLead('lead-mkt', { notes: 'x' })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.reassignLeadOwner('lead-mkt', IDS.EMP_A)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.deleteLead('lead-mkt')).rejects.toThrow(/FORBIDDEN/);
    await expect(crmService.updateClient(crmStore.getCurrentActorId(), 'cli-mkt', { notes: 'x' })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.deleteClient('cli-mkt')).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.addLeadNote('lead-mkt', 'x')).rejects.toThrow(/FORBIDDEN/);
    expect(crmStore.loadLocalDb().leads.find((l) => l.id === 'lead-001')!.owner_id).toBe(IDS.EMP_A);
  });

  it('TARGET_MANAGE: can set Sales targets for own team, cannot for other departments or org-level targets', async () => {
    actAs(tl);
    const t = await crmStore.setSalesTarget({ userId: IDS.EMP_A, periodYear: 2026, periodMonth: 12, targetAmountNpr: 900000, currency: CurrencyCode.NPR, setBy: IDS.TL });
    expect(t.user_id).toBe(IDS.EMP_A);
    await expect(
      crmStore.setSalesTarget({ userId: IDS.MKT_EMP, periodYear: 2026, periodMonth: 12, targetAmountNpr: 1, currency: CurrencyCode.NPR, setBy: IDS.TL }),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(
      crmService.upsertDepartmentTarget(IDS.TL, { department_code: 'sales', period_type: 'month', period_start: currentPeriodStart('month'), metric: 'revenue_npr', target_value: 1 }),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(
      crmService.upsertEmployeeTarget(IDS.TL, { user_id: IDS.EMP_A, period_type: 'month', period_start: currentPeriodStart('month'), metric: 'revenue_npr', target_value: 1 }),
    ).rejects.toThrow(/FORBIDDEN/);
    const visible = await crmService.listTargets(IDS.TL);
    expect(visible.every((x) => [IDS.EMP_A, IDS.EMP_B, IDS.TL, IDS.INACTIVE_EMP, IDS.INACTIVE_TL].includes(x.user_id as typeof IDS.EMP_A))).toBe(true);
  });

  it('portfolio transfer: can move within Sales, cannot move to/from another department', async () => {
    actAs(tl);
    const res = await crmService.transferUserPortfolio(IDS.TL, { fromUserId: IDS.EMP_A, toUserId: IDS.EMP_B, reason: 'rebalance' });
    expect(res.clients_moved).toBe(1);
    expect(crmStore.loadLocalDb().leads.find((l) => l.id === 'lead-001')!.owner_id).toBe(IDS.EMP_B);
    await expect(crmService.transferUserPortfolio(IDS.TL, { fromUserId: IDS.EMP_B, toUserId: IDS.MKT_EMP, reason: 'x' })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmService.transferUserPortfolio(IDS.TL, { fromUserId: IDS.MKT_EMP, toUserId: IDS.EMP_B, reason: 'x' })).rejects.toThrow(/FORBIDDEN/);
  });
});

// ===========================================================================
// 5c. Employee handover (uncommitted feature)
// ===========================================================================

describe('5c. employee handover', () => {
  it('Sales Team Lead: can hand over a team employee; records move to the chosen receiver', async () => {
    actAs(tl);
    const profiles = crmStore.loadLocalDb().profiles;
    expect(manageableEmployees(tl, profiles).map((p) => p.id).sort()).toEqual([IDS.EMP_A, IDS.EMP_B, IDS.INACTIVE_EMP].sort());
    const receivers = receiversFor(empA, profiles).map((p) => p.id);
    expect(receivers.sort()).toEqual([IDS.EMP_B, IDS.TL].sort());

    const inv = await crmHandover.getInventory(tl, IDS.EMP_A);
    const keys = inv.items.map((i) => `${i.kind}:${i.record_id}`);
    expect(keys).toEqual(expect.arrayContaining(['client:cli-101', 'lead:lead-001', 'activity:act-101']));

    const h = await crmHandover.apply(tl, {
      fromUserId: IDS.EMP_A,
      assignments: [
        { kind: 'client', record_id: 'cli-101', to_user_id: IDS.EMP_B },
        { kind: 'lead', record_id: 'lead-001', to_user_id: IDS.EMP_B },
        { kind: 'activity', record_id: 'act-101', to_user_id: IDS.EMP_B },
      ],
      externalItems: [],
      reason: 'QA handover',
      draftClientIntro: false,
    });
    expect(h.department_code).toBe('sales');
    expect(h.recipient_ids).toEqual([IDS.EMP_B]);

    actAs(empB);
    expect((await crmStore.getLeads()).map((l) => l.id).sort()).toEqual(['lead-001', 'lead-002']);
    expect((await crmStore.getClients()).map((c) => c.id).sort()).toEqual(['cli-101', 'cli-102']);
    expect((await crmStore.getActivities()).some((a) => a.id === 'act-101')).toBe(true);
    expect((await crmHandover.list(empB)).map((x) => x.id)).toEqual([h.id]);
    actAs(empA);
    expect(await crmStore.getLeads()).toEqual([]);
    expect(await crmHandover.list(empA)).toEqual([]);

    actAs(tl);
    expect((await crmHandover.list(tl)).map((x) => x.id)).toEqual([h.id]);
    await crmHandover.undo(tl, h.id);
    expect(crmStore.loadLocalDb().leads.find((l) => l.id === 'lead-001')!.owner_id).toBe(IDS.EMP_A);
  });

  it('Sales Team Lead: cannot hand over to/for another department, self, another TL, or an Admin', async () => {
    actAs(tl);
    const apply = (from: string, to: string, kind: 'lead' | 'client', rec: string) =>
      crmHandover.apply(tl, { fromUserId: from, assignments: [{ kind, record_id: rec, to_user_id: to }], externalItems: [], reason: 'x', draftClientIntro: false });
    await expect(apply(IDS.EMP_A, IDS.MKT_EMP, 'lead', 'lead-001')).rejects.toThrow(/same team/);
    await expect(apply(IDS.EMP_A, IDS.INACTIVE_EMP, 'lead', 'lead-001')).rejects.toThrow(/same team/);
    await expect(apply(IDS.EMP_A, IDS.ADMIN, 'lead', 'lead-001')).rejects.toThrow(/same team/);
    await expect(apply(IDS.MKT_EMP, IDS.EMP_A, 'lead', 'lead-mkt')).rejects.toThrow(/FORBIDDEN/);
    await expect(crmHandover.getInventory(tl, IDS.MKT_EMP)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmHandover.getInventory(tl, IDS.TL)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmHandover.getInventory(tl, IDS.INACTIVE_TL)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmHandover.getInventory(tl, IDS.ADMIN)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmHandover.setLeaving(tl, IDS.MKT_EMP, true)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmHandover.deactivate(tl, IDS.MKT_EMP, true)).rejects.toThrow(/FORBIDDEN/);
    // Refuses to deactivate while work is still assigned (unless forced).
    await expect(crmHandover.deactivate(tl, IDS.EMP_A, false)).rejects.toThrow(/HANDOVER_INCOMPLETE/);
    expect(profileById(IDS.EMP_A).status).toBe('active');
    expect(profileById(IDS.MKT_EMP).status).toBe('active');
  });

  it('Sales Employee: cannot start, view inventory, mark leaving or deactivate in a handover', async () => {
    actAs(empA);
    await expect(crmHandover.getInventory(empA, IDS.EMP_B)).rejects.toThrow(/FORBIDDEN/);
    await expect(
      crmHandover.apply(empA, { fromUserId: IDS.EMP_B, assignments: [{ kind: 'lead', record_id: 'lead-002', to_user_id: IDS.EMP_A }], externalItems: [], reason: 'grab', draftClientIntro: false }),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(crmHandover.setLeaving(empA, IDS.EMP_B, true)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmHandover.deactivate(empA, IDS.EMP_B, true)).rejects.toThrow(/FORBIDDEN/);
    expect(manageableEmployees(empA, crmStore.loadLocalDb().profiles)).toEqual([]);
    expect(crmStore.loadLocalDb().leads.find((l) => l.id === 'lead-002')!.owner_id).toBe(IDS.EMP_B);
  });

  it("Sales Employee: cannot undo a Team Lead's handover", async () => {
    actAs(tl);
    const h = await crmHandover.apply(tl, { fromUserId: IDS.EMP_A, assignments: [{ kind: 'lead', record_id: 'lead-001', to_user_id: IDS.EMP_B }], externalItems: [], reason: 'x', draftClientIntro: false });
    actAs(empB);
    await expect(crmHandover.undo(empB, h.id)).rejects.toThrow(/FORBIDDEN/);
    expect(crmStore.loadLocalDb().leads.find((l) => l.id === 'lead-001')!.owner_id).toBe(IDS.EMP_B);
  });

  it('other department / inactive: Marketing TL and a deactivated Sales TL cannot hand over Sales employees', async () => {
    actAs(mktTl);
    await expect(crmHandover.getInventory(mktTl, IDS.EMP_A)).rejects.toThrow(/FORBIDDEN/);
    expect(manageableEmployees(mktTl, crmStore.loadLocalDb().profiles).map((p) => p.id)).toEqual([IDS.MKT_EMP]);
    actAs(inactiveTl);
    await expect(crmHandover.getInventory(inactiveTl, IDS.EMP_A)).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
    await expect(
      crmHandover.apply(inactiveTl, { fromUserId: IDS.EMP_A, assignments: [{ kind: 'lead', record_id: 'lead-001', to_user_id: IDS.EMP_B }], externalItems: [], reason: 'x', draftClientIntro: false }),
    ).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
  });
});

// ===========================================================================
// 5d. Other department + inactive writes
// ===========================================================================

describe('5d. service writes: other department and inactive users', () => {
  it('Marketing employee / TL: cannot create, edit, note, follow up, reassign, delete or set Sales targets', async () => {
    for (const p of [mktEmp, mktTl]) {
      actAs(p);
      await expect(crmStore.createLead(newLeadInput(`mkt-${p.org_role}`))).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.createClient({ name: 'Mkt Client', phone: '+977-9812300009' })).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.updateLead('lead-001', { notes: 'x' })).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.transitionLeadStatus('lead-001', 'contacted')).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.addLeadNote('lead-001', 'x')).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.scheduleFollowUp({ leadId: 'lead-001', type: ActivityType.CALL, notes: 'x', dueAt: tomorrowIso() })).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.completeActivity('act-101', 'x')).rejects.toThrow(/FORBIDDEN/);
      await expect(crmService.updateClient(crmStore.getCurrentActorId(), 'cli-101', { notes: 'x' })).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.reassignLeadOwner('lead-001', IDS.EMP_B)).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.deleteLead('lead-001')).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.deleteClient('cli-101')).rejects.toThrow(/FORBIDDEN/);
      await expect(
        crmStore.setSalesTarget({ userId: IDS.EMP_A, periodYear: 2026, periodMonth: 12, targetAmountNpr: 1, currency: CurrencyCode.NPR, setBy: p.id }),
      ).rejects.toThrow(/FORBIDDEN/);
      await expect(crmService.transferUserPortfolio(p.id, { fromUserId: IDS.EMP_A, toUserId: IDS.EMP_B, reason: 'x' })).rejects.toThrow(/FORBIDDEN/);
    }
    const db = crmStore.loadLocalDb();
    expect(db.leads.find((l) => l.id === 'lead-001')!.status).toBe('new');
    expect(db.leads.find((l) => l.id === 'lead-001')!.owner_id).toBe(IDS.EMP_A);
  });

  it('inactive Sales employee / TL: every write is rejected', async () => {
    for (const p of [inactiveEmp, inactiveTl]) {
      actAs(p);
      await expect(crmStore.createLead(newLeadInput(`inactive-${p.org_role}`))).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
      await expect(crmStore.updateLead('lead-inactive', { notes: 'x' })).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
      await expect(crmStore.transitionLeadStatus('lead-inactive', 'contacted')).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
      await expect(crmStore.addLeadNote('lead-inactive', 'x')).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
      await expect(crmStore.scheduleFollowUp({ leadId: 'lead-inactive', type: ActivityType.CALL, notes: 'x', dueAt: tomorrowIso() })).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
      await expect(crmStore.reassignLeadOwner('lead-001', IDS.EMP_B)).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
      await expect(crmStore.deleteLead('lead-001')).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
      await expect(
        crmStore.saveDailyProgressLog({ userId: p.id, logDate: getKathmanduDateString(), callsCount: 0, meetingsCount: 0, highlights: 'inactive attempt' }),
      ).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
      await expect(
        crmStore.setSalesTarget({ userId: IDS.EMP_A, periodYear: 2026, periodMonth: 12, targetAmountNpr: 1, currency: CurrencyCode.NPR, setBy: p.id }),
      ).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
    }
  });
});

// ===========================================================================
// 6. Backend enforcement outside crmStore (CMS bridge write allowlist)
// ===========================================================================

describe('6. CMS bridge write allowlist (server/cmsBridge.ts)', () => {
  const bridgeActor = (p: Profile): BridgeActorContext => ({
    id: p.id,
    email: p.email,
    fullName: p.full_name,
    departmentCode: String(p.department_code),
    orgRole: resolveOrgRole(p),
    status: p.status,
  });

  it('Sales employee: can write inquiries (assigned inquiry work)', () => {
    expect(employeeCanWriteTable('inquiries', bridgeActor(empA))).toBe(true);
  });

  it('Marketing employee: cannot write partner onboarding tables', () => {
    for (const t of ['partner_onboarding', 'partner_profiles', 'partner_announcements']) {
      expect(employeeCanWriteTable(t, bridgeActor(mktEmp)), t).toBe(false);
    }
  });

  // BUG (high): Sales employees do NOT hold PARTNER_ONBOARDING_MANAGE (it is in
  // EMPLOYEE_RESTRICTED_PERMISSIONS, the route and nav are TL-only, and the
  // bridge's own read filter returns [] for them), yet the bridge write
  // allowlist lets them insert/update partner_onboarding, partner_profiles,
  // partner_contracts, partner_kyc and partner_announcements through
  // /__digo_cms_bridge with the service-role key. Inserts (e.g. a partner
  // announcement) have no ownership check at all.
  it('Sales employee: cannot write partner onboarding tables (PARTNER_ONBOARDING_MANAGE is TL-only)', () => {
    for (const t of ['partner_onboarding', 'partner_profiles', 'partner_contracts', 'partner_kyc', 'partner_announcements']) {
      expect(employeeCanWriteTable(t, bridgeActor(empA)), t).toBe(false);
    }
  });
});
