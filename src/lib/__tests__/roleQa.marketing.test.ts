/**
 * Role QA: Digital Marketing (Marketing Team Lead + Marketing Employee).
 *
 * Negative actors: a Sales employee, a Sales Team Lead, an HR employee, a
 * Finance employee, and non-active marketing users (UserStatus has no 'inactive';
 * the stored value for a deactivated account is 'deactivated').
 *
 * Layers, in order:
 *   1. permission set      (resolvePermissions / resolveOrgRole / canViewDepartmentRecords)
 *   2. visible nav         (getVisibleNavItems)
 *   3. route guards        (the RoleGuard / EmployeePortalGuard / AdminGuard props declared in App.tsx)
 *   4. service reads       (dmService snapshot, cmsService lists, crmStore Sales/HR/Finance reads)
 *   5. service writes      (projects, tasks, content, blogs, careers, partner listings)
 *   6. backend parity      (edge-function guards, migrations)
 *
 * Tests named "BUG:" are `it.fails`: they assert the correct behaviour and
 * currently fail because the app grants the wrong access. They are kept so the
 * suite turns red when a fix lands without removing the marker.
 */
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '@/types/crm';

const authState: { profile: Profile | null } = { profile: null };

vi.mock('@/context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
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

import { crmStore, setAuthenticatedActorProfile } from '@/lib/crmStore';
import { cmsService, loadCmsDb, saveCmsDb } from '@/lib/cmsService';
import {
  PERMISSIONS,
  canViewDepartmentRecords,
  resolveOrgRole,
  resolvePermissions,
  type PermissionCode,
} from '@/lib/rbac/permissions';
import { getVisibleNavItems } from '@/lib/rbac/navConfig';
import { RoleGuard } from '@/components/auth/RoleGuard';
import { ToastProvider } from '@/context/ToastContext';
import { EmployeePortalGuard } from '@/components/auth/EmployeePortalGuard';
import { AdminGuard } from '@/components/auth/AdminGuard';
import { dmService, resetLocalDmState, toDmActor, __setDmServerUnavailableForTests } from '@/lib/marketing/dmService';
import type { DmCommand } from '@/lib/marketing/dmDomain';
import type { DmProject, DmTask, SocialContent } from '@/types/marketing';
import { canPublishContent } from '../../../supabase/functions/_shared/marketing/socialPublishing.ts';
import { canGenerateFor } from '../../../supabase/functions/_shared/marketing/socialAi.ts';
import { isMarketingParticipant } from '../../../supabase/functions/_shared/marketing/identity.ts';
import { seedCmsTestState, seedCrmTestState, TEST_USERS } from './testFixtures';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = path.resolve(__dirname, '../../..');
const SESSION_KEY = 'digo_sales_crm_active_user_v1';

const MKT_EMP_2 = 'a1a1a1a1-0000-4000-8000-000000000002';
const MKT_EMP_1 = 'a1a1a1a1-0000-4000-8000-000000000001';
const MKT_INACTIVE = 'a1a1a1a1-0000-4000-8000-000000000003';

let mktLead: Profile;
let mktEmp: Profile;
let mktEmp2: Profile;
let mktInactive: Profile;
let mktInactiveLead: Profile;
let salesEmp: Profile;
let salesLead: Profile;
let hrEmp: Profile;
let financeEmp: Profile;

function actAs(profile: Profile) {
  window.localStorage.setItem(SESSION_KEY, profile.id);
  setAuthenticatedActorProfile(profile);
  authState.profile = profile;
}

function mk(base: Partial<Profile> & Pick<Profile, 'id' | 'email' | 'full_name'>, dept: string, orgRole: Profile['org_role'], status: Profile['status'] = 'active'): Profile {
  const nowIso = new Date().toISOString();
  return {
    role: dept as Profile['role'],
    created_at: nowIso,
    updated_at: nowIso,
    ...base,
    department_code: dept as Profile['department_code'],
    org_role: orgRole,
    status,
  } as Profile;
}

async function dm<T>(profile: Profile, command: DmCommand): Promise<T> {
  return dmService.execute<T>(profile, command);
}

beforeEach(async () => {
  window.localStorage.clear();
  await seedCrmTestState();
  seedCmsTestState();
  resetLocalDmState();
  __setDmServerUnavailableForTests(true);

  const db = crmStore.loadLocalDb();
  const byId = (id: string) => db.profiles.find((p) => p.id === id)!;

  mktLead = mk(byId(TEST_USERS.MARKETING_AAYUSHA), 'marketing', 'team_lead');
  mktEmp = mk({ id: MKT_EMP_1, email: 'mina.mkt@digosolution.com', full_name: 'Mina Marketer' }, 'marketing', 'employee');
  mktEmp2 = mk({ id: MKT_EMP_2, email: 'kiran.mkt@digosolution.com', full_name: 'Kiran Content' }, 'marketing', 'employee');
  mktInactive = mk({ id: MKT_INACTIVE, email: 'rita.mkt@digosolution.com', full_name: 'Rita Former' }, 'marketing', 'employee', 'deactivated');
  mktInactiveLead = { ...mktLead, status: 'deactivated' };
  salesEmp = mk(byId(TEST_USERS.SALES_SITA), 'sales', 'employee');
  salesLead = mk(byId(TEST_USERS.SALES_RAMESH), 'sales', 'team_lead');
  hrEmp = mk(byId(TEST_USERS.HR_PRAKASH), 'hr', 'employee');
  financeEmp = mk(byId(TEST_USERS.ACCOUNTS_SARITA), 'finance', 'employee');

  const replaced = new Map([mktLead, salesEmp, salesLead, hrEmp, financeEmp].map((p) => [p.id, p]));
  db.profiles = [...db.profiles.map((p) => replaced.get(p.id) ?? p), mktEmp, mktEmp2, mktInactive];
  crmStore.saveLocalDb(db);
  authState.profile = null;
});

afterEach(() => {
  authState.profile = null;
});

// ===========================================================================
// 1. Permission set
// ===========================================================================

const SALES_HR_FINANCE_ADMIN_PERMS: PermissionCode[] = [
  PERMISSIONS.LEAD_MANAGE,
  PERMISSIONS.QUOTATION_MANAGE,
  PERMISSIONS.PARTNER_ONBOARDING_MANAGE,
  PERMISSIONS.INQUIRY_VIEW_ASSIGNED,
  PERMISSIONS.INVOICE_VIEW_OWN_CLIENTS,
  PERMISSIONS.CLIENT_VIEW_ALL,
  PERMISSIONS.INVOICE_MANAGE,
  PERMISSIONS.QUOTATION_VIEW,
  PERMISSIONS.INVOICE_FOLLOWUP_MANAGE,
  PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY,
  PERMISSIONS.EMPLOYEE_EDIT_HR,
  PERMISSIONS.JOB_APPLICATION_MANAGE,
  PERMISSIONS.LEAVE_APPROVE,
  PERMISSIONS.RECRUITMENT_MANAGE,
  PERMISSIONS.SALARY_MANAGE,
  PERMISSIONS.PAYROLL_RUN,
  PERMISSIONS.PAYROLL_APPROVE,
  PERMISSIONS.ATTENDANCE_MANAGE,
  PERMISSIONS.EVALUATION_WRITE_HR,
  PERMISSIONS.EVALUATION_READ_ALL,
  PERMISSIONS.EMPLOYEE_MANAGE,
  PERMISSIONS.PERMISSION_MANAGE,
  PERMISSIONS.AUDIT_VIEW,
  PERMISSIONS.EMAIL_PROVISION_MANAGE,
  PERMISSIONS.INQUIRY_MANAGE,
  PERMISSIONS.TICKET_MANAGE,
];

describe('1. Permission set', () => {
  it('Marketing Team Lead CAN: blog.write + blog.publish + project.manage + team-lead extras + common', () => {
    const perms = resolvePermissions(mktLead);
    expect(resolveOrgRole(mktLead)).toBe('team_lead');
    for (const p of [
      PERMISSIONS.BLOG_WRITE,
      PERMISSIONS.BLOG_PUBLISH,
      PERMISSIONS.PROJECT_MANAGE,
      PERMISSIONS.PROJECT_REPORT_WRITE,
      PERMISSIONS.CAREER_MANAGE,
      PERMISSIONS.PARTNER_LISTING_MANAGE,
      PERMISSIONS.TARGET_MANAGE,
      PERMISSIONS.LEAVE_COMMENT,
      PERMISSIONS.EVALUATION_WRITE_TEAM,
      PERMISSIONS.LEAVE_APPLY,
      PERMISSIONS.REQUEST_CREATE,
      PERMISSIONS.PROFILE_VIEW_OWN,
      PERMISSIONS.SALARY_VIEW_OWN,
    ]) {
      expect(perms.has(p), p).toBe(true);
    }
  });

  it('Marketing Team Lead CANNOT: any Sales / HR / Finance / Support / Admin permission', () => {
    const perms = resolvePermissions(mktLead);
    for (const p of SALES_HR_FINANCE_ADMIN_PERMS) expect(perms.has(p), p).toBe(false);
  });

  it('Marketing Employee CAN: blog.write, project_report.write, career.manage, partner_listing.manage, common', () => {
    const perms = resolvePermissions(mktEmp);
    expect(resolveOrgRole(mktEmp)).toBe('employee');
    for (const p of [
      PERMISSIONS.BLOG_WRITE,
      PERMISSIONS.PROJECT_REPORT_WRITE,
      PERMISSIONS.CAREER_MANAGE,
      PERMISSIONS.PARTNER_LISTING_MANAGE,
      PERMISSIONS.LEAVE_APPLY,
      PERMISSIONS.REQUEST_CREATE,
      PERMISSIONS.SALARY_VIEW_OWN,
    ]) {
      expect(perms.has(p), p).toBe(true);
    }
  });

  it('Marketing Employee CANNOT: blog.publish, project.manage, team-lead extras, or other departments', () => {
    const perms = resolvePermissions(mktEmp);
    for (const p of [
      PERMISSIONS.BLOG_PUBLISH,
      PERMISSIONS.PROJECT_MANAGE,
      PERMISSIONS.TARGET_MANAGE,
      PERMISSIONS.LEAVE_COMMENT,
      PERMISSIONS.EVALUATION_WRITE_TEAM,
      ...SALES_HR_FINANCE_ADMIN_PERMS,
    ]) {
      expect(perms.has(p), p).toBe(false);
    }
    // A legacy marketing profile with no org_role must not gain lead powers either.
    const legacy = resolvePermissions({ role: 'marketing', status: 'active' });
    expect(legacy.has(PERMISSIONS.BLOG_PUBLISH)).toBe(false);
    expect(legacy.has(PERMISSIONS.PROJECT_MANAGE)).toBe(false);
  });

  it('only a MARKETING Team Lead gets blog.publish / project.manage (Sales Team Lead does not)', () => {
    const salesLeadPerms = resolvePermissions(salesLead);
    expect(salesLeadPerms.has(PERMISSIONS.BLOG_PUBLISH)).toBe(false);
    expect(salesLeadPerms.has(PERMISSIONS.PROJECT_MANAGE)).toBe(false);
    expect(salesLeadPerms.has(PERMISSIONS.BLOG_WRITE)).toBe(false);
    const salesPerms = resolvePermissions(salesEmp);
    for (const p of [PERMISSIONS.BLOG_WRITE, PERMISSIONS.CAREER_MANAGE, PERMISSIONS.PARTNER_LISTING_MANAGE, PERMISSIONS.PROJECT_REPORT_WRITE]) {
      expect(salesPerms.has(p), p).toBe(false);
    }
  });

  it('department-wide visibility: Marketing Lead only for marketing; employee never; inactive never', () => {
    expect(canViewDepartmentRecords(mktLead, 'marketing')).toBe(true);
    for (const d of ['sales', 'hr', 'finance', 'support', 'admin'] as const) {
      expect(canViewDepartmentRecords(mktLead, d), d).toBe(false);
    }
    expect(canViewDepartmentRecords(mktEmp, 'marketing')).toBe(false);
    expect(canViewDepartmentRecords(mktInactiveLead, 'marketing')).toBe(false);
    expect(canViewDepartmentRecords(salesLead, 'marketing')).toBe(false);
  });

  it('inactive marketing users (employee and team lead) resolve to an empty permission set', () => {
    expect(resolvePermissions(mktInactive).size).toBe(0);
    expect(resolvePermissions(mktInactiveLead).size).toBe(0);
  });
});

// ===========================================================================
// 2. Visible navigation
// ===========================================================================

const navPaths = (p: Profile) =>
  getVisibleNavItems(resolvePermissions(p), { isAdmin: false, orgRole: resolveOrgRole(p) }).map((n) => n.path);

const MARKETING_ROUTES = [
  '/marketing',
  '/marketing/blogs',
  '/marketing/projects',
  '/marketing/tasks',
  '/marketing/social',
  '/marketing/team',
  '/marketing/careers',
  '/marketing/partners',
];
const FOREIGN_NAV = [
  '/dashboard', '/leads/pipeline', '/clients', '/follow-ups', '/daily-progress', '/sales/partner-onboarding',
  '/hr', '/hr/leave', '/hr/applications', '/hr/recruitment', '/finance', '/finance/billing', '/finance/aws-cleaner',
  '/handoff', '/support', '/support/tickets', '/support/inquiries', '/admin', '/admin/team', '/admin/audit-security',
];

describe('2. Visible navigation', () => {
  it('Marketing Team Lead sees every marketing item plus team-lead workspace and handover', () => {
    const paths = navPaths(mktLead);
    for (const p of MARKETING_ROUTES) expect(paths, p).toContain(p);
    expect(paths).toContain('/team');
    expect(paths).toContain('/team/handover');
    expect(paths).toContain('/me/leave');
    expect(paths).not.toContain('/me/requests');
  });

  it('Marketing Team Lead does not see Sales / HR / Finance / Support / Admin items', () => {
    const paths = navPaths(mktLead);
    for (const p of FOREIGN_NAV) expect(paths, p).not.toContain(p);
    expect(paths.some((p) => p.startsWith('/admin'))).toBe(false);
  });

  it('Marketing Employee sees overview, blogs, projects, tasks, social, careers, partners and /me', () => {
    const paths = navPaths(mktEmp);
    for (const p of MARKETING_ROUTES.filter((r) => r !== '/marketing/team')) expect(paths, p).toContain(p);
    expect(paths).toContain('/me/leave');
    expect(paths).not.toContain('/me/requests');
  });

  it('Marketing Employee does not see Team Management, /team, handover, or any foreign item', () => {
    const paths = navPaths(mktEmp);
    expect(paths).not.toContain('/marketing/team');
    expect(paths).not.toContain('/team');
    expect(paths).not.toContain('/team/handover');
    for (const p of FOREIGN_NAV) expect(paths, p).not.toContain(p);
  });

  it('other-department users get no marketing items; inactive marketing users get no items needing a permission', () => {
    for (const p of [salesEmp, salesLead, hrEmp, financeEmp]) {
      const paths = navPaths(p);
      for (const r of MARKETING_ROUTES) expect(paths, `${p.email} ${r}`).not.toContain(r);
    }
    const inactive = getVisibleNavItems(resolvePermissions(mktInactive), { isAdmin: false, orgRole: 'employee' });
    expect(inactive.filter((n) => n.anyOf.length > 0)).toEqual([]);
  });
});

// ===========================================================================
// 3. Route guards (guard props are read from App.tsx so the test follows it)
// ===========================================================================

interface RouteGuardSpec {
  permissions: PermissionCode[];
  orgRoles: string[];
  portal: string | null;
  admin: boolean;
  /** RoleGuard present (otherwise only the portal/admin guard applies). */
  roleGuard: boolean;
}

const APP_SRC = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');

function guardSpecFor(routePath: string): RouteGuardSpec {
  const start = APP_SRC.indexOf(`path="${routePath}"`);
  if (start < 0) throw new Error(`Route ${routePath} not found in App.tsx`);
  const next = APP_SRC.indexOf('path="', start + 6);
  const block = APP_SRC.slice(start, next < 0 ? undefined : next);
  const permBlock = /requiredPermission=\{([^}]*)\}/.exec(block)?.[1] ?? '';
  const roleBlock = /requiredOrgRole=\{([^}]*)\}/.exec(block)?.[1] ?? '';
  const permissions = [...permBlock.matchAll(/PERMISSIONS\.([A-Z_]+)/g)].map(
    (m) => PERMISSIONS[m[1] as keyof typeof PERMISSIONS] as PermissionCode,
  );
  return {
    permissions,
    orgRoles: [...roleBlock.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]),
    portal: /EmployeePortalGuard department="([a-z]+)"/.exec(block)?.[1] ?? null,
    admin: block.includes('<AdminGuard>'),
    roleGuard: block.includes('<RoleGuard'),
  };
}

