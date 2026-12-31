import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { MemoryMailer } from '../../../supabase/functions/_shared/hrms/mailer';
import { ToastProvider } from '@/context/ToastContext';
import { DateTimePicker } from '@/components/leads/pipeline/DateTimePicker';
import { DailyReportHistory } from '@/components/daily-progress/DailyReportHistory';
import { MyAttendancePage } from '@/pages/hr/workspace/AttendancePages';
import type { DailyProgressLog } from '@/types/crm';
import { __setHrActorForTests, __setHrTransportForTests, memoryFileStore } from '../hrms/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let box: HTMLDivElement;
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  __setHrActorForTests(null);
  __setHrTransportForTests(null);
});
const button = (text: string) => [...box.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
const click = (el: Element | undefined | null) => act(async () => void el!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i += 1) await act(async () => new Promise((r) => setTimeout(r, 10)));
  expect(ok()).toBe(true);
};

describe('follow-up date picker', () => {
  it('takes the date and time over only when Select is pressed', async () => {
    const onChange = vi.fn();
    act(() => root.render(<DateTimePicker value="2027-01-05T15:07" onChange={onChange} label="Follow-up date and time" />));
    expect(box.textContent).toContain('Jan 5, 2027, 3:07 PM');
    await click(box.querySelector('[aria-expanded]'));
    await act(async () => {
      const half = box.querySelector<HTMLSelectElement>('[aria-label="AM or PM"]')!;
      half.value = 'AM';
      half.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onChange).not.toHaveBeenCalled();
    await click(button('Select'));
    expect(onChange).toHaveBeenCalledWith('2027-01-05T03:07');
  });
});

describe('daily report history', () => {
  it("offers Edit on today's report only", async () => {
    const onEdit = vi.fn();
    const log = (id: string, date: string) => ({ id, log_date: date, logDate: date, summary_note: 'Note' }) as unknown as DailyProgressLog;
    act(() =>
      root.render(
        <DailyReportHistory title="t" logs={[log('a', '2026-12-31'), log('b', '2026-12-30')]} total={2} hasMore={false}
          onLoadMore={() => {}} emptyTitle="" emptyDescription="" editableDate="2026-12-31" onEdit={onEdit} />,
      ),
    );
    const edits = [...box.querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'Edit');
    expect(edits).toHaveLength(1);
    await click(edits[0]);
    expect(onEdit).toHaveBeenCalledOnce();
  });
});

describe('my attendance', () => {
  it('goes from check-in to check-out to completed without a page reload', async () => {
    const person = { id: 'emp-1', email: 'emp@digosolution.com', full_name: 'Asha Employee', department_code: 'sales', org_role: 'employee', status: 'active', job_title: null, manager_id: null };
    const repo = new MemoryHrRepo();
    repo.setDirectory([person as never]);
    __setHrTransportForTests('memory', { repo, mailer: new MemoryMailer(), files: memoryFileStore() });
    __setHrActorForTests({ ...person, role: 'sales' } as never);
    act(() => root.render(<MemoryRouter><ToastProvider><MyAttendancePage /></ToastProvider></MemoryRouter>));
    expect(button('Check In')).toBeUndefined();
    expect(box.textContent).toContain('Loading today’s attendance');
    await until(() => Boolean(button('Check In')));
    await click(button('Check In'));
    await until(() => Boolean(button('Check Out')));
    await click(button('Check Out'));
    await until(() => box.textContent!.includes('Completed ('));
  });
});
