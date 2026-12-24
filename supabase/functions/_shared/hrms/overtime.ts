/**
 * HRMS — Overtime stipend requests (Employee -> Team Lead -> HR).
 *
 * Rules:
 *   * Overtime is the time worked beyond the daily limit on a day checked in as
 *     "office". The department's team lead sets the limit (workingTime.ts). It is always calculated here from attendance; the
 *     employee never types hours or amounts.
 *   * A month can be requested once it is over (Nepal Time).
 *   * Hours and amount are recalculated at every approval, so a correction made
 *     during review counts, and are frozen once decided.
 *   * If nobody is left to review as team lead (they left and were not
 *     replaced), the request moves on to HR.
 *   * Money is shown to the employee and HR administrators only: a team lead
 *     may not see salaries, and the amount would reveal the hourly rate.
 *   * Approved stipends are paid by the next payroll run (see payroll.ts).
 */
import { getAttendanceSettings } from './attendance.ts';
import type { HrContext } from './context.ts';
import { logEmployeeHistory } from './employees.ts';
import { loadPayrollConfig, overtimeHourlyRate } from './payroll.ts';
import { ensure, normalizeDept } from './policy.ts';
import { fields } from './validate.ts';
import { settingsByDate } from './workingTime.ts';
import {
  conflict,
  forbidden,
  invalid,
  notFound,
  type AttendanceRecord,
  type DirectoryProfile,
  type OvertimeDay,
  type OvertimeRequest,
  type Payslip,
  type RoleGrant,
  type SalaryStructure,
} from './types.ts';

