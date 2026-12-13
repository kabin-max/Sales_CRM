import { beforeEach, describe, expect, it } from 'vitest';
import { crmStore, loadLocalDb, saveLocalDb } from '@/lib/crmStore';
import { loadAdminSalesSnapshot } from '@/lib/adminList/adminSalesQueries';
import { getKathmanduDateString } from '@/lib/formatters';
import type { Profile } from '@/types/crm';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';

function setActor(id: string) {
  window.localStorage.setItem(SESSION_KEY, id);
  crmStore.setAuthenticatedActorProfile(
    loadLocalDb().profiles.find((profile) => profile.id === id) || null
  );
}

function makeTeamLead(profileId: string): Profile {
  const db = loadLocalDb();
  const profile = db.profiles.find((item) => item.id === profileId)!;
  profile.org_role = 'team_lead';
  profile.department_code = 'sales';
  saveLocalDb(db);
  return profile;
}

let counter = 0;
async function createLeadAs(actorId: string, overrides: Record<string, unknown> = {}) {
  counter += 1;
  setActor(actorId);
  return crmStore.createLead({
    name: `Scope Lead ${counter}`,
    company_name: `Scope Co ${counter}`,
    phone: `+977-985${String(1000000 + counter).padStart(7, '0')}`,
    email: `scope.${counter}@example.com`,
    city: 'Kathmandu',
    source: 'website',
    interests: ['AWS resale/billing'],
    ...overrides,
  } as Parameters<typeof crmStore.createLead>[0]);
}

/** Plant a lead owned by a non-Sales user. createLead correctly refuses this,
 *  so it is written straight to the store to model legacy/imported data. */
async function plantLeadOwnedBy(ownerId: string) {
  const lead = await createLeadAs(TEST_USERS.SALES_BIKASH);
  const db = loadLocalDb();
  const row = db.leads.find((l) => l.id === lead.id)!;
  row.owner_id = ownerId;
  saveLocalDb(db);
  return { ...lead, owner_id: ownerId };
}

