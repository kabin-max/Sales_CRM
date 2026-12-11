/**
 * Partner billing — "Send to partner's portal".
 *
 * THE ONLY CRM CODE ALLOWED TO WRITE TO THE SHARED DIGO PROJECT (approved
 * exception to the read-only rule, limited to this action). It does exactly
 * what Digo CMS does when it generates an invoice
 * (Digo-CMS/src/pages/BillingManagement.jsx 312-322, 441-467):
 *   1. upload the PDF to storage bucket `partner-documents` under invoices/;
 *   2. INSERT one row into `partner_billing` (never update, never delete);
 *   3. invoke `send-billing-email` with action 'invoice_generated'.
 * The Partner Portal reads partner_billing, so the bill then appears there.
 *
 * Only HTTP POST/GET are sent. A guard test checks that no other CRM module
 * names partner_billing or send-billing-email, and that this one never
 * sends PATCH, PUT or DELETE.
 *
 * Turned off unless configured: `enabled` must be true AND a write key set.
 */
import { BillingError, type BillRow } from './types.ts';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface PortalPublisherConfig {
  /** Explicit switch (PARTNER_PORTAL_SEND_ENABLED). Off by default so testing never reaches a partner. */
  enabled: boolean;
  sharedSupabaseUrl: string;
  /** Write-capable key for the shared project (server secret, never sent to the browser). */
  writeKey: string | null;
  fetch?: FetchLike;
}

export interface PortalPublishResult {
  portal_bill_id: string;
  pdf_url: string;
  email_sent: boolean;
  /** true when an earlier attempt had already created the portal row (no second row, no second email). */
  recovered: boolean;
}

export interface PortalPublisher {
  publish(bill: BillRow, pdf: Uint8Array): Promise<PortalPublishResult>;
}

export const MAX_PORTAL_PDF_BYTES = 8 * 1024 * 1024;
const BUCKET = 'partner-documents';
const TABLE = 'partner_billing';
const EMAIL_FUNCTION = 'send-billing-email';

export function portalPublisherEnabled(cfg: PortalPublisherConfig): boolean {
  return Boolean(cfg.enabled && cfg.sharedSupabaseUrl && cfg.writeKey);
}

/** Deterministic, so a retried send overwrites its own file instead of creating another. */
export function portalPdfPath(bill: Pick<BillRow, 'partner_id' | 'bill_number'>): string {
  return `invoices/${bill.partner_id}_crm_${bill.bill_number}.pdf`;
}

/** The partner_billing row, in the shape Digo CMS writes. */
export function portalBillingRow(bill: BillRow, pdfUrl: string): Record<string, unknown> {
  const paid = bill.payment_status === 'paid';
  const note = `Bill No. ${bill.bill_number} (Sales CRM)`;
  return {
    partner_id: bill.partner_id,
    billing_type: bill.billing_type,
    service_description: bill.service_description,
    quantity: bill.quantity,
    unit_price: bill.unit_price,
    subtotal: bill.subtotal,
    vat_amount: bill.vat_amount,
    discount: bill.discount,
    discount_type: bill.discount_type,
    discount_rate: bill.discount_rate,
    total: bill.total,
    billing_frequency: bill.billing_frequency,
    billing_start_date: bill.billing_start_date,
    billing_due_date: bill.billing_due_date,
    payment_status: bill.payment_status,
    notes: bill.notes ? `${bill.notes}\n${note}` : note,
    // CMS rule: a paid bill's PDF goes to final_invoice_url, otherwise invoice_pdf_url.
    [paid ? 'final_invoice_url' : 'invoice_pdf_url']: pdfUrl,
    // The CMS AWS cleaner also records the cleaned PDF as document_url.
    ...(bill.source === 'aws_invoice' ? { document_url: pdfUrl } : {}),
  };
}

export function isPdf(bytes: Uint8Array): boolean {
  return bytes.length > 5 && String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-';
}

export function createPortalPublisher(cfg: PortalPublisherConfig): PortalPublisher {
  const f = cfg.fetch ?? fetch;
  const base = cfg.sharedSupabaseUrl.replace(/\/+$/, '');
  const auth = () => ({ apikey: cfg.writeKey!, Authorization: `Bearer ${cfg.writeKey}` });
  const fail = (step: string, status?: number) =>
    new BillingError(502, 'PORTAL_SEND_FAILED', `Could not send the bill to the partner's portal (${step}${status ? `, ${status}` : ''}). Nothing was emailed. Try again.`);

  return {
    async publish(bill, pdf) {
      if (!portalPublisherEnabled(cfg)) {
        throw new BillingError(503, 'PORTAL_SEND_DISABLED', 'Sending bills to partner portals is turned off on this server.');
      }
      if (!isPdf(pdf)) throw new BillingError(422, 'VALIDATION', 'The bill file is not a PDF.');
      if (pdf.length > MAX_PORTAL_PDF_BYTES) throw new BillingError(413, 'TOO_LARGE', 'The bill PDF is larger than 8 MB.');

      const path = portalPdfPath(bill);
      const pdfUrl = `${base}/storage/v1/object/public/${BUCKET}/${path}`;

      // Recover from an earlier attempt that created the row but did not finish: never insert twice.
      const lookup = await f(
        `${base}/rest/v1/${TABLE}?select=id&partner_id=eq.${encodeURIComponent(bill.partner_id)}` +
          `&or=(invoice_pdf_url.eq.${encodeURIComponent(pdfUrl)},final_invoice_url.eq.${encodeURIComponent(pdfUrl)})&limit=1`,
        { method: 'GET', headers: { ...auth(), Accept: 'application/json' } },
      ).catch(() => null);
      if (!lookup || !lookup.ok) throw fail('checking the portal', lookup?.status);
      const existing = (await lookup.json()) as Array<{ id: string }>;
      if (Array.isArray(existing) && existing[0]?.id) {
        return { portal_bill_id: String(existing[0].id), pdf_url: pdfUrl, email_sent: false, recovered: true };
      }

      const upload = await f(`${base}/storage/v1/object/${BUCKET}/${path}`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/pdf', 'x-upsert': 'true' },
        body: pdf as unknown as BodyInit,
      }).catch(() => null);
      if (!upload || !upload.ok) throw fail('uploading the PDF', upload?.status);

      const insert = await f(`${base}/rest/v1/${TABLE}`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json', Prefer: 'return=representation' },
        body: JSON.stringify(portalBillingRow(bill, pdfUrl)),
      }).catch(() => null);
      if (!insert || !insert.ok) throw fail('saving the bill', insert?.status);
      const rows = (await insert.json()) as Array<{ id: string }>;
      const portalId = Array.isArray(rows) ? rows[0]?.id : undefined;
      if (!portalId) throw fail('saving the bill');

      // Same email Digo CMS sends when it generates an invoice. Like the CMS, a failed email does not undo the send.
      let emailSent = false;
      try {
        const email = await f(`${base}/functions/v1/${EMAIL_FUNCTION}`, {
          method: 'POST',
          headers: { ...auth(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ partner_id: bill.partner_id, action: 'invoice_generated', document_url: pdfUrl }),
        });
        emailSent = email.ok;
      } catch {
        emailSent = false;
      }
      return { portal_bill_id: String(portalId), pdf_url: pdfUrl, email_sent: emailSent, recovered: false };
    },
  };
}
