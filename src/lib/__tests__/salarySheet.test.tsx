/** Salaries are set once by HR and paid by Finance from the month's sheet, with no monthly HR step. */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hrApi, type SalarySheet } from '@/lib/hrms/api';
import { __setHrActorForTests, __setHrTransportForTests, memoryFileStore } from '@/lib/hrms/client';
import { SalarySheetSection } from '@/pages/hr/workspace/SalarySheetSection';
import { nepalToday } from '@/pages/hr/recruitment/ui';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { MemoryMailer } from '../../../supabase/functions/_shared/hrms/mailer';
import type { DirectoryProfile, Payslip, SensitiveAccessLog } from '../../../supabase/functions/_shared/hrms/types';
import type { Profile } from '@/types/crm';

vi.mock('@/context/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));

const person = (id: string, dept: string, role: string, extra: Partial<DirectoryProfile> = {}): DirectoryProfile =>
  ({ id, email: `${id}@digosolution.com`, full_name: id, department_code: dept, org_role: role, status: 'active', job_title: 'Staff', manager_id: null, ...extra }) as DirectoryProfile;
const people = [
  person('hr-lead', 'hr', 'team_lead'),
  person('hr-emp', 'hr', 'employee'),
  person('fin-lead', 'finance', 'team_lead'),
  person('fin-emp', 'finance', 'employee'),
  person('sita', 'sales', 'employee'),
  person('ram', 'sales', 'employee'),
  person('later', 'sales', 'employee', { joined_on: '2026-02-10' }),
];
const as = (id: string) => __setHrActorForTests(people.find((p) => p.id === id) as unknown as Profile);
const JAN = { year: 2026, month: 1 };
const row = (s: SalarySheet, id: string) => s.rows.find((r) => r.profile_id === id)!;
const setSalary = (id: string, basic: number, from = '2020-01-01') =>
  hrApi.saveSalaryStructure(id, { effective_from: from, currency: 'NPR', basic_salary: basic });
/** Nobody has attendance in these tests, so HR sets the unpaid days. */
const fullMonth = (id: string, extra: Record<string, unknown> = {}) => hrApi.adjustSalary({ ...JAN, profile_id: id, absent_days: 0, ...extra });
const pay = (s: SalarySheet, ids: string[], ref = 'BATCH-1') =>
  hrApi.paySalaries({ ...JAN, employees: ids.map((id) => ({ profile_id: id, net_salary: row(s, id).figures!.net_salary })), payment_reference: ref });

let repo: MemoryHrRepo;
let root: Root | null = null;
beforeEach(async () => {
  repo = new MemoryHrRepo();
  repo.setDirectory(people);
  __setHrTransportForTests('memory', { repo, mailer: new MemoryMailer(), files: memoryFileStore() });
  as('hr-lead');
  await hrApi.savePayrollConfig({
    currency: 'NPR', fiscal_year: '2083/84', scheme: 'ssf', ssf_employee_rate: 11, ssf_employer_rate: 20, ssf_apply_on: 'basic',
    working_days_basis: 26, overtime_multiplier: 1.5, tax_slabs_single: [{ up_to: null, rate: 1 }], tax_slabs_married: [{ up_to: null, rate: 1 }],
    validate_now: true, validation_note: 'test',
  });
  await setSalary('sita', 60000);
  await setSalary('ram', 40000);
  await fullMonth('sita');
  await fullMonth('ram');
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  __setHrActorForTests(null);
  __setHrTransportForTests(null);
});

describe('salary sheet', () => {
  it('lets Finance pay selected employees straight from the salary HR set', async () => {
    as('fin-lead');
    let s = await hrApi.salarySheet(2026, 1);
    expect(row(s, 'sita')).toMatchObject({ state: 'due', figures: { gross_salary: 60000, ssf_employee: 6600 } });
    expect(row(s, 'hr-emp').state).toBe('no_salary');
    expect(row(s, 'later')).toBeUndefined();
    expect(await hrApi.payrollRuns()).toEqual([]);

    s = await pay(s, ['sita']);
    expect(row(s, 'sita')).toMatchObject({ state: 'paid', payment: { payment_reference: 'BATCH-1' } });
    expect(row(s, 'ram').state).toBe('due');
    let [run] = await hrApi.payrollRuns();
    expect(run).toMatchObject({ status: 'finance_approved', employee_count: 1 });
    await expect(pay(s, ['sita'])).rejects.toMatchObject({ status: 409 });

    s = await pay(s, ['ram'], 'BATCH-2');
    [run] = await hrApi.payrollRuns();
    expect(run).toMatchObject({ status: 'paid', employee_count: 2 });
    as('sita');
    expect(await hrApi.myPayslips()).toHaveLength(1);
  });

  it('needs nothing from HR in the next month, and reopens a paid month for a late salary', async () => {
    as('fin-lead');
    await pay(await hrApi.salarySheet(2026, 1), ['sita', 'ram']);
    expect(row(await hrApi.salarySheet(2026, 2), 'sita')).toMatchObject({ state: expect.stringMatching(/due/), figures: { basic_salary: 60000 } });
    as('hr-lead');
    await setSalary('hr-emp', 30000);
    await fullMonth('hr-emp');
    as('fin-lead');
    await pay(await hrApi.salarySheet(2026, 1), ['hr-emp']);
    expect((await hrApi.payrollRuns())[0]).toMatchObject({ status: 'paid', employee_count: 3 });
  });

  it('uses the salary in force that month and refuses an amount that changed on the way', async () => {
    as('fin-lead');
    const before = await hrApi.salarySheet(2026, 1);
    as('hr-lead');
    await setSalary('sita', 90000, '2026-02-01');
    await setSalary('ram', 50000, '2026-01-15');
    as('fin-lead');
    const after = await hrApi.salarySheet(2026, 1);
    expect(row(after, 'sita').figures!.basic_salary).toBe(60000);
    expect(row(after, 'ram').figures!.basic_salary).toBe(50000);
    expect(row(await hrApi.salarySheet(2026, 2), 'sita').figures!.basic_salary).toBe(90000);
    await expect(pay(before, ['sita', 'ram'])).rejects.toMatchObject({ code: 'SALARY_CHANGED' });
    expect(await repo.list<Payslip>('hr_payslips')).toEqual([]);
    expect(row(await hrApi.salarySheet(2026, 1), 'sita').state).toBe('due');
  });

  it('keeps HR changes and Finance holds until payment', async () => {
    const s0 = await hrApi.adjustSalary({ ...JAN, profile_id: 'sita', absent_days: 2, bonus: 5000, note: 'Festival' });
    expect(row(s0, 'sita')).toMatchObject({ adjustment: { bonus: 5000, note: 'Festival' }, figures: { bonus: 5000, absent_days: 2 } });
    as('fin-lead');
    await expect(hrApi.holdSalary({ ...JAN, profile_id: 'sita', hold: true })).rejects.toMatchObject({ status: 422 });
    let s = await hrApi.holdSalary({ ...JAN, profile_id: 'sita', hold: true, note: 'Check account' });
    expect(row(s, 'sita')).toMatchObject({ state: 'on_hold', hold_note: 'Check account', figures: { bonus: 5000 } });
    await expect(pay(s, ['sita'])).rejects.toMatchObject({ status: 409 });
    s = await pay(s, ['ram']);
    expect((await hrApi.payrollRuns())[0].status).toBe('finance_approved');
    s = await hrApi.holdSalary({ ...JAN, profile_id: 'sita', hold: false });
    s = await pay(s, ['sita']);
    expect((await repo.list<Payslip>('hr_payslips', { profile_id: 'sita' }))[0]).toMatchObject({ bonus: 5000, absent_days: 2, status: 'paid' });
    as('hr-lead');
    await expect(fullMonth('sita')).rejects.toMatchObject({ status: 409 });
  });

  it('pays a run HR had already prepared, and never pays twice', async () => {
    await repo.update('hr_payroll_config', 'default', { scheme: 'none' });
    const draft = await hrApi.generatePayrollRun(JAN);
    expect(draft.payslips).toHaveLength(2);
    await hrApi.adjustPayslip(draft.payslips.find((p) => p.profile_id === 'ram')!.id, { absent_days: 1 });
    await fullMonth('sita');
    as('fin-lead');
    let s = await hrApi.salarySheet(2026, 1);
    expect(row(s, 'ram').figures!.absent_days).toBe(1);
    expect(row(s, 'sita').figures!.absent_days).toBe(0);
    s = await hrApi.holdSalary({ ...JAN, profile_id: 'ram', hold: true, note: 'x' });
    expect(row(s, 'ram').state).toBe('on_hold');
    s = await hrApi.holdSalary({ ...JAN, profile_id: 'ram', hold: false });
    s = await pay(s, ['sita', 'ram']);
    expect((await hrApi.payrollRuns())[0].status).toBe('paid');
    expect(await repo.list<Payslip>('hr_payslips', { status: 'paid' })).toHaveLength(2);
  });

  it('limits who can see, change and pay, and logs bank details', async () => {
    for (const id of ['sita', 'hr-emp']) {
      as(id);
      await expect(hrApi.salarySheet(2026, 1)).rejects.toMatchObject({ status: 403 });
      await expect(hrApi.salarySheetBankDetails(2026, 1)).rejects.toMatchObject({ status: 403 });
    }
    as('fin-emp');
    const s = await hrApi.salarySheet(2026, 1);
    expect(s.can).toEqual({ pay: false, adjust: false, view_bank_details: true });
    for (const id of ['fin-emp', 'hr-lead']) {
      as(id);
      await expect(pay(s, ['sita'])).rejects.toMatchObject({ status: 403 });
      await expect(hrApi.holdSalary({ ...JAN, profile_id: 'sita', hold: true, note: 'x' })).rejects.toMatchObject({ status: 403 });
    }
    as('hr-lead');
    await hrApi.updateEmployeeSensitive('sita', { bank_name: 'Nabil Bank', bank_account_name: 'Sita', bank_account_no: '001122334455' });
    as('fin-lead');
    await expect(fullMonth('sita')).rejects.toMatchObject({ status: 403 });
    const bank = await hrApi.salarySheetBankDetails(2026, 1);
    expect(bank.find((b) => b.profile_id === 'sita')?.bank_account_no).toBe('001122334455');
    expect(await repo.list<SensitiveAccessLog>('hr_sensitive_access_log', { accessed_by: 'fin-lead' })).toHaveLength(1);
    await expect(hrApi.salarySheet(2099, 1)).rejects.toMatchObject({ status: 422 });
  });

  it('refuses to pay before the tax rates are validated', async () => {
    as('fin-lead');
    const s = await hrApi.salarySheet(2026, 1);
    await repo.update('hr_payroll_config', 'default', { validated_for_payroll: false });
    expect(row(await hrApi.salarySheet(2026, 1), 'sita').figures).toBeNull();
    await expect(pay(s, ['sita'])).rejects.toMatchObject({ code: 'PAYROLL_CONFIG_UNVALIDATED' });
  });
});

it('Finance sees everyone selected, can untick one, and pays the rest', async () => {
  const [year, month] = nepalToday().split('-').map(Number);
  for (const id of ['sita', 'ram']) await hrApi.adjustSalary({ year, month, profile_id: id, absent_days: 0 });
  as('fin-lead');
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root!.render(<MemoryRouter><SalarySheetSection onDownload={() => undefined} onChanged={() => undefined} /></MemoryRouter>));
  const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
  const until = (check: () => unknown) => vi.waitFor(async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(check()).toBeTruthy();
  }, 5000);

  await until(() => button('Pay Selected (2)'));
  await act(async () => (document.querySelector('[aria-label="Select ram"]') as HTMLInputElement).click());
  await act(async () => button('Pay Selected (1)')!.click());
  expect(document.body.textContent).toContain('No bank account on file: sita');
  const reference = document.querySelector('form input[maxlength="120"]') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(reference, 'TXN-9');
    reference.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button('Record Payment')!.click());
  await until(() => document.body.textContent?.includes('TXN-9') && !button('Record Payment'));
  const s = await hrApi.salarySheet(year, month);
  expect(row(s, 'sita').state).toBe('paid');
  expect(row(s, 'ram').state).toBe('due');
});
