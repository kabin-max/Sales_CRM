/**
 * Partner billing — Postgres repository (Edge Function only, Deno).
 * Connects with SUPABASE_DB_URL of the DEDICATED CRM project; schema
 * crm_billing is never exposed through the Data API.
 */
import postgres from 'postgres';
import type { BillingRepo, NewAudit, NewBill } from '../_shared/billing/core.ts';
import { formatBillNumber } from '../_shared/billing/fiscalYear.ts';
import { BillingError, type AwsAccountLink, type BillRow, type BillingAuditRow } from '../_shared/billing/types.ts';

type Sql = ReturnType<typeof postgres>;
type Row = Record<string, unknown>;

const iso = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v));
const num = (v: unknown): number => Number(v);
const date = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

function toBill(r: Row): BillRow {
  return {
    id: String(r.id),
    bill_number: String(r.bill_number),
    fiscal_year: String(r.fiscal_year),
    seq: num(r.seq),
    partner_id: String(r.partner_id),
    partner_snapshot: r.partner_snapshot as BillRow['partner_snapshot'],
    source: r.source as BillRow['source'],
    currency: r.currency as BillRow['currency'],
    billing_type: r.billing_type as BillRow['billing_type'],
    billing_frequency: r.billing_frequency as BillRow['billing_frequency'],
    service_description: String(r.service_description),
    quantity: num(r.quantity),
    unit_price: num(r.unit_price),
    discount_type: r.discount_type as BillRow['discount_type'],
    discount_rate: num(r.discount_rate),
    subtotal: num(r.subtotal),
    discount: num(r.discount),
    vat_rate: r.vat_rate === null || r.vat_rate === undefined ? null : num(r.vat_rate),
    vat_amount: num(r.vat_amount),
    total: num(r.total),
    billing_start_date: date(r.billing_start_date),
    billing_due_date: date(r.billing_due_date),
    payment_status: r.payment_status as BillRow['payment_status'],
    notes: (r.notes as string | null) ?? null,
    issued_on: date(r.issued_on)!,
    idempotency_key: String(r.idempotency_key),
    version: num(r.version),
    created_by_profile_id: (r.created_by_profile_id as string | null) ?? null,
    created_by_email: String(r.created_by_email),
    created_at: iso(r.created_at)!,
    updated_by_email: (r.updated_by_email as string | null) ?? null,
    updated_at: iso(r.updated_at)!,
    portal_bill_id: (r.portal_bill_id as string | null) ?? null,
    portal_sent_at: iso(r.portal_sent_at),
    portal_sent_by_email: (r.portal_sent_by_email as string | null) ?? null,
    portal_pdf_url: (r.portal_pdf_url as string | null) ?? null,
    portal_email_sent: (r.portal_email_sent as boolean | null) ?? null,
    aws_account_id: (r.aws_account_id as string | null) ?? null,
  };
}

function toLink(r: Row): AwsAccountLink {
  return {
    aws_account_id: String(r.aws_account_id),
    partner_id: String(r.partner_id),
    label: (r.label as string | null) ?? null,
    created_by_email: String(r.created_by_email),
    created_at: iso(r.created_at)!,
  };
}

function toAudit(r: Row): BillingAuditRow {
  return {
    id: String(r.id),
    created_at: iso(r.created_at)!,
    actor_profile_id: (r.actor_profile_id as string | null) ?? null,
    actor_email: String(r.actor_email),
    actor_dept: (r.actor_dept as string | null) ?? null,
    actor_org_role: (r.actor_org_role as string | null) ?? null,
    action: r.action as BillingAuditRow['action'],
    bill_id: (r.bill_id as string | null) ?? null,
    partner_id: String(r.partner_id),
    bill_number: (r.bill_number as string | null) ?? null,
    aws_account_id: (r.aws_account_id as string | null) ?? null,
    before: r.before ?? null,
    after: r.after ?? null,
    request_id: (r.request_id as string | null) ?? null,
  };
}

const COLUMNS = `id, bill_number, fiscal_year, seq, partner_id, partner_snapshot, source, currency, billing_type,
  billing_frequency, service_description, quantity, unit_price::text as unit_price, discount_type,
  discount_rate::text as discount_rate, subtotal::text as subtotal, discount::text as discount,
  vat_rate::text as vat_rate, vat_amount::text as vat_amount, total::text as total,
  billing_start_date::text as billing_start_date, billing_due_date::text as billing_due_date, payment_status, notes,
  issued_on::text as issued_on, idempotency_key, version, created_by_profile_id, created_by_email, created_at,
  updated_by_email, updated_at, portal_bill_id, portal_sent_at, portal_sent_by_email, portal_pdf_url,
  portal_email_sent, aws_account_id`;

