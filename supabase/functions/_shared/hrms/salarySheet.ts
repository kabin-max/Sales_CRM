/**
 * HRMS — monthly salary sheet (Finance).
 *
 * Lists every employee with the pay their salary structure gives for the month.
 * Nothing is prepared beforehand: amounts are calculated live, and the payslip is
 * created when Finance pays. HR may enter a one-off change for a month and
 * Finance may hold a payment; both are kept in hr_salary_adjustments.
 *
 * Payslips left unpaid by the older run workflow keep their prepared amounts and
 * are paid from here too.
 */
import type { HrContext } from './context.ts';
import {
  insertPayrollRun,
  insertPayslip,
  loadPayMonth,
  loadPayrollConfig,
  MONTH_NAMES,
  openBankDetails,
  payPayslips,
  readPayment,
  refreshRunTotals,
  type BankDetail,
  type PayCalculation,
  type PayMonth,
  type PayslipFigures,
} from './payroll.ts';
import { ensure } from './policy.ts';
import { fields, type Fields } from './validate.ts';
import {
  conflict,
  HrError,
  invalid,
  notFound,
  type OrgDepartment,
  type OvertimeRequest,
  type PayrollConfig,
  type PayrollRun,
  type Payslip,
  type SalaryAdjustment,
  type SensitiveInfo,
} from './types.ts';

const MAX_EMPLOYEES = 1000;

export type SalaryState = 'due' | 'on_hold' | 'paid' | 'nothing_due' | 'no_salary';

export interface SalarySheetRow {
  profile_id: string;
  employee_name: string;
  department_name: string;
  state: SalaryState;
  /** Set when the employee joined during the month: the salary is not reduced by itself. */
  joined_on: string | null;
  has_bank_account: boolean;
  hold_note: string | null;
  /** HR's one-off change for this month. */
  adjustment: Pick<SalaryAdjustment, 'bonus' | 'incentive' | 'absent_days' | 'unpaid_leave_days' | 'note'> | null;
  /** null until a salary and validated tax rates exist. */
  figures: PayslipFigures | null;
  /** Set once paid. */
  payment: Pick<Payslip, 'paid_at' | 'payment_method' | 'payment_reference'> & { payslip_id: string } | null;
}

export interface SalarySheet {
  year: number;
  month: number;
  /** false until the tax slabs and SSF rates are validated. */
  config_ready: boolean;
  /** The month is not over: absences are counted up to today. */
  in_progress: boolean;
  rows: SalarySheetRow[];
  can: { pay: boolean; adjust: boolean; view_bank_details: boolean };
}

interface Loaded {
  sheet: SalarySheet;
  config: PayrollConfig;
  payMonth: PayMonth;
  run: PayrollRun | null;
  slips: Map<string, Payslip>;
  calcs: Map<string, PayCalculation>;
}

function readMonth(ctx: HrContext, f: Fields): { year: number; month: number } {
  const year = f.number('year', { required: true, int: true, min: 2000, max: 2100, label: 'Year' });
  const month = f.number('month', { required: true, int: true, min: 1, max: 12, label: 'Month' });
  if (year && month && `${year}-${String(month).padStart(2, '0')}` > ctx.today().slice(0, 7)) {
    f.addError('month', 'This month has not started yet.');
  }
  return { year: year ?? 0, month: month ?? 0 };
}

const monthLabel = (year: number, month: number) => `${MONTH_NAMES[month - 1]} ${year}`;

function figuresOf(slip: Payslip): PayslipFigures {
  const {
    id: _id, run_id: _run, payslip_code: _code, status: _status, payment_reference: _ref, payment_method: _method, on_hold: _hold,
    payment_note: _note, paid_bank_name: _bank, paid_account_last4: _last4, paid_at: _paid, pdf_path: _pdf, notified_at: _notified,
    created_at: _created, updated_at: _updated, ...figures
  } = slip;
  return figures;
}

