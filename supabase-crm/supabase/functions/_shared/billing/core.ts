/**
 * Partner billing — business rules. Runtime-neutral; the repository decides
 * where bills are stored (Postgres in the CRM project, a JSON file in dev, or
 * memory in tests). Nothing here can reach the shared Digo CMS database or
 * contact a partner.
 *
 * Duplicate protection, in order:
 *  1. idempotency_key: a retried or double-clicked submit returns the same bill;
 *  2. a bill that looks like an existing one (same partner, fiscal year, start
 *     date, description and total; or the same AWS invoice) is refused with
 *     409 DUPLICATE_SUSPECTED unless the caller confirms;
 *  3. bill numbers come from a per-fiscal-year counter inside the insert
 *     transaction, and are unique in the database.
 *
 * Sending to the Partner Portal is the one action that writes to the shared
 * project; it goes only through the injected PortalPublisher (portalPublisher.ts).
 * A bill can be sent once; a retried send finds the row it already created.
 */
import { computeBillAmounts, toCents } from './calc.ts';
import { addDays, fiscalYearFor, todayInZone } from './fiscalYear.ts';
import { editBlockReason, resolveBillingPermissions, type BillingPermissionSet } from './policy.ts';
import { MAX_PORTAL_PDF_BYTES, type PortalPublisher } from './portalPublisher.ts';
import {
  BillingError,
  VAT_RATE,
  type Actor,
  type AwsAccountLink,
  type BillRow,
  type BillingAuditAction,
  type BillingAuditRow,
  type PartnerSnapshot,
  type PaymentStatus,
} from './types.ts';
import {
  FieldErrors,
  amount,
  asObject,
  expectedVersion,
  isPartnerId,
  parseBillFields,
  parseIdempotencyKey,
  parseSnapshot,
  parseStatus,
  text,
  type BillFieldsInput,
} from './validate.ts';

export type NewBill = Omit<BillRow, 'bill_number' | 'seq'>;

const NOT_SENT = {
  portal_bill_id: null,
  portal_sent_at: null,
  portal_sent_by_email: null,
  portal_pdf_url: null,
  portal_email_sent: null,
} as const;
export type NewAudit = Omit<BillingAuditRow, 'bill_number'>;

export interface BillingRepo {
  listBills(filter: { partnerId?: string; limit?: number }): Promise<BillRow[]>;
  getBill(id: string): Promise<BillRow | null>;
  findByIdempotencyKey(key: string): Promise<BillRow | null>;
  /**
   * Inserts the bill, giving it the next number of its fiscal year in the same
   * transaction. If the idempotency key is already used, returns that bill with
   * created=false and changes nothing.
   */
  insertBill(bill: NewBill, audit: NewAudit): Promise<{ bill: BillRow; created: boolean }>;
  /** Replaces the bill if its version is still `expectedVersion`; otherwise 409 VERSION_CONFLICT. */
  updateBill(next: BillRow, expectedVersion: number, audit: NewAudit): Promise<BillRow>;
  listAudit(filter: { billId?: string; partnerId?: string; limit?: number }): Promise<BillingAuditRow[]>;
  listAwsLinks(): Promise<AwsAccountLink[]>;
  /** 409 AWS_ACCOUNT_LINKED when the account already belongs to a partner. */
  insertAwsLink(link: AwsAccountLink, audit: NewAudit): Promise<AwsAccountLink>;
  /** false when the account was not linked. */
  deleteAwsLink(awsAccountId: string, audit: NewAudit): Promise<boolean>;
}

/** Read-only partner check against the shared project: snapshot, null = not found, undefined = unknown. */
export type PartnerSource = (partnerId: string) => Promise<PartnerSnapshot | null | undefined>;

export interface BillingCoreOptions {
  actor: Actor;
  repo: BillingRepo;
  requestId?: string;
  timeZone?: string;
  now?: () => Date;
  newId?: () => string;
  getPartner?: PartnerSource;
  /** Absent = sending to partner portals is turned off on this server. */
  portal?: PortalPublisher | null;
}

