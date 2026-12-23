import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { MemoryMailer } from '../../../supabase/functions/_shared/hrms/mailer';
import type { DirectoryProfile } from '../../../supabase/functions/_shared/hrms/types';
import { ToastProvider } from '@/context/ToastContext';
import { MyAttendancePage } from '@/pages/hr/workspace/AttendancePages';
import { OvertimeReviewSection } from '@/pages/hr/workspace/OvertimeSections';
import { WorkingTimeSection } from '@/pages/hr/workspace/WorkingTimeSection';
import { __setHrActorForTests, __setHrTransportForTests, memoryFileStore } from '../hrms/client';
import { hrApi } from '../hrms/api';

const PEOPLE: DirectoryProfile[] = (['team_lead', 'employee'] as const).map((org_role) => ({
  id: org_role, email: `${org_role}@digosolution.com`, full_name: org_role === 'employee' ? 'Asha Employee' : 'Tara Lead',
  department_code: 'sales', org_role, status: 'active', job_title: null, manager_id: null,
}));
const as = (i: number) => __setHrActorForTests({ ...PEOPLE[i], role: 'sales', department_code: 'sales', status: 'active' } as never);

let root: Root;
let box: HTMLDivElement;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
/** Waits until nothing is loading or saving (the HRMS core is imported lazily). */
const flush = async () => {
  for (let i = 0; i < 200; i++) {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    if (i > 2 && !document.querySelector('[aria-busy="true"], button:disabled')) return;
  }
};
const render = async (node: React.ReactNode) => {
  await act(async () => root.render(<MemoryRouter><ToastProvider>{node}</ToastProvider></MemoryRouter>));
  await flush();
};
const click = async (text: string) => {
  const btn = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
  expect(btn, text).toBeTruthy();
  await act(async () => btn!.click());
  await flush();
};

beforeEach(async () => {
  const repo = new MemoryHrRepo();
  repo.setDirectory(PEOPLE);
  __setHrTransportForTests('memory', { repo, mailer: new MemoryMailer(), files: memoryFileStore() });
  // The page opens on the current month and points to last month's overtime.
  const [y, m] = new Date(Date.now() + 345 * 60_000).toISOString().split('-').map(Number);
  const date = `${new Date(Date.UTC(y, m - 2, 10)).toISOString().slice(0, 7)}-10`;
  await repo.insert('hr_attendance_records', {
    profile_id: 'employee', work_date: date, work_mode: 'office', status: 'present', source: 'portal_checkin',
    check_in_at: `${date}T04:15:00Z`, check_out_at: `${date}T12:15:00Z`,
    worked_minutes: 480, late_minutes: 0, early_leave_minutes: 0, overtime_minutes: 0,
  });
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

it('employee requests last month from My Attendance, then the team lead approves it without seeing pay', async () => {
  as(1);
  await render(<MyAttendancePage />);
  expect(box.textContent).toContain('You have 2h of overtime in');
  const open = [...box.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Open '))!;
  await click(open.textContent!);
  expect(box.textContent).toContain('0m / 120m'); // the same overtime on the sheet
  await click('Request overtime stipend');
  expect(box.textContent).toContain('With team lead');
  expect(box.textContent).toContain('already requested the stipend');

  as(0);
  await render(<OvertimeReviewSection requests={await hrApi.overtimeRequests()} onChanged={() => {}} />);
  expect(box.textContent).toContain('Asha Employee');
  expect([...box.querySelectorAll('th')].map((t) => t.textContent)).not.toContain('Stipend');
  await click('Review');
  await click('Reject');
  expect(document.body.textContent).toContain('Tell the employee why.');
  await click('Approve and send to HR');
  expect((await hrApi.overtimeRequests())[0].status).toBe('pending_hr');
});

it('team lead sets the working time of the department', async () => {
  as(0);
  await render(<WorkingTimeSection department="sales" />);
  expect(box.textContent).toContain('uses the company default');
  const limit = box.querySelector<HTMLInputElement>('input[type="number"]')!;
  expect(limit.value).toBe('6');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(limit, '8');
    limit.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('Save working time');
  expect(box.textContent).toContain('set by Tara Lead');
  expect(await hrApi.workingTime()).toMatchObject({ stipend_after_hours: 8 });
});
