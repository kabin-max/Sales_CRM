/**
 * HRMS — Phase 7b: Server-backed Leave Management on existing public.leave_* tables.
 *
 * Workflow: Employee -> Reporting Manager -> HR Verification -> Approved / Rejected.
 *   * Reuses public.leave_types, public.leave_balances, public.leave_requests.
 *   * Calculates working days excluding configured weekends and public holidays.
 *   * Syncs approved leave dates into hr_attendance_records (`source = 'leave_sync'`)
 *     where no check-in exists, so attendance and payroll never double-count absence.
 *   * Sends `leave_decision` email and in-app notifications.
 */
import { dayOfWeek, eachDate, getAttendanceSettings, listHolidays } from './attendance.ts';
import type { HrContext } from './context.ts';
import { directReportIds, isManagerOf, logEmployeeHistory } from './employees.ts';
import { readUpload } from './intake.ts';
import { DOC_MAX_BYTES, DOC_TYPES } from './onboarding.ts';
import { ensure } from './policy.ts';
import { fields } from './validate.ts';
import {
  conflict,
  forbidden,
  invalid,
  notFound,
  type AttendanceRecord,
  type HrLeaveBalance,
  type HrLeaveRequest,
  type HrLeaveType,
} from './types.ts';

const DEFAULT_LEAVE_TYPES: ReadonlyArray<Omit<HrLeaveType, 'id' | 'created_at'>> = [
  { code: 'annual', name: 'Annual leave', default_days: 18, requires_balance: true, is_active: true, is_paid: true, carry_forward_max: 12, accrual_per_month: 1.5, requires_document: false, requires_hr_verification: true, description: 'Paid annual vacation leave' },
  { code: 'sick', name: 'Sick leave', default_days: 12, requires_balance: true, is_active: true, is_paid: true, carry_forward_max: 0, accrual_per_month: 1, requires_document: false, requires_hr_verification: true, description: 'Paid medical / sick leave' },
  { code: 'casual', name: 'Casual leave', default_days: 6, requires_balance: true, is_active: true, is_paid: true, carry_forward_max: 0, accrual_per_month: 0.5, requires_document: false, requires_hr_verification: true, description: 'Short-notice personal leave' },
  { code: 'unpaid', name: 'Unpaid leave', default_days: 0, requires_balance: false, is_active: true, is_paid: false, carry_forward_max: 0, accrual_per_month: 0, requires_document: false, requires_hr_verification: true, description: 'Leave without pay (deducted in payroll)' },
  { code: 'maternity', name: 'Maternity leave', default_days: 98, requires_balance: true, is_active: true, is_paid: true, carry_forward_max: 0, accrual_per_month: 0, requires_document: true, requires_hr_verification: true, description: 'Statutory maternity leave' },
  { code: 'paternity', name: 'Paternity leave', default_days: 15, requires_balance: true, is_active: true, is_paid: true, carry_forward_max: 0, accrual_per_month: 0, requires_document: true, requires_hr_verification: true, description: 'Statutory paternity leave' },
];

