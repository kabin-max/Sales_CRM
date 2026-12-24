/**
 * Role QA: Human Resources (HR Team Lead + HR Employee).
 *
 * Proves what the two HR roles can do and that they cannot do anything else,
 * plus negative cases for a user from another department (Sales Team Lead /
 * Sales Employee / Marketing Employee) and a deactivated HR user.
 *
 * Layers, in order:
 *   1. permission set      resolvePermissions / resolveOrgRole / canViewDepartmentRecords
 *   2. visible nav         getVisibleNavItems
 *   3. route guard         full <App/> render per route
 *   4. service reads       crmStore (leave queue, email requests, handovers)
 *   5. service writes      crmStore (leave decisions, email provisioning, role changes, handover)
 *   6. HRMS backend        in-process `hrms` core (recruitment, leave, payroll, performance, ...)
 *   7. backend (static)    RLS migrations read from disk; nothing runs against Supabase
 *
 * Tests that expose a real access bug are written with the correct expectation
 * and marked `it.fails` with a BUG comment, so the suite stays green while the
 * bug is open and flips red once it is fixed (prompting removal of `.fails`).
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Activity, Profile, WorkspaceLeaveRequest } from '@/types/crm';

const authState: { profile: Profile | null } = { profile: null };

vi.mock('@/context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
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
import { crmStore, setAuthenticatedActorProfile } from '@/lib/crmStore';
import {
  PERMISSIONS,
  canViewDepartmentRecords,
  resolveOrgRole,
  resolvePermissions,
  type PermissionCode,
} from '@/lib/rbac/permissions';
import { getVisibleNavItems } from '@/lib/rbac/navConfig';
import { crmHandover } from '@/lib/handover/crmHandover';
import { manageableEmployees, receiversFor } from '@/lib/handover/handoverService';
import { __setHrActorForTests, __setHrTransportForTests, memoryFileStore } from '@/lib/hrms/client';
import { hrApi } from '@/lib/hrms/api';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { MemoryMailer } from '../../../supabase/functions/_shared/hrms/mailer';
import { resolveRoles } from '../../../supabase/functions/_shared/hrms/policy';
import { clearHrIdentityCaches, lookupActor } from '../../../supabase/functions/_shared/hrms/identity';
import type { DirectoryProfile } from '../../../supabase/functions/_shared/hrms/types';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

// ---------------------------------------------------------------------------
// Personas
// ---------------------------------------------------------------------------

const IDS = {
  ADMIN: TEST_USERS.ADMIN_AARAV,
  HR_LEAD: TEST_USERS.HR_PRAKASH,
  HR_EMP: 'a0000000-0000-4000-8000-000000000001',
  HR_EMP2: 'a0000000-0000-4000-8000-000000000002',
  HR_INACTIVE: 'a0000000-0000-4000-8000-000000000003',
  SALES_LEAD: TEST_USERS.SALES_RAMESH,
  SALES_EMP: TEST_USERS.SALES_SITA,
  SALES_EMP2: TEST_USERS.SALES_BIKASH,
  MKT_EMP: TEST_USERS.MARKETING_AAYUSHA,
  FIN_LEAD: TEST_USERS.ACCOUNTS_SARITA,
} as const;

const nowIso = new Date().toISOString();

function persona(
  id: string,
  email: string,
  name: string,
  dept: Profile['department_code'],
  orgRole: Profile['org_role'],
  extra: Partial<Profile> = {},
): Profile {
  return {
    id,
    email,
    full_name: name,
    role: dept as Profile['role'],
    department_code: dept,
    department_id: dept,
    org_role: orgRole,
    status: 'active',
    created_at: nowIso,
    updated_at: nowIso,
    ...extra,
  };
}

const P = {
  admin: persona(IDS.ADMIN, 'aarav@digosolution.com', 'Dipak Gautam (MD)', 'admin', 'admin'),
  hrLead: persona(IDS.HR_LEAD, 'prakash@digosolution.com', 'Prakash Joshi', 'hr', 'team_lead', { manager_id: IDS.ADMIN }),
  hrEmp: persona(IDS.HR_EMP, 'hari.hr@digosolution.com', 'Hari HR Officer', 'hr', 'employee', { manager_id: IDS.HR_LEAD }),
  hrEmp2: persona(IDS.HR_EMP2, 'gita.hr@digosolution.com', 'Gita HR Officer', 'hr', 'employee', { manager_id: IDS.HR_LEAD }),
  hrInactive: persona(IDS.HR_INACTIVE, 'old.hr@digosolution.com', 'Former HR Lead', 'hr', 'team_lead', {
    status: 'deactivated',
  }),
  salesLead: persona(IDS.SALES_LEAD, 'ramesh.kc@digosolution.com', 'Ramesh KC', 'sales', 'team_lead', { manager_id: IDS.ADMIN }),
  salesEmp: persona(IDS.SALES_EMP, 'sita.sharma@digosolution.com', 'Sita Sharma', 'sales', 'employee', { manager_id: IDS.SALES_LEAD }),
  salesEmp2: persona(IDS.SALES_EMP2, 'bikash.thapa@digosolution.com', 'Bikash Thapa', 'sales', 'employee', { manager_id: IDS.SALES_LEAD }),
  mktEmp: persona(IDS.MKT_EMP, 'aayusha@digosolution.com', 'Aayusha Koirala', 'marketing', 'employee', { manager_id: IDS.ADMIN }),
  finLead: persona(IDS.FIN_LEAD, 'sarita@digosolution.com', 'Sarita Aryal (CA)', 'finance', 'team_lead', { manager_id: IDS.ADMIN }),
};

/** `status: 'inactive'` is not in UserStatus (the app uses 'deactivated'); covered as a raw value too. */
const HR_LEAD_RAW_INACTIVE = { ...P.hrLead, status: 'inactive' } as unknown as Profile;

function setActor(profile: Profile) {
  authState.profile = profile;
  setAuthenticatedActorProfile(profile);
}

function navPaths(profile: Profile): string[] {
  const perms = resolvePermissions(profile);
  return getVisibleNavItems(perms, { isAdmin: resolveOrgRole(profile) === 'admin', orgRole: resolveOrgRole(profile) }).map(
    (n) => n.path,
  );
}

async function seedCrm(): Promise<void> {
  window.localStorage.clear();
  await seedCrmTestState();
  const db = crmStore.loadLocalDb();
  const byId = new Map(Object.values(P).map((p) => [p.id, p]));
  db.profiles = db.profiles.map((p) => (byId.has(p.id) ? { ...p, ...byId.get(p.id)! } : p));
  for (const p of Object.values(P)) {
    if (!db.profiles.some((x) => x.id === p.id)) db.profiles.push(structuredClone(p));
  }

  const leave = (id: string, who: Profile, dept: string, deptCode: WorkspaceLeaveRequest['deptCode']): WorkspaceLeaveRequest =>
    ({
      id,
      userId: who.id,
      employee: who.full_name,
      dept,
      deptCode,
      type: 'Annual Leave',
      dates: '2026-12-02',
      startDate: '2026-12-02',
      endDate: '2026-12-02',
      days: 1,
      reason: 'Family function',
      status: 'pending',
      createdAt: nowIso,
      decidedBy: null,
      decidedAt: null,
    }) as WorkspaceLeaveRequest;

  db.workspaceLeaveRequests = [
    leave('wl-sales', P.salesEmp, 'Sales', 'sales'),
    leave('wl-mkt', P.mktEmp, 'Digital Marketing', 'marketing'),
    leave('wl-hr-emp', P.hrEmp, 'Human Resources', 'hr'),
    leave('wl-hr-lead', P.hrLead, 'Human Resources', 'hr'),
  ];

  // Open HR work owned by the HR employee, so the HR Team Lead has something to hand over.
  const hrTask = {
    id: 'act-hr-1',
    client_id: null,
    user_id: IDS.HR_EMP,
    type: 'follow_up',
    summary: 'Collect joining documents',
    occurred_at: nowIso,
    is_task: true,
    due_at: nowIso,
    completed_at: null,
    is_deleted: false,
    created_at: nowIso,
    updated_at: nowIso,
  } as unknown as Activity;
  db.activities.push(hrTask);
  crmStore.saveLocalDb(db);
}

