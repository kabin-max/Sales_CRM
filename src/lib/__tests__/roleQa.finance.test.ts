/**
 * Role QA: Finance Team Lead + Finance Employee.
 *
 * Paired can / cannot tests, layer by layer:
 *   1. permission set      (resolvePermissions / resolveOrgRole / canViewDepartmentRecords)
 *   2. visible nav         (getVisibleNavItems)
 *   3. route guard         (full <App/> render with a mocked session)
 *   4. service reads       (crmService data isolation)
 *   5. service writes      (crmService create / update / delete / assign)
 *   6. backend enforcement (partner-billing BillingCore over the memory transport,
 *                           HRMS payroll over the memory transport)
 *
 * Negative cases: a Sales employee (other department) and an inactive /
 * deactivated Finance user.
 *
 * Known access bugs are kept as `it.fails` with a comment pointing at the code.
 * Synthetic data only; nothing here talks to a remote Supabase project.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HandoffTask, Profile, UserStatus } from '@/types/crm';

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
import {
  ALL_PERMISSION_CODES,
  PERMISSIONS,
  canViewDepartmentRecords,
  resolveOrgRole,
  resolvePermissions,
} from '@/lib/rbac/permissions';
import { getVisibleNavItems } from '@/lib/rbac/navConfig';
import { __setBillingTransportForTests, createBillingClient } from '@/lib/partnerBilling/client';
import { MemoryBillingRepo } from '../../../supabase-crm/supabase/functions/_shared/billing/memoryRepo.ts';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { MemoryMailer } from '../../../supabase/functions/_shared/hrms/mailer';
import type { DirectoryProfile } from '../../../supabase/functions/_shared/hrms/types';
import { __setHrActorForTests, __setHrTransportForTests, memoryFileStore } from '../hrms/client';
import { hrApi } from '../hrms/api';
import { seedCmsTestState, seedCrmTestState, TEST_USERS } from './testFixtures';

// ---------------------------------------------------------------------------
// Actors
// ---------------------------------------------------------------------------

const FIN_LEAD_ID = TEST_USERS.ACCOUNTS_SARITA;
const FIN_EMP_ID = 'f1111111-1111-4111-8111-111111111111';
const FIN_EMP2_ID = 'f2222222-2222-4222-8222-222222222222';
const FIN_INACTIVE_ID = 'f3333333-3333-4333-8333-333333333333';
const SALES_EMP_ID = TEST_USERS.SALES_SITA;
const SALES_EMP2_ID = TEST_USERS.SALES_BIKASH;
const SUPPORT_EMP_ID = TEST_USERS.OPS_NITESH;
const HR_LEAD_ID = TEST_USERS.HR_PRAKASH;
const ADMIN_ID = TEST_USERS.ADMIN_AARAV;

const SESSION_KEY = 'digo_sales_crm_active_user_v1';
const nowIso = new Date().toISOString();
/** The task asks for an `inactive` user; the CRM type only knows 'deactivated', so both are covered. */
const INACTIVE = 'inactive' as unknown as UserStatus;

let finLead: Profile;
let finEmp: Profile;
let finEmp2: Profile;
let finInactive: Profile;
let salesEmp: Profile;
let supportEmp: Profile;
let hrLead: Profile;
let admin: Profile;

const mkProfile = (id: string, email: string, name: string, dept: Profile['department_code'], orgRole: Profile['org_role'], status: UserStatus = 'active'): Profile => ({
  id,
  email,
  full_name: name,
  role: dept as Profile['role'],
  department_code: dept,
  org_role: orgRole,
  status,
  created_at: nowIso,
  updated_at: nowIso,
});

function actAs(profile: Profile) {
  window.localStorage.setItem(SESSION_KEY, profile.id);
  setAuthenticatedActorProfile(profile);
  authState.profile = profile;
}

const pathsFor = (p: Profile) =>
  getVisibleNavItems(resolvePermissions(p), { isAdmin: resolveOrgRole(p) === 'admin', orgRole: resolveOrgRole(p) }).map((n) => n.path);

// ---------------------------------------------------------------------------
// Seed
// ---------------------------------------------------------------------------

