import type { AdminRecord } from './types';
import { dateColumn, ownerColumn, personColumn, statusColumn } from './columnBuilders';
import { createModuleConfig, ownerOptionsFor, buildOwnerMap } from './moduleFactory';
import { ownerFields } from './records';

export const workspaceDailyLogsConfig = createModuleConfig({
  id: 'workspace-daily-logs',
  title: 'All Daily Logs',
  description: "All employees' daily progress logs.",
  route: '/admin/workspace/daily-logs',
  label: 'daily logs',
  columns: [
    personColumn('employee', 'Employee',
      (row) => row.ownerName,
      (row) => {
        const log = row.raw as { calls_count?: number; meetings_count?: number };
        return `${log.calls_count ?? 0} calls · ${log.meetings_count ?? 0} meetings`;
      }),
    ownerColumn(),
    statusColumn('Submitted'),
    dateColumn('Log Date'),
  ],
  statusOptions: [
    { value: 'all', label: 'All statuses' },
    { value: 'submitted', label: 'Submitted' },
    { value: 'draft', label: 'Draft' },
  ],
  searchPlaceholder: 'Search employee, notes, blockers…',
  loadRows: async () => {
    const [{ crmStore }, map] = await Promise.all([
      import('@/lib/crmStore'),
      buildOwnerMap(),
    ]);
    const logs = await crmStore.getAdminDailyProgressLogs();
    return logs.map((log) => ({
      id: log.id,
      raw: log,
      ...ownerFields(map.get(log.user_id)),
      status: log.submitted_at ? 'submitted' : 'draft',
      source: 'daily_log',
      date: log.log_date || log.created_at || '',
      searchText: [log.summary_note, log.highlights, log.blockers, log.priorities].join(' '),
    }));
  },
});

export const workspaceLeaveConfig = createModuleConfig({
  id: 'workspace-leave',
  title: 'All Leave Requests',
  description: 'All leave requests across the company.',
  route: '/admin/workspace/leave',
  label: 'leave requests',
  columns: [
    personColumn('employee', 'Employee',
      (row) => (row.raw as { employee?: string }).employee || '—',
      (row) => {
        const leave = row.raw as { dept?: string; type?: string; dates?: string };
        return [leave.dept, leave.type, leave.dates].filter(Boolean).join(' · ');
      }),
    ownerColumn(),
    statusColumn(),
    dateColumn('Created'),
  ],
  statusOptions: [
    { value: 'all', label: 'All statuses' },
    { value: 'pending', label: 'Pending' },
    { value: 'approved', label: 'Approved' },
    { value: 'rejected', label: 'Rejected' },
    { value: 'cancelled', label: 'Cancelled' },
  ],
  searchPlaceholder: 'Search employee, department, reason…',
  loadRows: async () => {
    const [{ crmStore }, map] = await Promise.all([
      import('@/lib/crmStore'),
      buildOwnerMap(),
    ]);
    const leaves = await crmStore.getAdminWorkspaceLeaveRequests();
    return leaves.map((leave) => ({
      id: leave.id,
      raw: leave,
      ...ownerFields(map.get(leave.userId)),
      status: leave.status,
      source: leave.type,
      date: leave.createdAt,
      searchText: [leave.employee, leave.dept, leave.type, leave.reason].join(' '),
    }));
  },
});

export const workspaceRequestsConfig = createModuleConfig({
  id: 'workspace-requests',
  title: 'All Internal Requests',
  description: 'All internal requests across the company.',
  route: '/admin/workspace/requests',
  label: 'internal requests',
  columns: [
    personColumn('request', 'Request',
      (row) => (row.raw as { subject?: string }).subject || '—',
      (row) => (row.raw as { employee?: string }).employee),
    ownerColumn(),
    statusColumn(),
    dateColumn('Created'),
  ],
  statusOptions: [
    { value: 'all', label: 'All statuses' },
    { value: 'open', label: 'Open' },
    { value: 'in_review', label: 'In Review' },
    { value: 'approved', label: 'Approved' },
    { value: 'rejected', label: 'Rejected' },
    { value: 'closed', label: 'Closed' },
  ],
  sourceOptions: [
    { value: 'all', label: 'All types' },
    { value: 'equipment', label: 'Equipment' },
    { value: 'document', label: 'Document' },
    { value: 'reimbursement', label: 'Reimbursement' },
    { value: 'access', label: 'Access' },
    { value: 'other', label: 'Other' },
  ],
  searchPlaceholder: 'Search subject, employee, department…',
  loadRows: async () => {
    const [{ crmStore }, map] = await Promise.all([
      import('@/lib/crmStore'),
      buildOwnerMap(),
    ]);
    const requests = await crmStore.getAdminWorkspaceInternalRequests();
    return requests.map((request) => ({
      id: request.id,
      raw: request,
      ...ownerFields(map.get(request.userId)),
      status: request.status,
      source: request.type,
      date: request.created,
      searchText: [request.subject, request.employee, request.dept, request.type].join(' '),
    }));
  },
});