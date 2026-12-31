/**
 * CRM records that were saved in this browser before the move to the database.
 *
 * They are first copied to a backup key, then a person uploads them from the
 * notice in the app layout. The backup is only removed once every record is in
 * the database.
 */
import { TABLES, toCrmError, toDbRow, type RowChange, type RpcClient, type TableMap } from './crmRemote';
import type { CrmDatabaseState } from './seedData';
import { createEmptyDatabaseState } from './seedData';
import { normalizeEmail } from './formatters';

const BACKUP_KEY = 'digo_crm_browser_records_backup_v1';
const BATCH = 200;

type Row = Record<string, unknown>;
type Records = Partial<Record<keyof CrmDatabaseState, Row[]>>;

/** Tables whose rows people created. The directory and price settings are managed in the database. */
const UPLOADED = TABLES.filter((t) => t.key !== 'profiles' && t.key !== 'priceSettings');

/** `state` without anything that belongs in the database; the employee directory stays as a cache. */
export function withoutDatabaseRecords(state: CrmDatabaseState): CrmDatabaseState {
  const empty = createEmptyDatabaseState() as unknown as Record<string, unknown>;
  const kept = { ...state, auditLogs: [] } as unknown as Record<string, unknown>;
  for (const { key } of TABLES) if (key !== 'profiles') kept[key] = empty[key];
  return kept as unknown as CrmDatabaseState;
}

function parseRecords(raw: string | null): Records | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Records;
    const has = UPLOADED.some(({ key }) => Array.isArray(parsed[key]) && parsed[key]!.length > 0);
    if (!has) return null;
    const out: Records = { profiles: parsed.profiles ?? [] };
    for (const { key } of UPLOADED) out[key] = parsed[key] ?? [];
    return out;
  } catch {
    return null;
  }
}

/** Copies old records to the backup. False when that failed, so the original must stay untouched. */
export function backUpBrowserRecords(storageKey: string): boolean {
  try {
    const found = parseRecords(window.localStorage.getItem(storageKey));
    if (!found) return true;
    const earlier = parseRecords(window.localStorage.getItem(BACKUP_KEY));
    if (earlier) {
      for (const key of Object.keys(earlier) as Array<keyof CrmDatabaseState>) {
        const known = new Set((found[key] ?? []).map((r) => r.id));
        found[key] = [...(found[key] ?? []), ...(earlier[key] ?? []).filter((r) => !known.has(r.id))];
      }
    }
    window.localStorage.setItem(BACKUP_KEY, JSON.stringify(found));
    return true;
  } catch {
    return false;
  }
}

export function readBrowserRecords(): Records | null {
  try {
    return parseRecords(window.localStorage.getItem(BACKUP_KEY));
  } catch {
    return null;
  }
}

export function countBrowserRecords(records: Records): { leads: number; clients: number; other: number } {
  const count = (key: keyof CrmDatabaseState) => records[key]?.length ?? 0;
  const total = UPLOADED.reduce((sum, { key }) => sum + count(key), 0);
  return { leads: count('leads'), clients: count('clients'), other: total - count('leads') - count('clients') };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Old records may have short ids. The same old id always gives the same new one, so an upload can be repeated. */
async function toUuid(id: string): Promise<string> {
  if (UUID.test(id)) return id.toLowerCase();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`digo-crm:${id}`)));
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = [...hash.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const PERSON_COLUMNS = new Set(
  'owner_id user_id author_id actor_id set_by created_by approved_by assigned_to decided_by handled_by deleted_by denied_by'.split(' ')
);
const RECORD_COLUMNS = new Set('client_id lead_id quotation_id product_id source_lead_id converted_client_id'.split(' '));

export interface UploadResult {
  saved: number;
  alreadyThere: number;
  failed: Array<{ what: string; reason: string }>;
}

function describe(map: TableMap, row: Row): string {
  const name = row.name ?? row.company_name ?? row.contact_name ?? row.number ?? row.title ?? row.summary ?? row.subject ?? row.body;
  return `${map.table.replace(/_/g, ' ')}: ${String(name ?? row.id).slice(0, 80)}`;
}

/** Uploads this browser's old records. `current` is what the database already has. */
export async function uploadBrowserRecords(
  client: RpcClient,
  records: Records,
  current: CrmDatabaseState
): Promise<UploadResult> {
  const idByEmail = new Map(current.profiles.map((p) => [normalizeEmail(p.email), p.id]));
  const people = new Map<string, string>(current.profiles.map((p) => [p.id, p.id]));
  for (const old of records.profiles ?? []) {
    const id = idByEmail.get(normalizeEmail(String(old.email ?? '')));
    if (id) people.set(String(old.id), id);
  }

  const result: UploadResult = { saved: 0, alreadyThere: 0, failed: [] };
  const pending: Array<{ change: RowChange; what: string; counts: boolean }> = [];
  const links: typeof pending = [];

  for (const map of UPLOADED) {
    const existing = new Set((current[map.key] as unknown as Row[]).map((r) => String(r.id)));
    for (const record of records[map.key] ?? []) {
      const id = await toUuid(String(record.id));
      if (existing.has(id)) {
        result.alreadyThere += 1;
        continue;
      }
      const row = toDbRow(map, record);
      for (const [column, value] of Object.entries(row)) {
        if (value === null) delete row[column];
        else if (PERSON_COLUMNS.has(column)) {
          const person = people.get(String(value));
          if (person) row[column] = person;
          else delete row[column];
        } else if (RECORD_COLUMNS.has(column)) row[column] = await toUuid(String(value));
      }
      const what = describe(map, record);
      const owner = map.columns.find((c) => c === 'owner_id' || c === 'user_id' || c === 'author_id');
      if (owner && !row[owner]) {
        result.failed.push({ what, reason: 'Its owner is not in the employee directory.' });
        continue;
      }
      // A converted lead and its client point at each other: link them once both exist.
      if (row.converted_client_id) {
        const linked = { converted_client_id: row.converted_client_id };
        links.push({ change: { table: map.table, op: 'update', id, row: linked }, what: `${what} (link to client)`, counts: false });
        delete row.converted_client_id;
      }
      pending.push({ change: { table: map.table, op: 'insert', id, row: { ...row, id } }, what, counts: true });
    }
  }

  const send = async (items: typeof pending): Promise<Error | null> => {
    const { error } = await client.rpc('crm_apply_changes', { p_changes: items.map((i) => i.change) });
    return error ? toCrmError(error) : null;
  };
  const all = [...pending, ...links];
  for (let i = 0; i < all.length; i += BATCH) {
    const batch = all.slice(i, i + BATCH);
    const saved = (items: typeof pending) => (result.saved += items.filter((x) => x.counts).length);
    if ((await send(batch)) === null) {
      saved(batch);
      continue;
    }
    // One bad record refuses the whole batch: find it by sending them singly.
    for (const item of batch) {
      const error = await send([item]);
      if (error) result.failed.push({ what: item.what, reason: error.message });
      else saved([item]);
    }
  }
  if (result.failed.length === 0) window.localStorage.removeItem(BACKUP_KEY);
  return result;
}
