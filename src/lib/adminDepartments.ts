import type {
  AdminDepartmentSlug,
  DepartmentTarget,
  Profile,
  TargetLifecycleStatus,
  TargetPeriodType,
  TargetProgressStatus,
} from '@/types/crm';
import { normalizeDepartmentCode } from './rbac/permissions';

export interface AdminTargetMetricDefinition {
  key: string;
  label: string;
  unit: 'count' | 'npr' | 'usd' | 'percent';
  description?: string;
}

export interface AdminDepartmentConfig {
  slug: AdminDepartmentSlug;
  name: string;
  shortLabel: string;
  description: string;
  /** Employee portal path (non-admin home). */
  employeeHomePath: string;
  /** Admin management dashboard path. */
  adminDashboardPath: string;
  /** Operational records this department owns (for drill-down links). */
  recordLinks: ReadonlyArray<{ label: string; path: string }>;
  targetMetrics: ReadonlyArray<AdminTargetMetricDefinition>;
  /** True when members of this domain are assigned via a department_code. */
  assignableDepartment: boolean;
}

export const ADMIN_DEPARTMENT_SLUGS: readonly AdminDepartmentSlug[] = [
  'sales',
  'marketing',
  'hr',
  'finance',
  'support',
  'operations',
  'workspace',
] as const;

