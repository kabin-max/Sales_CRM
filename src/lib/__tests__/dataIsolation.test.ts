import { beforeEach, describe, expect, it } from 'vitest';
import { crmStore } from '@/lib/crmStore';
import { TEST_USERS, seedCrmTestState } from './testFixtures';
import { getVisibleNavItems, resolvePermissions } from '@/lib/rbac';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';

function setActivePersona(userId: string) {
  window.localStorage.setItem(SESSION_KEY, userId);
}

describe('Department Sidebar & Individual vs Admin Data Isolation', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await seedCrmTestState();
  });

  it('scopes sidebar navigation items by department and shows all departments only to Admin', () => {
    const adminPaths = getVisibleNavItems(
      resolvePermissions({ role: 'admin', status: 'active' }),
    ).map((i) => i.path);
    expect(adminPaths).toContain('/admin');
    expect(adminPaths).toContain('/admin/team');
    expect(adminPaths).toContain('/admin/permissions');
    expect(adminPaths).toContain('/admin/audit-security');
    expect(adminPaths).toContain('/admin/sales/dashboard');
    expect(adminPaths).toContain('/admin/marketing/dashboard');
    expect(adminPaths).toContain('/admin/hr/dashboard');
    expect(adminPaths).toContain('/admin/finance/dashboard');
    expect(adminPaths).toContain('/admin/support/dashboard');
    expect(adminPaths).toContain('/admin/operations/dashboard');
    expect(adminPaths).toContain('/admin/workspace/dashboard');
    expect(adminPaths).not.toContain('/dashboard');
    expect(adminPaths).not.toContain('/marketing');
    expect(adminPaths).not.toContain('/leads/pipeline');
    expect(adminPaths).not.toContain('/marketing/blogs');
    expect(adminPaths).not.toContain('/hr/leave');
    expect(adminPaths).not.toContain('/finance/aws-cleaner');
    expect(adminPaths).not.toContain('/support/tickets');

    const salesPaths = getVisibleNavItems(
      resolvePermissions({ role: 'sales', status: 'active' }),
    ).map((i) => i.path);
    expect(salesPaths).toContain('/dashboard');
    expect(salesPaths).toContain('/leads/pipeline');
    expect(salesPaths).toContain('/me/leave');
    expect(salesPaths).not.toContain('/admin');
    expect(salesPaths).not.toContain('/admin/team');
    expect(salesPaths).not.toContain('/finance');
    expect(salesPaths).not.toContain('/hr');
    expect(salesPaths).not.toContain('/marketing');
    expect(salesPaths).not.toContain('/support/tickets');

    const mktPaths = getVisibleNavItems(
      resolvePermissions({ role: 'marketing', status: 'active' }),
    ).map((i) => i.path);
    expect(mktPaths).toContain('/marketing');
    expect(mktPaths).toContain('/marketing/blogs');
    expect(mktPaths).toContain('/me/leave');
    expect(mktPaths).not.toContain('/me/profile');
    expect(mktPaths).not.toContain('/profile');
    expect(mktPaths).not.toContain('/dashboard');
    expect(mktPaths).not.toContain('/leads/pipeline');
    expect(mktPaths).not.toContain('/admin');

    const hrPaths = getVisibleNavItems(
      resolvePermissions({ role: 'hr', status: 'active' }),
    ).map((i) => i.path);
    expect(hrPaths).toContain('/hr');
    expect(hrPaths).not.toContain('/hr/employees');
    expect(hrPaths).toContain('/hr/leave');
    expect(hrPaths).not.toContain('/me/profile');
    expect(hrPaths).not.toContain('/profile');
    expect(hrPaths).not.toContain('/dashboard');
    expect(hrPaths).not.toContain('/finance');

    const finPaths = getVisibleNavItems(
      resolvePermissions({ role: 'accounts', status: 'active' }),
    ).map((i) => i.path);
    expect(finPaths).toContain('/finance');
    expect(finPaths).toContain('/handoff');
    expect(finPaths).not.toContain('/leads/pipeline');
    expect(finPaths).not.toContain('/admin');

    const supPaths = getVisibleNavItems(
      resolvePermissions({ role: 'ops', status: 'active' }),
    ).map((i) => i.path);
    expect(supPaths).toContain('/support');
    expect(supPaths).toContain('/support/tickets');
    expect(supPaths).toContain('/handoff');
    expect(supPaths).not.toContain('/clients');
    expect(supPaths).not.toContain('/admin');
  });

  it('shows all departments and all reps data to Admin', async () => {
    setActivePersona(TEST_USERS.ADMIN_AARAV);

    const [clients, deals, leads, perf, handoffs, events] = await Promise.all([
      crmStore.getClients(),
      crmStore.getDeals(),
      crmStore.getLeads(),
      crmStore.getSalesPerformanceSummary(),
      crmStore.getHandoffTasks(),
      crmStore.getCalendarEvents(),
    ]);

    expect(new Set(clients.map((c) => c.owner_id)).size).toBeGreaterThan(1);
    expect(new Set(deals.map((d) => d.owner_id)).size).toBeGreaterThan(1);
    expect(new Set(leads.map((l) => l.owner_id)).size).toBeGreaterThan(1);
    expect(perf.length).toBeGreaterThan(1);
    expect(handoffs.some((h) => h.department === 'ops')).toBe(true);
    expect(handoffs.some((h) => h.department === 'accounts')).toBe(true);
    expect(new Set(events.map((e) => e.ownerId)).size).toBeGreaterThan(1);
  });

  it('isolates Sales employees strictly to their own individual records', async () => {
    setActivePersona(TEST_USERS.SALES_SITA);

    const [clients, deals, leads, activities, perf, events, deleted] = await Promise.all([
      crmStore.getClients(),
      crmStore.getDeals(),
      crmStore.getLeads(),
      crmStore.getActivities(),
      crmStore.getSalesPerformanceSummary(),
      crmStore.getCalendarEvents(),
      crmStore.getDeletedRecords(),
    ]);

    expect(clients.length).toBeGreaterThan(0);
    expect(clients.every((c) => c.owner_id === TEST_USERS.SALES_SITA)).toBe(true);
    expect(deals.length).toBeGreaterThan(0);
    expect(deals.every((d) => d.owner_id === TEST_USERS.SALES_SITA)).toBe(true);
    expect(leads.length).toBeGreaterThan(0);
    expect(leads.every((l) => l.owner_id === TEST_USERS.SALES_SITA)).toBe(true);
    expect(activities.every((a) => a.user_id === TEST_USERS.SALES_SITA)).toBe(true);
    expect(perf).toHaveLength(1);
    expect(perf[0].userId).toBe(TEST_USERS.SALES_SITA);
    expect(events.every((e) => e.ownerId === TEST_USERS.SALES_SITA)).toBe(true);
    expect(deleted.clients).toHaveLength(0);
  });

  it('isolates Support, Finance, Marketing, and HR employees to their own department scope', async () => {
    // Support (ops)
    setActivePersona(TEST_USERS.OPS_NITESH);
    expect(await crmStore.getClients()).toHaveLength(0);
    expect(await crmStore.getDeals()).toHaveLength(0);
    expect(await crmStore.getLeads()).toHaveLength(0);
    expect(await crmStore.getQuotations()).toHaveLength(0);
    expect(await crmStore.getSalesPerformanceSummary()).toHaveLength(0);
    const opsHandoffs = await crmStore.getHandoffTasks();
    expect(opsHandoffs.every((h) => h.department === 'ops')).toBe(true);

    // Finance (accounts)
    setActivePersona(TEST_USERS.ACCOUNTS_SARITA);
    expect(await crmStore.getDeals()).toHaveLength(0);
    expect(await crmStore.getLeads()).toHaveLength(0);
    expect(await crmStore.getSalesPerformanceSummary()).toHaveLength(0);
    const finHandoffs = await crmStore.getHandoffTasks();
    expect(finHandoffs.every((h) => h.department === 'accounts')).toBe(true);
    expect((await crmStore.getClients()).length).toBeGreaterThan(0);

    // Marketing
    setActivePersona(TEST_USERS.MARKETING_AAYUSHA);
    expect(await crmStore.getClients()).toHaveLength(0);
    expect(await crmStore.getDeals()).toHaveLength(0);
    expect(await crmStore.getLeads()).toHaveLength(0);
    expect(await crmStore.getHandoffTasks()).toHaveLength(0);

    // HR
    setActivePersona(TEST_USERS.HR_PRAKASH);
    expect(await crmStore.getClients()).toHaveLength(0);
    expect(await crmStore.getDeals()).toHaveLength(0);
    expect(await crmStore.getLeads()).toHaveLength(0);
    expect(await crmStore.getHandoffTasks()).toHaveLength(0);
  });
});
