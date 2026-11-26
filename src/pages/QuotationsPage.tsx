import React, { useState, useEffect, useMemo } from 'react';
import {
  FileText,
  Plus,
  MagnifyingGlass,
  Funnel,
  CheckCircle,
  WarningCircle,
  Clock,
  ArrowSquareOut,
  Copy,
  Eye,
  Check,
  X,
  Sliders,
  ShieldCheck,
  Buildings,
  GraduationCap,
  Cloud,
  ChatText,
  CurrencyCircleDollar,
  Receipt,
  Printer,
  CircleNotch,
} from '@phosphor-icons/react';
import { crmStore } from '../lib/crmStore';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { formatNpr, formatShortDate, formatDateTime } from '../lib/formatters';
import {
  BusinessLine,
  BUSINESS_LINE_LABELS,
  PriceSettings,
  Quotation,
  QuotationStatus,
  UserRole,
} from '../types/crm';
import { CreateQuoteModal } from '../components/quotes/CreateQuoteModal';

export const QuotationsPage: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();

  const isAdmin = profile?.role === UserRole.ADMIN;

  const [loading, setLoading] = useState(true);
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [priceSettings, setPriceSettings] = useState<PriceSettings | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [selectedBusinessLine, setSelectedBusinessLine] = useState<string>('all');

  // Modals & Drawers
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [selectedQuoteForDetail, setSelectedQuoteForDetail] = useState<Quotation | null>(null);

  // Price Settings Edit State
  const [editDistributorDiscount, setEditDistributorDiscount] = useState<number>(8);
  const [editRemittanceFx, setEditRemittanceFx] = useState<number>(15);
  const [editMinMargin, setEditMinMargin] = useState<number>(10);
  const [editDiscountLimit, setEditDiscountLimit] = useState<number>(10);
  const [editAutoSendCeiling, setEditAutoSendCeiling] = useState<number>(500000);
  const [editNrbRate, setEditNrbRate] = useState<number>(136.5);
  const [editTermsText, setEditTermsText] = useState<string>('');
  const [savingSettings, setSavingSettings] = useState(false);

  const fetchQuotes = async () => {
    try {
      setLoading(true);
      const [list, settings] = await Promise.all([crmStore.getQuotations(), crmStore.getPriceSettings()]);
      setQuotations(list);
      setPriceSettings(settings);
      if (settings) {
        setEditDistributorDiscount(settings.distributor_discount_pct);
        setEditRemittanceFx(settings.remittance_fx_pct);
        setEditMinMargin(settings.minimum_margin_pct);
        setEditDiscountLimit(settings.discount_limit_pct);
        setEditAutoSendCeiling(settings.auto_send_ceiling_npr);
        setEditNrbRate(settings.nrb_selling_rate);
        setEditTermsText(settings.quote_terms_text);
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to fetch quotations', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchQuotes();
  }, []);

  // Filtered quotations
  const filteredQuotations = useMemo(() => {
    return quotations.filter((q) => {
      const qNum = q.number?.toLowerCase() || '';
      const clientName = q.client_name?.toLowerCase() || '';
      const compName = q.company_name?.toLowerCase() || '';
      const search = searchQuery.toLowerCase().trim();

      const matchesSearch = !search || qNum.includes(search) || clientName.includes(search) || compName.includes(search);
      const matchesStatus = selectedStatus === 'all' || q.status === selectedStatus;
      const matchesLine = selectedBusinessLine === 'all' || q.business_line === selectedBusinessLine;

      return matchesSearch && matchesStatus && matchesLine;
    });
  }, [quotations, searchQuery, selectedStatus, selectedBusinessLine]);

  // Summary Metrics
  const metrics = useMemo(() => {
    const totalQuoted = quotations.reduce((acc, q) => acc + (q.total || 0), 0);
    const acceptedQuotes = quotations.filter((q) => q.status === 'accepted');
    const acceptedTotal = acceptedQuotes.reduce((acc, q) => acc + (q.total || 0), 0);
    const awaitingApproval = quotations.filter((q) => q.status === 'awaiting_approval');
    const awaitingTotal = awaitingApproval.reduce((acc, q) => acc + (q.total || 0), 0);

    const winRate = quotations.length > 0 ? Math.round((acceptedQuotes.length / quotations.length) * 100) : 0;

    return {
      totalQuoted,
      acceptedTotal,
      acceptedCount: acceptedQuotes.length,
      winRate,
      awaitingCount: awaitingApproval.length,
      awaitingTotal,
    };
  }, [quotations]);

  const handleCopyLink = (token: string) => {
    const url = `${window.location.origin}/quote/${token}`;
    navigator.clipboard.writeText(url);
    showToast('Customer quote link copied to clipboard!', 'success');
  };

  const handleApproveQuote = async (quoteId: string) => {
    try {
      await crmStore.approveQuotation(quoteId, 'Approved by MD');
      showToast('Quotation approved and released for customer sending.', 'success');
      fetchQuotes();
      if (selectedQuoteForDetail?.id === quoteId) {
        setSelectedQuoteForDetail(null);
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to approve quotation', 'error');
    }
  };

  const handleRejectQuote = async (quoteId: string) => {
    const reason = prompt('Please provide a reason for rejecting this quote:') || 'Pricing / terms revision required.';
    try {
      await crmStore.rejectQuotation(quoteId, reason);
      showToast('Quotation rejected and flagged for salesperson revision.', 'info');
      fetchQuotes();
      if (selectedQuoteForDetail?.id === quoteId) {
        setSelectedQuoteForDetail(null);
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to reject quotation', 'error');
    }
  };

  const handleDuplicateVersion = async (quoteId: string) => {
    try {
      const revised = await crmStore.duplicateQuotationAsNewVersion(quoteId);
      showToast(`Created revised draft ${revised.number} (v${revised.version})`, 'success');
      fetchQuotes();
      setSelectedQuoteForDetail(revised);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to duplicate quotation', 'error');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const updated = await crmStore.updatePriceSettings({
        distributor_discount_pct: Number(editDistributorDiscount),
        remittance_fx_pct: Number(editRemittanceFx),
        minimum_margin_pct: Number(editMinMargin),
        discount_limit_pct: Number(editDiscountLimit),
        auto_send_ceiling_npr: Number(editAutoSendCeiling),
        nrb_selling_rate: Number(editNrbRate),
        quote_terms_text: editTermsText,
      });
      setPriceSettings(updated);
      setShowSettingsModal(false);
      showToast('Pricing engine guardrails and NRB FX rate updated!', 'success');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to update settings', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const getStatusBadge = (status: QuotationStatus) => {
    switch (status) {
      case 'accepted':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 border border-emerald-200">
            <CheckCircle weight="fill" size={12} /> Accepted
          </span>
        );
      case 'sent':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700 border border-blue-200">
            <Clock weight="bold" size={12} /> Sent
          </span>
        );
      case 'awaiting_approval':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 border border-amber-200">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-ping" />
            Awaiting Approval
          </span>
        );
      case 'rejected':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700 border border-rose-200">
            <X weight="bold" size={12} /> Rejected
          </span>
        );
      case 'expired':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 border border-slate-200">
            Expired
          </span>
        );
      case 'superseded':
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-500 border border-slate-200">
            Superseded
          </span>
        );
      case 'draft':
      default:
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
            Draft
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            <span>Quotations & Pricing Engine</span>
            <span className="rounded-lg bg-blue-100 px-2 py-0.5 text-xs font-semibold text-[#17466E]">
              DS-QT-2083
            </span>
          </h1>
          <p className="text-xs text-slate-700 mt-1">
            Automated pricing formula, floor guardrails, discount ladder & customer digital acceptance.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isAdmin && (
            <button
              onClick={() => setShowSettingsModal(true)}
              className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors shadow-2xs"
            >
              <Sliders weight="bold" size={14} />
              <span>Pricing Parameters</span>
            </button>
          )}

          <button
            onClick={() => setShowCreateModal(true)}
            className="flex items-center gap-1.5 rounded-xl bg-[#17466E] hover:bg-[#0f2e4a] px-4 py-2 text-xs font-semibold text-white shadow-sm transition-all"
          >
            <Plus weight="bold" size={14} />
            <span>Create Quotation</span>
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between text-slate-500 mb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider">Total Quoted</span>
            <Receipt weight="duotone" className="h-5 w-5 text-blue-600" />
          </div>
          <div className="text-lg font-bold text-slate-900 font-mono">{formatNpr(metrics.totalQuoted)}</div>
          <span className="text-[11px] text-slate-700">{quotations.length} total proposals</span>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between text-slate-500 mb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider">Won & Accepted</span>
            <CheckCircle weight="duotone" className="h-5 w-5 text-emerald-600" />
          </div>
          <div className="text-lg font-bold text-emerald-700 font-mono">{formatNpr(metrics.acceptedTotal)}</div>
          <span className="text-[11px] text-slate-700">
            {metrics.acceptedCount} deals ({metrics.winRate}% win rate)
          </span>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between text-slate-500 mb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider">Awaiting MD Approval</span>
            <WarningCircle weight="duotone" className="h-5 w-5 text-amber-500" />
          </div>
          <div className="text-lg font-bold text-amber-800 font-mono">{metrics.awaitingCount}</div>
          <span className="text-[11px] text-slate-700 font-mono">{formatNpr(metrics.awaitingTotal)} pending</span>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between text-slate-500 mb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider">Active NRB Rate</span>
            <CurrencyCircleDollar weight="duotone" className="h-5 w-5 text-[#2E9BD6]" />
          </div>
          <div className="text-lg font-bold text-slate-900 font-mono">
            Rs. {priceSettings?.nrb_selling_rate || 136.5}
          </div>
          <span className="text-[11px] text-slate-700">USD to NPR selling benchmark</span>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-slate-200 shadow-2xs">
        <div className="relative w-full sm:w-72">
          <MagnifyingGlass className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search quote number, client, company..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 py-1.5 text-xs focus:border-blue-500 focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {/* Business Line Filter */}
          <select
            value={selectedBusinessLine}
            onChange={(e) => setSelectedBusinessLine(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 focus:outline-none"
          >
            <option value="all">All Business Lines</option>
            <option value="digo_solution">Digo Solution (AWS & DevOps)</option>
            <option value="digo_academy">Digo Academy</option>
            <option value="hulakzen">HulakZen</option>
          </select>

          {/* Status Filter */}
          <select
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 focus:outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="draft">Draft</option>
            <option value="awaiting_approval">Awaiting Approval</option>
            <option value="sent">Sent</option>
            <option value="accepted">Accepted</option>
            <option value="rejected">Rejected</option>
            <option value="expired">Expired</option>
          </select>
        </div>
      </div>

      {/* Quotations Table */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-2xs">
        {loading ? (
          <div className="p-12 text-center text-slate-500 flex flex-col items-center justify-center">
            <CircleNotch className="h-8 w-8 animate-spin text-[#17466E] mb-2" />
            <span className="text-xs font-semibold">Loading quotations...</span>
          </div>
        ) : filteredQuotations.length === 0 ? (
          <div className="p-12 text-center text-slate-500">
            <FileText className="mx-auto h-10 w-10 text-slate-300 mb-2" />
            <p className="text-sm font-semibold text-slate-700">No quotations found</p>
            <p className="text-xs text-slate-700 mt-1">
              Create your first branded quotation or adjust your filter criteria.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-semibold uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="px-4 py-3">Quote Ref</th>
                  <th className="px-4 py-3">Client & Company</th>
                  <th className="px-3 py-3">Business Line</th>
                  <th className="px-4 py-3">Issued / Valid</th>
                  <th className="px-4 py-3 text-right">Amount (NPR)</th>
                  <th className="px-3 py-3 text-center">Status</th>
                  <th className="px-4 py-3">Guardrail Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredQuotations.map((quote) => {
                  return (
                    <tr key={quote.id} className="hover:bg-slate-50/80 transition-colors">
                      {/* Quote Ref */}
                      <td className="px-4 py-3.5">
                        <button
                          onClick={() => setSelectedQuoteForDetail(quote)}
                          className="font-mono font-bold text-[#17466E] hover:underline flex items-center gap-1 text-left"
                        >
                          <span>{quote.number}</span>
                          <span className="rounded bg-slate-100 px-1 py-0.2 text-[10px] text-slate-600 font-medium">
                            v{quote.version}
                          </span>
                        </button>
                      </td>

                      {/* Client & Company */}
                      <td className="px-4 py-3.5">
                        <span className="font-semibold text-slate-900 block truncate max-w-[180px]">
                          {quote.company_name || quote.client_name}
                        </span>
                        <span className="text-[11px] text-slate-500 block truncate max-w-[180px]">
                          {quote.client_name}
                        </span>
                      </td>

                      {/* Business Line */}
                      <td className="px-3 py-3.5">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700">
                          {BUSINESS_LINE_LABELS[quote.business_line] || quote.business_line}
                        </span>
                      </td>

                      {/* Dates */}
                      <td className="px-4 py-3.5 text-slate-600">
                        <span className="block font-medium">{formatShortDate(quote.created_at)}</span>
                        <span className="text-[11px] text-slate-700 block">Valid: {formatShortDate(quote.valid_until)}</span>
                      </td>

                      {/* Amount NPR */}
                      <td className="px-4 py-3.5 text-right font-mono">
                        <span className="font-bold text-slate-900 block">{formatNpr(quote.total)}</span>
                        <span className="text-[10px] text-slate-700 block">Inc. 13% VAT</span>
                      </td>

                      {/* Status */}
                      <td className="px-3 py-3.5 text-center">{getStatusBadge(quote.status)}</td>

                      {/* Guardrails Status */}
                      <td className="px-4 py-3.5">
                        {quote.is_below_floor ? (
                          <span className="text-[11px] font-semibold text-rose-600 flex items-center gap-1">
                            <WarningCircle size={13} weight="fill" /> Below Cost Floor
                          </span>
                        ) : quote.requires_approval ? (
                          <span className="text-[11px] font-semibold text-amber-700 flex items-center gap-1">
                            <WarningCircle size={13} weight="fill" /> Approval Required
                          </span>
                        ) : (
                          <span className="text-[11px] font-medium text-emerald-700 flex items-center gap-1">
                            <CheckCircle size={13} weight="fill" /> Floor & Margin OK
                          </span>
                        )}

                        {/* Admin Cost and Margin Insight */}
                        {isAdmin && quote.margin !== undefined && quote.cost > 0 && (
                          <span className="text-[10px] font-mono text-slate-500 block mt-0.5">
                            Margin: {formatNpr(quote.margin)} ({quote.margin_pct}%)
                          </span>
                        )}
                      </td>

                      {/* Quick Actions */}
                      <td className="px-4 py-3.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* Copy Public Link */}
                          <button
                            onClick={() => handleCopyLink(quote.public_link_token)}
                            title="Copy Public Customer Link"
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
                          >
                            <Copy size={15} />
                          </button>

                          {/* Open in new tab */}
                          <a
                            href={`/quote/${quote.public_link_token}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Open Customer Portal Page"
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-blue-600 transition-colors"
                          >
                            <ArrowSquareOut size={15} />
                          </a>

                          {/* Detail Preview */}
                          <button
                            onClick={() => setSelectedQuoteForDetail(quote)}
                            title="View Quote Details"
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
                          >
                            <Eye size={15} />
                          </button>

                          {/* Admin Approve/Reject buttons for Awaiting Approval */}
                          {isAdmin && quote.status === 'awaiting_approval' && (
                            <>
                              <button
                                onClick={() => handleApproveQuote(quote.id)}
                                title="Approve & Send Quote"
                                className="rounded-lg bg-emerald-600 p-1.5 text-white hover:bg-emerald-700 transition-colors shadow-2xs"
                              >
                                <Check size={14} weight="bold" />
                              </button>
                              <button
                                onClick={() => handleRejectQuote(quote.id)}
                                title="Reject Quote"
                                className="rounded-lg bg-rose-600 p-1.5 text-white hover:bg-rose-700 transition-colors shadow-2xs"
                              >
                                <X size={14} weight="bold" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Quote Detail Drawer / Modal */}
      {selectedQuoteForDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="relative w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#17466E] text-white">
                  <FileText size={20} weight="bold" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {selectedQuoteForDetail.number} (v{selectedQuoteForDetail.version})
                  </h3>
                  <span className="text-xs text-slate-500">
                    {selectedQuoteForDetail.company_name || selectedQuoteForDetail.client_name}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleCopyLink(selectedQuoteForDetail.public_link_token)}
                  className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Copy size={13} /> Copy Link
                </button>
                <a
                  href={`/quote/${selectedQuoteForDetail.public_link_token}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1 rounded-lg bg-[#17466E] px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-900"
                >
                  <ArrowSquareOut size={13} /> Open
                </a>
                <button
                  onClick={() => setSelectedQuoteForDetail(null)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
                >
                  <X size={18} weight="bold" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs">
              {/* Status and Summary Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <span className="text-[10px] text-slate-500 uppercase font-bold block">Status</span>
                  <div className="mt-1">{getStatusBadge(selectedQuoteForDetail.status)}</div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <span className="text-[10px] text-slate-500 uppercase font-bold block">Grand Total</span>
                  <span className="font-mono font-bold text-slate-900 text-sm block mt-0.5">
                    {formatNpr(selectedQuoteForDetail.total)}
                  </span>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <span className="text-[10px] text-slate-500 uppercase font-bold block">Validity Date</span>
                  <span className="font-medium text-slate-900 block mt-0.5">
                    {formatShortDate(selectedQuoteForDetail.valid_until)}
                  </span>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <span className="text-[10px] text-slate-500 uppercase font-bold block">Business Line</span>
                  <span className="font-medium text-slate-900 block mt-0.5">
                    {BUSINESS_LINE_LABELS[selectedQuoteForDetail.business_line]}
                  </span>
                </div>
              </div>

              {/* Guardrails Alert Box */}
              {selectedQuoteForDetail.requires_approval && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 space-y-1">
                  <span className="font-bold text-amber-900 flex items-center gap-1.5">
                    <WarningCircle size={15} weight="fill" className="text-amber-600" />
                    Approval Triggered by CRM Guardrails:
                  </span>
                  <ul className="list-disc pl-5 text-amber-800 space-y-0.5">
                    {selectedQuoteForDetail.approval_reasons.map((r, i) => (
                      <li key={i}>
                        {r === 'below_floor' && 'Quoted below minimum cost floor.'}
                        {r === 'discount_over_limit' && 'Discount exceeds 10% representative discretion limit.'}
                        {r === 'total_over_ceiling' && 'Quotation exceeds auto-send threshold of NPR 5,00,000.'}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Line Items Table */}
              <div>
                <span className="font-bold uppercase tracking-wider text-slate-700 block mb-2">Scope & Items</span>
                <div className="rounded-xl border border-slate-200 overflow-hidden">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 text-[10px] text-slate-500 uppercase border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2">Item</th>
                        <th className="px-2 py-2 text-center">Qty</th>
                        <th className="px-3 py-2 text-right">Unit Rate</th>
                        <th className="px-3 py-2 text-right">Subtotal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedQuoteForDetail.items?.map((it) => (
                        <tr key={it.id}>
                          <td className="px-3 py-2">
                            <span className="font-semibold text-slate-900 block">{it.product_name}</span>
                            <span className="text-[10px] text-slate-500">{it.description}</span>
                          </td>
                          <td className="px-2 py-2 text-center font-mono">{it.qty}</td>
                          <td className="px-3 py-2 text-right font-mono text-slate-600">{formatNpr(it.unit_price)}</td>
                          <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                            {formatNpr(it.subtotal)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Commercials Summary */}
              <div className="border-t border-slate-200 pt-3 space-y-1.5 text-xs text-slate-600">
                <div className="flex justify-between">
                  <span>Gross Subtotal:</span>
                  <span className="font-mono">{formatNpr(selectedQuoteForDetail.subtotal)}</span>
                </div>
                {selectedQuoteForDetail.discount_amount > 0 && (
                  <div className="flex justify-between text-rose-600 font-medium">
                    <span>Discount ({selectedQuoteForDetail.discount_pct}%):</span>
                    <span className="font-mono">-{formatNpr(selectedQuoteForDetail.discount_amount)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Nepal VAT (13%):</span>
                  <span className="font-mono">{formatNpr(selectedQuoteForDetail.vat_amount)}</span>
                </div>
                <div className="flex justify-between text-sm font-bold text-[#17466E] border-t border-slate-200 pt-1.5">
                  <span>Grand Total (NPR):</span>
                  <span className="font-mono text-base">{formatNpr(selectedQuoteForDetail.total)}</span>
                </div>
              </div>
            </div>

            {/* Footer with Quick Action Buttons */}
            <div className="border-t border-slate-200 px-6 py-3 bg-slate-50 flex items-center justify-between">
              <button
                type="button"
                onClick={() => handleDuplicateVersion(selectedQuoteForDetail.id)}
                className="text-xs font-semibold text-blue-600 hover:text-blue-800"
              >
                + Duplicate as Revised Version
              </button>

              <div className="flex items-center gap-2">
                {isAdmin && selectedQuoteForDetail.status === 'awaiting_approval' && (
                  <>
                    <button
                      onClick={() => handleRejectQuote(selectedQuoteForDetail.id)}
                      className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                    >
                      Reject
                    </button>
                    <button
                      onClick={() => handleApproveQuote(selectedQuoteForDetail.id)}
                      className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      Approve Quote
                    </button>
                  </>
                )}
                <button
                  onClick={() => setSelectedQuoteForDetail(null)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin Pricing Settings Modal */}
      {showSettingsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto">
          <div className="relative w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50">
              <div className="flex items-center gap-2.5">
                <Sliders weight="bold" size={20} className="text-[#17466E]" />
                <h3 className="text-base font-bold text-slate-900">Quotation Pricing Guardrails & Parameters</h3>
              </div>
              <button
                onClick={() => setShowSettingsModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X size={18} weight="bold" />
              </button>
            </div>

            <form onSubmit={handleSaveSettings} className="p-6 space-y-4 text-xs">
              <div className="rounded-xl bg-blue-50/70 p-3 border border-blue-200 text-blue-900 space-y-1">
                <span className="font-bold block">AWS Resale Price Formula:</span>
                <span className="font-mono text-[11px] block">
                  Price = AWS List (USD) × (1 - d) × (1 + r) × (1 + m) × NRB Selling Rate + 13% VAT
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    Distributor Discount (d %)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={editDistributorDiscount}
                    onChange={(e) => setEditDistributorDiscount(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 bg-white font-mono"
                    required
                  />
                  <span className="text-[10px] text-slate-700">MD default: 8%</span>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    Remittance & FX Cost (r %)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={editRemittanceFx}
                    onChange={(e) => setEditRemittanceFx(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 bg-white font-mono"
                    required
                  />
                  <span className="text-[10px] text-slate-700">MD default: 15%</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    Minimum Floor Margin (m %)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={editMinMargin}
                    onChange={(e) => setEditMinMargin(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 bg-white font-mono"
                    required
                  />
                  <span className="text-[10px] text-slate-700">MD default: 10%</span>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    NRB Selling Rate (USD/NPR)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={editNrbRate}
                    onChange={(e) => setEditNrbRate(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 bg-white font-mono"
                    required
                  />
                  <span className="text-[10px] text-slate-700">Nepal Rastra Bank rate</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    Discount Ladder Limit (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={editDiscountLimit}
                    onChange={(e) => setEditDiscountLimit(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 bg-white font-mono"
                    required
                  />
                  <span className="text-[10px] text-slate-700">Above this requires MD approval</span>
                </div>

                <div>
                  <label className="font-semibold text-slate-700 block mb-1">
                    Auto-Send Ceiling (NPR)
                  </label>
                  <input
                    type="number"
                    min="10000"
                    step="10000"
                    value={editAutoSendCeiling}
                    onChange={(e) => setEditAutoSendCeiling(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 bg-white font-mono"
                    required
                  />
                  <span className="text-[10px] text-slate-700">Default: NPR 5,00,000</span>
                </div>
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  Default Terms & Conditions Text
                </label>
                <textarea
                  rows={4}
                  value={editTermsText}
                  onChange={(e) => setEditTermsText(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 p-2.5 font-mono text-[11px] bg-white"
                  required
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowSettingsModal(false)}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="flex items-center gap-1.5 rounded-xl bg-[#17466E] px-4 py-2 text-white font-semibold hover:bg-blue-900 disabled:opacity-50"
                >
                  {savingSettings && <CircleNotch className="h-4 w-4 animate-spin" />}
                  <span>Save Parameters</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Quote Modal */}
      <CreateQuoteModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onCreated={() => {
          fetchQuotes();
        }}
      />
    </div>
  );
};
