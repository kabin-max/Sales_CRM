import { beforeEach, describe, expect, it } from 'vitest';
import {
  crmService,
  crmStore,
  loadLocalDb,
  saveLocalDb,
  setAuthenticatedActorProfile,
} from '@/lib/crmStore';
import { getKathmanduDateString } from '@/lib/formatters';
import type { Quotation } from '@/types/crm';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';
const SITA = TEST_USERS.SALES_SITA; // owns lead-001, cli-101, act-101
const BIKASH = TEST_USERS.SALES_BIKASH; // owns lead-002, cli-102
const RAMESH = TEST_USERS.SALES_RAMESH; // promoted to Sales Team Lead below
const HR = TEST_USERS.HR_PRAKASH;
const ADMIN = TEST_USERS.ADMIN_AARAV;

function setActor(userId: string) {
  window.localStorage.setItem(SESSION_KEY, userId);
  const profile = loadLocalDb().profiles.find((p) => p.id === userId);
  if (!profile) throw new Error(`Missing test profile ${userId}`);
  setAuthenticatedActorProfile(profile);
}

function patchDb(mutate: (db: ReturnType<typeof loadLocalDb>) => void) {
  const db = loadLocalDb();
  mutate(db);
  saveLocalDb(db);
}

describe('sales hardening', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await seedCrmTestState();
    patchDb((db) => {
      const ramesh = db.profiles.find((p) => p.id === RAMESH)!;
      ramesh.org_role = 'team_lead';
    });
  });

  describe('calendar event updates', () => {
    const update = (eventId: string) =>
      crmStore.updateCalendarEvent({ eventId, status: 'done', description: 'Called back' });

    it('blocks other reps and other departments', async () => {
      setActor(BIKASH);
      await expect(update('task:act-101')).rejects.toThrow(/FORBIDDEN/);
      await expect(update('lead:lead-001')).rejects.toThrow(/FORBIDDEN/);
      setActor(HR);
      await expect(update('task:act-101')).rejects.toThrow(/FORBIDDEN/);
    });

    it('lets the owner and their Sales Team Lead update', async () => {
      setActor(SITA);
      await update('task:act-101');
      setActor(RAMESH);
      await update('lead:lead-001');
      const db = loadLocalDb();
      expect(db.activities.find((a) => a.id === 'act-101')?.completed_at).toBeTruthy();
      expect(db.leads?.find((l) => l.id === 'lead-001')?.calendar_status).toBe('done');
    });

    it('keeps converted leads read-only', async () => {
      patchDb((db) => {
        db.leads!.find((l) => l.id === 'lead-001')!.status = 'converted';
      });
      setActor(SITA);
      await expect(update('lead:lead-001')).rejects.toThrow(/LEAD_ALREADY_CONVERTED/);
    });
  });

  describe('owner changes through edits', () => {
    it('validates lead owner changes and moves open follow-ups', async () => {
      setActor(SITA);
      const followUp = await crmService.createActivity(SITA, {
        lead_id: 'lead-001',
        type: 'call',
        summary: 'Call back',
        is_task: true,
        due_at: new Date(Date.now() + 86400000).toISOString(),
      });
      await expect(crmStore.updateLead('lead-001', { owner_id: BIKASH })).rejects.toThrow(
        /FORBIDDEN/
      );

      setActor(RAMESH);
      await expect(crmStore.updateLead('lead-001', { owner_id: HR })).rejects.toThrow(
        /Sales team members/
      );
      const moved = await crmStore.updateLead('lead-001', { owner_id: BIKASH });
      expect(moved.owner_id).toBe(BIKASH);
      expect(loadLocalDb().activities.find((a) => a.id === followUp.id)?.user_id).toBe(BIKASH);
    });

    it('validates client owner changes', async () => {
      await expect(crmService.updateClient(RAMESH, 'cli-101', { owner_id: HR })).rejects.toThrow(
        /Sales team members/
      );
      await expect(crmService.updateClient(SITA, 'cli-101', { owner_id: BIKASH })).rejects.toThrow(
        /FORBIDDEN/
      );
      const updated = await crmService.updateClient(RAMESH, 'cli-101', { owner_id: BIKASH });
      expect(updated.owner_id).toBe(BIKASH);
      expect(loadLocalDb().activities.find((a) => a.id === 'act-101')?.user_id).toBe(BIKASH);
    });
  });

  describe('lead status edits', () => {
    it('needs a reason for Not Interested and Reopen to leave it', async () => {
      setActor(SITA);
      await expect(crmStore.updateLead('lead-001', { status: 'disqualified' })).rejects.toThrow(
        /REASON_REQUIRED/
      );
      const denied = await crmStore.updateLead('lead-001', {
        status: 'disqualified',
        denied_reason: 'Budget frozen',
      });
      expect(denied.denied_reason).toBe('Budget frozen');
      expect(denied.denied_by).toBe(SITA);
      await expect(crmStore.updateLead('lead-001', { status: 'new' })).rejects.toThrow(
        /USE_REOPEN_ACTION/
      );
    });
  });

  it('skips duplicates repeated inside one import file', async () => {
    setActor(SITA);
    const row = (name: string) => ({ Name: name, Company: 'Repeat Co', Phone: '+977-9812345670' });
    const result = await crmStore.importLeads({
      rows: [row('First Row'), row('Second Row')],
      columnMapping: { name: 'Name', company_name: 'Company', phone: 'Phone' },
      skipDuplicates: true,
    });
    expect(result.importedCount).toBe(1);
    expect(result.skippedCount).toBe(1);
    expect(result.duplicateDetails[0].reason).toMatch(/earlier in this file/);
  });

  it('makes Admins pick a Sales owner for new leads', async () => {
    setActor(ADMIN);
    await expect(
      crmStore.createLead({
        name: 'Owner Check',
        company_name: 'Orphan Co',
        phone: '+977-9812300011',
        source: 'website',
      })
    ).rejects.toThrow(/OWNER_REQUIRED/);
  });

  describe('lead reads and duplicate checks', () => {
    it('hides leads from other departments', async () => {
      setActor(HR);
      expect(await crmStore.getLeadById('lead-001')).toBeNull();
      // A colleague cannot open another rep's lead by id (same as RLS and getLeadForActor).
      setActor(BIKASH);
      expect(await crmStore.getLeadById('lead-001')).toBeNull();
    });

    it("doesn't reveal another rep's client id, and is Sales-only", async () => {
      const client = loadLocalDb().clients.find((c) => c.id === 'cli-101')!;
      setActor(BIKASH);
      const dup = await crmStore.checkDuplicateLead({ phone: client.phone });
      expect(dup.is_duplicate).toBe(true);
      expect(dup.client_id).toBeNull();
      setActor(SITA);
      expect((await crmStore.checkDuplicateLead({ phone: client.phone })).client_id).toBe('cli-101');
      setActor(HR);
      await expect(crmStore.checkDuplicateLead({ phone: client.phone })).rejects.toThrow(
        /FORBIDDEN/
      );
    });
  });

  it('counts expected lead value and measures targets by month', async () => {
    patchDb((db) => {
      for (const lead of db.leads || []) {
        if (lead.owner_id !== SITA) continue;
        lead.estimated_value_npr = undefined;
        lead.expected_value_npr = undefined;
      }
      const lead = db.leads!.find((l) => l.id === 'lead-001')!;
      lead.status = 'new';
      lead.expected_value_npr = 100000;
      for (const c of db.clients) {
        if (c.owner_id !== SITA) continue;
        c.converted_at = '2024-01-15T06:00:00.000Z';
        c.created_at = '2024-01-15T06:00:00.000Z';
        c.onboarded_value_npr = 50000;
      }
    });
    setActor(ADMIN);
    const now = new Date();
    const summary = await crmStore.getSalesPerformanceSummary(now.getFullYear(), now.getMonth() + 1);
    const sita = summary.find((s) => s.userId === SITA)!;
    expect(sita.leadsSimulatedNpr).toBe(20000); // 100000 × "new" weight 0.2
    expect(sita.confirmedEarningNpr).toBeGreaterThan(0);
    expect(sita.monthConfirmedEarningNpr).toBe(0);
    expect(sita.monthOnboardedClientsCount).toBe(0);
  });

  describe('daily reports', () => {
    it('recounts calls and meetings from activities', async () => {
      setActor(SITA);
      await crmService.createActivity(SITA, {
        client_id: 'cli-101',
        type: 'call',
        summary: 'Quick check-in call',
      });
      const saved = await crmStore.saveDailyProgressLog({
        userId: SITA,
        logDate: getKathmanduDateString(),
        callsCount: 99,
        meetingsCount: 42,
        highlights: 'Inflated numbers attempt',
      });
      expect(saved.calls_count).toBe(1);
      expect(saved.meetings_count).toBe(0);
    });
  });

  describe('quotation status', () => {
    beforeEach(() => {
      patchDb((db) => {
        db.quotations.push({
          id: 'qt-test',
          client_id: 'cli-101',
          created_by: SITA,
          number: 'DS-QT-TEST',
          version: 1,
          status: 'awaiting_approval',
          approval_status: 'pending',
          requires_approval: true,
          approval_reasons: ['Below floor'],
        } as unknown as Quotation);
      });
    });

    it('stops non-admins releasing or accepting a quote', async () => {
      setActor(SITA);
      await expect(crmStore.updateQuotationStatus('qt-test', 'sent')).rejects.toThrow(
        /APPROVAL_REQUIRED/
      );
      await expect(crmStore.updateQuotationStatus('qt-test', 'accepted')).rejects.toThrow(
        /FORBIDDEN/
      );
      setActor(ADMIN);
      const sent = await crmStore.updateQuotationStatus('qt-test', 'sent');
      expect(sent.status).toBe('sent');
    });
  });
});
