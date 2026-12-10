import { normalizeDepartmentCode, resolveOrgRole } from './rbac';
import type { DepartmentCode, OrgRole, Profile } from '@/types/crm';

export type AdminOverviewSectionKey =
  | 'sales'
  | 'marketing'
  | 'hr'
  | 'finance'
  | 'support'
  | 'operations'
  | 'workspace';

export const ADMIN_OVERVIEW_SECTION_ORDER: readonly AdminOverviewSectionKey[] = [
  'sales',
  'marketing',
  'hr',
  'finance',
  'support',
  'operations',
  'workspace',
];

export const ADMIN_OVERVIEW_SECTION_LABELS: Record<AdminOverviewSectionKey, string> = {
  sales: 'Sales',
  marketing: 'Marketing',
  hr: 'Human Resources',
  finance: 'Finance',
  support: 'Support',
  operations: 'Operations & Delivery',
  workspace: 'My Workspace',
};

export interface AdminOverviewVisibility {
  orgRole: OrgRole;
  departmentCode: DepartmentCode;
  visibleSections: AdminOverviewSectionKey[];
  /** The department group the viewer owns (Team Lead / Employee). Null for Admin. */
  ownDepartmentSection: Exclude<AdminOverviewSectionKey, 'workspace'> | null;
  /** Heading shown above the grouped sections. */
  title: string;
  /** Supporting copy describing the current scope. */
  scopeDescription: string;
  /** Only Admin can drill into other departments' employee rosters / controls. */
  canViewOrgWide: boolean;
  /** Only Admin can see per-employee directory links in the six sections. */
  canViewEmployeeDirectory: boolean;
}

const OPERATIONAL_SECTION_KEYS: readonly Exclude<AdminOverviewSectionKey, 'workspace'>[] = [
  'sales',
  'marketing',
  'hr',
  'finance',
  'support',
  'operations',
];

function toOperationalSection(
  departmentCode: DepartmentCode,
): Exclude<AdminOverviewSectionKey, 'workspace'> {
  return departmentCode === 'marketing' ||
    departmentCode === 'hr' ||
    departmentCode === 'finance' ||
    departmentCode === 'support'
    ? departmentCode
    : 'sales';
}

/**
 * Determines which of the six grouped summary sections the current viewer may see.
 * - Admin: all six groups (org-wide oversight).
 * - Team Lead: own department group + My Workspace (team/department scope).
 * - Employee: My Workspace only (personal self-service scope).
 */
export function resolveAdminOverviewVisibility(
  profile:
    | Pick<Profile, 'role' | 'department_code' | 'org_role' | 'status'>
    | null
    | undefined,
): AdminOverviewVisibility {
  const orgRole = resolveOrgRole(profile);
  const departmentCode = normalizeDepartmentCode(profile?.department_code ?? profile?.role);

  if (profile?.status === 'active' && orgRole === 'admin') {
    return {
      orgRole,
      departmentCode,
      visibleSections: [...ADMIN_OVERVIEW_SECTION_ORDER],
      ownDepartmentSection: null,
      title: 'Admin Overview',
      scopeDescription:
        'Organization-wide visibility across Sales, Marketing, Human Resources, Finance, Support, and My Workspace.',
      canViewOrgWide: true,
      canViewEmployeeDirectory: true,
    };
  }

  if (profile?.status === 'active' && orgRole === 'team_lead') {
    const ownSection = toOperationalSection(departmentCode);
    return {
      orgRole,
      departmentCode,
      visibleSections: [ownSection, 'workspace'],
      ownDepartmentSection: ownSection,
      title: `${ADMIN_OVERVIEW_SECTION_LABELS[ownSection]} Overview`,
      scopeDescription: `Team Lead scope: ${ADMIN_OVERVIEW_SECTION_LABELS[ownSection]} department output and your team workspace. Other departments remain restricted.`,
      canViewOrgWide: false,
      canViewEmployeeDirectory: true,
    };
  }

  return {
    orgRole,
    departmentCode,
    visibleSections: ['workspace'],
    ownDepartmentSection: null,
    title: 'My Workspace Overview',
    scopeDescription:
      'Employee scope: your daily progress, leave, and internal requests. Department-wide metrics are restricted.',
    canViewOrgWide: false,
    canViewEmployeeDirectory: false,
  };
}

export function isSectionVisible(
  visibility: Pick<AdminOverviewVisibility, 'visibleSections'>,
  section: AdminOverviewSectionKey,
): boolean {
  return visibility.visibleSections.includes(section);
}

export function employeeVisibleInSection(
  visibility: Pick<AdminOverviewVisibility, 'orgRole' | 'departmentCode'>,
  employee: Pick<Profile, 'role' | 'department_code' | 'org_role' | 'status'>,
): boolean {
  if (visibility.orgRole === 'admin') return true;
  return (
    normalizeDepartmentCode(employee.department_code ?? employee.role) ===
    visibility.departmentCode
  );
}

export function employeeBelongsToOperationalSection(
  employee: Pick<Profile, 'role' | 'department_code'>,
  section: Exclude<AdminOverviewSectionKey, 'workspace'>,
): boolean {
  return normalizeDepartmentCode(employee.department_code ?? employee.role) === section;
}