export async function ensureLeaveTypes(ctx: HrContext): Promise<HrLeaveType[]> {
  let rows = await ctx.repo.list<HrLeaveType>('leave_types');
  if (!rows.length) {
    for (const seed of DEFAULT_LEAVE_TYPES) {
      await ctx.repo.insert('leave_types', { ...seed, created_at: ctx.iso() });
    }
    rows = await ctx.repo.list<HrLeaveType>('leave_types');
  }
  return rows
    .map((t) => ({
      ...t,
      default_days: Number(t.default_days ?? 0),
      carry_forward_max: Number(t.carry_forward_max ?? 0),
      accrual_per_month: Number(t.accrual_per_month ?? 0),
      is_paid: t.is_paid !== false && t.code !== 'unpaid',
      requires_document: Boolean(t.requires_document),
      requires_hr_verification: t.requires_hr_verification !== false,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveLeaveType(ctx: HrContext, id: string | null, body: unknown): Promise<HrLeaveType> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin, 'Only an HR administrator can configure leave policies.');
  const f = fields(body);
  const name = f.requiredText('name', 'Leave type name', 100);
  const defaultDays = f.number('default_days', { min: 0, max: 365 }) ?? 0;
  const requiresBalance = f.bool('requires_balance', true);
  const isActive = f.bool('is_active', true);
  const isPaid = f.bool('is_paid', true);
  const carryForwardMax = f.number('carry_forward_max', { min: 0, max: 365 }) ?? 0;
  const accrualPerMonth = f.number('accrual_per_month', { min: 0, max: 31 }) ?? 0;
  const requiresDocument = f.bool('requires_document', false);
  const requiresHrVerification = f.bool('requires_hr_verification', true);
  const description = f.text('description', { max: 500 });
  const rawCode = f.text('code', { max: 40 });
  f.done();

  const existing = await ensureLeaveTypes(ctx);
  if (id) {
    if (!existing.some((t) => t.id === id)) throw notFound('The leave type');
    return ctx.repo.update<HrLeaveType>('leave_types', id, {
      name,
      default_days: defaultDays,
      requires_balance: requiresBalance,
      is_active: isActive,
      is_paid: isPaid,
      carry_forward_max: carryForwardMax,
      accrual_per_month: accrualPerMonth,
      requires_document: requiresDocument,
      requires_hr_verification: requiresHrVerification,
      description,
    });
  }
  const code = (rawCode || name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
  if (!code) throw invalid({ name: 'Enter a valid leave type name.' });
  if (existing.some((t) => t.code === code)) throw conflict('A leave type with this code already exists.');
  return ctx.repo.insert<HrLeaveType>('leave_types', {
    code,
    name,
    default_days: defaultDays,
    requires_balance: requiresBalance,
    is_active: isActive,
    is_paid: isPaid,
    carry_forward_max: carryForwardMax,
    accrual_per_month: accrualPerMonth,
    requires_document: requiresDocument,
    requires_hr_verification: requiresHrVerification,
    description,
    created_at: ctx.iso(),
  });
}

// ---------------------------------------------------------------------------
// Leave Balances & Accrual / Carry-Forward
// ---------------------------------------------------------------------------

async function getOrCreateBalance(ctx: HrContext, userId: string, lt: HrLeaveType, year: number): Promise<HrLeaveBalance> {
  const existing = (await ctx.repo.list<HrLeaveBalance>('leave_balances', { user_id: userId, leave_type_id: lt.id, year }))[0];
  if (existing) {
    return {
      ...existing,
      allotted_days: Number(existing.allotted_days ?? 0),
      carried_forward: Number(existing.carried_forward ?? 0),
      used_days: Number(existing.used_days ?? 0),
    };
  }
  return ctx.repo.insert<HrLeaveBalance>('leave_balances', {
    user_id: userId,
    leave_type_id: lt.id,
    year,
    allotted_days: lt.default_days,
    carried_forward: 0,
    used_days: 0,
    updated_at: ctx.iso(),
  });
}

export interface LeaveBalanceView {
  id: string | null;
  user_id: string;
  employee_name: string;
  leave_type_id: string;
  leave_type_code: string;
  leave_type_name: string;
  is_paid: boolean;
  requires_balance: boolean;
  year: number;
  allotted_days: number;
  carried_forward: number;
  used_days: number;
  pending_days: number;
  remaining_days: number;
}

export async function listLeaveBalances(ctx: HrContext, query: { year?: number; profile_id?: string; mine?: boolean } = {}): Promise<LeaveBalanceView[]> {
  const roles = await ctx.roles();
  const isHr = roles.isHrAdmin || roles.isRecruiter || roles.isAdmin;
  const year = query.year || ctx.year();
  const targetId = query.mine ? ctx.actor.profile_id ?? undefined : query.profile_id;
  if (targetId && targetId !== ctx.actor.profile_id && !isHr) {
    ensure(await isManagerOf(ctx, targetId), 'You can only view leave balances for yourself or your direct reports.');
  }

  const [types, bals, reqs, dir] = await Promise.all([
    ensureLeaveTypes(ctx),
    ctx.repo.list<HrLeaveBalance>('leave_balances', { year }),
    ctx.repo.list<HrLeaveRequest>('leave_requests', { status: 'pending' }),
    ctx.directory(),
  ]);

  const myReports = ctx.actor.profile_id ? new Set(await directReportIds(ctx, ctx.actor.profile_id)) : new Set<string>();
  const profiles = dir.filter((p) => {
    if (p.status !== 'active') return false;
    if (targetId) return p.id === targetId;
    if (isHr) return true;
    return p.id === ctx.actor.profile_id || myReports.has(p.id);
  });

  const out: LeaveBalanceView[] = [];
  for (const p of profiles) {
    for (const lt of types.filter((t) => t.is_active)) {
      const b = bals.find((x) => x.user_id === p.id && x.leave_type_id === lt.id);
      const allotted = b ? Number(b.allotted_days) : lt.default_days;
      const cf = b ? Number(b.carried_forward ?? 0) : 0;
      const used = b ? Number(b.used_days) : 0;
      const pending = reqs
        .filter((r) => r.user_id === p.id && r.leave_type_id === lt.id && r.start_date.startsWith(String(year)))
        .reduce((s, r) => s + Number(r.working_days ?? r.days ?? 1), 0);
      out.push({
        id: b?.id ?? null,
        user_id: p.id,
        employee_name: p.full_name,
        leave_type_id: lt.id,
        leave_type_code: lt.code,
        leave_type_name: lt.name,
        is_paid: lt.is_paid,
        requires_balance: lt.requires_balance,
        year,
        allotted_days: allotted,
        carried_forward: cf,
        used_days: used,
        pending_days: pending,
        remaining_days: lt.requires_balance ? Math.max(0, Math.round((allotted + cf - used) * 10) / 10) : 999,
      });
    }
  }
  return out;
}

export async function updateLeaveBalance(ctx: HrContext, body: unknown): Promise<HrLeaveBalance> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin, 'Only an HR administrator can adjust leave balances.');
  const f = fields(body);
  const userId = f.requiredText('user_id', 'Employee', 64);
  const leaveTypeId = f.requiredText('leave_type_id', 'Leave type', 64);
  const year = f.number('year', { int: true, min: 2000, max: 2100 }) ?? ctx.year();
  const allottedDays = f.number('allotted_days', { required: true, min: 0, max: 365, label: 'Allotted days' })!;
  const carriedForward = f.number('carried_forward', { min: 0, max: 365 }) ?? 0;
  f.done();

  await ctx.activeProfile(userId, 'Employee');
  const types = await ensureLeaveTypes(ctx);
  const lt = types.find((t) => t.id === leaveTypeId);
  if (!lt) throw notFound('The leave type');

  const cur = await getOrCreateBalance(ctx, userId, lt, year);
  return ctx.repo.update<HrLeaveBalance>('leave_balances', cur.id, {
    allotted_days: allottedDays,
    carried_forward: carriedForward,
    updated_at: ctx.iso(),
  });
}

// ---------------------------------------------------------------------------
// Working-day calculator (excludes configured weekends + public holidays)
// ---------------------------------------------------------------------------

/** Schedule the inclusive end date covering `days` working days starting from `startDate`. */
export function scheduleLeaveEndDate(
  startDate: string,
  days: number,
  weekendDays: readonly number[] = [6],
  holidaySet: ReadonlySet<string> = new Set(),
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !Number.isInteger(days) || days < 1) {
    return null;
  }
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const startMs = Date.UTC(sy, sm - 1, sd);
  if (Number.isNaN(startMs)) return null;
  let cur = startMs;
  let counted = 0;
  for (let i = 0; i < 1500; i += 1) {
    const ymd = new Date(cur).toISOString().slice(0, 10);
    if (!weekendDays.includes(dayOfWeek(ymd)) && !holidaySet.has(ymd)) {
      counted += 1;
      if (counted === days) return ymd;
    }
    cur += 86_400_000;
  }
  return null;
}