const LocationProbe: React.FC<{ sink: { path: string } }> = ({ sink }) => {
  sink.path = useLocation().pathname;
  return null;
};

async function visit(profile: Profile, routePath: string): Promise<{ allowed: boolean; landed: string }> {
  const spec = guardSpecFor(routePath);
  authState.profile = profile;
  let el: React.ReactElement = React.createElement('div', null, 'ALLOWED');
  if (spec.roleGuard) {
    el = React.createElement(RoleGuard, {
      requiredPermission: spec.permissions.length ? spec.permissions : undefined,
      requiredOrgRole: spec.orgRoles.length ? (spec.orgRoles as Array<'admin' | 'team_lead' | 'employee'>) : undefined,
      children: el,
    });
  }
  if (spec.portal) el = React.createElement(EmployeePortalGuard, { department: spec.portal, children: el });
  if (spec.admin) el = React.createElement(AdminGuard, { children: el });

  const sink = { path: '' };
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
          { initialEntries: [routePath] },
          React.createElement(LocationProbe, { sink }),
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: routePath, element: el }),
            React.createElement(Route, { path: '*', element: React.createElement('div', null, 'REDIRECTED') }),
          ),
        ),
      ),
    );
  });
  const allowed = container.textContent === 'ALLOWED';
  await act(async () => root?.unmount());
  container.remove();
  return { allowed, landed: sink.path };
}

