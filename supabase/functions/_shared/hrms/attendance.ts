/**
 * HRMS — Phase 7a: Portal Attendance, Monthly Summaries, Corrections & Audit Log.
 *
 * Rules from the specification:
 *   * Attendance source: employees check in and out on the portal (`portal_checkin`).
 *   * Never fabricate attendance records or automatically mark someone present
 *     without a valid source.
 *   * Manual attendance entry is restricted to authorized HR administrators and
 *     every manual entry or approved correction is recorded in the append-only
 *     `hr_attendance_audit_log`.
 *   * All shift times and dates use Nepal Time (UTC+05:45).
 */
import { NEPAL_OFFSET_MS, type HrContext } from './context.ts';
import { directReportIds, isManagerOf, logEmployeeHistory } from './employees.ts';
import { ensure } from './policy.ts';
import { settingsByDate } from './workingTime.ts';
import { fields } from './validate.ts';
import {
  ATTENDANCE_MODES,
  ATTENDANCE_STATUSES,
  conflict,
  DEFAULT_ATTENDANCE_SETTINGS,
  forbidden,
  invalid,
  notFound,
  type AttendanceAuditLog,
  type AttendanceCorrection,
  type AttendanceRecord,
  type AttendanceSettings,
  type AttendanceStatus,
  type AttendanceWorkMode,
  type HrLeaveRequest,
  type PublicHoliday,
} from './types.ts';

// ---------------------------------------------------------------------------
// Time & working-day helpers (Nepal Time UTC+05:45)
// ---------------------------------------------------------------------------

/** Convert a UTC ISO timestamp to Nepal local minutes since midnight (0..1439). */
export function nepalMinutesOfDay(iso: string): number {
  const ms = new Date(iso).getTime() + NEPAL_OFFSET_MS;
  const d = new Date(ms);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/** Build a UTC ISO timestamp for a Nepal local YYYY-MM-DD + HH:MM. */
export function nepalLocalToIso(dateYmd: string, hhmm: string): string {
  const [y, m, d] = dateYmd.split('-').map(Number);
  const [h, min] = hhmm.split(':').map(Number);
  const utcMs = Date.UTC(y, m - 1, d, h, min, 0) - NEPAL_OFFSET_MS;
  return new Date(utcMs).toISOString();
}

/** Longest shift that may run past midnight; beyond it a check-out was forgotten or mistyped. */
const MAX_OVERNIGHT_MINUTES = 16 * 60;

const nepalDate = (iso: string) => new Date(new Date(iso).getTime() + NEPAL_OFFSET_MS).toISOString().slice(0, 10);

/** Minutes from check-in to check-out, where an earlier check-out time is the next morning. */
function shiftMinutes(checkIn: string, checkOut: string): number {
  const diff = hhmmToMinutes(checkOut) - hhmmToMinutes(checkIn);
  return diff < 0 ? diff + 1440 : diff;
}

function assertShiftLength(field: string, checkIn: string | null, checkOut: string | null): void {
  if (checkIn && checkOut && hhmmToMinutes(checkOut) < hhmmToMinutes(checkIn) && shiftMinutes(checkIn, checkOut) > MAX_OVERNIGHT_MINUTES) {
    throw invalid({ [field]: 'Check-out time must be after check-in time, or early the next morning for a late shift.' });
  }
}

function checkOutToIso(workDate: string, checkIn: string | null, checkOut: string | null): string | null {
  if (!checkOut) return null;
  if (!checkIn) return nepalLocalToIso(workDate, checkOut);
  return new Date(new Date(nepalLocalToIso(workDate, checkIn)).getTime() + shiftMinutes(checkIn, checkOut) * 60_000).toISOString();
}

export function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function dayOfWeek(dateYmd: string): number {
  const [y, m, d] = dateYmd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function eachDate(startYmd: string, endYmd: string): string[] {
  const out: string[] = [];
  const [sy, sm, sd] = startYmd.split('-').map(Number);
  const [ey, em, ed] = endYmd.split('-').map(Number);
  let cur = Date.UTC(sy, sm - 1, sd);
  const end = Date.UTC(ey, em - 1, ed);
  while (cur <= end && out.length < 400) {
    out.push(new Date(cur).toISOString().slice(0, 10));
    cur += 86_400_000;
  }
  return out;
}

export async function getAttendanceSettings(ctx: HrContext): Promise<AttendanceSettings> {
  const rows = await ctx.repo.list<AttendanceSettings>('hr_attendance_settings');
  const row = rows[0];
  if (!row) return { ...DEFAULT_ATTENDANCE_SETTINGS };
  return {
    ...DEFAULT_ATTENDANCE_SETTINGS,
    ...row,
    grace_minutes: Number(row.grace_minutes ?? 15),
    standard_hours: Number(row.standard_hours ?? 8),
    half_day_hours: Number(row.half_day_hours ?? 4),
    stipend_after_hours: Number(row.stipend_after_hours ?? DEFAULT_ATTENDANCE_SETTINGS.stipend_after_hours),
    weekend_days: Array.isArray(row.weekend_days) ? row.weekend_days.map(Number) : [6],
  };
}

export async function saveAttendanceSettings(ctx: HrContext, body: unknown): Promise<AttendanceSettings> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin, 'Only an HR administrator can change attendance settings.');
  const f = fields(body);
  const startTime = f.time('work_start_time', { required: true, label: 'Work start time' })!;
  const endTime = f.time('work_end_time', { required: true, label: 'Work end time' })!;
  const graceMinutes = f.number('grace_minutes', { int: true, min: 0, max: 120 }) ?? 15;
  const standardHours = f.number('standard_hours', { min: 1, max: 16 }) ?? 8;
  const halfDayHours = f.number('half_day_hours', { min: 1, max: 12 }) ?? 4;
  const overtimeEnabled = f.bool('overtime_enabled', true);
  const stipendAfterHours = f.number('stipend_after_hours', { min: 1, max: 16, label: 'Stipend hours' });
  f.done();

  if (hhmmToMinutes(endTime) <= hhmmToMinutes(startTime)) {
    throw invalid({ work_end_time: 'Work end time must be after start time.' });
  }
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const weekendDays = Array.isArray(raw.weekend_days)
    ? [...new Set(raw.weekend_days.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort()
    : [6];

  const existing = await ctx.repo.get<AttendanceSettings>('hr_attendance_settings', 'default');
  const patch = {
    work_start_time: startTime,
    work_end_time: endTime,
    grace_minutes: graceMinutes,
    standard_hours: standardHours,
    half_day_hours: halfDayHours,
    weekend_days: weekendDays,
    overtime_enabled: overtimeEnabled,
    stipend_after_hours: stipendAfterHours ?? existing?.stipend_after_hours ?? DEFAULT_ATTENDANCE_SETTINGS.stipend_after_hours,
    updated_at: ctx.iso(),
  };
  if (existing) {
    return ctx.repo.update<AttendanceSettings>('hr_attendance_settings', 'default', patch);
  }
  return ctx.repo.insert<AttendanceSettings>('hr_attendance_settings', { id: 'default', ...patch });
}

export async function listHolidays(ctx: HrContext, year?: number): Promise<PublicHoliday[]> {
  const rows = year
    ? await ctx.repo.list<PublicHoliday>('hr_public_holidays', { year })
    : await ctx.repo.list<PublicHoliday>('hr_public_holidays');
  return rows.sort((a, b) => a.holiday_date.localeCompare(b.holiday_date));
}

export async function saveHoliday(ctx: HrContext, body: unknown): Promise<PublicHoliday> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin, 'Only an HR administrator can manage public holidays.');
  const f = fields(body);
  const name = f.requiredText('name', 'Holiday name', 150);
  const holidayDate = f.date('holiday_date', { required: true, label: 'Holiday date' })!;
  const isOptional = f.bool('is_optional', false);
  const description = f.text('description', { max: 500 });
  f.done();

  const all = await ctx.repo.list<PublicHoliday>('hr_public_holidays');
  if (all.some((h) => h.holiday_date === holidayDate)) {
    throw conflict('A public holiday is already configured for that date.');
  }
  return ctx.repo.insert<PublicHoliday>('hr_public_holidays', {
    name,
    holiday_date: holidayDate,
    year: Number(holidayDate.slice(0, 4)),
    is_optional: isOptional,
    description,
    created_at: ctx.iso(),
  });
}