async function seed() {
  window.localStorage.clear();
  await seedCrmTestState();
  const db = crmStore.loadLocalDb();
  const set = (id: string, patch: Partial<Profile>) => {
    const p = db.profiles.find((x) => x.id === id)!;
    Object.assign(p, patch);
    return p;
  };
  admin = set(ADMIN_ID, { department_code: 'admin', org_role: 'admin' });
  finLead = set(FIN_LEAD_ID, { role: 'finance' as Profile['role'], department_code: 'finance', org_role: 'team_lead' });
  salesEmp = set(SALES_EMP_ID, { department_code: 'sales', org_role: 'employee' });
  set(SALES_EMP2_ID, { department_code: 'sales', org_role: 'employee' });
  set(TEST_USERS.SALES_RAMESH, { department_code: 'sales', org_role: 'team_lead' });
  supportEmp = set(SUPPORT_EMP_ID, { role: 'support' as Profile['role'], department_code: 'support', org_role: 'employee' });
  hrLead = set(HR_LEAD_ID, { department_code: 'hr', org_role: 'team_lead' });
  set(TEST_USERS.MARKETING_AAYUSHA, { department_code: 'marketing', org_role: 'employee' });

  finEmp = mkProfile(FIN_EMP_ID, 'fin.emp@digosolution.com', 'Fin Employee One', 'finance', 'employee');
  finEmp2 = mkProfile(FIN_EMP2_ID, 'fin.emp2@digosolution.com', 'Fin Employee Two', 'finance', 'employee');
  finInactive = mkProfile(FIN_INACTIVE_ID, 'fin.gone@digosolution.com', 'Fin Former', 'finance', 'employee', INACTIVE);
  db.profiles.push(finEmp, finEmp2, finInactive);

  const base = {
    client_name: 'Suman Maharjan',
    company_name: 'Test Beta Logistics',
    value_npr: 180000,
    business_line: 'Digo Solution' as const,
    department: 'accounts' as const,
    task_type: 'invoice_issuance' as HandoffTask['task_type'],
    status: 'pending' as const,
    due_date: nowIso.slice(0, 10),
    payment_status: 'unbilled' as const,
    created_at: nowIso,
    updated_at: nowIso,
  };
  db.handoffTasks.push(
    {
      ...base,
      id: 'ht-fin-emp2',
      client_id: 'cli-102',
      title: 'Invoice Beta (Fin Emp 2)',
      description: 'Assigned to the other finance employee',
      assigned_to: FIN_EMP2_ID,
      assigned_name: 'Fin Employee Two',
      aws_account_id: '222222222222',
    },
    {
      ...base,
      id: 'ht-unassigned',
      client_id: 'cli-102',
      title: 'Invoice Beta (unassigned)',
      description: 'Unassigned finance queue item',
      assigned_to: null,
      assigned_name: null,
    },
  );
  crmStore.saveLocalDb(db);
  // seedCrmTestState left the admin as actor; reset.
  setAuthenticatedActorProfile(null);
  authState.profile = null;
}

// ---------------------------------------------------------------------------
// 1. Permission set
// ---------------------------------------------------------------------------

describe('Finance QA / 1. permission set', () => {
  beforeEach(seed);

  it('Finance Team Lead: can hold finance + team-lead permissions', () => {
    const p = resolvePermissions(finLead);
    expect(resolveOrgRole(finLead)).toBe('team_lead');
    for (const code of [
      PERMISSIONS.INVOICE_MANAGE,
      PERMISSIONS.QUOTATION_VIEW,
      PERMISSIONS.CLIENT_VIEW_ALL,
      PERMISSIONS.INVOICE_FOLLOWUP_MANAGE,
      PERMISSIONS.PAYROLL_RUN,
      PERMISSIONS.TARGET_MANAGE,
      PERMISSIONS.LEAVE_COMMENT,
      PERMISSIONS.LEAVE_APPLY,
      PERMISSIONS.SALARY_VIEW_OWN,
    ]) {
      expect(p.has(code), code).toBe(true);
    }
    expect(canViewDepartmentRecords(finLead, 'finance')).toBe(true);
  });

  it('Finance Team Lead: cannot hold Sales, HR, Admin or approval permissions', () => {
    const p = resolvePermissions(finLead);
    for (const code of [
      PERMISSIONS.LEAD_MANAGE,
      PERMISSIONS.QUOTATION_MANAGE,
      PERMISSIONS.PARTNER_ONBOARDING_MANAGE,
      PERMISSIONS.EMPLOYEE_EDIT_HR,
      PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY,
      PERMISSIONS.LEAVE_APPROVE,
      PERMISSIONS.SALARY_MANAGE,
      PERMISSIONS.EMPLOYEE_MANAGE,
      PERMISSIONS.PERMISSION_MANAGE,
      PERMISSIONS.AUDIT_VIEW,
      PERMISSIONS.TICKET_MANAGE,
      PERMISSIONS.INQUIRY_MANAGE,
    ]) {
      expect(p.has(code), code).toBe(false);
    }
    expect(canViewDepartmentRecords(finLead, 'sales')).toBe(false);
    expect(canViewDepartmentRecords(finLead, 'hr')).toBe(false);
    // Finance Team Lead approves payroll for payment (HRMS isFinanceApprover, migration 034).
    expect(p.has(PERMISSIONS.PAYROLL_APPROVE)).toBe(true);
  });

  it('Finance Employee: can manage invoices, follow-ups and run payroll (self-service included)', () => {
    const p = resolvePermissions(finEmp);
    expect(resolveOrgRole(finEmp)).toBe('employee');
    for (const code of [
      PERMISSIONS.INVOICE_MANAGE,
      PERMISSIONS.QUOTATION_VIEW,
      PERMISSIONS.INVOICE_FOLLOWUP_MANAGE,
      PERMISSIONS.PAYROLL_RUN,
      PERMISSIONS.LEAVE_APPLY,
      PERMISSIONS.REQUEST_CREATE,
      PERMISSIONS.SALARY_VIEW_OWN,
      PERMISSIONS.PROFILE_VIEW_OWN,
    ]) {
      expect(p.has(code), code).toBe(true);
    }
  });

  it('Finance Employee: cannot view all clients, manage targets, comment/approve leave or approve payroll', () => {
    const p = resolvePermissions(finEmp);
    for (const code of [
      PERMISSIONS.CLIENT_VIEW_ALL,
      PERMISSIONS.TARGET_MANAGE,
      PERMISSIONS.LEAVE_COMMENT,
      PERMISSIONS.LEAVE_APPROVE,
      PERMISSIONS.PAYROLL_APPROVE,
      PERMISSIONS.LEAD_MANAGE,
      PERMISSIONS.EMPLOYEE_EDIT_HR,
      PERMISSIONS.SALARY_MANAGE,
    ]) {
      expect(p.has(code), code).toBe(false);
    }
    expect(canViewDepartmentRecords(finEmp, 'finance')).toBe(false);
  });

  it('Negative: inactive / deactivated finance users and other departments get nothing finance', () => {
    expect(resolvePermissions(finInactive).size).toBe(0);
    expect(resolvePermissions({ ...finLead, status: 'deactivated' }).size).toBe(0);
    expect(canViewDepartmentRecords({ ...finLead, status: 'deactivated' }, 'finance')).toBe(false);
    const sales = resolvePermissions(salesEmp);
    expect(sales.has(PERMISSIONS.INVOICE_MANAGE)).toBe(false);
    expect(sales.has(PERMISSIONS.PAYROLL_RUN)).toBe(false);
    expect(sales.has(PERMISSIONS.INVOICE_VIEW_OWN_CLIENTS)).toBe(true);
    // Admin keeps every code (sanity)
    expect(resolvePermissions(admin).size).toBe(ALL_PERMISSION_CODES.length);
  });
});

