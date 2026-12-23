import { beforeEach, describe, expect, it } from 'vitest';
import { crmStore, loadLocalDb, saveLocalDb } from '../crmStore';
import { createEmptyDatabaseState } from '../seedData';
import { crmHandover, type CrmAssignment } from '../handover/crmHandover';
import { manageableEmployees, receiversFor } from '../handover/handoverService';
import { preferHandoverAwareRows } from '../handover/staleOwnerGuard';
import { applyDmChanges, createEmptyDmState, executeDmCommand, DmError, type DmCommand } from '../marketing/dmDomain';
import type { Activity, Client, Lead, Profile } from '@/types/crm';
import type { DmActor, DmMember, DmProject, DmState, DmTask } from '@/types/marketing';

// ---------------------------------------------------------------------------
// CRM fixtures
// ---------------------------------------------------------------------------

const NOW = new Date().toISOString();
const HOUR = 60 * 60 * 1000;
const inHours = (h: number) => new Date(Date.now() + h * HOUR).toISOString();

function profile(id: string, dept: string, orgRole: Profile['org_role'], extra: Partial<Profile> = {}): Profile {
  return {
    id,
    email: `${id}@digosolution.com`,
    full_name: id.replace(/-/g, ' '),
    role: dept as Profile['role'],
    department_code: dept as Profile['department_code'],
    org_role: orgRole,
    status: 'active',
    created_at: NOW,
    updated_at: NOW,
    ...extra,
  };
}

const ADMIN = profile('admin', 'admin', 'admin');
const SALES_LEAD = profile('sales-lead', 'sales', 'team_lead');
const LEAVER = profile('leaver', 'sales', 'employee');
const ANITA = profile('anita', 'sales', 'employee');
const BINOD = profile('binod', 'sales', 'employee');
const NEW_HIRE = profile('new-hire', 'sales', 'employee', { status: 'invited' });
const MKT_LEAD = profile('mkt-lead', 'marketing', 'team_lead');
const MKT_EMP = profile('mkt-emp', 'marketing', 'employee');

function client(id: string, owner: string): Client {
  return {
    id,
    owner_id: owner,
    contact_name: `${id} contact`,
    company_name: `${id} Pvt Ltd`,
    phone: '9800000000',
    phone_normalized: null,
    email: `${id}@example.com`,
    email_normalized: null,
    is_deleted: false,
    created_at: NOW,
    updated_at: NOW,
  } as unknown as Client;
}

function lead(id: string, owner: string, status: Lead['status'] = 'new'): Lead {
  return {
    id,
    owner_id: owner,
    name: `${id} person`,
    company_name: `${id} Co`,
    phone: '9811111111',
    phone_normalized: null,
    email: `${id}@example.com`,
    email_normalized: null,
    city: 'Kathmandu',
    source: 'website',
    status,
    is_deleted: false,
    created_at: NOW,
    updated_at: NOW,
  } as unknown as Lead;
}

function activity(id: string, user: string, extra: Partial<Activity>): Activity {
  return {
    id,
    client_id: null,
    lead_id: null,
    user_id: user,
    type: 'follow_up',
    summary: id,
    occurred_at: NOW,
    is_task: false,
    due_at: null,
    completed_at: null,
    is_deleted: false,
    created_at: NOW,
    updated_at: NOW,
    ...extra,
  };
}

async function seed() {
  await crmStore.resetLocalDb();
  const db = createEmptyDatabaseState();
  db.profiles = [ADMIN, SALES_LEAD, LEAVER, ANITA, BINOD, NEW_HIRE, MKT_LEAD, MKT_EMP].map((p) => ({ ...p }));
  db.clients = [client('c1', LEAVER.id), client('c2', LEAVER.id), client('c3', ANITA.id)];
  db.leads = [lead('l1', LEAVER.id), lead('l2', LEAVER.id, 'converted')];
  db.activities = [
    activity('meeting-next-week', LEAVER.id, { client_id: 'c1', type: 'meeting', occurred_at: inHours(24 * 7) }),
    activity('follow-up-open', LEAVER.id, { client_id: 'c1', is_task: true, due_at: inHours(2) }),
    activity('lead-task-open', LEAVER.id, { lead_id: 'l1', type: 'call', is_task: true, due_at: inHours(5) }),
    activity('past-call', LEAVER.id, { client_id: 'c1', type: 'call', occurred_at: inHours(-48) }),
    activity('old-note', LEAVER.id, { client_id: 'c2', type: 'note', occurred_at: inHours(-72) }),
    activity('done-task', LEAVER.id, { client_id: 'c2', is_task: true, completed_at: inHours(-1) }),
  ];
  saveLocalDb(db);
}