export const ADMIN_DEPARTMENT_CONFIGS: Record<AdminDepartmentSlug, AdminDepartmentConfig> = {
  sales: {
    slug: 'sales',
    name: 'Sales',
    shortLabel: 'Sales',
    description: 'Revenue, pipeline, clients, leads, and partner onboarding performance.',
    employeeHomePath: '/dashboard',
    adminDashboardPath: '/admin/sales/dashboard',
    recordLinks: [
      { label: 'Leads', path: '/admin/sales/leads' },
      { label: 'Clients', path: '/admin/sales/clients' },
      { label: 'Follow-ups', path: '/admin/sales/follow-ups' },
      { label: 'Partners', path: '/admin/sales/partners' },
      { label: 'Inquiries', path: '/admin/sales/inquiries' },
    ],
    targetMetrics: [
      { key: 'revenue_npr', label: 'Onboarded Revenue', unit: 'npr' },
      { key: 'clients_onboarded', label: 'Clients Onboarded', unit: 'count' },
      { key: 'daily_calls', label: 'Daily Calls', unit: 'count' },
      { key: 'daily_meetings', label: 'Daily Meetings', unit: 'count' },
    ],
    assignableDepartment: true,
  },
  marketing: {
    slug: 'marketing',
    name: 'Digital Marketing',
    shortLabel: 'Marketing',
    description: 'Content, careers, partner listings, and review publishing throughput.',
    employeeHomePath: '/marketing',
    adminDashboardPath: '/admin/marketing/dashboard',
    recordLinks: [
      { label: 'Blogs', path: '/admin/marketing/blogs' },
      { label: 'Careers', path: '/admin/marketing/careers' },
      { label: 'Partner Listings', path: '/admin/marketing/partner-listings' },
    ],
    targetMetrics: [
      { key: 'blogs_published', label: 'Blogs Published', unit: 'count' },
      { key: 'careers_published', label: 'Career Listings Published', unit: 'count' },
      { key: 'reviews_published', label: 'Partner Reviews Collected', unit: 'count' },
    ],
    assignableDepartment: true,
  },
  hr: {
    slug: 'hr',
    name: 'Human Resources',
    shortLabel: 'HR',
    description: 'Recruitment pipeline, employee lifecycle, and leave approvals.',
    employeeHomePath: '/hr',
    adminDashboardPath: '/admin/hr/dashboard',
    recordLinks: [
      { label: 'Recruitment Hub', path: '/hr/recruitment' },
      { label: 'Job Openings', path: '/hr/recruitment/jobs' },
      { label: 'Applicants & Pipeline', path: '/hr/recruitment/applications' },
      { label: 'Job Applications', path: '/admin/hr/applications' },
      { label: 'Leave Requests', path: '/admin/hr/leave-requests' },
      { label: 'Email Requests', path: '/admin/hr/email-requests' },
      { label: 'Employee Directory', path: '/admin/hr/employees' },
    ],
    targetMetrics: [
      { key: 'applications_processed', label: 'Applications Processed', unit: 'count' },
      { key: 'hires_completed', label: 'Hires Completed', unit: 'count' },
      { key: 'leaves_reviewed', label: 'Leaves Reviewed', unit: 'count' },
    ],
    assignableDepartment: true,
  },
  finance: {
    slug: 'finance',
    name: 'Finance',
    shortLabel: 'Finance',
    description: 'Partner billing, collections, invoices, and accounts handoffs.',
    employeeHomePath: '/finance',
    adminDashboardPath: '/admin/finance/dashboard',
    recordLinks: [
      { label: 'Invoices & Billing', path: '/admin/finance/billing' },
      { label: 'Accounts Handoffs', path: '/admin/finance/accounts-handoffs' },
      { label: 'AWS Invoice Cleaner', path: '/finance/aws-cleaner' },
    ],
    targetMetrics: [
      { key: 'invoices_paid', label: 'Invoices Collected', unit: 'count' },
      { key: 'billed_amount_usd', label: 'Billed Amount (USD)', unit: 'usd' },
      { key: 'accounts_handoffs_completed', label: 'Accounts Handoffs Completed', unit: 'count' },
    ],
    assignableDepartment: true,
  },
  support: {
    slug: 'support',
    name: 'Support',
    shortLabel: 'Support',
    description: 'Ticket resolution, website inquiries, consultations, and product queries.',
    employeeHomePath: '/support',
    adminDashboardPath: '/admin/support/dashboard',
    recordLinks: [
      { label: 'Tickets', path: '/admin/support/tickets' },
      { label: 'Inquiries', path: '/admin/support/inquiries' },
      { label: 'Consultations', path: '/admin/support/consultations' },
      { label: 'Operations Handoffs', path: '/admin/support/ops-handoffs' },
    ],
    targetMetrics: [
      { key: 'tickets_resolved', label: 'Tickets Resolved', unit: 'count' },
      { key: 'inquiries_resolved', label: 'Inquiries Handled', unit: 'count' },
      { key: 'consultations_completed', label: 'Consultations Completed', unit: 'count' },
    ],
    assignableDepartment: true,
  },
  operations: {
    slug: 'operations',
    name: 'Operations & Delivery',
    shortLabel: 'Operations',
    description: 'Delivery handoffs, AWS account setups, and academy execution.',
    employeeHomePath: '/handoff',
    adminDashboardPath: '/admin/operations/dashboard',
    recordLinks: [
      { label: 'Delivery Handoffs', path: '/handoff?tab=ops' },
      { label: 'Partner Onboarding', path: '/sales/partner-onboarding' },
    ],
    targetMetrics: [
      { key: 'ops_handoffs_completed', label: 'Ops Handoffs Completed', unit: 'count' },
      { key: 'partners_onboarded', label: 'Partners Onboarded', unit: 'count' },
    ],
    assignableDepartment: true,
  },
  workspace: {
    slug: 'workspace',
    name: 'Workforce & Internal Ops',
    shortLabel: 'Workspace',
    description: 'Daily check-ins, company leaves, and internal service requests.',
    employeeHomePath: '/daily-progress',
    adminDashboardPath: '/admin/workspace/dashboard',
    recordLinks: [
      { label: 'Daily Logs', path: '/admin/workspace/daily-logs' },
      { label: 'Leave Requests', path: '/admin/workspace/leave' },
      { label: 'Internal Requests', path: '/admin/workspace/requests' },
    ],
    targetMetrics: [
      { key: 'daily_checkins_submitted', label: 'Daily Check-ins Submitted', unit: 'count' },
      { key: 'internal_requests_resolved', label: 'Internal Requests Resolved', unit: 'count' },
    ],
    assignableDepartment: false,
  },
};
export function isAdminDepartmentSlug(value: string | undefined | null): value is AdminDepartmentSlug {
  return Boolean(value) && ADMIN_DEPARTMENT_SLUGS.includes(value as AdminDepartmentSlug);
}

export function adminDepartmentDashboardPath(slug: AdminDepartmentSlug): string {
  return ADMIN_DEPARTMENT_CONFIGS[slug].adminDashboardPath;
}

export function getAdminDepartmentConfig(slug: string): AdminDepartmentConfig | null {
  return isAdminDepartmentSlug(slug) ? ADMIN_DEPARTMENT_CONFIGS[slug] : null;
}

/** Map an employee's department code to the admin dashboard that manages it. */
export function adminDashboardSlugForDepartment(
  code: string | null | undefined,
): AdminDepartmentSlug {
  const normalized = normalizeDepartmentCode(code ?? undefined);
  switch (normalized) {
    case 'marketing':
    case 'hr':
    case 'finance':
    case 'support':
      return normalized;
    case 'admin':
      return 'workspace';
    case 'sales':
    default:
      return 'sales';
  }
}

// ---------------------------------------------------------------------------
// Period boundaries (Asia/Kathmandu calendar day based, UTC-safe)
// ---------------------------------------------------------------------------

const KATHMANDU_OFFSET_MINUTES = 5 * 60 + 45;

