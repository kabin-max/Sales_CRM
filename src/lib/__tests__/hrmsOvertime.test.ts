/** Overtime stipend: attendance -> request -> Team Lead -> HR -> payroll. */
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { MemoryMailer } from '../../../supabase/functions/_shared/hrms/mailer';
import type { DirectoryProfile } from '../../../supabase/functions/_shared/hrms/types';
import { __setHrActorForTests, __setHrTransportForTests, memoryFileStore } from '../hrms/client';
import { hrApi } from '../hrms/api';

const person = (id: string, department_code: string, org_role: DirectoryProfile['org_role'], manager_id: string | null = null): DirectoryProfile => ({
  id, email: `${id}@digosolution.com`, full_name: id, department_code, org_role, status: 'active', job_title: null, manager_id,
});
const PEOPLE = [
  person('admin', 'admin', 'admin'),
  person('hr-lead', 'hr', 'team_lead', 'admin'),
  person('hr-emp', 'hr', 'employee', 'hr-lead'),
  person('sales-lead', 'sales', 'team_lead'),
  person('sales-emp', 'sales', 'employee', 'sales-lead'),
  person('sales-emp2', 'sales', 'employee', 'sales-lead'),
  person('mkt-lead', 'marketing', 'team_lead'),
];
const MONTH = '2026-11';
const CONFIG = {
  currency: 'NPR', fiscal_year: '2083/84', scheme: 'none', working_days_basis: 26, overtime_multiplier: 1.5,
  tax_slabs_single: [{ up_to: null, rate: 0 }], tax_slabs_married: [{ up_to: null, rate: 0 }], validate_now: true,
};
const SALARY = { effective_from: '2026-01-01', basic_salary: 41600, overtime_hourly_rate: 300 };

let repo: MemoryHrRepo;
let now: Date;

function as(id: string) {
  const p = PEOPLE.find((x) => x.id === id)!;
  __setHrActorForTests({ ...p, role: p.department_code as never, department_code: p.department_code as never, status: 'active' } as never);
}
const day = (work_date: string, hours: number, work_mode = 'office', profile_id = 'sales-emp') =>
  repo.insert('hr_attendance_records', {
    profile_id, work_date, work_mode, status: 'present', source: 'portal_checkin',
    check_in_at: `${work_date}T04:15:00Z`,
    check_out_at: hours ? new Date(Date.parse(`${work_date}T04:15:00Z`) + hours * 3_600_000).toISOString() : null,
    worked_minutes: hours * 60, late_minutes: 0, early_leave_minutes: 0, overtime_minutes: Math.max(0, hours - 8) * 60,
  });
const status = (p: Promise<unknown>, code: number) => expect(p).rejects.toMatchObject({ status: code });

async function approved(): Promise<string> {
  as('sales-emp');
  const { id } = await hrApi.requestOvertime({ month: MONTH });
  as('sales-lead');
  await hrApi.decideOvertime(id, { decision: 'approve' });
  as('hr-lead');
  await hrApi.decideOvertime(id, { decision: 'approve' });
  return id;
}

beforeEach(async () => {
  now = new Date('2026-12-02T05:00:00Z');
  repo = new MemoryHrRepo();
  repo.setDirectory(PEOPLE);
  __setHrTransportForTests('memory', { repo, mailer: new MemoryMailer(), files: memoryFileStore(), now: () => now });
  as('hr-lead');
  await hrApi.savePayrollConfig(CONFIG);
  await hrApi.saveSalaryStructure('sales-emp', SALARY);
  await day('2026-11-02', 9); // 3h over 6
  await day('2026-11-03', 6); // exactly 6: none
  await day('2026-11-04', 7.5); // 1.5h
  await day('2026-11-05', 10, 'remote'); // not in the office
  await day('2026-11-06', 0); // no check-out
  await day('2026-12-01', 10); // another month
});

describe('overtime calculation', () => {
  it('counts only office time beyond 6 hours a day, in that month', async () => {
    as('sales-emp');
    const p = await hrApi.overtimePreview(MONTH);
    expect(p.days.map((d) => [d.date, d.overtime_minutes])).toEqual([['2026-11-02', 180], ['2026-11-04', 90]]);
    expect(p).toMatchObject({ overtime_minutes: 270, threshold_hours: 6, hourly_rate: 300, amount: 1350, blocked_reason: null });
  });

  it('uses the limit HR sets, and an older client saving settings does not reset it', async () => {
    const base = { work_start_time: '10:00', work_end_time: '18:00', standard_hours: 8, weekend_days: [6], overtime_enabled: true };
    as('hr-lead');
    await hrApi.saveAttendanceSettings({ ...base, stipend_after_hours: 8 });
    await hrApi.saveAttendanceSettings(base);
    as('sales-emp');
    expect((await hrApi.overtimePreview(MONTH)).overtime_minutes).toBe(60);
  });

  it('opens a month only once it is over in Nepal', async () => {
    as('sales-emp');
    now = new Date('2026-11-30T18:14:00Z'); // 23:59 on 30 Nov
    await status(hrApi.requestOvertime({ month: MONTH }), 409);
    now = new Date('2026-11-30T18:15:00Z'); // 00:00 on 1 Dec
    expect((await hrApi.requestOvertime({ month: MONTH })).status).toBe('pending_team_lead');
  });

  it('refuses a month without overtime, a bad month and a second request', async () => {
    as('sales-emp');
    await status(hrApi.requestOvertime({ month: '2026-10' }), 409);
    await status(hrApi.requestOvertime({ month: '2026-13' }), 422);
    await hrApi.requestOvertime({ month: MONTH });
    await status(hrApi.requestOvertime({ month: MONTH }), 409);
  });
});