// ---------------------------------------------------------------------------
// 2. Visible nav
// ---------------------------------------------------------------------------

describe('Finance QA / 2. sidebar navigation', () => {
  beforeEach(seed);

  const FINANCE_PATHS = ['/finance', '/handoff', '/finance/billing', '/finance/aws-cleaner', '/hr/payroll'];
  const SELF_PATHS = ['/overview', '/me/leave', '/me/attendance', '/me/payslips'];
  const NEVER_FOR_FINANCE = [
    '/dashboard', '/leads/pipeline', '/follow-ups', '/daily-progress', '/sales/partner-onboarding',
    '/hr', '/hr/directory', '/hr/leave', '/hr/recruitment', '/hr/attendance', '/hr/performance', '/hr/analytics',
    '/marketing', '/support', '/support/tickets', '/support/inquiries',
    '/admin', '/admin/team', '/admin/audit-security', '/admin/finance/billing',
  ];

  it('Finance Team Lead: sees finance, payroll, team and self-service items', () => {
    const paths = pathsFor(finLead);
    for (const p of [...FINANCE_PATHS, ...SELF_PATHS, '/clients', '/team', '/team/handover', '/hr/recruitment/interviews']) {
      expect(paths, p).toContain(p);
    }
  });

  it('Finance Team Lead: does not see Sales, HR, Support, Marketing or Admin items', () => {
    const paths = pathsFor(finLead);
    for (const p of NEVER_FOR_FINANCE) expect(paths, p).not.toContain(p);
  });

  it('Finance Employee: sees finance, payroll and self-service items', () => {
    const paths = pathsFor(finEmp);
    for (const p of [...FINANCE_PATHS, ...SELF_PATHS]) expect(paths, p).toContain(p);
  });

  it('Finance Employee: does not see Clients, Team, Handover, Interviews or other departments', () => {
    const paths = pathsFor(finEmp);
    for (const p of [...NEVER_FOR_FINANCE, '/clients', '/team', '/team/handover', '/hr/recruitment/interviews']) {
      expect(paths, p).not.toContain(p);
    }
  });

  it('Negative: Sales employee sees no finance items; inactive finance user sees only permission-free items', () => {
    const sales = pathsFor(salesEmp);
    for (const p of ['/finance', '/handoff', '/finance/billing', '/finance/aws-cleaner', '/hr/payroll']) {
      expect(sales, p).not.toContain(p);
    }
    const inactive = pathsFor(finInactive);
    for (const p of [...FINANCE_PATHS, '/me/leave', '/me/payslips']) expect(inactive, p).not.toContain(p);
  });
});

// ---------------------------------------------------------------------------
// 3. Route guards (full App render)
// ---------------------------------------------------------------------------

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

describe('Finance QA / 3. route guards', () => {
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

  beforeEach(async () => {
    await seed();
    seedCmsTestState();
    __setHrTransportForTests('memory', { repo: new MemoryHrRepo(), mailer: new MemoryMailer(), files: memoryFileStore() });
  });

  afterEach(() => {
    setAuthenticatedActorProfile(null);
    authState.profile = null;
    __setHrActorForTests(null);
    __setHrTransportForTests(null);
  });

  const ALLOWED_BOTH = ['/finance', '/handoff', '/finance/billing', '/finance/aws-cleaner', '/hr/payroll', '/me/leave', '/me/payslips', '/overview'];
  const DENIED_BOTH = ['/dashboard', '/leads/pipeline', '/follow-ups', '/sales/partner-onboarding', '/hr', '/hr/leave', '/hr/directory', '/support/tickets', '/marketing', '/admin/audit-security'];

  async function check(profile: Profile, allowed: string[], denied: string[]) {
    actAs(profile);
    __setHrActorForTests(profile);
    const wrong: string[] = [];
    for (const path of allowed) {
      const r = await renderRoute(path);
      if (r.landed !== path) wrong.push(`expected to open ${path}, landed ${r.landed}`);
    }
    for (const path of denied) {
      const r = await renderRoute(path);
      if (r.landed === path) wrong.push(`expected ${path} to be blocked, but it opened`);
    }
    return wrong;
  }

  it('Finance Team Lead: opens finance/payroll/team routes; blocked from Sales/HR/Support/Admin', async () => {
    expect(await check(finLead, [...ALLOWED_BOTH, '/clients', '/team'], DENIED_BOTH)).toEqual([]);
  }, 120_000);

  it('Finance Employee: opens finance/payroll/self routes; blocked from Clients, Team and other departments', async () => {
    expect(await check(finEmp, ALLOWED_BOTH, [...DENIED_BOTH, '/clients', '/team'])).toEqual([]);
  }, 120_000);

  it('Negative: Sales employee is redirected away from every finance route', async () => {
    expect(await check(salesEmp, [], ['/finance', '/handoff', '/finance/billing', '/finance/aws-cleaner', '/hr/payroll'])).toEqual([]);
  }, 120_000);

  it('Negative: inactive finance user sees the "Account deactivated" screen, never finance content', async () => {
    actAs(finInactive);
    for (const path of ['/finance', '/finance/billing', '/handoff', '/hr/payroll']) {
      const r = await renderRoute(path);
      expect(r.text, path).toContain('Account deactivated');
      expect(r.text, path).not.toMatch(/Invoices & Billing|Billing Handoffs/);
    }
  }, 120_000);
});