export async function deleteHoliday(ctx: HrContext, id: string): Promise<void> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin, 'Only an HR administrator can delete public holidays.');
  const cur = await ctx.repo.get<PublicHoliday>('hr_public_holidays', id);
  if (!cur) throw notFound('The public holiday');
  await ctx.repo.remove('hr_public_holidays', id);
}

/** Compute worked minutes, late/early/overtime, and status from timestamps + settings. */
export function computeAttendanceMetrics(
  checkInIso: string | null,
  checkOutIso: string | null,
  workMode: AttendanceWorkMode,
  settings: AttendanceSettings,
): {
  status: AttendanceStatus;
  worked_minutes: number;
  late_minutes: number;
  early_leave_minutes: number;
  overtime_minutes: number;
} {
  if (!checkInIso) {
    return { status: 'absent', worked_minutes: 0, late_minutes: 0, early_leave_minutes: 0, overtime_minutes: 0 };
  }
  const startMin = hhmmToMinutes(settings.work_start_time);
  const endMin = hhmmToMinutes(settings.work_end_time);
  const inMin = nepalMinutesOfDay(checkInIso);
  const lateMinutes = Math.max(0, inMin - (startMin + settings.grace_minutes));

  if (!checkOutIso) {
    return {
      status: workMode === 'remote' ? 'remote' : lateMinutes > 0 ? 'late' : 'incomplete',
      worked_minutes: 0,
      late_minutes: lateMinutes,
      early_leave_minutes: 0,
      overtime_minutes: 0,
    };
  }

  const diffMs = new Date(checkOutIso).getTime() - new Date(checkInIso).getTime();
  const workedMinutes = Math.max(0, Math.round(diffMs / 60_000));
  // A shift that ended the next morning did not end early.
  const outMin = nepalMinutesOfDay(checkOutIso) + (nepalDate(checkOutIso) > nepalDate(checkInIso) ? 1440 : 0);
  const earlyLeaveMinutes = Math.max(0, endMin - outMin);
  const standardMinutes = Math.round(settings.standard_hours * 60);
  const halfDayMinutes = Math.round(settings.half_day_hours * 60);
  const overtimeMinutes = settings.overtime_enabled ? Math.max(0, workedMinutes - standardMinutes) : 0;

  let status: AttendanceStatus = 'present';
  if (workedMinutes < halfDayMinutes) status = 'half_day';
  else if (workMode === 'remote') status = 'remote';
  else if (lateMinutes > 0) status = 'late';

  return {
    status,
    worked_minutes: workedMinutes,
    late_minutes: lateMinutes,
    early_leave_minutes: earlyLeaveMinutes,
    overtime_minutes: overtimeMinutes,
  };
}

