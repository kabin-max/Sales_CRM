import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hr = vi.hoisted(() => ({
  available: true,
  failing: false,
  goals: [] as unknown[],
  reviews: [] as unknown[],
  pips: [] as unknown[],
  actOnReview: vi.fn(async () => ({})),
}));

vi.mock('@/lib/hrms/availability', () => ({
  hrmsAvailable: () => hr.available,
  hrApplicationsPath: () => '/hr/recruitment/applications',
}));
vi.mock('@/lib/hrms/api', () => ({
  hrApi: {
    goals: async () => (hr.failing ? Promise.reject(new Error('down')) : hr.goals),
    performanceReviews: async () => (hr.failing ? Promise.reject(new Error('down')) : hr.reviews),
    pips: async () => (hr.failing ? Promise.reject(new Error('down')) : hr.pips),
    actOnReview: hr.actOnReview,
    updateGoal: vi.fn(async () => ({})),
  },
}));

const DAY = 24 * 60 * 60 * 1000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();
const todayDateOnly = () => `${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' })}T12:00:00.000Z`;
vi.mock('@/lib/crmStore', () => ({
  crmStore: {
    getActivities: async () => [
      // Date-only follow-up for today (the app treats noon-UTC times as 'any time today').
      { id: 't1', is_task: true, due_at: todayDateOnly(), completed_at: null, occurred_at: todayDateOnly(), type: 'follow_up' },
      { id: 't2', is_task: true, due_at: iso(-3), completed_at: null, occurred_at: iso(-3), type: 'follow_up' },
      { id: 't3', is_task: true, due_at: iso(-2), completed_at: iso(-1), occurred_at: iso(-2), type: 'follow_up' },
      { id: 'c1', is_task: false, occurred_at: iso(-1), type: 'call' },
      { id: 'c2', is_task: false, occurred_at: iso(-2), type: 'call' },
      { id: 'm1', is_task: false, occurred_at: iso(-20), type: 'meeting' },
    ],
  },
}));

import { EmployeeOverview, type EmployeeOverviewProps } from '@/components/overview/EmployeeOverview';
import { ToastProvider } from '@/context/ToastContext';

let root: Root | null = null;
let container: HTMLDivElement;

async function flush() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

const baseProps: EmployeeOverviewProps = {
  firstName: 'Asha',
  departmentName: 'Sales',
  departmentHomePath: '/dashboard',
  isSales: true,
  mainWork: { label: 'Open Leads', value: 4, subtext: '2 clients', to: '/leads/pipeline' },
  leaves: [
    { status: 'pending', days: 2 },
    { status: 'approved', days: 3 },
  ],
  loading: false,
  onRefresh: () => {},
};

async function renderOverview(props: Partial<EmployeeOverviewProps> = {}) {
  // A fresh page each time, as when the employee opens Overview.
  act(() => root?.unmount());
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <MemoryRouter>
        <ToastProvider>
          <EmployeeOverview {...baseProps} {...props} />
        </ToastProvider>
      </MemoryRouter>
    );
  });
  await flush();
  return container.textContent || '';
}

const review = (status: string, extra: Record<string, unknown> = {}) => ({
  id: `r-${status}`,
  cycle_name: 'Q4 2026 review',
  status,
  due_date: '2026-12-31',
  created_at: '2026-12-01T00:00:00.000Z',
  final_rating: null,
  manager_feedback: null,
  ...extra,
});

describe('Employee overview', () => {
  beforeEach(() => {
    hr.available = true;
    hr.failing = false;
    hr.goals = [];
    hr.reviews = [];
    hr.pips = [];
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container.remove();
  });

  it('greets the employee and sums up their work in plain words', async () => {
    const text = await renderOverview();
    expect(text).toMatch(/Good (morning|afternoon|evening), Asha/);
    expect(text).toContain('Open Leads');
    expect(text).toContain('Follow-ups due today');
    expect(text).toContain('1 follow-up overdue');
    expect(text).toMatch(/Follow-ups due today1/);
    expect(text).toContain('1 request');
    expect(text).toContain('Waiting for approval');
    expect(text).toContain('In the last 7 days you finished 1 follow-up, logged 2 calls and 0 meetings.');
    // No technical labels or removed pages.
    expect(text).not.toMatch(/KPI|Scope|internal request/i);
    expect(container.querySelector('a[href="/me/requests"], a[href="/me/performance"]')).toBeNull();
  });

  it('shows only the department work card for non-sales employees', async () => {
    const text = await renderOverview({
      isSales: false,
      departmentName: 'Support',
      mainWork: { label: 'Assigned Tickets', value: 3, subtext: '1 inquiries', to: '/support/tickets' },
      leaves: [],
    });
    expect(text).toContain('Assigned Tickets');
    expect(text).not.toContain('Follow-ups due today');
    expect(text).toContain('All clear');
  });

  it('asks for the self-review when it is due and lets the employee write it', async () => {
    hr.reviews = [review('pending_self')];
    hr.goals = [
      { id: 'g1', title: 'Close 10 deals', scope: 'individual', status: 'in_progress', progress_pct: 40, due_date: '2026-12-31', actual_value: 4, unit: 'deals' },
      { id: 'g2', title: 'Team training', scope: 'department', status: 'at_risk', progress_pct: 10, due_date: '2026-12-31', actual_value: 1, unit: null },
      { id: 'g3', title: 'Old goal', scope: 'individual', status: 'cancelled', progress_pct: 0, due_date: '2026-06-30', actual_value: 0, unit: null },
    ];
    const text = await renderOverview();
    expect(text).toContain('Please write your self-review for Q4 2026 review');
    expect(text).toContain('Close 10 deals');
    expect(text).toContain('40% done');
    expect(text).toContain('needs attention');
    expect(text).not.toContain('Old goal');

    const write = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Write my self-review');
    expect(write).toBeTruthy();
    await act(async () => write!.click());
    expect(document.body.textContent).toContain('Self-Assessment');
  });

  it('describes later review stages and the final rating', async () => {
    hr.reviews = [review('pending_manager')];
    expect(await renderOverview()).toContain('Your manager is reviewing it now.');

    hr.reviews = [review('completed', { final_rating: 4, manager_feedback: 'Great quarter.' })];
    const done = await renderOverview();
    expect(done).toContain('Your final rating is 4 out of 5.');
    expect(done).toContain('Great quarter.');
  });

  it('stays calm when review data cannot load, and hides it when HR features are off', async () => {
    hr.failing = true;
    expect(await renderOverview()).toContain('could not be loaded right now');

    hr.failing = false;
    hr.available = false;
    expect(await renderOverview()).not.toContain('My review');
  });
});
