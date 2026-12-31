/**
 * Role QA: Support Team Lead + Support Employee.
 *
 * Layers, in order: permission set -> visible nav -> route guard (real <App/>)
 * -> service reads (data isolation) -> service writes (assign/update/delete)
 * -> backend (CMS bridge row filter + static RLS review).
 *
 * Negative actors: a Sales / Marketing / HR user from another department, a
 * legacy `role: 'ops'` user with no org_role, and a non-active (`status: 'deactivated'`)
 * Support Team Lead.
 *
 * Tests marked `it.fails` document a REAL access bug: the assertion states the
 * correct rule and currently fails. When the bug is fixed the test flips red,
 * so the `.fails` marker must then be removed.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HandoffTask, Profile } from '@/types/crm';
import type { CmsConsultation, CmsInquiry, CmsProductQuery, CmsSupportTicket } from '@/types/cms';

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
import { preloadAllPages } from '@/lib/lazyPage';
import { ToastProvider } from '@/context/ToastContext';
import { crmService, crmStore, setAuthenticatedActorProfile } from '@/lib/crmStore';
import { cmsService, loadCmsDb, saveCmsDb } from '@/lib/cmsService';
import {
  PERMISSIONS,
  canViewDepartmentRecords,
  isTeamLeadProfile,
  normalizeDepartmentCode,
  resolveDepartmentCode,
  resolveOrgRole,
  resolvePermissions,
} from '@/lib/rbac/permissions';
import { getVisibleNavItems } from '@/lib/rbac/navConfig';
import { createBillingClient } from '@/lib/partnerBilling/client';
import { __setHrActorForTests, __setHrTransportForTests } from '@/lib/hrms/client';
import { hrApi } from '@/lib/hrms/api';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import type { DirectoryProfile } from '../../../supabase/functions/_shared/hrms/types';
import { employeeCanWriteTable, filterRowsForActor, type BridgeActorContext } from '../../../server/cmsBridge';
import { seedCmsTestState, seedCrmTestState, TEST_USERS } from './testFixtures';

// ---------------------------------------------------------------------------
// Actors
// ---------------------------------------------------------------------------
const SUP_EMP_A = 'a1a1a1a1-0000-4000-8000-000000000001';
const SUP_EMP_B = 'a1a1a1a1-0000-4000-8000-000000000002';
const LEGACY_OPS = 'a1a1a1a1-0000-4000-8000-000000000003';
const SUP_TL_INACTIVE = 'a1a1a1a1-0000-4000-8000-000000000004';

const nowIso = new Date().toISOString();
const todayStr = nowIso.slice(0, 10);

function mk(
  id: string,
  email: string,
  dept: Profile['department_code'] | undefined,
  orgRole: Profile['org_role'] | undefined,
  status: Profile['status'] = 'active',
  role?: Profile['role'],
): Profile {
  const p: Profile = {
    id,
    email,
    full_name: email.split('@')[0],
    role: role ?? (dept as Profile['role']),
    status,
    created_at: nowIso,
    updated_at: nowIso,
  };
  if (dept) p.department_code = dept;
  if (orgRole) p.org_role = orgRole;
  return p;
}

const supTL = mk(TEST_USERS.OPS_NITESH, 'nitesh@digosolution.com', 'support', 'team_lead');
const supEmpA = mk(SUP_EMP_A, 'support.a@digosolution.com', 'support', 'employee');
const supEmpB = mk(SUP_EMP_B, 'support.b@digosolution.com', 'support', 'employee');
/** Legacy record: only `role: 'ops'`, no department_code, no org_role. */
const legacyOps = mk(LEGACY_OPS, 'legacy.ops@digosolution.com', undefined, undefined, 'active', 'ops');
const supTLInactive = mk(SUP_TL_INACTIVE, 'support.gone@digosolution.com', 'support', 'team_lead', 'deactivated');
const salesTL = mk(TEST_USERS.SALES_RAMESH, 'ramesh.kc@digosolution.com', 'sales', 'team_lead');
const salesEmp = mk(TEST_USERS.SALES_SITA, 'sita.sharma@digosolution.com', 'sales', 'employee');
const mktTL = mk(TEST_USERS.MARKETING_AAYUSHA, 'aayusha@digosolution.com', 'marketing', 'team_lead');
const hrTL = mk(TEST_USERS.HR_PRAKASH, 'prakash@digosolution.com', 'hr', 'team_lead');
const finEmp = mk(TEST_USERS.ACCOUNTS_SARITA, 'sarita@digosolution.com', 'finance', 'employee');

const ALL_ACTORS = [supTL, supEmpA, supEmpB, legacyOps, supTLInactive, salesTL, salesEmp, mktTL, hrTL, finEmp];

function actAs(profile: Profile) {
  authState.profile = profile;
  setAuthenticatedActorProfile(profile);
  __setHrActorForTests(profile);
}

// ---------------------------------------------------------------------------
// Seed
// ---------------------------------------------------------------------------
function handoff(id: string, dept: HandoffTask['department'], assignedTo: string | null): HandoffTask {
  return {
    id,
    client_id: 'cli-101',
    client_name: 'Nabin Shrestha',
    company_name: 'Test Alpha FinTech',
    value_npr: 300000,
    business_line: 'Digo Solution',
    department: dept,
    task_type: dept === 'ops' ? 'aws_account_setup' : 'invoice_issuance',
    title: `Handoff ${id}`,
    description: 'QA',
    status: 'pending',
    assigned_to: assignedTo,
    assigned_name: null,
    due_date: todayStr,
    created_at: nowIso,
    updated_at: nowIso,
  } as HandoffTask;
}

function ticket(id: string, extra: Partial<CmsSupportTicket>): CmsSupportTicket {
  return {
    id,
    ticket_number: id.toUpperCase(),
    partner_id: 'partner-test-001',
    subject: `Ticket ${id}`,
    category: 'AWS / Cloud',
    priority: 'medium',
    status: 'in_progress',
    handler_mode: 'human',
    last_message_at: nowIso,
    created_at: nowIso,
    ...extra,
  } as CmsSupportTicket;
}

function inquiry(id: string, assignedTo: string | null): CmsInquiry {
  return {
    id,
    name: `Inq ${id}`,
    email: `${id}@example.np`,
    subject: 'Question',
    message: 'Hello',
    status: assignedTo ? 'assigned' : 'new',
    assigned_to: assignedTo,
    created_at: nowIso,
  };
}

function consultation(id: string, assignedTo: string | null): CmsConsultation {
  return {
    id,
    full_name: `Cons ${id}`,
    email: `${id}@example.np`,
    phone: '9800000000',
    subject: 'Architecture review',
    status: 'new',
    assigned_to: assignedTo,
    created_at: nowIso,
  };
}

function productQuery(id: string, assignedTo: string | null): CmsProductQuery {
  return {
    id,
    full_name: `PQ ${id}`,
    email: `${id}@example.np`,
    selected_plan: 'Business',
    status: 'new',
    assigned_to: assignedTo,
    created_at: nowIso,
  };
}

