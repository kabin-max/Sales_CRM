/**
 * CRM records in the shared database (Supabase mode).
 *
 * The store's business rules read and change one `CrmDatabaseState`. Here that
 * state is a copy in memory of what the database lets this person see:
 *  - `load()` hands out a copy and remembers what it was copied from;
 *  - `save()` compares the changed copy with that original and sends only the
 *    differences, as one all-or-nothing request (`crm_apply_changes`);
 *  - `refresh()` reads the database again (`crm_load_state`).
 *
 * Nothing listed in TABLES is ever written to the browser's storage.
 */
import type { CrmDatabaseState } from './seedData';

type Row = Record<string, unknown>;
type StateKey = keyof CrmDatabaseState;

export interface RpcClient {
  rpc(
    fn: string,
    args?: Record<string, unknown>
  ): PromiseLike<{ data: unknown; error: { message: string; code?: string; details?: string | null } | null }>;
}

export interface TableMap {
  key: StateKey;
  table: string;
  /** Database columns the app may write. */
  columns: readonly string[];
  /** App field name for a column, where they differ. */
  fields?: Readonly<Record<string, string>>;
  /** Where the app adds new rows: lists shown newest first add at the start. */
  addAt: 'start' | 'end';
  canDelete?: boolean;
}

const words = (text: string) => text.trim().split(/\s+/);

/** In dependency order: a row is inserted after the rows it points to. */
export const TABLES: readonly TableMap[] = [
  {
    key: 'profiles',
    table: 'profiles',
    columns: words('full_name avatar_url role department_code org_role job_title phone manager_id status'),
    addAt: 'end',
  },
  {
    key: 'leads',
    table: 'leads',
    columns: words(`owner_id name company_name phone email city pan source interests marketing_consent notes
      estimated_value_npr followup_date calendar_status calendar_lead_text calendar_other_status
      calendar_description status first_contacted_at converted_client_id converted_at is_deleted deleted_at
      created_at updated_at priority expected_value_npr tags board_position denied_reason denied_at denied_by`),
    addAt: 'start',
  },
  {
    key: 'clients',
    table: 'clients',
    columns: words(`owner_id contact_name company_name phone email address source tags notes last_contacted_at
      is_deleted deleted_at deleted_by created_by created_at updated_at city services source_lead_id
      converted_at pan onboarded_value_npr`),
    addAt: 'start',
  },
  {
    key: 'leadNotes',
    table: 'lead_notes',
    columns: words('lead_id author_id body kind created_at updated_at is_deleted'),
    addAt: 'end',
  },
  {
    key: 'leadActivities',
    table: 'lead_activities',
    columns: words('lead_id actor_id type body metadata created_at'),
    addAt: 'end',
  },
  {
    key: 'activities',
    table: 'activities',
    columns: words(`client_id lead_id user_id type outcome summary notes occurred_at is_task due_at completed_at
      calendar_status calendar_lead_text calendar_other_status calendar_description is_deleted deleted_at
      deleted_by created_at updated_at`),
    addAt: 'start',
  },
  {
    key: 'products',
    table: 'products',
    columns: words(`name business_line unit standard_price minimum_price currency vat_flag active is_aws_line
      description created_at updated_at`),
    addAt: 'end',
  },
  {
    key: 'priceSettings',
    table: 'price_settings',
    columns: words(`distributor_discount_pct remittance_fx_pct minimum_margin_pct discount_limit_pct
      auto_send_ceiling_npr validity_days_default validity_days_aws nrb_selling_rate quote_terms_text
      effective_from updated_at updated_by`),
    addAt: 'end',
  },
  {
    key: 'quotations',
    table: 'quotations',
    columns: words(`client_id client_name company_name client_email client_phone client_pan number version status
      valid_until business_line currency fx_rate subtotal discount_amount discount_pct vat_amount total total_usd
      cost margin margin_pct is_below_floor requires_approval approval_reasons approval_status approved_by
      approved_at approval_notes public_link_token pdf_link notes terms_text created_by created_at updated_at
      sent_at accepted_at accepted_by_name signatory_title`),
    addAt: 'end',
  },
  {
    key: 'quotationItems',
    table: 'quotation_items',
    columns: words(`quotation_id product_id product_name description business_line unit qty unit_price unit_cost
      discount_pct vat_applicable subtotal is_aws_line aws_specs`),
    addAt: 'end',
  },
  {
    key: 'quoteEvents',
    table: 'quote_events',
    columns: words('quotation_id event actor_name actor_ip notes created_at'),
    addAt: 'end',
  },
  {
    key: 'handoffTasks',
    table: 'handoff_tasks',
    columns: words(`client_id client_name company_name value_npr business_line department task_type title
      description status assigned_to assigned_name due_date completed_at completed_by notes aws_account_id
      cohort_name seats_count invoice_number invoice_amount_npr tds_amount_npr payment_status payment_due_date
      created_at updated_at`),
    addAt: 'start',
  },
  {
    key: 'targets',
    table: 'sales_targets',
    columns: words(`user_id period_month revenue_target_npr deals_won_target daily_calls_target
      daily_meetings_target set_by created_at updated_at`),
    fields: { deals_won_target: 'clients_target' },
    addAt: 'end',
  },
  {
    key: 'departmentTargets',
    table: 'department_targets',
    columns: words('department_code period_type period_start metric target_value status notes set_by created_at updated_at'),
    addAt: 'end',
    canDelete: true,
  },
  {
    key: 'employeeTargets',
    table: 'employee_targets',
    columns: words(`user_id department_code period_type period_start metric target_value status notes set_by
      created_at updated_at`),
    addAt: 'end',
  },
  {
    key: 'workspaceLeaveRequests',
    table: 'workspace_leave_requests',
    columns: words(`user_id employee dept dept_code type dates start_date end_date days reason status created_at
      decided_by decided_at`),
    fields: {
      user_id: 'userId', dept_code: 'deptCode', start_date: 'startDate', end_date: 'endDate',
      created_at: 'createdAt', decided_by: 'decidedBy', decided_at: 'decidedAt',
    },
    addAt: 'start',
  },
  {
    key: 'workspaceInternalRequests',
    table: 'workspace_internal_requests',
    columns: words('user_id employee dept dept_code type subject status created handled_by updated_at'),
    fields: { user_id: 'userId', dept_code: 'deptCode', handled_by: 'handledBy', updated_at: 'updatedAt' },
    addAt: 'start',
  },
];

