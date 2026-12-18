/**
 * AWS Invoice Cleaner → partner portals.
 *
 * For every account found in the uploaded AWS invoice, shows which partner it is
 * linked to and offers one-click "Send to portal": clean the invoice for that
 * account, create the CRM bill (or reuse the one already made from this invoice)
 * and send it with the cleaned PDF to the partner's Partner Portal.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle, LinkSimple, PaperPlaneTilt, WarningCircle } from '@phosphor-icons/react';
import { useToast } from '../../../context/ToastContext';
import type { AwsCleanerAccount, AwsCleanerResult } from '../../../lib/awsInvoiceCleanerEngine';
import {
  BillingClientError,
  PARTNER_BILLS_UPDATED_EVENT,
  newIdempotencyKey,
  type AwsAccountLink,
  type BillRow,
  type BillingClient,
  type BillingPermissionSet,
} from '../../../lib/partnerBilling/client';
import type { CmsPartnerProfile } from '../../../types/cms';

interface Props {
  client: BillingClient;
  /** The invoice as uploaded (consolidated view): its metadata and account list. */
  invoice: AwsCleanerResult;
  /** Cleans the uploaded PDF for one account (the account's `id` from the invoice). */
  cleanForAccount: (accountId: string) => Promise<AwsCleanerResult>;
  partners: CmsPartnerProfile[];
  /** The account picked in "Switch Linked Account Recalculation". 'consolidated' (default) lists every account. */
  selectedAccountId?: string;
}

const usd = (v: number) => `USD ${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The bill already made from this invoice for this AWS account, if any. */
export function billForAccount(bills: BillRow[], invoiceNumber: string, awsAccountId: string): BillRow | undefined {
  return bills.find(
    (b) => b.source === 'aws_invoice' && b.aws_account_id === awsAccountId && b.service_description.includes(`Inv #${invoiceNumber} `),
  );
}