async function loadSheet(ctx: HrContext, year: number, month: number): Promise<Loaded> {
  const [roles, config, dir, depts, runs, adjustments, bankRows] = await Promise.all([
    ctx.roles(),
    loadPayrollConfig(ctx),
    ctx.directory(),
    ctx.repo.list<OrgDepartment>('hr_org_departments'),
    ctx.repo.list<PayrollRun>('hr_payroll_runs', { year, month }),
    ctx.repo.list<SalaryAdjustment>('hr_salary_adjustments', { year, month }),
    ctx.repo.list<SensitiveInfo>('hr_sensitive_info'),
  ]);
  const run = runs.find((r) => r.status !== 'cancelled') ?? null;
  const [payMonth, slipRows] = await Promise.all([
    loadPayMonth(ctx, config, year, month),
    run ? ctx.repo.list<Payslip>('hr_payslips', { run_id: run.id }) : Promise.resolve([] as Payslip[]),
  ]);
  const slips = new Map(slipRows.map((s) => [s.profile_id, s]));
  const adjByProfile = new Map(adjustments.map((a) => [a.profile_id, a]));
  const deptById = new Map(depts.map((d) => [d.id, d.name]));
  const withBank = new Set(bankRows.filter((b) => b.bank_account_no).map((b) => b.profile_id));
  const byId = new Map(dir.map((p) => [p.id, p]));
  const calcs = new Map<string, PayCalculation>();

  const ids = new Set([
    ...dir.filter((p) => p.status === 'active' && !(p.joined_on && p.joined_on > payMonth.period_end)).map((p) => p.id),
    ...payMonth.eligible,
    ...slips.keys(),
  ]);

  const rows = [...ids].map((id): SalarySheetRow => {
    const person = byId.get(id);
    const slip = slips.get(id);
    const adj = adjByProfile.get(id);
    const calc = slip ? null : payMonth.calculate(id, adj);
    if (calc) calcs.set(id, calc);
    const figures = slip ? figuresOf(slip) : config.validated_for_payroll ? calc?.figures ?? null : null;
    const held = slip ? slip.on_hold : Boolean(adj?.on_hold);

    let state: SalaryState = 'due';
    if (slip?.status === 'paid') state = 'paid';
    else if (!slip && !calc) state = 'no_salary';
    else if (held) state = 'on_hold';
    else if (figures && figures.net_salary <= 0) state = 'nothing_due';

    const changed = adj && [adj.bonus, adj.incentive, adj.absent_days, adj.unpaid_leave_days].some((v) => v !== null);
    const joined = person?.joined_on ?? null;
    return {
      profile_id: id,
      employee_name: person?.full_name ?? 'Unknown',
      department_name: (figures?.org_department_id && deptById.get(figures.org_department_id)) || person?.department_code || 'Unassigned',
      state,
      joined_on: joined && joined > payMonth.period_start && joined <= payMonth.period_end ? joined : null,
      has_bank_account: withBank.has(id),
      hold_note: state === 'on_hold' ? (slip ? slip.payment_note : adj?.hold_note ?? null) : null,
      adjustment: changed
        ? { bonus: adj.bonus, incentive: adj.incentive, absent_days: adj.absent_days, unpaid_leave_days: adj.unpaid_leave_days, note: adj.note }
        : null,
      figures,
      payment:
        slip?.status === 'paid'
          ? { payslip_id: slip.id, paid_at: slip.paid_at, payment_method: slip.payment_method, payment_reference: slip.payment_reference }
          : null,
    };
  });

  return {
    config,
    payMonth,
    run,
    slips,
    calcs,
    sheet: {
      year,
      month,
      config_ready: config.validated_for_payroll,
      in_progress: ctx.today() < payMonth.period_end,
      rows: rows.sort((a, b) => a.employee_name.localeCompare(b.employee_name)),
      can: { pay: roles.isFinanceApprover, adjust: roles.isHrAdmin, view_bank_details: roles.isFinance || roles.isHrAdmin },
    },
  };
}

export async function getSalarySheet(ctx: HrContext, query: { year?: string; month?: string }): Promise<SalarySheet> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin || roles.isFinance || roles.isFinalApprover, 'Only HR, Finance, or Management can view salaries.');
  const f = fields(query);
  const { year, month } = readMonth(ctx, f);
  f.done();
  return (await loadSheet(ctx, year, month)).sheet;
}

function readEmployees(f: Fields): Array<{ profile_id: string; net_salary: number }> {
  const raw = f.raw('employees');
  if (!Array.isArray(raw) || !raw.length) throw invalid({ employees: 'Select at least one employee.' });
  if (raw.length > MAX_EMPLOYEES) throw invalid({ employees: `Pay at most ${MAX_EMPLOYEES} employees at a time.` });
  const list = raw.map((item) => {
    const o = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    if (typeof o.profile_id !== 'string' || typeof o.net_salary !== 'number') throw invalid({ employees: 'Invalid selection.' });
    return { profile_id: o.profile_id, net_salary: o.net_salary };
  });
  if (new Set(list.map((e) => e.profile_id)).size !== list.length) throw invalid({ employees: 'An employee is selected twice.' });
  return list;
}

