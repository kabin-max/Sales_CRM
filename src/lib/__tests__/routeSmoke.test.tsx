 /**
 * Route smoke test: renders every app route for every role and asserts that
 * (a) nothing throws during render/initial effects, (b) no route ends in a
 * redirect loop, and (c) each route either renders or redirects to a route
 * the same user can actually open.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '@/types/crm';

const authState: { profile: Profile | null } = { profile: null };

vi.mock('@/context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  // Same signed-in state as useAuth: the dashboard strips read it through useOptionalAuth.
  useOptionalAuth: () => mockAuthValue(),
  useAuth: () => mockAuthValue(),
}));

function mockAuthValue() {
  return {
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
  };
}

import { App } from '../../App';
import { preloadAllPages } from '@/lib/lazyPage';
import { ToastProvider } from '@/context/ToastContext';
import { setAuthenticatedActorProfile } from '@/lib/crmStore';
import { seedCrmTestState, seedCmsTestState, TEST_USERS } from './testFixtures';
import { __setHrActorForTests } from '@/lib/hrms/client';
import { getVisibleNavItems, resolvePermissions } from '@/lib/rbac';
import { resolveOrgRole } from '@/lib/rbac/permissions';

const ROUTES = [
  '/', '/admin', '/admin/sales/dashboard', '/admin/hr/dashboard', '/admin/marketing/dashboard',
  '/admin/finance/dashboard', '/admin/support/dashboard', '/admin/workspace/dashboard',
  '/admin/operations/dashboard', '/admin/sales', '/admin/team',
  '/admin/team-lead-view/sales', '/admin/team-lead-view/support', '/admin/team-lead-view/hr',
  '/admin/audit-security', '/admin/sales/leads', '/admin/sales/clients', '/admin/sales/follow-ups',
  '/admin/sales/deals', '/admin/sales/partners', '/admin/sales/inquiries', '/admin/support/tickets',
  '/admin/support/inquiries', '/admin/support/consultations', '/admin/support/ops-handoffs',
  '/admin/marketing/blogs', '/admin/marketing/careers', '/admin/marketing/partner-listings',
  '/admin/hr/applications', '/admin/hr/leave-requests', '/admin/hr/email-requests',
  '/admin/hr/employees', '/admin/finance/billing', '/admin/finance/accounts-handoffs',
  '/admin/workspace/daily-logs', '/admin/workspace/leave', '/admin/workspace/requests',
  '/overview', '/dashboard', '/leads', '/leads/pipeline', '/leads/pipeline/does-not-exist',
  '/clients', '/follow-ups', '/tasks', '/tasks?filter=today', '/daily-progress',
  '/sales/partner-onboarding', '/handoff', '/handoff?tab=accounts', '/handoff?tab=ops',
  '/marketing', '/marketing/blogs', '/marketing/blogs/new', '/marketing/blogs/missing-id',
  '/marketing/careers', '/marketing/careers/new', '/marketing/careers/missing-id',
  '/marketing/partners', '/marketing/projects', '/marketing/projects/missing-id', '/marketing/tasks', '/marketing/tasks?scope=review', '/marketing/social', '/marketing/team', '/hr', '/hr/employees', '/hr/applications', '/hr/applications/missing',
  '/hr/leave', '/finance', '/finance/billing', '/finance/partner-fields', '/support', '/support/tickets',
  '/support/tickets/00000000-0000-4000-8000-000000000000', '/support/inquiries',
  '/support/consultations', '/support/product-queries', '/blogs', '/editor', '/careers',
  '/career-editor', '/career-applications', '/partners', '/partner-onboarding',
  '/partner-announcements', '/billing', '/inquiries', '/consultations', '/product-queries',
  '/support/not-a-uuid', '/team', '/team/handover', '/team/handover?tab=history', '/me/leave', '/profile', '/me/profile',
  '/hr/recruitment', '/hr/recruitment/applications', '/hr/recruitment/applications?view=board',
  '/hr/recruitment/applications/missing', '/hr/recruitment/jobs', '/hr/recruitment/jobs/new',
  '/hr/recruitment/jobs/missing', '/hr/recruitment/interviews', '/hr/recruitment/approvals',
  '/hr/recruitment/templates', '/hr/recruitment/settings', '/hr/recruitment/onboarding',
  '/hr/recruitment/onboarding/missing', `/onboarding/${'c'.repeat(64)}`,
  '/hr/directory', '/hr/directory/missing', '/hr/attendance', '/hr/payroll', '/hr/performance', '/hr/analytics',
  '/me/attendance', '/me/payslips',
  '/apply', '/apply/missing', `/offer/${'a'.repeat(64)}`,
  '/totally/unknown',
];

const nowIso = new Date().toISOString();
const mk = (id: string, email: string, dept: string, orgRole: Profile['org_role']): Profile =>
  ({
    id,
    email,
    full_name: email,
    fullName: email,
    role: dept,
    department_code: dept,
    department_id: dept,
    org_role: orgRole,
    status: 'active',
    created_at: nowIso,
    updated_at: nowIso,
  }) as Profile;

const ROLES: Array<[string, Profile]> = [
  ['admin', mk(TEST_USERS.ADMIN_AARAV, 'aarav@digosolution.com', 'admin', 'admin')],
  ['sales employee', mk(TEST_USERS.SALES_SITA, 'sita.sharma@digosolution.com', 'sales', 'employee')],
  ['sales lead', mk(TEST_USERS.SALES_RAMESH, 'ramesh.kc@digosolution.com', 'sales', 'team_lead')],
  ['support employee', mk(TEST_USERS.OPS_NITESH, 'nitesh@digosolution.com', 'support', 'employee')],
  ['support lead', mk(TEST_USERS.OPS_NITESH, 'nitesh@digosolution.com', 'support', 'team_lead')],
  ['finance employee', mk(TEST_USERS.ACCOUNTS_SARITA, 'sarita@digosolution.com', 'finance', 'employee')],
  ['finance lead', mk(TEST_USERS.ACCOUNTS_SARITA, 'sarita@digosolution.com', 'finance', 'team_lead')],
  ['marketing employee', mk(TEST_USERS.MARKETING_AAYUSHA, 'aayusha@digosolution.com', 'marketing', 'employee')],
  ['marketing lead', mk(TEST_USERS.MARKETING_AAYUSHA, 'aayusha@digosolution.com', 'marketing', 'team_lead')],
  ['hr employee', mk(TEST_USERS.HR_PRAKASH, 'prakash@digosolution.com', 'hr', 'employee')],
  ['hr lead', mk(TEST_USERS.HR_PRAKASH, 'prakash@digosolution.com', 'hr', 'team_lead')],
];

const ADMIN_PORTAL_HOMES: Record<string, string> = {
  '/dashboard': '/sales',
  '/marketing': '/marketing',
  '/hr': '/hr',
  '/finance': '/finance',
  '/support': '/support',
};

let landed = '';
const LocationProbe: React.FC = () => {
  const loc = useLocation();
  landed = loc.pathname;
  return null;
};

async function renderRoute(path: string | { pathname: string; state?: unknown }) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  let root: Root | null = null;
  const errors: string[] = [];
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    const msg = args.map(String).join(' ');
    if (/Maximum update depth|Cannot update a component|is not a function|Cannot read prop|undefined is not|The above error occurred|Uncaught/.test(msg)) {
      errors.push(msg.slice(0, 400));
    } else if (process.env.ROUTE_SMOKE_VERBOSE) {
      origError(`[console.error @ ${path}]`, msg.slice(0, 300));
    }
  };
  const onWindowError = (event: ErrorEvent) => {
    errors.push(String(event.error ?? event.message).slice(0, 400));
    event.preventDefault();
  };
  window.addEventListener('error', onWindowError);
  try {
    await act(async () => {
      root = createRoot(container);
      root.render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <MemoryRouter initialEntries={[path as string]}>
            <ToastProvider>
              <App />
              <LocationProbe />
            </ToastProvider>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
  } catch (err) {
    errors.push(err instanceof Error ? `${err.message}\n${err.stack?.split('\n').slice(0, 4).join('\n')}` : String(err));
  } finally {
    const text = container.textContent ?? '';
    const hrefs = Array.from(container.querySelectorAll('a[href]'))
      .map((a) => a.getAttribute('href') || '')
      .filter((h) => h.startsWith('/'));
    await act(async () => root?.unmount());
    container.remove();
    console.error = origError;
    window.removeEventListener('error', onWindowError);
    return { errors, landed, text, hrefs };
  }
}

beforeAll(async () => {
  // Pages are lazy; load them up front so each route renders its real page,
  // not the Suspense fallback, within the per-route wait.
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
  await seedCrmTestState();
  seedCmsTestState();
});

afterEach(() => {
  setAuthenticatedActorProfile(null);
  authState.profile = null;
});

describe('route smoke test', () => {
  for (const [label, profile] of ROLES) {
    it(`renders every route for ${label}`, async () => {
      authState.profile = profile;
      setAuthenticatedActorProfile(profile);
      __setHrActorForTests(profile);
      const failures: string[] = [];
      const report: string[] = [];
      for (const path of ROUTES) {
        const res = await renderRoute(path);
        const bare = path.split('?')[0];
        if (res.landed !== bare) report.push(`${path} -> ${res.landed}`);
        if (res.errors.length) failures.push(`${path} (landed ${res.landed}):\n  ${res.errors.join('\n  ')}`);
        if (res.landed === '/login') failures.push(`${path}: authenticated user bounced to /login`);
      }
      console.log(`[ROUTES:${label}]\n  ${report.join('\n  ')}`);
      expect(failures).toEqual([]);
    }, 240_000);
  }

  // Every sidebar link a role can see must open for that role, not bounce home.
  for (const [label, profile] of ROLES) {
    it(`sidebar links open for ${label}`, async () => {
      authState.profile = profile;
      setAuthenticatedActorProfile(profile);
      const orgRole = resolveOrgRole(profile);
      const items = getVisibleNavItems(resolvePermissions(profile), {
        isAdmin: orgRole === 'admin',
        orgRole,
      });
      expect(items.length).toBeGreaterThan(0);
      const failures: string[] = [];
      for (const item of items) {
        const res = await renderRoute(item.path);
        const bare = item.path.split('?')[0];
        if (res.landed !== bare) failures.push(`${item.id} ${item.path} -> ${res.landed}`);
        if (res.errors.length) failures.push(`${item.id} ${item.path}: ${res.errors.join(' | ')}`);
      }
      expect(failures).toEqual([]);
    }, 240_000);
  }

  // In-page links (KPI cards, drill-downs, "view" links) must open for the
  // role that sees them.
  for (const [label, profile] of ROLES) {
    it(`in-page links open for ${label}`, async () => {
      authState.profile = profile;
      setAuthenticatedActorProfile(profile);
      const sources = new Map<string, string>();
      for (const path of ROUTES) {
        const res = await renderRoute(path);
        if (res.landed !== path.split('?')[0]) continue;
        for (const href of res.hrefs) if (!sources.has(href)) sources.set(href, path);
      }
      const failures: string[] = [];
      for (const [href, from] of sources) {
        const res = await renderRoute(href);
        const bare = href.split(/[?#]/)[0];
        // Admin is intentionally routed from employee portal homes to the
        // matching admin department dashboard.
        const adminPortalRedirect =
          label === 'admin' && res.landed === `/admin${ADMIN_PORTAL_HOMES[bare] ?? '?'}/dashboard`;
        if (res.landed !== bare && !adminPortalRedirect) failures.push(`${href} (linked from ${from}) -> ${res.landed}`);
        if (res.errors.length) failures.push(`${href} (linked from ${from}): ${res.errors.join(' | ')}`);
      }
      expect(failures).toEqual([]);
    }, 600_000);
  }

  it('sends a signed-out user to /login and back to the requested page after sign-in', async () => {
    authState.profile = null;
    expect((await renderRoute('/clients?clientId=abc')).landed).toBe('/login');

    const [, salesRep] = ROLES[1];
    authState.profile = salesRep;
    setAuthenticatedActorProfile(salesRep);
    const res = await renderRoute({
      pathname: '/login',
      state: { from: { pathname: '/clients', search: '?clientId=abc', hash: '' } },
    });
    expect(res.landed).toBe('/clients');
  });

  it('legacy aliases redirect to canonical routes keeping :id and query', async () => {
    const [, admin] = ROLES[0];
    authState.profile = admin;
    setAuthenticatedActorProfile(admin);
    // With the HRMS backend available (always in tests) the old page forwards to Recruitment.
    expect((await renderRoute('/career-applications/role-42?tab=new')).landed).toBe('/hr/recruitment/applications');
    expect((await renderRoute('/support/00000000-0000-4000-8000-000000000000')).landed).toBe(
      '/support/tickets/00000000-0000-4000-8000-000000000000'
    );
  });

  it('shows a deactivated notice instead of an empty workspace', async () => {
    const [, salesRep] = ROLES[1];
    const deactivated = { ...salesRep, status: 'deactivated' } as Profile;
    authState.profile = deactivated;
    setAuthenticatedActorProfile(deactivated);
    for (const path of ['/dashboard', '/leads/pipeline', '/admin']) {
      const res = await renderRoute(path);
      expect(res.errors).toEqual([]);
      expect(res.text).toContain('Account deactivated');
    }
  });
});
