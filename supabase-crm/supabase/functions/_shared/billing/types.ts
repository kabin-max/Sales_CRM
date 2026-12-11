/**
 * Partner billing — shared types.
 *
 * Runtime-neutral (Deno Edge Function, Vite dev middleware, browser/Vitest).
 * Bills live ONLY in the dedicated CRM Supabase project (schema crm_billing),
 * never in the shared Digo CMS database. `partner_id` is a soft reference to
 * partner_profiles.id in the shared project.
 *
 * Field set, defaults and statuses follow Digo-CMS/src/pages/BillingManagement.jsx
 * (defaults 27-44, form 701-785, statuses 686-688).
 */
import type { Actor } from '../types.ts';

export type { Actor };

export const BILLING_TYPES = ['monthly', 'annual', 'one_time'] as const;
export type BillingType = (typeof BILLING_TYPES)[number];

export const DISCOUNT_TYPES = ['percentage', 'flat'] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

export const PAYMENT_STATUSES = ['pending', 'paid', 'overdue'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** manual = the CMS bill form; aws_invoice = the CMS AWS Invoice Cleaner insert. */
export const BILL_SOURCES = ['manual', 'aws_invoice'] as const;
export type BillSource = (typeof BILL_SOURCES)[number];

export type BillCurrency = 'NPR' | 'USD';

/** Same VAT as the CMS (hard-coded 13%). */
export const VAT_RATE = 0.13;
export const BILL_NUMBER_PREFIX = 'DPB';

export interface PartnerSnapshot {
  company_name: string;
  email: string;
}

export interface BillRow {
  id: string;
  bill_number: string;
  fiscal_year: string; // '2083-84'
  seq: number;
  partner_id: string;
  partner_snapshot: PartnerSnapshot;
  source: BillSource;
  currency: BillCurrency;
  billing_type: BillingType;
  billing_frequency: BillingType;
  service_description: string;
  quantity: number;
  unit_price: number;
  discount_type: DiscountType;
  discount_rate: number;
  subtotal: number;
  discount: number;
  /** 0.13 for manual bills; null for AWS invoices, whose tax comes from the AWS invoice itself. */
  vat_rate: number | null;
  vat_amount: number;
  total: number;
  billing_start_date: string | null;
  billing_due_date: string | null;
  payment_status: PaymentStatus;
  notes: string | null;
  issued_on: string; // YYYY-MM-DD, Asia/Kathmandu
  idempotency_key: string;
  version: number;
  created_by_profile_id: string | null;
  created_by_email: string;
  created_at: string;
  updated_by_email: string | null;
  updated_at: string;
  /** Set once the bill has been sent to the partner's Partner Portal (row id in the shared partner_billing table). */
  portal_bill_id: string | null;
  portal_sent_at: string | null;
  portal_sent_by_email: string | null;
  portal_pdf_url: string | null;
  /** Whether the Digo CMS billing email was accepted when the bill was sent. */
  portal_email_sent: boolean | null;
  /** AWS invoice bills: the linked AWS account the bill covers. */
  aws_account_id: string | null;
}

/** Which partner an AWS account belongs to (one partner per account). */
export interface AwsAccountLink {
  aws_account_id: string; // 12 digits
  partner_id: string;
  label: string | null;
  created_by_email: string;
  created_at: string;
}

export type BillingAuditAction =
  | 'bill.create'
  | 'bill.update'
  | 'bill.status'
  | 'bill.send_to_portal'
  | 'aws_account.link'
  | 'aws_account.unlink';

export interface BillingAuditRow {
  id: string;
  created_at: string;
  actor_profile_id: string | null;
  actor_email: string;
  actor_dept: string | null;
  actor_org_role: string | null;
  action: BillingAuditAction;
  bill_id: string | null;
  partner_id: string;
  bill_number: string | null;
  aws_account_id?: string | null;
  before: unknown;
  after: unknown;
  request_id: string | null;
}

export class BillingError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'BillingError';
  }
}
