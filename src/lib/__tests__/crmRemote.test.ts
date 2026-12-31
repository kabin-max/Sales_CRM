import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RemoteCrmStore, TABLES, connectService, diffState, toCrmError, type RowChange, type RpcClient } from '@/lib/crmRemote';
import { backUpBrowserRecords, readBrowserRecords, uploadBrowserRecords, withoutDatabaseRecords } from '@/lib/browserRecords';
import { createEmptyDatabaseState } from '@/lib/seedData';
import type { Activity, Client, Lead, Profile } from '@/types/crm';

const lead = (id: string, extra: Partial<Lead> = {}) =>
  ({ id, owner_id: 'u1', name: `Lead ${id}`, notes: '', is_deleted: false, created_at: 'x', updated_at: 'x', ...extra }) as Lead;

/** A database that stores nothing but remembers what it was sent. */
function fakeDatabase(tables: Record<string, unknown[]> = {}) {
  const sent: RowChange[][] = [];
  const state = { refuse: null as { message: string; code?: string } | null };
  const client: RpcClient = {
    rpc: async (fn, args) => {
      if (fn === 'crm_load_state') {
        return { data: { ...Object.fromEntries(TABLES.map((t) => [t.table, []])), ...tables }, error: null };
      }
      sent.push(args!.p_changes as RowChange[]);
      return { data: state.refuse ? null : 1, error: state.refuse };
    },
  };
  const remote = new RemoteCrmStore({ client, empty: createEmptyDatabaseState, profile: (r) => r });
  remote.setActor('u1');
  return { client, remote, sent, state, tables };
}

describe('RemoteCrmStore', () => {
  it('sends only the fields that changed', async () => {
    const { remote, sent } = fakeDatabase({ leads: [lead('a'), lead('b')] });
    await remote.refresh();
    const db = remote.load();
    db.leads.find((l) => l.id === 'a')!.notes = 'call back';
    remote.save(db);
    await remote.settle(0);
    expect(sent).toEqual([[{ table: 'leads', op: 'update', id: 'a', row: { notes: 'call back' } }]]);
  });

  it('keeps both changes when two actions started from the same copy', async () => {
    const { remote } = fakeDatabase({ leads: [lead('a')] });
    await remote.refresh();
    const first = remote.load();
    const second = remote.load();
    first.leads[0].notes = 'one';
    second.leads[0].name = 'two';
    remote.save(first);
    remote.save(second);
    expect(remote.load().leads[0]).toMatchObject({ notes: 'one', name: 'two' });
  });

  it('writes nothing for a browser-only save or when nobody is signed in', async () => {
    const { remote, sent } = fakeDatabase();
    const db = remote.load();
    db.leads.push(lead('a'));
    remote.save(db, true);
    remote.setActor(null);
    const other = remote.load();
    other.leads.push(lead('b'));
    remote.save(other);
    await remote.settle(0);
    expect(sent).toEqual([]);
  });

  it('clears records when a different person signs in', async () => {
    const { remote } = fakeDatabase({ leads: [lead('a')] });
    await remote.refresh();
    expect(remote.load().leads).toHaveLength(1);
    remote.setActor('u2');
    expect(remote.load().leads).toHaveLength(0);
  });

  it('refuses to remove records other than department targets', () => {
    const base = { ...createEmptyDatabaseState(), leads: [lead('a')] };
    expect(() => diffState(base, { ...base, leads: [] })).toThrow(/cannot be removed/);
  });

  it('stores a follow-up time as the moment it is in Nepal, and shows it unchanged', async () => {
    const task = { id: 't', client_id: null, lead_id: 'a', due_at: '2027-01-02T04:00' } as unknown as Activity;
    const base = createEmptyDatabaseState();
    expect(diffState(base, { ...base, activities: [task] })[0].row!.due_at).toBe('2027-01-02T04:00+05:45');
    const { remote } = fakeDatabase({ activities: [{ ...task, due_at: '2027-01-01T22:15:00+00:00' }] });
    await remote.refresh();
    expect(remote.load().activities[0].due_at).toBe('2027-01-02T04:00');
  });
});

describe('connectService', () => {
  it('fails the action, and forgets the record, when the database refuses it', async () => {
    const { remote, state } = fakeDatabase();
    state.refuse = { message: 'new row violates row-level security policy', code: '42501' };
    const service = {
      async createLead() {
        const db = remote.load();
        db.leads.push(lead('a'));
        remote.save(db);
        return 'created';
      },
      currentId: () => 'u1',
    };
    connectService(service, remote);
    await expect(service.createLead()).rejects.toThrow(/do not have permission/);
    expect(remote.load().leads).toHaveLength(0);
    expect(service.currentId()).toBe('u1'); // synchronous methods stay synchronous
  });

  it('turns database errors into readable messages', () => {
    expect(toCrmError({ code: '23505', message: 'duplicate key "leads_phone"' }).message).toMatch(/already registered/);
    expect(toCrmError({ code: 'PGRST202', message: 'x' }).message).toMatch(/migration 042/);
    expect(toCrmError(new TypeError('Failed to fetch')).message).toMatch(/connection/);
  });
});

describe('records saved in the browser before the move', () => {
  const KEY = 'test_db';
  const me = { id: '11111111-1111-4111-8111-111111111111', email: 'rep@digosolution.com' } as Profile;
  const old = {
    ...createEmptyDatabaseState(),
    profiles: [{ ...me, id: 'old-1' }],
    leads: [lead('lead-1', { owner_id: 'old-1', converted_client_id: 'cli-1' }), lead('lead-2', { owner_id: 'gone' })],
    clients: [{ id: 'cli-1', owner_id: 'old-1', contact_name: 'C', source_lead_id: 'lead-1' } as Client],
  };
  beforeEach(() => window.localStorage.clear());

  it('are backed up, never lost when storage is full', () => {
    window.localStorage.setItem(KEY, JSON.stringify(old));
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(backUpBrowserRecords(KEY)).toBe(false);
    full.mockRestore();
    expect(backUpBrowserRecords(KEY)).toBe(true);
    expect(readBrowserRecords()!.leads).toHaveLength(2);
    expect(withoutDatabaseRecords(old)).toMatchObject({ leads: [], clients: [], profiles: old.profiles });
  });

  it('upload with new ids and owners, report failures and keep the backup until all are saved', async () => {
    window.localStorage.setItem(KEY, JSON.stringify(old));
    backUpBrowserRecords(KEY);
    const { client, sent } = fakeDatabase();
    const current = { ...createEmptyDatabaseState(), profiles: [me] };
    const result = await uploadBrowserRecords(client, readBrowserRecords()!, current);
    expect(result).toMatchObject({ saved: 2, alreadyThere: 0 });
    expect(result.failed).toEqual([{ what: 'leads: Lead lead-2', reason: expect.stringMatching(/not in the employee directory/) }]);
    const [newLead, newClient, link] = sent[0];
    expect(newLead.row).toMatchObject({ id: newLead.id, owner_id: me.id });
    expect(newLead.row).not.toHaveProperty('converted_client_id');
    expect(newClient.row!.source_lead_id).toBe(newLead.id);
    expect(link).toMatchObject({ op: 'update', id: newLead.id, row: { converted_client_id: newClient.id } });
    expect(readBrowserRecords()).not.toBeNull();
  });
});
