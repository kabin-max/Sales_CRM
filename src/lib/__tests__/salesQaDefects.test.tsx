/** Regressions for the Sales QA report: DEF-001, 002, 004, 005, 006 and 007. */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEAD_SOURCES, type Profile } from '@/types/crm';

const authState: { profile: Profile | null } = { profile: null };
const authValue = () => ({
  user: authState.profile, profile: authState.profile, isLoading: false, loading: false, authError: null,
  signOut: async () => {}, clearAuthError: () => {}, refreshCurrentUser: async () => {},
});
vi.mock('@/context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useOptionalAuth: () => authValue(),
  useAuth: () => authValue(),
}));

import { App } from '../../App';
import { AiDailyBriefingModal } from '@/components/dashboard/AiDailyBriefingModal';
import { ToastProvider } from '@/context/ToastContext';
import { crmStore, loadLocalDb, saveLocalDb, setAuthenticatedActorProfile } from '@/lib/crmStore';
import { getFollowUpDueStatus, getKathmanduDateString } from '@/lib/formatters';
import { __setHrActorForTests } from '@/lib/hrms/client';
import { preloadAllPages } from '@/lib/lazyPage';
import { seedCmsTestState, seedCrmTestState, TEST_USERS } from './testFixtures';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const SITA = TEST_USERS.SALES_SITA;
const dayKey = (days: number) => getKathmanduDateString(new Date(Date.now() + days * 86_400_000));

function signIn(id: string, orgRole?: Profile['org_role']) {
  const found = loadLocalDb().profiles.find((p) => p.id === id)!;
  const profile = { ...found, org_role: orgRole ?? found.org_role } as Profile;
  window.localStorage.setItem('digo_sales_crm_active_user_v1', id);
  authState.profile = profile;
  setAuthenticatedActorProfile(profile);
  __setHrActorForTests(profile);
}

/** Leaves Sita with one open lead and no activities. */
function onlyLead(fields: Record<string, unknown>) {
  const db = loadLocalDb();
  db.activities = [];
  const lead = db.leads!.find((l) => l.id === 'lead-001')!;
  db.leads = [Object.assign(lead, { owner_id: SITA, status: 'qualified', followup_date: null, calendar_status: null }, fields)];
  saveLocalDb(db);
}

let root: Root;
let box: HTMLDivElement;
let landed = '';
const Probe = () => {
  landed = useLocation().pathname;
  return null;
};
const until = async (done: () => boolean) => {
  for (let i = 0; i < 300 && !done(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
};
let visit = 0; // a new key makes the router start at the new path
const open = async (path: string, node: React.ReactNode = <App />) => {
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter key={++visit} initialEntries={[path]}><ToastProvider>{node}<Probe /></ToastProvider></MemoryRouter>
      </QueryClientProvider>
    )
  );
};
const text = () => document.body.textContent ?? '';
const kpi = (label: string) =>
  [...document.querySelectorAll('.crm-kpi-card')].find((c) => c.querySelector('.crm-kpi-label')?.textContent === label)
    ?.querySelector('.crm-kpi-value')?.textContent;