/** Pays the selected employees: creates their payslips, records the payment and tells them. */
export async function paySalaries(ctx: HrContext, body: unknown): Promise<SalarySheet> {
  const roles = await ctx.roles();
  ensure(roles.isFinanceApprover, 'Only the Finance Team Lead can record salary payments.');
  const f = fields(body);
  const { year, month } = readMonth(ctx, f);
  const payment = readPayment(ctx, f);
  if (!payment.reference) f.addError('payment_reference', 'Enter a bank batch or payment reference.');
  f.done();
  const selected = readEmployees(f);

  const { sheet, config, payMonth, run: existing, slips, calcs } = await loadSheet(ctx, year, month);
  if (!sheet.config_ready) {
    throw new HrError(422, 'PAYROLL_CONFIG_UNVALIDATED', 'Validate the Nepal tax slabs and SSF rates before paying salaries.', { fields: {} });
  }
  const rowById = new Map(sheet.rows.map((r) => [r.profile_id, r]));
  for (const e of selected) {
    const row = rowById.get(e.profile_id);
    if (!row) throw notFound('The employee');
    if (row.state === 'paid') throw conflict(`${row.employee_name} is already paid for ${monthLabel(year, month)}.`);
    if (row.state === 'on_hold') throw conflict(`${row.employee_name}'s payment is on hold. Release it first.`);
    if (row.state !== 'due' || !row.figures) throw conflict(`${row.employee_name} has no salary to pay for ${monthLabel(year, month)}.`);
    if (Math.abs(row.figures.net_salary - e.net_salary) >= 0.01) {
      throw conflict(`${row.employee_name}'s net salary has changed to ${row.figures.currency} ${row.figures.net_salary.toLocaleString('en-US')}. Reload and check it before paying.`, 'SALARY_CHANGED');
    }
  }

  // The version check stops two payments sent together from both going through;
  // for a month with no run yet, the one-run-per-month index does.
  const nowIso = ctx.iso();
  const run = existing
    ? await ctx.repo.update<PayrollRun>(
        'hr_payroll_runs',
        existing.id,
        {
          status: 'finance_approved',
          approved_by: existing.approved_by ?? ctx.actor.profile_id,
          approved_at: existing.approved_at ?? nowIso,
          updated_at: nowIso,
        },
        existing.version,
      )
    : await insertPayrollRun(ctx, config, payMonth, 'finance_approved');
  for (const s of slips.values()) {
    if (s.status !== 'paid' && s.status !== 'approved') await ctx.repo.update('hr_payslips', s.id, { status: 'approved', updated_at: nowIso });
  }

  const due: Payslip[] = [];
  for (const { profile_id: id } of selected) {
    due.push(slips.get(id) ?? (await insertPayslip(ctx, run, calcs.get(id)!, 'approved')));
  }
  const paying = new Set(selected.map((e) => e.profile_id));
  const othersWaiting = sheet.rows.some((r) => !paying.has(r.profile_id) && (r.state === 'due' || r.state === 'on_hold'));
  await payPayslips(ctx, await refreshRunTotals(ctx, run.id), due, payment, null, othersWaiting);
  return (await loadSheet(ctx, year, month)).sheet;
}

async function saveAdjustment(ctx: HrContext, year: number, month: number, profileId: string, patch: Partial<SalaryAdjustment>): Promise<void> {
  const nowIso = ctx.iso();
  const [existing] = await ctx.repo.list<SalaryAdjustment>('hr_salary_adjustments', { profile_id: profileId, year, month });
  if (existing) {
    await ctx.repo.update('hr_salary_adjustments', existing.id, { ...patch, updated_at: nowIso });
    return;
  }
  await ctx.repo.insert('hr_salary_adjustments', {
    profile_id: profileId,
    year,
    month,
    bonus: null,
    incentive: null,
    absent_days: null,
    unpaid_leave_days: null,
    note: null,
    adjusted_by: null,
    on_hold: false,
    hold_note: null,
    ...patch,
    created_at: nowIso,
    updated_at: nowIso,
  });
}