const ME_ROUTES = ['/me/leave', '/me/payslips', '/me/attendance'];
const FOREIGN_ROUTES = ['/leads/pipeline', '/clients', '/hr', '/hr/leave', '/hr/applications', '/finance', '/finance/billing', '/admin'];

describe('3. Route guards', () => {
  it('Marketing Team Lead CAN open every /marketing/* route and /me/*', async () => {
    for (const r of [...MARKETING_ROUTES, ...ME_ROUTES, '/team', '/team/handover']) {
      expect((await visit(mktLead, r)).allowed, r).toBe(true);
    }
  });

  it('Marketing Employee CAN open marketing routes except /marketing/team, and /me/*', async () => {
    for (const r of [...MARKETING_ROUTES.filter((x) => x !== '/marketing/team'), ...ME_ROUTES]) {
      expect((await visit(mktEmp, r)).allowed, r).toBe(true);
    }
  });

  it('Marketing Employee CANNOT open /marketing/team, /team or /team/handover (redirected to /marketing)', async () => {
    for (const r of ['/marketing/team', '/team', '/team/handover']) {
      const res = await visit(mktEmp, r);
      expect(res.allowed, r).toBe(false);
      expect(res.landed, r).toBe('/marketing');
    }
  });

  it('neither marketing role can open Sales / HR / Finance / Admin routes', async () => {
    for (const p of [mktLead, mktEmp]) {
      for (const r of FOREIGN_ROUTES) {
        const res = await visit(p, r);
        expect(res.allowed, `${p.org_role} ${r}`).toBe(false);
        expect(res.landed, `${p.org_role} ${r}`).toBe('/marketing');
      }
    }
  });

  it('other departments and inactive marketing users cannot open /marketing/* routes', async () => {
    for (const p of [salesEmp, salesLead, hrEmp, financeEmp, mktInactive, mktInactiveLead]) {
      for (const r of MARKETING_ROUTES) {
        expect((await visit(p, r)).allowed, `${p.email}/${p.status} ${r}`).toBe(false);
      }
    }
  });
});