const round2 = (n: number) => Math.round(n * 100) / 100;
const monthKey = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`;
const hoursText = (minutes: number) => `${round2(minutes / 60)}h`;

interface Calculation {
  days: OvertimeDay[];
  overtime_minutes: number;
  threshold_hours: number;
  hourly_rate: number;
  amount: number;
  currency: string;
}

async function calculate(ctx: HrContext, profileId: string, year: number, month: number): Promise<Calculation> {
  const [settingsOn, config, records, salaries] = await Promise.all([
    settingsByDate(ctx, profileId),
    loadPayrollConfig(ctx),
    ctx.repo.list<AttendanceRecord>('hr_attendance_records', { profile_id: profileId }),
    ctx.repo.list<SalaryStructure>('hr_salary_structures', { profile_id: profileId, is_current: true }),
  ]);
  const settings = settingsOn(`${monthKey(year, month)}-31`);
  const days = settings.overtime_enabled
    ? records
        .filter((r) => r.work_date.startsWith(monthKey(year, month)) && r.work_mode === 'office' && r.check_in_at && r.check_out_at)
        .map((r) => {
          const limit = settingsOn(r.work_date).stipend_after_hours;
          const worked = Number(r.worked_minutes);
          return { date: r.work_date, limit_hours: limit, worked_minutes: worked, overtime_minutes: worked - Math.round(limit * 60) };
        })
        .filter((d) => d.overtime_minutes > 0)
        .sort((a, b) => a.date.localeCompare(b.date))
    : [];
  const minutes = days.reduce((s, d) => s + d.overtime_minutes, 0);
  const rate = salaries[0] ? round2(overtimeHourlyRate(salaries[0], config)) : 0;
  return {
    days,
    overtime_minutes: minutes,
    threshold_hours: settings.stipend_after_hours,
    hourly_rate: rate,
    amount: round2((minutes / 60) * rate),
    currency: salaries[0]?.currency || config.currency,
  };
}

/**
 * Who reviews first: the active team lead(s) of the employee's department, or
 * else their reporting manager if that is a team lead or admin. Empty (e.g. a
 * team lead without a manager) means the request goes straight to HR.
 */
function teamLeadIds(dir: DirectoryProfile[], employee: DirectoryProfile): string[] {
  const active = dir.filter((p) => p.status === 'active' && p.id !== employee.id);
  const dept = normalizeDept(employee.department_code);
  const leads = active.filter((p) => p.org_role === 'team_lead' && normalizeDept(p.department_code) === dept);
  if (leads.length) return leads.map((p) => p.id);
  const manager = active.find((p) => p.id === employee.manager_id);
  return manager && manager.org_role !== 'employee' ? [manager.id] : [];
}

/** Where a request stands now: without a team lead to review it, HR decides. */
function stageOf(req: OvertimeRequest, dir: DirectoryProfile[]): OvertimeRequest['status'] {
  if (req.status !== 'pending_team_lead') return req.status;
  const emp = dir.find((p) => p.id === req.profile_id);
  return emp && teamLeadIds(dir, emp).length ? 'pending_team_lead' : 'pending_hr';
}

/** HR administrators other than the employee; the admins when there are none. */
export async function hrApproverIds(ctx: HrContext, employeeId: string): Promise<string[]> {
  const grants = await ctx.repo.list<RoleGrant>('hr_role_grants', { role: 'hr_admin' });
  const granted = new Set(grants.map((g) => g.profile_id));
  const active = (await ctx.directory()).filter((p) => p.status === 'active' && p.id !== employeeId);
  const hr = active.filter((p) => granted.has(p.id) || (normalizeDept(p.department_code) === 'hr' && p.org_role === 'team_lead'));
  return (hr.length ? hr : active.filter((p) => p.org_role === 'admin')).map((p) => p.id);
}

/** A payslip that already pays overtime for that month outside this workflow. */
async function alreadyPaidSlip(ctx: HrContext, profileId: string, year: number, month: number): Promise<Payslip | null> {
  const [slips, requests] = await Promise.all([
    ctx.repo.list<Payslip>('hr_payslips', { profile_id: profileId, year, month }),
    ctx.repo.list<OvertimeRequest>('hr_overtime_requests', { profile_id: profileId }),
  ]);
  const fromStipends = new Set(requests.map((r) => r.payslip_id));
  return slips.find((s) => s.status !== 'cancelled' && Number(s.overtime_pay) > 0 && !fromStipends.has(s.id)) ?? null;
}

const alreadyPaidMessage = (slip: Payslip) => `Overtime for this month is already included in payslip ${slip.payslip_code}.`;

function parseMonth(value: string | null | undefined): { year: number; month: number } {
  const m = /^(20\d{2})-(0[1-9]|1[0-2])$/.exec(value ?? '');
  if (!m) throw invalid({ month: 'Choose a month.' });
  return { year: Number(m[1]), month: Number(m[2]) };
}

export interface OvertimePreview extends Calculation {
  month: string;
  /** Why the month cannot be requested now; null when it can. */
  blocked_reason: string | null;
}

export async function previewOvertime(ctx: HrContext, monthText: string | undefined): Promise<OvertimePreview> {
  const profileId = ctx.actor.profile_id;
  if (!profileId) throw forbidden('Only active employees can request an overtime stipend.');
  const { year, month } = parseMonth(monthText);
  const [calc, settings, existing, slip] = await Promise.all([
    calculate(ctx, profileId, year, month),
    getAttendanceSettings(ctx),
    ctx.repo.list<OvertimeRequest>('hr_overtime_requests', { profile_id: profileId, year, month }),
    alreadyPaidSlip(ctx, profileId, year, month),
  ]);
  const key = monthKey(year, month);
  let blocked: string | null = null;
  if (!settings.overtime_enabled) blocked = 'Overtime is turned off in the attendance settings.';
  else if (key >= ctx.today().slice(0, 7)) blocked = 'You can request the stipend once the month is over.';
  else if (existing.some((r) => r.status !== 'rejected')) blocked = 'You have already requested the stipend for this month.';
  else if (slip) blocked = alreadyPaidMessage(slip);
  else if (calc.overtime_minutes <= 0) blocked = `No office day over your daily limit (${calc.threshold_hours} hours) in this month.`;
  return { ...calc, month: key, blocked_reason: blocked };
}

export interface OvertimeRequestView extends Omit<OvertimeRequest, 'hourly_rate' | 'amount'> {
  /** null when the caller may not see pay. */
  hourly_rate: number | null;
  amount: number | null;
  employee_name: string;
  department_code: string;
  team_lead_name: string | null;
  hr_name: string | null;
  payslip_code: string | null;
  paid: boolean;
  can_review: boolean;
}

export async function listOvertimeRequests(ctx: HrContext, query: { mine?: boolean } = {}): Promise<OvertimeRequestView[]> {
  const me = ctx.actor.profile_id;
  const [roles, dir, all] = await Promise.all([
    ctx.roles(),
    ctx.directory(),
    query.mine
      ? ctx.repo.list<OvertimeRequest>('hr_overtime_requests', { profile_id: me })
      : ctx.repo.list<OvertimeRequest>('hr_overtime_requests'),
  ]);
  const byId = new Map(dir.map((p) => [p.id, p]));
  const isLeadOf = (r: OvertimeRequest) => {
    const emp = byId.get(r.profile_id);
    return Boolean(me && emp && teamLeadIds(dir, emp).includes(me));
  };
  const visible = query.mine ? all : all.filter((r) => r.profile_id !== me && (roles.isHrAdmin || isLeadOf(r)));

  const rows = await Promise.all(
    visible.map(async (stored): Promise<OvertimeRequestView> => {
      const r = { ...stored, status: stageOf(stored, dir) };
      const pending = r.status === 'pending_team_lead' || r.status === 'pending_hr';
      // Reviewers see today's figures: the ones their approval would record.
      const row = pending ? { ...r, ...(await calculate(ctx, r.profile_id, r.year, r.month)) } : r;
      const slip = r.payslip_id ? await ctx.repo.get<Payslip>('hr_payslips', r.payslip_id) : null;
      const seesPay = r.profile_id === me || roles.isHrAdmin;
      const name = (id: string | null) => (id ? byId.get(id)?.full_name ?? null : null);
      return {
        ...row,
        hourly_rate: seesPay ? Number(row.hourly_rate) : null,
        amount: seesPay ? Number(row.amount) : null,
        employee_name: name(r.profile_id) ?? 'Unknown',
        department_code: normalizeDept(byId.get(r.profile_id)?.department_code),
        team_lead_name: name(r.team_lead_id),
        hr_name: name(r.hr_id),
        payslip_code: slip?.payslip_code ?? null,
        paid: slip?.status === 'paid',
        can_review:
          (r.profile_id !== me || roles.isAdmin) &&
          ((r.status === 'pending_team_lead' && (roles.isAdmin || isLeadOf(r))) || (r.status === 'pending_hr' && roles.isHrAdmin)),
      };
    }),
  );
  return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function requestOvertime(ctx: HrContext, body: unknown): Promise<OvertimeRequestView> {
  const f = fields(body);
  const monthText = f.requiredText('month', 'Month', 7);
  const note = f.text('note', { max: 1000 });
  f.done();

  const { blocked_reason: blocked, month: key, ...calc } = await previewOvertime(ctx, monthText);
  if (blocked) throw conflict(blocked);

  const profileId = ctx.actor.profile_id as string;
  const me = await ctx.activeProfile(profileId, 'Employee');
  const leads = teamLeadIds(await ctx.directory(), me);
  const { year, month } = parseMonth(key);
  const nowIso = ctx.iso();
  const row = await ctx.repo.insert<OvertimeRequest>('hr_overtime_requests', {
    profile_id: profileId,
    year,
    month,
    status: leads.length ? 'pending_team_lead' : 'pending_hr',
    ...calc,
    note,
    team_lead_id: null,
    team_lead_note: null,
    team_lead_decided_at: null,
    hr_id: null,
    hr_note: null,
    hr_decided_at: null,
    payslip_id: null,
    created_at: nowIso,
    updated_at: nowIso,
  });
  await ctx.notify(
    leads.length ? leads : await hrApproverIds(ctx, profileId),
    'hr.overtime.submitted',
    `Overtime stipend request: ${me.full_name}`,
    `${key} · ${hoursText(calc.overtime_minutes)}`,
    leads.length ? '/team?tab=approvals' : '/hr/payroll?tab=overtime',
  );
  return (await listOvertimeRequests(ctx, { mine: true })).find((r) => r.id === row.id)!;
}

export async function decideOvertime(ctx: HrContext, id: string, body: unknown): Promise<{ id: string; status: OvertimeRequest['status'] }> {
  const req = await ctx.repo.get<OvertimeRequest>('hr_overtime_requests', id);
  if (!req) throw notFound('The overtime request');
  const f = fields(body);
  const decision = f.oneOf('decision', ['approve', 'reject'] as const, { required: true, label: 'Decision' })!;
  const note = f.text('note', { max: 500 });
  if (decision === 'reject' && !note) f.addError('note', 'Tell the employee why.');
  f.done();

  const roles = await ctx.roles();
  const me = ctx.actor.profile_id;
  const emp = await ctx.profile(req.profile_id);
  const dir = await ctx.directory();
  const isLead = Boolean(me && emp && teamLeadIds(dir, emp).includes(me));
  const stage = stageOf(req, dir);
  // Say nothing about the request's state to people who have no part in it.
  ensure(roles.isHrAdmin || isLead, 'Only the team lead or an HR administrator can review this request.');
  if (req.profile_id === me && !roles.isAdmin) throw forbidden('You cannot review your own overtime request.');

  const teamLeadStage = stage === 'pending_team_lead';
  if (teamLeadStage) ensure(roles.isAdmin || isLead, 'The team lead has to review this request first.');
  else if (stage === 'pending_hr') ensure(roles.isHrAdmin, 'Only an HR administrator can give the final approval.');
  else throw conflict('This overtime request has already been decided.');

  const nowIso = ctx.iso();
  const patch: Record<string, unknown> = teamLeadStage
    ? { team_lead_id: me, team_lead_note: note, team_lead_decided_at: nowIso }
    : { hr_id: me, hr_note: note, hr_decided_at: nowIso };

  let status: OvertimeRequest['status'] = 'rejected';
  let minutes = req.overtime_minutes;
  if (decision === 'approve') {
    const calc = await calculate(ctx, req.profile_id, req.year, req.month);
    if (calc.overtime_minutes <= 0) throw conflict('Attendance no longer shows overtime for this month. Reject the request instead.');
    if (!teamLeadStage) {
      const slip = await alreadyPaidSlip(ctx, req.profile_id, req.year, req.month);
      if (slip) throw conflict(alreadyPaidMessage(slip));
      if (calc.amount <= 0) throw conflict('Set up this employee’s salary first: the stipend is calculated from it.');
    }
    status = teamLeadStage ? 'pending_hr' : 'approved';
    minutes = calc.overtime_minutes;
    Object.assign(patch, calc);
  }
  await ctx.repo.update<OvertimeRequest>('hr_overtime_requests', id, { ...patch, status, updated_at: nowIso }, req.version);

  const summary = `${monthKey(req.year, req.month)} · ${hoursText(minutes)}`;
  if (status === 'pending_hr') {
    await ctx.notify(
      await hrApproverIds(ctx, req.profile_id),
      'hr.overtime.verify',
      `Overtime stipend awaiting HR: ${emp?.full_name ?? 'Employee'}`,
      summary,
      '/hr/payroll?tab=overtime',
    );
  } else {
    // Managers can read this history, so it carries hours but never the amount.
    await logEmployeeHistory(ctx, req.profile_id, 'attendance', `Overtime stipend ${status} (${summary})`, { reason: note });
  }
  await ctx.notify(
    [req.profile_id],
    `hr.overtime.${status}`,
    status === 'pending_hr' ? 'Overtime stipend approved by your team lead, now with HR' : `Overtime stipend ${status}`,
    `${summary}${note ? ` — ${note}` : ''}`,
    '/me/attendance',
  );
  return { id, status };
}
