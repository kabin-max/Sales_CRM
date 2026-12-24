/**
 * HRMS — Phase 8: Salary Structures & Monthly Nepal SSF Payroll Management.
 *
 * Workflow: HR sets each salary once and edits it when it changes. Finance opens
 * the month's salary sheet (salarySheet.ts), selects employees and pays them; the
 * payslip is calculated and issued at that moment. HR prepares nothing monthly.
 *
 * Calculation: attendance, approved leave and overtime stipends -> gross ->
 * deductions (SSF, Nepal progressive tax, unpaid days, custom) -> net.
 *
 * The older run workflow (draft -> HR verify -> Finance approve -> paid) stays in
 * the API for runs prepared that way; the app no longer starts one.
 *
 * Security & Compliance:
 *   * Nepal tax slabs and SSF rates are NEVER hardcoded; they live in
 *     `hr_payroll_config` and must be explicitly validated against current
 *     regulations (`validated_for_payroll = true`) before generating a run.
 *   * HR Admin manages salary structures.
 *   * Finance controls payment authorization (`finance_approved`) and payment
 *     completion (`paid` with payment reference).
 *   * Every Finance member can open the full bank details for a run; each opening
 *     is recorded in `hr_sensitive_access_log`.
 *   * Employees can only view/download their own approved or paid payslips.
 */
import { monthlyAttendanceSummary, nepalLocalToIso } from './attendance.ts';
import type { HrContext } from './context.ts';
import { logEmployeeHistory } from './employees.ts';
import { renderPayslipPdf } from './payslipPdf.ts';
import { ensure } from './policy.ts';
import { fields, type Fields } from './validate.ts';
import {
  conflict,
  DEFAULT_PAYROLL_CONFIG,
  FINANCE_SENSITIVE_FIELDS,
  forbidden,
  HrError,
  invalid,
  notFound,
  type Designation,
  type EmployeeRecord,
  type NamedAmount,
  type OrgDepartment,
  type OvertimeRequest,
  type PayrollConfig,
  type PayrollRun,
  type Payslip,
  type SalaryAdjustment,
  type SalaryStructure,
  type SensitiveAccessLog,
  type SensitiveInfo,
  type TaxSlab,
} from './types.ts';

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function parseNamedAmounts(raw: unknown, fieldName: string): NamedAmount[] {
  if (!raw) return [];
  if (!Array.isArray(raw)) throw invalid({ [fieldName]: 'Must be a list of items.' });
  return raw.map((item, i) => {
    const o = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const name = String(o.name ?? '').trim();
    const amount = Number(o.amount ?? 0);
    if (!name || name.length > 100) throw invalid({ [fieldName]: `Item ${i + 1} needs a name.` });
    if (!Number.isFinite(amount) || amount < 0) throw invalid({ [fieldName]: `Item ${i + 1} amount must be 0 or greater.` });
    return { name, amount: round2(amount) };
  });
}

function parseTaxSlabs(raw: unknown, fieldName: string): TaxSlab[] {
  if (!raw) return [];
  if (!Array.isArray(raw)) throw invalid({ [fieldName]: 'Tax slabs must be a list.' });
  const slabs: TaxSlab[] = [];
  let prev = 0;
  for (let i = 0; i < raw.length; i++) {
    const o = raw[i] && typeof raw[i] === 'object' ? (raw[i] as Record<string, unknown>) : {};
    const upTo = o.up_to === null || o.up_to === '' || o.up_to === undefined ? null : Number(o.up_to);
    const rate = Number(o.rate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 60) {
      throw invalid({ [fieldName]: `Slab ${i + 1} rate must be between 0% and 60%.` });
    }
    if (upTo !== null) {
      if (!Number.isFinite(upTo) || upTo <= prev) {
        throw invalid({ [fieldName]: `Slab ${i + 1} upper limit must be greater than ${prev}.` });
      }
      prev = upTo;
    } else if (i !== raw.length - 1) {
      throw invalid({ [fieldName]: 'Only the final tax slab may have no upper limit.' });
    }
    slabs.push({ up_to: upTo, rate: round2(rate) });
  }
  return slabs;
}

/** Progressive annual income tax calculation from configured slabs. */
export function calculateAnnualTax(annualTaxableIncome: number, slabs: readonly TaxSlab[]): number {
  if (annualTaxableIncome <= 0 || !slabs.length) return 0;
  let remaining = annualTaxableIncome;
  let prevCeiling = 0;
  let tax = 0;
  for (const slab of slabs) {
    if (remaining <= 0) break;
    const bandWidth = slab.up_to === null ? remaining : Math.max(0, slab.up_to - prevCeiling);
    const taxableInBand = Math.min(remaining, bandWidth);
    tax += taxableInBand * (slab.rate / 100);
    remaining -= taxableInBand;
    if (slab.up_to !== null) prevCeiling = slab.up_to;
  }
  return round2(tax);
}

// ---------------------------------------------------------------------------
// Payroll Configuration (Configurable Nepal Tax Slabs & SSF Rates)
// ---------------------------------------------------------------------------

export async function getPayrollConfig(ctx: HrContext): Promise<PayrollConfig> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin || roles.isFinance || roles.isFinalApprover || roles.isAdmin, 'Only HR, Finance, or Management can view payroll configuration.');
  return loadPayrollConfig(ctx);
}

/** For calculations on the server; callers must not return it to people without payroll access. */
export async function loadPayrollConfig(ctx: HrContext): Promise<PayrollConfig> {
  const rows = await ctx.repo.list<PayrollConfig>('hr_payroll_config');
  const row = rows[0];
  if (!row) return { ...DEFAULT_PAYROLL_CONFIG };
  return {
    ...DEFAULT_PAYROLL_CONFIG,
    ...row,
    ssf_employee_rate: Number(row.ssf_employee_rate ?? 0),
    ssf_employer_rate: Number(row.ssf_employer_rate ?? 0),
    working_days_basis: Number(row.working_days_basis ?? 26),
    overtime_multiplier: Number(row.overtime_multiplier ?? 1.5),
    tax_slabs_single: Array.isArray(row.tax_slabs_single) ? row.tax_slabs_single : [],
    tax_slabs_married: Array.isArray(row.tax_slabs_married) ? row.tax_slabs_married : [],
  };
}