async function seedSupportWorld() {
  window.localStorage.clear();
  await seedCrmTestState();
  seedCmsTestState();

  const db = crmStore.loadLocalDb();
  const byId = new Map(ALL_ACTORS.map((p) => [p.id, p]));
  db.profiles = db.profiles.filter((p) => !byId.has(p.id));
  db.profiles.push(...ALL_ACTORS.map((p) => structuredClone(p)));
  db.handoffTasks = [
    ...(db.handoffTasks || []), // ht-101 (ops, assigned to TL) + ht-102 (accounts)
    handoff('ht-ops-a', 'ops', SUP_EMP_A),
    handoff('ht-ops-b', 'ops', SUP_EMP_B),
    handoff('ht-ops-u', 'ops', null),
    handoff('ht-acc-x', 'accounts', TEST_USERS.ACCOUNTS_SARITA),
  ];
  crmStore.saveLocalDb(db);

  const cms = loadCmsDb();
  cms.supportTickets.push(
    ticket('tck-a', { assigned_to: SUP_EMP_A, assigned_name: 'support.a' }),
    ticket('tck-b', { assigned_admin_email: supEmpB.email }),
  ); // tck-test-1042 stays unassigned
  cms.supportMessages.push(
    { id: 'msg-b-1', ticket_id: 'tck-b', sender_type: 'partner', sender_name: 'P', message: 'B private', created_at: nowIso },
  );
  cms.inquiries.push(
    inquiry('inq-a', SUP_EMP_A),
    inquiry('inq-b', SUP_EMP_B),
    inquiry('inq-sales', TEST_USERS.SALES_SITA),
  ); // inq-test-1 / inq-test-2 unassigned
  cms.consultations = [consultation('con-a', SUP_EMP_A), consultation('con-b', SUP_EMP_B), consultation('con-u', null)];
  cms.productQueries = [productQuery('pq-a', SUP_EMP_A), productQuery('pq-b', SUP_EMP_B), productQuery('pq-u', null)];
  saveCmsDb(cms);
}

const ids = <T extends { id: string }>(rows: T[]) => rows.map((r) => r.id).sort();

beforeEach(async () => {
  await seedSupportWorld();
});

afterEach(() => {
  authState.profile = null;
  setAuthenticatedActorProfile(null);
  __setHrActorForTests(null);
});

// ===========================================================================
// 1. Permission set
// ===========================================================================
describe('1. Permission set', () => {
  const SUPPORT_CORE = [
    PERMISSIONS.INQUIRY_MANAGE,
    PERMISSIONS.TICKET_MANAGE,
    PERMISSIONS.CONSULTATION_MANAGE,
    PERMISSIONS.PRODUCT_QUERY_MANAGE,
  ];
  const COMMON = [
    PERMISSIONS.LEAVE_APPLY,
    PERMISSIONS.REQUEST_CREATE,
    PERMISSIONS.NOTIFICATION_READ,
    PERMISSIONS.PROFILE_VIEW_OWN,
    PERMISSIONS.SALARY_VIEW_OWN,
  ];
  const NEVER_FOR_SUPPORT = [
    PERMISSIONS.LEAD_MANAGE,
    PERMISSIONS.QUOTATION_MANAGE,
    PERMISSIONS.PARTNER_ONBOARDING_MANAGE,
    PERMISSIONS.INQUIRY_VIEW_ASSIGNED,
    PERMISSIONS.INVOICE_MANAGE,
    PERMISSIONS.INVOICE_VIEW_OWN_CLIENTS,
    PERMISSIONS.CLIENT_VIEW_ALL,
    PERMISSIONS.QUOTATION_VIEW,
    PERMISSIONS.PAYROLL_RUN,
    PERMISSIONS.PAYROLL_APPROVE,
    PERMISSIONS.SALARY_MANAGE,
    PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY,
    PERMISSIONS.EMPLOYEE_EDIT_HR,
    PERMISSIONS.LEAVE_APPROVE,
    PERMISSIONS.JOB_APPLICATION_MANAGE,
    PERMISSIONS.EMPLOYEE_MANAGE,
    PERMISSIONS.PERMISSION_MANAGE,
    PERMISSIONS.AUDIT_VIEW,
    PERMISSIONS.BLOG_PUBLISH,
    PERMISSIONS.BLOG_WRITE,
    PERMISSIONS.PROJECT_MANAGE,
  ];

  it('Support Team Lead CAN: all support permissions + TL additions + common', () => {
    const perms = resolvePermissions(supTL);
    for (const p of [...SUPPORT_CORE, ...COMMON]) expect(perms.has(p), p).toBe(true);
    expect(perms.has(PERMISSIONS.TARGET_MANAGE)).toBe(true);
    expect(perms.has(PERMISSIONS.LEAVE_COMMENT)).toBe(true);
    expect(perms.has(PERMISSIONS.EVALUATION_WRITE_TEAM)).toBe(true);
    expect(resolveOrgRole(supTL)).toBe('team_lead');
    expect(isTeamLeadProfile(supTL)).toBe(true);
  });

  it('Support Team Lead CANNOT: Sales, Finance, HR or Admin permissions', () => {
    const perms = resolvePermissions(supTL);
    for (const p of NEVER_FOR_SUPPORT) expect(perms.has(p), p).toBe(false);
  });

  it('Support Employee CAN: support permissions + common only', () => {
    const perms = resolvePermissions(supEmpA);
    for (const p of [...SUPPORT_CORE, ...COMMON]) expect(perms.has(p), p).toBe(true);
    expect(resolveOrgRole(supEmpA)).toBe('employee');
  });

  it('Support Employee CANNOT: TL extras, Sales, Finance, HR or Admin permissions', () => {
    const perms = resolvePermissions(supEmpA);
    for (const p of NEVER_FOR_SUPPORT) expect(perms.has(p), p).toBe(false);
    expect(perms.has(PERMISSIONS.TARGET_MANAGE)).toBe(false);
    expect(perms.has(PERMISSIONS.LEAVE_COMMENT)).toBe(false);
    expect(perms.has(PERMISSIONS.EVALUATION_WRITE_TEAM)).toBe(false);
  });

  it('canViewDepartmentRecords: Support TL -> support only; Support Employee -> none', () => {
    expect(canViewDepartmentRecords(supTL, 'support')).toBe(true);
    for (const d of ['sales', 'finance', 'hr', 'marketing', 'admin'] as const) {
      expect(canViewDepartmentRecords(supTL, d), d).toBe(false);
    }
    expect(canViewDepartmentRecords(supEmpA, 'support')).toBe(false);
  });

  it('legacy `ops` role maps to Support (normalizeDepartmentCode) as an Employee', () => {
    expect(normalizeDepartmentCode('ops')).toBe('support');
    expect(normalizeDepartmentCode('  OPS ')).toBe('support');
    expect(normalizeDepartmentCode('Support')).toBe('support');
    expect(resolveDepartmentCode(legacyOps)).toBe('support');
    expect(resolveOrgRole(legacyOps)).toBe('employee');
    expect([...resolvePermissions(legacyOps)].sort()).toEqual([...resolvePermissions(supEmpA)].sort());
    expect(canViewDepartmentRecords(legacyOps, 'support')).toBe(false);
  });

  it('inactive Support TL and other departments get no support permissions', () => {
    expect(resolvePermissions(supTLInactive).size).toBe(0);
    expect(isTeamLeadProfile(supTLInactive)).toBe(false);
    expect(canViewDepartmentRecords(supTLInactive, 'support')).toBe(false);
    for (const other of [salesTL, salesEmp, mktTL, hrTL, finEmp]) {
      const perms = resolvePermissions(other);
      expect(perms.has(PERMISSIONS.TICKET_MANAGE), other.email).toBe(false);
      expect(perms.has(PERMISSIONS.INQUIRY_MANAGE), other.email).toBe(false);
      // Sales hands out website consultations.
      expect(perms.has(PERMISSIONS.CONSULTATION_MANAGE), other.email).toBe(other === salesTL || other === salesEmp);
      expect(perms.has(PERMISSIONS.PRODUCT_QUERY_MANAGE), other.email).toBe(false);
      expect(canViewDepartmentRecords(other, 'support'), other.email).toBe(false);
    }
  });
});