// ===========================================================================
// 4 + 5. Digital Marketing workspace (projects, tasks, social content)
// ===========================================================================

async function seedWorkspace() {
  // Lead creates a project with Mina; a second project with Kiran only.
  const projA = await dm<DmProject>(mktLead, {
    type: 'project.create',
    input: { name: 'Spring SEO', member_ids: [mktEmp.id] },
  });
  const projB = await dm<DmProject>(mktLead, {
    type: 'project.create',
    input: { name: 'Winter Ads', member_ids: [mktEmp2.id] },
  });
  const taskMina = await dm<DmTask>(mktLead, {
    type: 'task.create',
    input: { project_id: projA.id, title: 'Keyword research', assignee_id: mktEmp.id },
  });
  const taskTeamA = await dm<DmTask>(mktLead, {
    type: 'task.create',
    input: { project_id: projA.id, title: 'Unassigned team task' },
  });
  const taskKiran = await dm<DmTask>(mktLead, {
    type: 'task.create',
    input: { project_id: projB.id, title: 'Ad copy', assignee_id: mktEmp2.id },
  });
  const contentKiran = await dm<SocialContent>(mktEmp2, {
    type: 'content.create',
    input: { title: 'Kiran private idea', brand: 'Digo', platform: 'facebook' },
  });
  return { projA, projB, taskMina, taskTeamA, taskKiran, contentKiran };
}

describe('4. Workspace reads (data isolation)', () => {
  it('Marketing Team Lead sees every project, task and content item and has lead capabilities', async () => {
    const s = await seedWorkspace();
    const snap = await dmService.getSnapshot(mktLead);
    expect(snap.capabilities).toMatchObject({ isLead: true, canCreateProject: true, canManageTeam: true });
    expect(snap.projects.map((p) => p.id).sort()).toEqual([s.projA.id, s.projB.id].sort());
    expect(snap.tasks).toHaveLength(3);
    expect(snap.contents.map((c) => c.id)).toContain(s.contentKiran.id);
  });

  it('Marketing Employee sees own tasks and own-team tasks only, not other projects / content', async () => {
    const s = await seedWorkspace();
    const snap = await dmService.getSnapshot(mktEmp);
    expect(snap.capabilities).toMatchObject({ isLead: false, canCreateProject: false, canManageTeam: false });
    expect(snap.projects.map((p) => p.id)).toEqual([s.projA.id]);
    expect(snap.tasks.map((t) => t.id).sort()).toEqual([s.taskMina.id, s.taskTeamA.id].sort());
    expect(snap.tasks.some((t) => t.id === s.taskKiran.id)).toBe(false);
    expect(snap.contents.some((c) => c.id === s.contentKiran.id)).toBe(false);
    expect(snap.activities.every((a) => a.project_id !== s.projB.id)).toBe(true);
  });

  it('assignment directory contains only active marketing members', async () => {
    const snap = await dmService.getSnapshot(mktLead);
    const ids = snap.members.map((m) => m.id).sort();
    expect(ids).toEqual([mktLead.id, mktEmp.id, mktEmp2.id].sort());
  });

  it('other departments (Sales employee, Sales Team Lead, HR, Finance) are refused the workspace', async () => {
    for (const p of [salesEmp, salesLead, hrEmp, financeEmp]) {
      await expect(dmService.getSnapshot(p), p.email).rejects.toThrow(/only available to the Marketing department/);
      await expect(
        dm(p, { type: 'content.create', input: { title: 'x', brand: 'Digo', platform: 'facebook' } }),
        p.email,
      ).rejects.toThrow(/only available to the Marketing department/);
    }
  });

  // BUG: dmService.toDmActor (src/lib/marketing/dmService.ts:42) drops `status`,
  // and isDmParticipant / isDmLead (src/lib/marketing/dmDomain.ts:193-199) never
  // check it, so a deactivated marketer still reads the workspace through the
  // service layer (local backend). RLS (dm_is_participant) and the Edge identity
  // module do check status.
  it('inactive Marketing Employee is refused the workspace snapshot', async () => {
    await seedWorkspace();
    await expect(dmService.getSnapshot(mktInactive)).rejects.toThrow(/DEACTIVATED|FORBIDDEN|UNAUTHORIZED/);
  });
});

