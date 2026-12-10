import { beforeEach, describe, expect, it } from 'vitest';
import { crmStore, loadLocalDb } from '@/lib/crmStore';
import { getAdminModuleConfig } from '@/lib/adminList/registry';
import {
  computeAdminSalesCounts,
  loadAdminSalesSnapshot,
} from '@/lib/adminList/adminSalesQueries';
import { loadAdminDepartmentDashboard } from '@/lib/adminDepartmentDashboardService';
import { currentPeriodStart, getAdminDepartmentConfig } from '@/lib/adminDepartments';
import {
  buildKathmanduDateTimeIso,
  getFollowUpDueStatus,
  getKathmanduDateString,
} from '@/lib/formatters';
import { buildAdminOverviewSectionMap } from '@/lib/adminOverviewSummary';
import type { AdminOverviewSummaryInput } from '@/lib/adminOverviewSummaryShared';
import { ActivityType, CurrencyCode, LEAD_STATUS_LABELS } from '@/types/crm';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';
const setActor = (id: string) => {
  window.localStorage.setItem(SESSION_KEY, id);
  crmStore.setAuthenticatedActorProfile(
    loadLocalDb().profiles.find((profile) => profile.id === id) || null,
  );
};

function futureKey(days: number): string {
  return getKathmanduDateString(new Date(Date.now() + days * 86400000));
}
function pastKey(days: number): string {
  return getKathmanduDateString(new Date(Date.now() - days * 86400000));
}

async function createLeadAs(
  actorId: string,
  suffix: string,
  overrides: Record<string, unknown> = {},
) {
  setActor(actorId);
  return crmStore.createLead({
    name: `Lead ${suffix}`,
    company_name: `Company ${suffix}`,
    phone: `+977-980${Math.floor(1000000 + Math.random() * 8999999)}`,
    email: `lead.${suffix.toLowerCase().replace(/\s+/g, '.')}@example.com`,
    city: 'Kathmandu',
    source: 'website',
    interests: ['AWS resale/billing'],
    ...overrides,
  } as Parameters<typeof crmStore.createLead>[0]);
}

