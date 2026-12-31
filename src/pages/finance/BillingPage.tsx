import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, MagnifyingGlass, Plus, Receipt, X } from '@phosphor-icons/react';
import { cmsService } from '../../lib/cmsService';
import { crmStore } from '../../lib/crmStore';
import { generatePartnerInvoicePdf } from '../../lib/invoicePdfGenerator';
import { formatCurrency } from '../../lib/formatters';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { isPartnerCustomFieldsEnabled } from '../../lib/customFields/client';
import { PartnerCustomFieldsTab } from '../../components/finance/customFields/PartnerCustomFieldsTab';
import { BillForm, EMPTY_BILL_VALUES, toBillInput, type BillFormValues } from '../../components/finance/billing/BillForm';
import { BillList } from '../../components/finance/billing/BillList';
import {
  BillingClientError,
  PARTNER_BILLS_UPDATED_EVENT,
  createBillingClient,
  newIdempotencyKey,
  type BillRow,
  type BillingPermissionSet,
  type PaymentStatus,
} from '../../lib/partnerBilling/client';
import { mergeBills, money, summarize, type BillView } from '../../lib/partnerBilling/view';
import { CurrencyCode, type HandoffTask } from '../../types/crm';
import type { CmsPartnerProfile } from '../../types/cms';
import { usePageLoading, usePageState } from '@/lib/pageMemory';

type BillStateFilter = 'all' | 'attention' | 'clear' | 'none';
type ModalTab = 'bills' | 'form' | 'fields';

const NO_PERMS: BillingPermissionSet = {
  view: false,
  create: false,
  edit_any: false,
  edit_own_pending: false,
  change_status: false,
  send_to_portal: false,
  manage_aws_accounts: false,
};

const titleCase = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