// ===========================================================================
// 2. Visible navigation
// ===========================================================================
describe('2. Visible navigation', () => {
  const navPaths = (p: Profile) =>
    getVisibleNavItems(resolvePermissions(p), { isAdmin: resolveOrgRole(p) === 'admin', orgRole: resolveOrgRole(p) }).map(
      (n) => n.path,
    );
  const SUPPORT_PATHS = [
    '/support',
    '/handoff',
    '/support/tickets',
    '/support/inquiries',
    '/support/consultations',
    '/support/product-queries',
  ];
  const SELF_SERVICE = ['/overview', '/me/leave'];
  const FOREIGN = [
    '/dashboard',
    '/leads/pipeline',
    '/clients',
    '/follow-ups',
    '/daily-progress',
    '/sales/partner-onboarding',
    '/finance',
    '/finance/billing',
    '/finance/aws-cleaner',
    '/hr',
    '/hr/leave',
    '/hr/directory',
    '/hr/payroll',
    '/hr/recruitment',
    '/marketing',
    '/marketing/blogs',
  ];

  it('Support Employee CAN see the support section and self-service items', () => {
    const paths = navPaths(supEmpA);
    for (const p of [...SUPPORT_PATHS, ...SELF_SERVICE]) expect(paths, p).toContain(p);
    const handoff = getVisibleNavItems(resolvePermissions(supEmpA), { orgRole: 'employee' }).find((n) => n.path === '/handoff');
    expect(handoff?.id).toBe('sup-handoff'); // labelled "Delivery Handoffs", not Finance's billing queue
  });

  it('Support Employee CANNOT see Sales/Finance/HR/Marketing/Admin or TL-only items', () => {
    const paths = navPaths(supEmpA);
    for (const p of FOREIGN) expect(paths, p).not.toContain(p);
    expect(paths.some((p) => p.startsWith('/admin'))).toBe(false);
    expect(paths).not.toContain('/team');
    expect(paths).not.toContain('/team/handover');
    expect(paths).not.toContain('/hr/recruitment/interviews');
  });

  it('Support Team Lead CAN see support section + My Team, Handover, Interviews', () => {
    const paths = navPaths(supTL);
    for (const p of [...SUPPORT_PATHS, ...SELF_SERVICE, '/team', '/team/handover']) expect(paths, p).toContain(p);
  });

  it('Support Team Lead CANNOT see other departments or Admin items', () => {
    const paths = navPaths(supTL);
    for (const p of FOREIGN) expect(paths, p).not.toContain(p);
    expect(paths.some((p) => p.startsWith('/admin'))).toBe(false);
  });

  it('legacy ops user gets the Support Employee nav', () => {
    expect(navPaths(legacyOps).sort()).toEqual(navPaths(supEmpA).sort());
  });

  it('negative: other departments and inactive users see no Support-only items', () => {
    const supportOnly = ['/support', '/support/tickets', '/support/product-queries'];
    for (const other of [salesTL, salesEmp, mktTL, hrTL, finEmp, supTLInactive]) {
      const paths = navPaths(other);
      for (const p of supportOnly) expect(paths, `${other.email} ${p}`).not.toContain(p);
    }
    // By design Sales holds inquiry.view_assigned, so Sales sees the Inquiries item.
    expect(navPaths(salesEmp)).toContain('/support/inquiries');
    expect(navPaths(salesEmp)).toContain('/support/consultations');
    expect(navPaths(mktTL)).not.toContain('/support/consultations');
    expect(navPaths(mktTL)).not.toContain('/support/inquiries');
    expect(navPaths(supTLInactive)).not.toContain('/support/inquiries');
    expect(navPaths(supTLInactive)).not.toContain('/handoff');
  });
});

// ===========================================================================
// 3. Route guard (renders the real <App/>)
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
            React.createElement(ToastProvider, null, React.createElement(App), React.createElement(LocationProbe)),
          ),
        ),
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    return { landed, text: container.textContent ?? '' };
  } finally {
    await act(async () => root?.unmount());
    container.remove();
    console.error = origError;
  }
}

async function routeReport(profile: Profile, paths: string[]) {
  actAs(profile);
  const out: Record<string, string> = {};
  for (const p of paths) out[p] = (await renderRoute(p)).landed;
  return out;
}

