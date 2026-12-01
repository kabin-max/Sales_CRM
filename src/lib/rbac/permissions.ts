import type { DepartmentCode, Profile, UserRole } from '@/types/crm';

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

/** Resolves effective permission set for a user (live server list if loaded, else department defaults). */
export function resolvePermissions(
  profile: Pick<Profile, 'role' | 'department_code' | 'status'> | null | undefined,
  serverPermissions?: readonly string[] | null,
): Set<PermissionCode> {
  if (!profile || profile.status !== 'active') {
    return new Set();
  }
  const dept = normalizeDepartmentCode(profile.department_code ?? profile.role);
  if (dept === 'admin') {
    return new Set(ALL_PERMISSION_CODES);
  }
  if (serverPermissions && serverPermissions.length > 0) {
    return new Set(serverPermissions as PermissionCode[]);
  }
  return new Set(DEFAULT_DEPARTMENT_PERMISSIONS[dept]);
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