// ---------------------------------------------------------------------------
// Portal Self Check-in & Check-out
// ---------------------------------------------------------------------------

export async function checkIn(ctx: HrContext, body: unknown): Promise<AttendanceRecord> {
  const profileId = ctx.actor.profile_id;
  if (!profileId) throw forbidden('Only active employees can check in.');

  const f = fields(body);
  const workMode = f.oneOf('work_mode', ATTENDANCE_MODES) ?? 'office';
  const notes = f.text('notes', { max: 500 });
  f.done();

  const today = ctx.today();
  const [[existing], settingsOn] = await Promise.all([
    ctx.repo.list<AttendanceRecord>('hr_attendance_records', { profile_id: profileId, work_date: today }),
    settingsByDate(ctx, profileId),
  ]);
  if (existing && existing.check_in_at) {
    throw conflict('You have already checked in today.');
  }

  const settings = settingsOn(today);
  const nowIso = ctx.iso();
  const metrics = computeAttendanceMetrics(nowIso, null, workMode, settings);

  if (existing) {
    return ctx.repo.update<AttendanceRecord>(
      'hr_attendance_records',
      existing.id,
      {
        check_in_at: nowIso,
        work_mode: workMode,
        ...metrics,
        source: 'portal_checkin',
        notes: notes ?? existing.notes,
        updated_by: profileId,
        updated_at: nowIso,
      },
      existing.version,
    );
  }

  return ctx.repo.insert<AttendanceRecord>('hr_attendance_records', {
    profile_id: profileId,
    work_date: today,
    check_in_at: nowIso,
    check_out_at: null,
    work_mode: workMode,
    ...metrics,
    source: 'portal_checkin',
    notes,
    created_by: profileId,
    updated_by: profileId,
    created_at: nowIso,
    updated_at: nowIso,
  });
}

/** Checked in, not out, and recent enough to be the same shift. */
function isOpenShift(r: AttendanceRecord, now: Date): boolean {
  return Boolean(r.check_in_at && !r.check_out_at && now.getTime() - new Date(r.check_in_at).getTime() <= MAX_OVERNIGHT_MINUTES * 60_000);
}

export async function checkOut(ctx: HrContext, body: unknown): Promise<AttendanceRecord> {
  const profileId = ctx.actor.profile_id;
  if (!profileId) throw forbidden('Only active employees can check out.');

  const f = fields(body);
  const notes = f.text('notes', { max: 500 });
  f.done();

  const today = ctx.today();
  const recordOf = async (workDate: string) =>
    (await ctx.repo.list<AttendanceRecord>('hr_attendance_records', { profile_id: profileId, work_date: workDate }))[0];
  const [todays, settingsOn] = await Promise.all([recordOf(today), settingsByDate(ctx, profileId)]);
  let existing = todays;
  if (!existing?.check_in_at) {
    // Past midnight: finish yesterday's shift if it is still open.
    const last = await recordOf(nepalDate(new Date(ctx.now().getTime() - 86_400_000).toISOString()));
    if (last && isOpenShift(last, ctx.now())) existing = last;
  }
  if (!existing || !existing.check_in_at) {
    throw conflict('You need to check in before checking out.');
  }
  if (existing.check_out_at) {
    throw conflict('You have already checked out today.');
  }

  const settings = settingsOn(existing.work_date);
  const nowIso = ctx.iso();
  if (new Date(nowIso).getTime() < new Date(existing.check_in_at).getTime()) {
    throw conflict('Check-out time cannot be earlier than check-in time.');
  }
  const metrics = computeAttendanceMetrics(existing.check_in_at, nowIso, existing.work_mode, settings);

  return ctx.repo.update<AttendanceRecord>(
    'hr_attendance_records',
    existing.id,
    {
      check_out_at: nowIso,
      ...metrics,
      notes: notes ?? existing.notes,
      updated_by: profileId,
      updated_at: nowIso,
    },
    existing.version,
  );
}

// ---------------------------------------------------------------------------
// Dashboard, Records & Monthly Reports
// ---------------------------------------------------------------------------