export async function calculateLeaveWorkingDays(ctx: HrContext, startDate: string, endDate: string): Promise<{ dates: string[]; working_dates: string[]; working_days: number }> {
  const settings = await getAttendanceSettings(ctx);
  const year = Number(startDate.slice(0, 4));
  const holidays = await listHolidays(ctx, year);
  const holidaySet = new Set(holidays.filter((h) => !h.is_optional).map((h) => h.holiday_date));
  const dates = eachDate(startDate, endDate);
  const workingDates = dates.filter((d) => !settings.weekend_days.includes(dayOfWeek(d)) && !holidaySet.has(d));
  return { dates, working_dates: workingDates, working_days: workingDates.length };
}

// ---------------------------------------------------------------------------
// Leave Applications & Multi-Step Approval (Employee -> Manager -> HR)
// ---------------------------------------------------------------------------

export interface LeaveRequestView extends HrLeaveRequest {
  employee_name: string;
  employee_email: string;
  department_code: string;
  leave_type_code: string;
  leave_type_name: string;
  is_paid: boolean;
  manager_name: string | null;
  approver_name: string | null;
  effective_days: number;
}

export async function listLeaveRequests(
  ctx: HrContext,
  query: { status?: string; mine?: boolean; profile_id?: string; year?: number } = {},
): Promise<LeaveRequestView[]> {
  const roles = await ctx.roles();
  const isHr = roles.isHrAdmin || roles.isRecruiter || roles.isAdmin;
  const [reqs, types, dir] = await Promise.all([
    ctx.repo.list<HrLeaveRequest>('leave_requests'),
    ensureLeaveTypes(ctx),
    ctx.directory(),
  ]);
  const typeById = new Map(types.map((t) => [t.id, t]));
  const profById = new Map(dir.map((p) => [p.id, p]));
  const myReports = ctx.actor.profile_id ? new Set(await directReportIds(ctx, ctx.actor.profile_id)) : new Set<string>();

  let filtered = reqs;
  if (query.mine) {
    filtered = filtered.filter((r) => r.user_id === ctx.actor.profile_id);
  } else if (query.profile_id) {
    if (query.profile_id !== ctx.actor.profile_id && !isHr && !myReports.has(query.profile_id)) {
      throw forbidden('You cannot view leave history for that employee.');
    }
    filtered = filtered.filter((r) => r.user_id === query.profile_id);
  } else if (!isHr) {
    filtered = filtered.filter((r) => r.user_id === ctx.actor.profile_id || r.manager_id === ctx.actor.profile_id || myReports.has(r.user_id));
  }

  if (query.status) filtered = filtered.filter((r) => r.status === query.status);
  if (query.year) filtered = filtered.filter((r) => r.start_date.startsWith(String(query.year)));

  return filtered
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((r) => {
      const emp = profById.get(r.user_id);
      const lt = typeById.get(r.leave_type_id);
      const effDays = Number(r.working_days ?? r.days ?? eachDate(r.start_date, r.end_date).length);
      return {
        ...r,
        employee_name: emp?.full_name ?? 'Unknown',
        employee_email: emp?.email ?? '',
        department_code: emp?.department_code ?? '',
        leave_type_code: lt?.code ?? 'leave',
        leave_type_name: lt?.name ?? 'Leave',
        is_paid: lt?.is_paid !== false,
        manager_name: r.manager_id ? profById.get(r.manager_id)?.full_name ?? null : null,
        approver_name: r.approver_id ? profById.get(r.approver_id)?.full_name ?? null : null,
        effective_days: effDays,
      };
    });
}