describe('5. Workspace writes', () => {
  it('Marketing Team Lead CAN create projects, add marketing members, assign / reassign tasks and delete', async () => {
    const s = await seedWorkspace();
    const updated = await dm<DmProject>(mktLead, {
      type: 'project.update',
      id: s.projA.id,
      patch: { member_ids: [mktEmp.id, mktEmp2.id] },
    });
    expect(updated.member_ids).toEqual(expect.arrayContaining([mktEmp.id, mktEmp2.id]));
    const re = await dm<DmTask>(mktLead, { type: 'task.update', id: s.taskTeamA.id, patch: { assignee_id: mktEmp2.id } });
    expect(re.assignee_id).toBe(mktEmp2.id);
    await dm(mktLead, { type: 'task.delete', id: re.id });
    const snap = await dmService.getSnapshot(mktLead);
    expect(snap.tasks.some((t) => t.id === re.id)).toBe(false);
  });

  it('Marketing Team Lead CANNOT assign tasks or project seats outside marketing (Sales / inactive users)', async () => {
    const s = await seedWorkspace();
    for (const outsider of [salesEmp.id, hrEmp.id, mktInactive.id]) {
      await expect(
        dm(mktLead, { type: 'task.create', input: { project_id: s.projA.id, title: 't', assignee_id: outsider } }),
        outsider,
      ).rejects.toThrow(/active Digital Marketing team member/);
      await expect(
        dm(mktLead, { type: 'project.update', id: s.projA.id, patch: { member_ids: [mktEmp.id, outsider] } }),
        outsider,
      ).rejects.toThrow(/active Digital Marketing team member/);
    }
  });

  it('Marketing Employee CANNOT create / delete projects, create or assign tasks, or approve work', async () => {
    const s = await seedWorkspace();
    await expect(dm(mktEmp, { type: 'project.create', input: { name: 'Rogue' } })).rejects.toThrow(/Only the Lead Marketer can create projects/);
    await expect(dm(mktEmp, { type: 'project.delete', id: s.projA.id })).rejects.toThrow(/FORBIDDEN|Only the Lead Marketer/);
    await expect(
      dm(mktEmp, { type: 'project.update', id: s.projA.id, patch: { member_ids: [mktEmp.id, mktEmp2.id] } }),
    ).rejects.toThrow(/Lead Marketer or project owner/);
    await expect(
      dm(mktEmp, { type: 'task.create', input: { project_id: s.projA.id, title: 'self-made' } }),
    ).rejects.toThrow(/Lead Marketer or project owner can create tasks/);
    await expect(
      dm(mktEmp, { type: 'task.update', id: s.taskTeamA.id, patch: { assignee_id: mktEmp.id } }),
    ).rejects.toThrow(/Only the Lead Marketer or project owner/);
    await expect(dm(mktEmp, { type: 'task.delete', id: s.taskMina.id })).rejects.toThrow(/Lead Marketer or project owner/);
    // Cannot self-complete: completion is a review decision.
    await dm(mktEmp, { type: 'task.move', id: s.taskMina.id, status: 'in_progress' });
    await expect(dm(mktEmp, { type: 'task.move', id: s.taskMina.id, status: 'completed' })).rejects.toThrow(/cannot move/);
    await dm(mktEmp, { type: 'task.move', id: s.taskMina.id, status: 'in_review' });
    await expect(dm(mktEmp, { type: 'task.review', id: s.taskMina.id, decision: 'approve' })).rejects.toThrow(/review submitted work/);
    // Lead approves.
    const done = await dm<DmTask>(mktLead, { type: 'task.review', id: s.taskMina.id, decision: 'approve' });
    expect(done.status).toBe('completed');
  });

  it("Marketing Employee CAN progress own task; CANNOT touch another team's task (not found)", async () => {
    const s = await seedWorkspace();
    const p = await dm<DmTask>(mktEmp, { type: 'task.update', id: s.taskMina.id, patch: { progress: 40 } });
    expect(p.progress).toBe(40);
    await expect(dm(mktEmp, { type: 'task.update', id: s.taskKiran.id, patch: { progress: 10 } })).rejects.toThrow(/Task not found/);
    await expect(dm(mktEmp, { type: 'comment.add', entity_type: 'task', entity_id: s.taskKiran.id, body: 'peek' })).rejects.toThrow(/Task not found/);
  });

  it('Marketing Employee CAN draft social content for self; CANNOT assign creator / reviewer or approve', async () => {
    const s = await seedWorkspace();
    const own = await dm<SocialContent>(mktEmp, {
      type: 'content.create',
      input: { title: 'Mina post', brand: 'Digo', platform: 'instagram', caption: 'Hello' },
    });
    expect(own.creator_id).toBe(mktEmp.id);
    expect(own.reviewer_id).toBe(mktLead.id);
    await expect(
      dm(mktEmp, { type: 'content.create', input: { title: 'for Kiran', brand: 'Digo', platform: 'facebook', creator_id: mktEmp2.id } }),
    ).rejects.toThrow(/Only the Lead Marketer can assign content/);
    await expect(
      dm(mktEmp, { type: 'content.create', input: { title: 'self review', brand: 'Digo', platform: 'facebook', reviewer_id: mktEmp2.id } }),
    ).rejects.toThrow(/Only the Lead Marketer can choose the reviewer/);
    await dm(mktEmp, { type: 'content.move', id: own.id, status: 'planned' });
    await dm(mktEmp, { type: 'content.move', id: own.id, status: 'content_creation' });
    await dm(mktEmp, { type: 'content.move', id: own.id, status: 'internal_review' });
    await expect(dm(mktEmp, { type: 'content.review', id: own.id, decision: 'approve' })).rejects.toThrow(/assigned reviewer or the Lead Marketer/);
    await expect(dm(mktEmp, { type: 'content.move', id: own.id, status: 'approved' })).rejects.toThrow(/cannot move/);
    await expect(dm(mktEmp, { type: 'content.move', id: own.id, status: 'published' })).rejects.toThrow(/cannot move/);
    // Locked once submitted.
    await expect(dm(mktEmp, { type: 'content.update', id: own.id, patch: { caption: 'sneaky' } })).rejects.toThrow(/locked/);
    // Cannot see / delete Kiran's content.
    await expect(dm(mktEmp, { type: 'content.delete', id: s.contentKiran.id })).rejects.toThrow(/not found/);
    // Lead approves and publishes.
    const approved = await dm<SocialContent>(mktLead, { type: 'content.review', id: own.id, decision: 'approve' });
    expect(approved.status).toBe('approved');
    const pub = await dm<SocialContent>(mktLead, { type: 'content.move', id: own.id, status: 'published' });
    expect(pub.status).toBe('published');
  });

  it('Marketing Employee CANNOT run an employee handover; Team Lead can', async () => {
    const s = await seedWorkspace();
    const items = [{ table: 'tasks' as const, id: s.taskKiran.id, to_user_id: mktEmp.id }];
    await expect(dm(mktEmp, { type: 'handover.reassign', from_user_id: mktEmp2.id, items })).rejects.toThrow(/Only the Lead Marketer or an Administrator/);
    await dm(mktLead, { type: 'handover.reassign', from_user_id: mktEmp2.id, items });
    const snap = await dmService.getSnapshot(mktEmp);
    expect(snap.tasks.find((t) => t.id === s.taskKiran.id)?.assignee_id).toBe(mktEmp.id);
  });

  // BUG (same root cause as the read bug): an inactive Marketing Team Lead keeps
  // full Lead Marketer powers in the service layer because DmActor has no status.
  it('inactive Marketing Team Lead cannot create a project through dmService', async () => {
    await expect(
      dm(mktInactiveLead, { type: 'project.create', input: { name: 'Ghost project' } }),
    ).rejects.toThrow(/DEACTIVATED|FORBIDDEN|UNAUTHORIZED/);
  });

  it('inactive Marketing Employee cannot create social content through dmService', async () => {
    await expect(
      dm(mktInactive, { type: 'content.create', input: { title: 'ghost', brand: 'Digo', platform: 'facebook' } }),
    ).rejects.toThrow(/DEACTIVATED|FORBIDDEN|UNAUTHORIZED/);
  });
});

// ===========================================================================
// Social posting + AI generation (server guards; pure functions shared with Edge)
// ===========================================================================