export async function savePayrollConfig(ctx: HrContext, body: unknown): Promise<PayrollConfig> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin || roles.isFinanceApprover, 'Only an HR administrator or the Finance Team Lead can configure payroll rates.');
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const f = fields(body);
  const currency = (f.text('currency', { max: 8 }) ?? 'NPR').toUpperCase();
  const fiscalYear = f.requiredText('fiscal_year', 'Fiscal year (e.g. 2082/83)', 30);
  const scheme = f.oneOf('scheme', ['ssf', 'pf', 'none'] as const) ?? 'ssf';
  const ssfEmp = f.number('ssf_employee_rate', { min: 0, max: 50 }) ?? 0;
  const ssfEr = f.number('ssf_employer_rate', { min: 0, max: 50 }) ?? 0;
  const ssfApplyOn = f.oneOf('ssf_apply_on', ['basic', 'gross'] as const) ?? 'basic';
  const workingDaysBasis = f.number('working_days_basis', { int: true, min: 20, max: 31 }) ?? 26;
  const overtimeMultiplier = f.number('overtime_multiplier', { min: 1, max: 3 }) ?? 1.5;
  const validateNow = f.bool('validate_now', false);
  const validationNote = f.text('validation_note', { max: 500 });
  f.done();

  const slabsSingle = parseTaxSlabs(raw.tax_slabs_single, 'tax_slabs_single');
  const slabsMarried = parseTaxSlabs(raw.tax_slabs_married, 'tax_slabs_married');

  if (validateNow) {
    if (!slabsSingle.length || !slabsMarried.length) {
      throw invalid({ tax_slabs_single: 'Configure both Single and Married tax slabs before validating for payroll.' });
    }
    if (scheme !== 'none' && ssfEmp <= 0) {
      throw invalid({ ssf_employee_rate: 'Configure the employee statutory contribution rate before validating.' });
    }
  }

  const nowIso = ctx.iso();
  const patch = {
    currency,
    fiscal_year: fiscalYear,
    scheme,
    ssf_employee_rate: round2(ssfEmp),
    ssf_employer_rate: round2(ssfEr),
    ssf_apply_on: ssfApplyOn,
    working_days_basis: workingDaysBasis,
    overtime_multiplier: round2(overtimeMultiplier),
    tax_slabs_single: slabsSingle,
    tax_slabs_married: slabsMarried,
    validated_for_payroll: validateNow,
    validated_by: validateNow ? ctx.actor.profile_id : null,
    validated_at: validateNow ? nowIso : null,
    validation_note: validateNow ? (validationNote || `Validated for Nepal FY ${fiscalYear}`) : null,
    updated_at: nowIso,
  };

  const existing = await ctx.repo.get<PayrollConfig>('hr_payroll_config', 'default');
  if (existing) return ctx.repo.update<PayrollConfig>('hr_payroll_config', 'default', patch);
  return ctx.repo.insert<PayrollConfig>('hr_payroll_config', { id: 'default', ...patch });
}

// ---------------------------------------------------------------------------
// Salary Structures (Versioned per employee with revision history)
// ---------------------------------------------------------------------------

export interface SalaryStructureView extends SalaryStructure {
  employee_name: string;
  employee_email: string;
  department_code: string;
  monthly_fixed_gross: number;
}

function fixedGross(s: Pick<SalaryStructure, 'basic_salary' | 'house_rent_allowance' | 'transport_allowance' | 'other_allowances'>): number {
  const other = (s.other_allowances ?? []).reduce((acc, a) => acc + Number(a.amount || 0), 0);
  return round2(Number(s.basic_salary) + Number(s.house_rent_allowance) + Number(s.transport_allowance) + other);
}

export async function listSalaryStructures(ctx: HrContext, profileId?: string): Promise<SalaryStructureView[]> {
  const roles = await ctx.roles();
  const isPrivileged = roles.isHrAdmin || roles.isFinance || roles.isFinalApprover || roles.isAdmin;
  if (!isPrivileged && profileId !== ctx.actor.profile_id) {
    throw forbidden('Only HR, Finance, or Management can view employee salary structures.');
  }
  const [rows, dir] = await Promise.all([
    profileId
      ? ctx.repo.list<SalaryStructure>('hr_salary_structures', { profile_id: profileId })
      : ctx.repo.list<SalaryStructure>('hr_salary_structures'),
    ctx.directory(),
  ]);
  const profById = new Map(dir.map((p) => [p.id, p]));
  return rows
    .sort((a, b) => Number(b.is_current) - Number(a.is_current) || b.effective_from.localeCompare(a.effective_from))
    .map((s) => {
      const p = profById.get(s.profile_id);
      return {
        ...s,
        basic_salary: Number(s.basic_salary),
        house_rent_allowance: Number(s.house_rent_allowance),
        transport_allowance: Number(s.transport_allowance),
        overtime_hourly_rate: Number(s.overtime_hourly_rate),
        default_bonus: Number(s.default_bonus),
        default_incentive: Number(s.default_incentive),
        other_allowances: Array.isArray(s.other_allowances) ? s.other_allowances : [],
        custom_deductions: Array.isArray(s.custom_deductions) ? s.custom_deductions : [],
        employee_name: p?.full_name ?? 'Unknown',
        employee_email: p?.email ?? '',
        department_code: p?.department_code ?? '',
        monthly_fixed_gross: fixedGross(s),
      };
    });
}

export async function saveSalaryStructure(ctx: HrContext, profileId: string, body: unknown): Promise<SalaryStructure> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin || roles.isAdmin, 'Only an HR administrator can configure employee salary structures.');
  await ctx.activeProfile(profileId, 'Employee');

  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const f = fields(body);
  const effectiveFrom = f.date('effective_from', { required: true, label: 'Effective date' })!;
  const currency = (f.text('currency', { max: 8 }) ?? 'NPR').toUpperCase();
  const basicSalary = f.number('basic_salary', { required: true, min: 0, max: 100_000_000, label: 'Basic salary' })!;
  const hra = f.number('house_rent_allowance', { min: 0, max: 100_000_000 }) ?? 0;
  const transport = f.number('transport_allowance', { min: 0, max: 100_000_000 }) ?? 0;
  const overtimeRate = f.number('overtime_hourly_rate', { min: 0, max: 1_000_000 }) ?? 0;
  const defaultBonus = f.number('default_bonus', { min: 0, max: 100_000_000 }) ?? 0;
  const defaultIncentive = f.number('default_incentive', { min: 0, max: 100_000_000 }) ?? 0;
  const revisionReason = f.text('revision_reason', { max: 500 });
  const approvedBy = f.text('approved_by', { max: 64 });
  f.done();

  const otherAllowances = parseNamedAmounts(raw.other_allowances, 'other_allowances');
  const customDeductions = parseNamedAmounts(raw.custom_deductions, 'custom_deductions');
  const nowIso = ctx.iso();

  // Supersede previous current structure so full revision history is preserved
  const existing = await ctx.repo.list<SalaryStructure>('hr_salary_structures', { profile_id: profileId, is_current: true });
  for (const prev of existing) {
    await ctx.repo.update('hr_salary_structures', prev.id, {
      is_current: false,
      effective_to: effectiveFrom,
      updated_at: nowIso,
    });
  }

  const created = await ctx.repo.insert<SalaryStructure>('hr_salary_structures', {
    profile_id: profileId,
    effective_from: effectiveFrom,
    effective_to: null,
    currency,
    basic_salary: round2(basicSalary),
    house_rent_allowance: round2(hra),
    transport_allowance: round2(transport),
    other_allowances: otherAllowances,
    overtime_hourly_rate: round2(overtimeRate),
    default_bonus: round2(defaultBonus),
    default_incentive: round2(defaultIncentive),
    custom_deductions: customDeductions,
    revision_reason: revisionReason,
    approved_by: approvedBy,
    created_by: ctx.actor.profile_id,
    is_current: true,
    created_at: nowIso,
    updated_at: nowIso,
  });

  await logEmployeeHistory(
    ctx,
    profileId,
    'salary',
    `Salary structure set: ${currency} ${fixedGross(created).toLocaleString('en-US')} monthly gross (effective ${effectiveFrom})`,
    { reason: revisionReason },
  );
  return created;
}

// ---------------------------------------------------------------------------
// Payroll Calculation Engine
// ---------------------------------------------------------------------------

/** The employee's own overtime rate, or one derived from the basic salary. */
export function overtimeHourlyRate(salary: SalaryStructure, config: PayrollConfig): number {
  return Number(salary.overtime_hourly_rate) > 0
    ? Number(salary.overtime_hourly_rate)
    : (Number(salary.basic_salary) / Math.max(1, config.working_days_basis * 8)) * config.overtime_multiplier;
}

