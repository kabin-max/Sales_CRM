import { describe, expect, it } from 'vitest';
import {
  resolveAdminOverviewVisibility,
  scopeAdminOverviewSummaryInput,
} from '../adminOverview';
import { buildAdminOverviewSectionMap } from '../adminOverviewSummary';
import type { AdminOverviewSummaryInput } from '../adminOverviewSummaryShared';
import type { Profile } from '@/types/crm';

const now = '2026-01-01T00:00:00.000Z';
const admin: Profile = {
  id: 'admin-1',
  email: 'admin@digosolution.com',
  full_name: 'Admin',
  role: 'admin',
  org_role: 'admin',
  status: 'active',
  created_at: now,
  updated_at: now,
};
const salesLead: Profile = {
  id: 'sales-lead',
  email: 'lead@digosolution.com',
  full_name: 'Sales Lead',
  role: 'sales',
  org_role: 'team_lead',
  status: 'active',
  created_at: now,
  updated_at: now,
};
const salesEmployee: Profile = {
  id: 'sales-emp',
  email: 'rep@digosolution.com',
  full_name: 'Sales Rep',
  role: 'sales',
  org_role: 'employee',
  status: 'active',
  created_at: now,
  updated_at: now,
};
const hrEmployee: Profile = {
  id: 'hr-emp',
  email: 'hr@digosolution.com',
  full_name: 'HR Rep',
  role: 'hr',
  org_role: 'employee',
  status: 'active',
  created_at: now,
  updated_at: now,
};

const baseInput: AdminOverviewSummaryInput = {
  profiles: [admin, salesLead, salesEmployee, hrEmployee],
  clients: [],
  deals: [],
  leads: [],
  handoffs: [],
  dailyLogs: [
    {
      id: 'log-1',
      user_id: 'sales-emp',
      log_date: '2026-12-01',
      calls_count: 3,
      meetings_count: 1,
      followups_completed: 0,
      deals_updated: 0,
      summary_note: 'Done',
    },
  ],
  leaves: [],
  requests: [],
  blogs: [],
  careers: [],
  applications: [],
  partnerLogos: [],
  partnerReviews: [],
  partnerProfiles: [],
  tickets: [],
  inquiries: [],
  consultations: [],
  productQueries: [],
  emailRequests: [],
};

describe('Admin / Team Lead / Employee grouped overview visibility', () => {
  it('gives Admin all six grouped sections and org-wide controls', () => {
    const visibility = resolveAdminOverviewVisibility(admin);
    expect(visibility.visibleSections).toEqual([
      'sales',
      'marketing',
      'hr',
      'finance',
      'support',
      'workspace',
    ]);
    expect(visibility.canViewOrgWide).toBe(true);
    expect(visibility.canViewEmployeeDirectory).toBe(true);
  });

  it('gives Team Lead only own department + workspace', () => {
    const visibility = resolveAdminOverviewVisibility(salesLead);
    expect(visibility.visibleSections).toEqual(['sales', 'workspace']);
    expect(visibility.ownDepartmentSection).toBe('sales');
    expect(visibility.canViewOrgWide).toBe(false);
    expect(visibility.canViewEmployeeDirectory).toBe(false);
  });

  it('gives Employee only My Workspace', () => {
    const visibility = resolveAdminOverviewVisibility(salesEmployee);
    expect(visibility.visibleSections).toEqual(['workspace']);
    expect(visibility.title).toBe('My Workspace Overview');
    expect(visibility.canViewOrgWide).toBe(false);
  });

  it('scopes summary data so other departments do not leak to Team Lead/Employee', () => {
    const leadInput = scopeAdminOverviewSummaryInput(baseInput, salesLead);
    expect(leadInput.profiles.map((p) => p.id).sort()).toEqual(['sales-emp', 'sales-lead']);
    expect(leadInput.dailyLogs).toHaveLength(1);

    const employeeInput = scopeAdminOverviewSummaryInput(baseInput, salesEmployee);
    expect(employeeInput.profiles.map((p) => p.id)).toEqual(['sales-emp']);
    expect(employeeInput.dailyLogs).toHaveLength(1);

    const sections = buildAdminOverviewSectionMap(employeeInput);
    expect(sections.workspace.employees.map((e) => e.id)).toEqual(['sales-emp']);
    expect(sections.sales.employees).toHaveLength(1);
  });
});