describe('review', () => {
  it('goes Team Lead then HR, notifying each', async () => {
    as('sales-emp');
    const { id } = await hrApi.requestOvertime({ month: MONTH, note: 'Launch week' });
    as('hr-lead');
    await status(hrApi.decideOvertime(id, { decision: 'approve' }), 403); // team lead first
    as('sales-lead');
    expect((await hrApi.decideOvertime(id, { decision: 'approve' })).status).toBe('pending_hr');
    await status(hrApi.decideOvertime(id, { decision: 'approve' }), 403); // cannot do HR's step
    as('hr-lead');
    expect((await hrApi.decideOvertime(id, { decision: 'approve', note: 'ok' })).status).toBe('approved');
    await status(hrApi.decideOvertime(id, { decision: 'reject', note: 'x' }), 409);
    as('sales-emp');
    expect((await hrApi.overtimeRequests({ mine: true }))[0]).toMatchObject({ amount: 1350, team_lead_name: 'sales-lead', hr_name: 'hr-lead' });
    const notes = await repo.list<{ user_id: string }>('notifications');
    expect(notes.map((n) => n.user_id)).toEqual(['sales-lead', 'hr-lead', 'sales-emp', 'sales-emp']);
  });

  it('lets nobody else see or decide, and hides pay from the team lead', async () => {
    as('sales-emp');
    const { id } = await hrApi.requestOvertime({ month: MONTH });
    for (const other of ['mkt-lead', 'sales-emp2', 'hr-emp']) {
      as(other);
      expect(await hrApi.overtimeRequests(), other).toEqual([]);
      await status(hrApi.decideOvertime(id, { decision: 'approve' }), 403);
    }
    as('sales-emp');
    await status(hrApi.decideOvertime(id, { decision: 'approve' }), 403);
    as('sales-lead');
    expect((await hrApi.overtimeRequests())[0]).toMatchObject({ amount: null, hourly_rate: null, overtime_minutes: 270, can_review: true });
    as('hr-lead');
    expect((await hrApi.overtimeRequests())[0]).toMatchObject({ amount: 1350, can_review: false });
  });

  it('needs a reason to reject, after which the employee can ask again', async () => {
    as('sales-emp');
    const { id } = await hrApi.requestOvertime({ month: MONTH });
    as('sales-lead');
    await status(hrApi.decideOvertime(id, { decision: 'reject' }), 422);
    await hrApi.decideOvertime(id, { decision: 'reject', note: 'Not agreed beforehand' });
    as('sales-emp');
    expect((await hrApi.overtimeRequests({ mine: true }))[0]).toMatchObject({ status: 'rejected', team_lead_note: 'Not agreed beforehand' });
    expect((await hrApi.requestOvertime({ month: MONTH })).status).toBe('pending_team_lead');
  });

  it("sends a team lead's own request to HR, and HR's own to an admin", async () => {
    await day('2026-11-02', 8, 'office', 'sales-lead');
    await day('2026-11-02', 8, 'office', 'hr-lead');
    as('sales-lead');
    expect((await hrApi.requestOvertime({ month: MONTH })).status).toBe('pending_hr');
    as('hr-lead');
    const own = await hrApi.requestOvertime({ month: MONTH });
    await status(hrApi.decideOvertime(own.id, { decision: 'approve' }), 403);
    as('admin');
    expect((await hrApi.decideOvertime(own.id, { decision: 'approve' })).status).toBe('pending_hr');
    as('hr-lead');
    await status(hrApi.decideOvertime(own.id, { decision: 'approve' }), 403);
  });

  it('needs a salary before HR can approve', async () => {
    await day('2026-11-02', 8, 'office', 'sales-emp2');
    as('sales-emp2');
    const { id } = await hrApi.requestOvertime({ month: MONTH });
    as('sales-lead');
    await hrApi.decideOvertime(id, { decision: 'approve' });
    as('hr-lead');
    await status(hrApi.decideOvertime(id, { decision: 'approve' }), 409);
    await hrApi.saveSalaryStructure('sales-emp2', { ...SALARY, overtime_hourly_rate: 0 });
    await hrApi.decideOvertime(id, { decision: 'approve' });
    expect((await hrApi.overtimeRequests()).find((r) => r.id === id)).toMatchObject({ hourly_rate: 300, amount: 600 }); // 41600 / 208h x 1.5
  });
});