/** The salary of someone who has left: they are owed only their overtime stipend. */
const stipendOnly = (salary: SalaryStructure): SalaryStructure => ({
  ...salary,
  basic_salary: 0,
  house_rent_allowance: 0,
  transport_allowance: 0,
  other_allowances: [],
  default_bonus: 0,
  default_incentive: 0,
  custom_deductions: [],
});

function computePayslipNumbers(params: {
  salary: SalaryStructure;
  config: PayrollConfig;
  maritalStatus: 'single' | 'married';
  ssfEnrolled: boolean;
  workingDays: number;
  presentDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  absentDays: number;
  overtimePay: number;
  bonus: number;
  incentive: number;
  otherDeductions: NamedAmount[];
}) {
  const { salary, config } = params;
  const basic = round2(Number(salary.basic_salary));
  const hra = round2(Number(salary.house_rent_allowance));
  const transport = round2(Number(salary.transport_allowance));
  const otherAllowances = Array.isArray(salary.other_allowances) ? salary.other_allowances : [];
  const otherAllowTotal = round2(otherAllowances.reduce((s, a) => s + Number(a.amount || 0), 0));
  const monthlyFixed = round2(basic + hra + transport + otherAllowTotal);

  const overtimePay = round2(params.overtimePay);
  const bonus = round2(params.bonus);
  const incentive = round2(params.incentive);
  const grossSalary = round2(monthlyFixed + overtimePay + bonus + incentive);

  // Unpaid leave & unexcused absence pro-rata deduction (never double-counted!)
  const unpaidTotalDays = params.unpaidLeaveDays + params.absentDays;
  const perDay = monthlyFixed / Math.max(1, config.working_days_basis);
  const unpaidLeaveDeduction = round2(Math.min(monthlyFixed, unpaidTotalDays * perDay));

  // Statutory SSF / PF contribution from configured rates
  let ssfEmployee = 0;
  let ssfEmployer = 0;
  if (config.scheme !== 'none' && params.ssfEnrolled) {
    const ssfBase = config.ssf_apply_on === 'gross' ? Math.max(0, grossSalary - unpaidLeaveDeduction) : basic;
    ssfEmployee = round2(ssfBase * (config.ssf_employee_rate / 100));
    ssfEmployer = round2(ssfBase * (config.ssf_employer_rate / 100));
  }

  // Nepal progressive income tax (annualized from monthly taxable income)
  const monthlyTaxable = Math.max(0, grossSalary - unpaidLeaveDeduction - ssfEmployee);
  const slabs = params.maritalStatus === 'married' ? config.tax_slabs_married : config.tax_slabs_single;
  const incomeTax = round2(calculateAnnualTax(monthlyTaxable * 12, slabs) / 12);

  const otherDedTotal = round2(params.otherDeductions.reduce((s, d) => s + Number(d.amount || 0), 0));
  const totalDeductions = round2(ssfEmployee + incomeTax + unpaidLeaveDeduction + otherDedTotal);
  const netSalary = round2(Math.max(0, grossSalary - totalDeductions));

  return {
    basic_salary: basic,
    house_rent_allowance: hra,
    transport_allowance: transport,
    other_allowances: otherAllowances,
    overtime_pay: overtimePay,
    bonus,
    incentive,
    gross_salary: grossSalary,
    ssf_employee: ssfEmployee,
    ssf_employer: ssfEmployer,
    income_tax: incomeTax,
    unpaid_leave_deduction: unpaidLeaveDeduction,
    other_deductions: params.otherDeductions,
    total_deductions: totalDeductions,
    net_salary: netSalary,
  };
}

/** HR's changes to one employee's pay for one month; null keeps the automatic value. */
export type PayChanges = Pick<SalaryAdjustment, 'bonus' | 'incentive' | 'absent_days' | 'unpaid_leave_days'>;

export type PayslipFigures = Omit<
  Payslip,
  | 'id' | 'run_id' | 'payslip_code' | 'status' | 'payment_reference' | 'payment_method' | 'on_hold' | 'payment_note'
  | 'paid_bank_name' | 'paid_account_last4' | 'paid_at' | 'pdf_path' | 'notified_at' | 'created_at' | 'updated_at'
>;

export interface PayCalculation {
  figures: PayslipFigures;
  /** Approved overtime stipends paid by this payslip. */
  stipends: OvertimeRequest[];
}

export interface PayMonth {
  year: number;
  month: number;
  period_start: string;
  period_end: string;
  /** Everyone with something to calculate this month. */
  eligible: string[];
  /** null when the employee has no salary for this month. */
  calculate(profileId: string, changes?: PayChanges | null): PayCalculation | null;
}

/** The salary in force on `day`: a raise dated next month does not change this month's pay. */
function salaryOn(rows: readonly SalaryStructure[], day: string): SalaryStructure | null {
  return (
    rows
      .filter((s) => s.effective_from <= day && (!s.effective_to || s.effective_to > day))
      .sort((a, b) => Number(b.is_current) - Number(a.is_current) || b.created_at.localeCompare(a.created_at))[0] ?? null
  );
}

/** Loads what a month's pay is calculated from. Does not check the caller. */
export async function loadPayMonth(ctx: HrContext, config: PayrollConfig, year: number, month: number): Promise<PayMonth> {
  const [attSummary, salaries, empRecords, approvedOvertime, dir] = await Promise.all([
    monthlyAttendanceSummary(ctx, year, month),
    ctx.repo.list<SalaryStructure>('hr_salary_structures'),
    ctx.repo.list<EmployeeRecord>('hr_employee_records'),
    ctx.repo.list<OvertimeRequest>('hr_overtime_requests', { status: 'approved', payslip_id: null }),
    ctx.directory(),
  ]);
  const periodEnd = attSummary.period_end;
  const byProfile = new Map<string, SalaryStructure[]>();
  for (const s of salaries) byProfile.set(s.profile_id, [...(byProfile.get(s.profile_id) ?? []), s]);
  const recByProfile = new Map(empRecords.map((r) => [r.profile_id, r]));
  const joinsLater = new Set(dir.filter((p) => p.joined_on && p.joined_on > periodEnd).map((p) => p.id));
  const attByProfile = new Map(attSummary.rows.filter((r) => !joinsLater.has(r.profile_id)).map((r) => [r.profile_id, r]));
  // Overtime is paid only through approved stipend requests. One approved
  // after its own month was paid is picked up by the next payslip.
  const due = approvedOvertime.filter((o) => o.year < year || (o.year === year && o.month <= month));

  const calculate = (profileId: string, changes?: PayChanges | null): PayCalculation | null => {
    const attendance = attByProfile.get(profileId);
    const stipends = due.filter((o) => o.profile_id === profileId);
    // Someone who has left still gets their approved stipend, on a payslip with
    // nothing else on it: their final salary is not calculated here.
    if (!attendance && !stipends.length) return null;
    const rows = byProfile.get(profileId) ?? [];
    const current = salaryOn(rows, periodEnd) ?? (attendance ? null : rows.find((s) => s.is_current) ?? null);
    if (!current) return null;
    const sal = attendance ? current : stipendOnly(current);
    const att = attendance ?? { working_days: 0, present_days: 0, paid_leave_days: 0, unpaid_leave_days: 0, absent_days: 0 };
    const rec = recByProfile.get(profileId);
    const unpaidLeaveDays = changes?.unpaid_leave_days ?? att.unpaid_leave_days;
    const absentDays = changes?.absent_days ?? att.absent_days;
    const nums = computePayslipNumbers({
      salary: sal,
      config,
      maritalStatus: rec?.marital_status ?? 'single',
      ssfEnrolled: rec?.ssf_enrolled ?? true,
      workingDays: att.working_days,
      presentDays: att.present_days,
      paidLeaveDays: att.paid_leave_days,
      unpaidLeaveDays,
      absentDays,
      overtimePay: stipends.reduce((s, o) => s + Number(o.amount), 0),
      bonus: changes?.bonus ?? Number(sal.default_bonus ?? 0),
      incentive: changes?.incentive ?? Number(sal.default_incentive ?? 0),
      otherDeductions: Array.isArray(sal.custom_deductions) ? sal.custom_deductions : [],
    });
    return {
      stipends,
      figures: {
        profile_id: profileId,
        org_department_id: rec?.org_department_id ?? null,
        year,
        month,
        currency: sal.currency || config.currency,
        working_days: att.working_days,
        present_days: att.present_days,
        paid_leave_days: att.paid_leave_days,
        unpaid_leave_days: unpaidLeaveDays,
        absent_days: absentDays,
        overtime_hours: round2(stipends.reduce((s, o) => s + Number(o.overtime_minutes), 0) / 60),
        ...nums,
      },
    };
  };

  return {
    year,
    month,
    period_start: attSummary.period_start,
    period_end: periodEnd,
    eligible: [...byProfile.keys()].filter((id) => calculate(id)),
    calculate,
  };
}

