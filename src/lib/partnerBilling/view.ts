/**
 * Partner billing — one list shape for both bill origins:
 *  - 'crm': bills created in the Sales CRM (dedicated CRM project, editable by rule);
 *  - 'cms': bills created earlier in Digo CMS (shared project, always read-only here).
 */
import type { CmsPartnerBill } from '@/types/cms';
import type { BillRow, PaymentStatus } from './client';

export type BillOrigin = 'crm' | 'cms';

export interface BillView {
  key: string;
  origin: BillOrigin;
  id: string;
  bill_number: string | null;
  partner_id: string;
  service_description: string;
  billing_type: string;
  quantity: number;
  unit_price: number;
  discount_type: 'percentage' | 'flat';
  discount_rate: number;
  subtotal: number;
  discount: number;
  vat_amount: number;
  total: number;
  currency: 'NPR' | 'USD';
  payment_status: PaymentStatus;
  billing_start_date: string | null;
  billing_due_date: string | null;
  /** Bill date: issued_on for CRM bills, the creation date for CMS bills. */
  bill_date: string;
  created_at: string;
  notes: string | null;
  /** Stored PDF from Digo CMS, if it has one. */
  cms_pdf_url: string | null;
  crm?: BillRow;
  cms?: CmsPartnerBill;
}

const n = (v: unknown): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

const STATUSES: PaymentStatus[] = ['pending', 'paid', 'overdue'];

export function fromCrmBill(b: BillRow): BillView {
  return {
    key: `crm:${b.id}`,
    origin: 'crm',
    id: b.id,
    bill_number: b.bill_number,
    partner_id: b.partner_id,
    service_description: b.service_description,
    billing_type: b.billing_type,
    quantity: b.quantity,
    unit_price: b.unit_price,
    discount_type: b.discount_type,
    discount_rate: b.discount_rate,
    subtotal: b.subtotal,
    discount: b.discount,
    vat_amount: b.vat_amount,
    total: b.total,
    currency: b.currency,
    payment_status: b.payment_status,
    billing_start_date: b.billing_start_date,
    billing_due_date: b.billing_due_date,
    bill_date: b.issued_on,
    created_at: b.created_at,
    notes: b.notes,
    cms_pdf_url: null,
    crm: b,
  };
}

export function fromCmsBill(b: CmsPartnerBill): BillView {
  const status = (STATUSES as string[]).includes(b.payment_status) ? b.payment_status : 'pending';
  return {
    key: `cms:${b.id}`,
    origin: 'cms',
    id: b.id,
    bill_number: null,
    partner_id: b.partner_id,
    service_description: b.service_description || 'Services Rendered',
    billing_type: b.billing_type || 'monthly',
    quantity: n(b.quantity) || 1,
    unit_price: n(b.unit_price),
    discount_type: b.discount_type === 'percentage' ? 'percentage' : 'flat',
    discount_rate: n(b.discount_rate),
    subtotal: n(b.subtotal),
    discount: n(b.discount),
    vat_amount: n(b.vat_amount),
    total: n(b.total),
    // The CMS labels every amount "Rs.", including AWS invoices.
    currency: 'NPR',
    payment_status: status,
    billing_start_date: b.billing_start_date || null,
    billing_due_date: b.billing_due_date || null,
    bill_date: String(b.created_at || '').slice(0, 10),
    created_at: b.created_at || '',
    notes: b.notes || null,
    cms_pdf_url: b.final_invoice_url || b.invoice_pdf_url || null,
    cms: b,
  };
}

/**
 * CRM bills plus Digo CMS bills, newest first. A CRM bill that was sent to the
 * partner's portal also exists as a row in the CMS table; that copy is hidden so
 * the bill is listed (and counted) once.
 */
export function mergeBills(crm: BillRow[], cms: CmsPartnerBill[]): BillView[] {
  const sentCopies = new Set(crm.map((b) => b.portal_bill_id).filter((id): id is string => Boolean(id)));
  return [...crm.map(fromCrmBill), ...cms.filter((b) => !sentCopies.has(String(b.id))).map(fromCmsBill)].sort((a, b) =>
    b.created_at.localeCompare(a.created_at),
  );
}

export interface PartnerBillingSummary {
  count: number;
  attention: number;
  outstandingNpr: number;
  outstandingUsd: number;
  lastBillDate: string | null;
}

export function summarize(bills: BillView[]): PartnerBillingSummary {
  let attention = 0;
  let npr = 0;
  let usd = 0;
  let last: string | null = null;
  for (const b of bills) {
    if (b.payment_status !== 'paid') {
      attention++;
      if (b.currency === 'USD') usd += b.total;
      else npr += b.total;
    }
    if (b.bill_date && (!last || b.bill_date > last)) last = b.bill_date;
  }
  return { count: bills.length, attention, outstandingNpr: Number(npr.toFixed(2)), outstandingUsd: Number(usd.toFixed(2)), lastBillDate: last };
}

export function money(amount: number, currency: 'NPR' | 'USD'): string {
  const fixed = amount.toFixed(2);
  return currency === 'USD' ? `USD ${fixed}` : `Rs. ${fixed}`;
}