describe('payroll', () => {
  const slip = async (month: number) => (await hrApi.generatePayrollRun({ year: 2026, month })).payslips.find((s) => s.profile_id === 'sales-emp')!;

  it('pays an approved stipend once, keeping the amount through other adjustments', async () => {
    await approved();
    const nov = await slip(11);
    expect(nov).toMatchObject({ overtime_hours: 4.5, overtime_pay: 1350, gross_salary: 42950 });
    await hrApi.saveSalaryStructure('sales-emp', { ...SALARY, overtime_hourly_rate: 999 });
    const adjusted = await hrApi.adjustPayslip(nov.id, { bonus: 100, overtime_hours: 4.5 });
    expect(adjusted.payslips[0]).toMatchObject({ overtime_pay: 1350, bonus: 100 });
    expect(await slip(12)).toMatchObject({ overtime_hours: 0, overtime_pay: 0 });
  });

  it('does not pay unapproved overtime; a late approval is paid by the next run', async () => {
    expect((await slip(11)).overtime_pay).toBe(0);
    await approved();
    expect((await slip(12)).overtime_pay).toBe(1350);
  });

  it('releases the stipend when the run is cancelled', async () => {
    await approved();
    const run = await hrApi.generatePayrollRun({ year: 2026, month: 11 });
    await hrApi.advancePayrollRun(run.run.id, { action: 'cancel' });
    expect((await slip(11)).overtime_pay).toBe(1350);
  });

  it('refuses a month whose payslip already paid overtime automatically', async () => {
    const s = await slip(11);
    await hrApi.adjustPayslip(s.id, { overtime_hours: 1 });
    as('sales-emp');
    await status(hrApi.requestOvertime({ month: MONTH }), 409);
  });
});

describe('working time set by the team lead', () => {
  const NEW = { department_code: 'sales', work_start_time: '09:00', work_end_time: '17:00', stipend_after_hours: 8 };

  it('starts from the company default and is managed by that team lead or an admin only', async () => {
    as('sales-lead');
    expect(await hrApi.workingTime()).toMatchObject({ department_code: 'sales', work_start_time: '10:00', stipend_after_hours: 6, effective_from: null });
    await status(hrApi.workingTime('marketing'), 403);
    await status(hrApi.saveWorkingTime({ ...NEW, department_code: 'marketing' }), 403);
    await status(hrApi.saveWorkingTime({ ...NEW, work_end_time: '08:00' }), 422);
    for (const id of ['sales-emp', 'mkt-lead', 'hr-emp', 'hr-lead']) {
      as(id);
      await status(hrApi.saveWorkingTime(NEW), 403);
    }
    as('admin');
    expect(await hrApi.saveWorkingTime(NEW)).toMatchObject({ effective_from: '2026-12-02', updated_by_name: 'admin' });
    as('sales-lead');
    expect(await hrApi.saveWorkingTime({ ...NEW, stipend_after_hours: 7 })).toMatchObject({ stipend_after_hours: 7, updated_by_name: 'sales-lead' });
    expect(await repo.list('hr_department_working_time')).toHaveLength(1); // same day: corrected, not stacked
    for (const id of ['sales-emp', 'hr-lead']) {
      as(id);
      expect((await hrApi.notifications()).filter((n) => n.type === 'hr.working_time').length).toBeGreaterThan(0);
    }
  });

  it('applies from that day on, to that department only', async () => {
    as('sales-lead');
    await hrApi.saveWorkingTime(NEW);
    await day('2026-12-02', 9);
    await day('2026-12-02', 9, 'office', 'mkt-lead');
    now = new Date('2027-01-02T05:00:00Z');
    as('sales-emp');
    expect(await hrApi.overtimePreview(MONTH)).toMatchObject({ overtime_minutes: 270, threshold_hours: 6 }); // before the change
    expect((await hrApi.overtimePreview('2026-12')).days.map((d) => [d.date, d.limit_hours, d.overtime_minutes])).toEqual([['2026-12-01', 6, 240], ['2026-12-02', 8, 60]]);
    as('mkt-lead');
    expect(await hrApi.overtimePreview('2026-12')).toMatchObject({ overtime_minutes: 180, threshold_hours: 6 });
  });

  it('decides who is late and who left early', async () => {
    as('sales-lead');
    await hrApi.saveWorkingTime({ ...NEW, work_start_time: '07:00', work_end_time: '10:00', stipend_after_hours: 3 });
    now = new Date('2026-12-03T01:15:00Z'); // 07:00 in Nepal
    as('sales-emp');
    expect((await hrApi.attendanceRecords({ mine: true })).settings.work_start_time).toBe('07:00');
    await hrApi.checkIn({ work_mode: 'office' });
    now = new Date('2026-12-03T04:15:00Z');
    expect(await hrApi.checkOut({})).toMatchObject({ status: 'present', late_minutes: 0, early_leave_minutes: 0, overtime_minutes: 0 });
    as('mkt-lead');
    now = new Date('2026-12-03T05:15:00Z'); // 11:00, company start 10:00
    expect(await hrApi.checkIn({ work_mode: 'office' })).toMatchObject({ status: 'late', late_minutes: 45 });
  });
});
