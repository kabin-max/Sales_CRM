import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_PERMISSION_CODES,
  DEFAULT_DEPARTMENT_PERMISSIONS,
  DEPARTMENTS,
  PERMISSIONS,
  departmentHomePath,
  getVisibleNavItems,
  hasPermission,
  normalizeDepartmentCode,
  resolvePermissions,
} from '@/lib/rbac';
import type { DepartmentCode } from '@/types/crm';

describe('RBAC permissions & SQL parity', () => {
  const sql005 = readFileSync(
    resolve(process.cwd(), 'supabase/migrations/005_employee_platform.sql'),
    'utf8',
  );
  const sql010 = readFileSync(
    resolve(process.cwd(), 'supabase/migrations/010_email_provisioning_requests.sql'),
    'utf8',
  );

  it('keeps PERMISSIONS in exact sync with migrations 005 and 010', () => {
    const insert005 = sql005.match(
      /INSERT INTO public\.permissions \(code, module, description\) VALUES([\s\S]*?)ON CONFLICT/,
    );
    const insert010 = sql010.match(
      /INSERT INTO public\.permissions \(code, module, description\) VALUES([\s\S]*?)ON CONFLICT/,
    );
    expect(insert005).not.toBeNull();
    expect(insert010).not.toBeNull();

    const sqlCodes = [
      ...Array.from(insert005![1].matchAll(/\('([a-z_]+\.[a-z_]+)',\s*'([a-z_]+)',/g)).map((m) => m[1]),
      ...Array.from(insert010![1].matchAll(/\('([a-z_]+\.[a-z_]+)',\s*'([a-z_]+)',/g)).map((m) => m[1]),
    ];

    expect(new Set(sqlCodes)).toEqual(new Set(ALL_PERMISSION_CODES));
    expect(sqlCodes.length).toBe(ALL_PERMISSION_CODES.length);
  });

  it('keeps DEFAULT_DEPARTMENT_PERMISSIONS in exact sync with migrations 005 and 010', () => {
    const grant005 = sql005.match(
      /INSERT INTO public\.department_permissions \(department_id, permission_code\)\s*SELECT d\.id, g\.code\s*FROM \(VALUES([\s\S]*?)\) AS g/,
    );
    const grant010 = sql010.match(
      /INSERT INTO public\.department_permissions \(department_id, permission_code\)[\s\S]*?VALUES([\s\S]*?)\) AS g/,
    );
    expect(grant005).not.toBeNull();
    expect(grant010).not.toBeNull();

    const sqlCommon = Array.from(
      sql005
        .match(/INSERT INTO public\.permissions[\s\S]*?ON CONFLICT/)![0]
        .matchAll(/\('([a-z_]+\.[a-z_]+)',\s*'common',/g),
    ).map((m) => m[1]);

    const sqlGrantsByDept = new Map<string, Set<string>>();
    for (const block of [grant005![1], grant010![1]]) {
      for (const m of block.matchAll(/\('([a-z_]+)',\s*'([a-z_]+\.[a-z_]+)'\)/g)) {
        const [, dept, code] = m;
        if (!sqlGrantsByDept.has(dept)) sqlGrantsByDept.set(dept, new Set());
        sqlGrantsByDept.get(dept)!.add(code);
      }
    }

    for (const dept of DEPARTMENTS) {
      if (dept.code === 'admin') {
        expect(new Set(DEFAULT_DEPARTMENT_PERMISSIONS.admin)).toEqual(new Set(ALL_PERMISSION_CODES));
        continue;
      }
      const expected = new Set([...(sqlGrantsByDept.get(dept.code) ?? []), ...sqlCommon]);
      expect(new Set(DEFAULT_DEPARTMENT_PERMISSIONS[dept.code as DepartmentCode])).toEqual(expected);
    }
  });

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
    expect(supportNav).not.toContain('/leads');

    const salesNav = getVisibleNavItems(resolvePermissions({ role: 'sales', status: 'active' })).map(
      (i) => i.path,
    );
    expect(salesNav).toContain('/dashboard');
    expect(salesNav).toContain('/leads');
    expect(salesNav).toContain('/support/inquiries'); // inquiry.view_assigned
    expect(salesNav).not.toContain('/support/tickets');
    expect(salesNav).not.toContain('/finance/billing');
    expect(salesNav).not.toContain('/hr/leave');
  });
});
