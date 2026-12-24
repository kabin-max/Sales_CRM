import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const data = vi.hoisted(() => ({ clientTarget: 0, earningTargetNpr: 0 }));

vi.mock('@/lib/crmStore', () => ({
  crmStore: {
    getSalesPerformanceSummary: async () => [
      {
        userId: 'u1',
        fullName: 'Bikash',
        email: 'b@example.com',
        role: 'sales',
        status: 'active',
        monthOnboardedClientsCount: 1,
        monthConfirmedEarningNpr: 50000,
        ...data,
      },
    ],
    getMyTargetProgress: async () => ({
      periodMonth: '2026-12',
      hasTarget: data.clientTarget > 0 || data.earningTargetNpr > 0,
      targetMet: false,
      clientsAchieved: 1,
      earningAchievedNpr: 50000,
      simulatedEarningNpr: 0,
      departmentCode: 'sales',
      ...data,
    }),
    listIncentiveRequests: async () => [],
  },
}));
vi.mock('@/lib/hrms/api', () => ({
  HRMS_UPDATED_EVENT: 'hrms-updated',
  hrApi: new Proxy({}, { get: () => async () => [] }),
}));

vi.mock('@/context/AuthContext', () => {
  const auth = {
    user: { id: 'u1' },
    profile: { id: 'u1', role: 'sales', org_role: 'employee', department_code: 'sales', status: 'active' },
  };
  return { useAuth: () => auth, useOptionalAuth: () => auth };
});

import { SalesPerformanceStrip } from '@/components/dashboard/SalesPerformanceStrip';
import { MyPayslipsPage } from '@/pages/hr/workspace/PayrollPages';
import { ToastProvider } from '@/context/ToastContext';

let root: Root;
let container: HTMLDivElement;

async function render(node: React.ReactNode) {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <ToastProvider>{node}</ToastProvider>
      </MemoryRouter>
    );
  });
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
  return container.textContent || '';
}

const bars = () => container.querySelectorAll('[style*="width"]').length;

describe('Monthly target display', () => {
  beforeEach(() => {
    data.clientTarget = 0;
    data.earningTargetNpr = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it.each([
    ['My Monthly Targets card', <SalesPerformanceStrip />],
    ['My Payslips', <MyPayslipsPage />],
  ])('%s shows an alert and no progress bars when no target was set', async (_name, page) => {
    const text = await render(page);
    expect(text).toContain('No target was set.');
    expect(text).not.toContain('Target Not Met');
    expect(bars()).toBe(0);
  });

  it.each([
    ['My Monthly Targets card', <SalesPerformanceStrip />],
    ['My Payslips', <MyPayslipsPage />],
  ])('%s shows progress bars once targets are set', async (_name, page) => {
    data.clientTarget = 4;
    data.earningTargetNpr = 100000;
    const text = await render(page);
    expect(text).not.toContain('No target was set.');
    expect(bars()).toBe(2);
  });

  it('hides only the target that was not set', async () => {
    data.clientTarget = 4;
    const text = await render(<SalesPerformanceStrip />);
    expect(text).toContain('1/4');
    expect(text).not.toContain('Earning Target');
    expect(bars()).toBe(1);
  });
});