const fresh = () => loadLocalDb();

async function handOver(actor: Profile, assignments: CrmAssignment[], draftClientIntro = false) {
  return crmHandover.apply(actor, {
    fromUserId: LEAVER.id,
    assignments,
    externalItems: [],
    reason: 'Leaving the company',
    draftClientIntro,
  });
}

describe('Employee handover — CRM records', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await seed();
  });

  it('summarises open work by category and counts the history that moves with it', async () => {
    const inv = await crmHandover.getInventory(SALES_LEAD, LEAVER.id);
    const byCat = (c: string) => inv.items.filter((i) => i.category === c).map((i) => i.record_id).sort();
    expect(byCat('clients')).toEqual(['c1', 'c2']);
    expect(byCat('leads')).toEqual(['l1']); // the converted lead is not open work
    expect(byCat('meetings')).toEqual(['meeting-next-week']);
    expect(byCat('follow_ups')).toEqual(['follow-up-open']);
    expect(byCat('tasks')).toEqual(['lead-task-open']);
    expect(inv.items.some((i) => i.record_id === 'done-task' || i.record_id === 'past-call')).toBe(false);
    expect(inv.history).toEqual({ notes: 1, communications: 2 });
  });

  it('lets a Team Lead split the work between two people and keeps the history intact', async () => {
    const h = await handOver(
      SALES_LEAD,
      [
        { kind: 'client', record_id: 'c1', to_user_id: ANITA.id },
        { kind: 'activity', record_id: 'meeting-next-week', to_user_id: ANITA.id },
        { kind: 'activity', record_id: 'follow-up-open', to_user_id: ANITA.id },
        { kind: 'client', record_id: 'c2', to_user_id: BINOD.id },
        { kind: 'lead', record_id: 'l1', to_user_id: NEW_HIRE.id },
      ],
      true
    );

    const db = fresh();
    expect(db.clients.find((c) => c.id === 'c1')!.owner_id).toBe(ANITA.id);
    expect(db.clients.find((c) => c.id === 'c2')!.owner_id).toBe(BINOD.id);
    expect(db.leads.find((l) => l.id === 'l1')!.owner_id).toBe(NEW_HIRE.id);
    expect(db.activities.find((a) => a.id === 'meeting-next-week')!.user_id).toBe(ANITA.id);
    // Past activities keep their original author.
    expect(db.activities.find((a) => a.id === 'past-call')!.user_id).toBe(LEAVER.id);
    expect(db.activities.find((a) => a.id === 'old-note')!.user_id).toBe(LEAVER.id);
    // Not selected: stays with the employee.
    expect(db.activities.find((a) => a.id === 'lead-task-open')!.user_id).toBe(LEAVER.id);

    expect(h.recipient_ids.sort()).toEqual([ANITA.id, BINOD.id, NEW_HIRE.id].sort());
    expect(h.counts).toMatchObject({ client: 2, lead: 1, activity: 2, intro_task: 2 });
    expect(h.performed_by).toBe(SALES_LEAD.id);
    expect(new Date(h.undo_deadline).getTime()).toBeGreaterThan(Date.now() + 23 * HOUR);

    // Drafted client introductions for the new owners; nothing is sent.
    const intros = db.activities.filter((a) => a.summary.startsWith('Introduce yourself'));
    expect(intros.map((a) => a.user_id).sort()).toEqual([ANITA.id, BINOD.id].sort());
    expect(intros[0].is_task).toBe(true);
    expect(intros[0].notes).toContain('new point of contact');

    // History is visible to Admin, the owners and their Team Lead (migration 034).
    window.localStorage.setItem('digo_sales_crm_active_user_v1', SALES_LEAD.id);
    const trail = await crmHandover.ownershipHistory('clients', 'c1');
    expect(trail).toHaveLength(1);
    expect(trail[0]).toMatchObject({ from_user_id: LEAVER.id, to_user_id: ANITA.id, handover_id: h.id });
    expect(trail[0].from_user_name).toBe('leaver');

    expect(db.leadActivities.some((a) => a.lead_id === 'l1' && a.type === 'reassigned')).toBe(true);
  });

  it('shows handed-over work, with its history, in the new owner’s own portal', async () => {
    const asUser = (p: Profile) => window.localStorage.setItem('digo_sales_crm_active_user_v1', p.id);
    const db0 = fresh();
    db0.leadNotes = [
      {
        id: 'note-1',
        lead_id: 'l1',
        author_id: LEAVER.id,
        body: 'Prefers calls after 4pm',
        kind: 'note',
        created_at: NOW,
        updated_at: NOW,
        is_deleted: false,
      } as (typeof db0.leadNotes)[number],
    ];
    saveLocalDb(db0);

    await handOver(SALES_LEAD, [
      { kind: 'client', record_id: 'c1', to_user_id: ANITA.id },
      { kind: 'activity', record_id: 'follow-up-open', to_user_id: ANITA.id },
      { kind: 'lead', record_id: 'l1', to_user_id: ANITA.id },
    ]);

    asUser(ANITA);
    const clients = await crmStore.getClients();
    expect(clients.map((c) => c.id).sort()).toEqual(['c1', 'c3']);
    const c1 = clients.find((c) => c.id === 'c1')!;
    expect(c1).toBeDefined();
    expect(c1.is_contact_hidden).toBe(false);
    expect(c1.phone).toBe('9800000000');
    expect((await crmStore.getClientById('c1'))?.is_contact_hidden).toBe(false);

    // The client's timeline includes what the previous owner logged.
    const timeline = (await crmStore.getActivities({ clientId: 'c1' })).map((a) => a.id);
    expect(timeline).toEqual(expect.arrayContaining(['past-call', 'follow-up-open', 'meeting-next-week']));
    // Her own task list holds only work assigned to her, not the old owner's.
    const mine = (await crmStore.getActivities()).map((a) => a.id);
    expect(mine).toContain('follow-up-open');
    expect(mine).not.toContain('past-call');
    expect(mine).not.toContain('meeting-next-week');

    expect((await crmStore.getLeads()).map((l) => l.id)).toContain('l1');
    expect((await crmStore.getLeadForActor('l1'))?.owner_id).toBe(ANITA.id);
    expect((await crmStore.listLeadNotes('l1')).map((n) => n.id)).toEqual(['note-1']);

    // The departing employee no longer has the client, and others see no history.
    asUser(LEAVER);
    expect((await crmStore.getClients()).map((c) => c.id)).not.toContain('c1');
    asUser(BINOD);
    expect(await crmStore.getActivities({ clientId: 'c1' })).toEqual([]);
    // A colleague cannot open someone else's client by id at all.
    expect(await crmStore.getClientById('c1')).toBeNull();
  });

  it('delivers a handover made in another browser to the receiver’s browser', async () => {
    // The Team Lead's browser hands c1 to Anita; that state is on the dev server.
    const lead0 = fresh();
    lead0.leadNotes = [
      { id: 'note-2', lead_id: 'l1', author_id: LEAVER.id, body: 'Budget approved', kind: 'note', created_at: NOW, updated_at: NOW, is_deleted: false } as (typeof lead0.leadNotes)[number],
    ];
    saveLocalDb(lead0);
    const staleReceiverCopy = fresh();
    await handOver(SALES_LEAD, [
      { kind: 'client', record_id: 'c1', to_user_id: ANITA.id },
      { kind: 'lead', record_id: 'l1', to_user_id: ANITA.id },
    ]);
    const serverState = fresh();

    // Anita's browser still has the copy from before the handover.
    window.localStorage.setItem('digo_sales_crm_db_v5', JSON.stringify({ ...staleReceiverCopy, leadNotes: [] }));
    window.localStorage.setItem('digo_sales_crm_active_user_v1', ANITA.id);
    expect((await crmStore.getClients()).map((c) => c.id)).not.toContain('c1');

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/__local_crm_db') && (!init?.method || init.method === 'GET')) {
        return { ok: true, json: async () => ({ exists: true, state: serverState }) } as Response;
      }
      return { ok: true, json: async () => ({ ok: true }) } as Response;
    }) as typeof fetch;
    try {
      await crmStore.syncFromDevServerDb(true);
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect((await crmStore.getClients()).map((c) => c.id)).toContain('c1');
    expect((await crmStore.getLeads()).map((l) => l.id)).toContain('l1');
    expect((await crmStore.listLeadNotes('l1')).map((n) => n.id)).toEqual(['note-2']);
    expect(fresh().handovers).toHaveLength(1);
  });

  it('only lets Team Leads hand over employees in their own team, to their own team', async () => {
    await expect(crmHandover.getInventory(MKT_LEAD, LEAVER.id)).rejects.toThrow(/own team/);
    await expect(crmHandover.getInventory(ANITA, LEAVER.id)).rejects.toThrow(/FORBIDDEN/);
    await expect(handOver(SALES_LEAD, [{ kind: 'client', record_id: 'c1', to_user_id: MKT_EMP.id }])).rejects.toThrow(
      /same team/
    );
    await expect(handOver(SALES_LEAD, [{ kind: 'client', record_id: 'c1', to_user_id: ADMIN.id }])).rejects.toThrow(
      /same team/
    );
    // An Admin may hand over anyone.
    await expect(crmHandover.getInventory(ADMIN, LEAVER.id)).resolves.toBeTruthy();

    const fromLeadView = manageableEmployees(SALES_LEAD, fresh().profiles).map((p) => p.id);
    expect(fromLeadView.sort()).toEqual([ANITA.id, BINOD.id, LEAVER.id, NEW_HIRE.id].sort());
    expect(receiversFor(LEAVER, fresh().profiles).map((p) => p.id).sort()).toEqual(
      [ANITA.id, BINOD.id, NEW_HIRE.id, SALES_LEAD.id].sort()
    );
  });

  it('skips records that no longer belong to the employee', async () => {
    await expect(handOver(SALES_LEAD, [{ kind: 'client', record_id: 'c3', to_user_id: BINOD.id }])).rejects.toThrow(
      /Nothing was handed over/
    );
    expect(fresh().clients.find((c) => c.id === 'c3')!.owner_id).toBe(ANITA.id);
  });

  it('undoes within 24 hours, leaving alone anything the new owner already changed', async () => {
    const h = await handOver(
      SALES_LEAD,
      [
        { kind: 'client', record_id: 'c1', to_user_id: ANITA.id },
        { kind: 'client', record_id: 'c2', to_user_id: ANITA.id },
        { kind: 'activity', record_id: 'follow-up-open', to_user_id: ANITA.id },
      ],
      true
    );
    // Anita passes c2 on to Binod after the handover.
    const db = fresh();
    db.clients.find((c) => c.id === 'c2')!.owner_id = BINOD.id;
    saveLocalDb(db);

    const undone = await crmHandover.undo(SALES_LEAD, h.id);
    expect(undone.status).toBe('undone');
    const after = fresh();
    expect(after.clients.find((c) => c.id === 'c1')!.owner_id).toBe(LEAVER.id);
    expect(after.clients.find((c) => c.id === 'c2')!.owner_id).toBe(BINOD.id);
    expect(after.activities.find((a) => a.id === 'follow-up-open')!.user_id).toBe(LEAVER.id);
    expect(after.activities.filter((a) => a.summary.startsWith('Introduce') && !a.is_deleted)).toHaveLength(0);
    expect(await crmHandover.ownershipHistory('clients', 'c1')).toHaveLength(0);

    await expect(crmHandover.undo(SALES_LEAD, h.id)).rejects.toThrow(/already been undone/);
  });

  it('refuses to undo after the window has passed', async () => {
    const h = await handOver(SALES_LEAD, [{ kind: 'client', record_id: 'c1', to_user_id: ANITA.id }]);
    const db = fresh();
    db.handovers.find((x) => x.id === h.id)!.undo_deadline = inHours(-1);
    saveLocalDb(db);
    await expect(crmHandover.undo(SALES_LEAD, h.id)).rejects.toThrow(/undo window/);
  });

  it('blocks deactivation while work is unassigned unless the Team Lead confirms', async () => {
    await expect(crmHandover.deactivate(SALES_LEAD, LEAVER.id, false)).rejects.toThrow(/HANDOVER_INCOMPLETE/);
    expect(fresh().profiles.find((p) => p.id === LEAVER.id)!.status).toBe('active');

    const h = await handOver(SALES_LEAD, [
      { kind: 'client', record_id: 'c1', to_user_id: ANITA.id },
      { kind: 'client', record_id: 'c2', to_user_id: ANITA.id },
      { kind: 'lead', record_id: 'l1', to_user_id: ANITA.id },
      { kind: 'activity', record_id: 'meeting-next-week', to_user_id: ANITA.id },
      { kind: 'activity', record_id: 'follow-up-open', to_user_id: ANITA.id },
      { kind: 'activity', record_id: 'lead-task-open', to_user_id: ANITA.id },
    ]);
    await crmHandover.deactivate(SALES_LEAD, LEAVER.id, false);
    const leaver = fresh().profiles.find((p) => p.id === LEAVER.id)!;
    expect(leaver.status).toBe('deactivated');
    expect(leaver.deactivated_by).toBe(SALES_LEAD.id);

    // Undo gives the account back along with the work.
    await crmHandover.undo(SALES_LEAD, h.id);
    expect(fresh().profiles.find((p) => p.id === LEAVER.id)!.status).toBe('active');
  });

  it('marks and unmarks an employee as leaving, and lists handovers by team', async () => {
    await crmHandover.setLeaving(SALES_LEAD, LEAVER.id, true, 'Last day Friday');
    let leaver = fresh().profiles.find((p) => p.id === LEAVER.id)!;
    expect(leaver.leaving_marked_at).toBeTruthy();
    expect(leaver.leaving_note).toBe('Last day Friday');
    await crmHandover.setLeaving(SALES_LEAD, LEAVER.id, false);
    leaver = fresh().profiles.find((p) => p.id === LEAVER.id)!;
    expect(leaver.leaving_marked_at).toBeNull();

    await handOver(SALES_LEAD, [{ kind: 'client', record_id: 'c1', to_user_id: ANITA.id }]);
    expect(await crmHandover.list(SALES_LEAD)).toHaveLength(1);
    expect(await crmHandover.list(ADMIN)).toHaveLength(1);
    expect(await crmHandover.list(ANITA)).toHaveLength(1); // a receiver sees their own
    expect(await crmHandover.list(BINOD)).toHaveLength(0);
    expect(await crmHandover.list(MKT_LEAD)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Marketing handover command
// ---------------------------------------------------------------------------

const DM_LEAD: DmActor = { id: 'lead', email: 'lead@digosolution.com', fullName: 'Lena Lead', departmentCode: 'marketing', orgRole: 'team_lead' };
const DM_LEAVER: DmActor = { id: 'leaver', email: 'leaver@digosolution.com', fullName: 'Lee Leaver', departmentCode: 'marketing', orgRole: 'employee' };
const DM_A: DmActor = { id: 'a', email: 'a@digosolution.com', fullName: 'Asha', departmentCode: 'marketing', orgRole: 'employee' };
const DM_B: DmActor = { id: 'b', email: 'b@digosolution.com', fullName: 'Bibek', departmentCode: 'marketing', orgRole: 'employee' };
const member = (a: DmActor): DmMember => ({
  id: a.id,
  full_name: a.fullName,
  email: a.email,
  job_title: null,
  org_role: a.orgRole,
  department_code: 'marketing',
  avatar_url: null,
});
const MEMBERS = [DM_LEAD, DM_LEAVER, DM_A, DM_B].map(member);

describe('Employee handover — a departing employee’s out-of-date browser', () => {
  const LATER = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const asUser = (p: Profile) => window.localStorage.setItem('digo_sales_crm_active_user_v1', p.id);
  type Row = Record<string, unknown>;
  type State = Record<string, unknown>;
  const asState = (db: unknown) => structuredClone(db) as State;
  /** The dev server's newest-wins merge, before the handover guard. */
  const newestWins = (existing: State, incoming: State, key: string): Row[] => {
    const byId = new Map<string, Row>();
    for (const r of existing[key] as Row[]) byId.set(String(r.id), r);
    for (const r of incoming[key] as Row[]) {
      const prev = byId.get(String(r.id));
      if (!prev || String(r.updated_at) >= String(prev.updated_at)) byId.set(String(r.id), r);
    }
    return [...byId.values()];
  };
  const ownerOf = (rows: Row[], id: string, field = 'owner_id') => rows.find((r) => r.id === id)?.[field];

  let beforeHandover: State;
  let afterHandover: State;
  let staleLeaverEdit: State;

  beforeEach(async () => {
    window.localStorage.clear();
    await seed();
    beforeHandover = asState(fresh());
    await handOver(SALES_LEAD, [
      { kind: 'client', record_id: 'c1', to_user_id: ANITA.id },
      { kind: 'lead', record_id: 'l1', to_user_id: ANITA.id },
      { kind: 'activity', record_id: 'follow-up-open', to_user_id: ANITA.id },
    ]);
    afterHandover = asState(fresh());
    // The leaver's browser never saw the handover and edits its copy afterwards.
    staleLeaverEdit = structuredClone(beforeHandover);
    const c1 = (staleLeaverEdit.clients as Row[]).find((c) => c.id === 'c1')!;
    c1.company_name = 'Edited by the leaver';
    c1.updated_at = LATER;
    const l1 = (staleLeaverEdit.leads as Row[]).find((l) => l.id === 'l1')!;
    l1.updated_at = LATER;
    const task = (staleLeaverEdit.activities as Row[]).find((a) => a.id === 'follow-up-open')!;
    task.updated_at = LATER;
  });

  it('dev server keeps the handover when the stale browser writes back', () => {
    for (const [key, id, field] of [
      ['clients', 'c1', 'owner_id'],
      ['leads', 'l1', 'owner_id'],
      ['activities', 'follow-up-open', 'user_id'],
    ] as const) {
      const merged = newestWins(afterHandover, staleLeaverEdit, key);
      expect(ownerOf(merged, id, field)).toBe(LEAVER.id); // what happened before the guard
      const guarded = preferHandoverAwareRows(key, merged, afterHandover, staleLeaverEdit);
      expect(ownerOf(guarded, id, field)).toBe(ANITA.id);
    }
    // Records the handover did not touch still merge newest-wins.
    const merged = newestWins(afterHandover, staleLeaverEdit, 'clients');
    expect(preferHandoverAwareRows('clients', merged, afterHandover, staleLeaverEdit)).toEqual(merged.map((r) => (r.id === 'c1' ? expect.anything() : r)));
  });

  it('dev server lets an undo and later reassignments through', async () => {
    const h = (fresh().handovers[0]);
    await crmHandover.undo(SALES_LEAD, h.id);
    const undone = asState(fresh());
    const merged = newestWins(afterHandover, undone, 'clients');
    expect(ownerOf(preferHandoverAwareRows('clients', merged, afterHandover, undone), 'c1')).toBe(LEAVER.id);

    // A Team Lead who knows the handover moves c1 on to Binod: accepted.
    const moved = structuredClone(afterHandover);
    const c1 = (moved.clients as Row[]).find((c) => c.id === 'c1')!;
    c1.owner_id = BINOD.id;
    c1.updated_at = LATER;
    const merged2 = newestWins(afterHandover, moved, 'clients');
    expect(ownerOf(preferHandoverAwareRows('clients', merged2, afterHandover, moved), 'c1')).toBe(BINOD.id);
  });

  it('the stale browser takes the handover on sync and its edits are then refused', async () => {
    window.localStorage.setItem('digo_sales_crm_db_v5', JSON.stringify(staleLeaverEdit));
    asUser(LEAVER);
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/__local_crm_db') && (!init?.method || init.method === 'GET')) {
        return { ok: true, json: async () => ({ exists: true, state: afterHandover }) } as Response;
      }
      return { ok: true, json: async () => ({ ok: true }) } as Response;
    }) as typeof fetch;
    try {
      await crmStore.syncFromDevServerDb(true);
    } finally {
      globalThis.fetch = originalFetch;
    }

    const db = fresh();
    expect(db.clients.find((c) => c.id === 'c1')!.owner_id).toBe(ANITA.id);
    expect(db.leads.find((l) => l.id === 'l1')!.owner_id).toBe(ANITA.id);
    expect(db.activities.find((a) => a.id === 'follow-up-open')!.user_id).toBe(ANITA.id);
    expect((await crmStore.getClients()).map((c) => c.id)).not.toContain('c1');
    await expect(
      crmStore.createActivity({ client_id: 'c1', type: 'call', summary: 'Call the client back' })
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.updateLead('l1', { name: 'Renamed' })).rejects.toThrow(/FORBIDDEN/);
  });
});