// ---------------------------------------------------------------------------
// 4. Service reads (data isolation)
// ---------------------------------------------------------------------------

describe('Finance QA / 4. service reads', () => {
  beforeEach(seed);

  it('Finance Team Lead: sees the whole accounts (billing) handoff queue, nothing from ops', async () => {
    const ids = (await crmService.listHandoffTasks(FIN_LEAD_ID)).map((t) => t.id).sort();
    expect(ids).toEqual(['ht-102', 'ht-fin-emp2', 'ht-unassigned']);
    expect(await crmService.getHandoffTaskById(FIN_LEAD_ID, 'ht-101')).toBeNull();
  });

  it('Finance Employee: sees unassigned + own accounts tasks only; not a colleague\'s, not ops', async () => {
    const ids = (await crmService.listHandoffTasks(FIN_EMP_ID)).map((t) => t.id);
    expect(ids).toEqual(['ht-unassigned']);
    expect(await crmService.getHandoffTaskById(FIN_EMP_ID, 'ht-fin-emp2')).toBeNull();
    expect(await crmService.getHandoffTaskById(FIN_EMP_ID, 'ht-102')).toBeNull();
    expect(await crmService.getHandoffTaskById(FIN_EMP_ID, 'ht-101')).toBeNull();
  });

  it('AWS account scope (cleaner "CRM accounts" tab source): a finance employee only sees AWS ids on tasks they may work', async () => {
    actAs(finEmp);
    const empAws = (await crmStore.getHandoffTasks()).filter((t) => t.aws_account_id || t.task_type === 'aws_account_setup');
    expect(empAws.map((t) => t.aws_account_id)).not.toContain('222222222222');
    actAs(finLead);
    const leadAws = (await crmStore.getHandoffTasks()).filter((t) => t.aws_account_id || t.task_type === 'aws_account_setup');
    expect(leadAws.map((t) => t.aws_account_id)).toContain('222222222222');
    // Ops' AWS account-setup task never reaches finance.
    expect(leadAws.some((t) => t.id === 'ht-101')).toBe(false);
  });

  it('Finance Team Lead: can read all active clients with contacts (client.view_all)', async () => {
    const clients = await crmService.listClients(FIN_LEAD_ID);
    expect(clients.map((c) => c.id).sort()).toEqual(['cli-101', 'cli-102']);
    expect(clients.every((c) => !c.is_contact_hidden)).toBe(true);
  });

  it('Finance (both roles): cannot read Sales leads or Sales activities', async () => {
    for (const id of [FIN_LEAD_ID, FIN_EMP_ID]) {
      expect(await crmService.listLeads(id)).toEqual([]);
      expect(await crmService.listLeads(id, { ownOnly: true })).toEqual([]);
      expect(await crmService.listActivities(id)).toEqual([]);
      expect(await crmService.listActivities(id, { clientId: 'cli-101' })).toEqual([]);
    }
  });

  it('Finance (both roles): cannot read HR email-provisioning queue; leave list is scoped', async () => {
    for (const id of [FIN_LEAD_ID, FIN_EMP_ID]) {
      await expect(crmService.listEmailProvisioningRequests(id)).rejects.toThrow(/FORBIDDEN/);
    }
    // Seed leave for HR, Sales, Finance Employee 2 and the Finance Employee.
    const db = crmStore.loadLocalDb();
    const leave = (id: string, userId: string, dept: string, deptCode: string) => ({
      id, userId, employee: id, dept, deptCode, type: 'Annual Leave', dates: '2026-12-24', startDate: '2026-12-24',
      endDate: '2026-12-24', days: 1, reason: 'Family', status: 'pending' as const, createdAt: nowIso,
    });
    db.workspaceLeaveRequests = [
      leave('lv-hr', HR_LEAD_ID, 'Human Resources', 'hr'),
      leave('lv-sales', SALES_EMP_ID, 'Sales', 'sales'),
      leave('lv-fin2', FIN_EMP2_ID, 'Finance', 'finance'),
      leave('lv-fin1', FIN_EMP_ID, 'Finance', 'finance'),
    ];
    crmStore.saveLocalDb(db);

    actAs(finEmp);
    expect((await crmStore.getWorkspaceLeaveRequests()).map((l) => l.id)).toEqual(['lv-fin1']);
    await expect(crmStore.getWorkspaceLeaveRequests({ userId: FIN_EMP2_ID })).rejects.toThrow(/FORBIDDEN/);

    actAs(finLead);
    expect((await crmStore.getWorkspaceLeaveRequests()).map((l) => l.id).sort()).toEqual(['lv-fin1', 'lv-fin2']);
    await expect(crmStore.getWorkspaceLeaveRequests({ userId: HR_LEAD_ID })).rejects.toThrow(/FORBIDDEN/);
  });

  it('Negative: support employee sees no accounts tasks; sales sees only its own clients\' billing progress', async () => {
    const support = (await crmService.listHandoffTasks(SUPPORT_EMP_ID)).map((t) => t.id);
    expect(support).toEqual(['ht-101']);
    // Sita owns cli-101 only: she sees ht-101/ht-102, never the cli-102 billing tasks.
    const sales = (await crmService.listHandoffTasks(SALES_EMP_ID)).map((t) => t.id).sort();
    expect(sales).toEqual(['ht-101', 'ht-102']);
  });

  it('Negative: inactive finance user is rejected on every read', async () => {
    await expect(crmService.listHandoffTasks(FIN_INACTIVE_ID)).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
    await expect(crmService.listClients(FIN_INACTIVE_ID)).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
    await expect(crmService.listLeads(FIN_INACTIVE_ID)).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
  });
});

