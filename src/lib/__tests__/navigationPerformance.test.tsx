import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RemoteCrmStore, TABLES, connectService } from '@/lib/crmRemote';
import { createEmptyDatabaseState } from '@/lib/seedData';
import { clearPageMemory, setPageMemoryOwner, usePageLoading, usePageState } from '@/lib/pageMemory';
import { lazyPage, preloadPage, setPreloadRoutes } from '@/lib/lazyPage';
import type { Profile } from '@/types/crm';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function render(page: React.ReactElement) {
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(page));
  return {
    text: () => host.textContent,
    rerender: (next: React.ReactElement) => act(() => root.render(next)),
    unmount: () => act(() => root.unmount()),
  };
}

afterEach(() => vi.useRealTimers());

describe('records shown while newer ones arrive', () => {
  const lead = (id: string) => ({ id, owner_id: 'u1', name: id, created_at: 'x', updated_at: 'x' });
  function database() {
    const tables: Record<string, unknown[]> = { leads: [lead('a')] };
    const state = { loads: 0, fail: false };
    const onNewRecords = vi.fn();
    const remote = new RemoteCrmStore({
      client: {
        rpc: async (fn) => {
          if (fn !== 'crm_load_state') return { data: 1, error: null };
          state.loads += 1;
          if (state.fail) return { data: null, error: { message: 'UNAUTHORIZED: Please sign in again.' } };
          return { data: { ...Object.fromEntries(TABLES.map((t) => [t.table, []])), ...tables }, error: null };
        },
      },
      empty: createEmptyDatabaseState,
      profile: (r) => r,
      onNewRecords,
    });
    remote.setActor('u1');
    const service = {
      async listLeads() {
        return remote.load().leads.map((l) => l.id);
      },
      async checkLeads() {
        return remote.load().leads.map((l) => l.id);
      },
      async saveLead() {
        return null;
      },
    };
    connectService(service, remote);
    return { remote, service, tables, state, onNewRecords };
  }
  beforeEach(() => vi.useFakeTimers());

  it('answers from loaded records, reads again behind the screen and announces a difference once', async () => {
    const { service, tables, state, onNewRecords } = database();
    expect(await service.listLeads()).toEqual(['a']);
    tables.leads = [lead('a'), lead('b')];
    vi.advanceTimersByTime(20_000);
    expect(await Promise.all([service.listLeads(), service.listLeads()])).toEqual([['a'], ['a']]);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.loads).toBe(2);
    expect(onNewRecords).toHaveBeenCalledTimes(1);
    expect(await service.listLeads()).toEqual(['a', 'b']);
  });

  it('announces nothing when the records are the same', async () => {
    const { service, onNewRecords } = database();
    await service.listLeads();
    vi.advanceTimersByTime(20_000);
    await service.listLeads();
    await vi.advanceTimersByTimeAsync(0);
    expect(onNewRecords).not.toHaveBeenCalled();
  });

  it('still waits for the database before a decision, after a save, and when the copy is very old', async () => {
    const { service, tables } = database();
    await service.listLeads();
    tables.leads = [lead('b')];
    vi.advanceTimersByTime(20_000);
    expect(await service.checkLeads()).toEqual(['b']);
    tables.leads = [lead('c')];
    await service.saveLead();
    expect(await service.listLeads()).toEqual(['c']);
    tables.leads = [lead('d')];
    vi.advanceTimersByTime(6 * 60_000);
    expect(await service.listLeads()).toEqual(['d']);
  });

  it('shows the reason on the next read when the background read was refused', async () => {
    const { service, state } = database();
    await service.listLeads();
    state.fail = true;
    vi.advanceTimersByTime(20_000);
    await service.listLeads();
    await vi.advanceTimersByTimeAsync(0);
    await expect(service.listLeads()).rejects.toThrow(/UNAUTHORIZED/);
  });

  it('copies only the lists that are used, and never shares them', async () => {
    const { remote } = database();
    await remote.refresh();
    const copy = remote.load();
    copy.leads[0].name = 'changed';
    expect(Object.getOwnPropertyDescriptor(copy, 'activities')?.get).toBeTypeOf('function');
    expect(remote.load().leads[0].name).toBe('a');
    remote.save(copy);
    copy.leads[0].name = 'again';
    expect(remote.load().leads[0].name).toBe('changed');
  });
});

describe('page memory', () => {
  const person = (id: string, org_role: Profile['org_role'] = 'employee') =>
    ({ id, role: 'sales', department_code: 'sales', org_role, status: 'active' }) as Profile;
  let setRows: (rows: string[]) => void;
  let setLoading: (busy: boolean) => void;
  const Page: React.FC<{ filter?: string }> = ({ filter = 'all' }) => {
    const [rows, set] = usePageState<string[]>(`page:${filter}`, []);
    const [loading, setBusy] = usePageLoading(`page:${filter}`);
    setRows = set;
    setLoading = setBusy;
    return <p>{loading ? 'loading' : rows.join() || 'empty'}</p>;
  };
  const load = (rows: string[]) =>
    act(() => {
      setRows(rows);
      setLoading(false);
    });
  beforeEach(() => {
    clearPageMemory();
    setPageMemoryOwner(person('u1'));
  });

  it('opens a page again with what it showed, without a loading state', () => {
    const first = render(<Page />);
    expect(first.text()).toBe('loading');
    load(['a']);
    first.unmount();
    const again = render(<Page />);
    expect(again.text()).toBe('a');
    act(() => setLoading(true));
    expect(again.text()).toBe('a');
  });

  it('keeps each filter apart and ignores a late answer for another filter', () => {
    const view = render(<Page />);
    load(['a']);
    const lateAnswer = setRows;
    view.rerender(<Page filter="mine" />);
    expect(view.text()).toBe('loading');
    load(['b']);
    act(() => lateAnswer(['wrong']));
    expect(view.text()).toBe('b');
    view.rerender(<Page />);
    expect(view.text()).toBe('a');
  });

  it.each([
    ['another person', person('u2')],
    ['the same person with another role', person('u1', 'team_lead')],
    ['nobody', null],
  ])('shows nothing kept to %s, even from an answer that arrives late', (_who, next) => {
    const view = render(<Page />);
    load(['secret']);
    setPageMemoryOwner(next);
    load(['late secret']);
    view.unmount();
    expect(render(<Page />).text()).toBe('loading');
  });
});

describe('preloadPage', () => {
  it('loads only the code of the page the address opens', async () => {
    const one = vi.fn(async () => ({ default: () => null }));
    const two = vi.fn(async () => ({ default: () => null }));
    const One = lazyPage(one);
    const Two = lazyPage(two);
    const Guard: React.FC<{ children: React.ReactNode }> = ({ children }) => <>{children}</>;
    setPreloadRoutes([
      { path: '/one', element: <Guard><One /></Guard> },
      { path: '/two/:id', element: <Two /> },
    ]);
    await preloadPage('/two/5?tab=x');
    expect(two).toHaveBeenCalledTimes(1);
    expect(one).not.toHaveBeenCalled();
    await preloadPage('/nowhere');
  });
});