describe('Sales Lead-to-Client workflow (Phases 1-5)', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await seedCrmTestState();
  });

  it('uses one canonical status vocabulary and Kathmandu-safe date/time helpers', () => {
    expect(LEAD_STATUS_LABELS).toEqual({
      new: 'New',
      contacted: 'Spoken',
      qualified: 'Interested',
      converted: 'Onboarded',
      disqualified: 'Not Interested',
    });
    expect(buildKathmanduDateTimeIso('2026-12-10', '14:30')).toBe('2026-12-10T14:30:00+05:45');
    expect(buildKathmanduDateTimeIso('2026-12-10')).toBe('2026-12-10T10:00:00+05:45');
    expect(() => buildKathmanduDateTimeIso('2026-13-40')).toThrow(/valid follow-up date/);

    expect(
      getFollowUpDueStatus(
        { is_task: true, due_at: buildKathmanduDateTimeIso(futureKey(2), '10:00') },
        new Date(),
      ),
    ).toBe('upcoming');
    expect(
      getFollowUpDueStatus(
        { is_task: true, due_at: buildKathmanduDateTimeIso(pastKey(2), '10:00') },
        new Date(),
      ),
    ).toBe('overdue');
    expect(
      getFollowUpDueStatus({ is_task: true, due_at: new Date().toISOString() }, new Date()),
    ).toBe('today');
    expect(
      getFollowUpDueStatus({ is_task: true, completed_at: new Date().toISOString() }, new Date()),
    ).toBe('completed');
  });

  it('enforces cross-employee isolation and forbids cross-rep mutations', async () => {
    const leadA = await createLeadAs(TEST_USERS.SALES_SITA, 'Iso A');
    const leadB = await createLeadAs(TEST_USERS.SALES_BIKASH, 'Iso B');

    setActor(TEST_USERS.SALES_SITA);
    const sitaLeads = await crmStore.getLeads();
    expect(sitaLeads.some((lead) => lead.id === leadA.id)).toBe(true);
    expect(sitaLeads.some((lead) => lead.id === leadB.id)).toBe(false);

    setActor(TEST_USERS.SALES_BIKASH);
    const bikashLeads = await crmStore.getLeads();
    expect(bikashLeads.some((lead) => lead.id === leadB.id)).toBe(true);
    expect(bikashLeads.some((lead) => lead.id === leadA.id)).toBe(false);

    await expect(crmStore.updateLead(leadA.id, { status: 'contacted' })).rejects.toThrow(
      /FORBIDDEN/,
    );
    await expect(
      crmStore.scheduleFollowUp({
        leadId: leadA.id,
        type: ActivityType.CALL,
        notes: 'Should be blocked',
        dueAt: buildKathmanduDateTimeIso(futureKey(1), '11:00'),
      }),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.convertLead(leadA.id)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.getAdminLeads()).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.getAdminClients()).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.getAdminActivities()).rejects.toThrow(/FORBIDDEN/);
    await expect(
      crmStore.reassignLeadOwner(leadA.id, TEST_USERS.SALES_RAMESH),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('enforces status transitions: manual statuses work, direct converted is blocked', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA, 'Status');
    const contacted = await crmStore.updateLead(lead.id, { status: 'contacted' });
    expect(contacted.status).toBe('contacted');
    expect(contacted.first_contacted_at).toBeTruthy();

    const qualified = await crmStore.updateLead(lead.id, { status: 'qualified' });
    expect(qualified.status).toBe('qualified');
    await expect(crmStore.updateLead(lead.id, { status: 'converted' })).rejects.toThrow(
      /USE_CONVERT_ACTION/,
    );

    const disqualified = await crmStore.updateLead(lead.id, { status: 'disqualified' });
    expect(disqualified.status).toBe('disqualified');
  });

  it('schedules upcoming/overdue follow-ups with full date+time and moves them on convert', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA, 'FollowUps');
    const upcomingAt = buildKathmanduDateTimeIso(futureKey(1), '14:30');
    const overdueAt = buildKathmanduDateTimeIso(pastKey(1), '11:00');

    const upcoming = await crmStore.scheduleFollowUp({
      leadId: lead.id,
      type: ActivityType.MEETING,
      notes: 'Product demo',
      dueAt: upcomingAt,
    });
    const overdue = await crmStore.scheduleFollowUp({
      leadId: lead.id,
      type: ActivityType.CALL,
      notes: 'Pricing call',
      dueAt: overdueAt,
    });

    expect(upcoming.lead_id).toBe(lead.id);
    expect(upcoming.client_id).toBeNull();
    expect(upcoming.is_task).toBe(true);
    expect(upcoming.notes).toBe('Product demo');
    expect(upcoming.due_at).toBe(upcomingAt);
    expect(getFollowUpDueStatus(upcoming)).toBe('upcoming');
    expect(getFollowUpDueStatus(overdue)).toBe('overdue');

    const result = await crmStore.convertLead(lead.id, {
      dealTitle: 'Converted Deal',
      dealValueNpr: 500000,
      currency: 'NPR',
    });
    expect(result.alreadyConverted).toBe(false);
    expect(result.client.source_lead_id).toBe(lead.id);
    expect(result.client.city).toBe('Kathmandu');
    expect(result.client.services).toEqual(['AWS resale/billing']);
    expect(result.client.converted_at).toBeTruthy();

    const afterActivities = await crmStore.getActivities();
    const movedUpcoming = afterActivities.find((activity) => activity.id === upcoming.id)!;
    const movedOverdue = afterActivities.find((activity) => activity.id === overdue.id)!;
    expect(movedUpcoming.client_id).toBe(result.client.id);
    expect(movedUpcoming.lead_id).toBe(lead.id);
    expect(movedUpcoming.isCompleted).toBe(false);
    expect(movedOverdue.client_id).toBe(result.client.id);
    expect(movedOverdue.isCompleted).toBe(false);
  });

  it('is idempotent under concurrent convert clicks and blocks duplicate clients', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA, 'Concurrent');
    const beforeCount = (await crmStore.getClients()).length;

    const [first, second] = await Promise.all([
      crmStore.convertLead(lead.id, { dealTitle: 'Concurrent Deal' }),
      crmStore.convertLead(lead.id, { dealTitle: 'Concurrent Deal' }),
    ]);

    expect(first.client.id).toBe(second.client.id);
    expect((await crmStore.getClients()).length).toBe(beforeCount + 1);

    const third = await crmStore.convertLead(lead.id, { dealTitle: 'Concurrent Deal' });
    expect(third.client.id).toBe(first.client.id);
    expect(third.alreadyConverted).toBe(true);
    expect((await crmStore.getClients()).length).toBe(beforeCount + 1);

    const duplicateLead = await createLeadAs(TEST_USERS.SALES_SITA, 'Duplicate', {
      company_name: 'Duplicate Co',
      phone: '+977-9811111111',
      email: 'duplicate.lead@example.com',
    });
    const dbForDuplicate = loadLocalDb();
    const duplicateRecord = dbForDuplicate.leads.find((item) => item.id === duplicateLead.id)!;
    duplicateRecord.phone = first.client.phone;
    duplicateRecord.phone_normalized = first.client.phone_normalized;
    duplicateRecord.email = first.client.email;
    duplicateRecord.email_normalized = first.client.email_normalized;
    crmStore.saveLocalDb(dbForDuplicate);

    const duplicateBefore = (await crmStore.getClients()).length;
    await expect(crmStore.convertLead(duplicateLead.id)).rejects.toThrow(/DUPLICATE_CLIENT/);
    expect((await crmStore.getClients()).length).toBe(duplicateBefore);
  });

  it('keeps admin KPI counts identical to admin list rows', async () => {
    const leadA = await createLeadAs(TEST_USERS.SALES_SITA, 'Admin A');
    const leadB = await createLeadAs(TEST_USERS.SALES_BIKASH, 'Admin B');
    setActor(TEST_USERS.SALES_SITA);
    await crmStore.updateLead(leadA.id, { status: 'contacted' });
    await crmStore.scheduleFollowUp({
      leadId: leadA.id,
      type: ActivityType.CALL,
      notes: 'Admin visible follow-up',
      dueAt: buildKathmanduDateTimeIso(futureKey(1), '09:00'),
    });
    setActor(TEST_USERS.SALES_BIKASH);
    await crmStore.convertLead(leadB.id, { dealTitle: 'Admin B Deal' });

    setActor(TEST_USERS.ADMIN_AARAV);
    const snapshot = await loadAdminSalesSnapshot();

    const leadsResult = await getAdminModuleConfig('sales-leads')!.load({ page: 1, pageSize: 100 });
    const clientsResult = await getAdminModuleConfig('sales-clients')!.load({
      page: 1,
      pageSize: 100,
    });
    const followUpsResult = await getAdminModuleConfig('sales-follow-ups')!.load({
      page: 1,
      pageSize: 100,
    });

    expect(leadsResult.total).toBe(snapshot.totalLeads);
    expect(clientsResult.total).toBe(snapshot.totalClients);
    expect(followUpsResult.total).toBe(snapshot.followUps.length);
    expect(snapshot.totalLeads).toBeGreaterThan(0);

    const dashboard = await loadAdminDepartmentDashboard({
      slug: 'sales',
      periodType: 'month',
      periodStart: currentPeriodStart('month'),
    });
    const byKey = new Map(dashboard.kpis.map((kpi) => [kpi.key, kpi]));
    expect(byKey.get('leads')?.value).toBe(snapshot.totalLeads);
    expect(byKey.get('clients')?.value).toBe(snapshot.totalClients);
    expect(byKey.get('follow_ups')?.value).toBe(snapshot.openFollowUps);
    expect(byKey.get('leads')?.to).toBe('/admin/sales/leads');
    expect(byKey.get('clients')?.to).toBe('/admin/sales/clients');
    expect(byKey.get('follow_ups')?.to).toBe('/admin/sales/follow-ups');

  });

  it('renders admin Sales summary with lead conversion progress', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA, 'Overview');
    await crmStore.convertLead(lead.id);
    setActor(TEST_USERS.ADMIN_AARAV);

    const db = loadLocalDb();
    const input: AdminOverviewSummaryInput = {
      profiles: db.profiles,
      clients: db.clients,
      deals: db.deals,
      leads: db.leads,
      handoffs: [],
      dailyLogs: [],
      leaves: [],
      requests: [],
      blogs: [],
      careers: [],
      applications: [],
      partnerLogos: [],
      partnerReviews: [],
      partnerProfiles: [],
      tickets: [],
      inquiries: [],
      consultations: [],
      productQueries: [],
      emailRequests: [],
    };
    const section = buildAdminOverviewSectionMap(input).sales;
    expect(section.progressLabel).toBe('Lead Conversion');
    expect(section.dashboardPath).toBe('/admin/sales/dashboard');
    expect(section.highlights.map((item) => item.to)).toContain('/admin/sales/leads');
    expect(section.highlights.map((item) => item.to)).toContain('/admin/sales/deals');
    expect(section.quickLinks?.map((link) => link.to)).toContain('/admin/sales/follow-ups');

    const counts = computeAdminSalesCounts({
      leads: db.leads,
      clients: db.clients,
      activities: db.activities,
    });
    expect(counts.totalLeads).toBeGreaterThan(0);
    expect(counts.convertedLeads).toBeGreaterThan(0);
    expect(counts.convertedClients).toBeGreaterThan(0);
  });
});