describe('Employee handover — marketing projects and tasks', () => {
  let state: DmState;
  let seq = 0;
  const run = <T,>(actor: DmActor, command: DmCommand): T => {
    const result = executeDmCommand(state, actor, MEMBERS, command, {
      now: new Date(Date.UTC(2026, 0, 1, 0, 0, seq)).toISOString(),
      newId: () => `id-${++seq}`,
    });
    state = applyDmChanges(state, result.changes);
    return result.record as T;
  };

  let owned: DmProject;
  let shared: DmProject;
  let task: DmTask;

  beforeEach(() => {
    state = createEmptyDmState();
    owned = run<DmProject>(DM_LEAD, {
      type: 'project.create',
      input: { name: 'Leaver Campaign', owner_id: DM_LEAVER.id, member_ids: [DM_LEAVER.id] },
    });
    shared = run<DmProject>(DM_LEAD, {
      type: 'project.create',
      input: { name: 'Shared Launch', owner_id: DM_A.id, member_ids: [DM_A.id, DM_LEAVER.id, DM_B.id] },
    });
    task = run<DmTask>(DM_LEAD, {
      type: 'task.create',
      input: { project_id: shared.id, title: 'Write launch copy', assignee_id: DM_LEAVER.id },
    });
  });

  const project = (id: string) => state.projects.find((p) => p.id === id)!;

  it('moves ownership and swaps only the departing person on shared projects', () => {
    run(DM_LEAD, {
      type: 'handover.reassign',
      from_user_id: DM_LEAVER.id,
      items: [
        { table: 'projects', id: owned.id, to_user_id: DM_B.id },
        { table: 'projects', id: shared.id, to_user_id: DM_B.id },
        { table: 'tasks', id: task.id, to_user_id: DM_B.id },
      ],
    });
    expect(project(owned.id).owner_id).toBe(DM_B.id);
    expect(project(owned.id).member_ids).toEqual([DM_B.id]);
    // Shared: A still owns it; the leaver's seat goes to B, who was already a member.
    expect(project(shared.id).owner_id).toBe(DM_A.id);
    expect(project(shared.id).member_ids.sort()).toEqual([DM_A.id, DM_B.id].sort());
    expect(state.tasks.find((t) => t.id === task.id)!.assignee_id).toBe(DM_B.id);
    expect(state.activities.some((a) => a.action === 'task.handover')).toBe(true);
  });

  it('adds the receiver to the project when a task moves on its own', () => {
    run(DM_LEAD, {
      type: 'handover.reassign',
      from_user_id: DM_LEAVER.id,
      items: [{ table: 'tasks', id: task.id, to_user_id: DM_B.id }],
    });
    const t2 = run<DmTask>(DM_LEAD, {
      type: 'task.create',
      input: { project_id: owned.id, title: 'Report', assignee_id: DM_LEAVER.id },
    });
    run(DM_LEAD, {
      type: 'handover.reassign',
      from_user_id: DM_LEAVER.id,
      items: [{ table: 'tasks', id: t2.id, to_user_id: DM_A.id }],
    });
    expect(project(owned.id).member_ids).toContain(DM_A.id);
    expect(project(owned.id).member_ids).toContain(DM_LEAVER.id); // project itself was not handed over
  });

  it('is limited to the Lead Marketer and refuses stale items', () => {
    expect(() =>
      run(DM_A, {
        type: 'handover.reassign',
        from_user_id: DM_LEAVER.id,
        items: [{ table: 'tasks', id: task.id, to_user_id: DM_B.id }],
      })
    ).toThrow(DmError);
    run(DM_LEAD, {
      type: 'handover.reassign',
      from_user_id: DM_LEAVER.id,
      items: [{ table: 'tasks', id: task.id, to_user_id: DM_B.id }],
    });
    expect(() =>
      run(DM_LEAD, {
        type: 'handover.reassign',
        from_user_id: DM_LEAVER.id,
        items: [{ table: 'tasks', id: task.id, to_user_id: DM_A.id }],
      })
    ).toThrow(/no longer belongs/);
  });

  it('can be reversed, keeping a receiver who was already on the team', () => {
    run(DM_LEAD, {
      type: 'handover.reassign',
      from_user_id: DM_LEAVER.id,
      items: [{ table: 'projects', id: shared.id, to_user_id: DM_B.id }],
    });
    // Undo: B gives the seat back, but B was a member before, so stays.
    run(DM_LEAD, {
      type: 'handover.reassign',
      from_user_id: DM_B.id,
      items: [{ table: 'projects', id: shared.id, to_user_id: DM_LEAVER.id, keep_from_member: true }],
    });
    expect(project(shared.id).member_ids.sort()).toEqual([DM_A.id, DM_B.id, DM_LEAVER.id].sort());
    expect(project(shared.id).owner_id).toBe(DM_A.id);
  });
});
