import type { AdminRecord } from './types';
import { dateColumn, ownerColumn, personColumn, statusColumn } from './columnBuilders';
import { createModuleConfig, ownerOptionsFor, buildOwnerMap } from './moduleFactory';
import { ownerFields } from './records';

export const hrEmailRequestsConfig = createModuleConfig({
  id: 'hr-email-requests',
  title: 'Email Provisioning Requests',
  description: 'All company email provisioning requests and their status.',
  route: '/admin/hr/email-requests',
  label: 'email requests',
  columns: [
    personColumn('request', 'New Hire',
      (row) => (row.raw as { full_name?: string }).full_name || '—',
      (row) => {
        const request = row.raw as {
          requested_company_email?: string;
          personal_email?: string;
        };
        return request.requested_company_email || request.personal_email;
      }),
    ownerColumn(),
    statusColumn(),
    dateColumn('Requested'),
  ],
  statusOptions: [
    { value: 'all', label: 'All statuses' },
    { value: 'pending', label: 'Pending' },
    { value: 'provisioned', label: 'Provisioned' },
    { value: 'rejected', label: 'Rejected' },
    { value: 'cancelled', label: 'Cancelled' },
  ],
  searchPlaceholder: 'Search name, email, department…',
  loadOwnerOptions: ownerOptionsFor('hr'),
  loadRows: async () => {
    const [{ crmStore }, map] = await Promise.all([
      import('@/lib/crmStore'),
      buildOwnerMap(),
    ]);
    const requests = await crmStore.getAdminEmailProvisioningRequests();
    return requests.map((request) => ({
      id: request.id,
      raw: request,
      ...ownerFields(map.get(request.requested_by)),
      status: request.status,
      source: request.department_code,
      date: request.created_at,
      searchText: [
        request.full_name,
        request.requested_company_email,
        request.personal_email,
        request.department_code,
      ].join(' '),
    }));
  },
});

export const hrEmployeesConfig = createModuleConfig({
  id: 'hr-employees',
  title: 'All Employees',
  description: 'All employees with role, department, and status.',
  route: '/admin/hr/employees',
  label: 'employees',
  columns: [
    personColumn('employee', 'Employee',
      (row) => (row.raw as { full_name?: string }).full_name || '—',
      (row) => (row.raw as { email?: string }).email),
    personColumn('department', 'Department',
      (row) => (row.raw as { department_code?: string }).department_code || '—'),
    personColumn('role', 'Role',
      (row) => (row.raw as { org_role?: string }).org_role || 'employee'),
    statusColumn(),
    dateColumn('Joined'),
  ],
  statusOptions: [
    { value: 'all', label: 'All statuses' },
    { value: 'active', label: 'Active' },
    { value: 'invited', label: 'Invited' },
    { value: 'pending', label: 'Pending' },
    { value: 'deactivated', label: 'Deactivated' },
  ],
  sourceOptions: [
    { value: 'all', label: 'All departments' },
    { value: 'sales', label: 'Sales' },
    { value: 'marketing', label: 'Marketing' },
    { value: 'hr', label: 'HR' },
    { value: 'finance', label: 'Finance' },
    { value: 'support', label: 'Support' },
    { value: 'admin', label: 'Admin' },
  ],
  searchPlaceholder: 'Search name, email, department, role…',
  loadRows: async () => {
    const { crmStore } = await import('@/lib/crmStore');
    const profiles = await crmStore.getAdminProfiles();
    return profiles.map((profile) => ({
      id: profile.id,
      raw: profile,
      ...ownerFields(profile),
      status: profile.status,
      source: profile.department_code || profile.role,
      date: profile.joined_on || profile.created_at,
      searchText: [
        profile.full_name,
        profile.email,
        profile.department_code,
        profile.org_role,
        profile.job_title,
      ].join(' '),
    }));
  },
});