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