describe('Social posting and AI generation guards (Edge Function rules)', () => {
  const actorOf = (p: Profile) => toDmActor(p);

  it('publishing: Marketing Lead CAN; assigned marketing reviewer CAN; other marketing employee CANNOT', () => {
    expect(canPublishContent(actorOf(mktLead), { reviewer_id: mktLead.id })).toBe(true);
    expect(canPublishContent(actorOf(mktLead), { reviewer_id: null })).toBe(true);
    expect(canPublishContent(actorOf(mktEmp), { reviewer_id: mktEmp.id })).toBe(true);
    expect(canPublishContent(actorOf(mktEmp), { reviewer_id: mktLead.id })).toBe(false);
    expect(canPublishContent(actorOf(mktEmp), { reviewer_id: null })).toBe(false);
  });

  it('publishing: Sales Team Lead / Sales / HR / Finance CANNOT, even if named reviewer', () => {
    for (const p of [salesLead, salesEmp, hrEmp, financeEmp]) {
      expect(canPublishContent(actorOf(p), { reviewer_id: p.id }), p.email).toBe(false);
      expect(isMarketingParticipant(actorOf(p)), p.email).toBe(false);
    }
  });

  it('AI generation: Lead CAN for any content; employee only for own content; other depts never', () => {
    const other = { creator_id: mktEmp2.id, created_by: mktEmp2.id };
    const own = { creator_id: mktEmp.id, created_by: mktEmp.id };
    expect(canGenerateFor(actorOf(mktLead), other)).toBe(true);
    expect(canGenerateFor(actorOf(mktEmp), own)).toBe(true);
    expect(canGenerateFor(actorOf(mktEmp), other)).toBe(false);
    for (const p of [salesLead, salesEmp, hrEmp]) {
      expect(canGenerateFor(actorOf(p), { creator_id: p.id, created_by: p.id }), p.email).toBe(false);
    }
  });
});

// ===========================================================================
// Blogs, careers and partner listings (cmsService, local backend)
// ===========================================================================

const blogPayload = (over: Record<string, unknown> = {}) => ({
  title: 'EKS Upgrade Playbook',
  slug: `eks-upgrade-${Math.random().toString(36).slice(2, 8)}`,
  content: '<p>Blue/green clusters.</p>',
  category: 'Cloud',
  status: 'draft' as const,
  featured_image_url: '',
  author_name: 'Author',
  show_on_solution: true,
  show_on_academy: false,
  ...over,
});

describe('Blogs: draft vs publish', () => {
  it('Marketing Employee CAN draft and submit; CANNOT publish directly', async () => {
    actAs(mktEmp);
    const draft = await cmsService.saveBlog(blogPayload(), mktEmp);
    expect(draft.author_id).toBe(mktEmp.id);
    await expect(cmsService.saveBlog(blogPayload({ status: 'published' }), mktEmp)).rejects.toThrow(/PERMISSION_DENIED/);
    await expect(
      cmsService.saveBlog(blogPayload({ id: draft.id, status: 'published' }), mktEmp, { existingStatus: 'draft' }),
    ).rejects.toThrow(/PERMISSION_DENIED/);
    const submitted = await cmsService.saveBlog(blogPayload({ id: draft.id, status: 'awaiting_approval' }), mktEmp);
    expect(submitted.status).toBe('awaiting_approval');
  });

  it("Marketing Team Lead CAN publish an employee's submission and delete posts", async () => {
    actAs(mktEmp);
    const draft = await cmsService.saveBlog(blogPayload({ status: 'awaiting_approval' }), mktEmp);
    actAs(mktLead);
    const pub = await cmsService.saveBlog({ ...draft, status: 'published' }, mktLead, { existingStatus: 'awaiting_approval' });
    expect(pub.status).toBe('published');
    await cmsService.deleteBlog(pub.id, mktLead);
    expect((await cmsService.listBlogs(mktLead)).some((b) => b.id === pub.id)).toBe(false);
  });

  it("Marketing Employee CANNOT edit another author's draft, CANNOT delete, and lists only own + published", async () => {
    actAs(mktEmp2);
    const kiranDraft = await cmsService.saveBlog(blogPayload({ author_name: 'Kiran' }), mktEmp2);
    actAs(mktLead);
    const live = await cmsService.saveBlog(blogPayload({ status: 'published' }), mktLead);
    actAs(mktEmp);
    await expect(cmsService.saveBlog({ ...kiranDraft, title: 'hijack' }, mktEmp)).rejects.toThrow(/own blog drafts/);
    await expect(cmsService.deleteBlog(live.id, mktEmp)).rejects.toThrow(/Employees cannot delete/);
    const list = await cmsService.listBlogs(mktEmp);
    expect(list.some((b) => b.id === live.id)).toBe(true);
    expect(list.some((b) => b.id === kiranDraft.id)).toBe(false);
    actAs(mktLead);
    expect((await cmsService.listBlogs(mktLead)).some((b) => b.id === kiranDraft.id)).toBe(true);
  });

  it('inactive marketing users and other departments CANNOT publish', async () => {
    for (const p of [mktInactive, mktInactiveLead, salesEmp, salesLead]) {
      await expect(cmsService.saveBlog(blogPayload({ status: 'published' }), p), p.email).rejects.toThrow(/PERMISSION_DENIED/);
    }
  });

  // BUG: src/lib/cmsService.ts:493 trusts the caller-supplied
  // options.existingStatus. An employee passing { existingStatus: 'published' }
  // with any id (even a brand-new one) skips the blog.publish check in the
  // local backend. The bridge and RLS re-read the stored row.
  it('Marketing Employee cannot publish by claiming existingStatus=published', async () => {
    actAs(mktEmp);
    await expect(
      cmsService.saveBlog(blogPayload({ id: 'blog-forged-1', status: 'published' }), mktEmp, { existingStatus: 'published' }),
    ).rejects.toThrow(/PERMISSION_DENIED|FORBIDDEN/);
  });

  // BUG: src/lib/cmsService.ts:467-481 getBlog has no author scoping, while
  // listBlogs hides other authors' drafts from employees.
  it("Marketing Employee cannot open another author's draft by id", async () => {
    actAs(mktEmp2);
    const kiranDraft = await cmsService.saveBlog(blogPayload(), mktEmp2);
    actAs(mktEmp);
    expect(await cmsService.getBlog(kiranDraft.id, mktEmp)).toBeNull();
  });

  // BUG: saveBlog (src/lib/cmsService.ts:484) never checks blog.write or
  // status, so any department (and deactivated users) can create drafts.
  it('Sales employee cannot create a blog draft', async () => {
    actAs(salesEmp);
    await expect(cmsService.saveBlog(blogPayload(), salesEmp)).rejects.toThrow(/FORBIDDEN|PERMISSION_DENIED/);
  });

  it('inactive Marketing Employee cannot create a blog draft', async () => {
    await expect(cmsService.saveBlog(blogPayload(), mktInactive)).rejects.toThrow(/FORBIDDEN|DEACTIVATED|PERMISSION_DENIED/);
  });

  // BUG: assertNotEmployeeDelete (src/lib/cmsService.ts:183-189) only blocks
  // org_role 'employee'; it never checks department, so a Sales Team Lead can
  // delete marketing blog posts in the local backend.
  it('Sales Team Lead cannot delete a marketing blog post', async () => {
    actAs(mktLead);
    const live = await cmsService.saveBlog(blogPayload({ status: 'published' }), mktLead);
    actAs(salesLead);
    await expect(cmsService.deleteBlog(live.id, salesLead)).rejects.toThrow(/FORBIDDEN/);
  });
});

