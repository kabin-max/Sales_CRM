import { beforeEach, describe, expect, it } from 'vitest';
import { crmStore, loadLocalDb, saveLocalDb } from '@/lib/crmStore';
import { loadAdminSalesSnapshot } from '@/lib/adminList/adminSalesQueries';
import { getKathmanduDateString } from '@/lib/formatters';
import { isValidLeadStatusTransition } from '@/types/crm';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';

function setActor(id: string) {
  window.localStorage.setItem(SESSION_KEY, id);
  crmStore.setAuthenticatedActorProfile(
    loadLocalDb().profiles.find((profile) => profile.id === id) || null
  );
}

let counter = 0;
async function createLeadAs(actorId: string, overrides: Record<string, unknown> = {}) {
  counter += 1;
  setActor(actorId);
  return crmStore.createLead({
    name: `Transition Lead ${counter}`,
    company_name: `Transition Co ${counter}`,
    phone: `+977-984${String(1000000 + counter).padStart(7, '0')}`,
    email: `transition.${counter}@example.com`,
    city: 'Kathmandu',
    source: 'website',
    interests: ['AWS resale/billing'],
    ...overrides,
  } as Parameters<typeof crmStore.createLead>[0]);
}

describe('Lead Pipeline transitions — Phase D', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    counter = 0;
    await seedCrmTestState();
  });

  it('allows only the defined manual transitions', () => {
    expect(isValidLeadStatusTransition('new', 'contacted')).toBe(true);
    expect(isValidLeadStatusTransition('new', 'qualified')).toBe(true);
    expect(isValidLeadStatusTransition('contacted', 'new')).toBe(true);
    expect(isValidLeadStatusTransition('qualified', 'contacted')).toBe(true);
    expect(isValidLeadStatusTransition('qualified', 'converted')).toBe(false);
    expect(isValidLeadStatusTransition('converted', 'new')).toBe(false);
    expect(isValidLeadStatusTransition('disqualified', 'new')).toBe(true);
  });

  it('moves New → Spoken → Interested and logs status history', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);

    setActor(TEST_USERS.SALES_SITA);
    await crmStore.transitionLeadStatus(lead.id, 'contacted');
    await crmStore.transitionLeadStatus(lead.id, 'qualified');

    const updated = await crmStore.getLeadForActor(lead.id);
    expect(updated?.status).toBe('qualified');
    expect(updated?.first_contacted_at).toBeTruthy();

    const timeline = await crmStore.listLeadActivities(lead.id);
    const changes = timeline.filter((item) => item.type === 'status_changed');
    expect(changes).toHaveLength(2);
    expect(changes[0].metadata).toMatchObject({ from: 'contacted', to: 'qualified' });
  });

  it('blocks invalid transitions and direct status edits to converted', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);

    setActor(TEST_USERS.SALES_SITA);
    await expect(crmStore.transitionLeadStatus(lead.id, 'disqualified')).rejects.toThrow(
      /USE_DENY_ACTION/
    );
    await expect(
      crmStore.updateLead(lead.id, { status: 'converted' })
    ).rejects.toThrow(/USE_CONVERT_ACTION/);
    await expect(crmStore.transitionLeadStatus(lead.id, 'converted')).rejects.toThrow(
      /USE_CONVERT_ACTION/
    );
    await expect(crmStore.transitionLeadStatus(lead.id, 'new')).rejects.toThrow(
      /INVALID_TRANSITION/
    );
  });

  it('denies only with a reason and logs the denial', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);

    setActor(TEST_USERS.SALES_SITA);
    await expect(crmStore.denyLead(lead.id, '  ')).rejects.toThrow(/REASON_REQUIRED/);

    const denied = await crmStore.denyLead(lead.id, 'Budget too small');
    expect(denied.status).toBe('disqualified');
    expect(denied.denied_reason).toBe('Budget too small');
    expect(denied.denied_at).toBeTruthy();

    const timeline = await crmStore.listLeadActivities(lead.id);
    const denial = timeline.find((item) => item.type === 'denied');
    expect(denial?.body).toContain('Budget too small');
  });

  it('reopens a denied lead with a reason and resets denied fields', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);

    setActor(TEST_USERS.SALES_SITA);
    await crmStore.denyLead(lead.id, 'No budget');
    const reopened = await crmStore.reopenLead(lead.id, 'Budget approved next quarter');

    expect(reopened.status).toBe('new');
    expect(reopened.denied_reason).toBeNull();
    expect(reopened.denied_at).toBeNull();

    const timeline = await crmStore.listLeadActivities(lead.id);
    expect(timeline.some((item) => item.type === 'reopened')).toBe(true);
  });
  it('keeps a deal value of 0 instead of replacing it with a default', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA, {
      name: 'Zero Value',
      company_name: 'Zero Co',
    });
    setActor(TEST_USERS.SALES_SITA);
    const result = await crmStore.convertLead(lead.id, { dealValueNpr: 0, currency: 'NPR' });
    expect(result.deal?.deal_value).toBe(0);
    expect(result.deal?.deal_value_npr).toBe(0);
  });

  it('rejects a negative deal value', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA, {
      name: 'Negative Value',
      company_name: 'Negative Co',
    });
    setActor(TEST_USERS.SALES_SITA);
    await expect(
      crmStore.convertLead(lead.id, { dealValueNpr: -5, currency: 'NPR' })
    ).rejects.toThrow(/INVALID_DEAL_VALUE/);
  });

  it('converts a lead to a client and links the records', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA, {
      name: 'Convert Me',
      company_name: 'Convert Co',
    });

    setActor(TEST_USERS.SALES_SITA);
    const result = await crmStore.convertLead(lead.id, {
      dealTitle: 'Convert Co - AWS resale/billing',
      dealValueNpr: 500000,
      currency: 'NPR',
    });

    expect(result.alreadyConverted).toBe(false);
    expect(result.client.company_name).toBe('Convert Co');
    expect(result.client.source_lead_id).toBe(lead.id);

    const updatedLead = await crmStore.getLeadForActor(lead.id);
    expect(updatedLead?.status).toBe('converted');
    expect(updatedLead?.converted_client_id).toBe(result.client.id);

    const timeline = await crmStore.listLeadActivities(lead.id);
    expect(timeline.some((item) => item.type === 'converted')).toBe(true);
  });

  it('is idempotent under concurrent convert clicks — no duplicate client', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);

    setActor(TEST_USERS.SALES_SITA);
    const [first, second] = await Promise.all([
      crmStore.convertLead(lead.id),
      crmStore.convertLead(lead.id),
    ]);

    expect(first.client.id).toBe(second.client.id);
    const db = loadLocalDb();
    const clients = db.clients.filter(
      (client) => client.source_lead_id === lead.id && !client.is_deleted
    );
    expect(clients).toHaveLength(1);

    const third = await crmStore.convertLead(lead.id);
    expect(third.alreadyConverted).toBe(true);
    expect(third.client.id).toBe(first.client.id);
  });

  it('converted lead is read-only and appears in admin All Clients/count', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);

    setActor(TEST_USERS.SALES_SITA);
    const result = await crmStore.convertLead(lead.id);

    await expect(
      crmStore.transitionLeadStatus(lead.id, 'contacted')
    ).rejects.toThrow(/LEAD_ALREADY_CONVERTED/);
    await expect(crmStore.denyLead(lead.id, 'No longer needed')).rejects.toThrow(
      /LEAD_ALREADY_CONVERTED/
    );
    await expect(crmStore.updateLead(lead.id, { city: 'Pokhara' })).rejects.toThrow(
      /LEAD_ALREADY_CONVERTED/
    );

    setActor(TEST_USERS.ADMIN_AARAV);
    const snapshot = await loadAdminSalesSnapshot();
    const adminClient = snapshot.clients.find((client) => client.id === result.client.id);
    expect(adminClient).toBeTruthy();
    expect(adminClient?.source_lead_id).toBe(lead.id);
    expect(snapshot.totalClients).toBe(
      snapshot.clients.filter((client) => !client.is_deleted).length
    );
    expect(snapshot.convertedLeads).toBe(
      snapshot.leads.filter((item) => item.status === 'converted').length
    );
  });

  it('employee B cannot transition or deny employee A lead', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);

    setActor(TEST_USERS.SALES_BIKASH);
    await expect(crmStore.transitionLeadStatus(lead.id, 'contacted')).rejects.toThrow(
      /FORBIDDEN/
    );
    await expect(crmStore.denyLead(lead.id, 'Stealing lead')).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.reopenLead(lead.id, 'Stealing lead')).rejects.toThrow(
      /FORBIDDEN|Only Not Interested/
    );
  });
});
