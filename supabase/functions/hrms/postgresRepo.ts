/**
 * HRMS — Postgres repository (Edge Function only, Deno).
 * Connects with SUPABASE_DB_URL of the SHARED Digo project.
 *
 * SQL is built only from names in TABLES (validated identifiers), never from
 * input. Values travel as one jsonb parameter (passed as an object: the driver
 * serialises jsonb itself; pre-stringifying would double-encode) and are converted by Postgres
 * itself (jsonb_populate_record against the table's row type), so uuid[],
 * numeric, date and jsonb columns all round-trip without driver-specific casts.
 */
import postgres from 'postgres';
import { TABLES, type HrRepo, type Row, type TableName, type Where } from '../_shared/hrms/repo.ts';
import { conflict, HrError, notFound, type DirectoryProfile } from '../_shared/hrms/types.ts';

type Sql = ReturnType<typeof postgres>;
type Tx = postgres.TransactionSql;

const IDENT = /^[a-z_][a-z0-9_]*$/;

function ident(name: string): string {
  if (!IDENT.test(name)) throw new HrError(500, 'BAD_IDENTIFIER', `Unsafe identifier: ${name}`);
  return `"${name}"`;
}

function columnsOf(table: TableName): readonly string[] {
  return TABLES[table].columns;
}

function assertColumns(table: TableName, keys: string[]): void {
  const cols = columnsOf(table);
  for (const k of keys) {
    if (!cols.includes(k)) throw new HrError(500, 'UNKNOWN_COLUMN', `Column ${table}.${k} is not in the HRMS table registry.`);
  }
}

/** Keep only registry columns from a to_jsonb(row) result. */
function pick(table: TableName, raw: Record<string, unknown>): Row {
  const out: Row = {};
  for (const c of columnsOf(table)) out[c] = raw[c] ?? null;
  return out;
}

function translateError(err: unknown): never {
  const e = err as { code?: string; message?: string; constraint_name?: string };
  const msg = String(e?.message ?? '');
  const tagged = /^([A-Z_]+): (.*)$/.exec(msg);
  if (tagged && ['INVALID_TRANSITION', 'DUPLICATE_APPLICATION', 'JOB_CLOSED', 'JOB_NOT_FOUND', 'LEGACY_STATUS_READ_ONLY'].includes(tagged[1])) {
    throw new HrError(tagged[1] === 'JOB_NOT_FOUND' ? 404 : tagged[1] === 'JOB_CLOSED' ? 410 : 409, tagged[1], tagged[2]);
  }
  if (e?.code === '23505') throw conflict('That record already exists.', 'DUPLICATE');
  if (e?.code === '23503') throw conflict('This record is linked to others and cannot be changed that way.', 'REFERENCED');
  if (e?.code === '23514') throw new HrError(422, 'VALIDATION', 'Some values are not allowed.', { fields: {} });
  throw err;
}

export class PostgresHrRepo implements HrRepo {
  private constructor(
    private readonly sql: Sql | Tx,
    private readonly root: Sql,
    private readonly inTx: boolean,
  ) {}

  static connect(url: string): PostgresHrRepo {
    const sql = postgres(url, { prepare: false, max: 4, idle_timeout: 20, connection: { TimeZone: 'UTC' } });
    return new PostgresHrRepo(sql, sql, false);
  }

  private async run<T = Record<string, unknown>>(text: string, params: unknown[]): Promise<T[]> {
    try {
      return (await this.sql.unsafe(text, params as never[])) as unknown as T[];
    } catch (err) {
      translateError(err);
    }
  }

  async list<T>(table: TableName, where?: Where): Promise<T[]> {
    const t = ident(table);
    const keys = Object.keys(where ?? {});
    assertColumns(table, keys);
    let text = `SELECT to_jsonb(x.*) AS j FROM public.${t} x`;
    const params: unknown[] = [];
    if (keys.length) {
      // Typed comparison: the filter values are converted to the column types by Postgres.
      text += `, jsonb_populate_record(NULL::public.${t}, $1::jsonb) w WHERE ${keys
        .map((k) => `x.${ident(k)} IS NOT DISTINCT FROM w.${ident(k)}`)
        .join(' AND ')}`;
      params.push(where); // postgres.js serialises jsonb parameters itself
    }
    const rows = await this.run<{ j: Record<string, unknown> }>(text, params);
    return rows.map((r) => pick(table, r.j) as T);
  }

  async get<T>(table: TableName, id: string): Promise<T | null> {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
    const rows = await this.run<{ j: Record<string, unknown> }>(
      `SELECT to_jsonb(x.*) AS j FROM public.${ident(table)} x WHERE x.id::text = $1`,
      [id],
    );
    return rows[0] ? (pick(table, rows[0].j) as T) : null;
  }