export async function applyLeave(ctx: HrContext, body: unknown): Promise<LeaveRequestView> {
  const userId = ctx.actor.profile_id;
  if (!userId) throw forbidden('Only active employees can apply for leave.');

  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const f = fields(body);
  const leaveTypeId = f.requiredText('leave_type_id', 'Leave type', 64);
  const startDate = f.date('start_date', { required: true, label: 'Start date' })!;
  const hasDays = f.has('days') && raw.days !== null && raw.days !== '';
  const requestedDays = hasDays ? f.number('days', { required: true, int: true, min: 1, max: 365, label: 'Leave days' }) : null;
  const explicitEndDate = hasDays ? null : f.date('end_date', { required: true, label: 'End date' });
  const reason = f.requiredText('reason', 'Reason', 1000);
  f.done();

  let endDate: string;
  if (hasDays) {
    const [settings, allHolidays] = await Promise.all([getAttendanceSettings(ctx), listHolidays(ctx)]);
    const holidaySet = new Set(allHolidays.filter((h) => !h.is_optional).map((h) => h.holiday_date));
    if (settings.weekend_days.includes(dayOfWeek(startDate)) || holidaySet.has(startDate)) {
      throw invalid({ start_date: 'Start date falls on a weekend or public holiday.' });
    }
    const scheduled = scheduleLeaveEndDate(startDate, requestedDays!, settings.weekend_days, holidaySet);
    if (!scheduled) {
      throw invalid({ days: 'Unable to schedule an end date with current weekend settings.' });
    }
    endDate = scheduled;
  } else {
    endDate = explicitEndDate!;
    if (endDate < startDate) throw invalid({ end_date: 'End date must be on or after the start date.' });
  }
  if (startDate.slice(0, 4) !== endDate.slice(0, 4)) {
    throw invalid({ [hasDays ? 'days' : 'end_date']: 'Submit separate requests for dates spanning two calendar years.' });
  }

  const types = await ensureLeaveTypes(ctx);
  const lt = types.find((t) => t.id === leaveTypeId && t.is_active);
  if (!lt) throw notFound('The leave type');

  const { working_days: workingDays } = await calculateLeaveWorkingDays(ctx, startDate, endDate);
  if (workingDays <= 0) {
    throw invalid({ start_date: 'Selected dates fall entirely on weekends or public holidays.' });
  }

  // Overlap check against pending/approved leave
  const existing = await ctx.repo.list<HrLeaveRequest>('leave_requests', { user_id: userId });
  if (existing.some((r) => (r.status === 'pending' || r.status === 'approved') && r.start_date <= endDate && r.end_date >= startDate)) {
    throw conflict('You already have a pending or approved leave request overlapping those dates.');
  }

  const year = Number(startDate.slice(0, 4));
  if (lt.requires_balance) {
    const bal = await getOrCreateBalance(ctx, userId, lt, year);
    const pendingDays = existing
      .filter((r) => r.status === 'pending' && r.leave_type_id === lt.id && r.start_date.startsWith(String(year)))
      .reduce((s, r) => s + Number(r.working_days ?? r.days ?? 0), 0);
    const available = bal.allotted_days + bal.carried_forward - bal.used_days - pendingDays;
    if (available < workingDays) {
      throw invalid({ start_date: `Insufficient ${lt.name} balance (${Math.max(0, available)} day(s) available, ${workingDays} requested).` });
    }
  }

  let docPath: string | null = null;
  let docName: string | null = null;
  if (raw.file) {
    const upload = readUpload(raw.file, DOC_TYPES, DOC_MAX_BYTES, 'Supporting document');
    docName = upload.name;
    docPath = `leave/${userId}/${Date.now()}-${docName}`;
    await ctx.files.put(docPath, upload.bytes, upload.type);
  } else if (lt.requires_document) {
    throw invalid({ file: `${lt.name} requires a supporting document.` });
  }

  const me = await ctx.profile(userId);
  const managerId = me?.manager_id ?? null;
  const nowIso = ctx.iso();

  const created = await ctx.repo.insert<HrLeaveRequest>('leave_requests', {
    user_id: userId,
    leave_type_id: lt.id,
    start_date: startDate,
    end_date: endDate,
    working_days: workingDays,
    reason,
    attachment_path: docPath,
    document_path: docPath,
    document_name: docName,
    status: 'pending',
    manager_id: managerId,
    manager_status: managerId ? 'pending' : 'skipped',
    manager_note: null,
    manager_decided_at: null,
    hr_verified_by: null,
    hr_verified_at: null,
    hr_note: null,
    approver_id: null,
    decided_at: null,
    decision_note: null,
    created_at: nowIso,
    updated_at: nowIso,
  });

  if (managerId) {
    await ctx.notify([managerId], 'hr.leave.submitted', `Leave request: ${me?.full_name ?? ctx.actor.email}`, `${lt.name} · ${startDate} to ${endDate} (${workingDays}d)`, '/hr/leave');
  } else {
    await ctx.notify(await ctx.hrTeamIds(), 'hr.leave.submitted', `Leave request: ${me?.full_name ?? ctx.actor.email}`, `${lt.name} · ${startDate} to ${endDate} (${workingDays}d)`, '/hr/leave');
  }

  return (await listLeaveRequests(ctx, { profile_id: userId })).find((x) => x.id === created.id)!;
}

