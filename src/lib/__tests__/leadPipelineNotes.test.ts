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
async function createLeadAs(actorId: string, overrides: Record<string, unknown> = {}) {
  counter += 1;
  setActor(actorId);
  return crmStore.createLead({
    name: `Detail Lead ${counter}`,
    company_name: `Detail Co ${counter}`,
    phone: `+977-982${String(1000000 + counter).padStart(7, '0')}`,
    email: `detail.${counter}@example.com`,
    city: 'Kathmandu',
    source: 'website',
    interests: ['AWS resale/billing'],
    ...overrides,
  } as Parameters<typeof crmStore.createLead>[0]);
}

describe('Lead Pipeline detail panel — Phase B', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    counter = 0;
    await seedCrmTestState();
  });

  it('persists editable fields and logs a field_edited activity entry', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);

    setActor(TEST_USERS.SALES_SITA);
    const updated = await crmStore.updateLead(lead.id, {
      company_name: 'Updated Co',
      city: 'Pokhara',
      priority: 'high',
      expected_value_npr: 250000,
      tags: ['priority', 'aws'],
    });

    expect(updated.company_name).toBe('Updated Co');
    expect(updated.city).toBe('Pokhara');
    expect(updated.priority).toBe('high');
    expect(updated.expected_value_npr).toBe(250000);
    expect(updated.tags).toEqual(['priority', 'aws']);

    const activities = await crmStore.listLeadActivities(lead.id);
    const edit = activities.find((item) => item.type === 'field_edited');
    expect(edit).toBeTruthy();
    expect(edit?.metadata).toMatchObject({
      fields: expect.arrayContaining(['company_name', 'city']),
    });
  });

  it('adds notes with author and timestamp and lists them newest first', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);

    setActor(TEST_USERS.SALES_SITA);
    await crmStore.addLeadNote(lead.id, 'First note');
    const second = await crmStore.addLeadNote(lead.id, 'Second note');

    const notes = await crmStore.listLeadNotes(lead.id);
    expect(notes).toHaveLength(2);
    expect(notes[0].id).toBe(second.id);
    expect(notes[0].author_id).toBe(TEST_USERS.SALES_SITA);
    expect(notes[0].body).toBe('Second note');
    expect(new Date(notes[0].created_at).getTime()).toBeGreaterThan(0);

    const timeline = await crmStore.listLeadActivities(lead.id);
    expect(timeline.filter((item) => item.type === 'note_added')).toHaveLength(2);
  });

  it('schedules follow-ups with full NPT date/time and logs activity', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);
    const dueAt = buildKathmanduDateTimeIso(futureKey(2), '14:30');

    setActor(TEST_USERS.SALES_SITA);
    await crmStore.scheduleFollowUp({
      leadId: lead.id,
      type: 'meeting',
      notes: 'Demo call',
      dueAt,
    });

    const followUps = await crmStore.listLeadFollowUps(lead.id);
    expect(followUps).toHaveLength(1);
    expect(followUps[0].due_at).toBe(dueAt);
    expect(followUps[0].is_task).toBe(true);
    expect(followUps[0].completed_at).toBeNull();

    const updatedLead = await crmStore.getLeadForActor(lead.id);
    expect(updatedLead?.followup_date).toBe(futureKey(2));

    const timeline = await crmStore.listLeadActivities(lead.id);
    expect(timeline.some((item) => item.type === 'followup_added')).toBe(true);
  });
  it('marks a follow-up done and schedules the next one in the same action', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);

    setActor(TEST_USERS.SALES_SITA);
    await crmStore.scheduleFollowUp({
      leadId: lead.id,
      type: 'call',
      notes: 'First call',
      dueAt: buildKathmanduDateTimeIso(futureKey(1), '10:00'),
    });
    const [first] = await crmStore.listLeadFollowUps(lead.id);

    const nextDueAt = buildKathmanduDateTimeIso(futureKey(3), '11:15');
    await crmStore.completeLeadFollowUp(first.id, {
      outcome: 'Interested',
      next: { dueAt: nextDueAt, type: 'meeting', notes: 'Follow-up demo' },
    });

    const followUps = await crmStore.listLeadFollowUps(lead.id);
    const completed = followUps.find((item) => item.id === first.id)!;
    expect(completed.completed_at).toBeTruthy();
    expect(completed.outcome).toBe('Interested');

    const next = followUps.find((item) => item.id !== first.id)!;
    expect(next.due_at).toBe(nextDueAt);
    expect(next.completed_at).toBeNull();

    const timeline = await crmStore.listLeadActivities(lead.id);
    expect(timeline.some((item) => item.type === 'followup_completed')).toBe(true);
    expect(timeline.some((item) => item.type === 'followup_added')).toBe(true);
  });

  it('employee B cannot read or write employee A lead notes/activities', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);
    setActor(TEST_USERS.SALES_SITA);
    await crmStore.addLeadNote(lead.id, 'Private note');

    setActor(TEST_USERS.SALES_BIKASH);
    expect(await crmStore.getLeadForActor(lead.id)).toBeNull();
    expect(await crmStore.listLeadNotes(lead.id)).toEqual([]);
    expect(await crmStore.listLeadActivities(lead.id)).toEqual([]);
    await expect(crmStore.addLeadNote(lead.id, 'Intrusion')).rejects.toThrow(/FORBIDDEN/);
    await expect(
      crmStore.scheduleFollowUp({
        leadId: lead.id,
        type: 'call',
        notes: 'Intrusion',
        dueAt: buildKathmanduDateTimeIso(futureKey(1), '10:00'),
      })
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('Sales Team Lead can read team lead notes and follow-ups', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_BIKASH);
    setActor(TEST_USERS.SALES_BIKASH);
    await crmStore.addLeadNote(lead.id, 'Team-visible note');

    const db = loadLocalDb();
    const salesLead = db.profiles.find((profile) => profile.id === TEST_USERS.SALES_SITA)!;
    salesLead.org_role = 'team_lead';
    salesLead.department_code = 'sales';
    saveLocalDb(db);

    setActor(salesLead.id);
    const notes = await crmStore.listLeadNotes(lead.id);
    expect(notes.map((note) => note.body)).toContain('Team-visible note');
    const detail = await crmStore.getLeadForActor(lead.id);
    expect(detail?.id).toBe(lead.id);
  });

  it('converted leads are read-only for notes and edits', async () => {
    const lead = await createLeadAs(TEST_USERS.SALES_SITA);
    setActor(TEST_USERS.SALES_SITA);
    await crmStore.convertLead(lead.id);

    await expect(crmStore.updateLead(lead.id, { city: 'Pokhara' })).rejects.toThrow(
      /LEAD_ALREADY_CONVERTED/
    );
    await expect(crmStore.addLeadNote(lead.id, 'After conversion')).rejects.toThrow(
      /LEAD_ALREADY_CONVERTED/
    );
  });
});