export interface RowChange {
  table: string;
  op: 'insert' | 'update' | 'delete';
  id: string;
  row?: Row;
}

/** Columns that cannot hold the empty text the forms use for "not set". */
const EMPTY_IS_NULL = /(_at|_date|_by|_id|_to|_until|_from)$/;
const DB_TIMESTAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?([+-]\d\d:\d\d|Z)$/;

/**
 * Follow-up times are wall-clock times in Nepal ("2027-01-02T14:00", no zone),
 * and screens read the date from the text. The database needs the exact moment.
 */
const NEPAL_OFFSET = '+05:45';
const NEPAL_OFFSET_MS = (5 * 60 + 45) * 60_000;
function dueToDb(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  if (/^\d{4}-\d\d-\d\d$/.test(value)) return `${value}T00:00:00${NEPAL_OFFSET}`;
  return /T\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(value) ? `${value}${NEPAL_OFFSET}` : value;
}
function dueFromDb(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return new Date(Date.parse(value) + NEPAL_OFFSET_MS).toISOString().slice(0, 16);
}

function rowsOf(state: CrmDatabaseState, map: TableMap): Row[] {
  const value = state[map.key] as unknown;
  if (Array.isArray(value)) return value as Row[];
  return value ? [value as Row] : [];
}

/** One app record as database columns. */
export function toDbRow(map: TableMap, record: Row): Row {
  const out: Row = {};
  for (const column of map.columns) {
    const value = record[map.fields?.[column] ?? column];
    if (value === undefined) continue;
    if (value === '' && EMPTY_IS_NULL.test(column)) out[column] = null;
    else out[column] = column === 'due_at' ? dueToDb(value) : value;
  }
  return out;
}