describe('Lead Pipeline scoping — Phase E', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    counter = 0;
    await seedCrmTestState();
  });

  it('Sales Team Lead sees and can act on every Sales team lead', async () => {
    const bikashLead = await createLeadAs(TEST_USERS.SALES_BIKASH);
    await createLeadAs(TEST_USERS.SALES_RAMESH);
    const salesLead = makeTeamLead(TEST_USERS.SALES_SITA);

    setActor(salesLead.id);
    const board = await crmStore.listLeadBoard();
    const ownerIds = new Set(
      board.columns.flatMap((column) => column.leads).map((lead) => lead.owner_id)
    );
    expect(ownerIds.has(TEST_USERS.SALES_BIKASH)).toBe(true);
    expect(ownerIds.has(TEST_USERS.SALES_RAMESH)).toBe(true);

    const moved = await crmStore.transitionLeadStatus(bikashLead.id, 'contacted');
    expect(moved.status).toBe('contacted');

    const reassigned = await crmStore.reassignLeadOwner(
      bikashLead.id,
      TEST_USERS.SALES_RAMESH
    );
    expect(reassigned.owner_id).toBe(TEST_USERS.SALES_RAMESH);

    const timeline = await crmStore.listLeadActivities(bikashLead.id);
    expect(timeline.some((item) => item.type === 'reassigned')).toBe(true);
  });

  it('Sales Team Lead cannot see or act on another department lead', async () => {
    const marketingLead = await plantLeadOwnedBy(TEST_USERS.MARKETING_AAYUSHA);
    const salesLead = makeTeamLead(TEST_USERS.SALES_SITA);

    setActor(salesLead.id);
    const board = await crmStore.listLeadBoard();
    const ownerIds = new Set(
      board.columns.flatMap((column) => column.leads).map((lead) => lead.owner_id)
    );
    expect(ownerIds.has(TEST_USERS.MARKETING_AAYUSHA)).toBe(false);
    expect(await crmStore.getLeadForActor(marketingLead.id)).toBeNull();
    await expect(
      crmStore.transitionLeadStatus(marketingLead.id, 'contacted')
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('employee cannot reassign leads', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);

    setActor(TEST_USERS.SALES_SITA);
    await expect(
      crmStore.reassignLeadOwner(lead.id, TEST_USERS.SALES_BIKASH)
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('Admin has read-only access to the pipeline board', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);

    setActor(TEST_USERS.ADMIN_AARAV);
    const board = await crmStore.listLeadBoard();
    expect(board.totalVisible).toBeGreaterThan(0);
    const ownerIds = new Set(
      board.columns.flatMap((column) => column.leads).map((lead) => lead.owner_id)
    );
    expect(ownerIds.has(TEST_USERS.SALES_SITA)).toBe(true);

    await expect(crmStore.transitionLeadStatus(lead.id, 'contacted')).rejects.toThrow(
      /read-only/
    );
    await expect(crmStore.denyLead(lead.id, 'Admin deny')).rejects.toThrow(/read-only/);
    await expect(crmStore.reopenLead(lead.id, 'Admin reopen')).rejects.toThrow(/read-only/);
    await expect(crmStore.addLeadNote(lead.id, 'Admin note')).rejects.toThrow(
      /read-only|FORBIDDEN/
    );
  });
  it('Admin owner filter narrows the board to one salesperson', async () => {
    await createLeadAs(TEST_USERS.SALES_SITA);
    await createLeadAs(TEST_USERS.SALES_BIKASH);

    setActor(TEST_USERS.ADMIN_AARAV);
    const filtered = await crmStore.listLeadBoard({ ownerId: TEST_USERS.SALES_BIKASH });
    const leads = filtered.columns.flatMap((column) => column.leads);
    expect(leads.length).toBeGreaterThan(0);
    expect(leads.every((lead) => lead.owner_id === TEST_USERS.SALES_BIKASH)).toBe(true);
  });

  it('employee and admin views have consistent counts after conversion', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);

    setActor(TEST_USERS.SALES_SITA);
    await crmStore.convertLead(lead.id);

    const employeeBoard = await crmStore.listLeadBoard();
    const employeeConverted = employeeBoard.columns.find(
      (column) => column.status === 'converted'
    )!;
    expect(employeeConverted.totalCount).toBeGreaterThan(0);

    setActor(TEST_USERS.ADMIN_AARAV);
    const adminBoard = await crmStore.listLeadBoard();
    const adminConverted = adminBoard.columns.find(
      (column) => column.status === 'converted'
    )!;
    expect(adminConverted.totalCount).toBe(employeeConverted.totalCount);

    const snapshot = await loadAdminSalesSnapshot();
    expect(snapshot.convertedLeads).toBe(adminConverted.totalCount);
    expect(snapshot.convertedClients).toBe(
      snapshot.clients.filter((client) => Boolean(client.source_lead_id)).length
    );
    expect(snapshot.totalClients).toBe(
      snapshot.clients.filter((client) => !client.is_deleted).length
    );
  });

  it('calendar respects Sales Team Lead scope', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_BIKASH);
    const salesLead = makeTeamLead(TEST_USERS.SALES_SITA);

    setActor(TEST_USERS.SALES_BIKASH);
    await crmStore.scheduleFollowUp({
      leadId: lead.id,
      type: 'meeting',
      notes: 'Team calendar event',
      dueAt: `${getKathmanduDateString()}T10:00:00.000Z`,
    });

    setActor(salesLead.id);
    const events = await crmStore.getLeadCalendar();
    expect(events.some((event) => event.leadId === lead.id)).toBe(true);

    const filtered = await crmStore.getLeadCalendar({
      ownerId: TEST_USERS.SALES_BIKASH,
    });
    expect(filtered.every((event) => event.ownerId === TEST_USERS.SALES_BIKASH)).toBe(true);
  });
});
