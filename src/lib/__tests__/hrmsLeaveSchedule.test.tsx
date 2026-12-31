import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { MemoryMailer } from '../../../supabase/functions/_shared/hrms/mailer';
import type { DirectoryProfile } from '../../../supabase/functions/_shared/hrms/types';
import { ToastProvider } from '@/context/ToastContext';
import { HrLeavePage, MyLeavePage } from '@/pages/hr/workspace/LeavePages';
import { __setHrActorForTests, __setHrTransportForTests, memoryFileStore } from '../hrms/client';
import { hrApi } from '../hrms/api';
import { scheduleLeaveEndDate } from '../leaveQueue';

const EMPLOYEE: DirectoryProfile = {
  id: 'emp-leave-1',
  email: 'emp@digosolution.com',
  full_name: 'Asha Employee',
  department_code: 'sales',
  org_role: 'employee',
  status: 'active',
  job_title: null,
  manager_id: null,
};

let root: Root;
let box: HTMLDivElement;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const flush = async () => {
  for (let i = 0; i < 200; i += 1) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    if (i > 2 && !document.querySelector('[aria-busy="true"], button:disabled')) return;
  }
};

const setInputValue = async (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
};

describe('leave end date auto-scheduling', () => {
  beforeEach(() => {
    const repo = new MemoryHrRepo();
    repo.setDirectory([EMPLOYEE]);
    __setHrTransportForTests('memory', { repo, mailer: new MemoryMailer(), files: memoryFileStore() });
    __setHrActorForTests({ ...EMPLOYEE, role: 'sales', department_code: 'sales', status: 'active' } as never);
    box = document.body.appendChild(document.createElement('div'));
    root = createRoot(box);
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    __setHrActorForTests(null);
    __setHrTransportForTests(null);
  });

  it('shows HR a pending request that starts next year', async () => {
    const annual = (await hrApi.leaveTypes()).find((t) => t.code === 'annual')!;
    const nextYear = new Date().getFullYear() + 1;
    const start = [10, 11].map((d) => `${nextYear}-01-${d}`).find((d) => new Date(`${d}T00:00:00Z`).getUTCDay() !== 6)!;
    await hrApi.applyLeave({ leave_type_id: annual.id, start_date: start, days: 1, reason: 'Family event', file: null });

    __setHrActorForTests({ ...EMPLOYEE, id: 'hr-1', email: 'hr@digosolution.com', role: 'hr', department_code: 'hr', org_role: 'team_lead', status: 'active' } as never);
    await act(async () => {
      root.render(<MemoryRouter><ToastProvider><HrLeavePage /></ToastProvider></MemoryRouter>);
    });
    await flush();
    expect(box.textContent).toContain('Leave Requests (1 pending)');
    expect(box.textContent).toContain(start);
  });

  it('schedules end dates by counting working days and skipping weekends and public holidays', () => {
    expect(scheduleLeaveEndDate('2026-12-21', 1, [6])).toBe('2026-12-21');
    expect(scheduleLeaveEndDate('2026-12-21', 3, [6])).toBe('2026-12-23');
    // 2026-12-24 (Thu) + skip holiday 2026-12-25 (Fri) + skip Saturday 2026-12-26 -> Sun 2026-12-27, Mon 2026-12-28
    expect(scheduleLeaveEndDate('2026-12-24', 3, [6], new Set(['2026-12-25']))).toBe('2026-12-28');
  });

  it('applies leave using days without end_date and rejects a weekend start date', async () => {
    const types = await hrApi.leaveTypes();
    const annual = types.find((t) => t.code === 'annual')!;

    // 2026-12-24 (Thu), 2026-12-25 (Fri), skip Saturday 2026-12-26, 2026-12-27 (Sun)
    const created = await hrApi.applyLeave({
      leave_type_id: annual.id,
      start_date: '2026-12-24',
      days: 3,
      reason: 'Family trip',
    });
    expect(created.end_date).toBe('2026-12-27');
    expect(created.effective_days).toBe(3);

    await expect(
      hrApi.applyLeave({
        leave_type_id: annual.id,
        start_date: '2026-12-26',
        days: 1,
        reason: 'Weekend test',
      }),
    ).rejects.toMatchObject({
      status: 422,
      details: {
        fields: { start_date: 'Start date falls on a weekend or public holiday.' },
      },
    });
  });

  it('replaces End date with Leave for (days) in MyLeavePage and auto-schedules end date on submit', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter>
          <ToastProvider>
            <MyLeavePage />
          </ToastProvider>
        </MemoryRouter>,
      );
    });
    await flush();

    const labels = [...box.querySelectorAll('label')].map((el) => el.textContent ?? '');
    expect(labels.some((t) => /End date/i.test(t))).toBe(false);
    expect(labels.some((t) => /Leave for \(days\)/i.test(t))).toBe(true);

    const startInput = box.querySelector('input[type="date"]') as HTMLInputElement;
    const daysInput = box.querySelector('input[type="number"]') as HTMLInputElement;
    const reasonInput = box.querySelector('input[placeholder="Explain your leave request…"]') as HTMLInputElement;
    expect(daysInput.value).toBe('1');

    await setInputValue(startInput, '2026-12-24');
    await setInputValue(daysInput, '3');
    await setInputValue(reasonInput, 'Year-end trip');

    expect(box.textContent).toContain('Ends on 2026-12-27');

    const submitBtn = [...box.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Submit Leave Request');
    expect(submitBtn).toBeTruthy();
    await act(async () => {
      submitBtn!.click();
    });
    await flush();

    expect(box.textContent).toContain('2026-12-24 → 2026-12-27');
    expect(box.textContent).toContain('3d');
  });
});