/** One database row as the app's record. */
export function fromDbRow(map: TableMap, row: Row): Row {
  const out: Row = {};
  for (const [column, value] of Object.entries(row)) {
    if (column === 'due_at') {
      out.due_at = dueFromDb(value);
      continue;
    }
    // One spelling of a time everywhere, so sorting and comparing text works.
    out[map.fields?.[column] ?? column] =
      typeof value === 'string' && DB_TIMESTAMP.test(value) ? new Date(value).toISOString() : value;
  }
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The row changes that turn `base` into `next`: inserts, then updates, then deletes. */
export function diffState(base: CrmDatabaseState, next: CrmDatabaseState): RowChange[] {
  const inserts: RowChange[] = [];
  const updates: RowChange[] = [];
  const deletes: RowChange[] = [];
  for (const map of TABLES) {
    if (base[map.key] === next[map.key]) continue;
    const before = new Map(rowsOf(base, map).map((r) => [String(r.id), r]));
    const after = rowsOf(next, map);
    const added: RowChange[] = [];
    for (const record of after) {
      const id = String(record.id);
      const old = before.get(id);
      const row = toDbRow(map, record);
      if (!old) {
        // Leave out empty values so the column defaults apply.
        const filled = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null));
        added.push({ table: map.table, op: 'insert', id, row: { id: record.id, ...filled } });
        continue;
      }
      const oldRow = toDbRow(map, old);
      const changed = Object.fromEntries(Object.entries(row).filter(([c, v]) => !same(v, oldRow[c])));
      if (Object.keys(changed).some((c) => c !== 'updated_at')) {
        updates.push({ table: map.table, op: 'update', id, row: changed });
      }
    }
    if (map.addAt === 'start') added.reverse();
    inserts.push(...added);
    const kept = new Set(after.map((r) => String(r.id)));
    for (const id of before.keys()) {
      if (kept.has(id)) continue;
      if (!map.canDelete) throw new Error(`Records in ${map.table} cannot be removed.`);
      deletes.push({ table: map.table, op: 'delete', id });
    }
  }
  return [...inserts, ...updates, ...deletes];
}

/** Put the changes between `base` and `next` on top of `current`, which may be newer than `base`. */
function rebase(current: CrmDatabaseState, base: CrmDatabaseState, next: CrmDatabaseState): CrmDatabaseState {
  const merged = { ...current } as unknown as Record<string, unknown>;
  if (current === base) {
    for (const key of Object.keys(next) as StateKey[]) {
      if (next[key] !== base[key]) merged[key] = structuredClone(next[key]);
    }
    return merged as unknown as CrmDatabaseState;
  }
  const mapped = new Set<StateKey>(TABLES.map((t) => t.key));
  for (const key of Object.keys(next) as StateKey[]) {
    if (!mapped.has(key) && base[key] !== next[key] && !same(base[key], next[key])) merged[key] = structuredClone(next[key]);
  }
  for (const map of TABLES) {
    if (base[map.key] === next[map.key]) continue;
    const before = new Map(rowsOf(base, map).map((r) => [String(r.id), r]));
    const after = new Map(rowsOf(next, map).map((r) => [String(r.id), r]));
    const rows = rowsOf(current, map)
      .filter((r) => after.has(String(r.id)) || !before.has(String(r.id)))
      .map((r) => {
        const old = before.get(String(r.id));
        const now = after.get(String(r.id));
        if (!old || !now) return r;
        const changed = Object.entries(now).filter(([field, value]) => !same(value, old[field]));
        return changed.length ? { ...r, ...structuredClone(Object.fromEntries(changed)) } : r;
      });
    const present = new Set(rows.map((r) => String(r.id)));
    const added = [...after.values()]
      .filter((r) => !before.has(String(r.id)) && !present.has(String(r.id)))
      .map((r) => structuredClone(r));
    const all = map.addAt === 'start' ? [...added, ...rows] : [...rows, ...added];
    merged[map.key] = Array.isArray(current[map.key]) ? all : (all[0] ?? current[map.key]);
  }
  return merged as unknown as CrmDatabaseState;
}

/**
 * A copy of `source` that copies each list only when it is first used. Most
 * calls read two or three of the lists; copying all of them every time was slow.
 */
function lazyCopy(source: CrmDatabaseState): CrmDatabaseState {
  const copy = {} as CrmDatabaseState;
  for (const key of Object.keys(source) as StateKey[]) {
    const set = (value: unknown) =>
      Object.defineProperty(copy, key, { value, writable: true, enumerable: true, configurable: true });
    Object.defineProperty(copy, key, {
      enumerable: true,
      configurable: true,
      set,
      get: () => {
        const value = structuredClone(source[key]);
        set(value);
        return value;
      },
    });
  }
  return copy;
}

/** `state` with every list nobody has used yet shown as the original in `base`. */
function usedLists(state: CrmDatabaseState, base: CrmDatabaseState): CrmDatabaseState {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(state) as StateKey[]) {
    out[key] = Object.getOwnPropertyDescriptor(state, key)?.get ? base[key] : state[key];
  }
  return out as unknown as CrmDatabaseState;
}

