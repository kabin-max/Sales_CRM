import React from 'react';
import { CheckCircle, DownloadSimple, FilePdf, PaperPlaneTilt, PencilSimple } from '@phosphor-icons/react';
import type { BillingPermissionSet, PaymentStatus } from '@/lib/partnerBilling/client';
import { money, type BillView } from '@/lib/partnerBilling/view';

export const statusBadgeClass = (status: string): string =>
  status === 'paid' ? 'crm-badge-emerald' : status === 'overdue' ? 'crm-badge-rose' : 'crm-badge-amber';

const TYPE_LABEL: Record<string, string> = { monthly: 'Monthly', annual: 'Annual', one_time: 'One time' };

/** Mirrors editBlockReason in the shared billing policy, for showing or hiding the Edit button. */
export function canEditBill(bill: BillView, perms: BillingPermissionSet, myEmail: string): boolean {
  if (bill.origin !== 'crm' || !bill.crm || bill.payment_status === 'paid' || bill.crm.portal_bill_id) return false;
  if (perms.edit_any) return true;
  return (
    perms.edit_own_pending &&
    bill.payment_status === 'pending' &&
    bill.crm.created_by_email.toLowerCase() === myEmail.toLowerCase()
  );
}

interface BillListProps {
  bills: BillView[];
  perms: BillingPermissionSet;
  myEmail: string;
  busyKey: string | null;
  onDownload: (bill: BillView) => void;
  onOpenCmsPdf: (bill: BillView) => void;
  onEdit: (bill: BillView) => void;
  onStatusChange: (bill: BillView, status: PaymentStatus) => void;
  /** false when the server is not set up to send to partner portals. */
  portalSendEnabled: boolean;
  onSendToPortal: (bill: BillView) => void;
}

const PORTAL_OFF_HINT = 'Sending to partner portals is turned off on this server.';

export const BillList: React.FC<BillListProps> = ({
  bills,
  perms,
  myEmail,
  busyKey,
  onDownload,
  onOpenCmsPdf,
  onEdit,
  onStatusChange,
  portalSendEnabled,
  onSendToPortal,
}) => {
  if (bills.length === 0) {
    return (
      <div className="crm-empty border border-dashed border-slate-200 rounded-lg">
        <p className="text-xs text-slate-500">This partner has no bills yet. Use New bill to create the first one.</p>
      </div>
    );
  }

  return (
    <ul className="space-y-3" aria-label="Bills">
      {bills.map((bill) => {
        const busy = busyKey === bill.key;
        return (
          <li
            key={bill.key}
            className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col md:flex-row justify-between gap-4"
          >
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                {bill.bill_number ? (
                  <span className="font-mono text-xs font-semibold text-slate-900">{bill.bill_number}</span>
                ) : (
                  <span className="crm-badge crm-badge-neutral">From Digo CMS, read-only</span>
                )}
                <span className={`crm-badge capitalize ${statusBadgeClass(bill.payment_status)}`}>{bill.payment_status}</span>
                {bill.crm?.portal_sent_at && (
                  <span className="crm-badge crm-badge-emerald inline-flex items-center gap-1">
                    <CheckCircle weight="bold" size={12} aria-hidden="true" />
                    Sent to portal {bill.crm.portal_sent_at.slice(0, 10)}
                    {bill.crm.portal_email_sent === false && ', email not sent'}
                  </span>
                )}
              </div>
              <p className="text-sm font-semibold text-slate-900 break-words">{bill.service_description}</p>
              <dl className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
                <div className="flex gap-1">
                  <dt>Total</dt>
                  <dd className="font-mono font-semibold text-slate-800 tabular-nums">{money(bill.total, bill.currency)}</dd>
                </div>
                <div className="flex gap-1">
                  <dt>Billed</dt>
                  <dd className="font-mono tabular-nums">{bill.bill_date || 'N/A'}</dd>
                </div>
                <div className="flex gap-1">
                  <dt>Due</dt>
                  <dd className="font-mono tabular-nums">{bill.billing_due_date || 'N/A'}</dd>
                </div>
                <div className="flex gap-1">
                  <dt>Type</dt>
                  <dd>{TYPE_LABEL[bill.billing_type] ?? bill.billing_type}</dd>
                </div>
              </dl>
            </div>

            <div className="flex shrink-0 flex-wrap items-start gap-2 md:justify-end">
              {bill.origin === 'cms' && bill.cms_pdf_url ? (
                <button type="button" disabled={busy} onClick={() => onOpenCmsPdf(bill)} className="crm-btn-secondary h-8">
                  <FilePdf weight="bold" size={14} aria-hidden="true" />
                  <span>Open CMS PDF</span>
                </button>
              ) : (
                <button type="button" disabled={busy} onClick={() => onDownload(bill)} className="crm-btn-secondary h-8">
                  <DownloadSimple weight="bold" size={14} aria-hidden="true" />
                  <span>Download PDF</span>
                </button>
              )}
              {bill.crm && !bill.crm.portal_bill_id && perms.send_to_portal && (
                <button
                  type="button"
                  disabled={busy || !portalSendEnabled}
                  title={portalSendEnabled ? undefined : PORTAL_OFF_HINT}
                  onClick={() => onSendToPortal(bill)}
                  className="crm-btn-primary h-8"
                >
                  <PaperPlaneTilt weight="bold" size={14} aria-hidden="true" />
                  <span>Send to partner&apos;s portal</span>
                </button>
              )}
              {canEditBill(bill, perms, myEmail) && (
                <button type="button" disabled={busy} onClick={() => onEdit(bill)} className="crm-btn-secondary h-8">
                  <PencilSimple weight="bold" size={14} aria-hidden="true" />
                  <span>Edit</span>
                </button>
              )}
              {bill.origin === 'crm' && perms.change_status && (
                <select
                  aria-label={`Payment status for ${bill.bill_number}`}
                  value={bill.payment_status}
                  disabled={busy}
                  onChange={(e) => onStatusChange(bill, e.target.value as PaymentStatus)}
                  className="crm-select h-8 w-auto"
                >
                  <option value="pending">Pending</option>
                  <option value="paid">Paid</option>
                  <option value="overdue">Overdue</option>
                </select>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
};