export async function insertPayrollRun(
  ctx: HrContext,
  config: PayrollConfig,
  period: PayMonth,
  status: 'draft' | 'finance_approved',
  notes: string | null = null,
): Promise<PayrollRun> {
  const mm = String(period.month).padStart(2, '0');
  const seq = await ctx.repo.nextNumber(`payroll:${period.year}-${mm}`);
  const nowIso = ctx.iso();
  const approved = status === 'finance_approved';
  return ctx.repo.insert<PayrollRun>('hr_payroll_runs', {
    run_code: seq === 1 ? `PAY-${period.year}-${mm}` : `PAY-${period.year}-${mm}-${seq}`,
    year: period.year,
    month: period.month,
    period_start: period.period_start,
    period_end: period.period_end,
    currency: config.currency,
    status,
    total_gross: 0,
    total_deductions: 0,
    total_employer_ssf: 0,
    total_net: 0,
    employee_count: 0,
    config_snapshot: {
      fiscal_year: config.fiscal_year,
      scheme: config.scheme,
      ssf_employee_rate: config.ssf_employee_rate,
      ssf_employer_rate: config.ssf_employer_rate,
      ssf_apply_on: config.ssf_apply_on,
      working_days_basis: config.working_days_basis,
      validated_at: config.validated_at,
    },
    prepared_by: ctx.actor.profile_id,
    verified_by: null,
    verified_at: null,
    approved_by: approved ? ctx.actor.profile_id : null,
    approved_at: approved ? nowIso : null,
    paid_by: null,
    paid_at: null,
    payment_reference: null,
    payment_method: null,
    ssf_deposit_amount: null,
    ssf_deposit_date: null,
    ssf_deposit_reference: null,
    ssf_deposited_by: null,
    ssf_deposited_at: null,
    notes,
    created_at: nowIso,
    updated_at: nowIso,
  });
}

/** Saves a payslip and links the stipends it pays, so they are paid once. */
export async function insertPayslip(ctx: HrContext, run: PayrollRun, calc: PayCalculation, status: 'draft' | 'approved'): Promise<Payslip> {
  const mm = String(run.month).padStart(2, '0');
  const seq = await ctx.repo.nextNumber(`payslip:${run.year}-${mm}`);
  const nowIso = ctx.iso();
  const slip = await ctx.repo.insert<Payslip>('hr_payslips', {
    run_id: run.id,
    payslip_code: `SLIP-${run.year}${mm}-${String(seq).padStart(4, '0')}`,
    ...calc.figures,
    status,
    payment_reference: null,
    payment_method: null,
    on_hold: false,
    payment_note: null,
    paid_bank_name: null,
    paid_account_last4: null,
    paid_at: null,
    pdf_path: null,
    notified_at: null,
    created_at: nowIso,
    updated_at: nowIso,
  });
  for (const o of calc.stipends) {
    await ctx.repo.update<OvertimeRequest>('hr_overtime_requests', o.id, { payslip_id: slip.id, updated_at: nowIso }, o.version);
  }
  return slip;
}

function ssfDueFor(slips: readonly Payslip[]): { employee: number; employer: number; total: number } {
  const employee = round2(slips.reduce((s, p) => s + Number(p.ssf_employee), 0));
  const employer = round2(slips.reduce((s, p) => s + Number(p.ssf_employer), 0));
  return { employee, employer, total: round2(employee + employer) };
}

export async function refreshRunTotals(ctx: HrContext, runId: string): Promise<PayrollRun> {
  const slips = await ctx.repo.list<Payslip>('hr_payslips', { run_id: runId });
  const run = await ctx.repo.get<PayrollRun>('hr_payroll_runs', runId);
  if (!run) throw notFound('The payroll run');
  const totalGross = round2(slips.reduce((s, p) => s + Number(p.gross_salary), 0));
  const totalDeductions = round2(slips.reduce((s, p) => s + Number(p.total_deductions), 0));
  const totalEmployerSsf = round2(slips.reduce((s, p) => s + Number(p.ssf_employer), 0));
  const totalNet = round2(slips.reduce((s, p) => s + Number(p.net_salary), 0));
  return ctx.repo.update<PayrollRun>('hr_payroll_runs', runId, {
    total_gross: totalGross,
    total_deductions: totalDeductions,
    total_employer_ssf: totalEmployerSsf,
    total_net: totalNet,
    employee_count: slips.length,
    updated_at: ctx.iso(),
  });
}

// ---------------------------------------------------------------------------
// Payroll Runs & Approval Workflow
// ---------------------------------------------------------------------------

export async function listPayrollRuns(ctx: HrContext): Promise<PayrollRun[]> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin || roles.isFinance || roles.isFinalApprover || roles.isAdmin, 'Only HR, Finance, or Management can view payroll runs.');
  const runs = await ctx.repo.list<PayrollRun>('hr_payroll_runs');
  return runs.sort((a, b) => b.year - a.year || b.month - a.month || b.created_at.localeCompare(a.created_at));
}

export interface PayrollRunDetail {
  run: PayrollRun;
  payslips: Array<Payslip & { employee_name: string; employee_email: string; department_name: string }>;
  department_totals: Array<{ department_name: string; count: number; gross: number; deductions: number; employer_ssf: number; net: number }>;
  /** Social Security Fund amount due for the run. */
  ssf_due: { employee: number; employer: number; total: number };
  can: {
    edit: boolean;
    hr_verify: boolean;
    finance_approve: boolean;
    finance_pay: boolean;
    record_ssf_deposit: boolean;
    view_bank_details: boolean;
    return_to_draft: boolean;
    cancel: boolean;
  };
}