/** A database error as a sentence a person can act on. */
export function toCrmError(error: unknown): Error {
  const e = (error ?? {}) as { message?: string; code?: string };
  const message = String(e.message ?? '').trim();
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return new Error('Could not reach the database. Check your connection and try again.');
  }
  if (error instanceof Error) return error;
  if (e.code === '23505') {
    if (/phone|email/.test(message)) {
      return new Error('DUPLICATE_CONTACT: This phone number or email is already registered to another lead or client.');
    }
    return new Error('DUPLICATE: This record already exists. Refresh the page and try again.');
  }
  if (e.code === '42501' && !/^FORBIDDEN/.test(message)) {
    return new Error('FORBIDDEN: You do not have permission to change this record.');
  }
  if (e.code === 'PGRST202' || e.code === '42P01') {
    return new Error('The database is missing the latest CRM update (migration 042). Ask an Administrator to apply it.');
  }
  return new Error(message || 'The database could not complete this request.');
}

/** Records older than this are read again. */
const MAX_AGE_MS = 15_000;
/** Up to this age a screen shows what is loaded at once, while the newer records arrive. */
const MAX_SHOWN_AGE_MS = 5 * 60_000;

export interface RemoteStoreOptions {
  client: RpcClient;
  empty: () => CrmDatabaseState;
  /** Shape a profile row the way the rest of the app expects. */
  profile: (row: Row) => Row;
  /** Called with the new state after it changed; used to keep the profile directory cached. */
  onChange?: (state: CrmDatabaseState) => void;
  /** Called when `refreshForRead` found newer records after the screen was already answered. */
  onNewRecords?: () => void;
}

export class RemoteCrmStore {
  /** Never changed in place: every change replaces the whole object. */
  private memory: CrmDatabaseState;
  private origin = new WeakMap<CrmDatabaseState, CrmDatabaseState>();
  private actorId: string | null = null;
  private loadedAt = 0;
  private saves: Array<Promise<Error | null>> = [];
  private loading: Promise<void> | null = null;
  /** A background read started by `refreshForRead` is under way. */
  private renewing = false;

  constructor(private options: RemoteStoreOptions) {
    this.memory = options.empty();
  }

  /** Start again from `state` (browser-only data such as cached profiles). */
  seed(state: CrmDatabaseState): void {
    this.memory = structuredClone(state);
  }

  /** Who is signed in. A different person, or nobody, clears every loaded record. */
  setActor(actorId: string | null): void {
    if (actorId === this.actorId) return;
    this.actorId = actorId;
    this.loadedAt = 0;
    const empty = this.options.empty();
    const cleared = { ...this.memory } as unknown as Record<string, unknown>;
    for (const { key } of TABLES) if (key !== 'profiles') cleared[key] = empty[key];
    this.memory = cleared as unknown as CrmDatabaseState;
  }

  load(): CrmDatabaseState {
    const copy = lazyCopy(this.memory);
    this.origin.set(copy, this.memory);
    return copy;
  }

  /** `localOnly` updates this browser's copy without writing to the database. */
  save(state: CrmDatabaseState, localOnly = false): void {
    const base = this.origin.get(state) ?? this.memory;
    const next = usedLists(state, base);
    const changes = localOnly || !this.actorId ? [] : diffState(base, next);
    this.memory = rebase(this.memory, base, next);
    // The same object may be changed and saved again.
    const saved = { ...next } as unknown as Record<string, unknown>;
    for (const key of Object.keys(next) as StateKey[]) {
      if (next[key] !== base[key]) saved[key] = structuredClone(next[key]);
    }
    this.origin.set(state, saved as unknown as CrmDatabaseState);
    this.options.onChange?.(this.memory);
    if (changes.length === 0) return;
    const previous = this.saves[this.saves.length - 1] ?? Promise.resolve(null);
    this.saves.push(previous.then(() => this.send(changes)));
  }

  private async send(changes: RowChange[]): Promise<Error | null> {
    try {
      const { error } = await this.options.client.rpc('crm_apply_changes', { p_changes: changes });
      return error ? toCrmError(error) : null;
    } catch (err) {
      return toCrmError(err);
    } finally {
      // Read back what the database stored, or drop what it refused.
      this.loadedAt = 0;
    }
  }

  /** Marks the current position, for `settle`. */
  mark(): number {
    return this.saves.length;
  }

  /** Wait for the saves made since `mark`; throws if the database refused one. */
  async settle(mark: number): Promise<void> {
    const results = await Promise.all(this.saves.slice(mark));
    const failed = results.find((r) => r !== null);
    if (failed) {
      await this.refresh(true).catch(() => undefined);
      throw failed;
    }
  }

  markStale(): void {
    this.loadedAt = 0;
  }

