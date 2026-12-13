import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  CloudArrowUp,
  Copy,
  DownloadSimple,
  Eye,
  FilePdf,
  FileText,
  MagnifyingGlass,
  PaperPlaneTilt,
  Receipt,
  Sparkle,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { BillingClientError, createBillingClient, newIdempotencyKey } from '../../lib/partnerBilling/client';
import { AwsAccountPartnerPanel } from '../../components/finance/billing/AwsAccountPartnerPanel';
import {
  cleanAwsInvoiceClientSide,
  type AwsCleanerResult,
} from '../../lib/awsInvoiceCleanerEngine';
import { cmsService } from '../../lib/cmsService';
import { crmStore } from '../../lib/crmStore';
import { formatCurrency } from '../../lib/formatters';
import { CurrencyCode, type HandoffTask } from '../../types/crm';
import type { CmsPartnerProfile } from '../../types/cms';
import { logLoadError } from '../../lib/logLoadError';

type CleanerTab = 'cleaner' | 'crm_accounts';

const AwsInvoiceCleanerPage: React.FC = () => {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [activeTab, setActiveTab] = useState<CleanerTab>('cleaner');

  // Engine & file states
  const [rawPdfBuffer, setRawPdfBuffer] = useState<ArrayBuffer | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const [result, setResult] = useState<AwsCleanerResult | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('consolidated');

  // Table & Preview states
  const [serviceSearch, setServiceSearch] = useState('');
  const [hideZeroServices, setHideZeroServices] = useState(true);
  const [isFullscreenPreview, setIsFullscreenPreview] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);

  // Sync to Partner Billing modal
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [partners, setPartners] = useState<CmsPartnerProfile[]>([]);
  const [selectedPartnerId, setSelectedPartnerId] = useState('');
  const [isSyncingPartner, setIsSyncingPartner] = useState(false);
  const [syncDuplicateOf, setSyncDuplicateOf] = useState<string | null>(null);
  const syncKey = useRef(newIdempotencyKey());
  const { profile } = useAuth();

  // CRM Handoff AWS Linked Accounts
  const [handoffTasks, setHandoffTasks] = useState<HandoffTask[]>([]);

  useEffect(() => {
    let active = true;
    const syncTasks = () => {
      void crmStore.getHandoffTasks().then((list) => {
        if (active) setHandoffTasks(list);
      }).catch(logLoadError('handoff tasks'));
    };
    syncTasks();
    window.addEventListener('crm-data-updated', syncTasks);
    return () => {
      active = false;
      window.removeEventListener('crm-data-updated', syncTasks);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (result?.pdfUrl) {
        URL.revokeObjectURL(result.pdfUrl);
      }
    };
  }, [result?.pdfUrl]);

  // Partners for matching linked AWS accounts (read-only from Digo CMS), loaded once an invoice is open.
  const billingClient = useMemo(() => createBillingClient(profile ?? null), [profile]);
  const hasResult = Boolean(result);
  useEffect(() => {
    if (!hasResult || partners.length > 0) return;
    let active = true;
    cmsService
      .listPartnerProfiles()
      .then((list) => {
        if (active) setPartners(list);
      })
      .catch(logLoadError('partners'));
    return () => {
      active = false;
    };
  }, [hasResult, partners.length]);

  const cleanForAccount = (accountId: string) => {
    if (!rawPdfBuffer) return Promise.reject(new Error('Upload the AWS invoice again.'));
    return cleanAwsInvoiceClientSide(rawPdfBuffer.slice(0), accountId);
  };

  const awsCrmItems = useMemo(
    () =>
      handoffTasks.filter(
        (t) => Boolean(t.aws_account_id) || t.task_type === 'aws_account_setup'
      ),
    [handoffTasks]
  );

  const processBuffer = async (buffer: ArrayBuffer, accountFilter: string, label: string) => {
    setIsProcessing(true);
    setErrorMsg('');
    try {
      // Pass a detached copy so pdfjs / pdf-lib never exhaust a transferred ArrayBuffer across switches
      const bufferCopy = buffer.slice(0);
      const res = await cleanAwsInvoiceClientSide(bufferCopy, accountFilter);
      if (!res?.success) {
        throw new Error(res?.error || 'Unable to parse AWS PDF invoice.');
      }
      setResult((prev) => {
        if (prev?.pdfUrl && prev.pdfUrl !== res.pdfUrl) {
          URL.revokeObjectURL(prev.pdfUrl);
        }
        return res;
      });
      setFileName(label);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to process AWS invoice PDF.';
      setErrorMsg(message);
      showToast(message, 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      showToast('Please select a valid AWS invoice PDF file.', 'info');
      return;
    }
    try {
      const arrayBuffer = await file.arrayBuffer();
      setRawPdfBuffer(arrayBuffer);
      setSelectedAccountId('consolidated');
      await processBuffer(arrayBuffer, 'consolidated', file.name);
      showToast(`Cleaned "${file.name}"`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to read PDF file', 'error');
    }
  };

  const handleSelectAccount = async (accountId: string) => {
    if (!rawPdfBuffer || accountId === selectedAccountId) return;
    setSelectedAccountId(accountId);
    await processBuffer(rawPdfBuffer, accountId, fileName);
  };

  const handleReset = () => {
    if (result?.pdfUrl) {
      URL.revokeObjectURL(result.pdfUrl);
    }
    setResult(null);
    setRawPdfBuffer(null);
    setFileName('');
    setErrorMsg('');
    setSelectedAccountId('consolidated');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleDownloadPdf = () => {
    if (!result?.pdfUrl) return;
    const link = document.createElement('a');
    link.href = result.pdfUrl;
    const invNum = result.data.metadata.invoiceNum || 'invoice';
    const suffix = selectedAccountId && selectedAccountId !== 'consolidated' ? `_${selectedAccountId}` : '';
    link.download = `Cleaned_AWS_Invoice_${invNum}${suffix}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const auditJson = useMemo(() => {
    if (!result) return '';
    return JSON.stringify(
      {
        metadata: result.data.metadata,
        summary: result.data.summary,
        services: result.data.services,
      },
      null,
      2
    );
  }, [result]);

  const handleCopyJson = async () => {
    if (!auditJson) return;
    try {
      await navigator.clipboard.writeText(auditJson);
      setCopiedJson(true);
      showToast('Audit JSON copied to clipboard', 'success');
      setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      showToast('Clipboard permission denied', 'error');
    }
  };

  const handleDownloadJson = () => {
    if (!auditJson || !result) return;
    const blob = new Blob([auditJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `AWS_Audit_${result.data.metadata.invoiceNum || 'data'}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const openSyncModal = async () => {
    setShowSyncModal(true);
    setSyncDuplicateOf(null);
    syncKey.current = newIdempotencyKey();
    try {
      const list = await cmsService.listPartnerProfiles();
      setPartners(list);
      if (list.length > 0 && !selectedPartnerId) {
        setSelectedPartnerId(list[0].id);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load partners', 'error');
    }
  };

  // Creates a CRM partner bill (dedicated CRM project), the same record the Digo CMS
  // cleaner inserted. Nothing is written to Digo CMS and the partner is not emailed.
  const handleSaveToPartnerBilling = async (confirmDuplicate = false) => {
    if (!result || !selectedPartnerId) return;
    const partner = partners.find((p) => p.id === selectedPartnerId);
    setIsSyncingPartner(true);
    try {
      const bill = await createBillingClient(profile ?? null).createFromAwsInvoice({
        partner_id: selectedPartnerId,
        partner: { company_name: partner?.company_name || '', email: partner?.email || '' },
        idempotency_key: syncKey.current,
        confirm_duplicate: confirmDuplicate || undefined,
        aws: {
          invoice_number: result.data.metadata.invoiceNum,
          billing_period: result.data.metadata.billingPeriod,
          subtotal: result.data.summary.subtotal,
          tax: result.data.summary.tax,
          grand_total: result.data.summary.grandTotal,
          credits_removed: result.data.summary.creditsRemoved,
          discounts_removed: result.data.summary.discountsRemoved,
        },
      });
      showToast(`Bill ${bill.bill_number} created for ${partner?.company_name || 'the partner'}`, 'success');
      setShowSyncModal(false);
    } catch (err) {
      if (err instanceof BillingClientError && err.code === 'DUPLICATE_SUSPECTED') {
        setSyncDuplicateOf(String(err.details?.bill_number ?? 'an existing bill'));
      } else {
        showToast(err instanceof Error ? err.message : 'Could not create the bill', 'error');
      }
    } finally {
      setIsSyncingPartner(false);
    }
  };

  const filteredServices = useMemo(() => {
    if (!result) return [];
    const q = serviceSearch.trim().toLowerCase();
    return result.data.services.filter((svc) => {
      if (hideZeroServices && svc.charges === 0 && svc.tax === 0) return false;
      if (q && !svc.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [result, serviceSearch, hideZeroServices]);

  const usd = (val: number) =>
    `USD ${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <div className="crm-page">
      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900">
            AWS Bill Cleaner &amp; Linked Accounts
          </h1>
          <p className="text-xs text-slate-500">
            Vector PDF invoice cleaner: strips AWS credits &amp; reseller discounts, recalculates totals, and syncs to Partner Billing.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 shadow-xs">
          <button
            type="button"
            onClick={() => setActiveTab('cleaner')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'cleaner'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Sparkle aria-hidden="true" weight="duotone" size={14} />
            <span>AWS Bill Cleaner &amp; Recalculator</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('crm_accounts')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'crm_accounts'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Receipt aria-hidden="true" weight="duotone" size={14} />
            <span>CRM AWS Linked Accounts ({awsCrmItems.length})</span>
          </button>
        </div>
      </div>

      {/* TAB 1: AWS BILL CLEANER */}
      {activeTab === 'cleaner' && (
        <div className="space-y-4">
          {!result && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) void handleFile(dropped);
              }}
              className={`crm-card flex flex-col items-center justify-center border-2 border-dashed p-10 text-center transition-colors ${
                isDragging ? 'border-blue-500 bg-blue-50/40' : 'border-slate-300'
              }`}
            >
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <CloudArrowUp aria-hidden="true" weight="duotone" size={26} />
              </div>
              <h2 className="text-sm font-bold text-slate-900">
                Drop an AWS Consolidated or Linked Invoice PDF
              </h2>
              <p className="mt-1 max-w-md text-xs text-slate-500">
                All PDF parsing and vector stream rewriting runs 100% locally in your browser using pdf-lib &amp; pdf.js.
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFile(f);
                  }}
                />
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => fileInputRef.current?.click()}
                  className="crm-btn-primary"
                >
                  <FilePdf aria-hidden="true" weight="bold" size={14} />
                  <span>{isProcessing ? 'Processing PDF...' : 'Select AWS Invoice PDF'}</span>
                </button>
              </div>

              {errorMsg && (
                <div className="mt-4 inline-flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  <WarningCircle aria-hidden="true" weight="bold" size={14} />
                  <span>{errorMsg}</span>
                </div>
              )}
            </div>
          )}

          {result && (
            <>
              {/* Metadata & Action Bar */}
              <div className="crm-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="crm-badge crm-badge-blue font-mono">
                        Inv #{result.data.metadata.invoiceNum}
                      </span>
                      <span className="text-sm font-bold text-slate-900">
                        {result.data.metadata.customerName}
                      </span>
                      <span className="text-xs text-slate-500">{fileName}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Billing Period: <span className="font-medium text-slate-700">{result.data.metadata.billingPeriod}</span>
                      {' · '}Master Account: <span className="font-mono text-slate-700">{result.data.metadata.masterAccount}</span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadPdf}
                      className="crm-btn-primary h-8"
                    >
                      <DownloadSimple aria-hidden="true" weight="bold" size={14} />
                      <span>Download Cleaned PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsFullscreenPreview(true)}
                      className="crm-btn-secondary h-8"
                    >
                      <Eye aria-hidden="true" weight="bold" size={14} />
                      <span>Fullscreen Preview</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void openSyncModal()}
                      className="crm-btn-secondary h-8 border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                    >
                      <PaperPlaneTilt aria-hidden="true" weight="bold" size={14} />
                      <span>Create partner bill</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleReset}
                      className="crm-btn-ghost h-8"
                    >
                      Upload Another
                    </button>
                  </div>
                </div>

                {/* Linked Account Selector Pills */}
                {result.data.accounts.length > 1 && (
                  <div className="mt-4 border-t border-slate-200 pt-3">
                    <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Switch Linked Account Recalculation
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {result.data.accounts.map((acc) => {
                        const active = selectedAccountId === acc.id;
                        return (
                          <button
                            key={acc.id}
                            type="button"
                            disabled={isProcessing}
                            onClick={() => void handleSelectAccount(acc.id)}
                            className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                              active
                                ? 'bg-blue-600 text-white shadow-xs'
                                : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {acc.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <AwsAccountPartnerPanel
                client={billingClient}
                invoice={result}
                cleanForAccount={cleanForAccount}
                partners={partners}
              />

              {/* 5 Summary KPI Cards */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <div className="crm-kpi-card">
                  <span className="crm-kpi-label">Service Subtotal</span>
                  <div className="mt-1.5 text-lg font-bold tabular-nums text-slate-900">
                    {usd(result.data.summary.subtotal)}
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">Gross AWS usage</p>
                </div>

                <div className="crm-kpi-card">
                  <span className="crm-kpi-label">Credits Removed</span>
                  <div className="mt-1.5 text-lg font-bold tabular-nums text-rose-600">
                    -{usd(result.data.summary.creditsRemoved)}
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">Excluded from bill</p>
                </div>

                <div className="crm-kpi-card">
                  <span className="crm-kpi-label">Discounts Removed</span>
                  <div className="mt-1.5 text-lg font-bold tabular-nums text-amber-600">
                    -{usd(result.data.summary.discountsRemoved)}
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">Reseller margin kept</p>
                </div>

                <div className="crm-kpi-card">
                  <span className="crm-kpi-label">Tax Preserved</span>
                  <div className="mt-1.5 text-lg font-bold tabular-nums text-slate-800">
                    {usd(result.data.summary.tax)}
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500">VAT / GST intact</p>
                </div>

                <div className="crm-kpi-card border-emerald-200 bg-emerald-50/40">
                  <span className="crm-kpi-label text-emerald-700">New Total Due</span>
                  <div className="mt-1.5 text-lg font-bold tabular-nums text-emerald-700">
                    {usd(result.data.summary.grandTotal)}
                  </div>
                  <p className="mt-0.5 text-[11px] text-emerald-700/80">Recalculated invoice total</p>
                </div>
              </div>

              {/* PDF Preview + Searchable Line Items */}
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                {/* Left: Embedded PDF Preview */}
                <div className="crm-card overflow-hidden xl:col-span-6">
                  <div className="crm-section-header">
                    <h2 className="crm-section-title flex items-center gap-1.5">
                      <FilePdf aria-hidden="true" weight="duotone" size={16} className="text-rose-600" />
                      <span>Cleaned Vector PDF Preview</span>
                    </h2>
                    <button
                      type="button"
                      onClick={() => setIsFullscreenPreview(true)}
                      className="crm-btn-secondary h-7 px-2.5 text-xs"
                    >
                      Expand
                    </button>
                  </div>
                  <div className="h-[520px] w-full bg-slate-100">
                    <iframe
                      title="Cleaned AWS Invoice Preview"
                      src={result.pdfUrl}
                      className="h-full w-full border-0"
                    />
                  </div>
                </div>

                {/* Right: Line Items & Audit JSON */}
                <div className="space-y-4 xl:col-span-6">
                  <div className="crm-card overflow-hidden">
                    <div className="crm-section-header flex-wrap gap-2">
                      <h2 className="crm-section-title">
                        Service Line Items ({filteredServices.length})
                      </h2>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative">
                          <MagnifyingGlass
                            aria-hidden="true"
                            size={13}
                            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                          />
                          <input
                            type="text"
                            value={serviceSearch}
                            onChange={(e) => setServiceSearch(e.target.value)}
                            placeholder="Filter service..."
                            className="crm-input h-8 w-44 pl-7 text-xs"
                          />
                        </div>
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-600">
                          <input
                            type="checkbox"
                            checked={hideZeroServices}
                            onChange={(e) => setHideZeroServices(e.target.checked)}
                            className="rounded border-slate-300"
                          />
                          <span>Hide $0.00</span>
                        </label>
                      </div>
                    </div>

                    <div className="max-h-[340px] overflow-auto">
                      {filteredServices.length === 0 ? (
                        <div className="crm-empty py-8">
                          <p className="text-xs text-slate-500">
                            No matching AWS service line items found.
                          </p>
                        </div>
                      ) : (
                        <table className="crm-table">
                          <thead>
                            <tr>
                              <th>AWS Service</th>
                              <th className="text-right">Charges</th>
                              <th className="text-right">Tax</th>
                              <th className="text-right">Total</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredServices.map((svc) => (
                              <tr key={svc.name}>
                                <td className="font-medium text-slate-900">{svc.name}</td>
                                <td className="text-right font-mono text-xs tabular-nums text-slate-700">
                                  {svc.charges.toFixed(2)}
                                </td>
                                <td className="text-right font-mono text-xs tabular-nums text-slate-500">
                                  {svc.tax.toFixed(2)}
                                </td>
                                <td className="text-right font-mono text-xs font-semibold tabular-nums text-slate-900">
                                  {svc.total.toFixed(2)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>

                  {/* Audit JSON Export Card */}
                  <div className="crm-card p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <FileText aria-hidden="true" weight="duotone" size={16} className="text-slate-600" />
                        <div>
                          <div className="text-xs font-bold text-slate-900">Audit JSON Breakdown</div>
                          <div className="text-[11px] text-slate-500">
                            Metadata, removed credits/discounts, and service totals
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleCopyJson()}
                          className="crm-btn-secondary h-8"
                        >
                          {copiedJson ? (
                            <Check aria-hidden="true" weight="bold" size={13} className="text-emerald-600" />
                          ) : (
                            <Copy aria-hidden="true" weight="bold" size={13} />
                          )}
                          <span>{copiedJson ? 'Copied' : 'Copy JSON'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleDownloadJson}
                          className="crm-btn-secondary h-8"
                        >
                          <DownloadSimple aria-hidden="true" weight="bold" size={13} />
                          <span>Export JSON</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 2: CRM AWS LINKED ACCOUNTS */}
      {activeTab === 'crm_accounts' && (
        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <h2 className="crm-section-title">CRM AWS Linked Accounts &amp; Onboarding</h2>
            <Link to="/handoff?tab=accounts" className="crm-btn-secondary h-8">
              <span>Open Billing Queue</span>
              <ArrowRight aria-hidden="true" weight="bold" size={12} />
            </Link>
          </div>
          {awsCrmItems.length === 0 ? (
            <div className="crm-empty py-10">
              <p className="text-xs text-slate-500">No AWS linked accounts in the current CRM queue.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>AWS Account ID</th>
                    <th>Rep</th>
                    <th className="text-right">Client Value</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {awsCrmItems.map((item) => (
                    <tr key={item.id}>
                      <td className="font-semibold text-slate-900">{item.company_name}</td>
                      <td className="font-mono text-xs tabular-nums text-slate-600">
                        {item.aws_account_id || 'Pending ID'}
                      </td>
                      <td className="text-xs text-slate-600">{item.assigned_name || 'Unassigned'}</td>
                      <td className="text-right font-mono font-semibold tabular-nums text-slate-900">
                        {formatCurrency(item.value_npr, CurrencyCode.NPR)}
                      </td>
                      <td>
                        <span className="crm-badge crm-badge-neutral capitalize">
                          {item.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Fullscreen PDF Modal */}
      {isFullscreenPreview && result && (
        <div className="crm-modal-backdrop" onClick={() => setIsFullscreenPreview(false)}>
          <div
            className="flex h-[90vh] w-[92vw] max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="text-sm font-bold text-slate-900">
                Cleaned AWS Invoice #{result.data.metadata.invoiceNum}
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={handleDownloadPdf} className="crm-btn-primary h-8">
                  <DownloadSimple aria-hidden="true" weight="bold" size={14} />
                  <span>Download PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsFullscreenPreview(false)}
                  className="crm-icon-btn"
                  aria-label="Close preview"
                >
                  <X aria-hidden="true" weight="bold" size={16} />
                </button>
              </div>
            </div>
            <iframe
              title="Fullscreen Cleaned AWS Invoice"
              src={result.pdfUrl}
              className="flex-1 w-full border-0"
            />
          </div>
        </div>
      )}

      {/* Sync to Partner Billing Modal */}
      {showSyncModal && result && (
        <div className="crm-modal-backdrop" onClick={() => !isSyncingPartner && setShowSyncModal(false)}>
          <div className="crm-modal max-w-md" onClick={(e) => e.stopPropagation()}>
            <div className="crm-modal-header">
              <h3 className="text-sm font-bold text-slate-900">
                Create a partner bill from this invoice
              </h3>
              <button
                type="button"
                disabled={isSyncingPartner}
                onClick={() => setShowSyncModal(false)}
                className="crm-icon-btn"
                aria-label="Close modal"
              >
                <X aria-hidden="true" weight="bold" size={15} />
              </button>
            </div>
            <div className="crm-modal-body space-y-4">
              <div>
                <label className="crm-label">Target Partner Account</label>
                {partners.length === 0 ? (
                  <p className="text-xs text-slate-500">No partner profiles available yet.</p>
                ) : (
                  <select
                    value={selectedPartnerId}
                    onChange={(e) => {
                      setSelectedPartnerId(e.target.value);
                      setSyncDuplicateOf(null);
                      syncKey.current = newIdempotencyKey();
                    }}
                    className="crm-select w-full"
                  >
                    {partners.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.company_name} ({p.email || 'No email'})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <div>
                  <strong>Invoice #:</strong> {result.data.metadata.invoiceNum}
                </div>
                <div>
                  <strong>Billing Period:</strong> {result.data.metadata.billingPeriod}
                </div>
                <div>
                  <strong>Subtotal:</strong> {usd(result.data.summary.subtotal)}
                </div>
                <div>
                  <strong>Tax:</strong> {usd(result.data.summary.tax)}
                </div>
                <div className="font-bold text-emerald-700">
                  <strong>Total Due:</strong> {usd(result.data.summary.grandTotal)}
                </div>
              </div>

              <p className="text-[11px] text-slate-500">
                The bill is saved in the CRM with a new bill number, due in 15 days. The cleaned PDF is not
                uploaded anywhere: download it above if you need it. The partner is not emailed.
              </p>

              {syncDuplicateOf && (
                <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  This AWS invoice was already billed to this partner as <strong className="font-mono">{syncDuplicateOf}</strong>.
                  <button
                    type="button"
                    disabled={isSyncingPartner}
                    onClick={() => void handleSaveToPartnerBilling(true)}
                    className="crm-btn-secondary mt-2 h-8"
                  >
                    Create anyway
                  </button>
                </div>
              )}
            </div>
            <div className="crm-modal-footer">
              <button
                type="button"
                disabled={isSyncingPartner}
                onClick={() => setShowSyncModal(false)}
                className="crm-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSyncingPartner || !selectedPartnerId}
                onClick={() => void handleSaveToPartnerBilling()}
                className="crm-btn-primary"
              >
                {isSyncingPartner ? 'Creating...' : 'Create bill'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AwsInvoiceCleanerPage;