export interface CreateResult {
  bill: BillRow;
  created: boolean;
}

const normalizeText = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
const AWS_ACCOUNT_RE = /^\d{12}$/;

/** Base64 (standard or URL-safe) to bytes, without Node or Deno APIs. */
function decodeBase64(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^,]*,/, '').replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  const bin = globalThis.atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export class BillingCore {
  readonly perms: BillingPermissionSet;
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(private readonly opts: BillingCoreOptions) {
    this.perms = resolveBillingPermissions(opts.actor);
    this.now = opts.now ?? (() => new Date());
    this.newId = opts.newId ?? (() => globalThis.crypto.randomUUID());
  }

  private get actor(): Actor {
    return this.opts.actor;
  }

  private require(flag: keyof BillingPermissionSet, message: string): void {
    if (!this.perms[flag]) throw new BillingError(403, 'FORBIDDEN', message);
  }

  private today(): string {
    return todayInZone(this.now(), this.opts.timeZone ?? 'Asia/Kathmandu');
  }

  private audit(
    action: BillingAuditAction,
    target: { id: string | null; partner_id: string; aws_account_id?: string | null },
    before: unknown,
    after: unknown,
  ): NewAudit {
    return {
      id: this.newId(),
      created_at: this.now().toISOString(),
      actor_profile_id: this.actor.profile_id,
      actor_email: this.actor.email,
      actor_dept: this.actor.department_code,
      actor_org_role: this.actor.org_role,
      action,
      bill_id: target.id,
      partner_id: target.partner_id,
      aws_account_id: target.aws_account_id ?? null,
      before,
      after,
      request_id: this.opts.requestId ?? null,
    };
  }

  me(): { email: string; permissions: BillingPermissionSet; portal_send_enabled: boolean } {
    return { email: this.actor.email, permissions: this.perms, portal_send_enabled: Boolean(this.opts.portal) };
  }

  async list(partnerId?: string): Promise<BillRow[]> {
    this.require('view', 'You do not have access to partner bills.');
    if (partnerId !== undefined && !isPartnerId(partnerId)) {
      throw new BillingError(400, 'BAD_REQUEST', 'partner_id is not valid.');
    }
    const rows = await this.opts.repo.listBills({ partnerId, limit: partnerId ? 1000 : 5000 });
    return rows.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.seq - a.seq);
  }

  async get(id: string): Promise<BillRow> {
    this.require('view', 'You do not have access to partner bills.');
    const bill = await this.opts.repo.getBill(id);
    if (!bill) throw new BillingError(404, 'NOT_FOUND', 'That bill does not exist.');
    return bill;
  }

  private async resolvePartner(partnerId: string, claimed: PartnerSnapshot): Promise<PartnerSnapshot> {
    const found = this.opts.getPartner ? await this.opts.getPartner(partnerId) : undefined;
    if (found === null) throw new BillingError(404, 'PARTNER_NOT_FOUND', 'That partner no longer exists. Reload the partner list.');
    // When the shared project can be read, its values win over what the browser sent.
    return found ?? claimed;
  }

  private findSuspectedDuplicate(existing: BillRow[], candidate: NewBill): BillRow | undefined {
    if (candidate.source === 'aws_invoice') {
      return existing.find(
        (b) =>
          b.source === 'aws_invoice' &&
          (b.aws_account_id ?? null) === (candidate.aws_account_id ?? null) &&
          normalizeText(b.service_description) === normalizeText(candidate.service_description),
      );
    }
    return existing.find(
      (b) =>
        b.source === 'manual' &&
        b.fiscal_year === candidate.fiscal_year &&
        normalizeText(b.service_description) === normalizeText(candidate.service_description) &&
        (b.billing_start_date ?? '') === (candidate.billing_start_date ?? '') &&
        b.total === candidate.total,
    );
  }

  async create(body: unknown): Promise<CreateResult> {
    this.require('create', 'You do not have permission to create bills.');
    const o = asObject(body);
    const errs = new FieldErrors();
    const partnerId = o.partner_id;
    if (!isPartnerId(partnerId)) errs.add('partner_id', 'Choose a partner.');
    const idempotencyKey = parseIdempotencyKey(o, errs);
    const claimed = parseSnapshot(o.partner, errs);
    const source = o.source === 'aws_invoice' ? 'aws_invoice' : 'manual';

    const issuedOn = this.today();
    const nowIso = this.now().toISOString();
    let draft: Omit<NewBill, 'id' | 'partner_id' | 'partner_snapshot' | 'idempotency_key' | 'created_at' | 'updated_at'>;

    if (source === 'manual') {
      const fields = parseBillFields(o, errs);
      let status: PaymentStatus = 'pending';
      if (o.payment_status !== undefined && o.payment_status !== 'pending') {
        status = parseStatus(o, errs, 'pending');
        if (!this.perms.change_status) errs.add('payment_status', 'Only finance team leads and admins can create a bill that is not pending.');
      }
      errs.throwIfAny();
      draft = this.buildManual(fields, status, issuedOn);
    } else {
      errs.throwIfAny();
      draft = this.buildAws(o, issuedOn);
      if (draft.aws_account_id) {
        const link = (await this.opts.repo.listAwsLinks()).find((l) => l.aws_account_id === draft.aws_account_id);
        if (link && link.partner_id !== partnerId) {
          throw new BillingError(409, 'AWS_ACCOUNT_OTHER_PARTNER', `AWS account ${draft.aws_account_id} is linked to another partner. Check the partner before billing it.`, {
            partner_id: link.partner_id,
          });
        }
      }
    }

    const replay = await this.opts.repo.findByIdempotencyKey(idempotencyKey);
    if (replay) return this.replayed(replay, partnerId as string);

    const snapshot = await this.resolvePartner(partnerId as string, claimed);
    const bill: NewBill = {
      ...draft,
      id: this.newId(),
      partner_id: partnerId as string,
      partner_snapshot: snapshot,
      idempotency_key: idempotencyKey,
      created_at: nowIso,
      updated_at: nowIso,
    };

    if (o.confirm_duplicate !== true) {
      const dup = this.findSuspectedDuplicate(await this.opts.repo.listBills({ partnerId: bill.partner_id, limit: 1000 }), bill);
      if (dup) {
        throw new BillingError(409, 'DUPLICATE_SUSPECTED', `This looks like bill ${dup.bill_number}, which already exists for this partner.`, {
          bill_id: dup.id,
          bill_number: dup.bill_number,
        });
      }
    }

    const out = await this.opts.repo.insertBill(bill, this.audit('bill.create', bill, null, null));
    return out.created ? out : this.replayed(out.bill, bill.partner_id);
  }

  private replayed(existing: BillRow, partnerId: string): CreateResult {
    if (existing.partner_id !== partnerId) {
      throw new BillingError(409, 'IDEMPOTENCY_KEY_REUSED', 'This request key was already used for another bill. Reload and try again.');
    }
    return { bill: existing, created: false };
  }

  private buildManual(fields: BillFieldsInput, status: PaymentStatus, issuedOn: string) {
    const amounts = computeBillAmounts(fields);
    return {
      fiscal_year: fiscalYearFor(issuedOn),
      source: 'manual' as const,
      currency: 'NPR' as const,
      billing_type: fields.billing_type,
      billing_frequency: fields.billing_type,
      service_description: fields.service_description,
      quantity: fields.quantity,
      unit_price: fields.unit_price,
      discount_type: fields.discount_type,
      discount_rate: fields.discount_rate,
      ...amounts,
      vat_rate: VAT_RATE,
      billing_start_date: fields.billing_start_date,
      billing_due_date: fields.billing_due_date,
      payment_status: status,
      notes: fields.notes,
      issued_on: issuedOn,
      version: 1,
      created_by_profile_id: this.actor.profile_id,
      created_by_email: this.actor.email,
      updated_by_email: this.actor.email,
      ...NOT_SENT,
      aws_account_id: null,
    };
  }

  /**
   * Same record the CMS AWS Invoice Cleaner inserts (Digo-CMS/src/pages/
   * AwsInvoiceCleaner.jsx 249-268): one line, AWS's own tax, start today, due in
   * 15 days, pending. Adapted: amounts are labelled USD (the CMS shows them as Rs.).
   */
  private buildAws(o: Record<string, unknown>, issuedOn: string) {
    const aws = asObject(o.aws ?? {});
    const errs = new FieldErrors();
    const invoice = text(aws, 'invoice_number', errs, { required: true, max: 64, label: 'AWS invoice number' });
    const period = text(aws, 'billing_period', errs, { required: true, max: 100, label: 'Billing period' });
    const big = 1_000_000_000;
    const subtotal = toCents(amount(aws, 'subtotal', errs, { label: 'Subtotal', min: 0, max: big }));
    const tax = toCents(amount(aws, 'tax', errs, { label: 'Tax', min: 0, max: big }));
    const grandTotal = toCents(amount(aws, 'grand_total', errs, { label: 'Total', min: 0, max: big }));
    const credits = toCents(amount(aws, 'credits_removed', errs, { label: 'Credits removed', min: 0, max: big, fallback: 0 }));
    const discounts = toCents(amount(aws, 'discounts_removed', errs, { label: 'Discounts removed', min: 0, max: big, fallback: 0 }));
    const rawAccount = typeof aws.aws_account_id === 'string' ? aws.aws_account_id.trim() : aws.aws_account_id;
    let awsAccountId: string | null = null;
    if (rawAccount !== undefined && rawAccount !== null && rawAccount !== '') {
      if (typeof rawAccount === 'string' && AWS_ACCOUNT_RE.test(rawAccount)) awsAccountId = rawAccount;
      else errs.add('aws_account_id', 'An AWS account ID has 12 digits.');
    }
    if (Math.abs(grandTotal - (subtotal + tax)) > 0.021) errs.add('grand_total', 'The total must equal subtotal plus tax.');
    errs.throwIfAny();
    return {
      fiscal_year: fiscalYearFor(issuedOn),
      source: 'aws_invoice' as const,
      currency: 'USD' as const,
      billing_type: 'monthly' as const,
      billing_frequency: 'monthly' as const,
      service_description: `AWS Usage (${period}) - Inv #${invoice}${awsAccountId ? ` - Account ${awsAccountId}` : ''} (Cleaned AWS Invoice)`,
      quantity: 1,
      unit_price: subtotal,
      discount_type: 'flat' as const,
      discount_rate: 0,
      subtotal,
      discount: 0,
      vat_rate: null,
      vat_amount: tax,
      total: grandTotal,
      billing_start_date: issuedOn,
      billing_due_date: addDays(issuedOn, 15),
      payment_status: 'pending' as const,
      notes: `Processed with the AWS Invoice Cleaner. Credits excluded: -USD ${credits.toFixed(2)}, Discounts excluded: -USD ${discounts.toFixed(2)}.`,
      issued_on: issuedOn,
      version: 1,
      created_by_profile_id: this.actor.profile_id,
      created_by_email: this.actor.email,
      updated_by_email: this.actor.email,
      ...NOT_SENT,
      aws_account_id: awsAccountId,
    };
  }

  async update(id: string, body: unknown): Promise<BillRow> {
    this.require('view', 'You do not have access to partner bills.');
    const o = asObject(body);
    const version = expectedVersion(o);
    if ('payment_status' in o) throw new BillingError(400, 'BAD_REQUEST', 'Change the status with the status action, not an edit.');
    const current = await this.get(id);
    const blocked = editBlockReason(this.actor, this.perms, current);
    if (blocked) throw new BillingError(403, 'FORBIDDEN', blocked);
    if (current.version !== version) {
      throw new BillingError(409, 'VERSION_CONFLICT', 'Someone else changed this bill. Reload to see the latest.');
    }

    const errs = new FieldErrors();
    let next: BillRow;
    if (current.source === 'manual') {
      const fields = parseBillFields(o, errs, current);
      errs.throwIfAny();
      next = {
        ...current,
        ...fields,
        billing_frequency: fields.billing_type,
        ...computeBillAmounts(fields),
      };
    } else {
      // AWS invoice amounts come from the AWS invoice; only the wording and dates can change.
      for (const k of ['quantity', 'unit_price', 'discount_type', 'discount_rate', 'billing_type']) {
        if (k in o && o[k] !== (current as unknown as Record<string, unknown>)[k]) {
          errs.add(k, 'Amounts on an AWS invoice bill cannot be changed.');
        }
      }
      const fields = parseBillFields(o, errs, current);
      errs.throwIfAny();
      next = {
        ...current,
        service_description: fields.service_description,
        billing_start_date: fields.billing_start_date,
        billing_due_date: fields.billing_due_date,
        notes: fields.notes,
      };
    }
    next = { ...next, version: current.version + 1, updated_by_email: this.actor.email, updated_at: this.now().toISOString() };
    return this.opts.repo.updateBill(next, version, this.audit('bill.update', current, current, next));
  }

  async setStatus(id: string, body: unknown): Promise<BillRow> {
    this.require('change_status', 'Only finance team leads and admins can change a bill status.');
    const o = asObject(body);
    const version = expectedVersion(o);
    const errs = new FieldErrors();
    const status = parseStatus(o, errs);
    errs.throwIfAny();
    const current = await this.get(id);
    if (current.version !== version) {
      throw new BillingError(409, 'VERSION_CONFLICT', 'Someone else changed this bill. Reload to see the latest.');
    }
    if (current.payment_status === status) return current;
    // The portal copy is the partner's; it is not changed from the CRM (read-only rule).
    const next: BillRow = {
      ...current,
      payment_status: status,
      version: current.version + 1,
      updated_by_email: this.actor.email,
      updated_at: this.now().toISOString(),
    };
    return this.opts.repo.updateBill(
      next,
      version,
      this.audit('bill.status', current, { payment_status: current.payment_status }, { payment_status: status }),
    );
  }

  async listAudit(filter: { billId?: string; partnerId?: string }): Promise<BillingAuditRow[]> {
    this.require('view', 'You do not have access to partner bills.');
    return this.opts.repo.listAudit({ ...filter, limit: 200 });
  }

  // ---------------------------------------------------------------------------
  // Send to the partner's portal
  // ---------------------------------------------------------------------------

  async sendToPortal(id: string, body: unknown): Promise<{ bill: BillRow; email_sent: boolean; recovered: boolean }> {
    this.require('send_to_portal', 'You do not have permission to send bills to partner portals.');
    if (!this.opts.portal) {
      throw new BillingError(503, 'PORTAL_SEND_DISABLED', 'Sending bills to partner portals is turned off on this server.');
    }
    const o = asObject(body);
    const version = expectedVersion(o);
    const current = await this.get(id);
    if (current.portal_bill_id) {
      throw new BillingError(409, 'ALREADY_SENT', `Bill ${current.bill_number} was already sent to the partner's portal.`, {
        portal_sent_at: current.portal_sent_at,
      });
    }
    if (current.version !== version) {
      throw new BillingError(409, 'VERSION_CONFLICT', 'Someone else changed this bill. Reload to see the latest.');
    }
    if (typeof o.pdf_base64 !== 'string' || !o.pdf_base64) {
      throw new BillingError(422, 'VALIDATION', 'Attach the bill PDF.', { fields: { pdf_base64: 'Attach the bill PDF.' } });
    }
    if (o.pdf_base64.length > Math.ceil((MAX_PORTAL_PDF_BYTES * 4) / 3) + 64) {
      throw new BillingError(413, 'TOO_LARGE', 'The bill PDF is larger than 8 MB.');
    }
    let pdf: Uint8Array;
    try {
      pdf = decodeBase64(o.pdf_base64);
    } catch {
      throw new BillingError(422, 'VALIDATION', 'The bill PDF could not be read.');
    }

    const sent = await this.opts.portal.publish(current, pdf);
    const next: BillRow = {
      ...current,
      portal_bill_id: sent.portal_bill_id,
      portal_sent_at: this.now().toISOString(),
      portal_sent_by_email: this.actor.email,
      portal_pdf_url: sent.pdf_url,
      portal_email_sent: sent.email_sent,
      version: current.version + 1,
      updated_by_email: this.actor.email,
      updated_at: this.now().toISOString(),
    };
    const saved = await this.opts.repo.updateBill(
      next,
      version,
      this.audit('bill.send_to_portal', current, null, {
        portal_bill_id: sent.portal_bill_id,
        email_sent: sent.email_sent,
        recovered: sent.recovered,
      }),
    );
    return { bill: saved, email_sent: sent.email_sent, recovered: sent.recovered };
  }

  // ---------------------------------------------------------------------------
  // AWS account → partner links
  // ---------------------------------------------------------------------------

  async listAwsAccounts(): Promise<AwsAccountLink[]> {
    this.require('view', 'You do not have access to partner bills.');
    const rows = await this.opts.repo.listAwsLinks();
    return rows.sort((a, b) => a.aws_account_id.localeCompare(b.aws_account_id));
  }

  async linkAwsAccount(body: unknown): Promise<AwsAccountLink> {
    this.require('manage_aws_accounts', 'You do not have permission to link AWS accounts.');
    const o = asObject(body);
    const errs = new FieldErrors();
    const accountId = typeof o.aws_account_id === 'string' ? o.aws_account_id.replace(/[\s-]/g, '') : '';
    if (!AWS_ACCOUNT_RE.test(accountId)) errs.add('aws_account_id', 'An AWS account ID has 12 digits.');
    if (!isPartnerId(o.partner_id)) errs.add('partner_id', 'Choose a partner.');
    const label = text(o, 'label', errs, { max: 120, label: 'Label' });
    errs.throwIfAny();
    const partnerId = o.partner_id as string;
    await this.resolvePartner(partnerId, { company_name: '', email: '' });
    const link: AwsAccountLink = {
      aws_account_id: accountId,
      partner_id: partnerId,
      label,
      created_by_email: this.actor.email,
      created_at: this.now().toISOString(),
    };
    return this.opts.repo.insertAwsLink(
      link,
      this.audit('aws_account.link', { id: null, partner_id: partnerId, aws_account_id: accountId }, null, link),
    );
  }

  async unlinkAwsAccount(awsAccountId: string): Promise<{ removed: boolean }> {
    this.require('manage_aws_accounts', 'You do not have permission to link AWS accounts.');
    if (!AWS_ACCOUNT_RE.test(awsAccountId)) throw new BillingError(400, 'BAD_REQUEST', 'An AWS account ID has 12 digits.');
    const link = (await this.opts.repo.listAwsLinks()).find((l) => l.aws_account_id === awsAccountId);
    if (!link) return { removed: false };
    const removed = await this.opts.repo.deleteAwsLink(
      awsAccountId,
      this.audit('aws_account.unlink', { id: null, partner_id: link.partner_id, aws_account_id: awsAccountId }, link, null),
    );
    return { removed };
  }
}
