import { beforeEach, describe, expect, it } from 'vitest';
import { crmStore, loadLocalDb, saveLocalDb } from '@/lib/crmStore';
import {
  buildKathmanduDateTimeIso,
  getKathmanduDateString,
} from '@/lib/formatters';
import {
  addDaysToDateKey,
  buildCalendarMonthCells,
  getCalendarWeekDays,
  getCalendarWeekRange,
  groupCalendarEventsByDate,
  isCalendarEventOverdue,
  type CalendarScheduleEvent,
} from '@/types/crm';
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
function pastKey(days: number): string {
  return getKathmanduDateString(new Date(Date.now() - days * 86400000));
}

let counter = 0;
async function createLeadAs(actorId: string, overrides: Record<string, unknown> = {}) {
  counter += 1;
  setActor(actorId);
  return crmStore.createLead({
    name: `Calendar Lead ${counter}`,
    company_name: `Calendar Co ${counter}`,
    phone: `+977-983${String(1000000 + counter).padStart(7, '0')}`,
    email: `calendar.${counter}@example.com`,
    city: 'Kathmandu',
    source: 'website',
    interests: ['AWS resale/billing'],
    ...overrides,
  } as Parameters<typeof crmStore.createLead>[0]);
}

describe('Lead Pipeline calendar — Phase C', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    counter = 0;
    await seedCrmTestState();
  });

  it('builds month cells and week ranges on local calendar dates', () => {
    const cells = buildCalendarMonthCells(new Date(2026, 11, 1));
    expect(cells[0].dayNum).toBeNull();
    expect(cells.filter((cell) => cell.dayNum !== null)).toHaveLength(31);
    expect(cells.find((cell) => cell.dayNum === 9)?.dateStr).toBe('2026-12-09');

    const week = getCalendarWeekRange('2026-12-09');
    expect(week.from).toBe('2026-12-06');
    expect(week.to).toBe('2026-12-12');
    expect(getCalendarWeekDays('2026-12-09')).toEqual([
      '2026-12-06',
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
    ]);
    expect(addDaysToDateKey('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('detects overdue events and groups them by day', () => {
    const today = '2026-12-09';
    const events: CalendarScheduleEvent[] = [
      {
        id: 'lead:1',
        sourceType: 'followup',
        recordId: '1',
        leadId: '1',
        date: '2026-12-08',
        title: 'Overdue',
        clientOrCompany: 'Co',
        ownerId: 'u1',
        ownerName: 'User',
        status: 'scheduled',
        description: '',
      },
      {
        id: 'lead:2',
        sourceType: 'followup',
        recordId: '2',
        leadId: '2',
        date: '2026-12-08',
        title: 'Done',
        clientOrCompany: 'Co',
        ownerId: 'u1',
        ownerName: 'User',
        status: 'done',
        description: '',
      },
    ];
    expect(isCalendarEventOverdue(events[0], today)).toBe(true);
    expect(isCalendarEventOverdue(events[1], today)).toBe(false);
    const grouped = groupCalendarEventsByDate(events);
    expect(grouped.get('2026-12-08')).toHaveLength(2);
  });

  it('returns lead follow-ups as calendar events with the lead link', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);
    const dueAt = buildKathmanduDateTimeIso(futureKey(2), '14:30');

    setActor(TEST_USERS.SALES_SITA);
    await crmStore.scheduleFollowUp({
      leadId: lead.id,
      type: 'meeting',
      notes: 'Calendar demo',
      dueAt,
    });

    const events = await crmStore.getLeadCalendar();
    const mine = events.filter((item) => item.leadId === lead.id);
    expect(mine).toHaveLength(1); // the task only, not the lead's date as well
    const [event] = mine;
    expect(event?.date).toBe(futureKey(2));
    expect(event?.ownerId).toBe(TEST_USERS.SALES_SITA);
  });

  it('filters the calendar feed by owner and overdue', async () => {
    const myLead = await createLeadAs(TEST_USERS.SALES_SITA);
    const otherLead = await createLeadAs(TEST_USERS.SALES_BIKASH);

    setActor(TEST_USERS.SALES_SITA);
    await crmStore.scheduleFollowUp({
      leadId: myLead.id,
      type: 'call',
      notes: 'Mine',
      dueAt: buildKathmanduDateTimeIso(pastKey(2), '10:00'),
    });
    setActor(TEST_USERS.SALES_BIKASH);
    await crmStore.scheduleFollowUp({
      leadId: otherLead.id,
      type: 'call',
      notes: 'Other',
      dueAt: buildKathmanduDateTimeIso(futureKey(1), '10:00'),
    });

    setActor(TEST_USERS.SALES_SITA);
    const own = await crmStore.getLeadCalendar();
    expect(own.every((event) => event.ownerId === TEST_USERS.SALES_SITA)).toBe(true);

    const overdue = await crmStore.getLeadCalendar({ overdueOnly: true });
    expect(overdue.length).toBeGreaterThan(0);
    expect(overdue.every((event) => event.date < getKathmanduDateString())).toBe(true);
  });

  it('reschedules a follow-up to another calendar date', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);
    const originalDate = futureKey(1);
    const newDate = futureKey(4);

    setActor(TEST_USERS.SALES_SITA);
    await crmStore.scheduleFollowUp({
      leadId: lead.id,
      type: 'call',
      notes: 'Reschedule me',
      dueAt: buildKathmanduDateTimeIso(originalDate, '10:00'),
    });
    const [activity] = await crmStore.listLeadFollowUps(lead.id);
    expect(activity.due_at?.slice(0, 10)).toBe(originalDate);

    await crmStore.rescheduleActivity(
      activity.id,
      buildKathmanduDateTimeIso(newDate, '10:00')
    );

    const followUps = await crmStore.listLeadFollowUps(lead.id);
    expect(followUps[0].due_at?.slice(0, 10)).toBe(newDate);

    const updatedLead = await crmStore.getLeadForActor(lead.id);
    expect(updatedLead?.followup_date).toBe(newDate);
  });
});