describe('3. Route guard', () => {
  beforeAll(async () => {
    await preloadAllPages();
    window.scrollTo = () => {};
    Element.prototype.scrollIntoView ??= function scrollIntoView() {};
    if (!window.matchMedia) {
      window.matchMedia = (() => ({
        matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
      })) as unknown as typeof window.matchMedia;
    }
    (globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
    (globalThis as any).IntersectionObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  }, 120_000);

  const ALLOWED = [
    '/support',
    '/support/tickets',
    '/support/inquiries',
    '/support/consultations',
    '/support/product-queries',
    '/handoff',
    '/overview',
    '/me/leave',
    '/me/attendance',
    '/me/payslips',
    '/profile',
  ];
  const DENIED = [
    '/dashboard',
    '/leads/pipeline',
    '/clients',
    '/follow-ups',
    '/daily-progress',
    '/sales/partner-onboarding',
    '/finance',
    '/finance/billing',
    '/hr',
    '/hr/leave',
    '/hr/directory',
    '/hr/payroll',
    '/admin',
    '/admin/support/tickets',
    '/admin/support/dashboard',
    '/admin/audit-security',
    '/marketing',
  ];

  it('Support Employee CAN open every support + self-service route', async () => {
    const r = await routeReport(supEmpA, ALLOWED);
    for (const p of ALLOWED) expect(r[p], p).toBe(p);
  }, 120_000);

  it('Support Employee CANNOT open Sales/Finance/HR/Admin/TL routes (bounced home)', async () => {
    const r = await routeReport(supEmpA, [...DENIED, '/team', '/team/handover', '/admin/team']);
    for (const p of [...DENIED, '/team', '/team/handover', '/admin/team']) expect(r[p], p).not.toBe(p);
    expect(r['/dashboard']).toBe('/support');
    expect(r['/finance/billing']).toBe('/support');
  }, 120_000);

  it('Support Team Lead CAN open support routes and /team, /team/handover', async () => {
    const paths = [...ALLOWED, '/team', '/team/handover'];
    const r = await routeReport(supTL, paths);
    for (const p of paths) expect(r[p], p).toBe(p);
  }, 120_000);

  it('Support Team Lead CANNOT open Sales/Finance/HR/Admin routes', async () => {
    const r = await routeReport(supTL, DENIED);
    for (const p of DENIED) expect(r[p], p).not.toBe(p);
  }, 120_000);

  it('legacy ops user CAN open support routes, CANNOT open /team', async () => {
    const r = await routeReport(legacyOps, ['/support/tickets', '/support/consultations', '/handoff', '/team', '/dashboard']);
    expect(r['/support/tickets']).toBe('/support/tickets');
    expect(r['/support/consultations']).toBe('/support/consultations');
    expect(r['/handoff']).toBe('/handoff');
    expect(r['/team']).not.toBe('/team');
    expect(r['/dashboard']).toBe('/support');
  }, 120_000);

  it('negative: Sales/Marketing users are bounced from support-only routes', async () => {
    const supportOnly = ['/support', '/support/tickets', '/support/product-queries'];
    const s = await routeReport(salesEmp, [...supportOnly, '/handoff', '/support/inquiries', '/support/consultations']);
    expect(s['/support/consultations']).toBe('/support/consultations');
    for (const p of [...supportOnly, '/handoff']) expect(s[p], `sales ${p}`).not.toBe(p);
    expect(s['/support/inquiries']).toBe('/support/inquiries'); // by design (inquiry.view_assigned)
    const m = await routeReport(mktTL, [...supportOnly, '/support/inquiries', '/support/consultations', '/handoff']);
    for (const p of [...supportOnly, '/support/inquiries', '/support/consultations', '/handoff']) expect(m[p], `marketing ${p}`).not.toBe(p);
  }, 120_000);

  it('negative: inactive Support TL gets the "Account deactivated" screen on support routes', async () => {
    actAs(supTLInactive);
    for (const p of ['/support', '/support/tickets', '/handoff']) {
      const res = await renderRoute(p);
      expect(res.text, p).toMatch(/Account deactivated/);
      expect(res.text, p).not.toMatch(/TKT-1042|IAM Identity Center/);
    }
  }, 120_000);
});

// ===========================================================================
// 4. Service reads (data isolation)
// ===========================================================================
describe('4a. Support records: reads', () => {
  it('Support Employee CAN see only tickets assigned to them', async () => {
    actAs(supEmpA);
    expect(ids(await cmsService.listSupportTickets(supEmpA))).toEqual(['tck-a']);
    actAs(supEmpB);
    expect(ids(await cmsService.listSupportTickets(supEmpB))).toEqual(['tck-b']); // via assigned_admin_email
  });

  it("Support Employee CANNOT open another employee's ticket detail", async () => {
    actAs(supEmpA);
    const own = await cmsService.getSupportTicketDetail('tck-a', supEmpA);
    expect(own.ticket.id).toBe('tck-a');
    await expect(cmsService.getSupportTicketDetail('tck-b', supEmpA)).rejects.toThrow(/FORBIDDEN/);
    await expect(cmsService.getSupportTicketDetail('tck-test-1042', supEmpA)).rejects.toThrow(/FORBIDDEN/);
  });

  it('Support Team Lead CAN see every ticket and open any detail', async () => {
    actAs(supTL);
    expect(ids(await cmsService.listSupportTickets(supTL))).toEqual(['tck-a', 'tck-b', 'tck-test-1042']);
    const d = await cmsService.getSupportTicketDetail('tck-b', supTL);
    expect(d.messages.map((m) => m.id)).toContain('msg-b-1');
  });

  it('Support Employee CAN see only own inquiries, consultations, product queries', async () => {
    actAs(supEmpA);
    expect(ids(await cmsService.listInquiries(supEmpA))).toEqual(['inq-a']);
    expect(ids(await cmsService.listConsultations(supEmpA))).toEqual(['con-a']);
    expect(ids(await cmsService.listProductQueries(supEmpA))).toEqual(['pq-a']);
  });

  it('Support Team Lead CAN see all inquiries (incl. unassigned + Sales-held), consultations, product queries', async () => {
    actAs(supTL);
    expect(ids(await cmsService.listInquiries(supTL))).toEqual(
      ['inq-a', 'inq-b', 'inq-sales', 'inq-test-1', 'inq-test-2'].sort(),
    );
    expect(ids(await cmsService.listConsultations(supTL))).toEqual(['con-a', 'con-b', 'con-u']);
    expect(ids(await cmsService.listProductQueries(supTL))).toEqual(['pq-a', 'pq-b', 'pq-u']);
  });

  it('negative: inactive Support TL gets no inquiries', async () => {
    expect(await cmsService.listInquiries(supTLInactive)).toEqual([]);
  });

  // BUG: cmsService.isStrictEmployee checks `actor.org_role === 'employee'`
  // literally, so a legacy `ops` profile without org_role (which resolveOrgRole
  // treats as an Employee) is NOT scoped and sees every support record.
  it('legacy ops employee CANNOT see tickets/inquiries/consultations/queries not assigned to them', async () => {
    actAs(legacyOps);
    expect(await cmsService.listSupportTickets(legacyOps)).toEqual([]);
    expect(await cmsService.listInquiries(legacyOps)).toEqual([]);
    expect(await cmsService.listConsultations(legacyOps)).toEqual([]);
    expect(await cmsService.listProductQueries(legacyOps)).toEqual([]);
  });

  // BUG: listSupportTickets / listConsultations / listProductQueries never
  // check ticket.manage / consultation.manage / product_query.manage or
  // status. Any non-employee (Sales/Marketing/HR Team Lead) and any INACTIVE
  // team lead reads every support record in local/dev mode.
  it('other-department Team Leads CANNOT read support tickets/consultations/product queries', async () => {
    for (const other of [salesTL, mktTL, hrTL]) {
      actAs(other);
      expect(await cmsService.listSupportTickets(other), other.email).toEqual([]);
      if (other !== salesTL) expect(await cmsService.listConsultations(other), other.email).toEqual([]);
      expect(await cmsService.listProductQueries(other), other.email).toEqual([]);
    }
  });

  it('inactive Support TL CANNOT read tickets/consultations/product queries', async () => {
    expect(await cmsService.listSupportTickets(supTLInactive)).toEqual([]);
    expect(await cmsService.listConsultations(supTLInactive)).toEqual([]);
    expect(await cmsService.listProductQueries(supTLInactive)).toEqual([]);
  });

  it('other-department Team Lead CANNOT open a support ticket conversation', async () => {
    actAs(mktTL);
    await expect(cmsService.getSupportTicketDetail('tck-b', mktTL)).rejects.toThrow(/FORBIDDEN/);
  });

  it('negative: other-department employees see nothing they are not assigned to', async () => {
    actAs(salesEmp);
    expect(await cmsService.listSupportTickets(salesEmp)).toEqual([]);
    expect(await cmsService.listConsultations(salesEmp)).toEqual([]);
    expect(ids(await cmsService.listInquiries(salesEmp))).toEqual(['inq-sales']); // own assigned only
    actAs(finEmp);
    expect(await cmsService.listInquiries(finEmp)).toEqual([]);
  });
});

describe('4b. Delivery handoffs (ops queue): reads', () => {
  it('Support Employee CAN see ops tasks assigned to them or unassigned', async () => {
    actAs(supEmpA);
    expect(ids(await crmStore.getHandoffTasks())).toEqual(['ht-ops-a', 'ht-ops-u']);
  });

  it("Support Employee CANNOT see another employee's, the TL's, or Finance's tasks", async () => {
    actAs(supEmpA);
    expect(await crmStore.getHandoffTaskById('ht-ops-b')).toBeNull();
    expect(await crmStore.getHandoffTaskById('ht-101')).toBeNull();
    expect(await crmStore.getHandoffTaskById('ht-102')).toBeNull();
    expect(await crmStore.getHandoffTasks({ department: 'accounts' })).toEqual([]);
    await expect(crmStore.getAdminHandoffTasks()).rejects.toThrow(/FORBIDDEN/);
  });

  it('Support Team Lead CAN see the whole ops queue, not the accounts queue', async () => {
    actAs(supTL);
    expect(ids(await crmStore.getHandoffTasks())).toEqual(['ht-101', 'ht-ops-a', 'ht-ops-b', 'ht-ops-u']);
    expect(await crmStore.getHandoffTaskById('ht-102')).toBeNull();
    await expect(crmStore.getAdminHandoffTasks()).rejects.toThrow(/FORBIDDEN/);
  });

  it('legacy ops user is scoped like a Support Employee', async () => {
    actAs(legacyOps);
    expect(ids(await crmStore.getHandoffTasks())).toEqual(['ht-ops-u']);
  });

  it('negative: Marketing sees no handoffs; inactive TL is rejected', async () => {
    actAs(mktTL);
    expect(await crmStore.getHandoffTasks()).toEqual([]);
    actAs(supTLInactive);
    await expect(crmStore.getHandoffTasks()).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
  });
});

describe('4c. Cross-department isolation (Sales pipeline, Finance bills, HR data)', () => {
  for (const [label, who] of [
    ['Support Employee', supEmpA],
    ['Support Team Lead', supTL],
  ] as const) {
    it(`${label} CANNOT read the Sales pipeline (leads, clients, activities, quotations)`, async () => {
      actAs(who);
      expect(await crmStore.getLeads()).toEqual([]);
      expect(await crmService.listLeads(who.id, { ownOnly: false })).toEqual([]);
      expect(await crmService.getLeadById(who.id, 'lead-001')).toBeNull();
      expect(await crmStore.getClients()).toEqual([]);
      expect(await crmService.listClients(who.id, { ownOnly: false })).toEqual([]);
      expect(await crmService.listActivities(who.id)).toEqual([]);
      expect(await crmService.listActivities(who.id, { clientId: 'cli-101' })).toEqual([]);
      expect(await crmService.listQuotations(who.id)).toEqual([]);
      await expect(crmStore.getAdminLeads()).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.getAdminClients()).rejects.toThrow(/FORBIDDEN/);
    });

    it(`${label} CANNOT read Finance partner bills`, async () => {
      const client = createBillingClient(who);
      await expect(client.list()).rejects.toMatchObject({ status: 403 });
      await expect(client.awsAccounts()).rejects.toMatchObject({ status: 403 });
    });

    it(`${label} CANNOT read HR directory, payroll, salaries, recruitment, audit`, async () => {
      const repo = new MemoryHrRepo();
      repo.setDirectory(
        ALL_ACTORS.filter((p) => p.status === 'active').map(
          (p): DirectoryProfile => ({
            id: p.id,
            email: p.email,
            full_name: p.full_name,
            department_code: resolveDepartmentCode(p),
            org_role: resolveOrgRole(p),
            status: p.status,
            job_title: null,
            manager_id: null,
          }),
        ),
      );
      __setHrTransportForTests('memory', { repo });
      actAs(who);
      // Directory is scoped server-side: a Support user only gets their own row
      // (no manager_id links seeded, so no direct reports).
      const dir = await hrApi.employees();
      expect(dir.items.map((i) => i.profile_id)).toEqual([who.id]);
      await expect(hrApi.employee(TEST_USERS.SALES_SITA)).rejects.toMatchObject({ status: 403 });
      await expect(hrApi.salaryStructures()).rejects.toMatchObject({ status: 403 });
      await expect(hrApi.payrollRuns()).rejects.toMatchObject({ status: 403 });
      // Recruitment is row-scoped (hiring panel members see their own apps):
      // a Support user not on any panel gets nothing.
      expect(await hrApi.applications()).toEqual([]);
      await expect(crmService.listEmailProvisioningRequests(who.id)).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.getAuditLogs()).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.getAdminWorkspaceLeaveRequests()).rejects.toThrow(/FORBIDDEN/);
      __setHrTransportForTests(null);
    });
  }

  it('positive controls: Finance employee CAN list bills; Support CAN reach own HR self-service', async () => {
    await expect(createBillingClient(finEmp).list()).resolves.toBeInstanceOf(Array);
    __setHrTransportForTests('memory');
    actAs(supEmpA);
    await expect(hrApi.me()).resolves.toBeTruthy();
    __setHrTransportForTests(null);
  });
});

