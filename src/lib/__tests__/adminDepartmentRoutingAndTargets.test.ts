import { beforeEach, describe, expect, it } from 'vitest';
import {
  ADMIN_DEPARTMENT_CONFIGS,
  ADMIN_DEPARTMENT_SLUGS,
  adminDashboardSlugForDepartment,
  adminDepartmentDashboardPath,
  getAdminDepartmentConfig,
  isAdminDepartmentSlug,
  periodEndKey,
  periodStartKey,
  resolveTargetProgress,
} from '../adminDepartments';
import { loadAdminDepartmentDashboard } from '../adminDepartmentDashboardService';
import { crmStore } from '../crmStore';
import { getVisibleNavItems, resolvePermissions } from '../rbac';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';

function setActivePersona(userId: string) {
  window.localStorage.setItem(SESSION_KEY, userId);
}

describe('Admin department routing & targets', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await seedCrmTestState();
  });

  it('registers all seven admin management dashboards with unique paths', () => {
    expect(ADMIN_DEPARTMENT_SLUGS).toEqual([
      'sales',
      'marketing',
      'hr',
      'finance',
      'support',
      'operations',
      'workspace',
    ]);

    const paths = ADMIN_DEPARTMENT_SLUGS.map((slug) => adminDepartmentDashboardPath(slug));
    expect(new Set(paths).size).toBe(ADMIN_DEPARTMENT_SLUGS.length);
    for (const slug of ADMIN_DEPARTMENT_SLUGS) {
      expect(paths).toContain(`/admin/${slug}/dashboard`);
      expect(getAdminDepartmentConfig(slug)?.targetMetrics.length).toBeGreaterThan(0);
    }
  });

  it('resolves admin dashboard slugs for employee departments and guards unknown slugs', () => {
    expect(isAdminDepartmentSlug('sales')).toBe(true);
    expect(isAdminDepartmentSlug('nope')).toBe(false);
    expect(adminDashboardSlugForDepartment('marketing')).toBe('marketing');
    expect(adminDashboardSlugForDepartment('hr')).toBe('hr');
    expect(adminDashboardSlugForDepartment('finance')).toBe('finance');
    expect(adminDashboardSlugForDepartment('support')).toBe('support');
    expect(adminDashboardSlugForDepartment('ops')).toBe('support');
    expect(adminDashboardSlugForDepartment('admin')).toBe('workspace');
    expect(adminDashboardSlugForDepartment('unknown')).toBe('sales');
  });

  it('hides employee portal home routes from Admin and admin routes from employees', () => {
    const adminNav = getVisibleNavItems(resolvePermissions({ role: 'admin', status: 'active' }), {
      orgRole: 'admin',
      includeAdminSubItems: true,
    }).map((item) => item.path);

    expect(adminNav).toContain('/admin/sales/dashboard');
    expect(adminNav).toContain('/admin/operations/dashboard');
    expect(adminNav).toContain('/admin/workspace/dashboard');
    expect(adminNav).not.toContain('/dashboard');
    expect(adminNav).not.toContain('/marketing');
    expect(adminNav).not.toContain('/hr');
    expect(adminNav).not.toContain('/finance');
    expect(adminNav).not.toContain('/support');

    const salesNav = getVisibleNavItems(resolvePermissions({ role: 'sales', status: 'active' }), {
      orgRole: 'employee',
    }).map((item) => item.path);
    expect(salesNav).toContain('/dashboard');
    expect(salesNav).not.toContain('/admin/sales/dashboard');
    expect(salesNav).not.toContain('/admin');
  });

  it('computes period boundaries and target pace statuses', () => {
    expect(periodStartKey('month', '2026-12-07')).toBe('2026-12-01');
    expect(periodEndKey('month', '2026-12-01')).toBe('2026-12-31');
    expect(periodStartKey('quarter', '2026-12-07')).toBe('2026-10-01');
    expect(periodEndKey('quarter', '2026-10-01')).toBe('2026-12-31');
    expect(periodStartKey('year', '2026-12-07')).toBe('2026-01-01');
    expect(periodEndKey('year', '2026-01-01')).toBe('2026-12-31');

    const start = '2026-12-01';
    const midMonth = new Date('2026-12-16T00:00:00Z');
    const achieved = resolveTargetProgress(100, 100, 'month', start, midMonth);
    expect(achieved.progressPct).toBe(100);
    expect(achieved.status).toBe('achieved');

    const onTrack = resolveTargetProgress(60, 100, 'month', start, midMonth);
    expect(onTrack.progressPct).toBe(60);
    expect(onTrack.status).toBe('on_track');

    const behind = resolveTargetProgress(10, 100, 'month', start, midMonth);
    expect(behind.status).toBe('behind');

    const notSet = resolveTargetProgress(10, 0, 'month', start, midMonth);
    expect(notSet.status).toBe('not_set');
  });
  it('persists department targets and blocks non-admin writes', async () => {
    setActivePersona(TEST_USERS.ADMIN_AARAV);
    const periodStart = periodStartKey('month', '2026-12-07');

    const created = await crmStore.upsertDepartmentTarget({
      department_code: 'sales',
      period_type: 'month',
      period_start: periodStart,
      metric: 'revenue_npr',
      target_value: 1500000,
    });
    expect(created.target_value).toBe(1500000);

    const updated = await crmStore.upsertDepartmentTarget({
      department_code: 'sales',
      period_type: 'month',
      period_start: periodStart,
      metric: 'revenue_npr',
      target_value: 1750000,
    });
    expect(updated.id).toBe(created.id);
    expect(updated.target_value).toBe(1750000);

    const rows = await crmStore.listDepartmentTargets({ department_code: 'sales' });
    expect(rows).toHaveLength(1);
    expect(rows[0].target_value).toBe(1750000);

    await crmStore.deleteDepartmentTarget(created.id);
    expect(await crmStore.listDepartmentTargets({ department_code: 'sales' })).toHaveLength(0);

    setActivePersona(TEST_USERS.SALES_SITA);
    await expect(
      crmStore.upsertDepartmentTarget({
        department_code: 'sales',
        period_type: 'month',
        period_start: periodStart,
        metric: 'revenue_npr',
        target_value: 500,
      }),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('persists employee targets, dual-writes sales targets, and blocks non-admin writes', async () => {
    setActivePersona(TEST_USERS.ADMIN_AARAV);
    const periodStart = periodStartKey('month', '2026-12-07');

    const employeeTarget = await crmStore.upsertEmployeeTarget({
      user_id: TEST_USERS.SALES_SITA,
      department_code: 'sales',
      period_type: 'month',
      period_start: periodStart,
      metric: 'revenue_npr',
      target_value: 900000,
    });
    expect(employeeTarget.user_id).toBe(TEST_USERS.SALES_SITA);

    const targets = await crmStore.listEmployeeTargets({
      user_id: TEST_USERS.SALES_SITA,
      period_type: 'month',
      period_start: periodStart,
    });
    expect(targets).toHaveLength(1);
    expect(targets[0].metric).toBe('revenue_npr');

    const salesTargets = await crmStore.getSalesTargets(2026, 12);
    const mirrored = salesTargets.find((row) => row.userId === TEST_USERS.SALES_SITA);
    expect(mirrored?.targetAmountNpr).toBe(900000);

    setActivePersona(TEST_USERS.SALES_SITA);
    await expect(
      crmStore.upsertEmployeeTarget({
        user_id: TEST_USERS.SALES_SITA,
        department_code: 'sales',
        period_type: 'month',
        period_start: periodStart,
        metric: 'revenue_npr',
        target_value: 1000,
      }),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('loads every department dashboard with scoped data and target rows', async () => {
    setActivePersona(TEST_USERS.ADMIN_AARAV);
    const periodStart = periodStartKey('month', '2026-12-07');

    for (const slug of ADMIN_DEPARTMENT_SLUGS) {
      const dashboard = await loadAdminDepartmentDashboard({
        slug,
        periodType: 'month',
        periodStart,
      });
      expect(dashboard.config).toBe(ADMIN_DEPARTMENT_CONFIGS[slug]);
      expect(dashboard.periodLabel).toBe('2026-12');
      expect(dashboard.targets.length).toBe(dashboard.config.targetMetrics.length);
      expect(dashboard.targets.every((row) => row.status === 'not_set')).toBe(true);
      expect(dashboard.kpis.length).toBeGreaterThan(0);
    }

    const sales = await loadAdminDepartmentDashboard({
      slug: 'sales',
      periodType: 'month',
      periodStart,
    });
    expect(sales.members.length).toBeGreaterThanOrEqual(3);
    expect(sales.employees.every((row) => row.profile.role === 'sales')).toBe(true);
  });
});