export interface AttendanceDashboard {
  date: string;
  is_weekend: boolean;
  holiday: PublicHoliday | null;
  counts: {
    total_active: number;
    present: number;
    late: number;
    remote: number;
    on_leave: number;
    incomplete: number;
    absent: number;
  };
  rows: Array<{
    profile_id: string;
    full_name: string;
    email: string;
    department_code: string;
    job_title: string | null;
    record: AttendanceRecord | null;
    effective_status: AttendanceStatus | 'weekend' | 'holiday';
    on_approved_leave: boolean;
  }>;
  settings: AttendanceSettings;
}

export async function attendanceDashboard(ctx: HrContext, date?: string): Promise<AttendanceDashboard> {
  const roles = await ctx.roles();
  const targetDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : ctx.today();
  const [settings, holidays, records, leaves, dir] = await Promise.all([
    getAttendanceSettings(ctx),
    listHolidays(ctx, Number(targetDate.slice(0, 4))),
    ctx.repo.list<AttendanceRecord>('hr_attendance_records', { work_date: targetDate }),
    ctx.repo.list<HrLeaveRequest>('leave_requests', { status: 'approved' }),
    ctx.directory(),
  ]);

  const myReports = ctx.actor.profile_id ? new Set(await directReportIds(ctx, ctx.actor.profile_id)) : new Set<string>();
  const isHr = roles.isHrAdmin || roles.isRecruiter || roles.isAdmin || roles.isFinalApprover;
  const activeStaff = dir
    .filter((p) => p.status === 'active')
    .filter((p) => isHr || p.id === ctx.actor.profile_id || myReports.has(p.id))
    .sort((a, b) => a.full_name.localeCompare(b.full_name));

  const isWeekend = settings.weekend_days.includes(dayOfWeek(targetDate));
  const holiday = holidays.find((h) => h.holiday_date === targetDate && !h.is_optional) ?? null;
  const recByProfile = new Map(records.map((r) => [r.profile_id, r]));
  const onLeaveIds = new Set(
    leaves.filter((l) => l.start_date <= targetDate && l.end_date >= targetDate).map((l) => l.user_id),
  );

  const counts = { total_active: activeStaff.length, present: 0, late: 0, remote: 0, on_leave: 0, incomplete: 0, absent: 0 };

  const rows = activeStaff.map((p) => {
    const rec = recByProfile.get(p.id) ?? null;
    const onApprovedLeave = onLeaveIds.has(p.id);
    let effective: AttendanceStatus | 'weekend' | 'holiday';
    if (rec && rec.check_in_at) {
      effective = rec.status;
      if (rec.status === 'remote') counts.remote += 1;
      else if (rec.status === 'late') counts.late += 1;
      else if (rec.status === 'incomplete') counts.incomplete += 1;
      else counts.present += 1;
    } else if (onApprovedLeave || rec?.status === 'on_leave') {
      effective = 'on_leave';
      counts.on_leave += 1;
    } else if (holiday) {
      effective = 'holiday';
    } else if (isWeekend) {
      effective = 'weekend';
    } else {
      // No valid check-in source -> absent (never fabricated as present!)
      effective = 'absent';
      counts.absent += 1;
    }
    return {
      profile_id: p.id,
      full_name: p.full_name,
      email: p.email,
      department_code: p.department_code,
      job_title: p.job_title,
      record: rec,
      effective_status: effective,
      on_approved_leave: onApprovedLeave,
    };
  });

  return { date: targetDate, is_weekend: isWeekend, holiday, counts, rows, settings };
}

export async function listAttendanceRecords(
  ctx: HrContext,
  query: { profile_id?: string; from?: string; to?: string; mine?: boolean } = {},
): Promise<{ records: AttendanceRecord[]; today: AttendanceRecord | null; open_shift: AttendanceRecord | null; settings: AttendanceSettings }> {
  let targetProfileId = query.mine ? ctx.actor.profile_id ?? undefined : query.profile_id;
  // Everyone may read their own records, so the roles only matter for someone else's.
  const roles = targetProfileId && targetProfileId === ctx.actor.profile_id ? null : await ctx.roles();
  const isHr = Boolean(roles && (roles.isHrAdmin || roles.isRecruiter || roles.isAdmin || roles.isFinance));

  if (targetProfileId && targetProfileId !== ctx.actor.profile_id && !isHr) {
    const mgr = await isManagerOf(ctx, targetProfileId);
    if (!mgr) throw forbidden('You can only view attendance for yourself or your direct reports.');
  }
  if (!targetProfileId && !isHr) {
    targetProfileId = ctx.actor.profile_id ?? undefined;
  }

  const me = ctx.actor.profile_id;
  const [all, own, settings] = await Promise.all([
    ctx.repo.list<AttendanceRecord>('hr_attendance_records', targetProfileId ? { profile_id: targetProfileId } : undefined),
    me && me !== targetProfileId ? ctx.repo.list<AttendanceRecord>('hr_attendance_records', { profile_id: me }) : null,
    // The caller's own shift today (HR's list of everyone shows the company default).
    targetProfileId && targetProfileId === me
      ? settingsByDate(ctx, targetProfileId).then((on) => on(ctx.today()))
      : getAttendanceSettings(ctx),
  ]);

  const filtered = all
    .filter((r) => (!query.from || r.work_date >= query.from) && (!query.to || r.work_date <= query.to))
    .sort((a, b) => b.work_date.localeCompare(a.work_date));

  const mine = me ? own ?? all : [];
  const todayRec = mine.find((r) => r.work_date === ctx.today()) ?? null;
  // Yesterday's shift, when it ran past midnight and can still be checked out.
  const yesterday = nepalDate(new Date(ctx.now().getTime() - 86_400_000).toISOString());
  const lastRec = todayRec?.check_in_at ? undefined : mine.find((r) => r.work_date === yesterday);

  return { records: filtered, today: todayRec, open_shift: lastRec && isOpenShift(lastRec, ctx.now()) ? lastRec : null, settings };
}

