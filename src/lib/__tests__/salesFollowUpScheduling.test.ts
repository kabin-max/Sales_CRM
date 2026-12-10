import { beforeEach, describe, expect, it } from 'vitest';
import { crmStore } from '@/lib/crmStore';
import { getAdminModuleConfig } from '@/lib/adminList/registry';
import { ActivityType } from '@/types/crm';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';
const setActor = (id: string) => window.localStorage.setItem(SESSION_KEY, id);

describe('Sales follow-up task scheduling', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await seedCrmTestState();
    setActor(TEST_USERS.SALES_SITA);
  });

  it('creates today and upcoming meetings/calls as open follow-up tasks', async () => {
    const clients = await crmStore.getClients();
    const client = clients.find((item) => (item.ownerId || item.owner_id) === TEST_USERS.SALES_SITA)!;
    expect(client).toBeDefined();

    const today = new Date().toISOString().slice(0, 10);
    const upcoming = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);

    const meeting = await crmStore.createActivity({
      type: ActivityType.MEETING,
      clientId: client.id,
      performedBy: TEST_USERS.SALES_SITA,
      title: 'Tomorrow product demo',
      activityDate: `${upcoming}T12:00:00.000Z`,
      isCompleted: false,
    });
    const call = await crmStore.createActivity({
      type: ActivityType.CALL,
      clientId: client.id,
      performedBy: TEST_USERS.SALES_SITA,
      title: 'Call today about pricing',
      activityDate: `${today}T12:00:00.000Z`,
      isCompleted: false,
    });

    expect(meeting.is_task).toBe(true);
    expect(meeting.due_at?.slice(0, 10)).toBe(upcoming);
    expect(call.is_task).toBe(true);
    expect(call.due_at?.slice(0, 10)).toBe(today);

    const tasks = await crmStore.getActivities();
    expect(tasks.some((task) => task.id === meeting.id && task.isCompleted === false)).toBe(true);
    expect(tasks.some((task) => task.id === call.id && task.isCompleted === false)).toBe(true);
  });

  it('shows meetings and calls from all Sales employees on the admin follow-ups page', async () => {
    setActor(TEST_USERS.SALES_SITA);
    const sitaClients = await crmStore.getClients();
    const sitaClient = sitaClients.find(
      (item) => (item.ownerId || item.owner_id) === TEST_USERS.SALES_SITA
    )!;
    await crmStore.createActivity({
      type: ActivityType.MEETING,
      clientId: sitaClient.id,
      performedBy: TEST_USERS.SALES_SITA,
      title: 'Sita upcoming meeting',
      activityDate: '2026-12-15T12:00:00.000Z',
      isCompleted: false,
    });

    setActor(TEST_USERS.SALES_BIKASH);
    const bikashClients = await crmStore.getClients();
    const bikashClient = bikashClients.find(
      (item) => (item.ownerId || item.owner_id) === TEST_USERS.SALES_BIKASH
    )!;
    await crmStore.createActivity({
      type: ActivityType.CALL,
      clientId: bikashClient.id,
      performedBy: TEST_USERS.SALES_BIKASH,
      title: 'Bikash upcoming call',
      activityDate: '2026-12-16T12:00:00.000Z',
      isCompleted: false,
    });

    setActor(TEST_USERS.ADMIN_AARAV);
    const result = await getAdminModuleConfig('sales-follow-ups')!.load({
      page: 1,
      pageSize: 100,
    });

    const sitaRow = result.rows.find(
      (row) => (row.raw as { summary?: string }).summary === 'Sita upcoming meeting'
    );
    const bikashRow = result.rows.find(
      (row) => (row.raw as { summary?: string }).summary === 'Bikash upcoming call'
    );
    expect(sitaRow?.ownerName).toBe('Sita Sharma');
    expect(bikashRow?.ownerName).toBe('Bikash Thapa');
    // Canonical follow-up status buckets (upcoming / overdue / today / completed)
    expect(['overdue', 'today', 'upcoming']).toContain(sitaRow?.status);
    expect(['overdue', 'today', 'upcoming']).toContain(bikashRow?.status);
    expect(sitaRow?.status).not.toBe('completed');
    expect(bikashRow?.status).not.toBe('completed');
    expect(new Set(result.rows.map((row) => row.ownerId))).toContain(TEST_USERS.SALES_SITA);
    expect(new Set(result.rows.map((row) => row.ownerId))).toContain(TEST_USERS.SALES_BIKASH);
  });

  it('keeps employee task lists scoped to the logged-in user', async () => {
    const clients = await crmStore.getClients();
    const client = clients[0];
    await crmStore.createActivity({
      type: ActivityType.CALL,
      clientId: client.id,
      performedBy: TEST_USERS.SALES_SITA,
      title: 'Sita private call',
      activityDate: new Date().toISOString(),
      isCompleted: false,
    });

    setActor(TEST_USERS.SALES_BIKASH);
    const bikashTasks = await crmStore.getActivities();
    expect(bikashTasks.some((task) => task.title === 'Sita private call')).toBe(false);
  });
});