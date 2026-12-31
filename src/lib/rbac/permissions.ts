import { ORG_ROLE_LABELS, type DepartmentCode, type OrgRole, type Profile, type UserRole } from '@/types/crm';

export const DEPARTMENTS: ReadonlyArray<{
  code: DepartmentCode;
  name: string;
  homePath: string;
}> = [
  { code: 'admin', name: 'Admin', homePath: '/admin' },
  { code: 'marketing', name: 'Digital Marketing', homePath: '/marketing' },
  { code: 'hr', name: 'Human Resources', homePath: '/hr' },
  { code: 'sales', name: 'Sales', homePath: '/dashboard' },
  { code: 'finance', name: 'Finance', homePath: '/finance' },
  { code: 'support', name: 'Support', homePath: '/support' },
];

export const PERMISSIONS = {
  // Admin
  EMPLOYEE_MANAGE: 'employee.manage',
  EMAIL_PROVISION_MANAGE: 'email_provision.manage',
  PERMISSION_MANAGE: 'permission.manage',
  TARGET_MANAGE: 'target.manage',
  AUDIT_VIEW: 'audit.view',
  BLOG_PUBLISH: 'blog.publish',

  // Marketing
  BLOG_WRITE: 'blog.write',
  CAREER_MANAGE: 'career.manage',
  PARTNER_LISTING_MANAGE: 'partner_listing.manage',
  PROJECT_MANAGE: 'project.manage',
  PROJECT_REPORT_WRITE: 'project_report.write',

  // HR
  EMPLOYEE_VIEW_DIRECTORY: 'employee.view_directory',
  EMPLOYEE_EDIT_HR: 'employee.edit_hr',
  EMAIL_REQUEST_CREATE: 'email_request.create',
  JOB_APPLICATION_MANAGE: 'job_application.manage',
  LEAVE_APPROVE: 'leave.approve',
  LEAVE_COMMENT: 'leave.comment',
  HIRE_REQUEST_CREATE: 'hire_request.create',
  HIRE_REQUEST_MANAGE: 'hire_request.manage',
  RECRUITMENT_MANAGE: 'recruitment.manage',
  EVALUATION_WRITE_HR: 'evaluation.write_hr',
  EVALUATION_WRITE_TEAM: 'evaluation.write_team',
  EVALUATION_READ_ALL: 'evaluation.read_all',
  SALARY_VIEW_OWN: 'salary.view_own',
  SALARY_MANAGE: 'salary.manage',
  PAYROLL_RUN: 'payroll.run',
  PAYROLL_APPROVE: 'payroll.approve',
  ATTENDANCE_MANAGE: 'attendance.manage',
  LIFECYCLE_MANAGE: 'lifecycle.manage',
  NOTIFICATION_MANAGE: 'notification.manage',

  // Sales
  LEAD_MANAGE: 'lead.manage',
  QUOTATION_MANAGE: 'quotation.manage',
  PARTNER_ONBOARDING_MANAGE: 'partner_onboarding.manage',
  INCENTIVE_VIEW: 'incentive.view',
  INVOICE_VIEW_OWN_CLIENTS: 'invoice.view_own_clients',
  INQUIRY_VIEW_ASSIGNED: 'inquiry.view_assigned',

  // Finance
  QUOTATION_VIEW: 'quotation.view',
  INVOICE_MANAGE: 'invoice.manage',
  CLIENT_VIEW_ALL: 'client.view_all',
  INVOICE_FOLLOWUP_MANAGE: 'invoice_followup.manage',

  // Support
  INQUIRY_MANAGE: 'inquiry.manage',
  TICKET_MANAGE: 'ticket.manage',
  CONSULTATION_MANAGE: 'consultation.manage',
  PRODUCT_QUERY_MANAGE: 'product_query.manage',

  // Common
  LEAVE_APPLY: 'leave.apply',
  REQUEST_CREATE: 'request.create',
  NOTIFICATION_READ: 'notification.read',
  PROFILE_VIEW_OWN: 'profile.view_own',
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSION_CODES: readonly PermissionCode[] = Object.values(PERMISSIONS);

const COMMON_PERMISSIONS: readonly PermissionCode[] = [
  PERMISSIONS.LEAVE_APPLY,
  PERMISSIONS.REQUEST_CREATE,
  PERMISSIONS.NOTIFICATION_READ,
  PERMISSIONS.PROFILE_VIEW_OWN,
  PERMISSIONS.SALARY_VIEW_OWN,
];

export const DEFAULT_DEPARTMENT_PERMISSIONS: Record<DepartmentCode, readonly PermissionCode[]> = {
  admin: ALL_PERMISSION_CODES,
  marketing: [
    PERMISSIONS.BLOG_WRITE,
    PERMISSIONS.CAREER_MANAGE,
    PERMISSIONS.PARTNER_LISTING_MANAGE,
    PERMISSIONS.PROJECT_REPORT_WRITE,
    ...COMMON_PERMISSIONS,
  ],
  hr: [
    PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY,
    PERMISSIONS.EMPLOYEE_EDIT_HR,
    PERMISSIONS.EMAIL_REQUEST_CREATE,
    PERMISSIONS.JOB_APPLICATION_MANAGE,
    PERMISSIONS.LEAVE_APPROVE,
    PERMISSIONS.HIRE_REQUEST_CREATE,
    PERMISSIONS.RECRUITMENT_MANAGE,
    PERMISSIONS.EVALUATION_WRITE_HR,
    PERMISSIONS.SALARY_MANAGE,
    PERMISSIONS.PAYROLL_RUN,
    PERMISSIONS.ATTENDANCE_MANAGE,
    PERMISSIONS.LIFECYCLE_MANAGE,
    ...COMMON_PERMISSIONS,
  ],
  sales: [
    PERMISSIONS.LEAD_MANAGE,
    PERMISSIONS.QUOTATION_MANAGE,
    PERMISSIONS.PARTNER_ONBOARDING_MANAGE,
    PERMISSIONS.INCENTIVE_VIEW,
    PERMISSIONS.INVOICE_VIEW_OWN_CLIENTS,
    PERMISSIONS.INQUIRY_VIEW_ASSIGNED,
    // Website consultations: the Team Lead hands them out, employees see their own.
    PERMISSIONS.CONSULTATION_MANAGE,
    ...COMMON_PERMISSIONS,
  ],
  finance: [
    PERMISSIONS.QUOTATION_VIEW,
    PERMISSIONS.INVOICE_MANAGE,
    PERMISSIONS.CLIENT_VIEW_ALL,
    PERMISSIONS.INVOICE_FOLLOWUP_MANAGE,
    PERMISSIONS.PAYROLL_RUN,
    ...COMMON_PERMISSIONS,
  ],
  support: [
    PERMISSIONS.INQUIRY_MANAGE,
    PERMISSIONS.TICKET_MANAGE,
    PERMISSIONS.CONSULTATION_MANAGE,
    PERMISSIONS.PRODUCT_QUERY_MANAGE,
    ...COMMON_PERMISSIONS,
  ],
};

/** Maps legacy CRM roles (`accounts`, `ops`) to the 6 platform departments (D4).
 * Trims input and recognises display names ('human resources' → hr, 'digital marketing' → marketing)
 * as defence in depth against display-name-based cross-department leaks. */
export function normalizeDepartmentCode(role?: UserRole | DepartmentCode | string | null): DepartmentCode {
  switch ((role || '').trim().toLowerCase()) {
    case 'admin':
      return 'admin';
    case 'marketing':
    case 'digital marketing':
      return 'marketing';
    case 'hr':
    case 'human resources':
      return 'hr';
    case 'accounts':
    case 'finance':
      return 'finance';
    case 'ops':
    case 'support':
      return 'support';
    case 'sales':
    default:
      return 'sales';
  }
}

export function departmentHomePath(roleOrDept?: UserRole | DepartmentCode | null): string {
  const code = normalizeDepartmentCode(roleOrDept);
  return DEPARTMENTS.find((d) => d.code === code)?.homePath ?? '/dashboard';
}

export function departmentDisplayName(roleOrDept?: UserRole | DepartmentCode | null): string {
  const code = normalizeDepartmentCode(roleOrDept);
  return DEPARTMENTS.find((d) => d.code === code)?.name ?? 'Sales';
}

export function resolveDepartmentCode(
  profile: Pick<Profile, 'role' | 'department_code'> | null | undefined,
): DepartmentCode {
  return normalizeDepartmentCode(profile?.department_code ?? profile?.role);
}

export function resolveOrgRole(
  profile: Pick<Profile, 'role' | 'department_code' | 'org_role'> | null | undefined,
): OrgRole {
  if (!profile) return 'employee';
  const dept = resolveDepartmentCode(profile);
  if (dept === 'admin' || profile.org_role === 'admin') {
    return 'admin';
  }
  if (profile.org_role === 'team_lead') {
    return 'team_lead';
  }
  return 'employee';
}

export function isAdminProfile(
  profile: Pick<Profile, 'role' | 'department_code' | 'org_role' | 'status'> | null | undefined,
): boolean {
  return Boolean(profile && profile.status === 'active' && resolveOrgRole(profile) === 'admin');
}

export function isTeamLeadProfile(
  profile: Pick<Profile, 'role' | 'department_code' | 'org_role' | 'status'> | null | undefined,
): boolean {
  return Boolean(profile && profile.status === 'active' && resolveOrgRole(profile) === 'team_lead');
}

export function isEmployeeProfile(
  profile: Pick<Profile, 'role' | 'department_code' | 'org_role' | 'status'> | null | undefined,
): boolean {
  return Boolean(profile && profile.status === 'active' && resolveOrgRole(profile) === 'employee');
}

/**
 * True when the active profile may view and manage every record in the given
 * department: Admins org-wide, or the Team Lead of that department.
 * Employees remain restricted to their own records.
 */
export function canViewDepartmentRecords(
  profile: Pick<Profile, 'role' | 'department_code' | 'org_role' | 'status'> | null | undefined,
  department: DepartmentCode,
): boolean {
  if (!profile || profile.status !== 'active') return false;
  const orgRole = resolveOrgRole(profile);
  if (orgRole === 'admin') return true;
  return orgRole === 'team_lead' && resolveDepartmentCode(profile) === department;
}

export function orgRoleDisplayName(orgRole: OrgRole): string {
  return ORG_ROLE_LABELS[orgRole] ?? 'Employee';
}

export function profileRoleBadgeLabel(
  profile: Pick<Profile, 'role' | 'department_code' | 'org_role'> | null | undefined,
): string {
  if (!profile) return 'Employee';
  const dept = resolveDepartmentCode(profile);
  const orgRole = resolveOrgRole(profile);
  if (orgRole === 'admin') return 'Admin';
  return `${departmentDisplayName(dept)} · ${orgRoleDisplayName(orgRole)}`;
}

/**
 * HR codes the HRMS backend only honours for an HR administrator (the HR Team
 * Lead, see hrms/policy.ts isHrAdmin). HR employees don't get them, so the UI
 * never offers screens whose every call would be refused.
 */
export const HR_ADMIN_ONLY_PERMISSIONS: readonly PermissionCode[] = [
  PERMISSIONS.PAYROLL_RUN,
  PERMISSIONS.SALARY_MANAGE,
  PERMISSIONS.EVALUATION_WRITE_HR,
  PERMISSIONS.ATTENDANCE_MANAGE,
];

export const EMPLOYEE_RESTRICTED_PERMISSIONS: readonly PermissionCode[] = [
  PERMISSIONS.EMPLOYEE_MANAGE,
  PERMISSIONS.EMAIL_PROVISION_MANAGE,
  PERMISSIONS.PERMISSION_MANAGE,
  PERMISSIONS.TARGET_MANAGE,
  PERMISSIONS.AUDIT_VIEW,
  PERMISSIONS.BLOG_PUBLISH,
  PERMISSIONS.PARTNER_ONBOARDING_MANAGE,
  PERMISSIONS.CLIENT_VIEW_ALL,
  PERMISSIONS.HIRE_REQUEST_MANAGE,
  PERMISSIONS.EVALUATION_READ_ALL,
  PERMISSIONS.PAYROLL_APPROVE,
  PERMISSIONS.NOTIFICATION_MANAGE,
];

/** Resolves effective permission set for a user across Department + OrgRole (Admin / Team Lead / Employee). */
export function resolvePermissions(
  profile: Pick<Profile, 'role' | 'department_code' | 'org_role' | 'status'> | null | undefined,
  serverPermissions?: readonly string[] | null,
): Set<PermissionCode> {
  if (!profile || profile.status !== 'active') {
    return new Set();
  }
  const dept = normalizeDepartmentCode(profile.department_code ?? profile.role);
  if (dept === 'admin' || profile.org_role === 'admin') {
    return new Set(ALL_PERMISSION_CODES);
  }
  if (serverPermissions && serverPermissions.length > 0) {
    return new Set(serverPermissions as PermissionCode[]);
  }

  const base = new Set<PermissionCode>(DEFAULT_DEPARTMENT_PERMISSIONS[dept]);
  if (profile.org_role === 'team_lead') {
    base.add(PERMISSIONS.TARGET_MANAGE);
    // Team Leads may view and comment on leave, but only HR may approve it.
    base.add(PERMISSIONS.LEAVE_COMMENT);
    base.add(PERMISSIONS.EVALUATION_WRITE_TEAM);
    if (dept === 'marketing') {
      base.add(PERMISSIONS.BLOG_PUBLISH);
      base.add(PERMISSIONS.PROJECT_MANAGE);
    }
    // Finance Team Lead approves payroll for payment (mirrors the HRMS
    // isFinanceApprover rule and migration 034).
    if (dept === 'finance') {
      base.add(PERMISSIONS.PAYROLL_APPROVE);
    }
    return base;
  }

  // A profile with no org_role is an employee (resolveOrgRole); strip the
  // restricted codes for it too, not only for an explicit 'employee'.
  if (resolveOrgRole(profile) === 'employee') {
    for (const perm of EMPLOYEE_RESTRICTED_PERMISSIONS) {
      base.delete(perm);
    }
    if (dept === 'hr') {
      for (const perm of HR_ADMIN_ONLY_PERMISSIONS) {
        base.delete(perm);
      }
    }
  }
  return base;
}

export function hasPermission(
  granted: ReadonlySet<string> | readonly string[],
  required: PermissionCode | readonly PermissionCode[],
  mode: 'any' | 'all' = 'any',
): boolean {
  const set = granted instanceof Set ? granted : new Set(granted);
  const list = Array.isArray(required) ? required : [required];
  if (list.length === 0) return true;
  return mode === 'all' ? list.every((p) => set.has(p)) : list.some((p) => set.has(p));
}

/**
 * Who may pick the owner of a new Sales lead/client: Admin, or a Sales Team
 * Lead (within their team). Mirrors resolveSalesRecordOwner in crmStore.
 */
export function canAssignSalesRecordOwner(
  profile: (Pick<Profile, 'role' | 'department_code' | 'org_role'> & { status?: Profile['status'] }) | null | undefined,
): boolean {
  if (profile?.status !== undefined && profile.status !== 'active') return false;
  const orgRole = resolveOrgRole(profile);
  return orgRole === 'admin' || (orgRole === 'team_lead' && resolveDepartmentCode(profile) === 'sales');
}

/** Profiles a new Sales record can be assigned to: active Sales members. */
export function isAssignableSalesOwner(
  candidate: Pick<Profile, 'role' | 'department_code' | 'status'>,
): boolean {
  return (
    candidate.status === 'active' &&
    normalizeDepartmentCode(candidate.department_code ?? candidate.role) === 'sales'
  );
}

