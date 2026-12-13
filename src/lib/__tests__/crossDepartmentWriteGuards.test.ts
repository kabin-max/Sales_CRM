/**
 * Server-side (data-layer) write guards: a user must not be able to change
 * records outside their department or team by calling the store directly,
 * even when the UI would never offer the action.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { crmService, loadLocalDb, saveLocalDb } from '@/lib/crmStore';
import type { OrgRole } from '@/types/crm';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

function setOrgRole(id: string, orgRole: OrgRole) {
  const db = loadLocalDb();
  db.profiles.find((p) => p.id === id)!.org_role = orgRole;
  saveLocalDb(db);
}

const newLead = (n: number, owner_id?: string) => ({
  name: `Guard Lead ${n}`,
  company_name: `Guard Co ${n}`,
  phone: `+977-986${String(1000000 + n).padStart(7, '0')}`,
  email: `guard.${n}@example.com`,
  city: 'Kathmandu',
  source: 'website' as const,
  interests: ['AWS resale/billing'] as never,
  owner_id,
});

beforeEach(async () => {
  await seedCrmTestState();
});

describe('cross-department write guards', () => {
  it('only Sales (or Admin) can create leads and clients', async () => {
    await expect(
      crmService.createLead(TEST_USERS.MARKETING_AAYUSHA, newLead(1) as never)
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(
      crmService.createClient(TEST_USERS.ACCOUNTS_SARITA, {
        company_name: 'Finance Made Co',
        contact_name: 'Someone',
        phone: '+977-9861111111',
      } as never)
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('a Sales Team Lead can assign a new lead within the team but not outside Sales', async () => {
    setOrgRole(TEST_USERS.SALES_RAMESH, 'team_lead');
    const lead = await crmService.createLead(
      TEST_USERS.SALES_RAMESH,
      newLead(2, TEST_USERS.SALES_SITA) as never
    );
    expect(lead.owner_id).toBe(TEST_USERS.SALES_SITA);

    await expect(
      crmService.createLead(TEST_USERS.SALES_RAMESH, newLead(3, TEST_USERS.HR_PRAKASH) as never)
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('an employee asking to assign someone else still owns the lead', async () => {
    const lead = await crmService.createLead(
      TEST_USERS.SALES_SITA,
      newLead(4, TEST_USERS.SALES_BIKASH) as never
    );
    expect(lead.owner_id).toBe(TEST_USERS.SALES_SITA);
  });

  it('a non-Sales Team Lead cannot delete a Sales lead', async () => {
    const lead = await crmService.createLead(TEST_USERS.SALES_SITA, newLead(5) as never);
    setOrgRole(TEST_USERS.HR_PRAKASH, 'team_lead');
    await expect(crmService.softDeleteLead(TEST_USERS.HR_PRAKASH, lead.id)).rejects.toThrow(
      /FORBIDDEN/
    );
    setOrgRole(TEST_USERS.SALES_RAMESH, 'team_lead');
    await expect(crmService.softDeleteLead(TEST_USERS.SALES_RAMESH, lead.id)).resolves.toBeUndefined();
  });

  it('handoff tasks can only be changed by the team that works the queue', async () => {
    // ht-102 is a Finance (accounts) task.
    await expect(
      crmService.updateHandoffTask(TEST_USERS.MARKETING_AAYUSHA, 'ht-102', {
        payment_status: 'paid',
      } as never)
    ).rejects.toThrow(/not found|FORBIDDEN/);
    await expect(
      crmService.updateHandoffTask(TEST_USERS.SALES_SITA, 'ht-102', { payment_status: 'paid' } as never)
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(crmService.getHandoffTaskById(TEST_USERS.MARKETING_AAYUSHA, 'ht-102')).resolves.toBeNull();

    const updated = await crmService.updateHandoffTask(TEST_USERS.ACCOUNTS_SARITA, 'ht-102', {
      notes: 'checked',
    });
    expect(updated.notes).toBe('checked');
  });

  it('a handoff task can only be assigned to the team that works it', async () => {
    setOrgRole(TEST_USERS.ACCOUNTS_SARITA, 'team_lead');
    await expect(
      crmService.assignHandoffTask(TEST_USERS.ACCOUNTS_SARITA, 'ht-102', TEST_USERS.SALES_SITA)
    ).rejects.toThrow(/FORBIDDEN/);
    setOrgRole(TEST_USERS.MARKETING_AAYUSHA, 'team_lead');
    await expect(
      crmService.assignHandoffTask(TEST_USERS.MARKETING_AAYUSHA, 'ht-102', TEST_USERS.ACCOUNTS_SARITA)
    ).rejects.toThrow(/not found|FORBIDDEN/);
  });

  it('quotations are limited to clients and quotes the actor can see', async () => {
    // Marketing has no access to Sales clients at all.
    await expect(
      crmService.createQuotation(TEST_USERS.MARKETING_AAYUSHA, {
        client_id: 'cli-102',
        business_line: 'Digo Solution',
        items: [],
      } as never)
    ).rejects.toThrow(/not found/);
  });

  it('Marketing, HR and Support read no Sales leads or clients', async () => {
    for (const id of [TEST_USERS.MARKETING_AAYUSHA, TEST_USERS.HR_PRAKASH, TEST_USERS.OPS_NITESH]) {
      expect(await crmService.listLeads(id)).toEqual([]);
      expect(await crmService.listClients(id)).toEqual([]);
      expect(await crmService.getClientById(id, 'cli-101')).toBeNull();
    }
  });
});
