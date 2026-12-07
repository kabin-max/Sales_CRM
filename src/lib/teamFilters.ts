import { DEPARTMENTS, departmentDisplayName, normalizeDepartmentCode } from './rbac';
import type { DepartmentCode, Profile } from '@/types/crm';

export type TeamDepartmentFilter = 'all' | DepartmentCode;
export type TeamStatusFilter = 'all' | 'active' | 'inactive';

export interface TeamDirectoryFilters {
  department: TeamDepartmentFilter;
  status: TeamStatusFilter;
  search?: string;
}

const DEPARTMENT_CODES = new Set<string>(DEPARTMENTS.map((d) => d.code));

/** Parses the `department` drill-down query value into a safe department filter. */
export function parseTeamDepartmentFilter(value?: string | null): TeamDepartmentFilter {
  const normalized = (value || '').trim().toLowerCase();
  if (!normalized || normalized === 'all') return 'all';
  return DEPARTMENT_CODES.has(normalized) ? (normalized as DepartmentCode) : 'all';
}

/**
 * Parses the `status` drill-down query value.
 * Both `inactive` and the legacy `deactivated` drill-down value map to the
 * "not active" bucket so admin headcount links stay consistent.
 */
export function parseTeamStatusFilter(value?: string | null): TeamStatusFilter {
  const normalized = (value || '').trim().toLowerCase();
  if (normalized === 'active') return 'active';
  if (normalized === 'inactive' || normalized === 'deactivated') return 'inactive';
  return 'all';
}

export function profileMatchesStatusFilter(
  profile: Pick<Profile, 'status'>,
  status: TeamStatusFilter,
): boolean {
  if (status === 'all') return true;
  if (status === 'active') return profile.status === 'active';
  return profile.status !== 'active';
}

export function profileMatchesDepartmentFilter(
  profile: Pick<Profile, 'role' | 'department_code'>,
  department: TeamDepartmentFilter,
): boolean {
  if (department === 'all') return true;
  return normalizeDepartmentCode(profile.department_code ?? profile.role) === department;
}

export function profileMatchesSearch(
  profile: Pick<Profile, 'full_name' | 'fullName' | 'email' | 'role'>,
  search: string,
): boolean {
  const q = search.trim().toLowerCase();
  if (!q) return true;
  const fullName = (profile.fullName || profile.full_name || '').toLowerCase();
  const email = (profile.email || '').toLowerCase();
  const dept = departmentDisplayName(profile.role).toLowerCase();
  return fullName.includes(q) || email.includes(q) || dept.includes(q);
}

/** Applies all Team directory drill-down filters (department + status + search). */
export function filterTeamProfiles(
  profiles: readonly Profile[],
  filters: TeamDirectoryFilters,
): Profile[] {
  return profiles.filter(
    (profile) =>
      profileMatchesDepartmentFilter(profile, filters.department) &&
      profileMatchesStatusFilter(profile, filters.status) &&
      profileMatchesSearch(profile, filters.search || ''),
  );
}

export function statusQueryParamValue(status: TeamStatusFilter): string | null {
  if (status === 'active') return 'active';
  if (status === 'inactive') return 'deactivated';
  return null;
}

export function teamFilterStatusLabel(status: TeamStatusFilter): string {
  switch (status) {
    case 'active':
      return 'Active';
    case 'inactive':
      return 'Inactive';
    default:
      return 'All Statuses';
  }
}

