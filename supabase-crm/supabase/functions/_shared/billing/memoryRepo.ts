/**
 * Partner billing — in-memory repository (tests, and the dev JSON store).
 *
 * Every mutation reads and writes the state without an `await` in between, so
 * on a single JavaScript thread numbering and idempotency are atomic, which is
 * the same guarantee the Postgres repository gets from its transaction.
 */
import type { BillingRepo, NewAudit, NewBill } from './core.ts';
import { formatBillNumber } from './fiscalYear.ts';
import { BillingError, type AwsAccountLink, type BillRow, type BillingAuditRow } from './types.ts';

export interface BillingState {
  bills: BillRow[];
  counters: Record<string, number>;
  audit: BillingAuditRow[];
  aws_accounts: AwsAccountLink[];
}

export const emptyBillingState = (): BillingState => ({ bills: [], counters: {}, audit: [], aws_accounts: [] });

/** Bills saved before the portal and AWS-account fields existed. */
const PORTAL_DEFAULTS = {
  portal_bill_id: null,
  portal_sent_at: null,
  portal_sent_by_email: null,
  portal_pdf_url: null,
  portal_email_sent: null,
  aws_account_id: null,
};

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class MemoryBillingRepo implements BillingRepo {
  private readonly state: BillingState;

  constructor(
    state: BillingState = emptyBillingState(),
    private readonly persist?: (s: BillingState) => void,
  ) {
    this.state = state;
    this.state.aws_accounts ??= [];
    this.state.bills = this.state.bills.map((b) => ({ ...PORTAL_DEFAULTS, ...b }));
  }

  /** Tests only. */
  snapshot(): BillingState {
    return clone(this.state);
  }

  async listBills(filter: { partnerId?: string; limit?: number }): Promise<BillRow[]> {
    const rows = this.state.bills.filter((b) => !filter.partnerId || b.partner_id === filter.partnerId);
    return clone(rows.slice(0, filter.limit ?? rows.length));
  }

  async getBill(id: string): Promise<BillRow | null> {
    const b = this.state.bills.find((x) => x.id === id);
    return b ? clone(b) : null;
  }

  async findByIdempotencyKey(key: string): Promise<BillRow | null> {
    const b = this.state.bills.find((x) => x.idempotency_key === key);
    return b ? clone(b) : null;
  }

  async insertBill(bill: NewBill, audit: NewAudit): Promise<{ bill: BillRow; created: boolean }> {
    const existing = this.state.bills.find((x) => x.idempotency_key === bill.idempotency_key);
    if (existing) return { bill: clone(existing), created: false };
    const seq = (this.state.counters[bill.fiscal_year] ?? 0) + 1;
    const row: BillRow = { ...clone(bill), seq, bill_number: formatBillNumber(bill.fiscal_year, seq) };
    if (this.state.bills.some((x) => x.bill_number === row.bill_number)) {
      throw new BillingError(409, 'BILL_NUMBER_TAKEN', 'That bill number is already used. Try again.');
    }
    this.state.counters[bill.fiscal_year] = seq;
    this.state.bills.push(row);
    this.state.audit.push({ ...clone(audit), bill_number: row.bill_number, after: clone(row) });
    this.persist?.(this.state);
    return { bill: clone(row), created: true };
  }

  async updateBill(next: BillRow, expectedVersion: number, audit: NewAudit): Promise<BillRow> {
    const i = this.state.bills.findIndex((x) => x.id === next.id);
    if (i < 0) throw new BillingError(404, 'NOT_FOUND', 'That bill does not exist.');
    const current = this.state.bills[i];
    if (current.version !== expectedVersion) {
      throw new BillingError(409, 'VERSION_CONFLICT', 'Someone else changed this bill. Reload to see the latest.');
    }
    // Identity never changes on an edit.
    const row: BillRow = {
      ...clone(next),
      id: current.id,
      bill_number: current.bill_number,
      fiscal_year: current.fiscal_year,
      seq: current.seq,
      partner_id: current.partner_id,
      idempotency_key: current.idempotency_key,
      created_at: current.created_at,
      created_by_email: current.created_by_email,
    };
    this.state.bills[i] = row;
    this.state.audit.push({ ...clone(audit), bill_number: row.bill_number });
    this.persist?.(this.state);
    return clone(row);
  }

  async listAwsLinks(): Promise<AwsAccountLink[]> {
    return clone(this.state.aws_accounts);
  }

  async insertAwsLink(link: AwsAccountLink, audit: NewAudit): Promise<AwsAccountLink> {
    const existing = this.state.aws_accounts.find((l) => l.aws_account_id === link.aws_account_id);
    if (existing) {
      throw new BillingError(409, 'AWS_ACCOUNT_LINKED', `AWS account ${link.aws_account_id} is already linked to a partner. Unlink it first.`, {
        partner_id: existing.partner_id,
      });
    }
    this.state.aws_accounts.push(clone(link));
    this.state.audit.push({ ...clone(audit), bill_number: null });
    this.persist?.(this.state);
    return clone(link);
  }

  async deleteAwsLink(awsAccountId: string, audit: NewAudit): Promise<boolean> {
    const before = this.state.aws_accounts.length;
    this.state.aws_accounts = this.state.aws_accounts.filter((l) => l.aws_account_id !== awsAccountId);
    if (this.state.aws_accounts.length === before) return false;
    this.state.audit.push({ ...clone(audit), bill_number: null });
    this.persist?.(this.state);
    return true;
  }

  async listAudit(filter: { billId?: string; partnerId?: string; limit?: number }): Promise<BillingAuditRow[]> {
    const rows = this.state.audit
      .filter((a) => (!filter.billId || a.bill_id === filter.billId) && (!filter.partnerId || a.partner_id === filter.partnerId))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return clone(rows.slice(0, filter.limit ?? 200));
  }
}