export async function getPayrollRun(ctx: HrContext, runId: string): Promise<PayrollRunDetail> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin || roles.isFinance || roles.isFinalApprover || roles.isAdmin, 'Only HR, Finance, or Management can view payroll details.');
  const run = await ctx.repo.get<PayrollRun>('hr_payroll_runs', runId);
  if (!run) throw notFound('The payroll run');

  const [slips, dir, depts] = await Promise.all([
    ctx.repo.list<Payslip>('hr_payslips', { run_id: runId }),
    ctx.directory(),
    ctx.repo.list<OrgDepartment>('hr_org_departments'),
  ]);
  const profById = new Map(dir.map((p) => [p.id, p]));
  const deptById = new Map(depts.map((d) => [d.id, d.name]));

  const enriched = slips
    .map((s) => {
      const emp = profById.get(s.profile_id);
      const deptName = (s.org_department_id && deptById.get(s.org_department_id)) || emp?.department_code || 'Unassigned';
      return {
        ...s,
        gross_salary: Number(s.gross_salary),
        total_deductions: Number(s.total_deductions),
        net_salary: Number(s.net_salary),
        ssf_employee: Number(s.ssf_employee),
        ssf_employer: Number(s.ssf_employer),
        income_tax: Number(s.income_tax),
        unpaid_leave_deduction: Number(s.unpaid_leave_deduction),
        basic_salary: Number(s.basic_salary),
        house_rent_allowance: Number(s.house_rent_allowance),
        transport_allowance: Number(s.transport_allowance),
        overtime_pay: Number(s.overtime_pay),
        bonus: Number(s.bonus),
        incentive: Number(s.incentive),
        employee_name: emp?.full_name ?? 'Unknown',
        employee_email: emp?.email ?? '',
        department_name: deptName,
      };
    })
    .sort((a, b) => a.employee_name.localeCompare(b.employee_name));

  const deptMap = new Map<string, { department_name: string; count: number; gross: number; deductions: number; employer_ssf: number; net: number }>();
  for (const s of enriched) {
    const cur = deptMap.get(s.department_name) ?? { department_name: s.department_name, count: 0, gross: 0, deductions: 0, employer_ssf: 0, net: 0 };
    cur.count += 1;
    cur.gross = round2(cur.gross + s.gross_salary);
    cur.deductions = round2(cur.deductions + s.total_deductions);
    cur.employer_ssf = round2(cur.employer_ssf + s.ssf_employer);
    cur.net = round2(cur.net + s.net_salary);
    deptMap.set(s.department_name, cur);
  }

  const anyPaid = slips.some((s) => s.status === 'paid');
  const ssfDue = ssfDueFor(slips);

  return {
    run,
    ssf_due: ssfDue,
    payslips: enriched,
    department_totals: [...deptMap.values()].sort((a, b) => a.department_name.localeCompare(b.department_name)),
    can: {
      edit: roles.isHrAdmin && run.status === 'draft',
      hr_verify: roles.isHrAdmin && run.status === 'draft' && enriched.length > 0,
      finance_approve: roles.isFinanceApprover && run.status === 'hr_verified',
      finance_pay: roles.isFinanceApprover && run.status === 'finance_approved',
      record_ssf_deposit: roles.isFinanceApprover && ssfDue.total > 0 && (run.status === 'finance_approved' || run.status === 'paid'),
      view_bank_details: roles.isFinance || roles.isHrAdmin,
      return_to_draft:
        (roles.isFinance || roles.isHrAdmin) &&
        (run.status === 'hr_verified' || run.status === 'finance_approved') &&
        !anyPaid &&
        !run.ssf_deposit_date,
      cancel: roles.isHrAdmin && (run.status === 'draft' || run.status === 'hr_verified'),
    },
  };
}

export async function generatePayrollRun(ctx: HrContext, body: unknown): Promise<PayrollRunDetail> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin || roles.isAdmin, 'Only an HR administrator can generate a monthly payroll run.');

  const f = fields(body);
  const year = f.number('year', { required: true, int: true, min: 2000, max: 2100, label: 'Year' })!;
  const month = f.number('month', { required: true, int: true, min: 1, max: 12, label: 'Month' })!;
  const notes = f.text('notes', { max: 1000 });
  f.done();

  const config = await getPayrollConfig(ctx);
  if (!config.validated_for_payroll) {
    throw new HrError(
      422,
      'PAYROLL_CONFIG_UNVALIDATED',
      'Configure and validate the Nepal tax slabs and SSF contribution rates in Payroll Settings before generating payroll.',
      { fields: {} },
    );
  }

  const existingRuns = await ctx.repo.list<PayrollRun>('hr_payroll_runs', { year, month });
  if (existingRuns.some((r) => r.status !== 'cancelled')) {
    throw conflict(`A payroll run for ${MONTH_NAMES[month - 1]} ${year} already exists.`);
  }

  const payMonth = await loadPayMonth(ctx, config, year, month);
  const eligible = payMonth.eligible;
  if (!eligible.length) {
    throw new HrError(422, 'NO_SALARY_STRUCTURES', 'Configure at least one active employee salary structure before running payroll.', { fields: {} });
  }

  const run = await insertPayrollRun(ctx, config, payMonth, 'draft', notes);
  for (const profileId of eligible) await insertPayslip(ctx, run, payMonth.calculate(profileId)!, 'draft');

  await refreshRunTotals(ctx, run.id);
  return getPayrollRun(ctx, run.id);
}

export async function adjustPayslip(ctx: HrContext, payslipId: string, body: unknown): Promise<PayrollRunDetail> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin || roles.isAdmin, 'Only an HR administrator can adjust draft payslips.');
  const slip = await ctx.repo.get<Payslip>('hr_payslips', payslipId);
  if (!slip) throw notFound('The payslip');
  const run = await ctx.repo.get<PayrollRun>('hr_payroll_runs', slip.run_id);
  if (!run || run.status !== 'draft') throw conflict('Payslips can only be adjusted while the payroll run is in draft.');

  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const f = fields(body);
  const bonus = f.number('bonus', { min: 0, max: 100_000_000 }) ?? Number(slip.bonus);
  const incentive = f.number('incentive', { min: 0, max: 100_000_000 }) ?? Number(slip.incentive);
  const absentDays = f.number('absent_days', { min: 0, max: 31 }) ?? Number(slip.absent_days);
  const unpaidLeaveDays = f.number('unpaid_leave_days', { min: 0, max: 31 }) ?? Number(slip.unpaid_leave_days);
  const overtimeHours = f.number('overtime_hours', { min: 0, max: 200 }) ?? Number(slip.overtime_hours);
  f.done();

  const otherDeductions = 'other_deductions' in raw ? parseNamedAmounts(raw.other_deductions, 'other_deductions') : (slip.other_deductions ?? []);
  const [config, salaries, empRecords] = await Promise.all([
    getPayrollConfig(ctx),
    ctx.repo.list<SalaryStructure>('hr_salary_structures', { profile_id: slip.profile_id }),
    ctx.repo.list<EmployeeRecord>('hr_employee_records', { profile_id: slip.profile_id }),
  ]);
  const sal = salaryOn(salaries, run.period_end) ?? salaries.find((s) => s.is_current);
  if (!sal) throw notFound('The employee salary structure');
  const rec = empRecords[0];

  const hoursChanged = overtimeHours !== Number(slip.overtime_hours);
  const stipends = await ctx.repo.list<OvertimeRequest>('hr_overtime_requests', { profile_id: slip.profile_id, status: 'approved' });
  if (hoursChanged && overtimeHours > 0) {
    // The next run pays a waiting stipend by itself, so typing its hours here would pay it twice.
    const waiting = stipends.find((o) => !o.payslip_id && (o.year < slip.year || (o.year === slip.year && o.month <= slip.month)));
    if (waiting) {
      throw conflict(
        `The approved overtime stipend for ${waiting.year}-${String(waiting.month).padStart(2, '0')} is still waiting to be paid. The next payroll run adds it; to pay it now, cancel this draft run and generate it again.`,
        'STIPEND_WAITING',
      );
    }
  }
  const leaver = [slip.basic_salary, slip.house_rent_allowance, slip.transport_allowance].every((n) => Number(n) === 0) && !slip.other_allowances?.length;

  const nums = computePayslipNumbers({
    salary: leaver ? stipendOnly(sal) : sal,
    config,
    maritalStatus: rec?.marital_status ?? 'single',
    ssfEnrolled: rec?.ssf_enrolled ?? true,
    workingDays: Number(slip.working_days),
    presentDays: Number(slip.present_days),
    paidLeaveDays: Number(slip.paid_leave_days),
    unpaidLeaveDays,
    absentDays,
    // Unchanged hours keep the approved stipend amount, whatever the rate is now.
    overtimePay: hoursChanged ? overtimeHours * overtimeHourlyRate(sal, config) : Number(slip.overtime_pay),
    bonus,
    incentive,
    otherDeductions,
  });

  await ctx.repo.update<Payslip>('hr_payslips', payslipId, {
    unpaid_leave_days: unpaidLeaveDays,
    absent_days: absentDays,
    overtime_hours: overtimeHours,
    ...nums,
    updated_at: ctx.iso(),
  });
  if (hoursChanged && overtimeHours === 0) {
    // Taken off this payslip, so not paid: the stipend waits for the next run.
    for (const o of stipends.filter((x) => x.payslip_id === slip.id)) {
      await ctx.repo.update<OvertimeRequest>('hr_overtime_requests', o.id, { payslip_id: null, updated_at: ctx.iso() }, o.version);
    }
  }
  await refreshRunTotals(ctx, run.id);
  return getPayrollRun(ctx, run.id);
}