export interface MonthlyAttendanceSummaryRow {
  profile_id: string;
  full_name: string;
  department_code: string;
  working_days: number;
  present_days: number;
  late_days: number;
  remote_days: number;
  half_days: number;
  incomplete_days: number;
  paid_leave_days: number;
  unpaid_leave_days: number;
  absent_days: number;
  worked_hours: number;
  overtime_hours: number;
}

/**
 * Computes authoritative monthly attendance + approved leave summary for payroll
 * and HR monthly reports. Approved leave is NEVER double-counted as absence.
 * Does not check the caller: API routes must use visibleMonthlySummary.
 */
export async function monthlyAttendanceSummary(
  ctx: HrContext,
  year: number,
  month: number,
  profileId?: string,
): Promise<{ year: number; month: number; period_start: string; period_end: string; working_days: number; rows: MonthlyAttendanceSummaryRow[] }> {
  const mm = String(month).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const periodStart = `${year}-${mm}-01`;
  const periodEnd = `${year}-${mm}-${String(lastDay).padStart(2, '0')}`;

  const [settings, holidays, records, leaveTypes, leaveReqs, dir] = await Promise.all([
    getAttendanceSettings(ctx),
    listHolidays(ctx, year),
    ctx.repo.list<AttendanceRecord>('hr_attendance_records'),
    ctx.repo.list<{ id: string; is_paid: boolean; code: string }>('leave_types'),
    ctx.repo.list<HrLeaveRequest>('leave_requests', { status: 'approved' }),
    ctx.directory(),
  ]);

  const holidayDates = new Set(holidays.filter((h) => !h.is_optional).map((h) => h.holiday_date));
  const dates = eachDate(periodStart, periodEnd);
  const workingDates = dates.filter((d) => !settings.weekend_days.includes(dayOfWeek(d)) && !holidayDates.has(d));
  const today = ctx.today();
  const elapsedWorkingDates = workingDates.filter((d) => d <= today);

  const paidByTypeId = new Map(leaveTypes.map((lt) => [lt.id, lt.is_paid !== false && lt.code !== 'unpaid']));
  const targets = dir.filter((p) => p.status === 'active' && (!profileId || p.id === profileId));

  const rows: MonthlyAttendanceSummaryRow[] = targets.map((p) => {
    const pRecs = new Map(
      records.filter((r) => r.profile_id === p.id && r.work_date >= periodStart && r.work_date <= periodEnd).map((r) => [r.work_date, r]),
    );
    const pLeaves = leaveReqs.filter((l) => l.user_id === p.id && l.end_date >= periodStart && l.start_date <= periodEnd);

    let presentDays = 0;
    let lateDays = 0;
    let remoteDays = 0;
    let halfDays = 0;
    let incompleteDays = 0;
    let paidLeaveDays = 0;
    let unpaidLeaveDays = 0;
    let absentDays = 0;
    let workedMinutes = 0;
    let overtimeMinutes = 0;

    for (const d of workingDates) {
      const rec = pRecs.get(d);
      const leave = pLeaves.find((l) => l.start_date <= d && l.end_date >= d);
      if (rec && rec.check_in_at) {
        workedMinutes += Number(rec.worked_minutes || 0);
        overtimeMinutes += Number(rec.overtime_minutes || 0);
        if (rec.status === 'half_day') {
          halfDays += 1;
          presentDays += 0.5;
        } else {
          presentDays += 1;
          if (rec.status === 'late') lateDays += 1;
          if (rec.status === 'remote') remoteDays += 1;
          if (rec.status === 'incomplete') incompleteDays += 1;
        }
      } else if (leave) {
        // Connected leave: counted as paid or unpaid leave, NEVER also as absent
        if (paidByTypeId.get(leave.leave_type_id) !== false) paidLeaveDays += 1;
        else unpaidLeaveDays += 1;
      } else if (rec?.status === 'on_leave') {
        paidLeaveDays += 1;
      } else if (elapsedWorkingDates.includes(d)) {
        // Only past/today working days without check-in or leave count as absent
        if (!p.joined_on || d >= p.joined_on) {
          absentDays += 1;
        }
      }
    }

    return {
      profile_id: p.id,
      full_name: p.full_name,
      department_code: p.department_code,
      working_days: workingDates.length,
      present_days: presentDays,
      late_days: lateDays,
      remote_days: remoteDays,
      half_days: halfDays,
      incomplete_days: incompleteDays,
      paid_leave_days: paidLeaveDays,
      unpaid_leave_days: unpaidLeaveDays,
      absent_days: absentDays,
      worked_hours: Math.round((workedMinutes / 60) * 100) / 100,
      overtime_hours: Math.round((overtimeMinutes / 60) * 100) / 100,
    };
  });

  return { year, month, period_start: periodStart, period_end: periodEnd, working_days: workingDates.length, rows };
}