beforeAll(async () => {
  await preloadAllPages();
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  window.matchMedia ??= (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
  const Observer = class { observe() {} unobserve() {} disconnect() {} };
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= Observer;
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver ??= Observer;
}, 120_000);

vi.setConfig({ testTimeout: 30_000 }); // full pages, slower when suites run side by side

beforeEach(async () => {
  window.localStorage.clear();
  await seedCrmTestState();
  seedCmsTestState();
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  setAuthenticatedActorProfile(null);
  __setHrActorForTests(null);
  authState.profile = null;
});

describe('DEF-001 lead value and simulated earnings', () => {
  it('shows both figures on the dashboard and in the briefing', async () => {
    onlyLead({ expected_value_npr: 150_000, estimated_value_npr: 999 });
    signIn(SITA);
    const [y, m] = getKathmanduDateString().split('-').map(Number);
    const perf = (await crmStore.getSalesPerformanceSummary(y, m)).find((p) => p.userId === SITA)!;
    expect(perf).toMatchObject({ openLeadsValueNpr: 150_000, leadsSimulatedNpr: 90_000 });

    await open('/dashboard');
    await until(() => text().includes('in open leads'));
    expect(text()).toMatch(/Counts NPR 90,000 of NPR 1,50,000 in open leads/);

    await open('/dashboard', <AiDailyBriefingModal isOpen onClose={() => {}} />);
    await until(() => text().includes('full value'));
    expect(text()).toMatch(/NPR 1,50,000 full value · NPR 90,000 simulated/);
  });
});

describe('DEF-002 follow-ups agree on every screen', () => {
  it.each([[-3, 'Overdue'], [4, 'Upcoming']] as const)('lists a lead follow-up %i days away as %s', async (days, bucket) => {
    onlyLead({ followup_date: dayKey(days) });
    signIn(SITA);
    expect((await crmStore.getCalendarEvents()).map((e) => e.id)).toEqual(['lead:lead-001']);
    for (const path of ['/tasks', '/follow-ups']) {
      await open(path);
      await until(() => kpi(bucket) === '1');
      expect(kpi('Overdue')).toBe(days < 0 ? '1' : '0');
      expect(kpi('Upcoming')).toBe(days > 0 ? '1' : '0');
    }
    await open('/dashboard');
    await until(() => text().includes(days < 0 ? '1 overdue' : 'Next:'));
    expect(kpi('Upcoming Events')).toBe(days > 0 ? '1' : '0');
  });

  it('does not invent a follow-up from the date a lead was added', async () => {
    onlyLead({});
    signIn(SITA);
    expect(await crmStore.getCalendarEvents()).toEqual([]);
    expect(await crmStore.getFollowUpTasks()).toEqual([]);
  });

  it('counts a scheduled follow-up once', async () => {
    onlyLead({});
    signIn(SITA);
    await crmStore.scheduleFollowUp({
      leadId: 'lead-001', type: 'call', notes: 'Call back', dueAt: `${dayKey(2)}T10:00:00+05:45`,
    });
    expect(loadLocalDb().leads![0].followup_date).toBeTruthy();
    expect(await crmStore.getCalendarEvents()).toHaveLength(1);
    expect((await crmStore.getFollowUpTasks()).filter((t) => t.is_task)).toHaveLength(1);
  });

  it('postpones and completes a lead follow-up from the Tasks list', async () => {
    onlyLead({ followup_date: dayKey(-3) });
    signIn(SITA);
    await crmStore.rescheduleActivity('lead:lead-001', `${dayKey(2)}T10:00:00+05:45`);
    const [moved] = await crmStore.getFollowUpTasks();
    expect(getFollowUpDueStatus(moved)).toBe('upcoming');
    expect((await crmStore.getCalendarEvents())[0].date).toBe(dayKey(2));
    await crmStore.completeActivity('lead:lead-001', 'Spoke today');
    expect(await crmStore.getFollowUpTasks()).toEqual([]);
    expect((await crmStore.getCalendarEvents())[0].status).toBe('done');
  });
});

describe('DEF-004 and DEF-005 client filters', () => {
  const options = (label: string) =>
    [...(document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)?.options ?? [])].map((o) => o.value);

  it('offers every Add Client source with no clients, and only Sales owners', async () => {
    const db = loadLocalDb();
    db.clients = [];
    saveLocalDb(db);
    signIn(TEST_USERS.SALES_RAMESH, 'team_lead');
    await open('/clients');
    await until(() => options('Filter by owner').length > 1);
    expect(options('Filter by source')).toEqual(expect.arrayContaining(LEAD_SOURCES));
    const owners = options('Filter by owner').filter((v) => v !== 'all');
    const byId = new Map(db.profiles.map((p) => [p.id, p]));
    expect(owners).toContain(SITA);
    expect(owners.map((id) => byId.get(id)?.department_code ?? byId.get(id)?.role).every((d) => d === 'sales')).toBe(true);

    signIn(SITA);
    await open('/clients');
    await until(() => options('Filter by source').length > 1);
    expect(options('Filter by source')).toEqual(expect.arrayContaining(LEAD_SOURCES));
  });
});

describe('DEF-006 blank daily report', () => {
  const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);

  it('is refused by the form and by the store', async () => {
    signIn(SITA);
    const mine = () => loadLocalDb().dailyLogs.filter((l) => l.user_id === SITA && l.log_date === getKathmanduDateString());
    const db = loadLocalDb();
    db.dailyLogs = [];
    saveLocalDb(db);
    await open('/daily-progress');
    await until(() => Boolean(button('Add Today Log')));
    await act(async () => button('Add Today Log')!.click());
    await until(() => Boolean(button('Save Report')));
    await act(async () => button('Save Report')!.click());
    expect(document.querySelector('#daily-highlights-error')?.textContent).toMatch(/short summary/);
    expect(mine()).toEqual([]);
    await expect(
      crmStore.saveDailyProgressLog({ userId: SITA, logDate: getKathmanduDateString(), callsCount: 0, meetingsCount: 0 })
    ).rejects.toThrow(/daily summary/);
    expect(mine()).toEqual([]);
  });
});

describe('DEF-007 recruitment settings', () => {
  it('sends a Sales Team Lead to the dashboard but keeps candidate links open', async () => {
    signIn(TEST_USERS.SALES_RAMESH, 'team_lead');
    await open('/hr/recruitment/settings');
    await until(() => landed === '/dashboard');
    expect(landed).toBe('/dashboard');
    await until(() => text().includes('Simulated Earnings'));
    expect(text()).toContain('Simulated Earnings');

    await open('/hr/recruitment/applications/missing');
    await until(() => Boolean(document.querySelector('nav[aria-label="Recruitment"]')));
    expect(landed).toBe('/hr/recruitment/applications/missing');
  });
});