export async function decideLeave(ctx: HrContext, id: string, body: unknown): Promise<LeaveRequestView> {
  const req = await ctx.repo.get<HrLeaveRequest>('leave_requests', id);
  if (!req) throw notFound('The leave request');
  if (req.status !== 'pending') throw conflict('This leave request has already been decided.');

  const f = fields(body);
  const decision = f.oneOf('decision', ['approve', 'reject'] as const, { required: true, label: 'Decision' })!;
  const note = f.text('note', { max: 500 });
  const stage = f.oneOf('stage', ['manager', 'hr'] as const);
  f.done();

  const roles = await ctx.roles();
  if (req.user_id === ctx.actor.profile_id && !roles.isAdmin) {
    throw forbidden('You cannot approve or reject your own leave request.');
  }

  const isMgr = req.manager_id === ctx.actor.profile_id || (await isManagerOf(ctx, req.user_id));
  const isHrApprover = roles.isHrAdmin || roles.isRecruiter || roles.isAdmin;
  const types = await ensureLeaveTypes(ctx);
  const lt = types.find((t) => t.id === req.leave_type_id);
  if (!lt) throw notFound('The leave type');

  const nowIso = ctx.iso();
  const emp = await ctx.profile(req.user_id);
  const effDays = Number(req.working_days ?? req.days ?? (await calculateLeaveWorkingDays(ctx, req.start_date, req.end_date)).working_days);

  // Stage 1: Reporting Manager review (if manager stage is pending and caller is acting as manager)
  const actingAsManager = req.manager_status === 'pending' && (stage === 'manager' || (!isHrApprover && isMgr));
  if (actingAsManager) {
    ensure(isMgr || isHrApprover, 'Only the reporting manager or HR can review this leave request.');
    if (decision === 'reject') {
      await ctx.repo.update<HrLeaveRequest>('leave_requests', id, {
        status: 'rejected',
        manager_status: 'rejected',
        manager_note: note,
        manager_decided_at: nowIso,
        approver_id: ctx.actor.profile_id,
        decided_at: nowIso,
        decision_note: note,
        updated_at: nowIso,
      });
      await sendLeaveDecisionNotification(ctx, req, emp, lt, 'rejected', note);
      return (await listLeaveRequests(ctx, { profile_id: req.user_id })).find((x) => x.id === id)!;
    }
    // Manager approves -> forward to HR. Only HR finalises leave, even for
    // leave types that skip HR verification (HR-only approval rule).
    if (lt.requires_hr_verification || !isHrApprover) {
      await ctx.repo.update<HrLeaveRequest>('leave_requests', id, {
        manager_status: 'approved',
        manager_note: note,
        manager_decided_at: nowIso,
        updated_at: nowIso,
      });
      await ctx.notify(await ctx.hrTeamIds(), 'hr.leave.verify', `Leave approved by manager: ${emp?.full_name ?? 'Employee'}`, `${lt.name} · ${req.start_date} to ${req.end_date} — awaiting HR verification`, '/hr/leave');
      return (await listLeaveRequests(ctx, { profile_id: req.user_id })).find((x) => x.id === id)!;
    }
  }

  // Stage 2: Final HR verification & approval/rejection
  ensure(isHrApprover, 'Only HR can finalize leave requests.');

  if (decision === 'reject') {
    await ctx.repo.update<HrLeaveRequest>('leave_requests', id, {
      status: 'rejected',
      hr_verified_by: ctx.actor.profile_id,
      hr_verified_at: nowIso,
      hr_note: note,
      approver_id: ctx.actor.profile_id,
      decided_at: nowIso,
      decision_note: note,
      updated_at: nowIso,
    });
    await sendLeaveDecisionNotification(ctx, req, emp, lt, 'rejected', note);
    await logEmployeeHistory(ctx, req.user_id, 'leave', `${lt.name} (${req.start_date} to ${req.end_date}) rejected`, { reason: note });
    return (await listLeaveRequests(ctx, { profile_id: req.user_id })).find((x) => x.id === id)!;
  }

  // Approve: deduct balance atomically if required
  const year = Number(req.start_date.slice(0, 4));
  if (lt.requires_balance) {
    const bal = await getOrCreateBalance(ctx, req.user_id, lt, year);
    const available = bal.allotted_days + bal.carried_forward - bal.used_days;
    if (available < effDays) {
      throw conflict(`Insufficient ${lt.name} balance at approval time (${available} day(s) remaining).`);
    }
    await ctx.repo.update<HrLeaveBalance>('leave_balances', bal.id, {
      used_days: Math.round((bal.used_days + effDays) * 10) / 10,
      updated_at: nowIso,
    });
  }

  await ctx.repo.update<HrLeaveRequest>('leave_requests', id, {
    status: 'approved',
    manager_status: req.manager_status === 'pending' ? 'skipped' : req.manager_status,
    hr_verified_by: ctx.actor.profile_id,
    hr_verified_at: nowIso,
    hr_note: note,
    approver_id: ctx.actor.profile_id,
    decided_at: nowIso,
    decision_note: note,
    updated_at: nowIso,
  });

  // Connect approved leave to attendance (without overwriting real check-ins)
  const { working_dates: workingDates } = await calculateLeaveWorkingDays(ctx, req.start_date, req.end_date);
  for (const d of workingDates) {
    const existingAtt = (await ctx.repo.list<AttendanceRecord>('hr_attendance_records', { profile_id: req.user_id, work_date: d }))[0];
    if (!existingAtt) {
      await ctx.repo.insert<AttendanceRecord>('hr_attendance_records', {
        profile_id: req.user_id,
        work_date: d,
        check_in_at: null,
        check_out_at: null,
        work_mode: 'office',
        status: 'on_leave',
        worked_minutes: 0,
        late_minutes: 0,
        early_leave_minutes: 0,
        overtime_minutes: 0,
        source: 'leave_sync',
        notes: `Approved ${lt.name}`,
        created_by: ctx.actor.profile_id,
        updated_by: ctx.actor.profile_id,
        created_at: nowIso,
        updated_at: nowIso,
      });
    }
  }

  await sendLeaveDecisionNotification(ctx, req, emp, lt, 'approved', note);
  await logEmployeeHistory(ctx, req.user_id, 'leave', `${lt.name} (${req.start_date} to ${req.end_date}, ${effDays}d) approved`, { reason: note });
  return (await listLeaveRequests(ctx, { profile_id: req.user_id })).find((x) => x.id === id)!;
}

