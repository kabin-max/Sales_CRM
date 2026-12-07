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

  // HR
  EMPLOYEE_VIEW_DIRECTORY: 'employee.view_directory',
  EMPLOYEE_EDIT_HR: 'employee.edit_hr',
  EMAIL_REQUEST_CREATE: 'email_request.create',
  JOB_APPLICATION_MANAGE: 'job_application.manage',
  LEAVE_APPROVE: 'leave.approve',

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
];

export const DEFAULT_DEPARTMENT_PERMISSIONS: Record<DepartmentCode, readonly PermissionCode[]> = {
  admin: ALL_PERMISSION_CODES,
  marketing: [
    PERMISSIONS.BLOG_WRITE,
    PERMISSIONS.CAREER_MANAGE,
    PERMISSIONS.PARTNER_LISTING_MANAGE,
    ...COMMON_PERMISSIONS,
  ],
  hr: [
    PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY,
    PERMISSIONS.EMPLOYEE_EDIT_HR,
    PERMISSIONS.EMAIL_REQUEST_CREATE,
    PERMISSIONS.JOB_APPLICATION_MANAGE,
    PERMISSIONS.LEAVE_APPROVE,
    ...COMMON_PERMISSIONS,
  ],
  sales: [
    PERMISSIONS.LEAD_MANAGE,
    PERMISSIONS.QUOTATION_MANAGE,
    PERMISSIONS.PARTNER_ONBOARDING_MANAGE,
    PERMISSIONS.INCENTIVE_VIEW,
    PERMISSIONS.INVOICE_VIEW_OWN_CLIENTS,
    PERMISSIONS.INQUIRY_VIEW_ASSIGNED,
    ...COMMON_PERMISSIONS,
  ],
  finance: [
    PERMISSIONS.QUOTATION_VIEW,
    PERMISSIONS.INVOICE_MANAGE,
    PERMISSIONS.CLIENT_VIEW_ALL,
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

/** Maps legacy CRM roles (`accounts`, `ops`) to the 6 platform departments (D4). */
export function normalizeDepartmentCode(role?: UserRole | DepartmentCode | string | null): DepartmentCode {
  switch ((role || '').toLowerCase()) {
    case 'admin':
      return 'admin';
    case 'marketing':
      return 'marketing';
    case 'hr':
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

export const EMPLOYEE_RESTRICTED_PERMISSIONS: readonly PermissionCode[] = [
  PERMISSIONS.EMPLOYEE_MANAGE,
  PERMISSIONS.EMAIL_PROVISION_MANAGE,
  PERMISSIONS.PERMISSION_MANAGE,
  PERMISSIONS.TARGET_MANAGE,
  PERMISSIONS.AUDIT_VIEW,
  PERMISSIONS.BLOG_PUBLISH,
  PERMISSIONS.EMPLOYEE_EDIT_HR,
  PERMISSIONS.EMAIL_REQUEST_CREATE,
  PERMISSIONS.LEAVE_APPROVE,
  PERMISSIONS.PARTNER_ONBOARDING_MANAGE,
  PERMISSIONS.CLIENT_VIEW_ALL,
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
    base.add(PERMISSIONS.LEAVE_APPROVE);
    if (dept === 'marketing') {
      base.add(PERMISSIONS.BLOG_PUBLISH);
    }
    return base;
  }

  if (profile.org_role === 'employee') {
    for (const perm of EMPLOYEE_RESTRICTED_PERMISSIONS) {
      base.delete(perm);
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
