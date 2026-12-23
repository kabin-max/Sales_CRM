/** Finance salary payments: bank access, per-employee payment, holds, SSF deposit, payslip split. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hrApi } from '@/lib/hrms/api';
import { __setHrActorForTests, __setHrTransportForTests, memoryFileStore } from '@/lib/hrms/client';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { MemoryMailer } from '../../../supabase/functions/_shared/hrms/mailer';
import { renderPayslipPdf } from '../../../supabase/functions/_shared/hrms/payslipPdf';
import type { DirectoryProfile, Payslip, SensitiveAccessLog } from '../../../supabase/functions/_shared/hrms/types';
import type { Profile } from '@/types/crm';

const person = (id: string, dept: string, role: string): DirectoryProfile =>
  ({ id, email: `${id}@digosolution.com`, full_name: id, department_code: dept, org_role: role, status: 'active', job_title: 'Staff', manager_id: null }) as DirectoryProfile;
const people = [
  person('hr-lead', 'hr', 'team_lead'),
  person('hr-emp', 'hr', 'employee'),
  person('fin-lead', 'finance', 'team_lead'),
  person('fin-emp', 'finance', 'employee'),
  person('sita', 'sales', 'employee'),
  person('ram', 'sales', 'employee'),
];
const as = (id: string) => __setHrActorForTests(people.find((p) => p.id === id) as unknown as Profile);
const pay = (ref: string) => ({ action: 'pay', payment_reference: ref, payment_method: 'bank_transfer' });

let repo: MemoryHrRepo;
let runId: string;
let slips: Record<string, string>;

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
  for (const id of ['sita', 'ram']) {
    await hrApi.saveSalaryStructure(id, { effective_from: '2020-01-01', currency: 'NPR', basic_salary: 60000, revision_reason: 'start' });
  }
  await hrApi.updateEmployeeSensitive('sita', {
    citizenship_no: '27-01-75-01234', pan_no: '987654321', bank_name: 'Nabil Bank', bank_branch: 'Pulchowk', bank_account_name: 'Sita', bank_account_no: '001122334455',
  });
  const detail = await hrApi.generatePayrollRun({ year: 2026, month: 1 });
  runId = detail.run.id;
  slips = Object.fromEntries(detail.payslips.map((s) => [s.profile_id, s.id]));
  await hrApi.advancePayrollRun(runId, { action: 'hr_verify' });
  as('fin-lead');
  await hrApi.advancePayrollRun(runId, { action: 'finance_approve' });
});
afterEach(() => {
  __setHrActorForTests(null);
  __setHrTransportForTests(null);
});

describe('bank details', () => {
  it('shows every Finance member the full account number and logs it', async () => {
    for (const id of ['fin-emp', 'fin-lead']) {
      as(id);
      const rows = await hrApi.payrollBankDetails(runId);
      expect(rows.find((r) => r.profile_id === 'sita')).toMatchObject({ bank_account_no: '001122334455', bank_name: 'Nabil Bank', pan_no: '987654321' });
      expect(rows.find((r) => r.profile_id === 'ram')?.bank_account_no).toBeNull();
      expect(JSON.stringify(rows)).not.toContain('27-01-75-01234');
    }
    const log = await repo.list<SensitiveAccessLog>('hr_sensitive_access_log', { profile_id: 'sita' });
    expect(log.map((l) => l.accessed_by).sort()).toEqual(['fin-emp', 'fin-lead']);
  });

  it('refuses everyone outside Finance and HR administrators', async () => {
    for (const id of ['sita', 'hr-emp']) {
      as(id);
      await expect(hrApi.payrollBankDetails(runId)).rejects.toMatchObject({ status: 403 });
    }
  });

  it('lets Finance reveal bank details on the profile, with citizenship still masked', async () => {
    as('fin-emp');
    const r = await hrApi.revealEmployeeSensitive('sita', 'Salary transfer');
    expect(r.bank_account_no).toBe('001122334455');
    expect(r.citizenship_no).toMatch(/^•+1234$/);
    await expect(hrApi.updateEmployeeSensitive('sita', { bank_name: 'X' })).rejects.toMatchObject({ status: 403 });
  });
});

describe('payments', () => {
  it('pays one employee at a time and closes the run with the last one', async () => {
    let d = await hrApi.updatePayslipPayment(slips.sita, { ...pay('TXN-1'), payment_date: '2026-02-01' });
    expect(d.run.status).toBe('finance_approved');
    expect(d.can.return_to_draft).toBe(false);
    expect(d.payslips.find((s) => s.profile_id === 'sita')).toMatchObject({ status: 'paid', payment_reference: 'TXN-1', paid_bank_name: 'Nabil Bank', paid_account_last4: '4455' });
    await expect(hrApi.updatePayslipPayment(slips.sita, pay('TXN-1b'))).rejects.toMatchObject({ status: 409 });
    await expect(hrApi.advancePayrollRun(runId, { action: 'return_to_draft' })).rejects.toMatchObject({ status: 409 });
    as('hr-lead');
    await expect(hrApi.advancePayrollRun(runId, { action: 'cancel' })).rejects.toMatchObject({ status: 409 });

    as('fin-lead');
    d = await hrApi.updatePayslipPayment(slips.ram, pay('TXN-2'));
    expect(d.run.status).toBe('paid');
    expect(d.run.payment_reference).toBeNull(); // two different references
  });

  it('skips a held payment when marking all paid, and keeps the note from the employee', async () => {
    await expect(hrApi.updatePayslipPayment(slips.ram, { action: 'hold' })).rejects.toMatchObject({ status: 422 });
    await hrApi.updatePayslipPayment(slips.ram, { action: 'hold', note: 'No bank account' });
    await expect(hrApi.updatePayslipPayment(slips.ram, pay('X'))).rejects.toMatchObject({ status: 409 });
    let d = await hrApi.advancePayrollRun(runId, { action: 'mark_paid', payment_reference: 'BATCH' });
    expect(d.run.status).toBe('finance_approved');
    expect(d.payslips.find((s) => s.profile_id === 'ram')?.status).toBe('approved');
    await expect(hrApi.advancePayrollRun(runId, { action: 'mark_paid', payment_reference: 'BATCH' })).rejects.toMatchObject({ status: 409 });

    as('ram');
    expect((await hrApi.myPayslips())[0].payment_note).toBeNull();
    expect(JSON.stringify(await hrApi.employee('ram'))).not.toContain('No bank account');

    as('fin-lead');
    await hrApi.updatePayslipPayment(slips.ram, { action: 'release' });
    d = await hrApi.advancePayrollRun(runId, { action: 'mark_paid', payment_reference: 'BATCH' });
    expect(d.run).toMatchObject({ status: 'paid', payment_reference: 'BATCH' });
  });

  it('never pays twice when two payments arrive together', async () => {
    const res = await Promise.allSettled([hrApi.updatePayslipPayment(slips.sita, pay('A')), hrApi.updatePayslipPayment(slips.sita, pay('B'))]);
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('rejects a future date, and Finance employees, HR and staff cannot record payments', async () => {
    await expect(hrApi.updatePayslipPayment(slips.sita, { ...pay('X'), payment_date: '2099-01-01' })).rejects.toMatchObject({ status: 422 });
    for (const id of ['fin-emp', 'hr-lead', 'sita']) {
      as(id);
      await expect(hrApi.updatePayslipPayment(slips.sita, pay('X'))).rejects.toMatchObject({ status: 403 });
      await expect(hrApi.recordSsfDeposit(runId, { amount: 1, deposit_date: '2026-02-01', reference: 'X' })).rejects.toMatchObject({ status: 403 });
    }
  });
});

it('records the SSF deposit and keeps a corrected entry in the notes', async () => {
  let d = await hrApi.recordSsfDeposit(runId, { amount: 37200, deposit_date: '2026-02-02', reference: 'SSF-1' });
  expect(d.ssf_due).toEqual({ employee: 13200, employer: 24000, total: 37200 });
  expect(d.run).toMatchObject({ ssf_deposit_amount: 37200, ssf_deposit_date: '2026-02-02', ssf_deposit_reference: 'SSF-1', ssf_deposited_by: 'fin-lead' });
  d = await hrApi.recordSsfDeposit(runId, { amount: 37200, deposit_date: '2026-02-03', reference: 'SSF-2' });
  expect(d.run.ssf_deposit_reference).toBe('SSF-2');
  expect(d.run.notes).toContain('SSF-1');
});

it('gives the employee the payment split, and the PDF renders with many allowances', async () => {
  await hrApi.updatePayslipPayment(slips.sita, pay('TXN-1'));
  as('sita');
  const slip = (await hrApi.myPayslips())[0];
  expect(slip).toMatchObject({ ssf_employee: 6600, ssf_employer: 12000, paid_account_last4: '4455', payment_method: 'bank_transfer' });
  const other_allowances = Array.from({ length: 14 }, (_, i) => ({ name: `Allowance ${i}`, amount: 100 }));
  const input = { company_name: 'Digo', employee_name: 'Sita', employee_code: 'E1', employee_email: 's@x.co', department_name: 'Sales', designation_name: 'Rep' };
  for (const payslip of [slip, { ...slip, other_allowances }] as Payslip[]) {
    expect((await renderPayslipPdf({ ...input, payslip })).length).toBeGreaterThan(1000);
  }
});
