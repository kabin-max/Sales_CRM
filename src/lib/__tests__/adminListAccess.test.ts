import { beforeEach, describe, expect, it } from 'vitest';
import { crmStore } from '@/lib/crmStore';
import { __setHrActorForTests } from '@/lib/hrms/client';
import { getAdminModuleConfig } from '@/lib/adminList/registry';
import { ADMIN_MODULE_ROUTES } from '@/lib/adminList/routes';
import { getVisibleNavItems, resolvePermissions } from '@/lib/rbac';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';
const setActor = (id: string) => window.localStorage.setItem(SESSION_KEY, id);

describe('Admin-wide module pages and access control', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await seedCrmTestState();
  });

  it('registers every admin module route with a matching config', () => {
    expect(ADMIN_MODULE_ROUTES).toHaveLength(21);
    for (const route of ADMIN_MODULE_ROUTES) {
      const config = getAdminModuleConfig(route.id);
      expect(config, route.id).toBeDefined();
      expect(config?.route).toBe(route.path);
      expect(config?.columns.length).toBeGreaterThan(0);
    }
  });

  it('adds the admin module routes to Admin navigation only', () => {
    const adminPaths = getVisibleNavItems(
      resolvePermissions({ role: 'admin', status: 'active' }),
      { orgRole: 'admin' }
    ).map((item) => item.path);
    for (const route of ADMIN_MODULE_ROUTES) {
      expect(adminPaths).toContain(route.path);
    }

    const salesPaths = getVisibleNavItems(
      resolvePermissions({ role: 'sales', status: 'active' }),
      { orgRole: 'employee' }
    ).map((item) => item.path);
    expect(salesPaths).not.toContain('/admin/sales/leads');
    expect(salesPaths).not.toContain('/admin/support/tickets');
  });

  it('lets Admin load every module and shows records from multiple employees', async () => {
    setActor(TEST_USERS.ADMIN_AARAV);
    __setHrActorForTests({ id: TEST_USERS.ADMIN_AARAV, email: 'admin@digosolution.com', role: 'admin', department_code: 'admin', org_role: 'admin', status: 'active', full_name: 'Admin' });
    const leads = await getAdminModuleConfig('sales-leads')!.load({ page: 1, pageSize: 100 });
    const clients = await getAdminModuleConfig('sales-clients')!.load({ page: 1, pageSize: 100 });
    const followUps = await getAdminModuleConfig('sales-follow-ups')!.load({
      page: 1,
      pageSize: 100,
    });

    expect(leads.rows.map((r) => (r.raw as { id: string }).id).sort()).toEqual(
      ['lead-001', 'lead-002'].sort()
    );
    expect(new Set(leads.rows.map((r) => r.ownerId))).toEqual(
      new Set([TEST_USERS.SALES_SITA, TEST_USERS.SALES_BIKASH])
    );
    expect(new Set(clients.rows.map((r) => r.ownerId))).toEqual(
      new Set([TEST_USERS.SALES_SITA, TEST_USERS.SALES_BIKASH])
    );
    expect(new Set(followUps.rows.map((r) => r.ownerId))).toEqual(
      new Set([TEST_USERS.SALES_SITA, TEST_USERS.SALES_BIKASH])
    );

    for (const route of ADMIN_MODULE_ROUTES) {
      const config = getAdminModuleConfig(route.id)!;
      await expect(config.load({ page: 1, pageSize: 5 })).resolves.toBeDefined();
    }
  });

  it('filters by owner, status, source, search, and paginates', async () => {
    setActor(TEST_USERS.ADMIN_AARAV);
    const config = getAdminModuleConfig('sales-leads')!;

    const sitaOnly = await config.load({
      page: 1,
      pageSize: 100,
      ownerId: TEST_USERS.SALES_SITA,
    });
    expect(sitaOnly.total).toBe(1);
    expect(sitaOnly.rows[0].ownerId).toBe(TEST_USERS.SALES_SITA);

    const newOnly = await config.load({ page: 1, pageSize: 100, status: 'new' });
    expect(newOnly.total).toBe(1);
    expect(newOnly.rows[0].status).toBe('new');

    const referral = await config.load({ page: 1, pageSize: 100, source: 'referral' });
    expect(referral.total).toBe(1);
    expect(referral.rows[0].source).toBe('referral');

    const search = await config.load({ page: 1, pageSize: 100, search: 'Cloud Trek' });
    expect(search.total).toBe(1);
    expect((search.rows[0].raw as { name: string }).name).toBe('Dipendra Lama');

    const page = await config.load({ page: 1, pageSize: 1 });
    expect(page.total).toBe(2);
    expect(page.rows).toHaveLength(1);
  });

  it('blocks non-admin users from every admin module loader', async () => {
    setActor(TEST_USERS.SALES_SITA);
    for (const route of ADMIN_MODULE_ROUTES) {
      const config = getAdminModuleConfig(route.id)!;
      await expect(config.load({ page: 1, pageSize: 5 })).rejects.toThrow(/FORBIDDEN/);
    }
  });

  it('keeps employee-side reads scoped to their own records', async () => {
    setActor(TEST_USERS.SALES_SITA);
    const ownLeads = await crmStore.getLeads();
    const ownClients = await crmStore.getClients();
    expect(ownLeads.every((lead) => lead.owner_id === TEST_USERS.SALES_SITA)).toBe(true);
    expect(ownClients.every((client) => client.owner_id === TEST_USERS.SALES_SITA)).toBe(true);
    expect(ownLeads.some((lead) => lead.owner_id === TEST_USERS.SALES_BIKASH)).toBe(false);
  });
});