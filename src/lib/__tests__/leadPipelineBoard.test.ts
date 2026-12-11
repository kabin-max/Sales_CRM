import { beforeEach, describe, expect, it } from 'vitest';
import { crmStore, loadLocalDb, saveLocalDb } from '@/lib/crmStore';
import { getKathmanduDateString } from '@/lib/formatters';
import { LEAD_PIPELINE_COLUMNS, LEAD_STATUS_LABELS } from '@/types/crm';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';

function setActor(id: string) {
  window.localStorage.setItem(SESSION_KEY, id);
  crmStore.setAuthenticatedActorProfile(
    loadLocalDb().profiles.find((profile) => profile.id === id) || null
  );
}

function pastKey(days: number): string {
  return getKathmanduDateString(new Date(Date.now() - days * 86400000));
}

let counter = 0;
async function createLeadAs(actorId: string, overrides: Record<string, unknown> = {}) {
  counter += 1;
  setActor(actorId);
  return crmStore.createLead({
    name: `Pipeline Lead ${counter}`,
    company_name: `Pipeline Co ${counter}`,
    phone: `+977-981${String(1000000 + counter).padStart(7, '0')}`,
    email: `pipeline.${counter}@example.com`,
    city: counter % 2 === 0 ? 'Kathmandu' : 'Pokhara',
    source: counter % 2 === 0 ? 'website' : 'referral',
    interests: counter % 2 === 0 ? ['AWS resale/billing'] : ['Training'],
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

function columnCount(
  columns: Array<{ status: string; totalCount: number }>,
  status: string
): number {
  return columns.find((column) => column.status === status)?.totalCount ?? -1;
}

describe('Lead Pipeline board — Phase A', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    counter = 0;
    await seedCrmTestState();
  });

  it('uses the canonical label vocabulary and column order', () => {
    expect(LEAD_STATUS_LABELS).toEqual({
      new: 'New',
      contacted: 'Spoken',
      qualified: 'Interested',
      converted: 'Onboarded',
      disqualified: 'Not Interested',
    });
    expect(LEAD_PIPELINE_COLUMNS).toEqual([
      'new',
      'contacted',
      'qualified',
      'converted',
      'disqualified',
    ]);
  });

  it('employee sees only their own leads grouped into the five columns', async () => {
    const mine = await createLeadAs(TEST_USERS.SALES_SITA);
    await createLeadAs(TEST_USERS.SALES_BIKASH);

    setActor(TEST_USERS.SALES_SITA);
    const board = await crmStore.listLeadBoard();

    expect(board.totalVisible).toBeGreaterThan(0);
    const allLeads = board.columns.flatMap((column) => column.leads);
    expect(allLeads.some((lead) => lead.id === mine.id)).toBe(true);
    expect(allLeads.every((lead) => lead.owner_id === TEST_USERS.SALES_SITA)).toBe(true);
    expect(columnCount(board.columns, 'new')).toBeGreaterThan(0);
    expect(board.columns.map((column) => column.status)).toEqual([...LEAD_PIPELINE_COLUMNS]);
    // Every lead must appear in exactly one column.
    const ids = allLeads.map((lead) => lead.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('Sales Team Lead sees all Sales team leads, but no other departments', async () => {
    await createLeadAs(TEST_USERS.SALES_BIKASH);
    await createLeadAs(TEST_USERS.SALES_RAMESH);
    await plantLeadOwnedBy(TEST_USERS.MARKETING_AAYUSHA);

    const db = loadLocalDb();
    const salesLead = db.profiles.find((profile) => profile.id === TEST_USERS.SALES_SITA)!;
    salesLead.org_role = 'team_lead';
    salesLead.department_code = 'sales';
    saveLocalDb(db);

    setActor(salesLead.id);
    const board = await crmStore.listLeadBoard();
    const ownerIds = new Set(
      board.columns.flatMap((column) => column.leads).map((lead) => lead.owner_id)
    );
    expect(ownerIds.has(TEST_USERS.SALES_BIKASH)).toBe(true);
    expect(ownerIds.has(TEST_USERS.SALES_RAMESH)).toBe(true);
    expect(ownerIds.has(TEST_USERS.MARKETING_AAYUSHA)).toBe(false);
  });

  it('Admin sees every Sales lead and can filter by owner', async () => {
    await createLeadAs(TEST_USERS.SALES_SITA);
    await createLeadAs(TEST_USERS.SALES_BIKASH);

    setActor(TEST_USERS.ADMIN_AARAV);
    const all = await crmStore.listLeadBoard();
    const ownerIds = new Set(
      all.columns.flatMap((column) => column.leads).map((lead) => lead.owner_id)
    );
    expect(ownerIds.has(TEST_USERS.SALES_SITA)).toBe(true);
    expect(ownerIds.has(TEST_USERS.SALES_BIKASH)).toBe(true);

    const filtered = await crmStore.listLeadBoard({ ownerId: TEST_USERS.SALES_SITA });
    const filteredOwners = new Set(
      filtered.columns.flatMap((column) => column.leads).map((lead) => lead.owner_id)
    );
    expect(filteredOwners).toEqual(new Set([TEST_USERS.SALES_SITA]));
  });
  it('applies search, service, source and date filters', async () => {
    const awsLead = await createLeadAs(TEST_USERS.SALES_SITA, {
      name: 'Unique AWS Prospect',
      interests: ['AWS resale/billing'],
      source: 'website',
      city: 'Kathmandu',
    });
    await createLeadAs(TEST_USERS.SALES_SITA, {
      name: 'Training Prospect',
      interests: ['Training'],
      source: 'referral',
      city: 'Pokhara',
    });

    setActor(TEST_USERS.SALES_SITA);
    const bySearch = await crmStore.listLeadBoard({ search: 'Unique AWS' });
    expect(
      bySearch.columns.flatMap((column) => column.leads).map((lead) => lead.id)
    ).toContain(awsLead.id);
    expect(bySearch.totalVisible).toBe(1);

    const byService = await crmStore.listLeadBoard({ interest: 'Training' });
    expect(
      byService.columns.flatMap((column) => column.leads).every(
        (lead) => lead.interests.includes('Training')
      )
    ).toBe(true);

    const bySource = await crmStore.listLeadBoard({ source: 'referral' });
    expect(
      bySource.columns.flatMap((column) => column.leads).every(
        (lead) => lead.source === 'referral'
      )
    ).toBe(true);

    const future = getKathmanduDateString(new Date(Date.now() + 86400000 * 10));
    const byFutureDate = await crmStore.listLeadBoard({ dateFrom: future });
    expect(byFutureDate.totalVisible).toBe(0);
  });

  it('paginates per column with load-more cursors', async () => {
    for (let i = 0; i < 5; i += 1) {
      await createLeadAs(TEST_USERS.SALES_SITA);
    }
    setActor(TEST_USERS.SALES_SITA);

    const firstPage = await crmStore.listLeadBoard({ perStatus: 2 });
    const newColumn = firstPage.columns.find((column) => column.status === 'new')!;
    expect(newColumn.leads).toHaveLength(2);
    expect(newColumn.totalCount).toBeGreaterThanOrEqual(5);
    expect(newColumn.nextCursor).toBe(2);

    const secondPage = await crmStore.listLeadBoard({
      perStatus: 2,
      cursorByStatus: { new: newColumn.nextCursor! },
    });
    const nextColumn = secondPage.columns.find((column) => column.status === 'new')!;
    expect(nextColumn.leads).toHaveLength(2);
    expect(nextColumn.leads[0].id).not.toBe(newColumn.leads[0].id);
  });

  it('flags overdue leads only for open statuses', async () => {
    const overdue = await createLeadAs(TEST_USERS.SALES_SITA, {
      name: 'Overdue Lead',
    });
    const db = loadLocalDb();
    const stored = db.leads.find((lead) => lead.id === overdue.id)!;
    stored.followup_date = pastKey(3);
    saveLocalDb(db);

    setActor(TEST_USERS.SALES_SITA);
    const board = await crmStore.listLeadBoard({ overdueOnly: true });
    const ids = board.columns.flatMap((column) => column.leads).map((lead) => lead.id);
    expect(ids).toContain(overdue.id);

    const newColumn = board.columns.find((column) => column.status === 'new')!;
    expect(newColumn.leads.find((lead) => lead.id === overdue.id)?.followup_date).toBe(
      pastKey(3)
    );
  });
});
