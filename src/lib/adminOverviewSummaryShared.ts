import {
  DEPARTMENTS,
  departmentDisplayName,
  normalizeDepartmentCode,
  orgRoleDisplayName,
  resolveOrgRole,
} from './rbac';
import { formatCurrency } from './formatters';
import {
  CurrencyCode,
  type Client,
  type DailyProgressLog,
  type Deal,
  type EmailProvisioningRequest,
  type HandoffTask,
  type Lead,
  type Profile,
} from '@/types/crm';
import type {
  CmsBlogPost,
  CmsCareer,
  CmsCareerApplication,
  CmsConsultation,
  CmsInquiry,
  CmsPartnerLogo,
  CmsPartnerProfile,
  CmsPartnerReview,
  CmsProductQuery,
  CmsSupportTicket,
} from '@/types/cms';
import type {
  AdminDomainActivityItem,
  AdminDomainEmployeeRow,
  AdminDomainSummarySectionProps,
} from '@/components/admin/AdminDomainSummarySection';

export interface AdminOverviewWorkspaceItem {
  id: string;
  userId?: string;
  employee: string;
  dept?: string;
  type: string;
  subject?: string;
  reason?: string;
  dates?: string;
  days?: number;
  status: string;
  created?: string;
}

export interface AdminOverviewSummaryInput {
  profiles: readonly Profile[];
  clients: readonly Client[];
  deals: readonly Deal[];
  leads: readonly Lead[];
  handoffs: readonly HandoffTask[];
  dailyLogs: readonly DailyProgressLog[];
  leaves: readonly AdminOverviewWorkspaceItem[];
  requests: readonly AdminOverviewWorkspaceItem[];
  blogs: readonly CmsBlogPost[];
  careers: readonly CmsCareer[];
  applications: readonly CmsCareerApplication[];
  partnerLogos: readonly CmsPartnerLogo[];
  partnerReviews: readonly CmsPartnerReview[];
  partnerProfiles: readonly CmsPartnerProfile[];
  tickets: readonly CmsSupportTicket[];
  inquiries: readonly CmsInquiry[];
  consultations: readonly CmsConsultation[];
  productQueries: readonly CmsProductQuery[];
  emailRequests: readonly EmailProvisioningRequest[];
}

export function isProfileActive(profile: Pick<Profile, 'status'>): boolean {
  return profile.status === 'active';
}

export function profileName(profile: Pick<Profile, 'full_name' | 'fullName' | 'email'>): string {
  return profile.full_name || profile.fullName || profile.email || 'Team Member';
}

export function profileEmail(profile: Pick<Profile, 'email'>): string {
  return (profile.email || '').trim().toLowerCase();
}

export function profileNameKey(profile: Pick<Profile, 'full_name' | 'fullName'>): string {
  return (profile.full_name || profile.fullName || '').trim().toLowerCase();
}

export function departmentOf(profile: Pick<Profile, 'role' | 'department_code'>) {
  return normalizeDepartmentCode(profile.department_code ?? profile.role);
}

export function formatDate(value?: string | null): string {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? String(value).slice(0, 10) : parsed.toLocaleDateString();
}

export function toneForStatus(status: string): AdminDomainActivityItem['statusTone'] {
  const value = status.toLowerCase();
  if (
    [
      'active',
      'approved',
      'paid',
      'published',
      'resolved',
      'closed',
      'logged',
      'completed',
      'provisioned',
      'won',
    ].includes(value)
  ) {
    return 'emerald';
  }
  if (
    [
      'pending',
      'open',
      'new',
      'draft',
      'awaiting_approval',
      'in_progress',
      'assigned',
      'contacted',
      'scheduled',
    ].includes(value)
  ) {
    return 'amber';
  }
  if (['rejected', 'deactivated', 'overdue', 'escalated', 'canceled'].includes(value)) {
    return 'rose';
  }
  return 'neutral';
}

export function buildEmployeeRow(
  profile: Profile,
  progressSummary: string,
): AdminDomainEmployeeRow {
  const orgRole = resolveOrgRole(profile);
  return {
    id: profile.id,
    name: profileName(profile),
    email: profile.email || '',
    roleLabel: orgRoleDisplayName(orgRole),
    orgRole,
    isActive: isProfileActive(profile),
    progressSummary,
  };
}

export function groupMembers(
  profiles: readonly Profile[],
  department: Exclude<ReturnType<typeof normalizeDepartmentCode>, 'admin'>,
): Profile[] {
  return profiles.filter((profile) => departmentOf(profile) === department);
}

export function activeCountOf(members: readonly Profile[]): number {
  return members.filter(isProfileActive).length;
}

export function activityDateOf(value?: string | null): number {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}

export function recent<T>(
  items: readonly T[],
  dateOf: (item: T) => string | undefined,
  limit = 5,
): T[] {
  return [...items]
    .sort((a, b) => activityDateOf(dateOf(b)) - activityDateOf(dateOf(a)))
    .slice(0, limit);
}

export function workspaceSummaryFor(
  input: Pick<AdminOverviewSummaryInput, 'dailyLogs' | 'leaves' | 'requests'>,
  member: Profile,
): string {
  const nameKey = profileNameKey(member);
  const logs = input.dailyLogs.filter((log) => (log.userId || log.user_id) === member.id).length;
  const leaves = input.leaves.filter(
    (leave) => leave.userId === member.id || leave.employee.trim().toLowerCase() === nameKey,
  ).length;
  const requests = input.requests.filter((request) => request.userId === member.id).length;
  return `${logs} logs · ${leaves} leave · ${requests} reqs`;
}

export { DEPARTMENTS, departmentDisplayName, normalizeDepartmentCode };