// ---------------------------------------------------------------------------
// 5. Service writes
// ---------------------------------------------------------------------------

describe('Finance QA / 5. service writes', () => {
  beforeEach(seed);

  it('Billing handoff from Sales arrives in Finance and only Finance can act on it', async () => {
    // Sales converts a lead -> client; an accounts (billing) task is generated.
    await crmService.updateLead(SALES_EMP_ID, 'lead-001', { status: 'contacted' });
    await crmService.updateLead(SALES_EMP_ID, 'lead-001', { status: 'qualified' });
    const { client } = await crmService.convertLeadToClient(SALES_EMP_ID, 'lead-001', { valueNpr: 200000 });
    const billing = (await crmService.listHandoffTasks(FIN_LEAD_ID, { clientId: client.id, department: 'accounts' }))[0];
    expect(billing).toBeTruthy();
    // Routed to the active Finance Team Lead, never to the inactive finance user.
    expect(billing.assigned_to).toBe(FIN_LEAD_ID);

    // Sales sees its progress but cannot change it.
    expect((await crmService.listHandoffTasks(SALES_EMP_ID)).some((t) => t.id === billing.id)).toBe(true);
    await expect(crmService.updateHandoffTask(SALES_EMP_ID, billing.id, { payment_status: 'paid' })).rejects.toThrow(/FORBIDDEN/);
    // Support cannot even see it.
    await expect(crmService.updateHandoffTask(SUPPORT_EMP_ID, billing.id, { status: 'completed' })).rejects.toThrow(/not found/);

    // Finance TL hands it to a finance employee, who completes it.
    await crmService.assignHandoffTask(FIN_LEAD_ID, billing.id, FIN_EMP_ID);
    const done = await crmService.updateHandoffTask(FIN_EMP_ID, billing.id, {
      invoice_number: 'INV-QA-1',
      payment_status: 'invoiced',
      status: 'completed',
    });
    expect(done.status).toBe('completed');
    expect(done.completed_by).toBe('Fin Employee One');
  });

  it('Finance Team Lead: can assign accounts tasks to active finance members only', async () => {
    const t = await crmService.assignHandoffTask(FIN_LEAD_ID, 'ht-unassigned', FIN_EMP_ID);
    expect(t.assigned_to).toBe(FIN_EMP_ID);
    await expect(crmService.assignHandoffTask(FIN_LEAD_ID, 'ht-unassigned', SALES_EMP_ID)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmService.assignHandoffTask(FIN_LEAD_ID, 'ht-unassigned', SUPPORT_EMP_ID)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmService.assignHandoffTask(FIN_LEAD_ID, 'ht-unassigned', FIN_INACTIVE_ID)).rejects.toThrow(/FORBIDDEN/);
    // Ops queue is not the finance lead's to touch.
    await expect(crmService.updateHandoffTask(FIN_LEAD_ID, 'ht-101', { status: 'completed' })).rejects.toThrow(/not found/);
  });

  it('Finance Employee: can work unassigned/own tasks; cannot assign, nor touch a colleague\'s or ops task', async () => {
    const t = await crmService.updateHandoffTask(FIN_EMP_ID, 'ht-unassigned', { invoice_amount_npr: 203400, payment_status: 'invoiced' });
    expect(t.payment_status).toBe('invoiced');
    await expect(crmService.assignHandoffTask(FIN_EMP_ID, 'ht-unassigned', FIN_EMP_ID)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmService.updateHandoffTask(FIN_EMP_ID, 'ht-unassigned', { assigned_to: FIN_EMP_ID })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmService.updateHandoffTask(FIN_EMP_ID, 'ht-fin-emp2', { payment_status: 'paid' })).rejects.toThrow(/not found/);
    await expect(crmService.updateHandoffTask(FIN_EMP_ID, 'ht-101', { status: 'completed' })).rejects.toThrow(/not found/);
  });

  it('Finance (both roles): cannot create handoff tasks for Sales clients', async () => {
    const payload = {
      client_id: 'cli-101', client_name: 'x', company_name: 'x', value_npr: 1, business_line: 'Digo Solution' as const,
      department: 'accounts' as const, task_type: 'invoice_issuance' as HandoffTask['task_type'], title: 't', description: 'd',
      status: 'pending' as const, due_date: nowIso.slice(0, 10),
    };
    await expect(crmService.createHandoffTask(FIN_LEAD_ID, payload)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmService.createHandoffTask(FIN_EMP_ID, payload)).rejects.toThrow(/FORBIDDEN/);
  });

  it('Finance (both roles): cannot create, edit, convert, reassign or delete Sales leads', async () => {
    for (const id of [FIN_LEAD_ID, FIN_EMP_ID]) {
      await expect(
        crmService.createLead(id, { name: 'X Lead', company_name: 'X Co', phone: '+977-9800000099', source: 'website' } as never),
      ).rejects.toThrow(/FORBIDDEN/);
      await expect(crmService.updateLead(id, 'lead-001', { notes: 'finance edit' })).rejects.toThrow(/FORBIDDEN/);
      await expect(crmService.convertLeadToClient(id, 'lead-002', { valueNpr: 1 })).rejects.toThrow(/FORBIDDEN|not found/i);
      await expect(crmService.softDeleteLead(id, 'lead-001')).rejects.toThrow(/FORBIDDEN/);
      await expect(crmService.reassignLeadOwner(id, 'lead-001', SALES_EMP2_ID)).rejects.toThrow(/FORBIDDEN/);
    }
    const lead = crmStore.loadLocalDb().leads.find((l) => l.id === 'lead-001')!;
    expect(lead.owner_id).toBe(SALES_EMP_ID);
    expect(lead.is_deleted).toBe(false);
  });

  it('Finance (both roles): cannot create, edit, reassign, archive or log activity on Sales clients', async () => {
    for (const id of [FIN_LEAD_ID, FIN_EMP_ID]) {
      await expect(
        crmService.createClient(id, { contact_name: 'New Client', phone: '+977-9811111111', source: 'website' } as never),
      ).rejects.toThrow(/FORBIDDEN/);
      await expect(crmService.updateClient(id, 'cli-101', { notes: 'finance edit' })).rejects.toThrow(/FORBIDDEN/);
      await expect(crmService.reassignClientOwner(id, 'cli-101', SALES_EMP2_ID)).rejects.toThrow(/FORBIDDEN/);
      await expect(crmService.softDeleteClient(id, 'cli-101')).rejects.toThrow(/FORBIDDEN/);
      await expect(
        crmService.scheduleFollowUp(id, { clientId: 'cli-101', type: 'call' as never, notes: 'n', dueAt: nowIso }),
      ).rejects.toThrow(/FORBIDDEN/);
    }
    const c = crmStore.loadLocalDb().clients.find((x) => x.id === 'cli-101')!;
    expect(c.owner_id).toBe(SALES_EMP_ID);
    expect(c.notes).toBe('Test client 1');
  });

  it('Finance (both roles): cannot edit HR records, approve leave, or change employee roles/status', async () => {
    const db = crmStore.loadLocalDb();
    db.workspaceLeaveRequests = [{
      id: 'lv-x', userId: SALES_EMP_ID, employee: 'Sita', dept: 'Sales', deptCode: 'sales', type: 'Annual Leave',
      dates: '2026-12-24', startDate: '2026-12-24', endDate: '2026-12-24', days: 1, reason: 'x', status: 'pending', createdAt: nowIso,
    }];
    crmStore.saveLocalDb(db);
    for (const p of [finLead, finEmp]) {
      actAs(p);
      await expect(crmStore.decideWorkspaceLeaveRequest('lv-x', 'approved')).rejects.toThrow(/FORBIDDEN/);
      await expect(
        crmService.updateEmployeeRoleAndDepartment(p.id, FIN_EMP2_ID, { departmentCode: 'finance', orgRole: 'team_lead' }),
      ).rejects.toThrow(/FORBIDDEN/);
      await expect(crmService.setUserActiveStatus(p.id, FIN_EMP2_ID, false)).rejects.toThrow(/FORBIDDEN/);
    }
    expect(crmStore.loadLocalDb().workspaceLeaveRequests[0].status).toBe('pending');
  });

  it('Finance (both roles): can apply for their own leave (/me/leave)', async () => {
    for (const p of [finLead, finEmp]) {
      actAs(p);
      const r = await crmStore.createWorkspaceLeaveRequest({ startDate: '2026-12-28', endDate: '2026-12-29', reason: 'Year end' });
      expect(r.userId).toBe(p.id);
      expect(r.deptCode).toBe('finance');
    }
  });

  it('Negative: inactive finance user cannot update or assign handoffs', async () => {
    await expect(crmService.updateHandoffTask(FIN_INACTIVE_ID, 'ht-unassigned', { status: 'completed' })).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
    await expect(crmService.assignHandoffTask(FIN_INACTIVE_ID, 'ht-unassigned', FIN_EMP_ID)).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
  });

  // BUG: createHandoffTask spreads the caller's payload verbatim
  // (src/lib/crmStore.ts:6513-6531 (`...payload` at 6528)). A Sales employee can therefore file a
  // billing handoff that is already "completed" and "paid", and route it to a
  // non-Finance assignee, skipping Finance entirely. Status/payment fields are
  // Finance-only (updateHandoffTask rejects Sales), so creation must not set them.
  it('Sales cannot create a billing handoff pre-marked paid/completed or assigned outside Finance', async () => {
    const created = await crmService
      .createHandoffTask(SALES_EMP_ID, {
        client_id: 'cli-101', client_name: 'Nabin', company_name: 'Alpha', value_npr: 300000, business_line: 'Digo Solution',
        department: 'accounts', task_type: 'invoice_issuance', title: 'Self-approved invoice', description: 'x',
        status: 'completed', payment_status: 'paid', assigned_to: HR_LEAD_ID, assigned_name: 'HR', due_date: nowIso.slice(0, 10),
      })
      .catch((e: Error) => e);
    if (created instanceof Error) return; // rejected: correct
    expect(created.status).toBe('pending');
    expect(created.payment_status).not.toBe('paid');
    expect(created.assigned_to === null || created.assigned_to === undefined || created.assigned_to === FIN_LEAD_ID).toBe(true);
  });

  // BUG: Finance Employee lacks client.view_all (EMPLOYEE_RESTRICTED_PERMISSIONS,
  // src/lib/rbac/permissions.ts:244-257), so the sidebar and /clients guard hide
  // all clients, yet listClients treats every Finance user like client.view_all
  // (src/lib/crmStore.ts:2814 `isFinance`, 2827, 2839) and returns every client
  // with phone/email unmasked. The DB agrees with the service, not the permission
  // set: role_scoped_permissions() (supabase/migrations/014:78-87) applies no
  // employee restriction, so has_permission('client.view_all') is true for
  // finance employees and clients_select (006:370-376) returns all rows.
  it('Finance Employee without client.view_all cannot read every client\'s contact details', async () => {
    const clients = await crmService.listClients(FIN_EMP_ID);
    const unmasked = clients.filter((c) => !c.is_contact_hidden && c.owner_id !== FIN_EMP_ID);
    expect(unmasked).toEqual([]);
  });

  // BUG (low): resolvePermissions only strips EMPLOYEE_RESTRICTED_PERMISSIONS when
  // org_role === 'employee' exactly (src/lib/rbac/permissions.ts:288). A legacy
  // finance profile with no org_role resolves as 'employee' (resolveOrgRole) yet
  // keeps client.view_all, so it sees the Clients nav item and passes /clients.
  it('legacy finance profile with no org_role is treated as employee for permissions too', () => {
    const legacy = { ...finEmp, role: 'accounts' as Profile['role'], department_code: undefined, org_role: undefined };
    expect(resolveOrgRole(legacy)).toBe('employee');
    expect(resolvePermissions(legacy).has(PERMISSIONS.CLIENT_VIEW_ALL)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 6a. Partner billing backend (BillingCore through the real browser client)
// ---------------------------------------------------------------------------

const P1 = '11111111-1111-4111-8111-111111111111';
let keySeq = 0;
const bill = (over: Record<string, unknown> = {}) =>
  ({
    partner_id: P1,
    partner: { company_name: 'Test Partner Pvt Ltd', email: 'billing@test-partner.invalid' },
    idempotency_key: `qa-fin-key-${String(++keySeq).padStart(6, '0')}`,
    service_description: `Managed hosting ${keySeq}`,
    billing_type: 'monthly',
    quantity: 2,
    unit_price: 1000,
    discount_type: 'percentage',
    discount_rate: 10,
    billing_start_date: '2026-12-01',
    billing_due_date: '2026-12-31',
    notes: '',
    ...over,
  }) as never;

describe('Finance QA / 6a. partner billing (who can create, edit, approve and see each bill)', () => {
  beforeEach(async () => {
    await seed();
    __setBillingTransportForTests('memory', new MemoryBillingRepo(), () => new Date('2026-12-11T06:15:00Z'));
  });
  afterEach(() => __setBillingTransportForTests(null));

  it('Finance Team Lead: can create, edit any unpaid bill, change status, manage AWS links, see all bills', async () => {
    const lead = createBillingClient(finLead);
    const emp2 = createBillingClient(finEmp2);
    expect((await lead.me()).permissions).toMatchObject({ view: true, create: true, edit_any: true, change_status: true, manage_aws_accounts: true });
    const other = await emp2.create(bill());
    const edited = await lead.update(other.id, { quantity: 5 } as never, other.version);
    expect(edited.quantity).toBe(5);
    const paid = await lead.setStatus(other.id, 'paid', edited.version);
    expect(paid.payment_status).toBe('paid');
    await lead.linkAwsAccount({ aws_account_id: '123456789012', partner_id: P1 });
    expect((await lead.awsAccounts()).map((a) => a.aws_account_id)).toEqual(['123456789012']);
    expect((await lead.unlinkAwsAccount('123456789012')).removed).toBe(true);
    expect((await lead.list()).map((b) => b.id)).toContain(other.id);
  });

  it('Finance Team Lead: cannot edit a paid bill', async () => {
    const lead = createBillingClient(finLead);
    const b = await lead.create(bill());
    const paid = await lead.setStatus(b.id, 'paid', b.version);
    await expect(lead.update(b.id, { quantity: 9 } as never, paid.version)).rejects.toMatchObject({ status: 403 });
  });

  it('Finance Employee: can create and edit own pending bills, view all bills and AWS links', async () => {
    const emp = createBillingClient(finEmp);
    expect((await emp.me()).permissions).toMatchObject({ view: true, create: true, edit_any: false, edit_own_pending: true, change_status: false });
    const mine = await emp.create(bill());
    const edited = await emp.update(mine.id, { quantity: 3 } as never, mine.version);
    expect(edited.quantity).toBe(3);
    const theirs = await createBillingClient(finEmp2).create(bill());
    expect((await emp.list()).map((b) => b.id)).toEqual(expect.arrayContaining([mine.id, theirs.id]));
    expect(await emp.awsAccounts()).toEqual([]);
  });

  it('Finance Employee: cannot edit a colleague\'s bill or approve (change status) any bill', async () => {
    const emp = createBillingClient(finEmp);
    const mine = await emp.create(bill());
    const theirs = await createBillingClient(finEmp2).create(bill());
    await expect(emp.update(theirs.id, { quantity: 3 } as never, theirs.version)).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    await expect(emp.setStatus(mine.id, 'paid', mine.version)).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    await expect(emp.setStatus(theirs.id, 'paid', theirs.version)).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });

  it('Negative: Sales / Support / HR users and inactive finance users get no bills and no AWS accounts', async () => {
    await createBillingClient(finLead).create(bill());
    for (const p of [salesEmp, supportEmp, hrLead, finInactive, { ...finLead, status: 'deactivated' as UserStatus }]) {
      const c = createBillingClient(p);
      expect((await c.me()).permissions.view, p.email).toBe(false);
      await expect(c.list(), p.email).rejects.toMatchObject({ status: 403 });
      await expect(c.awsAccounts(), p.email).rejects.toMatchObject({ status: 403 });
      await expect(c.create(bill()), p.email).rejects.toMatchObject({ status: 403 });
      await expect(c.linkAwsAccount({ aws_account_id: '999999999999', partner_id: P1 }), p.email).rejects.toMatchObject({ status: 403 });
    }
  });
});

// ---------------------------------------------------------------------------
// 6b. HRMS payroll from the Finance side
// ---------------------------------------------------------------------------

describe('Finance QA / 6b. payroll (HRMS backend)', () => {
  let repo: MemoryHrRepo;
  const people: DirectoryProfile[] = [
    { id: ADMIN_ID, email: 'aarav@digosolution.com', full_name: 'Admin', department_code: 'admin', org_role: 'admin', status: 'active', job_title: 'CEO', manager_id: null },
    { id: HR_LEAD_ID, email: 'prakash@digosolution.com', full_name: 'HR Lead', department_code: 'hr', org_role: 'team_lead', status: 'active', job_title: 'HR', manager_id: null },
    { id: FIN_LEAD_ID, email: 'sarita@digosolution.com', full_name: 'Fin Lead', department_code: 'finance', org_role: 'team_lead', status: 'active', job_title: 'Fin', manager_id: null },
    { id: FIN_EMP_ID, email: 'fin.emp@digosolution.com', full_name: 'Fin Emp', department_code: 'finance', org_role: 'employee', status: 'active', job_title: 'Fin', manager_id: FIN_LEAD_ID },
    { id: SALES_EMP_ID, email: 'sita.sharma@digosolution.com', full_name: 'Sita', department_code: 'sales', org_role: 'employee', status: 'active', job_title: 'Sales', manager_id: null },
  ];

  async function verifiedRun(): Promise<string> {
    const run = await repo.insert<{ id: string }>('hr_payroll_runs', {
      run_code: 'PAY-2026-11', year: 2026, month: 11, period_start: '2026-11-01', period_end: '2026-11-30', currency: 'NPR',
      status: 'hr_verified', total_gross: 0, total_deductions: 0, total_employer_ssf: 0, total_net: 0, employee_count: 0,
      config_snapshot: {}, prepared_by: HR_LEAD_ID, verified_by: HR_LEAD_ID, verified_at: nowIso, approved_by: null,
      approved_at: null, paid_by: null, paid_at: null, payment_reference: null, payment_method: null, notes: null,
      created_at: nowIso, updated_at: nowIso,
    });
    return run.id;
  }

  const asHr = (p: Profile) => __setHrActorForTests(p);

  beforeEach(async () => {
    await seed();
    repo = new MemoryHrRepo();
    repo.setDirectory(people);
    __setHrTransportForTests('memory', { repo, mailer: new MemoryMailer(), files: memoryFileStore() });
  });
  afterEach(() => {
    __setHrActorForTests(null);
    __setHrTransportForTests(null);
  });

  it('Finance Team Lead: can view payroll runs and approve an HR-verified run', async () => {
    const runId = await verifiedRun();
    asHr(finLead);
    expect((await hrApi.payrollRuns()).map((r) => r.id)).toContain(runId);
    const out = await hrApi.advancePayrollRun(runId, { action: 'finance_approve' });
    expect(out.run.status).toBe('finance_approved');
  });

  it('Finance (both roles): cannot do HR-only payroll steps or edit HR records', async () => {
    const runId = await verifiedRun();
    for (const p of [finLead, finEmp]) {
      asHr(p);
      await expect(hrApi.generatePayrollRun({ year: 2026, month: 12 })).rejects.toMatchObject({ status: 403 });
      await expect(hrApi.saveSalaryStructure(SALES_EMP_ID, { effective_from: '2026-12-01', basic_salary: 1 })).rejects.toMatchObject({ status: 403 });
      await expect(hrApi.updateEmployee(SALES_EMP_ID, { job_title: 'Changed by finance' })).rejects.toMatchObject({ status: 403 });
      await expect(hrApi.advancePayrollRun(runId, { action: 'cancel' })).rejects.toMatchObject({ status: 403 });
    }
  });

  it('Finance Employee: can read own payslips (/me/payslips)', async () => {
    asHr(finEmp);
    expect(await hrApi.myPayslips()).toEqual([]);
  });

  it('Negative: Sales employee cannot view or approve payroll', async () => {
    const runId = await verifiedRun();
    asHr(salesEmp);
    await expect(hrApi.payrollRuns()).rejects.toMatchObject({ status: 403 });
    await expect(hrApi.advancePayrollRun(runId, { action: 'finance_approve' })).rejects.toMatchObject({ status: 403 });
  });

  // BUG: payroll.approve is admin-only and listed in EMPLOYEE_RESTRICTED_PERMISSIONS
  // (src/lib/rbac/permissions.ts:255; migration 014 seeds it as an 'admin' code),
  // but the HRMS backend treats every Finance department member as an approver:
  // resolveRoles sets isFinance = dept === 'finance' (supabase/functions/_shared/hrms/policy.ts:57)
  // and advancePayrollRun only checks isFinance for finance_approve / mark_paid
  // (supabase/functions/_shared/hrms/payroll.ts:688, 703). A Finance Employee can
  // approve and pay out a whole payroll run.
  it('Finance Employee cannot approve a payroll run (payroll.approve is employee-restricted)', async () => {
    const runId = await verifiedRun();
    asHr(finEmp);
    await expect(hrApi.advancePayrollRun(runId, { action: 'finance_approve' })).rejects.toMatchObject({ status: 403 });
  });
});
