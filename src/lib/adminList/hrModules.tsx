import type { AdminRecord } from './types';
import { dateColumn, ownerColumn, personColumn, statusColumn } from './columnBuilders';
import { createModuleConfig, ownerOptionsFor, buildOwnerMap } from './moduleFactory';
import { ownerFields } from './records';
import { hrmsAvailable } from '../hrms/availability';
import { STATUS_LABELS, type PipelineStatus } from '../hrms/api';

export const hrApplicationsConfig = createModuleConfig({
  id: 'hr-applications',
  title: 'All Job Applications',
  description: 'All job applications across every career opening, with assignee and stage.',
  route: '/admin/hr/applications',
  label: 'job applications',
  columns: [
    personColumn('candidate', 'Candidate',
      (row) => (row.raw as { full_name?: string }).full_name || '—',
      (row) => {
        const app = row.raw as { careers?: { title?: string }; job_title?: string; email?: string; application_code?: string };
        return [app.application_code, app.job_title || app.careers?.title || app.email].filter(Boolean).join(' · ');
      }),
    ownerColumn(),
    statusColumn('Stage'),
    dateColumn(),
  ],
  statusOptions: [
    { value: 'all', label: 'All stages' },
    ...(Object.entries(STATUS_LABELS) as Array<[PipelineStatus, string]>).map(([value, label]) => ({ value, label })),
    { value: 'New', label: 'New (legacy)' },
    { value: 'Shortlisted', label: 'Shortlisted (legacy)' },
    { value: 'Interview', label: 'Interview (legacy)' },
    { value: 'Offered', label: 'Offered (legacy)' },
    { value: 'Rejected', label: 'Rejected (legacy)' },
  ],
  searchPlaceholder: 'Search candidate, email, role…',
  loadOwnerOptions: ownerOptionsFor('hr'),
  loadRows: async () => {
    const map = await buildOwnerMap();
    if (hrmsAvailable()) {
      try {
        const { hrApi } = await import('@/lib/hrms/api');
        const apps = await hrApi.applications();
        return apps.map((app) => ({
          id: app.id,
          raw: app,
          ...ownerFields(map.get(app.recruiter_id || '')),
          status: app.pipeline_status,
          source: 'career',
          date: app.created_at,
          searchText: [app.application_code, app.full_name, app.email, app.job_title].filter(Boolean).join(' '),
        }));
      } catch {
        // Fall back to CMS table read when Edge Function auth isn't present (e.g. unit tests)
      }
    }
    const { cmsService } = await import('@/lib/cmsService');
    const applications = await cmsService.listCareerApplications();
    return applications.map((app) => ({
      id: app.id,
      raw: app,
      ...ownerFields(map.get(app.assigned_to || '')),
      status: app.status || 'New',
      source: 'career',
      date: app.created_at,
      searchText: [app.full_name, app.email, app.careers?.title].join(' '),
    }));
  },
});

export const hrLeaveRequestsConfig = createModuleConfig({
  id: 'hr-leave-requests',
  title: 'All Leave Requests',
  description: 'All leave requests across the company, with approve and reject actions.',
  route: '/admin/hr/leave-requests',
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
    const [{ loadLeaveQueue }, map] = await Promise.all([
      import('@/lib/leaveQueue'),
      buildOwnerMap(),
    ]);
    const leaves = await loadLeaveQueue();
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
  actions: [
    {
      id: 'approve-leave',
      label: 'Approve',
      successMessage: 'Leave approved',
      isVisible: (row) => row.status === 'pending',
      run: async (row) => {
        const { decideLeaveRequest } = await import('@/lib/leaveQueue');
        await decideLeaveRequest(row.id, 'approved');
      },
    },
    {
      id: 'reject-leave',
      label: 'Reject',
      successMessage: 'Leave rejected',
      tone: 'danger',
      isVisible: (row) => row.status === 'pending',
      run: async (row) => {
        const { decideLeaveRequest } = await import('@/lib/leaveQueue');
        await decideLeaveRequest(row.id, 'rejected');
      },
    },
  ],
});