import type { Profile } from '@/types/crm';
import { departmentDisplayName, normalizeDepartmentCode } from '@/lib/rbac';
import { paginate, matchesSearch, matchesDateRange, sortBy } from './utils';
import type { AdminListQuery, AdminListResult, AdminRecord } from './types';

export function ownerFields(profile?: Profile | null) {
  return {
    ownerId: profile?.id ?? null,
    ownerName: profile?.full_name || profile?.fullName || profile?.email || 'Unassigned',
    ownerEmail: profile?.email || '',
    ownerDepartment: profile
      ? departmentDisplayName(normalizeDepartmentCode(profile.department_code ?? profile.role))
      : 'Unassigned',
  };
}

export function applyFilters<T extends AdminRecord>(rows: T[], query: AdminListQuery): T[] {
  return rows.filter((row) => {
    if (query.ownerId && row.ownerId !== query.ownerId) return false;
    if (query.status && row.status !== query.status) return false;
    if (query.source && row.source !== query.source) return false;
    if (!matchesDateRange(row.date, query.dateFrom, query.dateTo)) return false;
    if (query.search && !matchesSearch(row.searchText, query.search)) return false;
    return true;
  });
}

export function humanizeAdminValue(value: string): string {
  const normalized = String(value || '').trim();
  const labels: Record<string, string> = {
    new: 'Waiting Call',
    contacted: 'Spoken To',
    qualified: 'Interested',
    converted: 'Onboarded',
    disqualified: 'Not Interested',
    phone_call: 'Phone call',
    cold_call: 'Cold call',
    follow_up: 'Follow-up',
    website: 'Website form',
    whatsapp: 'WhatsApp',
    linkedin: 'LinkedIn outreach',
    referral: 'Referral',
    walk_in: 'Walk-in / Office visit',
    partner: 'Channel partner',
    other: 'Other source',
    aws_event: 'AWS user group / event',
    event: 'Conference or event',
    college: 'College / University',
  };
  return labels[normalized] || normalized.replace(/_/g, ' ');
}

export function makeSummary(rows: AdminRecord[], label: string) {
  const statuses = new Map<string, number>();
  const owners = new Map<string, { name: string; count: number }>();
  for (const row of rows) {
    statuses.set(row.status, (statuses.get(row.status) ?? 0) + 1);
    if (row.ownerId) {
      const current = owners.get(row.ownerId) ?? { name: row.ownerName, count: 0 };
      current.count += 1;
      owners.set(row.ownerId, current);
    }
  }
  return [
    { label: `Total ${label}`, value: rows.length, tone: 'blue' as const },
    ...Array.from(statuses.entries()).slice(0, 3).map(([status, count]) => ({
      label: humanizeAdminValue(status),
      value: count,
      tone: 'neutral' as const,
    })),
    // In the employee list every row is its own person, so counts per person say nothing.
    ...(label === 'employees' ? [] : Array.from(owners.entries())).slice(0, 2).map(([, owner]) => ({
      label: owner.name,
      value: owner.count,
      tone: 'neutral' as const,
    })),
  ];
}

export function finish(
  rows: AdminRecord[],
  query: AdminListQuery,
  label: string,
  getSortValue: (row: AdminRecord, key: string) => string | number = (row, key) => {
    if (key === 'owner') return row.ownerName;
    if (key === 'status') return row.status;
    if (key === 'date') return row.date;
    return row.searchText;
  }
): AdminListResult<AdminRecord> {
  const filtered = applyFilters(rows, query);
  const sorted = sortBy(filtered, getSortValue, query.sortBy, query.sortDir);
  return paginate(sorted, query, makeSummary(filtered, label));
}

export function ownerFilterOptions(profiles: Profile[], department?: string) {
  const options = profiles
    .filter(
      (profile) =>
        profile.status === 'active' &&
        (!department || normalizeDepartmentCode(profile.department_code ?? profile.role) === department)
    )
    .map((profile) => ({
      value: profile.id,
      label: `${profile.full_name || profile.fullName || profile.email} · ${profile.email}`,
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return [{ value: 'all', label: 'All employees' }, ...options];
}

export function statusOptions(values: string[]) {
  return [
    { value: 'all', label: 'All statuses' },
    ...Array.from(new Set(values.filter(Boolean))).map((value) => ({
      value,
      label: humanizeAdminValue(value),
    })),
  ];
}

export function sourceOptions(values: Array<string | null | undefined>) {
  const unique = Array.from(new Set(values.filter(Boolean).map(String)));
  return [
    { value: 'all', label: 'All sources' },
    ...unique.map((value) => ({ value, label: humanizeAdminValue(value) })),
  ];
}

export function profileMap(profiles: Profile[]): Map<string, Profile> {
  return new Map(profiles.map((profile) => [profile.id, profile]));
}