describe('4d. /me self-service and team leave visibility', () => {
  it('Support Employee CAN file leave/requests and sees only their own', async () => {
    actAs(supEmpB);
    await crmStore.createWorkspaceLeaveRequest({ type: 'Sick Leave', startDate: '2026-12-28', endDate: '2026-12-28', reason: 'Fever B' });
    actAs(salesEmp);
    await crmStore.createWorkspaceLeaveRequest({ type: 'Sick Leave', startDate: '2026-12-29', endDate: '2026-12-29', reason: 'Fever S' });
    actAs(supEmpA);
    const mine = await crmStore.createWorkspaceLeaveRequest({ type: 'Annual Leave', startDate: '2026-12-30', endDate: '2026-12-30', reason: 'Trip A' });
    const req = await crmStore.createWorkspaceInternalRequest({ type: 'access', subject: 'Zendesk seat' });
    expect(req.userId).toBe(SUP_EMP_A);
    const visible = await crmStore.getWorkspaceLeaveRequests();
    expect(visible.map((l) => l.id)).toEqual([mine.id]);
    await expect(crmStore.getWorkspaceLeaveRequests({ userId: SUP_EMP_B })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.decideWorkspaceLeaveRequest(mine.id, 'approved')).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.updateWorkspaceInternalRequestStatus(req.id, 'approved')).rejects.toThrow(/FORBIDDEN/);
  });

  it('Support Team Lead CAN view support leave + approve support requests; CANNOT approve leave or touch Sales', async () => {
    actAs(supEmpA);
    const leaveA = await crmStore.createWorkspaceLeaveRequest({ type: 'Annual Leave', startDate: '2026-12-30', endDate: '2026-12-30', reason: 'Trip A' });
    const reqA = await crmStore.createWorkspaceInternalRequest({ type: 'equipment', subject: 'Headset' });
    actAs(salesEmp);
    const leaveS = await crmStore.createWorkspaceLeaveRequest({ type: 'Sick Leave', startDate: '2026-12-29', endDate: '2026-12-29', reason: 'Fever S' });
    const reqS = await crmStore.createWorkspaceInternalRequest({ type: 'other', subject: 'Sales thing' });
    actAs(supTL);
    const visible = (await crmStore.getWorkspaceLeaveRequests()).map((l) => l.id);
    expect(visible).toContain(leaveA.id);
    expect(visible).not.toContain(leaveS.id);
    await expect(crmStore.getWorkspaceLeaveRequests({ userId: TEST_USERS.SALES_SITA })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.decideWorkspaceLeaveRequest(leaveA.id, 'approved')).rejects.toThrow(/FORBIDDEN/);
    expect((await crmStore.updateWorkspaceInternalRequestStatus(reqA.id, 'approved')).status).toBe('approved');
    await expect(crmStore.updateWorkspaceInternalRequestStatus(reqS.id, 'approved')).rejects.toThrow(/FORBIDDEN/);
  });
});