export function isOperationalSection(
  key: AdminOverviewSectionKey,
): key is Exclude<AdminOverviewSectionKey, 'workspace'> {
  return (OPERATIONAL_SECTION_KEYS as readonly string[]).includes(key);
}

/**
 * Scopes a grouped-summary input to what the viewer is allowed to see.
 * - Admin: unchanged org-wide snapshot.
 * - Team Lead: only profiles in their department; records owned/assigned to
 *   department members; personal workspace entries for the department.
 * - Employee: only their own profile; records owned by them; personal
 *   workspace entries.
 *
 * This keeps the reusable six-section builder safe to call for every role
 * without leaking other departments' employees or records.
 */
export function scopeAdminOverviewSummaryInput<T extends {
  profiles: readonly Profile[];
  clients: readonly { owner_id?: string }[];
  deals: readonly { owner_id?: string }[];
  leads: readonly { owner_id?: string }[];
  handoffs: readonly { assigned_to?: string | null }[];
  dailyLogs: readonly { user_id: string; userId?: string }[];
  leaves: readonly { userId?: string; employee: string; created?: string }[];
  requests: readonly {
    userId?: string;
    employee?: string;
    created?: string;
  }[];
  blogs: readonly { author_id?: string | null; author_email?: string | null }[];
  careers: readonly unknown[];
  applications: readonly { assigned_to?: string | null }[];
  partnerLogos: readonly unknown[];
  partnerReviews: readonly unknown[];
  partnerProfiles: readonly unknown[];
  tickets: readonly { assigned_to?: string | null; assigned_admin_email?: string | null }[];
  inquiries: readonly { assigned_to?: string | null; assigned_email?: string | null }[];
  consultations: readonly { assigned_to?: string | null }[];
  productQueries: readonly { assigned_to?: string | null }[];
  emailRequests: readonly {
    requested_by?: string;
    department_code?: string | null;
  }[];
}>(input: T, profile: Profile | null | undefined): T {
  const visibility = resolveAdminOverviewVisibility(profile);
  if (visibility.orgRole === 'admin') return input;

  const profileId = profile?.id;
  const visibleProfiles = input.profiles.filter((candidate) => {
    if (candidate.id === profileId) return true;
    if (visibility.orgRole !== 'team_lead') return false;
    return (
      normalizeDepartmentCode(candidate.department_code ?? candidate.role) ===
      visibility.departmentCode
    );
  });
  const visibleIds = new Set(visibleProfiles.map((candidate) => candidate.id));
  const visibleEmails = new Set(
    visibleProfiles.map((candidate) => (candidate.email || '').trim().toLowerCase()),
  );
  const ownsRecord = (ownerId?: string | null) => Boolean(ownerId && visibleIds.has(ownerId));
  const isAssigned = (assigneeId?: string | null) =>
    Boolean(assigneeId && visibleIds.has(assigneeId));
  const isAssignedByEmail = (email?: string | null) =>
    Boolean(email && visibleEmails.has(email.trim().toLowerCase()));
  const belongsToWorkspace = (userId?: string, employee?: string) => {
    if (userId && visibleIds.has(userId)) return true;
    if (employee) {
      const key = employee.trim().toLowerCase();
      return visibleProfiles.some(
        (candidate) =>
          (candidate.full_name || candidate.fullName || '').trim().toLowerCase() === key,
      );
    }
    return false;
  };

  return {
    ...input,
    profiles: visibleProfiles,
    clients: input.clients.filter((client) => ownsRecord(client.owner_id)),
    deals: input.deals.filter((deal) => ownsRecord(deal.owner_id)),
    leads: input.leads.filter((lead) => ownsRecord(lead.owner_id)),
    handoffs: input.handoffs.filter((handoff) => isAssigned(handoff.assigned_to)),
    dailyLogs: input.dailyLogs.filter((log) => visibleIds.has(log.userId || log.user_id)),
    leaves: input.leaves.filter((leave) => belongsToWorkspace(leave.userId, leave.employee)),
    requests: input.requests.filter((request) =>
      belongsToWorkspace(request.userId, request.employee),
    ),
    blogs: input.blogs.filter(
      (blog) =>
        ownsRecord(blog.author_id) ||
        Boolean(blog.author_email && visibleEmails.has(blog.author_email.trim().toLowerCase())),
    ),
    applications: input.applications.filter((app) => isAssigned(app.assigned_to)),
    tickets: input.tickets.filter(
      (ticket) =>
        isAssigned(ticket.assigned_to) || isAssignedByEmail(ticket.assigned_admin_email),
    ),
    inquiries: input.inquiries.filter(
      (inquiry) => isAssigned(inquiry.assigned_to) || isAssignedByEmail(inquiry.assigned_email),
    ),
    consultations: input.consultations.filter((consultation) =>
      isAssigned(consultation.assigned_to),
    ),
    productQueries: input.productQueries.filter((query) => isAssigned(query.assigned_to)),
    emailRequests: input.emailRequests.filter(
      (request) =>
        isAssigned(request.requested_by) ||
        (visibility.orgRole === 'team_lead' &&
          normalizeDepartmentCode(request.department_code) === visibility.departmentCode),
    ),
  };
}