export async function advancePayrollRun(ctx: HrContext, runId: string, body: unknown): Promise<PayrollRunDetail> {
  const run = await ctx.repo.get<PayrollRun>('hr_payroll_runs', runId);
  if (!run) throw notFound('The payroll run');

  const f = fields(body);
  const action = f.oneOf('action', ['hr_verify', 'finance_approve', 'mark_paid', 'return_to_draft', 'cancel'] as const, { required: true, label: 'Action' })!;
  const note = f.text('note', { max: 1000 });
  const payment = readPayment(ctx, f);
  f.done();

  const roles = await ctx.roles();
  const slips = await ctx.repo.list<Payslip>('hr_payslips', { run_id: runId });
  const nowIso = ctx.iso();
  const periodLabel = `${MONTH_NAMES[(run.month - 1) % 12] ?? run.month} ${run.year}`;

  if (action === 'hr_verify') {
    ensure(roles.isHrAdmin || roles.isAdmin, 'Only an HR administrator can verify payroll.');
    if (run.status !== 'draft') throw conflict('Only draft payroll runs can be verified by HR.');
    if (!slips.length) throw conflict('Cannot verify an empty payroll run.');
    await ctx.repo.update<PayrollRun>('hr_payroll_runs', runId, {
      status: 'hr_verified',
      verified_by: ctx.actor.profile_id,
      verified_at: nowIso,
      notes: note ?? run.notes,
      updated_at: nowIso,
    }, run.version);
    for (const s of slips) await ctx.repo.update('hr_payslips', s.id, { status: 'verified', updated_at: nowIso });
    const financeUsers = (await ctx.directory()).filter((p) => p.status === 'active' && (p.department_code === 'finance' || p.org_role === 'admin')).map((p) => p.id);
    await ctx.notify(financeUsers, 'hr.payroll.verify', `Payroll ready for Finance approval: ${periodLabel}`, `${slips.length} employee(s) · Net ${run.currency} ${Number(run.total_net).toLocaleString('en-US')}`, '/hr/payroll');
    return getPayrollRun(ctx, runId);
  }

  if (action === 'finance_approve') {
    ensure(roles.isFinanceApprover, 'Only the Finance Team Lead can approve payroll for payment.');
    if (run.status !== 'hr_verified') throw conflict('Payroll must be verified by HR before Finance approval.');
    await ctx.repo.update<PayrollRun>('hr_payroll_runs', runId, {
      status: 'finance_approved',
      approved_by: ctx.actor.profile_id,
      approved_at: nowIso,
      notes: note ?? run.notes,
      updated_at: nowIso,
    }, run.version);
    for (const s of slips) await ctx.repo.update('hr_payslips', s.id, { status: 'approved', updated_at: nowIso });
    await ctx.notify(await ctx.hrTeamIds(), 'hr.payroll.approved', `Payroll approved by Finance: ${periodLabel}`, `Ready for payment disbursement`, '/hr/payroll');
    return getPayrollRun(ctx, runId);
  }

  if (action === 'mark_paid') {
    ensure(roles.isFinanceApprover, 'Only the Finance Team Lead can record payroll payment.');
    if (run.status !== 'finance_approved') throw conflict('Payroll must be approved by Finance before marking paid.');
    if (!payment.reference) throw invalid({ payment_reference: 'Enter a bank batch or payment reference.' });
    const unpaid = slips.filter((s) => s.status !== 'paid');
    const due = unpaid.filter((s) => !s.on_hold);
    if (unpaid.length && !due.length) throw conflict('Every remaining payment is on hold. Release one before marking the payroll paid.');

    await payPayslips(ctx, run, due, payment, note);
    return getPayrollRun(ctx, runId);
  }

  if (action === 'return_to_draft') {
    ensure(roles.isFinance || roles.isHrAdmin || roles.isAdmin, 'Only Finance or HR can return payroll to draft.');
    if (run.status !== 'hr_verified' && run.status !== 'finance_approved') {
      throw conflict('Only verified or approved (unpaid) runs can be returned to draft.');
    }
    if (slips.some((s) => s.status === 'paid') || run.ssf_deposit_date) {
      throw conflict('Payments are already recorded on this payroll, so it cannot be returned to draft.');
    }
    await ctx.repo.update<PayrollRun>('hr_payroll_runs', runId, {
      status: 'draft',
      notes: note ?? run.notes,
      updated_at: nowIso,
    }, run.version);
    for (const s of slips) await ctx.repo.update('hr_payslips', s.id, { status: 'draft', on_hold: false, payment_note: null, updated_at: nowIso });
    return getPayrollRun(ctx, runId);
  }

  // cancel
  ensure(roles.isHrAdmin || roles.isAdmin, 'Only an HR administrator can cancel a payroll run.');
  if (run.status === 'paid' || run.status === 'cancelled') throw conflict('Paid or cancelled payroll runs cannot be cancelled.');
  if (slips.some((s) => s.status === 'paid') || run.ssf_deposit_date) {
    throw conflict('Payments are already recorded on this payroll, so it cannot be cancelled.');
  }
  await ctx.repo.update<PayrollRun>('hr_payroll_runs', runId, { status: 'cancelled', notes: note ?? run.notes, updated_at: nowIso }, run.version);
  for (const s of slips) {
    await ctx.repo.update('hr_payslips', s.id, { status: 'cancelled', updated_at: nowIso });
    // Release the stipends so the replacement run pays them.
    for (const o of await ctx.repo.list<OvertimeRequest>('hr_overtime_requests', { payslip_id: s.id })) {
      await ctx.repo.update('hr_overtime_requests', o.id, { payslip_id: null, updated_at: nowIso });
    }
  }
  return getPayrollRun(ctx, runId);
}