describe('Careers and partner listings', () => {
  it('Marketing Employee CAN create careers / partner logos; CANNOT delete them; Lead CAN delete', async () => {
    actAs(mktEmp);
    const career = await cmsService.saveCareer(
      { title: 'Content Writer', type: 'Full-time', description: 'd', requirements: 'r', application_link: '', is_active: true },
      mktEmp,
    );
    await cmsService.savePartnerLogo({ name: 'AWS', logo_url: 'https://example.test/aws.png' }, mktEmp);
    const logo = (await cmsService.listPartnerLogos(mktEmp)).find((l) => l.name === 'AWS')!;
    await expect(cmsService.deleteCareer(career.id, mktEmp)).rejects.toThrow(/Employees cannot delete/);
    await expect(cmsService.deletePartnerLogo(logo.id, mktEmp)).rejects.toThrow(/Employees cannot delete/);
    actAs(mktLead);
    await cmsService.deleteCareer(career.id, mktLead);
    await cmsService.deletePartnerLogo(logo.id, mktLead);
    expect((await cmsService.listCareers(mktLead)).some((c) => c.id === career.id)).toBe(false);
  });

  it('Marketing Employee CANNOT assign career applications (HR assignment)', async () => {
    actAs(mktEmp);
    await expect(
      cmsService.assignCareerApplication('app-1', { assignedTo: mktEmp.id }, mktEmp),
    ).rejects.toThrow(/Only Team Leads or Admin/);
  });

  // BUG: saveCareer / savePartnerLogo / savePartnerReview / toggleCareerActive
  // (src/lib/cmsService.ts:670, 716, 884, 962) have no permission check in the
  // local backend, so a Sales employee can post jobs and website partner logos.
  it('Sales employee cannot create a career posting', async () => {
    actAs(salesEmp);
    await expect(
      cmsService.saveCareer(
        { title: 'Fake job', type: 'Full-time', description: 'd', requirements: 'r', application_link: '', is_active: true },
        salesEmp,
      ),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('Sales employee cannot add a website partner logo', async () => {
    actAs(salesEmp);
    await expect(
      cmsService.savePartnerLogo({ name: 'Fake', logo_url: 'https://example.test/x.png' }, salesEmp),
    ).rejects.toThrow(/FORBIDDEN/);
  });
});

// ===========================================================================
// Cross-department data isolation (Sales leads, HR, Finance)
// ===========================================================================

describe('Marketing users cannot read Sales, HR or Finance data', () => {
  it('Sales: leads, clients, activities, quotations are empty for both marketing roles', async () => {
    for (const p of [mktLead, mktEmp]) {
      actAs(p);
      expect(await crmStore.getLeads(), p.org_role).toEqual([]);
      expect(await crmStore.listLeads(p.id, { ownOnly: false }), p.org_role).toEqual([]);
      expect(await crmStore.getClients(), p.org_role).toEqual([]);
      expect(await crmStore.getClientById('cli-101'), p.org_role).toBeNull();
      expect(await crmStore.getActivities(), p.org_role).toEqual([]);
      expect(await crmStore.getQuotations(), p.org_role).toEqual([]);
    }
  });

  it('Sales writes are refused for marketing roles', async () => {
    for (const p of [mktLead, mktEmp]) {
      actAs(p);
      await expect(
        crmStore.createLead({ name: 'x', company_name: 'x', phone: '+977-9800000000', source: 'website' } as Parameters<typeof crmStore.createLead>[0]),
        p.org_role,
      ).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.updateLead('lead-001', { notes: 'x' }), p.org_role).rejects.toThrow(/FORBIDDEN|not found/i);
    }
  });

  it('Finance: handoff tasks empty; admin finance / audit / profile endpoints refused', async () => {
    for (const p of [mktLead, mktEmp]) {
      actAs(p);
      expect(await crmStore.getHandoffTasks(), p.org_role).toEqual([]);
      await expect(crmStore.getAdminHandoffTasks(), p.org_role).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.getAdminClients(), p.org_role).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.getAuditLogs(), p.org_role).rejects.toThrow(/FORBIDDEN/);
      await expect(crmStore.getAdminProfiles(), p.org_role).rejects.toThrow(/FORBIDDEN/);
    }
  });

  it('HR: employee sees only own leave; Marketing Lead sees marketing leave only; neither can approve', async () => {
    actAs(salesEmp);
    const salesLeave = await crmStore.createWorkspaceLeaveRequest({ startDate: '2026-12-01', endDate: '2026-12-02', reason: 'Family event' });
    actAs(mktEmp2);
    const kiranLeave = await crmStore.createWorkspaceLeaveRequest({ startDate: '2026-12-03', endDate: '2026-12-03', reason: 'Medical visit' });
    actAs(mktEmp);
    const mine = await crmStore.createWorkspaceLeaveRequest({ startDate: '2026-12-04', endDate: '2026-12-04', reason: 'Personal' });

    const empView = await crmStore.getWorkspaceLeaveRequests();
    expect(empView.map((l) => l.id)).toEqual([mine.id]);
    await expect(crmStore.getWorkspaceLeaveRequests({ userId: mktEmp2.id })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.decideWorkspaceLeaveRequest(kiranLeave.id, 'approved')).rejects.toThrow(/Only HR/);

    actAs(mktLead);
    const leadView = (await crmStore.getWorkspaceLeaveRequests()).map((l) => l.id);
    expect(leadView).toEqual(expect.arrayContaining([mine.id, kiranLeave.id]));
    expect(leadView).not.toContain(salesLeave.id);
    await expect(crmStore.getWorkspaceLeaveRequests({ userId: salesEmp.id })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.decideWorkspaceLeaveRequest(kiranLeave.id, 'approved')).rejects.toThrow(/Only HR/);
    await expect(crmStore.getAdminWorkspaceLeaveRequests()).rejects.toThrow(/FORBIDDEN/);
  });

  it('inactive marketing user is refused every CRM read', async () => {
    actAs(mktInactive);
    await expect(crmStore.getLeads()).rejects.toThrow(/DEACTIVATED/);
    await expect(crmStore.getWorkspaceLeaveRequests()).rejects.toThrow(/DEACTIVATED/);
    await expect(crmStore.getProfiles()).rejects.toThrow(/DEACTIVATED/);
  });

  // BUG: listCareerApplications (src/lib/cmsService.ts:754-790) only scopes
  // strict employees; any Team Lead (incl. Marketing) gets every candidate CV
  // in the local backend. Bridge and RLS restrict applications to HR.
  it('Marketing Team Lead cannot list job applications (HR data)', async () => {
    const cms = loadCmsDb();
    cms.careerApplications = [
      { id: 'app-1', career_id: 'car-x', full_name: 'Candidate', email: 'c@x.test', cv_url: 'https://x.test/cv.pdf', created_at: new Date().toISOString() },
    ];
    saveCmsDb(cms);
    actAs(mktLead);
    expect(await cmsService.listCareerApplications(undefined, mktLead)).toEqual([]);
  });

  // BUG: listPartnerProfiles (src/lib/cmsService.ts:1160-1215) has no actor
  // scoping in the local backend: marketing users get partner KYC, billing and
  // discount rates (Finance / Sales data).
  it('Marketing Employee cannot list partner profiles with billing data', async () => {
    actAs(mktEmp);
    expect(await cmsService.listPartnerProfiles(mktEmp)).toEqual([]);
  });

  // BUG: listSupportTickets local branch (src/lib/cmsService.ts:2036-2040)
  // only scopes strict employees, so a Marketing Team Lead sees every support
  // ticket.
  it('Marketing Team Lead cannot list support tickets', async () => {
    actAs(mktLead);
    expect(await cmsService.listSupportTickets(mktLead)).toEqual([]);
  });

  // BUG: crmService.listProfiles (src/lib/crmStore.ts:2056-2066) returns full
  // profile records to every active user, including HR handover notes
  // (leaving_note) and the dev credential hash.
  it("Marketing Employee cannot read another employee's HR leaving note", async () => {
    const db = crmStore.loadLocalDb();
    db.profiles = db.profiles.map((p) =>
      p.id === salesEmp.id ? { ...p, leaving_note: 'Resigning - performance issues', leaving_marked_at: new Date().toISOString() } : p,
    );
    crmStore.saveLocalDb(db);
    actAs(mktEmp);
    const sita = (await crmStore.getProfiles()).find((p) => p.id === salesEmp.id);
    expect(sita?.leaving_note ?? null).toBeNull();
  });
});

