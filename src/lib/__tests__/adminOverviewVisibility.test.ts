import { beforeEach, describe, expect, it } from 'vitest';
import {
  parseTeamDepartmentFilter,
  parseTeamStatusFilter,
  filterTeamProfiles,
  profileMatchesStatusFilter,
} from '../teamFilters';
import type { Profile } from '@/types/crm';

const profiles: Profile[] = [
  {
    id: 'admin-1',
    email: 'admin@digosolution.com',
    full_name: 'Admin User',
    role: 'admin',
    org_role: 'admin',
    status: 'active',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'sales-lead',
    email: 'lead@digosolution.com',
    full_name: 'Sales Lead',
    role: 'sales',
    org_role: 'team_lead',
    status: 'active',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'sales-emp',
    email: 'rep@digosolution.com',
    full_name: 'Sales Rep',
    role: 'sales',
    org_role: 'employee',
    status: 'deactivated',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'hr-emp',
    email: 'hr@digosolution.com',
    full_name: 'HR Rep',
    role: 'hr',
    org_role: 'employee',
    status: 'active',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  },
];

describe('Team directory drill-down filters', () => {
  beforeEach(() => {
    // Pure helper tests only; no store state required.
  });

  it('parses department and status query params safely', () => {
    expect(parseTeamDepartmentFilter('sales')).toBe('sales');
    expect(parseTeamDepartmentFilter('HR')).toBe('hr');
    expect(parseTeamDepartmentFilter('bogus')).toBe('all');
    expect(parseTeamDepartmentFilter(null)).toBe('all');

    expect(parseTeamStatusFilter('active')).toBe('active');
    expect(parseTeamStatusFilter('inactive')).toBe('inactive');
    expect(parseTeamStatusFilter('deactivated')).toBe('inactive');
    expect(parseTeamStatusFilter('anything-else')).toBe('all');
  });

  it('filters by department, status, and search together', () => {
    expect(
      filterTeamProfiles(profiles, { department: 'sales', status: 'all' }).map((p) => p.id),
    ).toEqual(['sales-lead', 'sales-emp']);

    expect(
      filterTeamProfiles(profiles, { department: 'all', status: 'active' }).map((p) => p.id),
    ).toEqual(['admin-1', 'sales-lead', 'hr-emp']);

    expect(
      filterTeamProfiles(profiles, { department: 'sales', status: 'inactive' }).map((p) => p.id),
    ).toEqual(['sales-emp']);

    expect(
      filterTeamProfiles(profiles, {
        department: 'all',
        status: 'all',
        search: 'hr@digosolution.com',
      }).map((p) => p.id),
    ).toEqual(['hr-emp']);

    expect(
      profileMatchesStatusFilter({ status: 'invited' }, 'inactive'),
    ).toBe(true);
  });
});
