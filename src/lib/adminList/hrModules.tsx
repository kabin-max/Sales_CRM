import type { AdminRecord } from './types';
import { dateColumn, ownerColumn, personColumn, statusColumn } from './columnBuilders';
import { createModuleConfig, ownerOptionsFor, buildOwnerMap } from './moduleFactory';
import { ownerFields } from './records';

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
        const app = row.raw as { careers?: { title?: string }; email?: string };
        return app.careers?.title || app.email;
      }),
    ownerColumn(),
    statusColumn('Stage'),
    dateColumn(),
  ],
  statusOptions: [
    { value: 'all', label: 'All stages' },
    { value: 'New', label: 'New' },
    { value: 'Shortlisted', label: 'Shortlisted' },
    { value: 'Interview', label: 'Interview' },
    { value: 'Offered', label: 'Offered' },
    { value: 'Rejected', label: 'Rejected' },
  ],
  searchPlaceholder: 'Search candidate, email, role…',
  loadOwnerOptions: ownerOptionsFor('hr'),
  loadRows: async () => {
    const [{ cmsService }, map] = await Promise.all([
      import('@/lib/cmsService'),
      buildOwnerMap(),
    ]);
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
  actions: [
    {
      id: 'approve-leave',
      label: 'Approve',
      isVisible: (row) => row.status === 'pending',
      run: async (row) => {
        const { crmStore } = await import('@/lib/crmStore');
        await crmStore.decideWorkspaceLeaveRequest(row.id, 'approved');
      },
    },
    {
      id: 'reject-leave',
      label: 'Reject',
      tone: 'danger',
      isVisible: (row) => row.status === 'pending',
      run: async (row) => {
        const { crmStore } = await import('@/lib/crmStore');
        await crmStore.decideWorkspaceLeaveRequest(row.id, 'rejected');
      },
    },
  ],
});