// ---------------------------------------------------------------------------
// 1. Permission set
// ---------------------------------------------------------------------------

describe('HR role QA — 1. permission set', () => {
  it('HR Team Lead: can — full HR permission set plus team-lead extras', () => {
    const perms = resolvePermissions(P.hrLead);
    expect(resolveOrgRole(P.hrLead)).toBe('team_lead');
    for (const code of [
      PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY,
      PERMISSIONS.EMPLOYEE_EDIT_HR,
      PERMISSIONS.EMAIL_REQUEST_CREATE,
      PERMISSIONS.JOB_APPLICATION_MANAGE,
      PERMISSIONS.RECRUITMENT_MANAGE,
      PERMISSIONS.HIRE_REQUEST_CREATE,
      PERMISSIONS.LEAVE_APPROVE,
      PERMISSIONS.LEAVE_COMMENT,
      PERMISSIONS.EVALUATION_WRITE_HR,
      PERMISSIONS.EVALUATION_WRITE_TEAM,
      PERMISSIONS.SALARY_MANAGE,
      PERMISSIONS.PAYROLL_RUN,
      PERMISSIONS.ATTENDANCE_MANAGE,
      PERMISSIONS.LIFECYCLE_MANAGE,
      PERMISSIONS.TARGET_MANAGE,
      PERMISSIONS.LEAVE_APPLY,
      PERMISSIONS.SALARY_VIEW_OWN,
    ] as PermissionCode[]) {
      expect(perms.has(code), code).toBe(true);
    }
    expect(canViewDepartmentRecords(P.hrLead, 'hr')).toBe(true);
  });

  it('HR Team Lead: cannot — admin powers, payroll approval, other departments', () => {
    const perms = resolvePermissions(P.hrLead);
    for (const code of [
      PERMISSIONS.EMPLOYEE_MANAGE,
      PERMISSIONS.EMAIL_PROVISION_MANAGE,
      PERMISSIONS.PERMISSION_MANAGE,
      PERMISSIONS.AUDIT_VIEW,
      PERMISSIONS.PAYROLL_APPROVE,
      PERMISSIONS.EVALUATION_READ_ALL,
      PERMISSIONS.HIRE_REQUEST_MANAGE,
      PERMISSIONS.LEAD_MANAGE,
      PERMISSIONS.INVOICE_MANAGE,
      PERMISSIONS.CLIENT_VIEW_ALL,
      PERMISSIONS.TICKET_MANAGE,
      PERMISSIONS.BLOG_WRITE,
    ] as PermissionCode[]) {
      expect(perms.has(code), code).toBe(false);
    }
    expect(canViewDepartmentRecords(P.hrLead, 'sales')).toBe(false);
    expect(canViewDepartmentRecords(P.hrLead, 'finance')).toBe(false);
  });

  it('HR Employee: can — HR operational permissions and self-service', () => {
    const perms = resolvePermissions(P.hrEmp);
    expect(resolveOrgRole(P.hrEmp)).toBe('employee');
    for (const code of [
      PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY,
      PERMISSIONS.EMAIL_REQUEST_CREATE,
      PERMISSIONS.JOB_APPLICATION_MANAGE,
      PERMISSIONS.RECRUITMENT_MANAGE,
      PERMISSIONS.HIRE_REQUEST_CREATE,
      PERMISSIONS.LEAVE_APPROVE,
      PERMISSIONS.LEAVE_APPLY,
      PERMISSIONS.SALARY_VIEW_OWN,
    ] as PermissionCode[]) {
      expect(perms.has(code), code).toBe(true);
    }
  });

  it('HR Employee: cannot — team-lead extras, admin powers, payroll approval, department-wide record scope', () => {
    const perms = resolvePermissions(P.hrEmp);
    for (const code of [
      PERMISSIONS.TARGET_MANAGE,
      PERMISSIONS.LEAVE_COMMENT,
      PERMISSIONS.EVALUATION_WRITE_TEAM,
      PERMISSIONS.EVALUATION_READ_ALL,
      PERMISSIONS.PAYROLL_APPROVE,
      PERMISSIONS.HIRE_REQUEST_MANAGE,
      PERMISSIONS.EMPLOYEE_MANAGE,
      PERMISSIONS.EMAIL_PROVISION_MANAGE,
      PERMISSIONS.PERMISSION_MANAGE,
      PERMISSIONS.AUDIT_VIEW,
      PERMISSIONS.LEAD_MANAGE,
      PERMISSIONS.INVOICE_MANAGE,
    ] as PermissionCode[]) {
      expect(perms.has(code), code).toBe(false);
    }
    expect(canViewDepartmentRecords(P.hrEmp, 'hr')).toBe(false);
  });

  // BUG (src/lib/rbac/permissions.ts:101-115 hr list + EMPLOYEE_RESTRICTED_PERMISSIONS permissions.ts:244):
  // the UI gives an HR *employee* payroll.run, salary.manage, evaluation.write_hr
  // and attendance.manage, but the HRMS backend (policy.ts:57 isHrAdmin = HR team
  // lead / hr_admin grant) refuses every one of those actions for an HR employee
  // (payroll.ts:230/393/473, performance.ts:217/457, attendance.ts:93/137/563).
  // The HR employee sees Payroll / HR-evaluation / attendance-admin screens that
  // 403 on every call. The UI and the server must agree on the "right HR role".
  it('HR Employee: UI permission set matches what the HRMS backend lets an HR employee do', () => {
    const perms = resolvePermissions(P.hrEmp);
    const backend = resolveRoles(
      { profile_id: P.hrEmp.id, email: P.hrEmp.email, department_code: 'hr', org_role: 'employee', status: 'active', full_name: null },
      [],
    );
    expect(backend.isHrAdmin).toBe(false);
    // Backend: payroll runs / salary structures / HR evaluation stage / attendance admin need isHrAdmin.
    expect(perms.has(PERMISSIONS.PAYROLL_RUN)).toBe(backend.isHrAdmin);
    expect(perms.has(PERMISSIONS.SALARY_MANAGE)).toBe(backend.isHrAdmin);
    expect(perms.has(PERMISSIONS.EVALUATION_WRITE_HR)).toBe(backend.isHrAdmin);
    expect(perms.has(PERMISSIONS.ATTENDANCE_MANAGE)).toBe(backend.isHrAdmin);
  });

  it('Other department (Sales Team Lead): leave comment only — no approval, no HR, no salary', () => {
    const perms = resolvePermissions(P.salesLead);
    expect(perms.has(PERMISSIONS.LEAVE_COMMENT)).toBe(true);
    expect(perms.has(PERMISSIONS.EVALUATION_WRITE_TEAM)).toBe(true);
    for (const code of [
      PERMISSIONS.LEAVE_APPROVE,
      PERMISSIONS.EVALUATION_WRITE_HR,
      PERMISSIONS.SALARY_MANAGE,
      PERMISSIONS.PAYROLL_RUN,
      PERMISSIONS.PAYROLL_APPROVE,
      PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY,
      PERMISSIONS.EMPLOYEE_EDIT_HR,
      PERMISSIONS.JOB_APPLICATION_MANAGE,
      PERMISSIONS.RECRUITMENT_MANAGE,
      PERMISSIONS.EMAIL_REQUEST_CREATE,
    ] as PermissionCode[]) {
      expect(perms.has(code), code).toBe(false);
    }
    expect(canViewDepartmentRecords(P.salesLead, 'hr')).toBe(false);
  });

  it('Other departments (Marketing / Sales employee): no HR or salary permissions beyond their own', () => {
    for (const p of [P.mktEmp, P.salesEmp]) {
      const perms = resolvePermissions(p);
      expect(perms.has(PERMISSIONS.SALARY_VIEW_OWN)).toBe(true);
      expect(perms.has(PERMISSIONS.LEAVE_APPLY)).toBe(true);
      for (const code of [
        PERMISSIONS.LEAVE_APPROVE,
        PERMISSIONS.LEAVE_COMMENT,
        PERMISSIONS.SALARY_MANAGE,
        PERMISSIONS.PAYROLL_RUN,
        PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY,
        PERMISSIONS.EVALUATION_WRITE_HR,
      ] as PermissionCode[]) {
        expect(perms.has(code), `${p.department_code}:${code}`).toBe(false);
      }
    }
  });

  it('Inactive HR user: no permissions and no department scope at all', () => {
    for (const p of [P.hrInactive, HR_LEAD_RAW_INACTIVE]) {
      expect(resolvePermissions(p).size).toBe(0);
      expect(canViewDepartmentRecords(p, 'hr')).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Visible navigation
// ---------------------------------------------------------------------------

describe('HR role QA — 2. sidebar navigation', () => {
  const HR_PAGES = ['/hr', '/hr/recruitment', '/hr/leave', '/hr/directory', '/hr/attendance', '/hr/payroll', '/hr/performance', '/hr/analytics'];
  const SELF = ['/overview', '/me/leave', '/me/attendance', '/me/payslips'];

  it('HR Team Lead: sees every HR page, self-service, team workspace, handover and interviews', () => {
    const paths = navPaths(P.hrLead);
    for (const p of [...HR_PAGES, ...SELF, '/team', '/team/handover', '/hr/recruitment/interviews']) {
      expect(paths, p).toContain(p);
    }
  });

  it('HR Team Lead: does not see admin, sales, finance or support pages', () => {
    const paths = navPaths(P.hrLead);
    expect(paths.some((p) => p.startsWith('/admin'))).toBe(false);
    for (const p of ['/dashboard', '/leads/pipeline', '/clients', '/finance', '/finance/billing', '/support', '/support/tickets', '/marketing']) {
      expect(paths, p).not.toContain(p);
    }
  });

  it('HR Employee: sees HR pages and self-service', () => {
    const paths = navPaths(P.hrEmp);
    for (const p of ['/hr', '/hr/recruitment', '/hr/leave', '/hr/directory', '/hr/attendance', '/hr/performance', '/hr/analytics', ...SELF]) {
      expect(paths, p).toContain(p);
    }
  });

  it('HR Employee: does not see team workspace, handover, interviews (team-lead only) or admin pages', () => {
    const paths = navPaths(P.hrEmp);
    for (const p of ['/team', '/team/handover', '/hr/recruitment/interviews', '/admin', '/admin/team', '/dashboard', '/finance/billing']) {
      expect(paths, p).not.toContain(p);
    }
  });

  it('Sales Team Lead: sees no HR admin pages (only own self-service, team and interviews)', () => {
    const paths = navPaths(P.salesLead);
    for (const p of HR_PAGES) expect(paths, p).not.toContain(p);
    expect(paths).toContain('/me/payslips');
    expect(paths).toContain('/hr/recruitment/interviews');
  });

  it('Inactive HR user: sidebar has no permission-gated items', () => {
    const paths = navPaths(P.hrInactive);
    for (const p of [...HR_PAGES, '/me/leave', '/me/payslips', '/team']) {
      expect(paths, p).not.toContain(p);
    }
  });

  // BUG (low, src/lib/rbac/navConfig.ts:425 `teamLeadOnly` check + Sidebar.tsx:255/332):
  // getVisibleNavItems trusts the passed orgRole and never looks at status, so a
  // *deactivated* team lead still gets the team-lead-only items "Employee Handover"
  // (/team/handover) and "Interviews & Hiring". ProtectedRoute hides the whole
  // layout for inactive users today, so it is defence-in-depth only.
  it('Inactive HR Team Lead: team-lead-only items (handover, interviews) are hidden too', () => {
    const paths = navPaths(P.hrInactive);
    expect(paths).not.toContain('/team/handover');
    expect(paths).not.toContain('/hr/recruitment/interviews');
  });
});

// ---------------------------------------------------------------------------
// 3. Route guard (full App render)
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
      await new Promise((r) => setTimeout(r, 20));
    });
    return { landed, text: container.textContent ?? '' };
  } finally {
    await act(async () => root?.unmount());
    container.remove();
    console.error = origError;
  }
}

describe('HR role QA — 3. route guards', () => {
  beforeEach(async () => {
    await seedCrm();
    __setHrTransportForTests('memory', { repo: new MemoryHrRepo(), mailer: new MemoryMailer(), files: memoryFileStore() });
  });
  afterEach(() => {
    authState.profile = null;
    setAuthenticatedActorProfile(null);
    __setHrActorForTests(null);
  });

  const HR_ROUTES = ['/hr', '/hr/recruitment', '/hr/recruitment/jobs', '/hr/leave', '/hr/directory', '/hr/attendance', '/hr/payroll', '/hr/performance', '/hr/analytics'];
  const SELF_ROUTES = ['/me/leave', '/me/attendance', '/me/payslips'];

  it('HR Team Lead: can open every HR route, self-service, /team and /team/handover', async () => {
    setActor(P.hrLead);
    __setHrActorForTests(P.hrLead);
    for (const path of [...HR_ROUTES, ...SELF_ROUTES, '/team', '/team/handover']) {
      expect((await renderRoute(path)).landed, path).toBe(path);
    }
  }, 60_000);

  it('HR Team Lead: cannot open admin, sales or finance routes', async () => {
    setActor(P.hrLead);
    for (const path of ['/admin', '/admin/hr/employees', '/admin/hr/leave-requests', '/leads/pipeline', '/finance/billing', '/support/tickets']) {
      expect((await renderRoute(path)).landed, path).not.toBe(path);
    }
  }, 60_000);

  it('HR Employee: can open the HR routes and self-service', async () => {
    setActor(P.hrEmp);
    __setHrActorForTests(P.hrEmp);
    // Payroll is the HR Team Lead's (HR admin) job; HR employees don't get it.
    for (const path of [...HR_ROUTES.filter((r) => r !== '/hr/payroll'), ...SELF_ROUTES]) {
      expect((await renderRoute(path)).landed, path).toBe(path);
    }
    expect((await renderRoute('/hr/payroll')).landed).not.toBe('/hr/payroll');
  }, 60_000);

  it('HR Employee: is redirected away from /team, /team/handover and admin routes', async () => {
    setActor(P.hrEmp);
    for (const path of ['/team', '/team/handover', '/admin', '/admin/hr/email-requests']) {
      const r = await renderRoute(path);
      expect(r.landed, path).not.toBe(path);
    }
    expect((await renderRoute('/team/handover')).landed).toBe('/hr');
  }, 60_000);

  it('Sales Team Lead: cannot open the HR dashboard, leave approvals, directory, payroll or analytics', async () => {
    setActor(P.salesLead);
    for (const path of ['/hr', '/hr/leave', '/hr/directory', '/hr/payroll', '/hr/analytics']) {
      expect((await renderRoute(path)).landed, path).toBe('/dashboard');
    }
  }, 60_000);

  it('Inactive HR user: every HR route shows the deactivated screen instead of the page', async () => {
    setActor(P.hrInactive);
    for (const path of ['/hr', '/hr/leave', '/hr/payroll', '/team/handover', '/me/payslips']) {
      const r = await renderRoute(path);
      expect(r.text, path).toContain('Account deactivated');
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------
// 4 + 5. CRM service layer: reads and writes
// ---------------------------------------------------------------------------

describe('HR role QA — 4/5. crmStore leave queue (reads + decisions)', () => {
  beforeEach(seedCrm);
  afterEach(() => setAuthenticatedActorProfile(null));

  it('HR Team Lead: can see the whole organisation leave queue and approve another employee', async () => {
    setActor(P.hrLead);
    const ids = (await crmStore.getWorkspaceLeaveRequests()).map((l) => l.id).sort();
    expect(ids).toEqual(['wl-hr-emp', 'wl-hr-lead', 'wl-mkt', 'wl-sales']);
    const decided = await crmStore.decideWorkspaceLeaveRequest('wl-sales', 'approved');
    expect(decided.status).toBe('approved');
    expect(decided.decidedBy).toBe(IDS.HR_LEAD);
    expect((await crmStore.decideWorkspaceLeaveRequest('wl-hr-emp', 'rejected')).status).toBe('rejected');
  });

  it('HR Team Lead: cannot approve their own leave', async () => {
    setActor(P.hrLead);
    await expect(crmStore.decideWorkspaceLeaveRequest('wl-hr-lead', 'approved')).rejects.toThrow(/Self-approval/);
  });

  it('HR Employee: can see the org leave queue and approve/reject other employees', async () => {
    setActor(P.hrEmp);
    expect((await crmStore.getWorkspaceLeaveRequests()).length).toBe(4);
    expect((await crmStore.getWorkspaceLeaveRequests({ userId: IDS.MKT_EMP })).map((l) => l.id)).toEqual(['wl-mkt']);
    expect((await crmStore.decideWorkspaceLeaveRequest('wl-mkt', 'approved')).status).toBe('approved');
  });

  it('HR Employee: cannot approve their own leave', async () => {
    setActor(P.hrEmp);
    await expect(crmStore.decideWorkspaceLeaveRequest('wl-hr-emp', 'approved')).rejects.toThrow(/Self-approval/);
  });

  it('Sales Team Lead: sees only Sales leave and cannot approve or reject (view/comment only)', async () => {
    setActor(P.salesLead);
    expect((await crmStore.getWorkspaceLeaveRequests()).map((l) => l.id)).toEqual(['wl-sales']);
    await expect(crmStore.getWorkspaceLeaveRequests({ userId: IDS.MKT_EMP })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.decideWorkspaceLeaveRequest('wl-sales', 'approved')).rejects.toThrow(/Only HR/);
    await expect(crmStore.decideWorkspaceLeaveRequest('wl-sales', 'rejected')).rejects.toThrow(/Only HR/);
    expect(crmStore.loadLocalDb().workspaceLeaveRequests.find((l) => l.id === 'wl-sales')!.status).toBe('pending');
  });

  it('Sales Employee: sees only own leave and cannot decide any', async () => {
    setActor(P.salesEmp);
    expect((await crmStore.getWorkspaceLeaveRequests()).map((l) => l.id)).toEqual(['wl-sales']);
    await expect(crmStore.getWorkspaceLeaveRequests({ userId: IDS.HR_EMP })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.decideWorkspaceLeaveRequest('wl-mkt', 'approved')).rejects.toThrow(/FORBIDDEN/);
  });

  it('Inactive HR user: cannot read or decide leave', async () => {
    setActor(P.hrInactive);
    await expect(crmStore.getWorkspaceLeaveRequests()).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
    await expect(crmStore.decideWorkspaceLeaveRequest('wl-sales', 'approved')).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
  });
});

describe('HR role QA — 4/5. employee email provisioning and profile administration', () => {
  beforeEach(seedCrm);
  afterEach(() => setAuthenticatedActorProfile(null));

  const request = (n: string, extra: Record<string, unknown> = {}) => ({
    fullName: `New Hire ${n}`,
    requestedCompanyEmail: `new.hire.${n}@digosolution.com`,
    personalEmail: `new.hire.${n}@gmail.com`,
    departmentCode: 'sales' as const,
    ...extra,
  });

  it('HR Team Lead: can request an email, list requests and cancel own pending request', async () => {
    setActor(P.hrLead);
    const req = await crmStore.createEmailProvisioningRequest(request('a'));
    expect(req.status).toBe('pending');
    expect(req.requested_by).toBe(IDS.HR_LEAD);
    expect((await crmStore.getEmailProvisioningRequests()).map((r) => r.id)).toContain(req.id);
    expect((await crmStore.cancelEmailProvisioningRequest(req.id)).status).toBe('cancelled');
  });

  it('HR Employee: can request an email and see the queue, but cannot cancel another HR member\'s request', async () => {
    setActor(P.hrLead);
    const leadReq = await crmStore.createEmailProvisioningRequest(request('b'));
    setActor(P.hrEmp);
    const own = await crmStore.createEmailProvisioningRequest(request('c'));
    expect(own.requested_by).toBe(IDS.HR_EMP);
    expect((await crmStore.getEmailProvisioningRequests()).length).toBe(2);
    await expect(crmStore.cancelEmailProvisioningRequest(leadReq.id)).rejects.toThrow(/Only the requester/);
  });

  it('HR roles: cannot provision, reject, list via the admin queue, change roles or (de)activate accounts', async () => {
    setActor(P.hrLead);
    const req = await crmStore.createEmailProvisioningRequest(request('d'));
    for (const hr of [P.hrLead, P.hrEmp]) {
      setActor(hr);
      await expect(
        crmStore.provisionEmployeeEmail({
          requestId: req.id,
          companyEmail: req.requested_company_email ?? '',
          password: 'Temp#Passw0rd!123',
          fullName: req.full_name,
          personalEmail: req.personal_email,
          departmentCode: 'sales',
        }),
      ).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.rejectEmailProvisioningRequest(req.id, 'no')).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.getAdminEmailProvisioningRequests()).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.getAdminWorkspaceLeaveRequests()).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.updateEmployeeRoleAndDepartment(IDS.SALES_EMP, { orgRole: 'team_lead' } as never)).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.setUserActiveStatus(IDS.SALES_EMP, false)).rejects.toThrow(/FORBIDDEN/);
    }
    expect(crmStore.loadLocalDb().emailProvisioningRequests.find((r) => r.id === req.id)!.status).toBe('pending');
  });

  it('Other department and inactive HR: cannot create or list email requests', async () => {
    setActor(P.salesLead);
    await expect(crmStore.createEmailProvisioningRequest(request('e'))).rejects.toThrow(/Only HR/);
    await expect(crmStore.getEmailProvisioningRequests()).rejects.toThrow(/Only HR/);
    setActor(P.hrInactive);
    await expect(crmStore.createEmailProvisioningRequest(request('f'))).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
  });

  // BUG (src/lib/crmStore.ts:7601): crmStore.createEmailProvisioningRequest uses
  // `payload.requestedBy || getCurrentActorId()`, so any signed-in user can name
  // an HR member as the requester and the HR-only guard (requireHireRequestActor)
  // is evaluated against that HR profile instead of the real caller.
  it('Sales Employee: cannot file an email request by passing an HR user as requestedBy', async () => {
    setActor(P.salesEmp);
    await expect(crmStore.createEmailProvisioningRequest(request('g', { requestedBy: IDS.HR_LEAD }))).rejects.toThrow(/Only HR/);
  });
});

describe('HR role QA — 4/5. employee handover', () => {
  beforeEach(seedCrm);
  afterEach(() => setAuthenticatedActorProfile(null));

  it('HR Team Lead: can manage HR employees only, hand over to an HR teammate and see the HR history', async () => {
    setActor(P.hrLead);
    const profiles = crmStore.loadLocalDb().profiles;
    const manageable = manageableEmployees(P.hrLead, profiles).map((p) => p.id).sort();
    expect(manageable).toEqual([IDS.HR_EMP, IDS.HR_EMP2].sort());
    expect(receiversFor(P.hrEmp, profiles).map((p) => p.id)).toEqual(expect.arrayContaining([IDS.HR_EMP2, IDS.HR_LEAD]));
    expect(receiversFor(P.hrEmp, profiles).map((p) => p.id)).not.toContain(IDS.SALES_EMP);

    const inv = await crmHandover.getInventory(P.hrLead, IDS.HR_EMP);
    expect(inv.items.map((i) => i.record_id)).toContain('act-hr-1');
    const h = await crmHandover.apply(P.hrLead, {
      fromUserId: IDS.HR_EMP,
      assignments: [{ kind: 'activity', record_id: 'act-hr-1', to_user_id: IDS.HR_EMP2 }],
      externalItems: [],
      reason: 'Resigned',
      draftClientIntro: false,
    });
    expect(h.department_code).toBe('hr');
    expect(crmStore.loadLocalDb().activities.find((a) => a.id === 'act-hr-1')!.user_id).toBe(IDS.HR_EMP2);
    expect((await crmHandover.list(P.hrLead)).map((x) => x.id)).toContain(h.id);
    await crmHandover.setLeaving(P.hrLead, IDS.HR_EMP, true, 'Last day Friday');
    await crmHandover.deactivate(P.hrLead, IDS.HR_EMP, false);
    expect(crmStore.loadLocalDb().profiles.find((p) => p.id === IDS.HR_EMP)!.status).toBe('deactivated');
  });

  it('HR Team Lead: cannot hand over or deactivate staff of other departments, and cannot hand HR work to outsiders', async () => {
    setActor(P.hrLead);
    expect(manageableEmployees(P.hrLead, crmStore.loadLocalDb().profiles).some((p) => p.department_code !== 'hr')).toBe(false);
    await expect(crmHandover.getInventory(P.hrLead, IDS.SALES_EMP)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmHandover.setLeaving(P.hrLead, IDS.MKT_EMP, true)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmHandover.deactivate(P.hrLead, IDS.SALES_EMP, true)).rejects.toThrow(/FORBIDDEN/);
    await expect(
      crmHandover.apply(P.hrLead, {
        fromUserId: IDS.HR_EMP,
        assignments: [{ kind: 'activity', record_id: 'act-hr-1', to_user_id: IDS.SALES_EMP }],
        externalItems: [],
        reason: 'x',
        draftClientIntro: false,
      }),
    ).rejects.toThrow(/same team/);
    // Not another team lead either (only employees).
    await expect(crmHandover.getInventory(P.hrLead, IDS.SALES_LEAD)).rejects.toThrow(/FORBIDDEN/);
  });

  it('HR Employee: cannot hand over, mark leaving or deactivate anybody', async () => {
    setActor(P.hrEmp);
    expect(manageableEmployees(P.hrEmp, crmStore.loadLocalDb().profiles)).toEqual([]);
    await expect(crmHandover.getInventory(P.hrEmp, IDS.HR_EMP2)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmHandover.setLeaving(P.hrEmp, IDS.HR_EMP2, true)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmHandover.deactivate(P.hrEmp, IDS.HR_EMP2, true)).rejects.toThrow(/FORBIDDEN/);
  });

  it('Sales Team Lead: cannot touch HR employees; inactive HR lead cannot run a handover', async () => {
    setActor(P.salesLead);
    await expect(crmHandover.getInventory(P.salesLead, IDS.HR_EMP)).rejects.toThrow(/FORBIDDEN/);
    setActor(P.hrInactive);
    await expect(crmHandover.getInventory(P.hrInactive, IDS.HR_EMP)).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
    await expect(crmHandover.list(P.hrInactive)).rejects.toThrow(/ACCOUNT_DEACTIVATED/);
  });
});

// ---------------------------------------------------------------------------
// 6. HRMS backend (in-process `hrms` core — the Edge Function's code path)
// ---------------------------------------------------------------------------

const toDir = (p: Profile): DirectoryProfile => ({
  id: p.id,
  email: p.email,
  full_name: p.full_name,
  department_code: String(p.department_code),
  org_role: (p.org_role ?? 'employee') as DirectoryProfile['org_role'],
  status: p.status,
  job_title: null,
  manager_id: p.manager_id ?? null,
});

let repo: MemoryHrRepo;
let currentNow = new Date('2026-12-01T04:15:00Z'); // 10:00 Nepal time, Tuesday
let seq = 0;
const PDF = btoa('%PDF-1.4\n%%EOF');

function as(p: Profile) {
  __setHrActorForTests(p);
}

async function expectStatus(promise: Promise<unknown>, status: number) {
  await expect(promise).rejects.toMatchObject({ status });
}

async function setupHrms() {
  currentNow = new Date('2026-12-01T04:15:00Z');
  repo = new MemoryHrRepo();
  repo.setDirectory(
    [P.admin, P.hrLead, P.hrEmp, P.hrEmp2, P.hrInactive, P.salesLead, P.salesEmp, P.salesEmp2, P.mktEmp, P.finLead].map(toDir),
  );
  for (const code of ['admin', 'marketing', 'hr', 'sales', 'finance', 'support']) {
    await repo.insert('departments', { id: `dept-${code}`, code, name: code });
  }
  seq = 0;
  __setHrTransportForTests('memory', {
    repo,
    mailer: new MemoryMailer(),
    files: memoryFileStore(),
    now: () => currentNow,
    randomHex: (n) => (++seq).toString(16).padStart(n * 2, 'a'),
  });
}

/** HR lead creates a published Sales opening with the Sales Team Lead as hiring manager and one applicant. */
async function seedOpeningWithApplicant(): Promise<{ jobId: string; appId: string }> {
  as(P.hrLead);
  const dept = await hrApi.saveDepartment(null, { name: 'Sales', workspace_department_code: 'sales', head_profile_id: IDS.SALES_LEAD });
  const job = await hrApi.saveJob(null, {
    title: 'Sales Executive',
    department_id: dept.id,
    description: 'Sell cloud services.',
    employment_type: 'full_time',
    positions: 1,
    work_arrangement: 'onsite',
    hiring_manager_id: IDS.SALES_LEAD,
  });
  await hrApi.jobStatus(job.id, 'publish');
  await hrApi.apply({
    career_id: job.id,
    full_name: 'Candidate One',
    email: 'candidate.one@example.com',
    phone: '+977 9800000011',
    address: 'Kathmandu',
    education: 'BBA',
    experience: '2 years',
    skills: 'Sales, CRM',
    cover_letter: 'Keen to join.',
    consent: true,
    cv: { name: 'cv.pdf', type: 'application/pdf', data: PDF },
  });
  const apps = await hrApi.applications();
  return { jobId: job.id, appId: apps[0].id };
}

describe('HR role QA — 6. HRMS recruitment (jobs, applications, CV screening, hiring panel, onboarding)', () => {
  beforeEach(setupHrms);
  afterEach(() => __setHrActorForTests(null));

  it('HR Employee (recruiter): can manage openings, screen and shortlist, and schedule a team-lead interviewer', async () => {
    const { jobId, appId } = await seedOpeningWithApplicant();
    as(P.hrEmp);
    expect((await hrApi.jobs()).map((j) => j.id)).toContain(jobId);
    expect(await hrApi.applications()).toHaveLength(1);
    await hrApi.action(appId, { action: 'start_screening' });
    await hrApi.action(appId, { action: 'screen', decision: 'suitable', notes: 'Good fit' });
    await hrApi.action(appId, { action: 'shortlist' });
    const iv = await hrApi.schedule({
      application_id: appId,
      interview_type: 'technical',
      date: '2026-12-01',
      start_time: '14:00',
      end_time: '15:00',
      mode: 'online',
      meeting_url: 'https://meet.example.com/x',
      interviewer_ids: [IDS.SALES_LEAD],
    });
    expect(iv.interviewer_ids).toEqual([IDS.SALES_LEAD]);
    expect(await hrApi.onboardingList()).toEqual([]);
    // CV screening is an HR action: whatever the ATS outcome, it is not a permission error.
    const scan = await hrApi.scanCv(appId).then(() => null, (e: { status?: number }) => e);
    expect(scan?.status).not.toBe(403);
  });

  it('HR Employee: cannot put a regular employee on the hiring panel or as hiring manager', async () => {
    const { appId } = await seedOpeningWithApplicant();
    as(P.hrEmp);
    await hrApi.action(appId, { action: 'start_screening' });
    await hrApi.action(appId, { action: 'screen', decision: 'suitable', notes: 'ok' });
    await hrApi.action(appId, { action: 'shortlist' });
    await expectStatus(
      hrApi.schedule({
        application_id: appId,
        interview_type: 'technical',
        date: '2026-12-01',
        start_time: '14:00',
        end_time: '15:00',
        mode: 'online',
        meeting_url: 'https://meet.example.com/x',
        interviewer_ids: [IDS.SALES_EMP],
      }),
      422,
    );
    const dept = (await hrApi.departments())[0];
    await expectStatus(
      hrApi.saveJob(null, {
        title: 'Bad HM',
        department_id: dept.id,
        description: 'x',
        employment_type: 'full_time',
        positions: 1,
        work_arrangement: 'onsite',
        hiring_manager_id: IDS.SALES_EMP,
      }),
      422,
    );
  });

  it('HR Employee: cannot do HR-administrator recruitment tasks (departments, settings, grants, templates)', async () => {
    await seedOpeningWithApplicant();
    as(P.hrEmp);
    await expectStatus(hrApi.saveDepartment(null, { name: 'Ops', workspace_department_code: 'support' }), 403);
    await expectStatus(hrApi.saveSettings((await hrApi.settings()) as never), 403);
    await expectStatus(hrApi.grants(), 403);
    await expectStatus(hrApi.addGrant({ profile_id: IDS.HR_EMP2, role: 'recruiter' }), 403);
  });

  it('HR Team Lead (HR admin): can administer recruitment but cannot grant management-level roles', async () => {
    await seedOpeningWithApplicant();
    as(P.hrLead);
    expect((await hrApi.me()).can.administer_hr).toBe(true);
    expect(await hrApi.grants()).toEqual([]);
    const g = await hrApi.addGrant({ profile_id: IDS.MKT_EMP, role: 'recruiter' });
    expect(g.role).toBe('recruiter');
    await expectStatus(hrApi.addGrant({ profile_id: IDS.HR_EMP, role: 'final_approver' }), 403);
    await expectStatus(hrApi.addGrant({ profile_id: IDS.HR_EMP, role: 'hr_admin' }), 403);
    await expectStatus(hrApi.addGrant({ profile_id: IDS.HR_EMP, role: 'finance_approver' }), 403);
  });

  it('Sales Team Lead (hiring manager / interviewer): sees only their own opening and applicant, cannot run HR actions', async () => {
    const { jobId, appId } = await seedOpeningWithApplicant();
    as(P.salesLead);
    expect((await hrApi.jobs()).map((j) => j.id)).toEqual([jobId]);
    expect((await hrApi.applications()).map((a) => a.id)).toEqual([appId]);
    await expectStatus(hrApi.action(appId, { action: 'start_screening' }), 403);
    await expectStatus(hrApi.scanCv(appId), 403);
    await expectStatus(hrApi.onboardingList(), 403);
    await expectStatus(hrApi.saveJob(null, { title: 'x' }), 403);
  });

  it('Sales / Marketing Employee: see no openings or applicants and cannot open one', async () => {
    const { jobId, appId } = await seedOpeningWithApplicant();
    for (const p of [P.salesEmp, P.mktEmp]) {
      as(p);
      expect(await hrApi.jobs()).toEqual([]);
      expect(await hrApi.applications()).toEqual([]);
      await expectStatus(hrApi.application(appId), 404);
      await expectStatus(hrApi.job(jobId), 403);
      await expectStatus(hrApi.people(), 403);
    }
  });
});

describe('HR role QA — 6. HRMS leave (only HR approves; team leads review/forward)', () => {
  beforeEach(setupHrms);
  afterEach(() => __setHrActorForTests(null));

  async function unpaidType() {
    as(P.hrLead);
    return (await hrApi.leaveTypes()).find((t) => t.code === 'unpaid')!;
  }

  it('HR Employee: can finalise another employee\'s leave', async () => {
    const lt = await unpaidType();
    as(P.salesEmp);
    const req = await hrApi.applyLeave({ leave_type_id: lt.id, start_date: '2026-12-02', end_date: '2026-12-02', reason: 'Personal' });
    as(P.hrEmp);
    expect((await hrApi.leaveRequests()).map((r) => r.id)).toContain(req.id);
    expect((await hrApi.decideLeave(req.id, { decision: 'approve', stage: 'hr' })).status).toBe('approved');
  });

  it('HR Team Lead: can finalise after the manager forwards; cannot decide own leave', async () => {
    const lt = await unpaidType();
    as(P.salesEmp);
    const req = await hrApi.applyLeave({ leave_type_id: lt.id, start_date: '2026-12-02', end_date: '2026-12-02', reason: 'Personal' });
    as(P.salesLead);
    const fwd = await hrApi.decideLeave(req.id, { decision: 'approve' });
    expect(fwd.status).toBe('pending');
    expect(fwd.manager_status).toBe('approved');
    as(P.hrLead);
    expect((await hrApi.decideLeave(req.id, { decision: 'approve' })).status).toBe('approved');

    const own = await hrApi.applyLeave({ leave_type_id: lt.id, start_date: '2026-12-03', end_date: '2026-12-03', reason: 'Own' });
    await expectStatus(hrApi.decideLeave(own.id, { decision: 'approve', stage: 'hr' }), 403);
  });

  it('Sales Team Lead: sees only own team\'s leave, cannot finalise it and cannot touch other departments', async () => {
    const lt = await unpaidType();
    as(P.salesEmp);
    const sales = await hrApi.applyLeave({ leave_type_id: lt.id, start_date: '2026-12-02', end_date: '2026-12-02', reason: 'S' });
    as(P.mktEmp);
    const mkt = await hrApi.applyLeave({ leave_type_id: lt.id, start_date: '2026-12-02', end_date: '2026-12-02', reason: 'M' });
    as(P.salesLead);
    const visible = (await hrApi.leaveRequests()).map((r) => r.id);
    expect(visible).toContain(sales.id);
    expect(visible).not.toContain(mkt.id);
    await expectStatus(hrApi.leaveRequests({ profile_id: IDS.MKT_EMP }), 403);
    // Even when asking for the HR stage, a non-HR manager only forwards (manager stage).
    const fwd = await hrApi.decideLeave(sales.id, { decision: 'approve', stage: 'hr' });
    expect(fwd.status).toBe('pending');
    expect(fwd.manager_status).toBe('approved');
    // Once forwarded, the final HR decision is refused.
    await expectStatus(hrApi.decideLeave(sales.id, { decision: 'approve', stage: 'hr' }), 403);
    await expectStatus(hrApi.decideLeave(sales.id, { decision: 'reject' }), 403);
    await expectStatus(hrApi.decideLeave(mkt.id, { decision: 'approve' }), 403);
    await expectStatus(hrApi.saveLeaveType(null, { name: 'Bonus leave' }), 403);
  });

  it('HR Employee: cannot configure leave policy or balances (HR administrator only)', async () => {
    const lt = await unpaidType();
    as(P.hrEmp);
    await expectStatus(hrApi.saveLeaveType(null, { name: 'Study leave' }), 403);
    await expectStatus(hrApi.updateLeaveBalance({ user_id: IDS.SALES_EMP, leave_type_id: lt.id, year: 2026, allotted_days: 99 }), 403);
  });

  // BUG (supabase/functions/_shared/hrms/leave.ts:464): `ensure(isHrApprover ||
  // (!lt.requires_hr_verification && isMgr), ...)` lets a non-HR reporting
  // manager *finalise* (approve, deduct balance, sync attendance) any leave type
  // HR configured with requires_hr_verification=false. Policy: only HR may
  // approve leave; team leads may only view/comment (forward).
  it('Sales Team Lead: cannot finalise leave even for a type without HR verification', async () => {
    as(P.hrLead);
    const lt = await hrApi.saveLeaveType(null, { name: 'Work from home day', requires_balance: false, requires_hr_verification: false });
    as(P.salesEmp);
    const req = await hrApi.applyLeave({ leave_type_id: lt.id, start_date: '2026-12-02', end_date: '2026-12-02', reason: 'Plumber visit' });
    as(P.salesLead);
    const out = await hrApi.decideLeave(req.id, { decision: 'approve' }).catch((e) => e);
    expect(out.status === 403 || out.status === 'pending').toBe(true);
  });
});

describe('HR role QA — 6. HRMS payroll and salary', () => {
  beforeEach(setupHrms);
  afterEach(() => __setHrActorForTests(null));

  const CONFIG = {
    currency: 'NPR',
    fiscal_year: '2083/84',
    scheme: 'ssf',
    ssf_employee_rate: 11,
    ssf_employer_rate: 20,
    ssf_apply_on: 'basic',
    working_days_basis: 26,
    overtime_multiplier: 1.5,
    tax_slabs_single: [{ up_to: 500000, rate: 1 }, { up_to: null, rate: 20 }],
    tax_slabs_married: [{ up_to: 600000, rate: 1 }, { up_to: null, rate: 20 }],
    validate_now: true,
    validation_note: 'QA',
  };
  const SALARY = { effective_from: '2026-12-01', currency: 'NPR', basic_salary: 50000, house_rent_allowance: 10000, transport_allowance: 2000, revision_reason: 'Initial' };

  it('HR Team Lead: can set salary, configure payroll, generate and HR-verify a run; cannot approve or pay it', async () => {
    as(P.hrLead);
    await hrApi.saveSalaryStructure(IDS.SALES_EMP, SALARY);
    expect((await hrApi.salaryStructures(IDS.SALES_EMP))[0].basic_salary).toBe(50000);
    await hrApi.savePayrollConfig(CONFIG);
    const run = await hrApi.generatePayrollRun({ year: 2026, month: 12 });
    expect(run.payslips.length).toBeGreaterThan(0);
    await hrApi.advancePayrollRun(run.run.id, { action: 'hr_verify' });
    await expectStatus(hrApi.advancePayrollRun(run.run.id, { action: 'finance_approve' }), 403);
    await expectStatus(hrApi.advancePayrollRun(run.run.id, { action: 'mark_paid', payment_reference: 'x' }), 403);
    as(P.finLead);
    expect((await hrApi.advancePayrollRun(run.run.id, { action: 'finance_approve' })).run.status).toBe('finance_approved');
  });

  it('HR Employee: cannot view or manage salaries or payroll runs (HR administrator only)', async () => {
    as(P.hrLead);
    await hrApi.saveSalaryStructure(IDS.SALES_EMP, SALARY);
    as(P.hrEmp);
    await expectStatus(hrApi.salaryStructures(), 403);
    await expectStatus(hrApi.salaryStructures(IDS.SALES_EMP), 403);
    await expectStatus(hrApi.saveSalaryStructure(IDS.SALES_EMP, SALARY), 403);
    await expectStatus(hrApi.payrollRuns(), 403);
    await expectStatus(hrApi.generatePayrollRun({ year: 2026, month: 12 }), 403);
    await expectStatus(hrApi.savePayrollConfig(CONFIG), 403);
    expect((await hrApi.employee(IDS.SALES_EMP)).payroll).toBeNull();
  });

  it('Sales Team Lead / Marketing Employee: never see another person\'s salary, only their own', async () => {
    as(P.hrLead);
    await hrApi.saveSalaryStructure(IDS.SALES_EMP, SALARY);
    await hrApi.saveSalaryStructure(IDS.SALES_LEAD, { ...SALARY, basic_salary: 90000 });
    as(P.salesLead);
    await expectStatus(hrApi.salaryStructures(IDS.SALES_EMP), 403);
    await expectStatus(hrApi.salaryStructures(), 403);
    await expectStatus(hrApi.payrollRuns(), 403);
    // Manager can open the direct report's profile, but not the payroll section.
    expect((await hrApi.employee(IDS.SALES_EMP)).payroll).toBeNull();
    expect((await hrApi.salaryStructures(IDS.SALES_LEAD))[0].basic_salary).toBe(90000);
    as(P.mktEmp);
    await expectStatus(hrApi.salaryStructures(IDS.SALES_EMP), 403);
    await expectStatus(hrApi.employee(IDS.SALES_EMP), 403);
  });
});

describe('HR role QA — 6. HRMS performance (EVALUATION_WRITE_HR vs EVALUATION_WRITE_TEAM)', () => {
  beforeEach(setupHrms);
  afterEach(() => __setHrActorForTests(null));

  async function openCycle() {
    as(P.hrLead);
    const { cycle } = await hrApi.createReviewCycle({
      name: 'Q4 2026',
      cycle_type: 'quarterly',
      period_start: '2026-10-01',
      period_end: '2026-12-31',
      due_date: '2026-12-20',
      open_now: true,
    });
    const reviews = await hrApi.performanceReviews({ cycle_id: cycle.id });
    const of = (id: string) => reviews.find((r) => r.profile_id === id)!;
    return { cycle, sales: of(IDS.SALES_EMP), mkt: of(IDS.MKT_EMP) };
  }

  it('HR Team Lead: can run cycles and complete the HR evaluation stage', async () => {
    const { sales } = await openCycle();
    as(P.salesLead);
    await hrApi.actOnReview(sales.id, { stage: 'manager', manager_rating: 4, manager_feedback: 'Solid quarter' });
    as(P.hrLead);
    const out = await hrApi.actOnReview(sales.id, { stage: 'hr', final_rating: 4, hr_notes: 'Calibrated' });
    expect(out.status).not.toBe('pending_hr');
  });

  it('Sales Team Lead (team evaluation): can evaluate own report, not other departments, not the HR stage', async () => {
    const { sales, mkt } = await openCycle();
    as(P.salesLead);
    expect((await hrApi.actOnReview(sales.id, { stage: 'manager', manager_rating: 4, manager_feedback: 'Good' })).status).toBe('pending_hr');
    await expectStatus(hrApi.actOnReview(mkt.id, { stage: 'manager', manager_rating: 1, manager_feedback: 'x' }), 403);
    await expectStatus(hrApi.actOnReview(sales.id, { stage: 'hr', final_rating: 5, hr_notes: 'x' }), 403);
    await expectStatus(hrApi.createReviewCycle({ name: 'x', cycle_type: 'quarterly', period_start: '2026-10-01', period_end: '2026-12-31', due_date: '2026-12-20' }), 403);
  });

  it('HR Employee: cannot create cycles or write the HR evaluation stage (HR administrator only)', async () => {
    const { sales } = await openCycle();
    as(P.salesLead);
    await hrApi.actOnReview(sales.id, { stage: 'manager', manager_rating: 4, manager_feedback: 'Good' });
    as(P.hrEmp);
    await expectStatus(hrApi.createReviewCycle({ name: 'x', cycle_type: 'quarterly', period_start: '2026-10-01', period_end: '2026-12-31', due_date: '2026-12-20' }), 403);
    await expectStatus(hrApi.actOnReview(sales.id, { stage: 'hr', final_rating: 5, hr_notes: 'x' }), 403);
    await expectStatus(hrApi.performanceReviews({ profile_id: IDS.SALES_EMP }), 403);
  });
});

describe('HR role QA — 6. HRMS directory, attendance and analytics', () => {
  beforeEach(setupHrms);
  afterEach(() => __setHrActorForTests(null));

  it('HR Team Lead: sees everybody, can enter manual attendance and manage holidays', async () => {
    as(P.hrLead);
    expect((await hrApi.employees()).items?.length ?? (await hrApi.employees() as unknown as unknown[]).length).toBeGreaterThanOrEqual(8);
    const rec = await hrApi.manualAttendance({ profile_id: IDS.SALES_EMP, work_date: '2026-12-01', check_in_time: '10:00', check_out_time: '18:00', reason: 'Biometric down' });
    expect(rec.profile_id).toBe(IDS.SALES_EMP);
    await hrApi.saveHoliday({ holiday_date: '2026-12-25', name: 'Christmas' });
    await hrApi.analytics();
  });

  it('HR Employee: can read the directory and analytics but not do attendance administration', async () => {
    as(P.hrEmp);
    const list = await hrApi.employees();
    expect(JSON.stringify(list)).toContain(IDS.MKT_EMP);
    await hrApi.analytics();
    await expectStatus(
      hrApi.manualAttendance({ profile_id: IDS.SALES_EMP, work_date: '2026-12-01', check_in_time: '10:00', check_out_time: '18:00', reason: 'x' }),
      403,
    );
    await expectStatus(hrApi.saveHoliday({ holiday_date: '2026-12-25', name: 'Christmas' }), 403);
    await expectStatus(hrApi.attendanceAudit(), 403);
  });

  it('Sales Team Lead: directory limited to self and reports; no analytics; no other-department attendance', async () => {
    as(P.salesLead);
    const json = JSON.stringify(await hrApi.employees());
    expect(json).toContain(IDS.SALES_EMP);
    expect(json).not.toContain(IDS.MKT_EMP);
    expect(json).not.toContain(IDS.HR_EMP);
    await expectStatus(hrApi.analytics(), 403);
    await expectStatus(hrApi.attendanceRecords({ profile_id: IDS.MKT_EMP }), 403);
    const people = (await hrApi.people()).map((p) => p.id);
    expect(people).not.toContain(IDS.MKT_EMP);
  });

  it('Monthly attendance summary: staff see themselves, managers their reports, HR and Finance everyone', async () => {
    const ids = async (profileId?: string) => (await hrApi.attendanceSummary(2026, 12, profileId)).rows.map((r) => r.profile_id).sort();
    as(P.salesEmp);
    expect(await ids()).toEqual([IDS.SALES_EMP]);
    expect(await ids(IDS.SALES_EMP)).toEqual([IDS.SALES_EMP]);
    await expectStatus(ids(IDS.MKT_EMP), 403);
    as(P.salesLead);
    const team = await ids();
    expect(team).toContain(IDS.SALES_EMP);
    expect(team).not.toContain(IDS.MKT_EMP);
    expect(await ids(IDS.SALES_EMP)).toEqual([IDS.SALES_EMP]);
    await expectStatus(ids(IDS.MKT_EMP), 403);
    for (const p of [P.hrLead, P.hrEmp, P.finLead, P.admin]) {
      as(p);
      expect(await ids()).toEqual(expect.arrayContaining([IDS.SALES_EMP, IDS.MKT_EMP]));
    }
  });

  it('Inactive HR user: the Edge Function identity gate refuses a deactivated profile', async () => {
    clearHrIdentityCaches();
    const fakeFetch = (async () =>
      new Response(JSON.stringify([{ id: IDS.HR_INACTIVE, email: P.hrInactive.email, status: 'deactivated', department_code: 'hr', org_role: 'team_lead' }]), {
        status: 200,
      })) as unknown as typeof fetch;
    await expect(
      lookupActor(P.hrInactive.email, {
        googleClientId: 'x',
        allowedDomains: ['digosolution.com'],
        sharedSupabaseUrl: 'http://directory.invalid',
        sharedSupabaseAnonKey: 'anon',
        fetch: fakeFetch,
      }),
    ).rejects.toMatchObject({ status: 403, code: 'ACCOUNT_DEACTIVATED' });
  });
});

// ---------------------------------------------------------------------------
// 7. Database enforcement (static read of migrations — nothing is executed)
// ---------------------------------------------------------------------------

describe('HR role QA — 7. RLS / migrations (static)', () => {
  const sql = (name: string) => readFileSync(resolve(process.cwd(), 'supabase/migrations', name), 'utf8');

  it('leave approval is HR-only in the database trigger (029 rebuild of tg_leave_requests_enforce)', () => {
    const m029 = sql('029_hrms_core_modules.sql');
    expect(m029).toMatch(/IF NOT public\.can_approve_leave\(\) THEN\s+RAISE EXCEPTION 'Only HR can approve or reject leave requests'/);
    const m015 = sql('015_hr_only_leave_enforcement.sql');
    expect(m015).toMatch(/d\.code = 'hr' AND public\.has_permission\('leave\.approve'\)/);
  });

  it('salary / payroll tables are closed to browser roles (service-role Edge Function only)', () => {
    const m029 = sql('029_hrms_core_modules.sql');
    expect(m029).toMatch(/REVOKE ALL ON public\.%I FROM anon, authenticated/);
    expect(m029).toMatch(/hr_salary_structures/);
    expect(m029).toMatch(/hr_payroll_runs/);
  });

  it('employee email accounts can only be provisioned by an active Admin (Edge Function)', () => {
    const fn = readFileSync(resolve(process.cwd(), 'supabase/functions/provision-employee-email/index.ts'), 'utf8');
    expect(fn).toMatch(/Only active Admins can provision employee emails/);
  });

  it('handover RPCs scope Team Leads to employees of their own department', () => {
    const m033 = sql('033_employee_handover.sql');
    expect(m033).toMatch(/current_org_role\(\) = 'team_lead'\s+AND coalesce\(\(SELECT org_role FROM public\.profiles WHERE id = p_user\), 'employee'\) = 'employee'\s+AND public\.handover_department_of\(p_user\) = public\.handover_department_of\(auth\.uid\(\)\)/);
  });

  // BUG (supabase/migrations/015_hr_only_leave_enforcement.sql:100-127): the
  // `DROP POLICY / CREATE POLICY leave_requests_select|leave_requests_update`
  // statements sit *inside* the plpgsql body of tg_leave_requests_enforce (before
  // its closing `END IF; RETURN NEW; END; $$;`). They never ran at migration time
  // (029 later replaced the function body), so the live policies are still the
  // 006 ones: Team Leads have no SELECT on leave_requests in the database even
  // though the product rule (and the UI) says they may view their team's leave.
  // Fixed in 034: the Team Lead read policy is created at top level and scoped
  // to the Team Lead's own department (not every department's leave).
  it('migration 034 creates a top-level leave_requests_select policy scoped to the Team Lead department', () => {
    const m034 = sql('034_role_access_hardening.sql');
    const start = m034.indexOf('CREATE POLICY leave_requests_select');
    expect(start).toBeGreaterThan(-1);
    const stmt = m034.slice(start, m034.indexOf(';', start));
    expect(stmt).toMatch(/leave\.comment/);
    expect(stmt).toMatch(/handover_department_of\(user_id\) = public\.handover_department_of\(auth\.uid\(\)\)/);
    // It is not inside a $$-quoted function or DO body: the $$ markers before it pair up.
    const before = m034.slice(0, start);
    expect((before.match(/\$\$/g) ?? []).length % 2).toBe(0);
  });
});