  /** Read the database again if the copy is old, or always with `force`. */
  refresh(force = false): Promise<void> {
    if (!this.actorId) return Promise.resolve();
    if (!force && Date.now() - this.loadedAt < MAX_AGE_MS) return Promise.resolve();
    this.loading ??= this.read().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  /**
   * For showing records: do not make the screen wait only because the copy is a
   * little old. It is answered with what is loaded, and `onNewRecords` follows
   * if the database had something newer. Still waits when nothing is loaded,
   * after a save, or when something else changed the records (`markStale`).
   */
  refreshForRead(): Promise<void> {
    if (!this.actorId || this.loadedAt === 0 || Date.now() - this.loadedAt > MAX_SHOWN_AGE_MS) return this.refresh();
    if (this.renewing || (Date.now() - this.loadedAt < MAX_AGE_MS && !this.loading)) return Promise.resolve();
    this.renewing = true;
    const before = this.memory;
    const actor = this.actorId;
    const renewed = this.loading ?? this.refresh();
    renewed.then(
      () => {
        this.renewing = false;
        if (this.actorId !== actor) return;
        const after = this.memory;
        if (TABLES.some(({ key }) => before[key] !== after[key] && !same(before[key], after[key]))) {
          this.options.onNewRecords?.();
        }
      },
      // The next read waits for the database, so the person sees the reason.
      () => {
        this.renewing = false;
        this.markStale();
      }
    );
    return Promise.resolve();
  }

  private async read(): Promise<void> {
    for (;;) {
      const actor = this.actorId;
      const saves = this.saves.length;
      await this.saves[saves - 1];
      const { data, error } = await this.options.client.rpc('crm_load_state');
      if (this.actorId !== actor) return;
      if (error) throw toCrmError(error);
      // A save made meanwhile is not in this answer: ask again.
      if (this.saves.length !== saves) continue;
      this.install(data as Record<string, Row[]> & { quotation_costs?: { quotations: Row[]; items: Row[] } });
      return;
    }
  }

  private install(data: Record<string, Row[]> & { quotation_costs?: { quotations: Row[]; items: Row[] } }): void {
    const next = { ...this.memory } as unknown as Record<string, unknown>;
    const quoteCosts = new Map((data.quotation_costs?.quotations ?? []).map((r) => [r.id, r]));
    const itemCosts = new Map((data.quotation_costs?.items ?? []).map((r) => [r.id, r]));
    for (const map of TABLES) {
      const rows = data[map.table];
      if (!Array.isArray(rows)) throw new Error(`The database did not return ${map.table}. Refresh the page and try again.`);
      const records = rows.map((r) => fromDbRow(map, r));
      if (map.key === 'priceSettings') {
        if (records[0]) next[map.key] = records[0];
      } else if (map.key === 'profiles') {
        next[map.key] = records.map(this.options.profile);
      } else if (map.key === 'quotations') {
        next[map.key] = records.map((r) => ({ cost: 0, margin: 0, margin_pct: 0, ...r, ...quoteCosts.get(r.id) }));
      } else if (map.key === 'quotationItems') {
        next[map.key] = records.map(({ sort_order: _order, ...r }) => ({ unit_cost: 0, ...r, ...itemCosts.get(r.id) }));
      } else {
        next[map.key] = records;
      }
    }
    this.memory = next as unknown as CrmDatabaseState;
    this.loadedAt = Date.now();
    this.options.onChange?.(this.memory);
  }
}

const READS = /^(get|list|search|check|calculate|is|has|find)/;
/** Reads that fill a screen; the others decide something and need current records. */
const SCREEN_READS = /^(get|list|search)/;

/**
 * Make every async method of a service read current records first, and finish
 * only when the database has accepted its changes. A refused change rejects the
 * method, so the screen shows the reason instead of a false success.
 */
export function connectService(service: object, remote: RemoteCrmStore, skip: readonly string[] = []): void {
  const target = service as Record<string, unknown>;
  for (const [name, fn] of Object.entries(target)) {
    if (skip.includes(name) || typeof fn !== 'function') continue;
    if (Object.prototype.toString.call(fn) !== '[object AsyncFunction]') continue;
    target[name] = async function (this: unknown, ...args: unknown[]) {
      try {
        await (SCREEN_READS.test(name) ? remote.refreshForRead() : remote.refresh());
        const mark = remote.mark();
        const result = await fn.apply(this, args);
        await remote.settle(mark);
        // Some methods write through their own database function.
        if (!READS.test(name)) remote.markStale();
        return result;
      } catch (err) {
        throw toCrmError(err);
      }
    };
  }
}
