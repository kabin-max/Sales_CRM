/**
 * HRMS — working time per department, set by its team lead (or an admin).
 *
 * A change applies from the day it is saved: days already worked keep the
 * hours and overtime limit they were worked under, so nobody can change past
 * pay. Departments without their own working time use HR's company default.
 */
import { getAttendanceSettings, hhmmToMinutes } from './attendance.ts';
import type { HrContext } from './context.ts';
import { ensure, normalizeDept } from './policy.ts';
import { fields } from './validate.ts';
import { invalid, type AttendanceSettings, type DepartmentWorkingTime } from './types.ts';

const DEPARTMENTS = ['sales', 'marketing', 'hr', 'finance', 'support'] as const;

function applyTo(base: AttendanceSettings, own: DepartmentWorkingTime | undefined): AttendanceSettings {
  if (!own) return base;
  const shiftHours = (hhmmToMinutes(own.work_end_time) - hhmmToMinutes(own.work_start_time)) / 60;
  return {
    ...base,
    work_start_time: own.work_start_time,
    work_end_time: own.work_end_time,
    standard_hours: shiftHours,
    // A short shift worked in full is not a half day.
    half_day_hours: Math.min(base.half_day_hours, shiftHours / 2),
    stipend_after_hours: Number(own.stipend_after_hours),
  };
}

const inForce = (rows: DepartmentWorkingTime[], date: string) =>
  rows.filter((r) => r.effective_from <= date).sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0];

/** The attendance settings that apply to one employee, for any date. */
export async function settingsByDate(ctx: HrContext, profileId: string): Promise<(date: string) => AttendanceSettings> {
  const [base, profile, all] = await Promise.all([
    getAttendanceSettings(ctx),
    ctx.profile(profileId),
    ctx.repo.list<DepartmentWorkingTime>('hr_department_working_time'),
  ]);
  const dept = normalizeDept(profile?.department_code);
  const rows = all.filter((r) => r.department_code === dept);
  return (date) => applyTo(base, inForce(rows, date));
}

export interface WorkingTimeView {
  department_code: string;
  work_start_time: string;
  work_end_time: string;
  stipend_after_hours: number;
  /** Since when; null while the company default applies. */
  effective_from: string | null;
  updated_by_name: string | null;
}

async function requireDepartment(ctx: HrContext, value: string | undefined): Promise<string> {
  const dept = normalizeDept(value ?? ctx.actor.department_code);
  if (!DEPARTMENTS.includes(dept as (typeof DEPARTMENTS)[number])) throw invalid({ department_code: 'Choose a department.' });
  const roles = await ctx.roles();
  const leads = ctx.actor.org_role === 'team_lead' && normalizeDept(ctx.actor.department_code) === dept;
  ensure(roles.isAdmin || leads, 'Only the department’s team lead can manage its working time.');
  return dept;
}

export async function getWorkingTime(ctx: HrContext, department?: string): Promise<WorkingTimeView> {
  const dept = await requireDepartment(ctx, department);
  const own = inForce(await ctx.repo.list<DepartmentWorkingTime>('hr_department_working_time', { department_code: dept }), ctx.today());
  const s = applyTo(await getAttendanceSettings(ctx), own);
  return {
    department_code: dept,
    work_start_time: s.work_start_time,
    work_end_time: s.work_end_time,
    stipend_after_hours: s.stipend_after_hours,
    effective_from: own?.effective_from ?? null,
    updated_by_name: (await ctx.profile(own?.updated_by))?.full_name ?? null,
  };
}

export async function saveWorkingTime(ctx: HrContext, body: unknown): Promise<WorkingTimeView> {
  const f = fields(body);
  const department = f.text('department_code', { max: 40 });
  const start = f.time('work_start_time', { required: true, label: 'Start time' });
  const end = f.time('work_end_time', { required: true, label: 'End time' });
  const limit = f.number('stipend_after_hours', { required: true, min: 1, max: 16, label: 'Overtime limit' });
  if (start && end && hhmmToMinutes(end) <= hhmmToMinutes(start)) f.addError('work_end_time', 'End time must be after the start time.');
  f.done();
  const dept = await requireDepartment(ctx, department ?? undefined);

  const today = ctx.today();
  const patch = { work_start_time: start, work_end_time: end, stipend_after_hours: limit, updated_by: ctx.actor.profile_id, updated_at: ctx.iso() };
  const sameDay = (await ctx.repo.list<DepartmentWorkingTime>('hr_department_working_time', { department_code: dept, effective_from: today }))[0];
  if (sameDay) await ctx.repo.update('hr_department_working_time', sameDay.id, patch);
  else await ctx.repo.insert('hr_department_working_time', { department_code: dept, effective_from: today, ...patch });

  const staff = (await ctx.directory()).filter((p) => p.status === 'active' && normalizeDept(p.department_code) === dept).map((p) => p.id);
  const summary = `${start}–${end}, overtime after ${limit}h a day, from ${today}`;
  await ctx.notify(staff.filter((id) => id !== ctx.actor.profile_id), 'hr.working_time', 'Your working time has changed', summary, '/me/attendance');
  // HR sees every change: the limit decides what overtime costs.
  await ctx.notify((await ctx.hrTeamIds()).filter((id) => id !== ctx.actor.profile_id && !staff.includes(id)), 'hr.working_time', `Working time changed: ${dept}`, summary, '/hr/attendance');
  return getWorkingTime(ctx, dept);
}
