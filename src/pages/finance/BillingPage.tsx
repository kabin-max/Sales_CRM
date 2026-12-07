import React, { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  Gear,
  Sparkle,
  Plus,
  Receipt,
  Cloud,
  UploadSimple,
  Printer,
  PencilSimple,
  ArrowRight,
  X,
} from '@phosphor-icons/react';
import { cmsService } from '../../lib/cmsService';
import { crmStore } from '../../lib/crmStore';
import { generatePartnerInvoicePdf } from '../../lib/invoicePdfGenerator';
import { formatCurrency } from '../../lib/formatters';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { isEmployeeProfile } from '../../lib/rbac';
import { CurrencyCode, type HandoffTask } from '../../types/crm';
import type { CmsBillPaymentStatus, CmsPartnerBill, CmsPartnerProfile } from '../../types/cms';

interface BillingFormState {
  id: string | null;
  billing_type: 'monthly' | 'annual' | 'one_time' | string;
  service_description: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
  vat_amount: number;
  discount: number;
  discount_type: 'flat' | 'percentage';
  discount_rate: number;
  total: number;
  billing_frequency: string;
  billing_start_date: string;
  billing_due_date: string;
  payment_status: CmsBillPaymentStatus;
  notes: string;
  external_bill_url?: string | null;
  invoice_pdf_url?: string | null;
}

const EMPTY_BILL_FORM: BillingFormState = {
  id: null,
  billing_type: 'monthly',
  service_description: '',
  quantity: 1,
  unit_price: 0,
  subtotal: 0,
  vat_amount: 0,
  discount: 0,
  discount_type: 'percentage',
  discount_rate: 0,
  total: 0,
  billing_frequency: 'monthly',
  billing_start_date: '',
  billing_due_date: '',
  payment_status: 'pending',
  notes: '',
};

function computeTotals(form: BillingFormState): BillingFormState {
  const qty = Number(form.quantity) || 0;
  const price = Number(form.unit_price) || 0;
  const subtotal = qty * price;
  const rate = Number(form.discount_rate) || 0;
  const discount = form.discount_type === 'percentage' ? subtotal * (rate / 100) : rate;
  const vat = Math.max(0, (subtotal - discount) * 0.13);
  const total = Math.max(0, subtotal - discount + vat);
  return {
    ...form,
    subtotal: Number(subtotal.toFixed(2)),
    discount: Number(discount.toFixed(2)),
    vat_amount: Number(vat.toFixed(2)),
    total: Number(total.toFixed(2)),
  };
}

