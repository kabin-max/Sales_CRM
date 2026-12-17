/**
 * HRMS — in-memory repository (tests, and the dev JSON store).
 *
 * `transaction` snapshots the state and restores it if the callback throws, so
 * a failed action never leaves half its writes behind — the same guarantee the
 * Postgres repository gets from a SQL transaction. The dev middleware serializes
 * requests, so there is no interleaving between callers.
 */
import { conflict, HrError, notFound, type DirectoryProfile } from './types.ts';
import { TABLES, type HrRepo, type Row, type TableName, type Where } from './repo.ts';

export type HrState = {
  [K in TableName]: Row[];
} & {
  counters: Record<string, number>;
  /** Stand-in for public.profiles in tests / dev (the dev plugin fills it from the CRM dev DB). */
  directory: DirectoryProfile[];
};

export function emptyHrState(): HrState {
  const base = Object.fromEntries(Object.keys(TABLES).map((t) => [t, [] as Row[]])) as { [K in TableName]: Row[] };
  return { ...base, counters: {}, directory: [] };
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function uuid(): string {
  return globalThis.crypto.randomUUID();
}

function matches(row: Row, where?: Where): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => (row[k] ?? null) === v);
}

export class MemoryHrRepo implements HrRepo {
  private state: HrState;
  private depth = 0;

  constructor(
    state: HrState = emptyHrState(),
    private readonly persist?: (s: HrState) => void,
  ) {
    const empty = emptyHrState();
    this.state = { ...empty, ...state };
    for (const t of Object.keys(TABLES) as TableName[]) this.state[t] = this.state[t] ?? [];
  }

  snapshot(): HrState {
    return clone(this.state);
  }

  setDirectory(profiles: DirectoryProfile[]): void {
    this.state.directory = clone(profiles);
  }

  private save(): void {
    if (this.depth === 0) this.persist?.(this.state);
  }

  async list<T>(table: TableName, where?: Where): Promise<T[]> {
    return clone(this.state[table].filter((r) => matches(r, where))) as T[];
  }

  async get<T>(table: TableName, id: string): Promise<T | null> {
    const row = this.state[table].find((r) => r.id === id);
    return row ? (clone(row) as T) : null;
  }

  async insert<T>(table: TableName, row: Row): Promise<T> {
    const spec = TABLES[table];
    const full: Row = { id: uuid(), ...row };
    if ('versioned' in spec && spec.versioned && full.version === undefined) full.version = 1;
    for (const key of Object.keys(full)) {
      if (!(spec.columns as readonly string[]).includes(key)) {
        throw new HrError(500, 'UNKNOWN_COLUMN', `Column ${table}.${key} is not in the HRMS table registry.`);
      }
    }
    if (this.state[table].some((r) => r.id === full.id)) throw conflict('That record already exists.');
    this.state[table].push(clone(full));
    this.save();
    return clone(full) as T;
  }

  async update<T>(table: TableName, id: string, patch: Row, expectVersion?: number): Promise<T> {
    const spec = TABLES[table];
    const idx = this.state[table].findIndex((r) => r.id === id);
    if (idx < 0) throw notFound('The record');
    const current = this.state[table][idx];
    for (const key of Object.keys(patch)) {
      if (!(spec.columns as readonly string[]).includes(key)) {
        throw new HrError(500, 'UNKNOWN_COLUMN', `Column ${table}.${key} is not in the HRMS table registry.`);
      }
    }
    const next: Row = { ...current, ...clone(patch), id };
    if ('versioned' in spec && spec.versioned) {
      const v = Number(current.version ?? 1);
      if (expectVersion !== undefined && expectVersion !== v) {
        throw conflict('Someone else changed this record. Reload and try again.', 'STALE_VERSION');
      }
      next.version = v + 1;
    }
    this.state[table][idx] = next;
    this.save();
    return clone(next) as T;
  }

  async remove(table: TableName, id: string): Promise<void> {
    this.state[table] = this.state[table].filter((r) => r.id !== id);
    this.save();
  }

  async nextNumber(counter: string): Promise<number> {
    const n = (this.state.counters[counter] ?? 0) + 1;
    this.state.counters[counter] = n;
    this.save();
    return n;
  }

  async transaction<T>(fn: (repo: HrRepo) => Promise<T>): Promise<T> {
    const before = clone(this.state);
    this.depth += 1;
    try {
      const out = await fn(this);
      this.depth -= 1;
      this.save();
      return out;
    } catch (err) {
      this.depth -= 1;
      this.state = before;
      throw err;
    }
  }

  async completeProfile(profileId: string, patch: { manager_id: string | null; joined_on: string | null; job_title: string | null }): Promise<void> {
    const p = this.state.directory.find((x) => x.id === profileId);
    if (!p) return;
    p.manager_id ??= patch.manager_id;
    p.joined_on ??= patch.joined_on;
    if (!p.job_title) p.job_title = patch.job_title;
    this.save();
  }

  async updateProfileHr(profileId: string, patch: { manager_id?: string | null; joined_on?: string | null; job_title?: string | null; phone?: string | null }): Promise<void> {
    const p = this.state.directory.find((x) => x.id === profileId);
    if (!p) return;
    if ('manager_id' in patch) p.manager_id = patch.manager_id ?? null;
    if ('joined_on' in patch) p.joined_on = patch.joined_on ?? null;
    if ('job_title' in patch) p.job_title = patch.job_title ?? null;
    if ('phone' in patch) p.phone = patch.phone ?? null;
    this.save();
  }

  async profiles(): Promise<DirectoryProfile[]> {
    return clone(this.state.directory);
  }
}
