import { beforeEach, describe, expect, it } from 'vitest';
import { crmStore, loadLocalDb, saveLocalDb } from '@/lib/crmStore';
import { buildKathmanduDateTimeIso, getKathmanduDateString } from '@/lib/formatters';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';

function setActor(id: string) {
  window.localStorage.setItem(SESSION_KEY, id);
  crmStore.setAuthenticatedActorProfile(
    loadLocalDb().profiles.find((profile) => profile.id === id) || null
  );
}

function futureKey(days: number): string {
  return getKathmanduDateString(new Date(Date.now() + days * 86400000));
}

let counter = 0;
async function createLeadAs(actorId: string) {
  counter += 1;
  setActor(actorId);
  return crmStore.createLead({
    name: `Follow-up Sync Lead ${counter}`,
    company_name: `Sync Co ${counter}`,
    phone: `+977-986${String(1000000 + counter).padStart(7, '0')}`,
    email: `sync.${counter}@example.com`,
    city: 'Kathmandu',
    source: 'website',
    interests: ['AWS resale/billing'],
  } as Parameters<typeof crmStore.createLead>[0]);
}

describe('Follow-ups created from the lead pipeline appear in /follow-ups', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    counter = 0;
    await seedCrmTestState();
  });

  it('assigns a lead follow-up to the lead owner so the owner sees it in getActivities', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);

    // Sales Team Lead schedules a follow-up on Sita's lead.
    const db = loadLocalDb();
    const salesLead = db.profiles.find((profile) => profile.id === TEST_USERS.SALES_BIKASH)!;
    salesLead.org_role = 'team_lead';
    salesLead.department_code = 'sales';
    saveLocalDb(db);

    setActor(salesLead.id);
    const created = await crmStore.scheduleFollowUp({
      leadId: lead.id,
      type: 'meeting',
      notes: 'Pipeline follow-up for Sita',
      dueAt: buildKathmanduDateTimeIso(futureKey(1), '10:00'),
    });

    // The activity belongs to the lead owner, not the person who scheduled it.
    expect(created.user_id).toBe(TEST_USERS.SALES_SITA);
    expect(created.lead_id).toBe(lead.id);

    // Owner sees it in the /follow-ups data source.
    setActor(TEST_USERS.SALES_SITA);
    const activities = await crmStore.getActivities();
    expect(activities.some((activity) => activity.id === created.id)).toBe(true);

    // Team Lead also sees it through scoped team visibility.
    setActor(salesLead.id);
    const teamActivities = await crmStore.getActivities();
    expect(teamActivities.some((activity) => activity.id === created.id)).toBe(true);
  });

  it('still shows self-created follow-ups for the owner', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);
    setActor(TEST_USERS.SALES_SITA);

    const created = await crmStore.scheduleFollowUp({
      leadId: lead.id,
      type: 'call',
      notes: 'Self follow-up',
      dueAt: buildKathmanduDateTimeIso(futureKey(1), '11:00'),
    });

    const activities = await crmStore.getActivities();
    expect(activities.some((activity) => activity.id === created.id)).toBe(true);
  });
});

describe('Daily progress history', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await seedCrmTestState();
  });

  it('reads and saves a report for a past date within 30 days', async () => {
    setActor(TEST_USERS.SALES_SITA);
    const today = getKathmanduDateString();
    const past = getKathmanduDateString(new Date(Date.now() - 5 * 86400000));

    await crmStore.saveDailyProgressLog({
      userId: TEST_USERS.SALES_SITA,
      logDate: past,
      callsCount: 3,
      meetingsCount: 1,
      highlights: 'Past report',
      blockers: 'None',
      tomorrowPriorities: 'Follow up',
    });

    const pastLogs = await crmStore.getDailyProgressLogs(past);
    const pastLog = pastLogs.find((log) => (log.userId || log.user_id) === TEST_USERS.SALES_SITA);
    expect(pastLog).toBeTruthy();
    expect(pastLog?.logDate || pastLog?.log_date).toBe(past);
    expect(pastLog?.highlights || pastLog?.summary_note).toBe('Past report');

    // Today's report is a separate record.
    const todayLogs = await crmStore.getDailyProgressLogs(today);
    expect(
      todayLogs.find((log) => (log.userId || log.user_id) === TEST_USERS.SALES_SITA)
    ).toBeUndefined();
  });
});