export async function cancelLeave(ctx: HrContext, id: string): Promise<LeaveRequestView> {
  const req = await ctx.repo.get<HrLeaveRequest>('leave_requests', id);
  if (!req) throw notFound('The leave request');
  const roles = await ctx.roles();
  ensure(req.user_id === ctx.actor.profile_id || roles.isHrAdmin || roles.isAdmin, 'Only the requester or HR can cancel a leave request.');
  if (req.status !== 'pending') throw conflict('Only pending leave requests can be cancelled.');

  await ctx.repo.update<HrLeaveRequest>('leave_requests', id, { status: 'cancelled', updated_at: ctx.iso() });
  return (await listLeaveRequests(ctx, { profile_id: req.user_id })).find((x) => x.id === id)!;
}

export async function getLeaveDocumentLink(ctx: HrContext, id: string): Promise<{ url: string; file_name: string }> {
  const req = await ctx.repo.get<HrLeaveRequest>('leave_requests', id);
  if (!req || !req.document_path) throw notFound('The supporting document');
  const roles = await ctx.roles();
  const isSelf = req.user_id === ctx.actor.profile_id;
  const isMgr = req.manager_id === ctx.actor.profile_id || (await isManagerOf(ctx, req.user_id));
  ensure(isSelf || isMgr || roles.isHrAdmin || roles.isRecruiter || roles.isAdmin, 'You do not have permission to view this document.');
  return { url: await ctx.files.signedUrl(req.document_path, 300), file_name: req.document_name ?? 'document' };
}

async function sendLeaveDecisionNotification(
  ctx: HrContext,
  req: HrLeaveRequest,
  emp: { id: string; email: string; full_name: string } | null,
  lt: HrLeaveType,
  decision: 'approved' | 'rejected',
  note: string | null,
): Promise<void> {
  if (!emp) return;
  const s = await ctx.settings();
  await ctx.sendEmail({
    key: 'leave_decision',
    to: emp.email,
    employeeId: emp.id,
    ctx: {
      company_name: s.company_name,
      employee_name: emp.full_name,
      leave_type: lt.name,
      leave_dates: `${req.start_date} to ${req.end_date}`,
      leave_decision: decision,
      portal_link: `${s.portal_url}/me/leave`,
    },
  });
  await ctx.notify(
    [emp.id],
    `hr.leave.${decision}`,
    `Leave ${decision}: ${lt.name}`,
    `${req.start_date} to ${req.end_date}${note ? ` — ${note}` : ''}`,
    '/me/leave',
  );
}