export const AwsAccountPartnerPanel: React.FC<Props> = ({
  client,
  invoice,
  cleanForAccount,
  partners,
  selectedAccountId = 'consolidated',
}) => {
  const { showToast } = useToast();
  const [links, setLinks] = useState<AwsAccountLink[]>([]);
  const [bills, setBills] = useState<BillRow[]>([]);
  const [perms, setPerms] = useState<BillingPermissionSet | null>(null);
  const [portalEnabled, setPortalEnabled] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [linkChoice, setLinkChoice] = useState<Record<string, string>>({});
  const keys = useRef<Record<string, string>>({});

  const invoiceNumber = invoice.data.metadata.invoiceNum;
  const partnerById = useMemo(() => new Map(partners.map((p) => [p.id, p])), [partners]);

  const load = useCallback(async () => {
    try {
      const [me, l, b] = await Promise.all([client.me(), client.awsAccounts(), client.list()]);
      setPerms(me.permissions);
      setPortalEnabled(Boolean(me.portal_send_enabled));
      setLinks(l);
      setBills(b);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load linked accounts.');
    }
  }, [client]);

  useEffect(() => {
    void load();
    const onChange = () => void load();
    window.addEventListener(PARTNER_BILLS_UPDATED_EVENT, onChange);
    return () => window.removeEventListener(PARTNER_BILLS_UPDATED_EVENT, onChange);
  }, [load]);

  const handleLink = async (acc: AwsCleanerAccount) => {
    const partnerId = linkChoice[acc.accountId];
    if (!partnerId) return;
    setBusy(acc.accountId);
    try {
      await client.linkAwsAccount({ aws_account_id: acc.accountId, partner_id: partnerId, label: acc.name });
      showToast(`AWS account ${acc.accountId} linked to ${partnerById.get(partnerId)?.company_name || 'the partner'}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not link the account.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleUnlink = async (acc: AwsCleanerAccount, partnerName: string) => {
    if (!window.confirm(`Unlink AWS account ${acc.accountId} from ${partnerName}? Bills already made stay as they are.`)) return;
    setBusy(acc.accountId);
    try {
      await client.unlinkAwsAccount(acc.accountId);
      showToast(`AWS account ${acc.accountId} unlinked`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not unlink the account.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleSend = async (acc: AwsCleanerAccount, partner: CmsPartnerProfile) => {
    const name = partner.company_name || 'this partner';
    setBusy(acc.accountId);
    let cleaned: AwsCleanerResult | null = null;
    try {
      cleaned = await cleanForAccount(acc.id);
      if (!cleaned.success) throw new Error(cleaned.error || 'Could not clean the invoice for this account.');
      const s = cleaned.data.summary;
      const existing = billForAccount(bills, invoiceNumber, acc.accountId);
      const confirmText =
        `Send the cleaned AWS bill for account ${acc.accountId} (${usd(existing?.total ?? s.grandTotal)}) to ${name}'s Partner Portal?\n\n` +
        'The partner will see it in their portal and get the Digo billing email.';
      if (!window.confirm(confirmText)) return;

      let bill = existing;
      if (!bill) {
        keys.current[acc.accountId] ??= newIdempotencyKey();
        const input = {
          partner_id: partner.id,
          partner: { company_name: partner.company_name || '', email: partner.email || '' },
          idempotency_key: keys.current[acc.accountId],
          aws: {
            invoice_number: invoiceNumber,
            billing_period: cleaned.data.metadata.billingPeriod,
            subtotal: s.subtotal,
            tax: s.tax,
            grand_total: s.grandTotal,
            credits_removed: s.creditsRemoved,
            discounts_removed: s.discountsRemoved,
            aws_account_id: acc.accountId,
          },
        };
        try {
          bill = await client.createFromAwsInvoice(input);
        } catch (err) {
          if (!(err instanceof BillingClientError && err.code === 'DUPLICATE_SUSPECTED')) throw err;
          if (!window.confirm(`${err.message}\n\nCreate and send another bill anyway?`)) return;
          bill = await client.createFromAwsInvoice({ ...input, confirm_duplicate: true });
        }
      }
      if (bill.portal_bill_id) {
        showToast(`Bill ${bill.bill_number} was already sent to ${name}'s portal`, 'info');
        return;
      }
      const out = await client.sendToPortal(bill.id, cleaned.pdfBlob, bill.version);
      showToast(
        out.email_sent
          ? `Bill ${out.bill.bill_number} sent to ${name}'s portal`
          : `Bill ${out.bill.bill_number} is in ${name}'s portal, but the billing email was not sent`,
        out.email_sent ? 'success' : 'info',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not send the bill to the partner's portal.", 'error');
    } finally {
      if (cleaned?.pdfUrl) URL.revokeObjectURL(cleaned.pdfUrl);
      setBusy(null);
      void load();
    }
  };

  // A picked linked account shows only its own billing row; the consolidated view lists every account.
  const showOnlySelected = selectedAccountId !== 'consolidated';
  const accounts = showOnlySelected
    ? invoice.data.accounts.filter((a) => a.id === selectedAccountId)
    : invoice.data.accounts;

  return (
    <section className="crm-card p-4" aria-labelledby="aws-accounts-partners-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="aws-accounts-partners-title" className="crm-section-title">
          {showOnlySelected && accounts[0]
            ? `Billing for ${accounts[0].name.replace(/\s*\(\d{12}\)$/, '')}`
            : 'Accounts in this invoice'}
        </h2>
        <p className="text-[11px] text-slate-500">
          Each AWS account is matched to the partner it is linked to. Send gives that partner only their own cleaned bill.
        </p>
      </div>

      {loadError && (
        <p className="mt-3 inline-flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          <WarningCircle aria-hidden="true" weight="bold" size={14} />
          {loadError}
        </p>
      )}
      {perms && !portalEnabled && (
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Sending to partner portals is turned off on this server. You can still link accounts.
        </p>
      )}

      <div className="mt-3 overflow-x-auto">
        <table className="crm-table w-full text-xs">
          <thead>
            <tr>
              <th scope="col" className="text-left">AWS account</th>
              <th scope="col" className="text-left">Partner</th>
              <th scope="col" className="text-left">Bill</th>
              <th scope="col" className="text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((acc) => {
              const link = links.find((l) => l.aws_account_id === acc.accountId);
              const partner = link ? partnerById.get(link.partner_id) : undefined;
              const partnerName = partner?.company_name || (link ? 'Partner not found' : '');
              const bill = billForAccount(bills, invoiceNumber, acc.accountId);
              const rowBusy = busy === acc.accountId;
              return (
                <tr key={acc.accountId}>
                  <td>
                    <div className="font-medium text-slate-900">{acc.id === 'consolidated' ? 'Master account' : acc.name.replace(/\s*\(\d{12}\)$/, '')}</div>
                    <div className="font-mono text-[11px] text-slate-500">{acc.accountId}</div>
                  </td>
                  <td>
                    {link ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={partner ? 'font-medium text-slate-900' : 'text-rose-700'}>{partnerName}</span>
                        {perms?.manage_aws_accounts && (
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => void handleUnlink(acc, partnerName)}
                            className="crm-btn-ghost h-7 px-2 text-[11px]"
                          >
                            Unlink
                          </button>
                        )}
                      </div>
                    ) : perms?.manage_aws_accounts ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label={`Partner for AWS account ${acc.accountId}`}
                          value={linkChoice[acc.accountId] ?? ''}
                          onChange={(e) => setLinkChoice((c) => ({ ...c, [acc.accountId]: e.target.value }))}
                          className="crm-select h-8 w-56"
                        >
                          <option value="">Choose a partner…</option>
                          {partners.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.company_name || p.email || p.id}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={rowBusy || !linkChoice[acc.accountId]}
                          onClick={() => void handleLink(acc)}
                          className="crm-btn-secondary h-8"
                        >
                          <LinkSimple aria-hidden="true" weight="bold" size={14} />
                          <span>Link</span>
                        </button>
                      </div>
                    ) : (
                      <span className="text-slate-500">Not linked</span>
                    )}
                  </td>
                  <td>
                    {bill ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-slate-900">{bill.bill_number}</span>
                        <span className="tabular-nums text-slate-600">{usd(bill.total)}</span>
                        {bill.portal_sent_at && (
                          <span className="crm-badge crm-badge-emerald inline-flex items-center gap-1">
                            <CheckCircle aria-hidden="true" weight="bold" size={12} />
                            Sent {bill.portal_sent_at.slice(0, 10)}
                            {bill.portal_email_sent === false && ', email not sent'}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-slate-500">Not billed yet</span>
                    )}
                  </td>
                  <td className="text-right">
                    {bill?.portal_bill_id ? (
                      <span className="text-[11px] text-slate-500">Done</span>
                    ) : partner && perms?.send_to_portal ? (
                      <button
                        type="button"
                        disabled={rowBusy || busy !== null || !portalEnabled}
                        onClick={() => void handleSend(acc, partner)}
                        className="crm-btn-primary h-8"
                      >
                        <PaperPlaneTilt aria-hidden="true" weight="bold" size={14} />
                        <span>{rowBusy ? 'Sending…' : `Send to ${partner.company_name || 'partner'}'s portal`}</span>
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-500">{link ? '' : 'Link a partner first'}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
};