/** The monthly summary limited to the people the caller may see. */
export async function visibleMonthlySummary(
  ctx: HrContext,
  year: number,
  month: number,
  profileId?: string,
): ReturnType<typeof monthlyAttendanceSummary> {
  const roles = await ctx.roles();
  const me = ctx.actor.profile_id;
  const seesAll = roles.isHrAdmin || roles.isRecruiter || roles.isAdmin || roles.isFinance || roles.isFinalApprover;
  if (!seesAll && profileId && profileId !== me && !(await isManagerOf(ctx, profileId))) {
    throw forbidden('You can only view attendance for yourself or your direct reports.');
  }

  const summary = await monthlyAttendanceSummary(ctx, year, month, profileId);
  if (seesAll || profileId) return summary;
  const visible = new Set(me ? [me, ...(await directReportIds(ctx, me))] : []);
  return { ...summary, rows: summary.rows.filter((r) => visible.has(r.profile_id)) };
}

// ---------------------------------------------------------------------------
// Manual Attendance Entry (HR Admin only + Mandatory Audit Log)
// ---------------------------------------------------------------------------

export async function manualAttendanceEntry(ctx: HrContext, body: unknown): Promise<AttendanceRecord> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin, 'Only an HR administrator can enter or edit attendance manually.');

  const f = fields(body);
  const profileId = f.requiredText('profile_id', 'Employee', 64);
  const workDate = f.date('work_date', { required: true, label: 'Work date' })!;
  const checkInTime = f.time('check_in_time', { label: 'Check-in time' });
  const checkOutTime = f.time('check_out_time', { label: 'Check-out time' });
  const workMode = f.oneOf('work_mode', ATTENDANCE_MODES) ?? 'office';
  const explicitStatus = f.oneOf('status', ATTENDANCE_STATUSES);
  const reason = f.requiredText('reason', 'Audit reason', 500);
  const notes = f.text('notes', { max: 500 });
  f.done();

  await ctx.activeProfile(profileId, 'Employee');
  assertShiftLength('check_out_time', checkInTime, checkOutTime);

  const settings = (await settingsByDate(ctx, profileId))(workDate);
  const checkInIso = checkInTime ? nepalLocalToIso(workDate, checkInTime) : null;
  const checkOutIso = checkOutToIso(workDate, checkInTime, checkOutTime);
  const metrics = computeAttendanceMetrics(checkInIso, checkOutIso, workMode, settings);
  const finalStatus: AttendanceStatus = explicitStatus ?? metrics.status;

  const existing = (await ctx.repo.list<AttendanceRecord>('hr_attendance_records', { profile_id: profileId, work_date: workDate }))[0] ?? null;
  const nowIso = ctx.iso();

  let saved: AttendanceRecord;
  if (existing) {
    saved = await ctx.repo.update<AttendanceRecord>(
      'hr_attendance_records',
      existing.id,
      {
        check_in_at: checkInIso,
        check_out_at: checkOutIso,
        work_mode: workMode,
        status: finalStatus,
        worked_minutes: metrics.worked_minutes,
        late_minutes: metrics.late_minutes,
        early_leave_minutes: metrics.early_leave_minutes,
        overtime_minutes: metrics.overtime_minutes,
        source: 'manual_hr',
        notes: notes ?? existing.notes,
        updated_by: ctx.actor.profile_id,
        updated_at: nowIso,
      },
      existing.version,
    );
  } else {
    saved = await ctx.repo.insert<AttendanceRecord>('hr_attendance_records', {
      profile_id: profileId,
      work_date: workDate,
      check_in_at: checkInIso,
      check_out_at: checkOutIso,
      work_mode: workMode,
      status: finalStatus,
      worked_minutes: metrics.worked_minutes,
      late_minutes: metrics.late_minutes,
      early_leave_minutes: metrics.early_leave_minutes,
      overtime_minutes: metrics.overtime_minutes,
      source: 'manual_hr',
      notes,
      created_by: ctx.actor.profile_id,
      updated_by: ctx.actor.profile_id,
      created_at: nowIso,
      updated_at: nowIso,
    });
  }

  await ctx.repo.insert<AttendanceAuditLog>('hr_attendance_audit_log', {
    profile_id: profileId,
    work_date: workDate,
    action: existing ? 'manual_update' : 'manual_entry',
    actor_id: ctx.actor.profile_id,
    actor_email: ctx.actor.email,
    reason,
    before_data: existing ? { status: existing.status, check_in_at: existing.check_in_at, check_out_at: existing.check_out_at, source: existing.source } : null,
    after_data: { status: saved.status, check_in_at: saved.check_in_at, check_out_at: saved.check_out_at, source: saved.source },
    created_at: nowIso,
  });
  await logEmployeeHistory(ctx, profileId, 'attendance', `Manual attendance ${existing ? 'updated' : 'recorded'} for ${workDate} (${finalStatus})`, { reason });
  return saved;
}

