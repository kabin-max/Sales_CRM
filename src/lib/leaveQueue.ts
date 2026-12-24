/**
 * One leave queue for every screen.
 *
 * Leave is handled by the HR module when it is on. Requests made before that
 * are still in the CRM's own store, so both are read here and a decision goes
 * back to the store the request came from.
 */
import { crmStore } from './crmStore';
import { hrApi } from './hrms/api';
import { hrmsAvailable } from './hrms/availability';
import { departmentDisplayName, normalizeDepartmentCode } from './rbac';
import type { LeaveRequestStatus, WorkspaceLeaveRequest } from '../types/crm';

const LEAVE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseUtcDateMs(dateYmd: string): number | null {
  if (!LEAVE_DATE_RE.test(dateYmd)) return null;
  const [y, m, d] = dateYmd.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d);
  return Number.isNaN(ms) ? null : ms;
}

export function isWorkingLeaveDate(
  dateYmd: string,
  weekendDays: readonly number[] = [6],
  holidaySet: ReadonlySet<string> = new Set(),
): boolean {
  const ms = parseUtcDateMs(dateYmd);
  if (ms === null) return false;
  return !weekendDays.includes(new Date(ms).getUTCDay()) && !holidaySet.has(dateYmd);
}

export function nextWorkingLeaveDate(
  dateYmd: string,
  weekendDays: readonly number[] = [6],
  holidaySet: ReadonlySet<string> = new Set(),
): string {
  const startMs = parseUtcDateMs(dateYmd);
  if (startMs === null) return dateYmd;
  if (isWorkingLeaveDate(dateYmd, weekendDays, holidaySet)) return dateYmd;
  for (let i = 1; i <= 30; i += 1) {
    const candidate = new Date(startMs + i * 86_400_000).toISOString().slice(0, 10);
    if (isWorkingLeaveDate(candidate, weekendDays, holidaySet)) return candidate;
  }
  return dateYmd;
}

export function scheduleLeaveEndDate(
  startDate: string,
  days: number,
  weekendDays: readonly number[] = [6],
  holidaySet: ReadonlySet<string> = new Set(),
): string | null {
  const startMs = parseUtcDateMs(startDate);
  if (startMs === null || !Number.isInteger(days) || days < 1 || days > 365) return null;
  if (!isWorkingLeaveDate(startDate, weekendDays, holidaySet)) return null;
  let cur = startMs;
  let counted = 0;
  for (let i = 0; i < 1500; i += 1) {
    const ymd = new Date(cur).toISOString().slice(0, 10);
    if (!weekendDays.includes(new Date(cur).getUTCDay()) && !holidaySet.has(ymd)) {
      counted += 1;
      if (counted === days) return ymd;
    }
    cur += 86_400_000;
  }
  return null;
}

/** Requests still in the CRM's own store. */
export async function loadEarlierLeave(): Promise<WorkspaceLeaveRequest[]> {
  return crmStore.getWorkspaceLeaveRequests();
}

export async function loadLeaveQueue(): Promise<WorkspaceLeaveRequest[]> {
  if (!hrmsAvailable()) return loadEarlierLeave();
  const [earlier, current] = await Promise.all([loadEarlierLeave(), hrApi.leaveRequests()]);
  const mapped = current.map((r): WorkspaceLeaveRequest => {
    const deptCode = normalizeDepartmentCode(r.department_code);
    return {
      id: r.id,
      userId: r.user_id,
      employee: r.employee_name,
      dept: departmentDisplayName(deptCode),
      deptCode,
      type: r.leave_type_name,
      dates: r.start_date === r.end_date ? r.start_date : `${r.start_date} – ${r.end_date}`,
      startDate: r.start_date,
      endDate: r.end_date,
      days: r.effective_days,
      reason: r.reason ?? '',
      status: r.status as LeaveRequestStatus,
      createdAt: r.created_at,
      decidedBy: r.approver_id ?? null,
      decidedAt: null,
    };
  });
  return [...mapped, ...earlier].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function decideLeaveRequest(id: string, status: 'approved' | 'rejected'): Promise<void> {
  const isEarlier = !hrmsAvailable() || (await loadEarlierLeave()).some((r) => r.id === id);
  if (isEarlier) await crmStore.decideWorkspaceLeaveRequest(id, status);
  else await hrApi.decideLeave(id, { decision: status === 'approved' ? 'approve' : 'reject' });
}
