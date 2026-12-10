import { beforeEach, describe, expect, it } from 'vitest';
import { crmStore, loadLocalDb } from '@/lib/crmStore';
import { getAdminModuleConfig } from '@/lib/adminList/registry';
import { humanizeAdminValue } from '@/lib/adminList/records';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';
const setActor = (id: string) => window.localStorage.setItem(SESSION_KEY, id);

describe('Admin lead visibility across browser local caches', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await seedCrmTestState();
  });

  it('merges leads created by different Sales employees from the shared dev DB', async () => {
    // Snapshot the authoritative shared dev DB with two Sales employees' leads.
    const serverState = loadLocalDb();
    const sitaLead = serverState.leads.find((lead) => lead.owner_id === TEST_USERS.SALES_SITA)!;
    const bikashLead = serverState.leads.find((lead) => lead.owner_id === TEST_USERS.SALES_BIKASH)!;
    expect(sitaLead).toBeDefined();
    expect(bikashLead).toBeDefined();

    // Simulate an admin browser that has only its own stale lead in localStorage.
    const adminBrowserDb = loadLocalDb();
    adminBrowserDb.leads = [
      {
        ...sitaLead,
        id: 'admin-local-lead',
        name: 'Admin Local Lead',
        owner_id: TEST_USERS.ADMIN_AARAV,
      },
    ];
    adminBrowserDb.auditLogs = [];
    window.localStorage.setItem('digo_sales_crm_db_v5', JSON.stringify(adminBrowserDb));

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/__local_crm_db') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          json: async () => ({ exists: true, state: serverState }),
        } as Response;
      }
      return { ok: true, json: async () => ({ ok: true }) } as Response;
    }) as typeof fetch;

    try {
      await crmStore.syncFromDevServerDb(true);
      setActor(TEST_USERS.ADMIN_AARAV);

      const result = await getAdminModuleConfig('sales-leads')!.load({
        page: 1,
        pageSize: 100,
      });
      const ids = result.rows.map((row) => (row.raw as { id: string }).id);
      expect(ids).toContain('lead-001');
      expect(ids).toContain('lead-002');
      expect(ids).toContain('admin-local-lead');
      expect(result.total).toBe(3);

      const owners = new Set(result.rows.map((row) => row.ownerId));
      expect(owners).toContain(TEST_USERS.SALES_SITA);
      expect(owners).toContain(TEST_USERS.SALES_BIKASH);
      expect(owners).toContain(TEST_USERS.ADMIN_AARAV);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('keeps the employee view scoped after the shared sync', async () => {
    setActor(TEST_USERS.SALES_SITA);
    const ownLeads = await crmStore.getLeads();
    expect(ownLeads.length).toBeGreaterThan(0);
    expect(ownLeads.every((lead) => lead.owner_id === TEST_USERS.SALES_SITA)).toBe(true);
    expect(ownLeads.some((lead) => lead.owner_id === TEST_USERS.SALES_BIKASH)).toBe(false);
  });

  it('uses employee-facing labels for statuses and sources', () => {
    expect(humanizeAdminValue('new')).toBe('Waiting Call');
    expect(humanizeAdminValue('converted')).toBe('Onboarded');
    expect(humanizeAdminValue('phone_call')).toBe('Phone call');
    expect(humanizeAdminValue('cold_call')).toBe('Cold call');
    expect(humanizeAdminValue('follow_up')).toBe('Follow-up');
  });

  it('lists the Sales employees from the fixture in the owner filter options', async () => {
    const config = getAdminModuleConfig('sales-leads')!;
    const options = await config.loadOwnerOptions!();
    expect(options.some((option) => option.label.includes('Sita Sharma'))).toBe(true);
    expect(options.some((option) => option.label.includes('Bikash Thapa'))).toBe(true);
    expect(options.some((option) => option.label.includes('Ramesh KC'))).toBe(true);
  });
});