// ---------------------------------------------------------------------------
// Attendance Correction Requests (Employee -> Manager -> HR Verification)
// ---------------------------------------------------------------------------

export async function listCorrections(ctx: HrContext, query: { status?: string; mine?: boolean } = {}): Promise<Array<AttendanceCorrection & { employee_name: string; manager_name: string | null }>> {
  const roles = await ctx.roles();
  const isHr = roles.isHrAdmin || roles.isRecruiter || roles.isAdmin;
  const dir = await ctx.directory();
  const nameById = new Map(dir.map((p) => [p.id, p.full_name]));
  const myReports = ctx.actor.profile_id ? new Set(await directReportIds(ctx, ctx.actor.profile_id)) : new Set<string>();

  let rows = await ctx.repo.list<AttendanceCorrection>('hr_attendance_corrections');
  if (query.mine) {
    rows = rows.filter((r) => r.profile_id === ctx.actor.profile_id);
  } else if (!isHr) {
    rows = rows.filter((r) => r.profile_id === ctx.actor.profile_id || r.manager_id === ctx.actor.profile_id || myReports.has(r.profile_id));
  }
  if (query.status) rows = rows.filter((r) => r.status === query.status);

  return rows
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((r) => ({
      ...r,
      employee_name: nameById.get(r.profile_id) ?? 'Unknown',
      manager_name: r.manager_id ? nameById.get(r.manager_id) ?? null : null,
    }));
}

export async function submitCorrection(ctx: HrContext, body: unknown): Promise<AttendanceCorrection> {
  const profileId = ctx.actor.profile_id;
  if (!profileId) throw forbidden('Only active employees can submit attendance corrections.');

  const f = fields(body);
  const workDate = f.date('work_date', { required: true, label: 'Work date' })!;
  const reqIn = f.time('requested_check_in', { required: true, label: 'Check-in time' })!;
  const reqOut = f.time('requested_check_out', { label: 'Check-out time' });
  const reqMode = f.oneOf('requested_work_mode', ATTENDANCE_MODES) ?? 'office';
  const reason = f.requiredText('reason', 'Reason', 1000);
  f.done();

  if (workDate > ctx.today()) throw invalid({ work_date: 'Cannot request a correction for a future date.' });
  assertShiftLength('requested_check_out', reqIn, reqOut);

  const me = await ctx.profile(profileId);
  const managerId = me?.manager_id ?? null;
  const initialStatus = managerId ? 'pending_manager' : 'pending_hr';
  const nowIso = ctx.iso();

  const row = await ctx.repo.insert<AttendanceCorrection>('hr_attendance_corrections', {
    profile_id: profileId,
    work_date: workDate,
    requested_check_in: reqIn,
    requested_check_out: reqOut,
    requested_work_mode: reqMode,
    reason,
    status: initialStatus,
    manager_id: managerId,
    manager_note: null,
    manager_decided_at: null,
    hr_id: null,
    hr_note: null,
    hr_decided_at: null,
    created_at: nowIso,
    updated_at: nowIso,
  });

  if (managerId) {
    await ctx.notify([managerId], 'hr.attendance.correction', `Attendance correction: ${me?.full_name ?? ctx.actor.email}`, `${workDate} (${reqIn}–${reqOut ?? '?'})`, '/hr/attendance');
  } else {
    await ctx.notify(await ctx.hrTeamIds(), 'hr.attendance.correction', `Attendance correction: ${me?.full_name ?? ctx.actor.email}`, `${workDate}`, '/hr/attendance');
  }
  return row;
}