/** The employee's row, refusing one that cannot be changed any more. */
function openRow(loaded: Loaded, profileId: string): SalarySheetRow {
  const row = loaded.sheet.rows.find((r) => r.profile_id === profileId);
  if (!row) throw notFound('The employee');
  if (row.state === 'paid') throw conflict('This salary is already paid.');
  if (row.state === 'no_salary') throw conflict('Set up this employee’s salary first.');
  return row;
}

/** HR's one-off change for one month. An empty value goes back to the automatic one. */
export async function adjustSalary(ctx: HrContext, body: unknown): Promise<SalarySheet> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin, 'Only an HR administrator can change a month’s salary.');
  const f = fields(body);
  const { year, month } = readMonth(ctx, f);
  const profileId = f.requiredText('profile_id', 'Employee', 64);
  const patch = {
    bonus: f.number('bonus', { min: 0, max: 100_000_000 }),
    incentive: f.number('incentive', { min: 0, max: 100_000_000 }),
    absent_days: f.number('absent_days', { min: 0, max: 31 }),
    unpaid_leave_days: f.number('unpaid_leave_days', { min: 0, max: 31 }),
    note: f.text('note', { max: 500 }),
    adjusted_by: ctx.actor.profile_id,
  };
  f.done();

  const loaded = await loadSheet(ctx, year, month);
  openRow(loaded, profileId);
  const slip = loaded.slips.get(profileId);
  if (slip && loaded.run) {
    // Prepared by the older workflow: go back to the live calculation, keeping a hold.
    await ctx.repo.update('hr_payroll_runs', loaded.run.id, { updated_at: ctx.iso() }, loaded.run.version);
    for (const o of await ctx.repo.list<OvertimeRequest>('hr_overtime_requests', { payslip_id: slip.id })) {
      await ctx.repo.update('hr_overtime_requests', o.id, { payslip_id: null, updated_at: ctx.iso() }, o.version);
    }
    await ctx.repo.remove('hr_payslips', slip.id);
    await refreshRunTotals(ctx, loaded.run.id);
    await saveAdjustment(ctx, year, month, profileId, { ...patch, on_hold: slip.on_hold, hold_note: slip.payment_note });
  } else {
    await saveAdjustment(ctx, year, month, profileId, patch);
  }
  return (await loadSheet(ctx, year, month)).sheet;
}

/** Holds back one employee's payment for the month, or releases it. */
export async function holdSalary(ctx: HrContext, body: unknown): Promise<SalarySheet> {
  const roles = await ctx.roles();
  ensure(roles.isFinanceApprover, 'Only the Finance Team Lead can hold salary payments.');
  const f = fields(body);
  const { year, month } = readMonth(ctx, f);
  const profileId = f.requiredText('profile_id', 'Employee', 64);
  const hold = f.bool('hold');
  const note = f.text('note', { max: 500 });
  if (hold && !note) f.addError('note', 'Say why the payment is on hold.');
  f.done();

  const loaded = await loadSheet(ctx, year, month);
  openRow(loaded, profileId);
  const slip = loaded.slips.get(profileId);
  if (slip && loaded.run) {
    await ctx.repo.update('hr_payroll_runs', loaded.run.id, { updated_at: ctx.iso() }, loaded.run.version);
    await ctx.repo.update('hr_payslips', slip.id, { on_hold: hold, payment_note: hold ? note : null, updated_at: ctx.iso() });
  } else {
    await saveAdjustment(ctx, year, month, profileId, { on_hold: hold, hold_note: hold ? note : null });
  }
  return (await loadSheet(ctx, year, month)).sheet;
}

/** Full bank details for everyone with a salary this month. Each employee opened is logged. */
export async function getSheetBankDetails(ctx: HrContext, body: unknown): Promise<BankDetail[]> {
  const roles = await ctx.roles();
  ensure(roles.isFinance || roles.isHrAdmin, 'Only Finance or an HR administrator can view employee bank details.');
  const f = fields(body);
  const { year, month } = readMonth(ctx, f);
  f.done();
  const { sheet } = await loadSheet(ctx, year, month);
  const ids = sheet.rows.filter((r) => r.state !== 'no_salary').map((r) => r.profile_id);
  return openBankDetails(ctx, ids, `Salary payment for ${monthLabel(year, month)}`);
}