export const BillingPage: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();
  const isEmployee = isEmployeeProfile(profile);

  const [mainTab, setMainTab] = useState<'partner' | 'crm'>('partner');
  const [partners, setPartners] = useState<CmsPartnerProfile[]>([]);
  const [crmBillingTasks, setCrmBillingTasks] = useState<HandoffTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);

  // Settings Modal
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [followupDays, setFollowupDays] = useState(7);

  // Partner Invoice Modal
  const [selectedPartner, setSelectedPartner] = useState<CmsPartnerProfile | null>(null);
  const [partnerBills, setPartnerBills] = useState<CmsPartnerBill[]>([]);
  const [modalTab, setModalTab] = useState<'log' | 'config'>('log');
  const [billingForm, setBillingForm] = useState<BillingFormState>(EMPTY_BILL_FORM);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [generatingId, setGeneratingId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [partnerList, handoffs, days] = await Promise.all([
        cmsService.listPartnerProfiles(),
        crmStore.getHandoffTasks(),
        cmsService.getUnpaidFollowupDays(),
      ]);
      setPartners(partnerList);
      setCrmBillingTasks(handoffs.filter((h) => h.department === 'accounts'));
      setFollowupDays(days);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error loading billing records';
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadData();
    const handleRefresh = () => loadData();
    window.addEventListener('cms-data-updated', handleRefresh);
    window.addEventListener('crm-data-updated', handleRefresh);
    return () => {
      window.removeEventListener('cms-data-updated', handleRefresh);
      window.removeEventListener('crm-data-updated', handleRefresh);
    };
  }, [loadData]);

  const handleOpenPartner = async (partner: CmsPartnerProfile) => {
    setSelectedPartner(partner);
    setModalTab('log');
    setBillingForm(EMPTY_BILL_FORM);
    try {
      setUpdating(true);
      const bills = await cmsService.listPartnerBills(partner.id);
      setPartnerBills(bills);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load partner invoice log';
      showToast(msg, 'error');
    } finally {
      setUpdating(false);
    }
  };

  const handleSaveSettings = async () => {
    try {
      setUpdating(true);
      await cmsService.saveUnpaidFollowupDays(followupDays);
      showToast('Billing settings saved', 'success');
      setShowSettingsModal(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save settings';
      showToast(msg, 'error');
    } finally {
      setUpdating(false);
    }
  };

  const handleEditBill = (bill: CmsPartnerBill) => {
    setBillingForm({
      id: bill.id,
      billing_type: bill.billing_type || 'monthly',
      service_description: bill.service_description || '',
      quantity: bill.quantity || 1,
      unit_price: bill.unit_price || 0,
      subtotal: bill.subtotal || 0,
      vat_amount: bill.vat_amount || 0,
      discount: bill.discount || 0,
      discount_type: bill.discount_type || 'flat',
      discount_rate: bill.discount_rate || 0,
      total: bill.total || 0,
      billing_frequency: bill.billing_frequency || 'monthly',
      billing_start_date: bill.billing_start_date || '',
      billing_due_date: bill.billing_due_date || '',
      payment_status: bill.payment_status || 'pending',
      notes: bill.notes || '',
      external_bill_url: bill.external_bill_url,
      invoice_pdf_url: bill.invoice_pdf_url,
    });
    setModalTab('config');
  };

  const handleFieldChange = (
    name: keyof BillingFormState,
    value: string | number
  ) => {
    setBillingForm((prev) => {
      const next = { ...prev, [name]: value } as BillingFormState;
      if (['quantity', 'unit_price', 'discount_rate', 'discount_type'].includes(name)) {
        return computeTotals(next);
      }
      return next;
    });
  };

  const handleSaveBilling = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPartner) return;
    try {
      setUpdating(true);
      const { emailSent } = await cmsService.savePartnerBill(selectedPartner.id, billingForm);
      showToast(
        billingForm.id
          ? 'Bill updated successfully'
          : emailSent
            ? 'New bill created & partner notified!'
            : 'New bill created successfully',
        'success'
      );
      setBillingForm(EMPTY_BILL_FORM);
      setModalTab('log');
      const bills = await cmsService.listPartnerBills(selectedPartner.id);
      setPartnerBills(bills);
      loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error saving billing details';
      showToast(msg, 'error');
    } finally {
      setUpdating(false);
    }
  };

  const handleStatusChange = async (billId: string, status: CmsBillPaymentStatus) => {
    if (!selectedPartner) return;
    try {
      setUpdating(true);
      await cmsService.updatePartnerBillStatus(selectedPartner.id, billId, status);
      setPartnerBills((prev) =>
        prev.map((b) => (b.id === billId ? { ...b, payment_status: status } : b))
      );
      showToast(`Invoice marked ${status}`, 'success');
      loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update status';
      showToast(msg, 'error');
    } finally {
      setUpdating(false);
    }
  };

  const handleUploadDoc = async (
    e: React.ChangeEvent<HTMLInputElement>,
    billId: string,
    uploadType: 'aws' | 'invoice'
  ) => {
    const file = e.target.files?.[0];
    if (!file || !selectedPartner) return;
    try {
      setUploadingKey(billId + uploadType);
      const { publicUrl } = await cmsService.attachPartnerBillFile({
        partnerId: selectedPartner.id,
        billId,
        uploadType,
        fileOrBlob: file,
        filename: file.name,
      });
      const col = uploadType === 'aws' ? 'external_bill_url' : 'invoice_pdf_url';
      setPartnerBills((prev) =>
        prev.map((b) => (b.id === billId ? { ...b, [col]: publicUrl } : b))
      );
      showToast(
        `${uploadType === 'aws' ? 'AWS Bill' : 'System Invoice'} attached successfully!`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to upload document';
      showToast(msg, 'error');
    } finally {
      setUploadingKey(null);
      e.target.value = '';
    }
  };

  const handleGenerateInvoice = async (bill: CmsPartnerBill) => {
    if (!selectedPartner) return;
    try {
      setGeneratingId(bill.id);
      const { blob } = await generatePartnerInvoicePdf(selectedPartner, bill);
      const uploadType = bill.payment_status === 'paid' ? 'final_invoice' : 'invoice';
      const { publicUrl } = await cmsService.attachPartnerBillFile({
        partnerId: selectedPartner.id,
        billId: bill.id,
        uploadType,
        fileOrBlob: blob,
        filename: `invoice_${bill.id}.pdf`,
      });
      const col = uploadType === 'final_invoice' ? 'final_invoice_url' : 'invoice_pdf_url';
      setPartnerBills((prev) =>
        prev.map((b) => (b.id === bill.id ? { ...b, [col]: publicUrl } : b))
      );
      showToast('Invoice PDF generated!', 'success');
      await cmsService.openPartnerDocument(publicUrl);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate invoice PDF';
      showToast(msg, 'error');
    } finally {
      setGeneratingId(null);
    }
  };

  const getStatusClass = (status?: string) => {
    if (status === 'paid') return 'crm-badge-emerald';
    if (status === 'overdue') return 'crm-badge-rose';
    return 'crm-badge-amber';
  };

  return (
    <div className="crm-page">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900">Invoices &amp; Billing</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage Partner Portal invoices, automated reminders, and CRM deal tax withholding (13%
            VAT &amp; 1.5% TDS).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isEmployee && (
            <button
              type="button"
              onClick={() => setShowSettingsModal(true)}
              className="crm-btn-secondary h-8"
            >
              <Gear weight="bold" size={14} />
              <span>Billing Settings</span>
            </button>
          )}
          <Link to="/finance/aws-cleaner" className="crm-btn-primary h-8">
            <Sparkle weight="bold" size={14} />
            <span>Clean AWS Bill</span>
          </Link>
        </div>
      </div>

      {/* Main Tabs */}
      <div className="flex border-b border-slate-200 gap-1">
        <button
          type="button"
          onClick={() => setMainTab('partner')}
          className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors ${
            mainTab === 'partner'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          Partner Portal Billing ({partners.length})
        </button>
        <button
          type="button"
          onClick={() => setMainTab('crm')}
          className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors ${
            mainTab === 'crm'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          CRM Deal Invoices &amp; 1.5% TDS ({crmBillingTasks.length})
        </button>
      </div>

      {/* Tab 1: Partner Portal Billing */}
      {mainTab === 'partner' && (
        <div className="crm-card overflow-hidden">
          {loading ? (
            <div className="p-4 space-y-2.5">
              <div className="h-10 crm-skeleton" />
              <div className="h-10 crm-skeleton" />
            </div>
          ) : partners.length === 0 ? (
            <div className="crm-empty">
              <p className="text-xs text-slate-500">No partner organizations found.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Partner Organization</th>
                    <th>Total Bills</th>
                    <th>Overdue / Pending</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {partners.map((partner) => {
                    const bills = partner.partner_billing || [];
                    const attention = bills.filter(
                      (b) => b.payment_status === 'overdue' || b.payment_status === 'pending'
                    ).length;
                    return (
                      <tr
                        key={partner.id}
                        onClick={() => handleOpenPartner(partner)}
                        className="cursor-pointer"
                      >
                        <td>
                          <div className="font-semibold text-slate-900">
                            {partner.company_name || 'Unknown Partner'}
                          </div>
                          <div className="text-[11px] text-slate-500">{partner.email}</div>
                        </td>
                        <td className="font-mono font-semibold text-slate-800">{bills.length}</td>
                        <td>
                          {attention > 0 ? (
                            <span className="crm-badge crm-badge-rose">
                              {attention} Needs Attention
                            </span>
                          ) : (
                            <span className="crm-badge crm-badge-emerald">All Clear</span>
                          )}
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenPartner(partner);
                            }}
                            className="text-xs font-semibold text-blue-600 hover:underline"
                          >
                            View Invoice Log
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: CRM Deal Invoices & 1.5% TDS */}
      {mainTab === 'crm' && (
        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <h3 className="crm-section-title">CRM Deal Invoices &amp; Tax Withholding</h3>
            <Link to="/handoff?tab=accounts" className="crm-btn-secondary h-8">
              <span>Manage in Queue</span>
              <ArrowRight weight="bold" size={12} />
            </Link>
          </div>
          {crmBillingTasks.length === 0 ? (
            <div className="crm-empty">
              <p className="text-xs text-slate-500">No CRM deal invoices tracked yet.</p>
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
                      <td className="font-mono text-xs font-medium text-slate-900">
                        {item.invoice_number || 'Unbilled'}
                      </td>
                      <td className="font-semibold text-slate-800">{item.company_name}</td>
                      <td className="text-right font-mono font-semibold tabular-nums text-slate-900">
                        {formatCurrency(
                          item.invoice_amount_npr || Math.round(item.deal_value_npr * 1.13),
                          CurrencyCode.NPR
                        )}
                      </td>
                      <td className="text-right font-mono tabular-nums text-slate-600">
                        {formatCurrency(
                          item.tds_amount_npr || Math.round(item.deal_value_npr * 0.015),
                          CurrencyCode.NPR
                        )}
                      </td>
                      <td>
                        <span
                          className={`crm-badge capitalize ${
                            item.payment_status === 'paid'
                              ? 'crm-badge-emerald'
                              : 'crm-badge-amber'
                          }`}
                        >
                          {(item.payment_status || 'unbilled').replace('_', ' ')}
                        </span>
                      </td>
                      <td className="font-mono text-[11px] tabular-nums text-slate-500">
                        {item.due_date}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Partner Invoice Log & Create/Edit Modal */}
      {selectedPartner && (
        <div className="crm-modal-backdrop" role="dialog" aria-modal="true" aria-label="Partner Billing">
          <div className="crm-modal max-w-4xl h-[88dvh]">
            <div className="crm-modal-header">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {selectedPartner.company_name}
                </h3>
                <p className="text-[11px] text-slate-500">{selectedPartner.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPartner(null)}
                className="crm-icon-btn"
              >
                <X weight="bold" size={15} />
              </button>
            </div>

            <div className="flex border-b border-slate-200 px-5 bg-slate-50/70">
              <button
                type="button"
                onClick={() => setModalTab('log')}
                className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors ${
                  modalTab === 'log'
                    ? 'border-blue-600 text-blue-600'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                Invoice Log ({partnerBills.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setBillingForm(EMPTY_BILL_FORM);
                  setModalTab('config');
                }}
                className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors inline-flex items-center gap-1 ${
                  modalTab === 'config'
                    ? 'border-blue-600 text-blue-600'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                <Plus weight="bold" size={13} />
                <span>{billingForm.id ? 'Edit Bill' : 'Create New Bill'}</span>
              </button>
            </div>

            <div className="crm-modal-body space-y-3">
              {modalTab === 'log' ? (
                partnerBills.length === 0 ? (
                  <div className="crm-empty border border-dashed border-slate-200 rounded-lg">
                    <p className="text-xs text-slate-500">
                      No bills found for this partner. Click &ldquo;Create New Bill&rdquo; to add
                      one.
                    </p>
                  </div>
                ) : (
                  partnerBills.map((bill) => (
                    <div
                      key={bill.id}
                      className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col md:flex-row justify-between gap-4"
                    >
                      <div className="space-y-2 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-slate-900">
                            {bill.service_description}
                          </span>
                          <span className={`crm-badge uppercase ${getStatusClass(bill.payment_status)}`}>
                            {bill.payment_status}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-4 text-xs text-slate-600">
                          <span>
                            Total:{' '}
                            <strong className="font-mono text-slate-900">
                              Rs. {Number(bill.total || 0).toFixed(2)}
                            </strong>
                          </span>
                          <span>Due: {bill.billing_due_date || 'N/A'}</span>
                          <span className="uppercase">Type: {bill.billing_type}</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {bill.external_bill_url ? (
                            <button
                              type="button"
                              onClick={() =>
                                cmsService.openPartnerDocument(bill.external_bill_url!)
                              }
                              className="crm-btn-secondary h-7 px-2.5 text-[11px] bg-amber-50 border-amber-200 text-amber-800"
                            >
                              <Cloud weight="bold" size={13} />
                              <span>View AWS/External Bill</span>
                            </button>
                          ) : (
                            <label className="crm-btn-secondary h-7 px-2.5 text-[11px] cursor-pointer">
                              <UploadSimple weight="bold" size={13} />
                              <span>
                                {uploadingKey === `${bill.id}aws`
                                  ? 'Uploading...'
                                  : 'Upload AWS Bill'}
                              </span>
                              <input
                                type="file"
                                className="hidden"
                                accept=".pdf,image/*"
                                disabled={uploadingKey === `${bill.id}aws`}
                                onChange={(e) => handleUploadDoc(e, bill.id, 'aws')}
                              />
                            </label>
                          )}

                          {bill.final_invoice_url || bill.invoice_pdf_url ? (
                            <button
                              type="button"
                              onClick={() =>
                                cmsService.openPartnerDocument(
                                  (bill.final_invoice_url || bill.invoice_pdf_url)!
                                )
                              }
                              className="crm-btn-secondary h-7 px-2.5 text-[11px] bg-blue-50 border-blue-200 text-blue-700"
                            >
                              <Receipt weight="bold" size={13} />
                              <span>View System Invoice</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={generatingId === bill.id || updating}
                              onClick={() => handleGenerateInvoice(bill)}
                              className="crm-btn-secondary h-7 px-2.5 text-[11px]"
                            >
                              <Printer weight="bold" size={13} />
                              <span>
                                {generatingId === bill.id ? 'Generating...' : 'Generate Invoice'}
                              </span>
                            </button>
                          )}

                          <label className="crm-btn-secondary h-7 px-2.5 text-[11px] cursor-pointer">
                            <UploadSimple weight="bold" size={13} />
                            <span>
                              {uploadingKey === `${bill.id}invoice`
                                ? 'Uploading...'
                                : 'Replace Invoice PDF'}
                            </span>
                            <input
                              type="file"
                              className="hidden"
                              accept=".pdf"
                              disabled={uploadingKey === `${bill.id}invoice`}
                              onChange={(e) => handleUploadDoc(e, bill.id, 'invoice')}
                            />
                          </label>
                        </div>
                      </div>

                      <div className="flex flex-col items-end justify-between gap-2 shrink-0">
                        <select
                          value={bill.payment_status || 'pending'}
                          disabled={updating}
                          onChange={(e) =>
                            handleStatusChange(bill.id, e.target.value as CmsBillPaymentStatus)
                          }
                          className="crm-select h-7 text-[11px]"
                        >
                          <option value="pending">Pending</option>
                          <option value="paid">Paid</option>
                          <option value="overdue">Overdue</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => handleEditBill(bill)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-blue-600"
                        >
                          <PencilSimple size={13} />
                          <span>Edit Details</span>
                        </button>
                      </div>
                    </div>
                  ))
                )
              ) : (
                <form
                  onSubmit={handleSaveBilling}
                  className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-slate-50/70 p-5 space-y-4"
                >
                  <h4 className="text-sm font-semibold text-slate-900">
                    {billingForm.id ? 'Edit Bill Details' : 'Create New Bill'}
                  </h4>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="sm:col-span-2">
                      <label className="crm-label" htmlFor="bill-desc">Service Description *</label>
                      <input
                        id="bill-desc"
                        type="text"
                        required
                        value={billingForm.service_description}
                        onChange={(e) => handleFieldChange('service_description', e.target.value)}
                        className="crm-input w-full"
                      />
                    </div>

                    <div>
                      <label className="crm-label" htmlFor="bill-type">Billing Type</label>
                      <select
                        id="bill-type"
                        value={billingForm.billing_type}
                        onChange={(e) => handleFieldChange('billing_type', e.target.value)}
                        className="crm-select w-full"
                      >
                        <option value="monthly">Monthly</option>
                        <option value="annual">Annual</option>
                        <option value="one_time">One Time</option>
                      </select>
                    </div>

                    <div>
                      <label className="crm-label" htmlFor="bill-status">Payment Status</label>
                      <select
                        id="bill-status"
                        value={billingForm.payment_status}
                        onChange={(e) =>
                          handleFieldChange(
                            'payment_status',
                            e.target.value as CmsBillPaymentStatus
                          )
                        }
                        className="crm-select w-full"
                      >
                        <option value="pending">Pending</option>
                        <option value="paid">Paid</option>
                        <option value="overdue">Overdue</option>
                      </select>
                    </div>

                    <div>
                      <label className="crm-label" htmlFor="bill-qty">Quantity</label>
                      <input
                        id="bill-qty"
                        type="number"
                        min={1}
                        step={1}
                        required
                        value={billingForm.quantity}
                        onChange={(e) => handleFieldChange('quantity', Number(e.target.value))}
                        className="crm-input w-full"
                      />
                    </div>

                    <div>
                      <label className="crm-label" htmlFor="bill-price">Unit Price (Rs.)</label>
                      <input
                        id="bill-price"
                        type="number"
                        min={0}
                        step={0.01}
                        required
                        value={billingForm.unit_price}
                        onChange={(e) => handleFieldChange('unit_price', Number(e.target.value))}
                        className="crm-input w-full"
                      />
                    </div>

                    <div>
                      <label className="crm-label" htmlFor="bill-disc-type">Discount Type</label>
                      <select
                        id="bill-disc-type"
                        value={billingForm.discount_type}
                        onChange={(e) => handleFieldChange('discount_type', e.target.value)}
                        className="crm-select w-full"
                      >
                        <option value="flat">Flat Amount (Rs.)</option>
                        <option value="percentage">Percentage (%)</option>
                      </select>
                    </div>

                    <div>
                      <label className="crm-label" htmlFor="bill-disc-rate">Discount Rate / Value</label>
                      <input
                        id="bill-disc-rate"
                        type="number"
                        min={0}
                        step={0.01}
                        value={billingForm.discount_rate}
                        onChange={(e) => handleFieldChange('discount_rate', Number(e.target.value))}
                        className="crm-input w-full"
                      />
                    </div>

                    <div className="sm:col-span-2 rounded-lg border border-slate-200 bg-white p-3.5 space-y-1 text-xs">
                      <div className="flex justify-between text-slate-600">
                        <span>Subtotal</span>
                        <span className="font-mono">Rs. {billingForm.subtotal.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between text-emerald-700">
                        <span>Discount</span>
                        <span className="font-mono">-Rs. {billingForm.discount.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>VAT (13%)</span>
                        <span className="font-mono">+Rs. {billingForm.vat_amount.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between border-t border-slate-100 pt-2 text-sm font-bold text-slate-900">
                        <span>Total</span>
                        <span className="font-mono text-blue-700">
                          Rs. {billingForm.total.toFixed(2)}
                        </span>
                      </div>
                    </div>

                    <div>
                      <label className="crm-label" htmlFor="bill-start">Start Date</label>
                      <input
                        id="bill-start"
                        type="date"
                        value={billingForm.billing_start_date}
                        onChange={(e) => handleFieldChange('billing_start_date', e.target.value)}
                        className="crm-input w-full"
                      />
                    </div>

                    <div>
                      <label className="crm-label" htmlFor="bill-due">Due Date</label>
                      <input
                        id="bill-due"
                        type="date"
                        value={billingForm.billing_due_date}
                        onChange={(e) => handleFieldChange('billing_due_date', e.target.value)}
                        className="crm-input w-full"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="crm-label" htmlFor="bill-notes">Notes (Optional)</label>
                      <textarea
                        id="bill-notes"
                        rows={2}
                        value={billingForm.notes}
                        onChange={(e) => handleFieldChange('notes', e.target.value)}
                        className="crm-textarea"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    {billingForm.id && (
                      <button
                        type="button"
                        onClick={() => setModalTab('log')}
                        className="crm-btn-secondary"
                      >
                        Cancel
                      </button>
                    )}
                    <button type="submit" disabled={updating} className="crm-btn-primary">
                      {updating ? 'Saving...' : 'Save Bill Details'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Billing Settings Modal */}
      {showSettingsModal && (
        <div className="crm-modal-backdrop" role="dialog" aria-modal="true" aria-label="Billing Settings">
          <div className="crm-modal max-w-sm">
            <div className="crm-modal-header">
              <h3 className="text-sm font-semibold text-slate-900">Billing Settings</h3>
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="crm-icon-btn"
              >
                <X weight="bold" size={15} />
              </button>
            </div>
            <div className="crm-modal-body space-y-3">
              <div>
                <label className="crm-label" htmlFor="followup-days">
                  Unpaid Follow-up Reminder (Days)
                </label>
                <input
                  id="followup-days"
                  type="number"
                  min={1}
                  max={60}
                  value={followupDays}
                  onChange={(e) => setFollowupDays(Number(e.target.value))}
                  className="crm-input w-full"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Automatically send follow-up reminders when invoices remain unpaid past this
                  threshold.
                </p>
              </div>
            </div>
            <div className="crm-modal-footer">
              <button
                type="button"
                onClick={() => setShowSettingsModal(false)}
                className="crm-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={updating}
                onClick={handleSaveSettings}
                className="crm-btn-primary"
              >
                Save Settings
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