// ---------------------------------------------------------------------------
// Salary Payments, Bank Details & Social Security Fund Deposit (Finance)
// ---------------------------------------------------------------------------

const PAYMENT_METHODS = ['bank_transfer', 'cheque', 'cash', 'other'] as const;

export interface PaymentInput {
  reference: string | null;
  method: (typeof PAYMENT_METHODS)[number];
  paidAt: string;
}

/** Reads the shared payment fields; the date defaults to now and may not be in the future. */
export function readPayment(ctx: HrContext, f: Fields): PaymentInput {
  const reference = f.text('payment_reference', { max: 120 });
  const method = f.oneOf('payment_method', PAYMENT_METHODS) ?? 'bank_transfer';
  const date = f.date('payment_date', { label: 'Payment date' });
  if (date && date > ctx.today()) f.addError('payment_date', 'The payment date cannot be in the future.');
  return { reference, method, paidAt: date && date !== ctx.today() ? nepalLocalToIso(date, '12:00') : ctx.iso() };
}

/**
 * Pays the given payslips, issues their PDFs and tells the employees. The run
 * becomes `paid` once nobody in it is left unpaid, unless `keepOpen` says that
 * other employees are still to be paid for the month.
 */
export async function payPayslips(ctx: HrContext, run: PayrollRun, due: Payslip[], payment: PaymentInput, note: string | null, keepOpen = false): Promise<void> {
  const nowIso = ctx.iso();
  const periodLabel = `${MONTH_NAMES[(run.month - 1) % 12] ?? run.month} ${run.year}`;
  const [settings, dir, empRecs, depts, desigs, bankRows] = await Promise.all([
    ctx.settings(),
    ctx.directory(),
    ctx.repo.list<EmployeeRecord>('hr_employee_records'),
    ctx.repo.list<OrgDepartment>('hr_org_departments'),
    ctx.repo.list<Designation>('hr_designations'),
    ctx.repo.list<SensitiveInfo>('hr_sensitive_info'),
  ]);
  const profById = new Map(dir.map((p) => [p.id, p]));
  const recByProfile = new Map(empRecs.map((r) => [r.profile_id, r]));
  const deptById = new Map(depts.map((d) => [d.id, d.name]));
  const desigById = new Map(desigs.map((d) => [d.id, d.name]));
  const bankByProfile = new Map(bankRows.map((b) => [b.profile_id, b]));

  // Claims the run: a second payment sent at the same time fails on the version
  // instead of paying someone twice.
  const claimed = await ctx.repo.update<PayrollRun>('hr_payroll_runs', run.id, { updated_at: nowIso }, run.version);

  for (const s of due) {
    const emp = profById.get(s.profile_id);
    const rec = recByProfile.get(s.profile_id);
    const bank = payment.method === 'bank_transfer' ? bankByProfile.get(s.profile_id) : undefined;
    const paid = {
      status: 'paid' as const,
      payment_reference: payment.reference,
      payment_method: payment.method,
      paid_bank_name: bank?.bank_name ?? null,
      paid_account_last4: bank?.bank_account_no ? bank.bank_account_no.replace(/[^A-Za-z0-9]/g, '').slice(-4) : null,
      paid_at: payment.paidAt,
    };
    const pdfBytes = await renderPayslipPdf({
      company_name: settings.company_name,
      employee_name: emp?.full_name ?? 'Employee',
      employee_code: rec?.employee_code ?? s.profile_id.slice(0, 8),
      employee_email: emp?.email ?? '',
      department_name: (rec?.org_department_id && deptById.get(rec.org_department_id)) || emp?.department_code || '—',
      designation_name: (rec?.designation_id && desigById.get(rec.designation_id)) || emp?.job_title || '—',
      payslip: { ...s, ...paid },
    });
    const pdfPath = `payslips/${run.year}-${String(run.month).padStart(2, '0')}/${s.payslip_code}.pdf`;
    await ctx.files.put(pdfPath, pdfBytes, 'application/pdf');
    await ctx.repo.update('hr_payslips', s.id, { ...paid, pdf_path: pdfPath, notified_at: nowIso, updated_at: nowIso });

    if (emp) {
      await ctx.sendEmail({
        key: 'payroll_notification',
        to: emp.email,
        employeeId: emp.id,
        ctx: {
          company_name: settings.company_name,
          employee_name: emp.full_name,
          pay_period: periodLabel,
          portal_link: `${settings.portal_url}/me/payslips`,
        },
      });
      await ctx.notify([emp.id], 'hr.payroll.paid', `Payslip available: ${periodLabel}`, `Net ${s.currency} ${Number(s.net_salary).toLocaleString('en-US')}`, '/me/payslips');
    }
  }

  if (keepOpen) return;
  const all = await ctx.repo.list<Payslip>('hr_payslips', { run_id: run.id });
  if (all.some((s) => s.status !== 'paid')) return;
  // The run keeps a reference only when one covers everybody.
  const same = (pick: (s: Payslip) => string | null) => (all.every((s) => pick(s) === pick(all[0])) ? pick(all[0]) : null);
  await ctx.repo.update<PayrollRun>('hr_payroll_runs', run.id, {
    status: 'paid',
    paid_by: ctx.actor.profile_id,
    paid_at: nowIso,
    payment_reference: all.length ? same((s) => s.payment_reference) : payment.reference,
    payment_method: all.length ? same((s) => s.payment_method) : payment.method,
    notes: note ?? run.notes,
    updated_at: nowIso,
  }, claimed.version);
}

/** Pay one employee, or hold / release their payment. */
export async function updatePayslipPayment(ctx: HrContext, payslipId: string, body: unknown): Promise<PayrollRunDetail> {
  const roles = await ctx.roles();
  ensure(roles.isFinanceApprover, 'Only the Finance Team Lead can record salary payments.');
  const f = fields(body);
  const action = f.oneOf('action', ['pay', 'hold', 'release'] as const, { required: true, label: 'Action' })!;
  const payment = readPayment(ctx, f);
  const note = f.text('note', { max: 500 });
  f.done();

  const found = await ctx.repo.get<Payslip>('hr_payslips', payslipId);
  if (!found) throw notFound('The payslip');
  const run = await ctx.repo.get<PayrollRun>('hr_payroll_runs', found.run_id);
  if (!run) throw notFound('The payroll run');
  // Read again after the run, so its version covers the state checked below.
  const slip = (await ctx.repo.get<Payslip>('hr_payslips', payslipId))!;
  if (slip.status === 'paid') throw conflict('This salary is already paid.');
  if (run.status !== 'finance_approved') throw conflict('Payroll must be approved by Finance before recording payments.');

  if (action === 'pay') {
    if (slip.on_hold) throw conflict('This payment is on hold. Release it first.');
    if (!payment.reference) throw invalid({ payment_reference: 'Enter the bank transaction ID or payment reference.' });
    await payPayslips(ctx, run, [slip], payment, null);
    return getPayrollRun(ctx, run.id);
  }
  if (action === 'hold' && !note) throw invalid({ note: 'Say why the payment is on hold.' });
  await ctx.repo.update<PayrollRun>('hr_payroll_runs', run.id, { updated_at: ctx.iso() }, run.version);
  await ctx.repo.update<Payslip>('hr_payslips', slip.id, {
    on_hold: action === 'hold',
    payment_note: action === 'hold' ? note : null,
    updated_at: ctx.iso(),
  });
  return getPayrollRun(ctx, run.id);
}

