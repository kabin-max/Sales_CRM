import { describe, expect, it } from 'vitest';
import type { Profile } from '@/types/crm';
import { assertActorHasPermission, assertActorInDepartment } from '@/lib/rbac/actorGuard';
import { PERMISSIONS } from '@/lib/rbac/permissions';

function profile(overrides: Partial<Profile>): Profile {
  return {
    id: 'actor-1',
    email: 'actor@digosolution.com',
    full_name: 'Actor',
    role: 'sales',
    status: 'active',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

describe('Backend actor permission guard', () => {
  it('rejects missing and deactivated actors before checking permissions', () => {
    expect(() => assertActorHasPermission(null, PERMISSIONS.LEAD_MANAGE)).toThrow(/UNAUTHORIZED/);
    expect(() =>
      assertActorHasPermission(
        profile({ status: 'deactivated' }),
        PERMISSIONS.LEAD_MANAGE,
      ),
    ).toThrow(/ACCOUNT_DEACTIVATED/);
  });

  it('rejects a role that lacks the required permission with FORBIDDEN', () => {
    const employee = profile({ org_role: 'employee', department_code: 'sales' });
    expect(() =>
      assertActorHasPermission(employee, PERMISSIONS.HIRE_REQUEST_CREATE),
    ).toThrow(/FORBIDDEN/);
  });

  it('accepts a department employee for their department permission', () => {
    const hrEmployee = profile({
      role: 'hr',
      department_code: 'hr',
      org_role: 'employee',
    });
    const context = assertActorHasPermission(hrEmployee, PERMISSIONS.HIRE_REQUEST_CREATE);
    expect(context.department).toBe('hr');
    expect(context.orgRole).toBe('employee');
  });

  it('lets Admin pass every permission and department check', () => {
    const admin = profile({ role: 'admin', department_code: 'admin', org_role: 'admin' });
    const context = assertActorHasPermission(admin, [
      PERMISSIONS.HIRE_REQUEST_MANAGE,
      PERMISSIONS.PAYROLL_APPROVE,
    ]);
    expect(context.orgRole).toBe('admin');
    expect(() => assertActorInDepartment(context, 'finance')).not.toThrow();
  });

  it('blocks a Team Lead from acting on another department', () => {
    const salesLead = profile({
      role: 'sales',
      department_code: 'sales',
      org_role: 'team_lead',
    });
    const context = assertActorHasPermission(salesLead, PERMISSIONS.TARGET_MANAGE);
    expect(() => assertActorInDepartment(context, 'sales')).not.toThrow();
    expect(() => assertActorInDepartment(context, 'marketing')).toThrow(/FORBIDDEN/);
  });

  it('does not let an employee use a Team-Lead-only department action', () => {
    const hrEmployee = profile({
      role: 'hr',
      department_code: 'hr',
      org_role: 'employee',
    });
    const context = assertActorHasPermission(hrEmployee, PERMISSIONS.EMPLOYEE_EDIT_HR);
    expect(() =>
      assertActorInDepartment(context, 'hr', { allowTeamLead: false }),
    ).not.toThrow();
    const salesLead = profile({
      role: 'sales',
      department_code: 'sales',
      org_role: 'team_lead',
    });
    const leadContext = assertActorHasPermission(salesLead, PERMISSIONS.TARGET_MANAGE);
    expect(() =>
      assertActorInDepartment(leadContext, 'sales', { allowTeamLead: false }),
    ).toThrow(/FORBIDDEN/);
  });
});