function valuesFromBill(b: BillRow): BillFormValues {
  return {
    service_description: b.service_description,
    billing_type: b.billing_type,
    payment_status: b.payment_status,
    quantity: String(b.quantity),
    unit_price: String(b.unit_price),
    discount_type: b.discount_type,
    discount_rate: String(b.discount_rate),
    billing_start_date: b.billing_start_date ?? '',
    billing_due_date: b.billing_due_date ?? '',
    notes: b.notes ?? '',
  };
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const BillingPage: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();
  const client = useMemo(() => createBillingClient(profile ?? null), [profile]);
  const myEmail = String(profile?.email || '').toLowerCase();

  const [mainTab, setMainTab] = useState<'partner' | 'crm'>('partner');
  const [partners, setPartners] = usePageState<CmsPartnerProfile[]>('billing:partners', []);
  const [crmBills, setCrmBills] = usePageState<BillRow[]>('billing:crmBills', []);
  const [perms, setPerms] = usePageState<BillingPermissionSet>('billing:perms', NO_PERMS);
  const [billingUnavailable, setBillingUnavailable] = usePageState<string | null>('billing:billingUnavailable', null);
  const [portalSendEnabled, setPortalSendEnabled] = usePageState('billing:portalSendEnabled', false);
  const [partnersLoaded, setPartnersLoaded] = usePageState('billing:partnersLoaded', false);
  const [crmBillingTasks, setCrmBillingTasks] = usePageState<HandoffTask[]>('billing:crmBillingTasks', []);
  const [followupDays, setFollowupDays] = usePageState<number | null>('billing:followupDays', null);
  const [loading, setLoading] = usePageLoading('billing:followupDays');

  // Partner list filters
  const [search, setSearch] = useState('');
  const [billState, setBillState] = useState<BillStateFilter>('all');
  const [onboarding, setOnboarding] = useState('all');
  const [agreement, setAgreement] = useState('all');

  // Partner window
  const [selectedPartner, setSelectedPartner] = useState<CmsPartnerProfile | null>(null);
  const [modalTab, setModalTab] = useState<ModalTab>('bills');
  const customFieldsEnabled = isPartnerCustomFieldsEnabled();
  const [editing, setEditing] = useState<BillRow | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [duplicateOf, setDuplicateOf] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  // One key per new-bill form: a retried or double-clicked submit returns the same bill.
  const idempotencyKey = useRef(newIdempotencyKey());

  const loadBills = useCallback(async () => {
    try {
      const me = await client.me();
      setPerms(me.permissions);
      setPortalSendEnabled(Boolean(me.portal_send_enabled));
      setBillingUnavailable(null);
      setCrmBills(me.permissions.view ? await client.list() : []);
    } catch (err) {
      setPerms(NO_PERMS);
      setCrmBills([]);
      setBillingUnavailable(errorMessage(err, 'Partner billing could not be loaded.'));
    }
  }, [client]);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [partnerList, handoffs, days] = await Promise.all([
        cmsService.listPartnerProfiles(),
        crmStore.getHandoffTasks(),
        cmsService.getUnpaidFollowupDays().catch(() => null),
        loadBills(),
      ]);
      setPartners(partnerList);
      setPartnersLoaded(true);
      setCrmBillingTasks(handoffs.filter((h) => h.department === 'accounts'));
      setFollowupDays(days);
    } catch (err) {
      setPartnersLoaded(false);
      showToast(errorMessage(err, 'Could not load partners.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [loadBills, showToast]);

  useEffect(() => {
    void loadData();
    const refresh = () => void loadData();
    const refreshBills = () => void loadBills();
    window.addEventListener('cms-data-updated', refresh);
    window.addEventListener('crm-data-updated', refresh);
    window.addEventListener(PARTNER_BILLS_UPDATED_EVENT, refreshBills);
    return () => {
      window.removeEventListener('cms-data-updated', refresh);
      window.removeEventListener('crm-data-updated', refresh);
      window.removeEventListener(PARTNER_BILLS_UPDATED_EVENT, refreshBills);
    };
  }, [loadData, loadBills]);

  const billsByPartner = useMemo(() => {
    const map = new Map<string, BillView[]>();
    for (const p of partners) {
      map.set(p.id, mergeBills(crmBills.filter((b) => b.partner_id === p.id), p.partner_billing ?? []));
    }
    return map;
  }, [partners, crmBills]);

  const onboardingOptions = useMemo(
    () => [...new Set(partners.map((p) => p.onboarding_status).filter(Boolean))].sort(),
    [partners],
  );
  const agreementOptions = useMemo(
    () => [...new Set(partners.map((p) => String(p.agreement_status || '')).filter(Boolean))].sort(),
    [partners],
  );

  const visiblePartners = useMemo(() => {
    const q = search.trim().toLowerCase();
    return partners.filter((p) => {
      if (q && !`${p.company_name ?? ''} ${p.email ?? ''}`.toLowerCase().includes(q)) return false;
      if (onboarding !== 'all' && p.onboarding_status !== onboarding) return false;
      if (agreement !== 'all' && String(p.agreement_status || '') !== agreement) return false;
      const s = summarize(billsByPartner.get(p.id) ?? []);
      if (billState === 'attention' && s.attention === 0) return false;
      if (billState === 'clear' && (s.count === 0 || s.attention > 0)) return false;
      if (billState === 'none' && s.count > 0) return false;
      return true;
    });
  }, [partners, search, onboarding, agreement, billState, billsByPartner]);

  const filtersActive = search.trim() !== '' || billState !== 'all' || onboarding !== 'all' || agreement !== 'all';
  const clearFilters = () => {
    setSearch('');
    setBillState('all');
    setOnboarding('all');
    setAgreement('all');
  };

  const selectedBills = selectedPartner ? billsByPartner.get(selectedPartner.id) ?? [] : [];

  const resetForm = () => {
    setEditing(null);
    setFieldErrors({});
    setDuplicateOf(null);
    idempotencyKey.current = newIdempotencyKey();
    setFormKey((k) => k + 1);
  };

  const openPartner = (partner: CmsPartnerProfile) => {
    setSelectedPartner(partner);
    setModalTab('bills');
    resetForm();
  };

  const openNewBill = () => {
    resetForm();
    setModalTab('form');
  };

  const openEdit = (bill: BillView) => {
    if (!bill.crm) return;
    resetForm();
    setEditing(bill.crm);
    setModalTab('form');
  };

  const replaceBill = (row: BillRow) =>
    setCrmBills((prev) => (prev.some((b) => b.id === row.id) ? prev.map((b) => (b.id === row.id ? row : b)) : [row, ...prev]));

  const handleSubmit = async (values: BillFormValues, confirmDuplicate: boolean) => {
    if (!selectedPartner) return;
    setSaving(true);
    setFieldErrors({});
    try {
      if (editing) {
        const saved = await client.update(editing.id, toBillInput(values), editing.version);
        replaceBill(saved);
        showToast(`Bill ${saved.bill_number} saved`, 'success');
      } else {
        const created = await client.create({
          ...toBillInput(values),
          ...(perms.change_status ? { payment_status: values.payment_status } : {}),
          partner_id: selectedPartner.id,
          partner: { company_name: selectedPartner.company_name || '', email: selectedPartner.email || '' },
          idempotency_key: idempotencyKey.current,
          confirm_duplicate: confirmDuplicate || undefined,
        });
        replaceBill(created);
        showToast(
          created.replayed ? `Bill ${created.bill_number} was already created` : `Bill ${created.bill_number} created`,
          'success',
        );
      }
      resetForm();
      setModalTab('bills');
    } catch (err) {
      if (err instanceof BillingClientError && err.code === 'VALIDATION') {
        setFieldErrors(err.fieldErrors);
      } else if (err instanceof BillingClientError && err.code === 'DUPLICATE_SUSPECTED') {
        setDuplicateOf(String(err.details?.bill_number ?? 'an existing bill'));
      } else if (err instanceof BillingClientError && err.code === 'VERSION_CONFLICT') {
        showToast(err.message, 'error');
        await loadBills();
        resetForm();
        setModalTab('bills');
      } else {
        showToast(errorMessage(err, 'Could not save the bill.'), 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (bill: BillView, status: PaymentStatus) => {
    if (!bill.crm) return;
    setBusyKey(bill.key);
    try {
      const saved = await client.setStatus(bill.crm.id, status, bill.crm.version);
      replaceBill(saved);
      showToast(`Bill ${saved.bill_number} marked ${status}`, 'success');
    } catch (err) {
      showToast(errorMessage(err, 'Could not change the status.'), 'error');
      if (err instanceof BillingClientError && err.code === 'VERSION_CONFLICT') await loadBills();
    } finally {
      setBusyKey(null);
    }
  };

  const billPdf = async (bill: BillView, partnerProfile: CmsPartnerProfile) => {
    // CRM bills print the partner as it was when billed; CMS bills use the current profile, as the CMS does.
    const partner = bill.crm?.partner_snapshot ?? { company_name: partnerProfile.company_name, email: partnerProfile.email };
    const { blob } = await generatePartnerInvoicePdf(partner, bill, {
      bill_number: bill.bill_number,
      bill_date: bill.origin === 'crm' ? bill.bill_date : null,
      currency: bill.currency,
    });
    return blob;
  };

  const handleSendToPortal = async (bill: BillView) => {
    if (!selectedPartner || !bill.crm) return;
    const name = selectedPartner.company_name || 'this partner';
    if (
      !window.confirm(
        `Send bill ${bill.bill_number} (${money(bill.total, bill.currency)}) to ${name}'s Partner Portal?\n\n` +
          'The partner will see it in their portal and get the Digo billing email. After sending, the bill can no longer be edited.',
      )
    ) {
      return;
    }
    setBusyKey(bill.key);
    try {
      const pdf = await billPdf(bill, selectedPartner);
      const out = await client.sendToPortal(bill.crm.id, pdf, bill.crm.version);
      replaceBill(out.bill);
      showToast(
        out.email_sent
          ? `Bill ${out.bill.bill_number} sent to ${name}'s portal`
          : `Bill ${out.bill.bill_number} is in ${name}'s portal, but the billing email was not sent`,
        out.email_sent ? 'success' : 'info',
      );
    } catch (err) {
      showToast(errorMessage(err, "Could not send the bill to the partner's portal."), 'error');
      if (err instanceof BillingClientError && (err.code === 'VERSION_CONFLICT' || err.code === 'ALREADY_SENT')) await loadBills();
    } finally {
      setBusyKey(null);
    }
  };

  const handleDownload = async (bill: BillView) => {
    if (!selectedPartner) return;
    setBusyKey(bill.key);
    try {
      const blob = await billPdf(bill, selectedPartner);
      downloadBlob(blob, `${bill.bill_number ?? `invoice_${bill.id}`}.pdf`);
    } catch (err) {
      showToast(errorMessage(err, 'Could not create the PDF.'), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleOpenCmsPdf = async (bill: BillView) => {
    if (!bill.cms_pdf_url) return;
    setBusyKey(bill.key);
    try {
      await cmsService.openPartnerDocument(bill.cms_pdf_url);
    } catch (err) {
      showToast(errorMessage(err, 'Could not open the PDF.'), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const tabClass = (active: boolean) =>
    `border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors ${
      active ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-900'
    }`;

  return (
    <div className="crm-page">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          Bill partners and track CRM client invoices with 13% VAT and 1.5% TDS.
          {followupDays !== null && (
            <> Unpaid bills get a reminder {followupDays} days after the due date (set in Digo CMS).</>
          )}
        </p>

        <div className="flex flex-wrap items-center gap-2">
          {customFieldsEnabled && (
            <Link to="/finance/partner-fields" className="crm-btn-secondary h-8">
              <span>Partner custom fields</span>
            </Link>
          )}
          <Link to="/finance/aws-cleaner" className="crm-btn-primary h-8">
            <Receipt weight="bold" size={14} />
            <span>Clean AWS Bill</span>
          </Link>
        </div>
      </div>

      {/* Main Tabs */}
      <div className="flex border-b border-slate-200 gap-1" role="tablist">
        <button type="button" role="tab" aria-selected={mainTab === 'partner'} onClick={() => setMainTab('partner')} className={tabClass(mainTab === 'partner')}>
          Partner bills ({partners.length})
        </button>
        <button type="button" role="tab" aria-selected={mainTab === 'crm'} onClick={() => setMainTab('crm')} className={tabClass(mainTab === 'crm')}>
          CRM Client Invoices &amp; 1.5% TDS ({crmBillingTasks.length})
        </button>
      </div>

      {/* Tab 1: Partner bills */}
      {mainTab === 'partner' && (
        <div className="crm-card overflow-hidden">
          {billingUnavailable && (
            <div role="status" className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              {billingUnavailable}
              {partnersLoaded && partners.length > 0 ? ' Partners and their Digo CMS bills are still shown.' : ''}
            </div>
          )}

          <div className="flex flex-col gap-2 border-b border-slate-100 p-3 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <MagnifyingGlass size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by partner name or email"
                aria-label="Search partners"
                className="crm-input w-full pl-8"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <select aria-label="Filter by bill state" value={billState} onChange={(e) => setBillState(e.target.value as BillStateFilter)} className="crm-select h-9 w-auto">
                <option value="all">All bill states</option>
                <option value="attention">Needs attention</option>
                <option value="clear">All paid</option>
                <option value="none">No bills yet</option>
              </select>
              <select aria-label="Filter by onboarding status" value={onboarding} onChange={(e) => setOnboarding(e.target.value)} className="crm-select h-9 w-auto">
                <option value="all">Any onboarding status</option>
                {onboardingOptions.map((o) => (
                  <option key={o} value={o}>{titleCase(o)}</option>
                ))}
              </select>
              <select aria-label="Filter by agreement status" value={agreement} onChange={(e) => setAgreement(e.target.value)} className="crm-select h-9 w-auto">
                <option value="all">Any agreement status</option>
                {agreementOptions.map((o) => (
                  <option key={o} value={o}>{titleCase(o)}</option>
                ))}
              </select>
            </div>
          </div>

          {loading ? (
            <div className="p-4 space-y-2.5">
              <div className="h-10 crm-skeleton" />
              <div className="h-10 crm-skeleton" />
            </div>
          ) : partners.length === 0 ? (
            <div className="crm-empty">
              <p className="text-xs text-slate-500">No partners yet. Partners appear here once they sign up in the Partner Portal.</p>
            </div>
          ) : visiblePartners.length === 0 ? (
            <div className="crm-empty">
              <p className="text-xs text-slate-500">No partners match these filters.</p>
              {filtersActive && (
                <button type="button" onClick={clearFilters} className="mt-2 text-xs font-semibold text-blue-600 hover:underline">
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <div className="relative overflow-x-auto">
              <table className="crm-table crm-table-actions">
                <caption className="sr-only">Partners and their bills</caption>
                <thead>
                  <tr>
                    <th scope="col">Partner</th>
                    <th scope="col">Bills</th>
                    <th scope="col" className="text-right">Outstanding</th>
                    <th scope="col">Last bill</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="text-right"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {visiblePartners.map((partner) => {
                    const s = summarize(billsByPartner.get(partner.id) ?? []);
                    return (
                      <tr key={partner.id} onClick={() => openPartner(partner)} className="cursor-pointer">
                        <td>
                          <div className="font-semibold text-slate-900">{partner.company_name || 'Unnamed partner'}</div>
                          <div className="text-[11px] text-slate-500">{partner.email}</div>
                        </td>
                        <td className="font-mono font-semibold text-slate-800 tabular-nums">{s.count}</td>
                        <td className="text-right font-mono tabular-nums text-slate-800">
                          {s.outstandingNpr > 0 || s.outstandingUsd === 0 ? money(s.outstandingNpr, 'NPR') : null}
                          {s.outstandingUsd > 0 && <div className="text-[11px] text-slate-500">{money(s.outstandingUsd, 'USD')}</div>}
                        </td>
                        <td className="font-mono text-[11px] tabular-nums text-slate-500">{s.lastBillDate ?? 'None'}</td>
                        <td>
                          {s.count === 0 ? (
                            <span className="crm-badge crm-badge-neutral">No bills</span>
                          ) : s.attention > 0 ? (
                            <span className="crm-badge crm-badge-rose">{s.attention} unpaid</span>
                          ) : (
                            <span className="crm-badge crm-badge-emerald">All paid</span>
                          )}
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openPartner(partner);
                            }}
                            className="text-xs font-semibold text-blue-600 hover:underline"
                            aria-label={`Open bills for ${partner.company_name || 'partner'}`}
                          >
                            Open bills
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filtersActive && (
                <p className="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-500">
                  Showing {visiblePartners.length} of {partners.length} partners.{' '}
                  <button type="button" onClick={clearFilters} className="font-semibold text-blue-600 hover:underline">
                    Clear filters
                  </button>
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: CRM client invoices & 1.5% TDS (unchanged) */}
      {mainTab === 'crm' && (
        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <h3 className="crm-section-title">CRM Client Invoices &amp; Tax Withholding</h3>
            <Link to="/handoff?tab=accounts" className="crm-btn-secondary h-8">
              <span>Manage in Queue</span>
              <ArrowRight weight="bold" size={12} />
            </Link>
          </div>
          {crmBillingTasks.length === 0 ? (
            <div className="crm-empty">
              <p className="text-xs text-slate-500">No CRM client invoices tracked yet.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Company</th>
                    <th className="text-right">Gross (13% VAT)</th>
                    <th className="text-right">1.5% TDS</th>
                    <th>Payment</th>
                    <th>Due</th>
                  </tr>
                </thead>
                <tbody>
                  {crmBillingTasks.map((item) => (
                    <tr key={item.id}>
                      <td className="font-mono text-xs font-medium text-slate-900">{item.invoice_number || 'Unbilled'}</td>
                      <td className="font-semibold text-slate-800">{item.company_name}</td>
                      <td className="text-right font-mono font-semibold tabular-nums text-slate-900">
                        {formatCurrency(item.invoice_amount_npr || Math.round(item.value_npr * 1.13), CurrencyCode.NPR)}
                      </td>
                      <td className="text-right font-mono tabular-nums text-slate-600">
                        {formatCurrency(item.tds_amount_npr || Math.round(item.value_npr * 0.015), CurrencyCode.NPR)}
                      </td>
                      <td>
                        <span className={`crm-badge capitalize ${item.payment_status === 'paid' ? 'crm-badge-emerald' : 'crm-badge-amber'}`}>
                          {(item.payment_status || 'unbilled').replace('_', ' ')}
                        </span>
                      </td>
                      <td className="font-mono text-[11px] tabular-nums text-slate-500">{item.due_date}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Partner window */}
      {selectedPartner && (
        <div className="crm-modal-backdrop" role="dialog" aria-modal="true" aria-label={`Bills for ${selectedPartner.company_name || 'partner'}`}>
          <div className="crm-modal max-w-4xl h-[88dvh]">
            <div className="crm-modal-header">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">{selectedPartner.company_name}</h3>
                <p className="text-[11px] text-slate-500">{selectedPartner.email}</p>
              </div>
              <button type="button" onClick={() => setSelectedPartner(null)} className="crm-icon-btn" aria-label="Close">
                <X weight="bold" size={15} />
              </button>
            </div>

            <div className="flex border-b border-slate-200 px-5 bg-slate-50/70" role="tablist">
              <button type="button" role="tab" aria-selected={modalTab === 'bills'} onClick={() => { resetForm(); setModalTab('bills'); }} className={tabClass(modalTab === 'bills')}>
                Bills ({selectedBills.length})
              </button>
              {(perms.create || editing) && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={modalTab === 'form'}
                  onClick={openNewBill}
                  className={`${tabClass(modalTab === 'form')} inline-flex items-center gap-1`}
                >
                  {!editing && <Plus weight="bold" size={13} aria-hidden="true" />}
                  <span>{editing ? `Edit ${editing.bill_number}` : 'New bill'}</span>
                </button>
              )}
              {customFieldsEnabled && (
                <button type="button" role="tab" aria-selected={modalTab === 'fields'} onClick={() => setModalTab('fields')} className={tabClass(modalTab === 'fields')}>
                  Custom fields
                </button>
              )}
            </div>

            <div className="crm-modal-body space-y-3">
              {modalTab === 'fields' && customFieldsEnabled ? (
                <PartnerCustomFieldsTab
                  partner={{ id: selectedPartner.id, company_name: selectedPartner.company_name }}
                  partners={partners.map((p) => ({ id: p.id, company_name: p.company_name }))}
                />
              ) : modalTab === 'form' ? (
                <BillForm
                  key={formKey}
                  mode={editing ? 'edit' : 'create'}
                  billNumber={editing?.bill_number ?? null}
                  initial={editing ? valuesFromBill(editing) : EMPTY_BILL_VALUES}
                  currency={editing?.currency ?? 'NPR'}
                  canSetStatus={perms.change_status}
                  amountsLocked={editing?.source === 'aws_invoice'}
                  saving={saving}
                  fieldErrors={fieldErrors}
                  duplicateOf={duplicateOf}
                  onSubmit={(v, confirm) => void handleSubmit(v, confirm)}
                  onCancel={() => {
                    resetForm();
                    setModalTab('bills');
                  }}
                />
              ) : (
                <BillList
                  bills={selectedBills}
                  perms={perms}
                  myEmail={myEmail}
                  busyKey={busyKey}
                  onDownload={(b) => void handleDownload(b)}
                  onOpenCmsPdf={(b) => void handleOpenCmsPdf(b)}
                  onEdit={openEdit}
                  onStatusChange={(b, s) => void handleStatusChange(b, s)}
                  portalSendEnabled={portalSendEnabled}
                  onSendToPortal={(b) => void handleSendToPortal(b)}
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
