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
      'operations',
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
    expect(visibility.canViewEmployeeDirectory).toBe(true);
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

  it('never exposes /admin/* or /daily-progress links to non-admin or non-sales viewers on /overview', () => {
    const opsLead: Profile = {
      id: 'sup-lead',
      email: 'support-lead@digosolution.com',
      full_name: 'Support Lead',
      role: 'ops',
      org_role: 'team_lead',
      status: 'active',
      created_at: now,
      updated_at: now,
    };
    const hrScoped = scopeAdminOverviewSummaryInput(
      {
        ...baseInput,
        profiles: [admin, salesLead, salesEmployee, hrEmployee, opsLead],
        dailyLogs: [
          ...baseInput.dailyLogs,
          {
            id: 'log-hr',
            user_id: 'hr-emp',
            log_date: '2026-12-01',
            calls_count: 0,
            meetings_count: 1,
            followups_completed: 0,
            deals_updated: 0,
            summary_note: 'Reviewed applications',
          },
        ],
      },
      hrEmployee,
    );
    const hrSections = buildAdminOverviewSectionMap(hrScoped, { viewerProfile: hrEmployee });
    expect(hrSections.workspace.hideWorkforceCards).toBe(true);
    expect(hrSections.workspace.hideEmployeesTable).toBe(true);
    expect(hrSections.workspace.employees.map((e) => e.id)).toEqual(['hr-emp']);

    const nonAdminTargets = [
      hrSections.workspace.dashboardPath,
      ...hrSections.workspace.highlights.map((h) => h.to),
      ...(hrSections.workspace.quickLinks ?? []).map((q) => q.to),
      ...hrSections.workspace.recentActivity.map((a) => a.to),
    ].filter((path): path is string => Boolean(path));

    expect(nonAdminTargets.some((path) => path.startsWith('/admin'))).toBe(false);
    expect(nonAdminTargets).not.toContain('/daily-progress');

    const leadSections = buildAdminOverviewSectionMap(
      scopeAdminOverviewSummaryInput(baseInput, salesLead),
      { viewerProfile: salesLead },
    );
    expect(leadSections.sales.dashboardPath).toBe('/dashboard');
    expect(leadSections.workspace.dashboardPath).toBe('/team');
    expect(leadSections.workspace.hideWorkforceCards).toBe(false);
    expect(
      [
        leadSections.sales.dashboardPath,
        ...leadSections.sales.highlights.map((h) => h.to),
        ...(leadSections.sales.quickLinks ?? []).map((q) => q.to),
      ].some((path) => Boolean(path && path.startsWith('/admin'))),
    ).toBe(false);
  });

  it('configures Admin Sales & Operations sections cleanly', () => {
    const opsEmp: Profile = {
      id: 'sup-emp',
      email: 'support@digosolution.com',
      full_name: 'Support Spec',
      role: 'support',
      org_role: 'employee',
      status: 'active',
      created_at: now,
      updated_at: now,
    };
    const inputWithOps: AdminOverviewSummaryInput = {
      ...baseInput,
      profiles: [...baseInput.profiles, opsEmp],
      handoffs: [
        {
          id: 'ht-1',
          deal_id: 'd-1',
          deal_title: 'Deal 1',
          client_id: 'c-1',
          client_name: 'Client 1',
          company_name: 'Acme Nepal',
          deal_value_npr: 100000,
          business_line: 'Digo Solution',
          department: 'ops',
          task_type: 'aws_account_setup',
          title: 'Provision AWS Account',
          description: 'Setup IAM',
          status: 'pending',
          assigned_to: 'sup-emp',
          due_date: '2026-12-10',
          created_at: now,
          updated_at: now,
        },
      ],
    };
    const adminSections = buildAdminOverviewSectionMap(inputWithOps, { viewerProfile: admin });
    expect(adminSections.sales.dashboardPath).toBe('/admin/sales/dashboard');
    expect(adminSections.sales.highlights.map((h) => h.to)).toEqual([
      '/admin/sales/leads',
      '/admin/sales/deals',
      '/admin/sales/partners',
    ]);
    expect(adminSections.operations.employees).toHaveLength(1);
    expect(adminSections.operations.highlights).toHaveLength(3);
    expect(adminSections.operations.recentActivity[0]?.meta).toBe('Acme Nepal · pending');
    expect(adminSections.operations.recentActivity[0]?.meta).not.toContain('?');
  });
});