  async insert<T>(table: TableName, row: Row): Promise<T> {
    const keys = Object.keys(row).filter((k) => row[k] !== undefined);
    assertColumns(table, keys);
    const t = ident(table);
    const cols = keys.map(ident).join(', ');
    const rows = await this.run<{ j: Record<string, unknown> }>(
      `INSERT INTO public.${t} (${cols})
       SELECT ${cols} FROM jsonb_populate_record(NULL::public.${t}, $1::jsonb)
       RETURNING to_jsonb(${t}.*) AS j`,
      [row],
    );
    return pick(table, rows[0].j) as T;
  }

  async update<T>(table: TableName, id: string, patch: Row, expectVersion?: number): Promise<T> {
    const keys = Object.keys(patch).filter((k) => patch[k] !== undefined && k !== 'id' && k !== 'version');
    assertColumns(table, keys);
    const t = ident(table);
    const spec = TABLES[table] as { versioned?: boolean };
    const sets = keys.map(ident);
    if (spec.versioned) sets.push('"version"');
    const values = keys.map((k) => `r.${ident(k)}`);
    if (spec.versioned) values.push(`public.${t}."version" + 1`);
    if (!sets.length) {
      const current = await this.get<T>(table, id);
      if (!current) throw notFound('The record');
      return current;
    }
    const params: unknown[] = [patch, id];
    let text = `UPDATE public.${t} SET (${sets.join(', ')}) = (SELECT ${values.join(', ')} FROM jsonb_populate_record(NULL::public.${t}, $1::jsonb) r)
                WHERE public.${t}.id::text = $2`;
    if (spec.versioned && expectVersion !== undefined) {
      text += ` AND public.${t}."version" = $3`;
      params.push(expectVersion);
    }
    text += ` RETURNING to_jsonb(public.${t}.*) AS j`;
    const rows = await this.run<{ j: Record<string, unknown> }>(text, params);
    if (!rows[0]) {
      if (expectVersion !== undefined && (await this.get(table, id))) {
        throw conflict('Someone else changed this record. Reload and try again.', 'STALE_VERSION');
      }
      throw notFound('The record');
    }
    return pick(table, rows[0].j) as T;
  }

  async remove(table: TableName, id: string): Promise<void> {
    await this.run(`DELETE FROM public.${ident(table)} WHERE id::text = $1`, [id]);
  }

  async nextNumber(counter: string): Promise<number> {
    const rows = await this.run<{ n: string }>(`SELECT public.hr_next_number($1)::text AS n`, [counter]);
    return Number(rows[0].n);
  }

  async transaction<T>(fn: (repo: HrRepo) => Promise<T>): Promise<T> {
    if (this.inTx) return fn(this);
    try {
      return (await this.root.begin(async (tx) => fn(new PostgresHrRepo(tx, this.root, true)))) as T;
    } catch (err) {
      if (err instanceof HrError) throw err;
      translateError(err);
    }
  }

  async lock(name: string): Promise<void> {
    await this.run(`SELECT pg_advisory_xact_lock(hashtext($1))::text`, [name]);
  }

  async profiles(): Promise<DirectoryProfile[]> {
    const rows = await this.run<DirectoryProfile>(
      `SELECT p.id::text AS id, lower(p.email) AS email, coalesce(p.full_name, p.email) AS full_name,
              coalesce(p.department_code, d.code, p.role, '') AS department_code,
              coalesce(p.org_role, 'employee') AS org_role, coalesce(p.status, 'active') AS status,
              p.job_title, p.manager_id::text AS manager_id, p.phone,
              CASE WHEN p.joined_on IS NOT NULL THEN to_char(p.joined_on, 'YYYY-MM-DD') ELSE NULL END AS joined_on
         FROM public.profiles p
         LEFT JOIN public.departments d ON d.id = p.department_id`,
      [],
    );
    return rows;
  }

  async completeProfile(profileId: string, patch: { manager_id: string | null; joined_on: string | null; job_title: string | null }): Promise<void> {
    await this.run(
      `UPDATE public.profiles
          SET manager_id = coalesce(manager_id, $2::uuid),
              joined_on  = coalesce(joined_on, $3::date),
              job_title  = coalesce(nullif(job_title, ''), $4)
        WHERE id = $1::uuid`,
      [profileId, patch.manager_id, patch.joined_on, patch.job_title],
    );
  }

  async updateProfileHr(profileId: string, patch: { manager_id?: string | null; joined_on?: string | null; job_title?: string | null; phone?: string | null }): Promise<void> {
    const sets: string[] = [];
    const params: unknown[] = [profileId];
    if ('manager_id' in patch) {
      params.push(patch.manager_id ?? null);
      sets.push(`manager_id = $${params.length}::uuid`);
    }
    if ('joined_on' in patch) {
      params.push(patch.joined_on ?? null);
      sets.push(`joined_on = $${params.length}::date`);
    }
    if ('job_title' in patch) {
      params.push(patch.job_title ?? null);
      sets.push(`job_title = $${params.length}`);
    }
    if ('phone' in patch) {
      params.push(patch.phone ?? null);
      sets.push(`phone = $${params.length}`);
    }
    if (!sets.length) return;
    await this.run(`UPDATE public.profiles SET ${sets.join(', ')}, updated_at = now() WHERE id = $1::uuid`, params);
  }
}