export class PostgresBillingRepo implements BillingRepo {
  constructor(private readonly sql: Sql) {}

  static connect(dbUrl: string): PostgresBillingRepo {
    // prepare:false keeps this compatible with the Supabase transaction pooler.
    return new PostgresBillingRepo(postgres(dbUrl, { prepare: false, max: 3, idle_timeout: 20 }));
  }

  async listBills(filter: { partnerId?: string; limit?: number }): Promise<BillRow[]> {
    const sql = this.sql;
    const rows = await sql`
      select ${sql.unsafe(COLUMNS)} from crm_billing.partner_bills
       where true ${filter.partnerId ? sql`and partner_id = ${filter.partnerId}::uuid` : sql``}
       order by created_at desc
       limit ${filter.limit ?? 5000}`;
    return rows.map(toBill);
  }

  async getBill(id: string): Promise<BillRow | null> {
    const rows = await this.sql`select ${this.sql.unsafe(COLUMNS)} from crm_billing.partner_bills where id = ${id}::uuid`;
    return rows.length ? toBill(rows[0]) : null;
  }

  async findByIdempotencyKey(key: string): Promise<BillRow | null> {
    const rows = await this.sql`select ${this.sql.unsafe(COLUMNS)} from crm_billing.partner_bills where idempotency_key = ${key}`;
    return rows.length ? toBill(rows[0]) : null;
  }

  async insertBill(bill: NewBill, audit: NewAudit): Promise<{ bill: BillRow; created: boolean }> {
    try {
      return await this.sql.begin(async (tx) => {
        // A concurrent request with the same key waits on the unique index; check first to skip the counter.
        const existing = await tx`select ${tx.unsafe(COLUMNS)} from crm_billing.partner_bills where idempotency_key = ${bill.idempotency_key}`;
        if (existing.length) return { bill: toBill(existing[0]), created: false };

        // Row lock on the year's counter: concurrent creates queue here, so numbers have no gaps.
        const [counter] = await tx`
          insert into crm_billing.bill_number_counters as c (fiscal_year, last_seq) values (${bill.fiscal_year}, 1)
          on conflict (fiscal_year) do update set last_seq = c.last_seq + 1
          returning last_seq`;
        const seq = Number(counter.last_seq);
        const billNumber = formatBillNumber(bill.fiscal_year, seq);
        const [row] = await tx`
          insert into crm_billing.partner_bills (
            id, bill_number, fiscal_year, seq, partner_id, partner_snapshot, source, currency, billing_type,
            billing_frequency, service_description, quantity, unit_price, discount_type, discount_rate, subtotal,
            discount, vat_rate, vat_amount, total, billing_start_date, billing_due_date, payment_status, notes,
            issued_on, idempotency_key, version, created_by_profile_id, created_by_email, created_at,
            updated_by_email, updated_at, aws_account_id)
          values (
            ${bill.id}::uuid, ${billNumber}, ${bill.fiscal_year}, ${seq}, ${bill.partner_id}::uuid,
            ${tx.json(bill.partner_snapshot as never)}, ${bill.source}, ${bill.currency}, ${bill.billing_type},
            ${bill.billing_frequency}, ${bill.service_description}, ${bill.quantity}, ${bill.unit_price},
            ${bill.discount_type}, ${bill.discount_rate}, ${bill.subtotal}, ${bill.discount}, ${bill.vat_rate},
            ${bill.vat_amount}, ${bill.total}, ${bill.billing_start_date}::date, ${bill.billing_due_date}::date,
            ${bill.payment_status}, ${bill.notes}, ${bill.issued_on}::date, ${bill.idempotency_key}, ${bill.version},
            ${bill.created_by_profile_id}, ${bill.created_by_email}, ${bill.created_at}, ${bill.updated_by_email},
            ${bill.updated_at}, ${bill.aws_account_id})
          returning ${tx.unsafe(COLUMNS)}`;
        const saved = toBill(row);
        await this.writeAudit(tx as unknown as Sql, { ...audit, bill_number: billNumber, after: saved });
        return { bill: saved, created: true };
      });
    } catch (err) {
      // Lost the race to a concurrent request with the same key: return that bill.
      if ((err as { code?: string }).code === '23505' && String((err as { constraint_name?: string }).constraint_name ?? '').includes('idempotency')) {
        const existing = await this.findByIdempotencyKey(bill.idempotency_key);
        if (existing) return { bill: existing, created: false };
      }
      throw err;
    }
  }