// ===========================================================================
// 6. Backend parity (migrations; static, no remote calls)
// ===========================================================================

describe('6. Backend parity with the UI rules', () => {
  const read = (f: string) => fs.readFileSync(path.join(ROOT, 'supabase/migrations', f), 'utf8');

  it('server grants project.manage only to marketing Team Leads (matches UI)', () => {
    const sql = read('014_rbac_permission_matrix.sql');
    const fn = sql.slice(sql.indexOf('FUNCTION public.role_scoped_permissions()'));
    expect(fn).toMatch(/\('project\.manage'\)/);
    expect(fn).toMatch(/p\.code <> 'project\.manage'\s+OR me\.department_code = 'marketing'/);
  });

  // BUG: role_scoped_permissions() (supabase/migrations/014_rbac_permission_matrix.sql:90-104)
  // adds target.manage / leave.comment / evaluation.write_team / project.manage
  // for Team Leads but not blog.publish, and no migration grants blog.publish
  // to marketing. With the Supabase backend the Marketing Team Lead's
  // get_my_rbac_context() lacks blog.publish (so resolvePermissions with server
  // permissions hides publishing) and tg_blogs_enforce_publish rejects the publish.
  it('server grants blog.publish to the Marketing Team Lead', () => {
    // Fixed in 034 (latest role_scoped_permissions definition).
    const sql = read('034_role_access_hardening.sql');
    const start = sql.indexOf('FUNCTION public.role_scoped_permissions()');
    const fn = sql.slice(start, sql.indexOf('$$;', start));
    expect(fn).toMatch(/\('blog\.publish'\)/);
    expect(fn).toMatch(/t\.code NOT IN \('project\.manage', 'blog\.publish'\) OR me\.dept = 'marketing'/);
  });

  it('Marketing Team Lead keeps blog.publish when permissions come from the server', () => {
    // Server set for an active marketing Team Lead, as granted by migrations 005 + 014 + 034.
    const serverPerms = [
      'blog.write', 'career.manage', 'partner_listing.manage', 'project_report.write',
      'target.manage', 'leave.comment', 'evaluation.write_team', 'project.manage', 'blog.publish',
      'leave.apply', 'request.create', 'notification.read', 'profile.view_own', 'salary.view_own',
    ];
    expect(resolvePermissions(mktLead, serverPerms).has(PERMISSIONS.BLOG_PUBLISH)).toBe(true);
  });

  // BUG: blogs_staff_write (supabase/migrations/006_rbac_rls.sql:804-808) is
  // FOR ALL with only has_permission('blog.write'): a Marketing Employee can
  // UPDATE or DELETE any author's blog (including live posts) straight through
  // PostgREST, which the UI and the CMS bridge forbid.
  it('RLS limits Marketing Employee blog writes to own posts and forbids delete', () => {
    // Fixed in 034: blogs_staff_write (FOR ALL) is replaced by per-command policies.
    const sql = read('034_role_access_hardening.sql');
    expect(sql).toMatch(/DROP POLICY IF EXISTS blogs_staff_write ON public\.blogs/);
    const stmt = (name: string) => {
      const start = sql.indexOf(`CREATE POLICY ${name}`);
      expect(start, name).toBeGreaterThan(-1);
      return sql.slice(start, sql.indexOf(';', start));
    };
    for (const name of ['blogs_staff_insert', 'blogs_staff_update']) {
      expect(stmt(name)).not.toMatch(/FOR ALL/);
      expect(stmt(name)).toMatch(/blog\.write'\) AND author_id = auth\.uid\(\)/);
    }
    expect(stmt('blogs_staff_delete')).not.toMatch(/blog\.write/);
  });

  // BUG: dm_projects_select / dm_tasks_select / social_contents_select
  // (supabase/migrations/026_digital_marketing_workspace.sql:377, 392, 408)
  // match on owner/member/assignee/creator ids but never call
  // dm_is_participant(), so someone moved out of marketing (or deactivated with
  // a live session) keeps reading their old projects, tasks and content.
  it('workspace SELECT policies require an active marketing participant', () => {
    // Fixed in 034 (latest definitions of these policies).
    const sql = read('034_role_access_hardening.sql');
    for (const name of ['dm_projects_select', 'dm_tasks_select', 'social_contents_select']) {
      const start = sql.indexOf(`CREATE POLICY ${name}`);
      const stmt = sql.slice(start, sql.indexOf(';', start));
      expect(stmt, name).toMatch(/dm_is_participant\(\)/);
    }
  });
});