export interface BankDetail {
  profile_id: string;
  bank_name: string | null;
  bank_branch: string | null;
  bank_account_name: string | null;
  bank_account_no: string | null;
  pan_no: string | null;
  ssf_number: string | null;
}

/** Full bank details for everyone in a run. Each employee opened is logged. */
export async function getRunBankDetails(ctx: HrContext, runId: string): Promise<BankDetail[]> {
  const roles = await ctx.roles();
  ensure(roles.isFinance || roles.isHrAdmin, 'Only Finance or an HR administrator can view employee bank details.');
  const run = await ctx.repo.get<PayrollRun>('hr_payroll_runs', runId);
  if (!run) throw notFound('The payroll run');
  const slips = await ctx.repo.list<Payslip>('hr_payslips', { run_id: runId });
  return openBankDetails(ctx, slips.map((s) => s.profile_id), `Salary payment for ${run.run_code}`);
}

/** Reads and logs full bank details. The caller checks access first. */
export async function openBankDetails(ctx: HrContext, profileIds: readonly string[], purpose: string): Promise<BankDetail[]> {
  const [infos, recs] = await Promise.all([
    ctx.repo.list<SensitiveInfo>('hr_sensitive_info'),
    ctx.repo.list<EmployeeRecord>('hr_employee_records'),
  ]);
  const infoByProfile = new Map(infos.map((i) => [i.profile_id, i]));
  const recByProfile = new Map(recs.map((r) => [r.profile_id, r]));

  // Logged before anything is returned.
  await Promise.all(
    profileIds.map((id) => {
      const info = infoByProfile.get(id);
      const seen = FINANCE_SENSITIVE_FIELDS.filter((k) => Boolean(info?.[k]));
      if (!info || !seen.length) return null;
      return ctx.repo.insert<SensitiveAccessLog>('hr_sensitive_access_log', {
        onboarding_id: info.onboarding_id ?? null,
        profile_id: id,
        subject: 'payroll_bank_details',
        accessed_by: ctx.actor.profile_id,
        accessed_by_email: ctx.actor.email,
        purpose,
        fields: seen,
        created_at: ctx.iso(),
      });
    }),
  );

  return profileIds.map((id) => {
    const info = infoByProfile.get(id);
    return {
      profile_id: id,
      bank_name: info?.bank_name ?? null,
      bank_branch: info?.bank_branch ?? null,
      bank_account_name: info?.bank_account_name ?? null,
      bank_account_no: info?.bank_account_no ?? null,
      pan_no: info?.pan_no ?? null,
      ssf_number: recByProfile.get(id)?.ssf_number ?? null,
    };
  });
}

/** Records the month's Social Security Fund deposit. A correction keeps the old entry in the run notes. */
export async function recordSsfDeposit(ctx: HrContext, runId: string, body: unknown): Promise<PayrollRunDetail> {
  const roles = await ctx.roles();
  ensure(roles.isFinanceApprover, 'Only the Finance Team Lead can record the Social Security Fund deposit.');
  const f = fields(body);
  const amount = f.number('amount', { required: true, min: 0.01, max: 1_000_000_000, label: 'Amount' })!;
  const date = f.date('deposit_date', { required: true, label: 'Deposit date' })!;
  const reference = f.requiredText('reference', 'Deposit reference', 120);
  if (date && date > ctx.today()) f.addError('deposit_date', 'The deposit date cannot be in the future.');
  f.done();

  const run = await ctx.repo.get<PayrollRun>('hr_payroll_runs', runId);
  if (!run) throw notFound('The payroll run');
  if (run.status !== 'finance_approved' && run.status !== 'paid') throw conflict('Payroll must be approved by Finance before recording the SSF deposit.');
  const slips = await ctx.repo.list<Payslip>('hr_payslips', { run_id: runId });
  if (ssfDueFor(slips).total <= 0) throw conflict('This payroll has no Social Security Fund contribution.');

  const previous = run.ssf_deposit_date
    ? `SSF deposit corrected on ${ctx.today()} by ${ctx.actor.email}; was ${run.currency} ${Number(run.ssf_deposit_amount).toFixed(2)}, ${run.ssf_deposit_date}, ref ${run.ssf_deposit_reference}.`
    : null;
  await ctx.repo.update<PayrollRun>('hr_payroll_runs', runId, {
    ssf_deposit_amount: round2(amount),
    ssf_deposit_date: date,
    ssf_deposit_reference: reference,
    ssf_deposited_by: ctx.actor.profile_id,
    ssf_deposited_at: ctx.iso(),
    notes: previous ? [run.notes, previous].filter(Boolean).join('\n') : run.notes,
    updated_at: ctx.iso(),
  }, run.version);
  return getPayrollRun(ctx, runId);
}

// ---------------------------------------------------------------------------
// Employee Self-Service Payslips & Signed PDF Download
// ---------------------------------------------------------------------------

export async function listMyPayslips(ctx: HrContext): Promise<Payslip[]> {
  const profileId = ctx.actor.profile_id;
  if (!profileId) throw forbidden('Sign in as an active employee to view payslips.');
  const slips = await ctx.repo.list<Payslip>('hr_payslips', { profile_id: profileId });
  return slips
    .filter((s) => s.status === 'approved' || s.status === 'paid')
    .map((s) => ({ ...s, payment_note: null }))
    .sort((a, b) => b.year - a.year || b.month - a.month);
}

export async function getPayslipPdf(ctx: HrContext, payslipId: string): Promise<{ url?: string; file_name: string; data?: string }> {
  const slip = await ctx.repo.get<Payslip>('hr_payslips', payslipId);
  if (!slip) throw notFound('The payslip');

  const roles = await ctx.roles();
  const isSelf = ctx.actor.profile_id === slip.profile_id;
  const isPrivileged = roles.isHrAdmin || roles.isFinance || roles.isAdmin;
  if (!isPrivileged) {
    ensure(isSelf && (slip.status === 'approved' || slip.status === 'paid'), 'You can only download your own approved or paid payslips.');
  }

  if (slip.pdf_path) {
    const url = await ctx.files.signedUrl(slip.pdf_path, 300);
    return { url, file_name: `${slip.payslip_code}.pdf` };
  }

  // Generate on-the-fly preview PDF for draft/approved slips before payment
  const [settings, dir, empRecs, depts, desigs] = await Promise.all([
    ctx.settings(),
    ctx.directory(),
    ctx.repo.list<EmployeeRecord>('hr_employee_records', { profile_id: slip.profile_id }),
    ctx.repo.list<OrgDepartment>('hr_org_departments'),
    ctx.repo.list<Designation>('hr_designations'),
  ]);
  const emp = dir.find((p) => p.id === slip.profile_id);
  const rec = empRecs[0];
  const deptById = new Map(depts.map((d) => [d.id, d.name]));
  const desigById = new Map(desigs.map((d) => [d.id, d.name]));
  const bytes = await renderPayslipPdf({
    company_name: settings.company_name,
    employee_name: emp?.full_name ?? 'Employee',
    employee_code: rec?.employee_code ?? slip.profile_id.slice(0, 8),
    employee_email: emp?.email ?? '',
    department_name: (rec?.org_department_id && deptById.get(rec.org_department_id)) || emp?.department_code || '—',
    designation_name: (rec?.designation_id && desigById.get(rec.designation_id)) || emp?.job_title || '—',
    payslip: slip,
  });
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return { file_name: `${slip.payslip_code}.pdf`, data: btoa(bin) };
}
