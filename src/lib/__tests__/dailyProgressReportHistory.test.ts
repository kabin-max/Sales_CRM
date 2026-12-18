import { beforeEach, describe, expect, it } from 'vitest';
import {
  crmService,
  crmStore,
  loadLocalDb,
  saveLocalDb,
  setAuthenticatedActorProfile,
} from '@/lib/crmStore';
import { getKathmanduDateString } from '@/lib/formatters';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';

function setActor(userId: string) {
  window.localStorage.setItem(SESSION_KEY, userId);
  const profile = loadLocalDb().profiles.find((p) => p.id === userId);
  if (!profile) throw new Error(`Missing test profile ${userId}`);
  setAuthenticatedActorProfile(profile);
}

function dateDaysAgo(days: number): string {
  return getKathmanduDateString(new Date(Date.now() - days * 86400000));
}

async function submitReport(userId: string, logDate: string, note: string) {
  setActor(userId);
  if (logDate !== getKathmanduDateString()) {
    // Only today's report can be submitted now; seed past ones as saved records.
    const db = loadLocalDb();
    const stamp = `${logDate}T12:00:00.000Z`;
    db.dailyLogs.unshift({
      id: `dlog-${userId}-${logDate}`,
      user_id: userId,
      log_date: logDate,
      calls_count: 2,
      meetings_count: 1,
      followups_completed: 0,
      summary_note: note,
      blockers: null,
      priorities: 'Next step',
      submitted_at: stamp,
      created_at: stamp,
      updated_at: stamp,
    });
    saveLocalDb(db);
    return;
  }
  await crmStore.saveDailyProgressLog({
    userId,
    logDate,
    callsCount: 2,
    meetingsCount: 1,
    highlights: note,
    blockers: '',
    tomorrowPriorities: 'Next step',
  });
}

describe('Daily progress report history access control', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await seedCrmTestState();
  });

  it('lets a user read their own past reports newest first with pagination', async () => {
    const today = getKathmanduDateString();
    await submitReport(TEST_USERS.SALES_SITA, dateDaysAgo(3), 'Three days ago');
    await submitReport(TEST_USERS.SALES_SITA, today, 'Today report');
    await submitReport(TEST_USERS.SALES_SITA, dateDaysAgo(1), 'Yesterday report');

    setActor(TEST_USERS.SALES_SITA);
    const firstPage = await crmStore.getDailyProgressReports({ page: 1, pageSize: 2 });

    expect(firstPage.userId).toBe(TEST_USERS.SALES_SITA);
    expect(firstPage.isOwn).toBe(true);
    expect(firstPage.total).toBe(3);
    expect(firstPage.totalPages).toBe(2);
    expect(firstPage.logs.map((log) => log.log_date)).toEqual([
      today,
      dateDaysAgo(1),
    ]);

    const secondPage = await crmStore.getDailyProgressReports({ page: 2, pageSize: 2 });
    expect(secondPage.logs.map((log) => log.log_date)).toEqual([dateDaysAgo(3)]);
  });

  it('includes today and past reports for an admin viewing a selected user', async () => {
    const today = getKathmanduDateString();
    await submitReport(TEST_USERS.SALES_SITA, today, 'Sita today');
    await submitReport(TEST_USERS.SALES_SITA, dateDaysAgo(2), 'Sita past');
    await submitReport(TEST_USERS.SALES_RAMESH, today, 'Ramesh today');

    setActor(TEST_USERS.ADMIN_AARAV);
    const result = await crmStore.getAdminDailyProgressReports(TEST_USERS.SALES_SITA, {
      page: 1,
      pageSize: 10,
    });

    expect(result.userId).toBe(TEST_USERS.SALES_SITA);
    expect(result.isOwn).toBe(false);
    expect(result.total).toBe(2);
    expect(result.logs.map((log) => log.log_date)).toEqual([today, dateDaysAgo(2)]);
    expect(result.logs.every((log) => log.user_id === TEST_USERS.SALES_SITA)).toBe(true);
  });

  it('filters the selected user reports by exact date for an admin', async () => {
    const targetDate = dateDaysAgo(4);
    await submitReport(TEST_USERS.SALES_SITA, getKathmanduDateString(), 'Sita today');
    await submitReport(TEST_USERS.SALES_SITA, targetDate, 'Sita target date');

    setActor(TEST_USERS.ADMIN_AARAV);
    const result = await crmStore.getAdminDailyProgressReports(TEST_USERS.SALES_SITA, {
      logDate: targetDate,
    });

    expect(result.total).toBe(1);
    expect(result.logs).toHaveLength(1);
    expect(result.logs[0].log_date).toBe(targetDate);
    expect(result.logs[0].highlights).toBe('Sita target date');
  });

  it('blocks a non-admin from reading another user reports through the service API', async () => {
    await submitReport(TEST_USERS.SALES_SITA, getKathmanduDateString(), 'Private Sita report');

    setActor(TEST_USERS.SALES_RAMESH);

    // Direct service-layer calls, bypassing the UI entirely.
    await expect(
      crmStore.getDailyProgressReports({ userId: TEST_USERS.SALES_SITA })
    ).rejects.toThrow(/FORBIDDEN/);

    await expect(
      crmService.listDailyProgressReports(TEST_USERS.SALES_RAMESH, {
        userId: TEST_USERS.SALES_SITA,
      })
    ).rejects.toThrow(/FORBIDDEN/);

    // The member-report wrapper is denied to employees too.
    await expect(
      crmStore.getAdminDailyProgressReports(TEST_USERS.SALES_SITA)
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('lets a Team Lead read their own team member reports but not other departments', async () => {
    await submitReport(TEST_USERS.SALES_SITA, getKathmanduDateString(), 'Sita team report');
    await submitReport(TEST_USERS.OPS_NITESH, getKathmanduDateString(), 'Support report');

    const db = loadLocalDb();
    const lead = db.profiles.find((p) => p.id === TEST_USERS.SALES_BIKASH)!;
    lead.org_role = 'team_lead';
    lead.department_code = 'sales';
    saveLocalDb(db);
    setActor(lead.id);

    const team = await crmStore.getAdminDailyProgressReports(TEST_USERS.SALES_SITA);
    expect(team.logs).toHaveLength(1);
    expect(team.logs[0].highlights).toBe('Sita team report');
    expect(team.isOwn).toBe(false);

    await expect(
      crmStore.getAdminDailyProgressReports(TEST_USERS.OPS_NITESH)
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(
      crmService.listDailyProgressReports(lead.id, { userId: TEST_USERS.OPS_NITESH })
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('only returns the signed-in user reports when no userId is supplied', async () => {
    await submitReport(TEST_USERS.SALES_SITA, getKathmanduDateString(), 'Sita private');
    await submitReport(TEST_USERS.SALES_RAMESH, getKathmanduDateString(), 'Ramesh private');

    setActor(TEST_USERS.SALES_RAMESH);
    const result = await crmStore.getDailyProgressReports();

    expect(result.total).toBe(1);
    expect(result.logs).toHaveLength(1);
    expect(result.logs[0].user_id).toBe(TEST_USERS.SALES_RAMESH);
    expect(result.logs[0].highlights).toBe('Ramesh private');
  });
});