// ===========================================================================
// 5. Service writes
// ===========================================================================
describe('5a. Tickets: writes', () => {
  it('Support Team Lead CAN reassign a ticket within support; the new assignee then sees it', async () => {
    actAs(supTL);
    await cmsService.assignSupportTicket('tck-a', { assignedEmail: null, assignedTo: SUP_EMP_B, assignedName: 'support.b' }, supTL);
    actAs(supEmpB);
    expect(ids(await cmsService.listSupportTickets(supEmpB))).toEqual(['tck-a', 'tck-b']);
    actAs(supEmpA);
    expect(await cmsService.listSupportTickets(supEmpA)).toEqual([]);
  });

  it('Support Employee CANNOT assign tickets', async () => {
    actAs(supEmpA);
    await expect(
      cmsService.assignSupportTicket('tck-test-1042', { assignedEmail: supEmpA.email, assignedTo: SUP_EMP_A }, supEmpA),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(
      cmsService.assignSupportTicket('tck-test-1042', { assignedEmail: supEmpA.email, assignedTo: SUP_EMP_A }, legacyOps),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  // BUG: assertCanAssign only checks org_role, never department or status.
  it('Marketing/HR Team Lead CANNOT assign support tickets', async () => {
    actAs(mktTL);
    await expect(
      cmsService.assignSupportTicket('tck-a', { assignedEmail: mktTL.email, assignedTo: mktTL.id }, mktTL),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('inactive Support TL CANNOT assign tickets', async () => {
    await expect(
      cmsService.assignSupportTicket('tck-a', { assignedEmail: null, assignedTo: SUP_EMP_B }, supTLInactive),
    ).rejects.toThrow(/ACCOUNT_DEACTIVATED|FORBIDDEN/);
  });

  // BUG: no assignee validation; a TL can park a ticket on a non-support user
  // (who then can't see it through the bridge's support-only filter).
  it('Support Team Lead CANNOT assign a ticket outside Support', async () => {
    actAs(supTL);
    await expect(
      cmsService.assignSupportTicket('tck-a', { assignedEmail: salesEmp.email, assignedTo: salesEmp.id }, supTL),
    ).rejects.toThrow(/FORBIDDEN|VALIDATION/);
  });

  // BUG: updateSupportTicketStatus / sendSupportReply / takeOverSupportTicketFromAi
  // take no actor at all and have no guard in local mode.
  it("Support Employee CANNOT change status of / reply to another employee's ticket", async () => {
    actAs(supEmpA);
    const tB = loadCmsDb().supportTickets.find((t) => t.id === 'tck-b')!;
    await expect(cmsService.updateSupportTicketStatus(tB, 'closed', supEmpA.email)).rejects.toThrow(/FORBIDDEN/);
    await expect(
      cmsService.sendSupportReply({ ticket: tB, message: 'hijack', actorId: SUP_EMP_A, actorEmail: supEmpA.email }),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('Sales employee CANNOT close a support ticket', async () => {
    actAs(salesEmp);
    const t = loadCmsDb().supportTickets.find((x) => x.id === 'tck-a')!;
    await expect(cmsService.updateSupportTicketStatus(t, 'closed', salesEmp.email)).rejects.toThrow(/FORBIDDEN/);
  });

  it('Support Employee CAN work their own ticket (status + reply)', async () => {
    actAs(supEmpA);
    const tA = loadCmsDb().supportTickets.find((t) => t.id === 'tck-a')!;
    const { updates } = await cmsService.updateSupportTicketStatus(tA, 'in_progress', supEmpA.email);
    expect(updates.status).toBe('in_progress');
    const { message } = await cmsService.sendSupportReply({ ticket: tA, message: 'On it', actorId: SUP_EMP_A, actorEmail: supEmpA.email });
    expect(message.ticket_id).toBe('tck-a');
  });
});

describe('5b. Inquiries: assignment rules', () => {
  const profilesNow = () => crmStore.loadLocalDb().profiles;
  const inq = (id: string) => loadCmsDb().inquiries.find((i) => i.id === id)!;

  it('Support Team Lead CAN assign within Support; assignee gains it, previous holder loses it', async () => {
    actAs(supTL);
    const u = await cmsService.assignInquiry(inq('inq-a'), { target: supEmpB, profiles: profilesNow() }, supTL);
    expect(u.assigned_to).toBe(SUP_EMP_B);
    expect(u.status).toBe('assigned');
    expect(u.transfer_reason).toBeUndefined();
    expect(ids(await cmsService.listInquiries(supEmpB))).toEqual(['inq-a', 'inq-b']);
    expect(await cmsService.listInquiries(supEmpA)).toEqual([]);
  });

  it('Support Team Lead CAN transfer to the Sales Team Lead only with a reason; Sales TL then sees it', async () => {
    actAs(supTL);
    await expect(
      cmsService.assignInquiry(inq('inq-test-1'), { target: salesTL, profiles: profilesNow() }, supTL),
    ).rejects.toThrow(/VALIDATION: A reason is required/);
    await expect(
      cmsService.assignInquiry(inq('inq-test-1'), { target: salesTL, reason: 'x'.repeat(501), profiles: profilesNow() }, supTL),
    ).rejects.toThrow(/VALIDATION/);
    const u = await cmsService.assignInquiry(
      inq('inq-test-1'),
      { target: salesTL, reason: 'Pricing question', profiles: profilesNow() },
      supTL,
    );
    expect(u).toMatchObject({
      assigned_to: TEST_USERS.SALES_RAMESH,
      transfer_reason: 'Pricing question',
      transferred_by: TEST_USERS.OPS_NITESH,
      transferred_from_department: 'support',
    });
    actAs(salesTL);
    expect(ids(await cmsService.listInquiries(salesTL, { profiles: profilesNow() }))).toEqual(['inq-sales', 'inq-test-1', 'inq-test-2']);
  });

  it('Sales Team Lead gets new inquiries and consultations and hands them to a Sales employee', async () => {
    actAs(salesTL);
    const fresh = (await cmsService.listInquiries(salesTL, { profiles: profilesNow() })).find((i) => i.id === 'inq-test-2')!;
    expect(fresh.assigned_to ?? null).toBeNull();
    await cmsService.assignInquiry(fresh, { target: salesEmp, profiles: profilesNow() }, salesTL);
    expect(ids(await cmsService.listConsultations(salesTL))).toContain('con-u');
    await cmsService.assignConsultation('con-u', { assignedTo: salesEmp.id, assignedEmail: salesEmp.email }, salesTL);
    await expect(cmsService.assignConsultation('con-u', { assignedTo: hrTL.id }, salesTL)).rejects.toThrow(/FORBIDDEN/);
    await expect(cmsService.deleteConsultation('con-u', salesTL)).rejects.toThrow(/FORBIDDEN/);
    actAs(salesEmp);
    expect(ids(await cmsService.listInquiries(salesEmp))).toContain('inq-test-2');
    expect(ids(await cmsService.listConsultations(salesEmp))).toEqual(['con-u']);
  });

  it('Support Team Lead CANNOT assign to a Sales employee, an HR TL, or an inactive user', async () => {
    actAs(supTL);
    await expect(
      cmsService.assignInquiry(inq('inq-a'), { target: salesEmp, reason: 'x', profiles: profilesNow() }, supTL),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(
      cmsService.assignInquiry(inq('inq-a'), { target: hrTL, reason: 'x', profiles: profilesNow() }, supTL),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(
      cmsService.assignInquiry(inq('inq-a'), { target: supTLInactive, profiles: profilesNow() }, supTL),
    ).rejects.toThrow(/VALIDATION/);
  });

  it('Support Team Lead CAN unassign (holds inquiry.manage)', async () => {
    actAs(supTL);
    const u = await cmsService.assignInquiry(inq('inq-a'), { target: null, profiles: profilesNow() }, supTL);
    expect(u).toMatchObject({ assigned_to: null, status: 'new' });
  });

  it('Support Employee CANNOT assign, reassign, transfer or unassign inquiries', async () => {
    actAs(supEmpA);
    for (const target of [supEmpB, supEmpA, salesTL, null]) {
      await expect(
        cmsService.assignInquiry(inq('inq-a'), { target, reason: 'r', profiles: profilesNow() }, supEmpA),
      ).rejects.toThrow(/FORBIDDEN/);
    }
    await expect(cmsService.updateInquiry('inq-a', { assigned_to: SUP_EMP_B }, supEmpA)).rejects.toThrow(/FORBIDDEN/);
  });

  it('Sales Team Lead CANNOT reassign an inquiry held by Support', async () => {
    actAs(salesTL);
    await expect(
      cmsService.assignInquiry(inq('inq-a'), { target: salesEmp, profiles: profilesNow() }, salesTL),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('negative: inactive Support TL and Marketing TL CANNOT assign inquiries', async () => {
    await expect(
      cmsService.assignInquiry(inq('inq-a'), { target: supEmpB, profiles: profilesNow() }, supTLInactive),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(
      cmsService.assignInquiry(inq('inq-a'), { target: mktTL, profiles: profilesNow() }, mktTL),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('Support Employee CAN update status of their own inquiry', async () => {
    actAs(supEmpA);
    await cmsService.updateInquiry('inq-a', { status: 'in_progress' }, supEmpA);
    expect(inq('inq-a').status).toBe('in_progress');
  });

  // BUG: updateInquiry only guards assignment fields; status changes on any
  // inquiry are accepted from any caller (bridge does check ownership).
  it("Support Employee CANNOT change status of another employee's inquiry", async () => {
    actAs(supEmpA);
    await expect(cmsService.updateInquiry('inq-b', { status: 'resolved' }, supEmpA)).rejects.toThrow(/FORBIDDEN/);
  });

  it('delete: Support Employee CANNOT, Support Team Lead CAN', async () => {
    actAs(supEmpA);
    await expect(cmsService.deleteInquiry('inq-a', supEmpA)).rejects.toThrow(/FORBIDDEN/);
    actAs(supTL);
    await cmsService.deleteInquiry('inq-test-2', supTL);
    expect(loadCmsDb().inquiries.some((i) => i.id === 'inq-test-2')).toBe(false);
  });

  // BUG: assertNotEmployeeDelete checks the raw `org_role === 'employee'`, so a
  // legacy ops user (no org_role) is treated as able to delete; it also skips
  // department and status, so Marketing TL / inactive TL can delete.
  it('legacy ops employee CANNOT delete inquiries', async () => {
    actAs(legacyOps);
    await expect(cmsService.deleteInquiry('inq-test-2', legacyOps)).rejects.toThrow(/FORBIDDEN/);
  });

  it('Marketing TL / inactive Support TL CANNOT delete support records', async () => {
    actAs(mktTL);
    await expect(cmsService.deleteInquiry('inq-test-2', mktTL)).rejects.toThrow(/FORBIDDEN/);
    await expect(cmsService.deleteConsultation('con-u', mktTL)).rejects.toThrow(/FORBIDDEN/);
    await expect(cmsService.deleteProductQuery('pq-u', supTLInactive)).rejects.toThrow(/FORBIDDEN|ACCOUNT_DEACTIVATED/);
  });
});

describe('5c. Consultations + product queries: writes', () => {
  it('Support Team Lead CAN assign consultations and product queries to Support Employees', async () => {
    actAs(supTL);
    await cmsService.assignConsultation('con-u', { assignedTo: SUP_EMP_A, assignedEmail: supEmpA.email }, supTL);
    await cmsService.assignProductQuery('pq-u', { assignedTo: SUP_EMP_A, assignedEmail: supEmpA.email }, supTL);
    actAs(supEmpA);
    expect(ids(await cmsService.listConsultations(supEmpA))).toEqual(['con-a', 'con-u']);
    expect(ids(await cmsService.listProductQueries(supEmpA))).toEqual(['pq-a', 'pq-u']);
  });

  it('Support Employee CANNOT assign or delete consultations / product queries', async () => {
    actAs(supEmpA);
    await expect(cmsService.assignConsultation('con-u', { assignedTo: SUP_EMP_A }, supEmpA)).rejects.toThrow(/FORBIDDEN/);
    await expect(cmsService.assignProductQuery('pq-u', { assignedTo: SUP_EMP_A }, supEmpA)).rejects.toThrow(/FORBIDDEN/);
    await expect(cmsService.deleteConsultation('con-a', supEmpA)).rejects.toThrow(/FORBIDDEN/);
    await expect(cmsService.deleteProductQuery('pq-a', supEmpA)).rejects.toThrow(/FORBIDDEN/);
  });

  it('Support Employee CAN update status of own consultation / product query', async () => {
    actAs(supEmpA);
    await cmsService.updateConsultationStatus('con-a', 'contacted', supEmpA);
    await cmsService.updateProductQueryStatus('pq-a', 'answered', supEmpA);
    const db = loadCmsDb();
    expect(db.consultations.find((c) => c.id === 'con-a')!.status).toBe('contacted');
    expect(db.productQueries.find((q) => q.id === 'pq-a')!.status).toBe('answered');
  });

  // BUG: updateConsultationStatus / updateProductQueryStatus have no guard.
  it('Support Employee CANNOT change status of consultations / queries not assigned to them', async () => {
    actAs(supEmpA);
    await expect(cmsService.updateConsultationStatus('con-b', 'canceled', supEmpA)).rejects.toThrow(/FORBIDDEN/);
    await expect(cmsService.updateProductQueryStatus('pq-b', 'closed', supEmpA)).rejects.toThrow(/FORBIDDEN/);
  });

  it('HR Team Lead CANNOT assign consultations / product queries', async () => {
    actAs(hrTL);
    await expect(cmsService.assignConsultation('con-u', { assignedTo: hrTL.id }, hrTL)).rejects.toThrow(/FORBIDDEN/);
    await expect(cmsService.assignProductQuery('pq-u', { assignedTo: hrTL.id }, hrTL)).rejects.toThrow(/FORBIDDEN/);
  });
});

describe('5d. Delivery handoffs (ops handoffs from Sales): writes', () => {
  it('Sales hands off a client to ops; Support TL sees it and assigns it to a Support Employee', async () => {
    actAs(salesEmp);
    const created = await crmStore.createHandoffTask({
      client_id: 'cli-101',
      client_name: 'Nabin Shrestha',
      company_name: 'Test Alpha FinTech',
      value_npr: 300000,
      business_line: 'Digo Solution',
      department: 'ops',
      task_type: 'aws_account_setup',
      title: 'QA ops handoff',
      description: 'From Sales',
      status: 'pending',
      assigned_to: null,
      assigned_name: null,
      due_date: todayStr,
    } as Omit<HandoffTask, 'id' | 'created_at' | 'updated_at'>);
    // Sales can't work the ops queue itself.
    await expect(crmStore.updateHandoffTask(created.id, { status: 'completed' })).rejects.toThrow(/FORBIDDEN/);
    actAs(supTL);
    expect((await crmStore.getHandoffTasks()).map((t) => t.id)).toContain(created.id);
    const assigned = await crmStore.assignHandoffTask(created.id, SUP_EMP_A);
    expect(assigned.assigned_to).toBe(SUP_EMP_A);
    actAs(supEmpB);
    expect(await crmStore.getHandoffTaskById(created.id)).toBeNull();
    actAs(supEmpA);
    const done = await crmStore.updateHandoffTask(created.id, { status: 'completed', notes: 'Provisioned' });
    expect(done.status).toBe('completed');
    expect(done.completed_at).toBeTruthy();
  });

  it('Support Employee CAN update own / unassigned ops tasks', async () => {
    actAs(supEmpA);
    expect((await crmStore.updateHandoffTask('ht-ops-a', { status: 'in_progress' })).status).toBe('in_progress');
    expect((await crmStore.updateHandoffTask('ht-ops-u', { notes: 'picked up' })).notes).toBe('picked up');
  });

  it("Support Employee CANNOT update others' or Finance tasks, assign, or create handoffs", async () => {
    actAs(supEmpA);
    await expect(crmStore.updateHandoffTask('ht-ops-b', { status: 'completed' })).rejects.toThrow(/not found/);
    await expect(crmStore.updateHandoffTask('ht-102', { payment_status: 'paid' })).rejects.toThrow(/not found/);
    await expect(crmStore.assignHandoffTask('ht-ops-u', SUP_EMP_A)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.updateHandoffTask('ht-ops-a', { assigned_to: SUP_EMP_B })).rejects.toThrow(/FORBIDDEN/);
    await expect(
      crmStore.createHandoffTask({ ...handoff('x', 'ops', null), client_id: 'cli-101' } as never),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('Support Team Lead CANNOT assign outside Support, to inactive users, or touch the accounts queue', async () => {
    actAs(supTL);
    await expect(crmStore.assignHandoffTask('ht-ops-u', TEST_USERS.SALES_SITA)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.assignHandoffTask('ht-ops-u', SUP_TL_INACTIVE)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.assignHandoffTask('ht-102', SUP_EMP_A)).rejects.toThrow(/not found/);
    await expect(crmStore.updateHandoffTask('ht-acc-x', { payment_status: 'paid' })).rejects.toThrow(/not found/);
    expect((await crmStore.assignHandoffTask('ht-ops-b', SUP_EMP_A)).assigned_to).toBe(SUP_EMP_A);
  });

  it('negative: legacy ops employee CANNOT assign; inactive TL CANNOT do anything', async () => {
    actAs(legacyOps);
    await expect(crmStore.assignHandoffTask('ht-ops-u', LEGACY_OPS)).rejects.toThrow(/FORBIDDEN/);
    actAs(supTLInactive);
    await expect(crmStore.assignHandoffTask('ht-ops-u', SUP_EMP_A)).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
    await expect(crmStore.updateHandoffTask('ht-ops-u', { status: 'completed' })).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
  });
});

describe('5e. Writes into other departments', () => {
  for (const [label, who] of [
    ['Support Employee', supEmpA],
    ['Support Team Lead', supTL],
  ] as const) {
    it(`${label} CANNOT create/update Sales leads or HR/admin records`, async () => {
      actAs(who);
      await expect(
        crmStore.createLead({
          name: 'Support Lead Attempt',
          company_name: 'X',
          phone: '+977-9800001111',
          email: 'x@x.np',
          city: 'Kathmandu',
          source: 'website',
          interests: ['AWS resale/billing'],
        }),
      ).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.updateLead('lead-001', { status: 'contacted' })).rejects.toThrow(/FORBIDDEN|not found/i);
      await expect(crmStore.deleteLead('lead-001')).rejects.toThrow(/FORBIDDEN|not found/i);
      await expect(crmStore.convertLead('lead-001')).rejects.toThrow(/FORBIDDEN|not found/i);
      await expect(
        crmStore.setUserActiveStatus(TEST_USERS.SALES_SITA, false),
      ).rejects.toThrow(/FORBIDDEN|Administrator/i);
      const billing = createBillingClient(who);
      await expect(
        billing.create({
          partner_id: 'p',
          partner: { company_name: 'P' } as never,
          idempotency_key: `k-${who.id}`,
          billing_type: 'one_time' as never,
          service_description: 'x',
          quantity: 1,
          unit_price: 1,
          discount_type: 'none' as never,
          discount_rate: 0,
          billing_start_date: todayStr,
          billing_due_date: todayStr,
          notes: '',
        }),
      ).rejects.toMatchObject({ status: 403 });
    });
  }
});

// ===========================================================================
// 6. Backend enforcement
// ===========================================================================
describe('6. Backend: CMS bridge row filter (server/cmsBridge.ts)', () => {
  const bridge = (p: Profile): BridgeActorContext => ({
    id: p.id,
    email: p.email,
    fullName: p.full_name,
    departmentCode: resolveDepartmentCode(p),
    orgRole: resolveOrgRole(p),
    status: p.status,
  });
  const rows = () => [
    { id: 't1', assigned_to: SUP_EMP_A },
    { id: 't2', assigned_admin_email: supEmpB.email },
    { id: 't3' },
  ];

  it('Support Employee: only assigned rows; legacy ops behaves the same', () => {
    for (const t of ['support_tickets', 'inquiries', 'consultations', 'product_queries']) {
      expect(filterRowsForActor(t, rows(), bridge(supEmpA)).map((r) => r.id), t).toEqual(['t1']);
      expect(filterRowsForActor(t, rows(), bridge(legacyOps)).map((r) => r.id), t).toEqual([]);
    }
    expect(filterRowsForActor('support_ticket_messages', [{ id: 'm1', ticket_id: 't1' }, { id: 'm2', ticket_id: 't2' }], bridge(supEmpA), new Set(['t1'])).map((r) => r.id)).toEqual(['m1']);
  });

  it('Support Team Lead: every support row; nothing from Finance/HR/Marketing tables', () => {
    for (const t of ['support_tickets', 'inquiries', 'consultations', 'product_queries']) {
      expect(filterRowsForActor(t, rows(), bridge(supTL))).toHaveLength(3);
    }
    for (const t of ['partner_billing', 'admin_settings', 'career_applications', 'blogs']) {
      expect(filterRowsForActor(t, rows(), bridge(supTL)), t).toEqual([]);
    }
  });

  it('Other-department Team Leads get no tickets/consultations/queries; writes are department-scoped', () => {
    for (const other of [mktTL, hrTL, salesTL]) {
      for (const t of ['support_tickets', 'consultations', 'product_queries']) {
        const allowed = t === 'consultations' && other === salesTL;
        expect(filterRowsForActor(t, rows(), bridge(other)), `${other.email} ${t}`).toEqual(allowed ? rows() : []);
      }
    }
    expect(employeeCanWriteTable('support_tickets', bridge(supEmpA))).toBe(true);
    expect(employeeCanWriteTable('partner_billing', bridge(supEmpA))).toBe(false);
    expect(employeeCanWriteTable('support_tickets', bridge(salesEmp))).toBe(false);
    expect(employeeCanWriteTable('consultations', bridge(salesEmp))).toBe(true); // rows assigned to them
    expect(employeeCanWriteTable('product_queries', bridge(salesEmp))).toBe(false);
  });
});

describe('6b. Backend: RLS policies (static review of supabase/migrations)', () => {
  const MIG_DIR = resolve(__dirname, '../../../supabase/migrations');
  const sql = readdirSync(MIG_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => readFileSync(resolve(MIG_DIR, f), 'utf8'))
    .join('\n');
  const files = readdirSync(MIG_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((f) => readFileSync(resolve(MIG_DIR, f), 'utf8'));
  /** CREATE POLICY bodies for a table in the newest migration that (re)defines them. */
  function lastPolicies(table: string): string[] {
    const re = new RegExp(`CREATE POLICY\\s+\\w+\\s+ON\\s+public\\.${table}\\b[\\s\\S]*?;`, 'gi');
    for (const file of [...files].reverse()) {
      const found = file.match(re);
      if (found && found.length > 0) return found;
    }
    return sql.match(re) ?? [];
  }

  it('inquiries keep the Team Lead transfer rule (reason required) at the database', () => {
    const update = lastPolicies('inquiries').filter((p) => /FOR UPDATE/i.test(p)).pop()!;
    expect(update).toMatch(/is_inquiry_team_lead\(assigned_to\)/);
    expect(update).toMatch(/transfer_reason/);
  });

  // BUG (DB): ticket.manage / inquiry.manage / consultation.manage /
  // product_query.manage are department grants, so every Support EMPLOYEE
  // passes these policies for ALL rows (select/update/delete). The UI, the
  // local service and the bridge restrict employees to assigned rows and deny
  // employee deletes; the database does not.
  it('RLS scopes Support Employees to assigned rows on support tables', () => {
    for (const table of ['support_tickets', 'consultations', 'product_queries', 'inquiries']) {
      const policies = lastPolicies(table).filter((p) => !/TO anon/i.test(p) && !/FOR INSERT/i.test(p));
      expect(policies.length, table).toBeGreaterThan(0);
      for (const p of policies) {
        expect(p, table).toMatch(/assigned_to\s*=\s*auth\.uid\(\)|current_org_role\(\)|support_row_is_mine_or_lead\(|support_is_lead\(\)/);
      }
    }
  });
});