export function toKathmanduDateKey(date: Date = new Date()): string {
  const shifted = new Date(date.getTime() + KATHMANDU_OFFSET_MINUTES * 60_000);
  return shifted.toISOString().slice(0, 10);
}

export function periodStartKey(periodType: TargetPeriodType, referenceDateKey: string): string {
  const [yearStr, monthStr] = referenceDateKey.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  if (periodType === 'year') return `${year}-01-01`;
  if (periodType === 'quarter') {
    const quarterStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
    return `${year}-${String(quarterStartMonth).padStart(2, '0')}-01`;
  }
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

export function periodEndKey(periodType: TargetPeriodType, referenceDateKey: string): string {
  const [yearStr, monthStr] = referenceDateKey.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  if (periodType === 'year') return `${year}-12-31`;
  if (periodType === 'quarter') {
    const quarterStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
    const endDate = new Date(Date.UTC(year, quarterStartMonth + 2, 0));
    return endDate.toISOString().slice(0, 10);
  }
  const endDate = new Date(Date.UTC(year, month, 0));
  return endDate.toISOString().slice(0, 10);
}

export function currentPeriodStart(periodType: TargetPeriodType): string {
  return periodStartKey(periodType, toKathmanduDateKey());
}

export function isDateInPeriod(dateKey: string, startKey: string, endKey: string): boolean {
  const day = (dateKey || '').slice(0, 10);
  return Boolean(day) && day >= startKey && day <= endKey;
}

export function formatPeriodLabel(periodType: TargetPeriodType, startKey: string): string {
  const [year, month] = startKey.split('-');
  if (periodType === 'year') return year;
  if (periodType === 'quarter') {
    const quarter = Math.floor((Number(month) - 1) / 3) + 1;
    return `Q${quarter} ${year}`;
  }
  return `${year}-${month}`;
}

export function resolveTargetProgress(
  actualValue: number,
  targetValue: number,
  periodType: TargetPeriodType,
  startKey: string,
  now: Date = new Date(),
): { progressPct: number; elapsedPct: number; status: TargetProgressStatus } {
  if (!targetValue || targetValue <= 0) {
    return { progressPct: 0, elapsedPct: 0, status: 'not_set' };
  }
  const progressPct = Math.max(0, Math.round((actualValue / targetValue) * 100));
  const start = new Date(`${startKey}T00:00:00Z`).getTime();
  const end = new Date(`${periodEndKey(periodType, startKey)}T23:59:59Z`).getTime();
  const nowMs = now.getTime();
  const elapsedRatio =
    end <= start ? 1 : Math.min(1, Math.max(0, (nowMs - start) / (end - start)));
  const elapsedPct = Math.round(elapsedRatio * 100);

  let status: TargetProgressStatus;
  if (actualValue >= targetValue) status = 'achieved';
  else if (actualValue / targetValue >= elapsedRatio * 0.85) status = 'on_track';
  else if (actualValue / targetValue >= elapsedRatio * 0.5) status = 'at_risk';
  else status = 'behind';

  return { progressPct, elapsedPct, status };
}

export function targetStatusLabel(status: TargetProgressStatus): string {
  switch (status) {
    case 'achieved':
      return 'Achieved';
    case 'on_track':
      return 'On Track';
    case 'at_risk':
      return 'At Risk';
    case 'behind':
      return 'Behind';
    case 'not_set':
    default:
      return 'Not Set';
  }
}

export function targetStatusBadgeClass(status: TargetProgressStatus): string {
  switch (status) {
    case 'achieved':
      return 'crm-badge-emerald';
    case 'on_track':
      return 'crm-badge-blue';
    case 'at_risk':
      return 'crm-badge-amber';
    case 'behind':
      return 'crm-badge-rose';
    case 'not_set':
    default:
      return 'crm-badge-neutral';
  }
}

export function targetLifecycleStatus(value: unknown): TargetLifecycleStatus {
  return value === 'paused' || value === 'archived' ? value : 'active';
}

export function isDepartmentTarget(value: unknown): value is DepartmentTarget {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<DepartmentTarget>;
  return (
    typeof row.id === 'string' &&
    typeof row.department_code === 'string' &&
    typeof row.metric === 'string' &&
    typeof row.period_start === 'string' &&
    Number.isFinite(Number(row.target_value))
  );
}

export function memberBelongsToAdminDepartment(
  profile: Pick<Profile, 'role' | 'department_code' | 'status'>,
  slug: AdminDepartmentSlug,
): boolean {
  if (slug === 'workspace') return true;
  const role = profile.department_code ?? profile.role;
  if (slug === 'operations') {
    return role === 'support' || role === 'ops';
  }
  return role === slug;
}
