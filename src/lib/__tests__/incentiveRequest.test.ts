import { beforeEach, describe, expect, it } from 'vitest';
import { crmStore, loadLocalDb, saveLocalDb } from '@/lib/crmStore';
import { getKathmanduDateString } from '@/lib/formatters';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';

function setActor(id: string) {
  window.localStorage.setItem(SESSION_KEY, id);
  crmStore.setAuthenticatedActorProfile(
    loadLocalDb().profiles.find((profile) => profile.id === id) || null
  );
}

describe('Incentive request workflow (Employee -> Team Lead -> HR Team Lead)', () => {
  beforeEach(async () => {
    await seedCrmTestState();
    const db = loadLocalDb();
    db.profiles = db.profiles.map((p) => {
      if (p.id === TEST_USERS.SALES_SITA) {
        return { ...p, org_role: 'team_lead' as const, department_code: 'sales' as const };
      }
      if (p.id === TEST_USERS.HR_PRAKASH) {
        return { ...p, org_role: 'team_lead' as const, department_code: 'hr' as const };
      }
      return p;
    });
    saveLocalDb(db);
  });

  it('blocks incentive request when monthly target is not met and allows once met', async () => {
    const today = getKathmanduDateString();
    const periodMonth = today.slice(0, 7);
    const db = loadLocalDb();
    db.targets = [
      {
        id: 't-bikash-1',
        user_id: TEST_USERS.SALES_BIKASH,
        period_month: `${periodMonth}-01`,
        revenue_target_npr: 100000,
        clients_target: 2,
        daily_calls_target: 10,
        daily_meetings_target: 2,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];
    db.clients = [
      {
        id: 'c-1',
        company_name: 'Client One',
        contact_name: 'Alice',
        phone: '+9779800000001',
        email: 'alice@example.com',
        city: 'Kathmandu',
        source: 'website',
        owner_id: TEST_USERS.SALES_BIKASH,
        status: 'active',
        onboarded_value_npr: 50000,
        converted_at: `${today}T10:00:00Z`,
        created_at: `${today}T10:00:00Z`,
        updated_at: `${today}T10:00:00Z`,
      } as unknown as (typeof db.clients)[number],
    ];
    saveLocalDb(db);

    setActor(TEST_USERS.SALES_BIKASH);
    const progressBefore = await crmStore.getMyTargetProgress();
    expect(progressBefore.hasTarget).toBe(true);
    expect(progressBefore.targetMet).toBe(false);

    await expect(
      crmStore.createIncentiveRequest({ requestedAmountNpr: 10000, note: 'Early request' })
    ).rejects.toThrow(/TARGET_NOT_MET/);

    // Now meet both client and earning targets.
    const nextDb = loadLocalDb();
    nextDb.clients.push({
      id: 'c-2',
      company_name: 'Client Two',
      contact_name: 'Bob',
      phone: '+9779800000002',
      email: 'bob@example.com',
      city: 'Kathmandu',
      source: 'referral',
      owner_id: TEST_USERS.SALES_BIKASH,
      status: 'active',
      onboarded_value_npr: 60000,
      converted_at: `${today}T11:00:00Z`,
      created_at: `${today}T11:00:00Z`,
      updated_at: `${today}T11:00:00Z`,
    } as unknown as (typeof nextDb.clients)[number]);
    saveLocalDb(nextDb);

    const progressAfter = await crmStore.getMyTargetProgress();
    expect(progressAfter.targetMet).toBe(true);
    expect(progressAfter.clientsAchieved).toBe(2);
    expect(progressAfter.earningAchievedNpr).toBe(110000);

    const req = await crmStore.createIncentiveRequest({
      requestedAmountNpr: 15000,
      note: 'Target achieved for the month',
    });
    expect(req.status).toBe('pending_team_lead');
    expect(req.targetSnapshot.targetMet).toBe(true);

    // Duplicate active request in the same month is rejected.
    await expect(crmStore.createIncentiveRequest({ note: 'Duplicate' })).rejects.toThrow(
      /already/i
    );
  });

  it('requires Sales Team Lead verification before HR Team Lead can approve', async () => {
    const today = getKathmanduDateString();
    const periodMonth = today.slice(0, 7);
    const db = loadLocalDb();
    db.targets = [
      {
        id: 't-bikash-2',
        user_id: TEST_USERS.SALES_BIKASH,
        period_month: `${periodMonth}-01`,
        revenue_target_npr: 50000,
        clients_target: 1,
        daily_calls_target: 10,
        daily_meetings_target: 2,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];
    db.clients = [
      {
        id: 'c-3',
        company_name: 'Client Three',
        contact_name: 'Carol',
        phone: '+9779800000003',
        email: 'carol@example.com',
        city: 'Kathmandu',
        source: 'website',
        owner_id: TEST_USERS.SALES_BIKASH,
        status: 'active',
        onboarded_value_npr: 75000,
        converted_at: `${today}T10:00:00Z`,
        created_at: `${today}T10:00:00Z`,
        updated_at: `${today}T10:00:00Z`,
      } as unknown as (typeof db.clients)[number],
    ];
    saveLocalDb(db);

    setActor(TEST_USERS.SALES_BIKASH);
    const req = await crmStore.createIncentiveRequest({ requestedAmountNpr: 12000 });

    // HR Team Lead cannot approve before Sales Team Lead forwards it.
    setActor(TEST_USERS.HR_PRAKASH);
    await expect(
      crmStore.reviewIncentiveRequest(req.id, { action: 'approve' })
    ).rejects.toThrow(/verified and forwarded/i);

    // Sales Team Lead verifies and forwards to HR.
    setActor(TEST_USERS.SALES_SITA);
    const forwarded = await crmStore.reviewIncentiveRequest(req.id, {
      action: 'forward_to_hr',
      note: 'Verified client onboarding & revenue',
    });
    expect(forwarded.status).toBe('forwarded_to_hr');
    expect(forwarded.teamLeadReviewedBy).toBe(TEST_USERS.SALES_SITA);

    // HR Team Lead sees and approves the forwarded request.
    setActor(TEST_USERS.HR_PRAKASH);
    const hrList = await crmStore.listIncentiveRequests();
    expect(hrList.some((r) => r.id === req.id && r.status === 'forwarded_to_hr')).toBe(true);

    const approved = await crmStore.reviewIncentiveRequest(req.id, {
      action: 'approve',
      note: 'Approved for payroll',
    });
    expect(approved.status).toBe('approved');
    expect(approved.hrReviewedBy).toBe(TEST_USERS.HR_PRAKASH);
  });
});
