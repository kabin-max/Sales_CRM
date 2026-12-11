import { describe, expect, it } from 'vitest';
import {
  ALL_PERMISSION_CODES,
  PERMISSIONS,
  departmentHomePath,
  getVisibleNavItems,
  hasPermission,
  normalizeDepartmentCode,
  resolvePermissions,
} from '@/lib/rbac';

describe('RBAC permissions & SQL parity', () => {
  it('maps legacy CRM roles (accounts -> finance, ops -> support)', () => {
    expect(normalizeDepartmentCode('accounts')).toBe('finance');
    expect(normalizeDepartmentCode('ops')).toBe('support');
    expect(normalizeDepartmentCode('admin')).toBe('admin');
    expect(normalizeDepartmentCode('sales')).toBe('sales');
    expect(normalizeDepartmentCode('marketing')).toBe('marketing');
    expect(normalizeDepartmentCode('hr')).toBe('hr');
    expect(departmentHomePath('accounts')).toBe('/finance');
    expect(departmentHomePath('ops')).toBe('/support');
  });

  it('denies all permissions when profile is missing or deactivated', () => {
    expect(resolvePermissions(null).size).toBe(0);
    expect(
      resolvePermissions({ role: 'admin', status: 'deactivated' }).size,
    ).toBe(0);
  });

  it('grants all permissions to active admin and department-scoped permissions to staff', () => {
    const adminPerms = resolvePermissions({ role: 'admin', status: 'active' });
    expect(hasPermission(adminPerms, ALL_PERMISSION_CODES, 'all')).toBe(true);

    const supportPerms = resolvePermissions({ role: 'ops', status: 'active' });
    expect(hasPermission(supportPerms, PERMISSIONS.TICKET_MANAGE)).toBe(true);
    expect(hasPermission(supportPerms, PERMISSIONS.INVOICE_MANAGE)).toBe(false);
    expect(hasPermission(supportPerms, PERMISSIONS.LEAD_MANAGE)).toBe(false);
    expect(hasPermission(supportPerms, PERMISSIONS.LEAVE_APPLY)).toBe(true);
  });

  it('prefers live server permission overrides for non-admin departments', () => {
    const customSales = resolvePermissions(
      { role: 'sales', status: 'active' },
      [PERMISSIONS.LEAD_MANAGE, PERMISSIONS.LEAVE_APPLY],
    );
    expect(hasPermission(customSales, PERMISSIONS.LEAD_MANAGE)).toBe(true);
    expect(hasPermission(customSales, PERMISSIONS.QUOTATION_MANAGE)).toBe(false);
  });

  it('filters navigation items strictly by granted permissions', () => {
    const supportNav = getVisibleNavItems(resolvePermissions({ role: 'support', status: 'active' })).map(
      (i) => i.path,
    );
    expect(supportNav).toContain('/support');
    expect(supportNav).toContain('/support/tickets');
    expect(supportNav).toContain('/me/leave');
    expect(supportNav).not.toContain('/admin');
    expect(supportNav).not.toContain('/finance/billing');
    expect(supportNav).not.toContain('/leads/pipeline');

    const salesNav = getVisibleNavItems(resolvePermissions({ role: 'sales', status: 'active' })).map(
      (i) => i.path,
    );
    expect(salesNav).toContain('/dashboard');
    expect(salesNav).toContain('/leads/pipeline');
    expect(salesNav).toContain('/support/inquiries'); // inquiry.view_assigned
    expect(salesNav).not.toContain('/support/tickets');
    expect(salesNav).not.toContain('/finance/billing');
    expect(salesNav).not.toContain('/hr/leave');
  });

  it('shows Invoices & Billing to finance employees and team leads', () => {
    for (const orgRole of ['employee', 'team_lead'] as const) {
      const perms = resolvePermissions({ role: 'finance', department_code: 'finance', org_role: orgRole, status: 'active' });
      const nav = getVisibleNavItems(perms, { orgRole }).map((i) => i.path);
      expect(nav, orgRole).toContain('/finance/billing');
      expect(nav, orgRole).toContain('/finance/aws-cleaner');
    }
  });
});