export async function decideCorrection(ctx: HrContext, id: string, body: unknown): Promise<AttendanceCorrection> {
  const cor = await ctx.repo.get<AttendanceCorrection>('hr_attendance_corrections', id);
  if (!cor) throw notFound('The correction request');
  if (cor.status !== 'pending_manager' && cor.status !== 'pending_hr') {
    throw conflict('This correction request has already been decided.');
  }

  const f = fields(body);
  const decision = f.oneOf('decision', ['approve', 'reject'] as const, { required: true, label: 'Decision' })!;
  const note = f.text('note', { max: 500 });
  f.done();

  const roles = await ctx.roles();
  const isMgr = cor.manager_id === ctx.actor.profile_id || (await isManagerOf(ctx, cor.profile_id));
  const nowIso = ctx.iso();

  if (cor.profile_id === ctx.actor.profile_id && !roles.isAdmin) {
    throw forbidden('You cannot approve your own attendance correction.');
  }

  // Stage 1: Reporting Manager review (HR Admin can also act directly if needed)
  if (cor.status === 'pending_manager' && !roles.isHrAdmin) {
    ensure(isMgr, 'Only the reporting manager or HR administrator can review this correction.');
    if (decision === 'reject') {
      const updated = await ctx.repo.update<AttendanceCorrection>(
        'hr_attendance_corrections',
        id,
        { status: 'rejected', manager_note: note, manager_decided_at: nowIso, updated_at: nowIso },
        cor.version,
      );
      await ctx.notify([cor.profile_id], 'hr.attendance.correction', 'Attendance correction rejected', `${cor.work_date}${note ? ` — ${note}` : ''}`, '/me/attendance');
      return updated;
    }
    const updated = await ctx.repo.update<AttendanceCorrection>(
      'hr_attendance_corrections',
      id,
      { status: 'pending_hr', manager_note: note, manager_decided_at: nowIso, updated_at: nowIso },
      cor.version,
    );
    await ctx.notify(await ctx.hrTeamIds(), 'hr.attendance.correction', 'Attendance correction awaiting HR verification', `${cor.work_date}`, '/hr/attendance');
    return updated;
  }

  // Stage 2: HR verification & applying attendance update
  ensure(roles.isHrAdmin, 'Only an HR administrator can finalize attendance corrections.');
  if (decision === 'reject') {
    const updated = await ctx.repo.update<AttendanceCorrection>(
      'hr_attendance_corrections',
      id,
      { status: 'rejected', hr_id: ctx.actor.profile_id, hr_note: note, hr_decided_at: nowIso, updated_at: nowIso },
      cor.version,
    );
    await ctx.notify([cor.profile_id], 'hr.attendance.correction', 'Attendance correction rejected by HR', `${cor.work_date}${note ? ` — ${note}` : ''}`, '/me/attendance');
    return updated;
  }

  // Apply approved correction to hr_attendance_records + audit log
  const settings = (await settingsByDate(ctx, cor.profile_id))(cor.work_date);
  const checkInIso = cor.requested_check_in ? nepalLocalToIso(cor.work_date, cor.requested_check_in) : null;
  const checkOutIso = checkOutToIso(cor.work_date, cor.requested_check_in, cor.requested_check_out);
  const metrics = computeAttendanceMetrics(checkInIso, checkOutIso, cor.requested_work_mode, settings);

  const existing = (await ctx.repo.list<AttendanceRecord>('hr_attendance_records', { profile_id: cor.profile_id, work_date: cor.work_date }))[0] ?? null;
  let savedRec: AttendanceRecord;
  if (existing) {
    savedRec = await ctx.repo.update<AttendanceRecord>(
      'hr_attendance_records',
      existing.id,
      {
        check_in_at: checkInIso,
        check_out_at: checkOutIso,
        work_mode: cor.requested_work_mode,
        ...metrics,
        source: 'correction_approved',
        notes: `Correction approved: ${cor.reason}`,
        updated_by: ctx.actor.profile_id,
        updated_at: nowIso,
      },
      existing.version,
    );
  } else {
    savedRec = await ctx.repo.insert<AttendanceRecord>('hr_attendance_records', {
      profile_id: cor.profile_id,
      work_date: cor.work_date,
      check_in_at: checkInIso,
      check_out_at: checkOutIso,
      work_mode: cor.requested_work_mode,
      ...metrics,
      source: 'correction_approved',
      notes: `Correction approved: ${cor.reason}`,
      created_by: ctx.actor.profile_id,
      updated_by: ctx.actor.profile_id,
      created_at: nowIso,
      updated_at: nowIso,
    });
  }

  await ctx.repo.insert<AttendanceAuditLog>('hr_attendance_audit_log', {
    profile_id: cor.profile_id,
    work_date: cor.work_date,
    action: 'correction_approved',
    actor_id: ctx.actor.profile_id,
    actor_email: ctx.actor.email,
    reason: `Approved employee correction: ${cor.reason}${note ? ` (${note})` : ''}`,
    before_data: existing ? { status: existing.status, check_in_at: existing.check_in_at, check_out_at: existing.check_out_at } : null,
    after_data: { status: savedRec.status, check_in_at: savedRec.check_in_at, check_out_at: savedRec.check_out_at },
    created_at: nowIso,
  });

  const updated = await ctx.repo.update<AttendanceCorrection>(
    'hr_attendance_corrections',
    id,
    { status: 'approved', hr_id: ctx.actor.profile_id, hr_note: note, hr_decided_at: nowIso, updated_at: nowIso },
    cor.version,
  );
  await ctx.notify([cor.profile_id], 'hr.attendance.correction', 'Attendance correction approved', `${cor.work_date} updated`, '/me/attendance');
  return updated;
}

export async function listAttendanceAudit(ctx: HrContext, profileId?: string): Promise<AttendanceAuditLog[]> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin || roles.isAdmin, 'Only an HR administrator can view the attendance audit log.');
  const rows = profileId
    ? await ctx.repo.list<AttendanceAuditLog>('hr_attendance_audit_log', { profile_id: profileId })
    : await ctx.repo.list<AttendanceAuditLog>('hr_attendance_audit_log');
  return rows.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 200);
}