  async updateBill(next: BillRow, expectedVersion: number, audit: NewAudit): Promise<BillRow> {
    return this.sql.begin(async (tx) => {
      const [current] = await tx`select version from crm_billing.partner_bills where id = ${next.id}::uuid for update`;
      if (!current) throw new BillingError(404, 'NOT_FOUND', 'That bill does not exist.');
      if (Number(current.version) !== expectedVersion) {
        throw new BillingError(409, 'VERSION_CONFLICT', 'Someone else changed this bill. Reload to see the latest.');
      }
      const [row] = await tx`
        update crm_billing.partner_bills set
          partner_snapshot = ${tx.json(next.partner_snapshot as never)}, billing_type = ${next.billing_type},
          billing_frequency = ${next.billing_frequency}, service_description = ${next.service_description},
          quantity = ${next.quantity}, unit_price = ${next.unit_price}, discount_type = ${next.discount_type},
          discount_rate = ${next.discount_rate}, subtotal = ${next.subtotal}, discount = ${next.discount},
          vat_amount = ${next.vat_amount}, total = ${next.total},
          billing_start_date = ${next.billing_start_date}::date, billing_due_date = ${next.billing_due_date}::date,
          payment_status = ${next.payment_status}, notes = ${next.notes}, version = ${next.version},
          updated_by_email = ${next.updated_by_email}, updated_at = ${next.updated_at},
          portal_bill_id = ${next.portal_bill_id}::uuid, portal_sent_at = ${next.portal_sent_at},
          portal_sent_by_email = ${next.portal_sent_by_email}, portal_pdf_url = ${next.portal_pdf_url},
          portal_email_sent = ${next.portal_email_sent}
         where id = ${next.id}::uuid
        returning ${tx.unsafe(COLUMNS)}`;
      const saved = toBill(row);
      await this.writeAudit(tx as unknown as Sql, { ...audit, bill_number: saved.bill_number });
      return saved;
    });
  }

  async listAudit(filter: { billId?: string; partnerId?: string; limit?: number }): Promise<BillingAuditRow[]> {
    const sql = this.sql;
    const rows = await sql`
      select * from crm_billing.billing_audit_log
       where true
         ${filter.billId ? sql`and bill_id = ${filter.billId}::uuid` : sql``}
         ${filter.partnerId ? sql`and partner_id = ${filter.partnerId}::uuid` : sql``}
       order by created_at desc
       limit ${filter.limit ?? 200}`;
    return rows.map(toAudit);
  }

  async listAwsLinks(): Promise<AwsAccountLink[]> {
    const rows = await this.sql`select * from crm_billing.aws_account_links order by aws_account_id`;
    return rows.map(toLink);
  }

  async insertAwsLink(link: AwsAccountLink, audit: NewAudit): Promise<AwsAccountLink> {
    try {
      return await this.sql.begin(async (tx) => {
        const [row] = await tx`
          insert into crm_billing.aws_account_links (aws_account_id, partner_id, label, created_by_email, created_at)
          values (${link.aws_account_id}, ${link.partner_id}::uuid, ${link.label}, ${link.created_by_email}, ${link.created_at})
          returning *`;
        await this.writeAudit(tx as unknown as Sql, { ...audit, bill_number: null });
        return toLink(row);
      });
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        const [existing] = await this.sql`select partner_id from crm_billing.aws_account_links where aws_account_id = ${link.aws_account_id}`;
        throw new BillingError(409, 'AWS_ACCOUNT_LINKED', `AWS account ${link.aws_account_id} is already linked to a partner. Unlink it first.`, {
          partner_id: existing ? String(existing.partner_id) : null,
        });
      }
      throw err;
    }
  }

  async deleteAwsLink(awsAccountId: string, audit: NewAudit): Promise<boolean> {
    return this.sql.begin(async (tx) => {
      const rows = await tx`delete from crm_billing.aws_account_links where aws_account_id = ${awsAccountId} returning aws_account_id`;
      if (!rows.length) return false;
      await this.writeAudit(tx as unknown as Sql, { ...audit, bill_number: null });
      return true;
    });
  }

  private async writeAudit(tx: Sql, a: BillingAuditRow): Promise<void> {
    await tx`
      insert into crm_billing.billing_audit_log (
        id, created_at, actor_profile_id, actor_email, actor_dept, actor_org_role, action, bill_id, partner_id,
        bill_number, aws_account_id, before, after, request_id)
      values (
        ${a.id}::uuid, ${a.created_at}, ${a.actor_profile_id}, ${a.actor_email}, ${a.actor_dept}, ${a.actor_org_role},
        ${a.action}, ${a.bill_id}::uuid, ${a.partner_id}::uuid, ${a.bill_number}, ${a.aws_account_id ?? null},
        ${a.before === null ? null : tx.json(a.before as never)}, ${a.after === null ? null : tx.json(a.after as never)},
        ${a.request_id})`;
  }
}
