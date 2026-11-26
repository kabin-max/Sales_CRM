import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  FileText,
  CheckCircle,
  Clock,
  Printer,
  ShieldCheck,
  BuildingOffice,
  Warning,
  CircleNotch,
  ChatText,
  ArrowSquareOut,
  Info,
  Calendar,
  CurrencyDollar,
  Envelope,
  Phone,
} from '@phosphor-icons/react';
import { crmStore } from '../lib/crmStore';
import { formatNpr, formatShortDate, formatDateTime } from '../lib/formatters';
import { PriceSettings, Quotation, QuotationItem, QuoteEvent } from '../types/crm';

export const PublicQuoteAcceptancePage: React.FC = () => {
  const { token } = useParams<{ token: string }>();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [quotation, setQuotation] = useState<Quotation | null>(null);
  const [items, setItems] = useState<QuotationItem[]>([]);
  const [settings, setSettings] = useState<PriceSettings | null>(null);
  const [events, setEvents] = useState<QuoteEvent[]>([]);

  // Acceptance form state
  const [signatoryName, setSignatoryName] = useState('');
  const [signatoryTitle, setSignatoryTitle] = useState('');
  const [confirmedTerms, setConfirmedTerms] = useState(false);
  const [submittingAcceptance, setSubmittingAcceptance] = useState(false);
  const [acceptSuccess, setAcceptSuccess] = useState(false);

  // Request change state
  const [showChangeModal, setShowChangeModal] = useState(false);
  const [changeReason, setChangeReason] = useState('');
  const [submittingChange, setSubmittingChange] = useState(false);
  const [changeRequestedSuccess, setChangeRequestedSuccess] = useState(false);

  useEffect(() => {
    if (!token) {
      setError('Quotation token is missing.');
      setLoading(false);
      return;
    }

    crmStore
      .getQuotationByToken(token)
      .then((data) => {
        if (!data) {
          setError('Quotation not found. The link may have expired or is invalid.');
        } else {
          setQuotation(data.quotation);
          setItems(data.items);
          setSettings(data.settings);
          setEvents(data.events);
          if (data.quotation.client_name) {
            setSignatoryName(data.quotation.client_name);
          }
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to retrieve quotation');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [token]);

  const handleAccept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !quotation) return;
    if (!signatoryName.trim()) {
      alert('Please enter your full legal name as authorized signatory.');
      return;
    }
    if (!confirmedTerms) {
      alert('Please confirm that you accept the terms and conditions.');
      return;
    }

    setSubmittingAcceptance(true);
    try {
      const res = await crmStore.acceptQuotationByToken(token, {
        acceptedByName: signatoryName.trim(),
        signatoryTitle: signatoryTitle.trim() || 'Authorized Representative',
      });
      setQuotation(res.quotation);
      setAcceptSuccess(true);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to record acceptance.');
    } finally {
      setSubmittingAcceptance(false);
    }
  };

  const handleRequestChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !changeReason.trim()) return;

    setSubmittingChange(true);
    try {
      await crmStore.requestQuotationChangesByToken(token, changeReason.trim());
      setChangeRequestedSuccess(true);
      setShowChangeModal(false);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Failed to submit revision request.');
    } finally {
      setSubmittingChange(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <CircleNotch weight="bold" className="h-10 w-10 text-[#17466E] animate-spin mb-4" />
        <p className="text-sm font-semibold text-slate-700">Loading verified Digo quotation...</p>
      </div>
    );
  }

  if (error || !quotation) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl bg-white p-8 border border-slate-200 text-center shadow-lg">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 mb-4">
            <Warning weight="duotone" className="h-7 w-7" />
          </div>
          <h1 className="text-lg font-bold text-slate-900 mb-2">Quotation Unavailable</h1>
          <p className="text-sm text-slate-600 mb-6">{error || 'This quotation could not be loaded.'}</p>
          <div className="text-xs text-slate-700 border-t border-slate-100 pt-4">
            If you believe this is in error, contact Digo Solution at{' '}
            <a href="mailto:contact@digosolution.com" className="text-blue-600 font-medium underline">
              contact@digosolution.com
            </a>
          </div>
        </div>
      </div>
    );
  }

  const isAccepted = quotation.status === 'accepted' || acceptSuccess;
  const isExpired = quotation.status === 'expired';
  const isSuperseded = quotation.status === 'superseded';
  const canAccept = quotation.status === 'sent' && !isAccepted && !isExpired && !isSuperseded;

  return (
    <div className="min-h-screen bg-slate-100/70 py-8 px-4 sm:px-6 lg:px-8 print:bg-white print:p-0">
      {/* Top Floating Control Bar (Hidden on print) */}
      <div className="max-w-4xl mx-auto mb-6 flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs print:hidden">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#17466E] text-white">
            <BuildingOffice weight="bold" size={20} />
          </div>
          <div>
            <span className="text-xs font-bold text-slate-900 block">DIGO SOLUTION CLIENT PORTAL</span>
            <span className="text-[11px] text-slate-700">Official Commercial Proposal & Acceptance</span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handlePrint}
            className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors shadow-2xs"
          >
            <Printer weight="bold" size={14} />
            <span>Print / Save PDF</span>
          </button>

          {canAccept && (
            <a
              href="#acceptanceSection"
              className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors shadow-2xs"
            >
              <CheckCircle weight="bold" size={14} />
              <span>Review & Accept</span>
            </a>
          )}
        </div>
      </div>

      {/* Main Quotation Document Sheet */}
      <div className="max-w-4xl mx-auto bg-white rounded-3xl border border-slate-200 shadow-xl overflow-hidden print:shadow-none print:border-none print:rounded-none">
        {/* Status Notification Banner (if Accepted, Expired, Superseded) */}
        {isAccepted && (
          <div className="bg-emerald-600 px-6 py-3 text-white flex items-center justify-between text-xs font-medium print:bg-emerald-700">
            <div className="flex items-center gap-2">
              <CheckCircle weight="fill" size={18} />
              <span>
                QUOTATION ACCEPTED ON {formatDateTime(quotation.accepted_at)} BY{' '}
                <strong className="uppercase">{quotation.accepted_by_name}</strong>{' '}
                {quotation.signatory_title && `(${quotation.signatory_title})`}
              </span>
            </div>
            <span className="text-[10px] font-mono tracking-wider opacity-90">DIGITALLY VERIFIED</span>
          </div>
        )}

        {isExpired && (
          <div className="bg-rose-600 px-6 py-3 text-white flex items-center gap-2 text-xs font-medium">
            <Clock weight="fill" size={18} />
            <span>THIS QUOTATION EXPIRED ON {formatShortDate(quotation.valid_until)}. PLEASE REQUEST AN UPDATED QUOTE.</span>
          </div>
        )}

        {isSuperseded && (
          <div className="bg-amber-600 px-6 py-3 text-white flex items-center gap-2 text-xs font-medium">
            <Warning weight="fill" size={18} />
            <span>THIS QUOTATION VERSION (v{quotation.version}) HAS BEEN SUPERSEDED BY A REVISED PROPOSAL.</span>
          </div>
        )}

        {changeRequestedSuccess && (
          <div className="bg-blue-600 px-6 py-3 text-white flex items-center gap-2 text-xs font-medium">
            <ChatText weight="fill" size={18} />
            <span>REVISION REQUEST RECEIVED: Our technical sales team has been notified and will provide an updated quotation shortly.</span>
          </div>
        )}

        <div className="p-8 sm:p-12 space-y-8">
          {/* Header Section: Logo, Digo Colors, Company & Tax Details */}
          <div className="flex flex-col sm:flex-row justify-between items-start gap-6 border-b border-slate-200 pb-8">
            <div>
              {/* Brand Logo & Name */}
              <div className="flex items-center gap-3 mb-2">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#17466E] text-white shadow-md">
                  <BuildingOffice weight="bold" size={26} />
                </div>
                <div>
                  <h1 className="text-2xl font-black tracking-tight text-[#17466E]">
                    DIGO <span className="text-[#2E9BD6]">SOLUTION</span>
                  </h1>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#EB3E2A]">
                    Pvt. Ltd. · AWS Advanced Tier Partner
                  </span>
                </div>
              </div>
              <div className="text-xs text-slate-500 space-y-0.5">
                <p>Tinkune / New Baneshwor, Kathmandu, Nepal</p>
                <p>
                  <strong>PAN / VAT No:</strong> 609823411
                </p>
                <p>
                  <strong>Email:</strong> contact@digosolution.com | <strong>Web:</strong> digosolution.com
                </p>
              </div>
            </div>

            {/* Quotation Metadata Card */}
            <div className="w-full sm:w-auto sm:text-right space-y-1">
              <span className="inline-block rounded-lg bg-blue-50 px-3 py-1 text-xs font-bold font-mono text-[#17466E]">
                {quotation.number} (v{quotation.version})
              </span>
              <div className="text-xs text-slate-600 space-y-1 pt-1">
                <div>
                  <span className="text-slate-400">Date Issued: </span>
                  <span className="font-medium text-slate-900">{formatShortDate(quotation.created_at)}</span>
                </div>
                <div>
                  <span className="text-slate-400">Valid Until: </span>
                  <span className="font-medium text-rose-700">{formatShortDate(quotation.valid_until)}</span>
                </div>
                <div>
                  <span className="text-slate-400">Currency: </span>
                  <span className="font-semibold text-slate-900">Nepalese Rupee (NPR)</span>
                </div>
              </div>
            </div>
          </div>

          {/* Client Recipient Information */}
          <div className="rounded-2xl bg-slate-50 p-6 border border-slate-200/80 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
                Quotation Prepared For
              </span>
              <h2 className="text-base font-bold text-slate-900">{quotation.company_name || quotation.client_name}</h2>
              <p className="text-slate-700 font-medium mt-0.5">{quotation.client_name}</p>
              {quotation.client_email && (
                <p className="text-slate-500 flex items-center gap-1.5 mt-1">
                  <Envelope size={13} className="text-slate-400" />
                  {quotation.client_email}
                </p>
              )}
              {quotation.client_phone && (
                <p className="text-slate-500 flex items-center gap-1.5 mt-0.5">
                  <Phone size={13} className="text-slate-400" />
                  {quotation.client_phone}
                </p>
              )}
            </div>

            <div className="md:border-l md:border-slate-200 md:pl-6 space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
                Commercial Reference
              </span>
              {quotation.deal_title && (
                <div>
                  <span className="text-slate-500">Project / Scope: </span>
                  <span className="font-medium text-slate-800">{quotation.deal_title}</span>
                </div>
              )}
              {quotation.client_pan && (
                <div>
                  <span className="text-slate-500">Client PAN No: </span>
                  <span className="font-mono font-medium text-slate-800">{quotation.client_pan}</span>
                </div>
              )}
              <div>
                <span className="text-slate-500">Exchange Reference: </span>
                <span className="font-mono text-slate-700">1 USD = NPR {quotation.fx_rate} (NRB Rate)</span>
              </div>
            </div>
          </div>

          {/* Line Items Table */}
          <div className="space-y-2">
            <span className="text-xs font-bold uppercase tracking-wider text-[#17466E] block">
              Bill of Materials & Scope of Services
            </span>
            <div className="overflow-x-auto rounded-2xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#17466E] text-white uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="px-4 py-3">#</th>
                    <th className="px-4 py-3">Description & Specifications</th>
                    <th className="px-3 py-3 text-center">Unit</th>
                    <th className="px-3 py-3 text-center">Qty</th>
                    <th className="px-4 py-3 text-right">Unit Rate (NPR)</th>
                    <th className="px-3 py-3 text-center">Disc %</th>
                    <th className="px-4 py-3 text-right">Total (NPR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((item, idx) => (
                    <tr key={item.id} className="hover:bg-slate-50/50">
                      <td className="px-4 py-3 text-slate-400 font-mono">{idx + 1}</td>
                      <td className="px-4 py-3">
                        <span className="font-bold text-slate-900 block">{item.product_name}</span>
                        <span className="text-slate-500 text-[11px] block mt-0.5 whitespace-pre-line">
                          {item.description}
                        </span>
                        {item.is_aws_line && item.aws_specs && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            <span className="rounded bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                              AWS {item.aws_specs.service}
                            </span>
                            <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-mono text-slate-600">
                              {item.aws_specs.instance_type}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-center text-slate-600 capitalize">{item.unit}</td>
                      <td className="px-3 py-3 text-center font-mono font-semibold text-slate-800">{item.qty}</td>
                      <td className="px-4 py-3 text-right font-mono text-slate-700">
                        {formatNpr(item.unit_price)}
                      </td>
                      <td className="px-3 py-3 text-center font-mono text-slate-500">
                        {item.discount_pct > 0 ? `${item.discount_pct}%` : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-slate-900">
                        {formatNpr(item.subtotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Totals & Bank Details Section */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-start pt-4 border-t border-slate-200">
            {/* Left: Official Bank Remittance Info */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 space-y-2 text-xs">
              <div className="flex items-center gap-2 text-[#17466E] font-bold">
                <ShieldCheck weight="fill" size={16} className="text-[#2E9BD6]" />
                <span className="uppercase tracking-wider text-[11px]">Official Remittance Bank Details</span>
              </div>
              <div className="space-y-1 text-slate-600">
                <p>
                  <strong>Bank:</strong> Nabil Bank Limited
                </p>
                <p>
                  <strong>Account Name:</strong> DIGO SOLUTION PVT. LTD.
                </p>
                <p>
                  <strong>Account Number:</strong> 01901017500982
                </p>
                <p>
                  <strong>Branch:</strong> New Baneshwor, Kathmandu
                </p>
                <p>
                  <strong>SWIFT Code:</strong> NARBNPKX
                </p>
              </div>
              <p className="text-[11px] text-slate-700 pt-2 border-t border-slate-200">
                Please reference quotation number <strong>{quotation.number}</strong> during transfer.
              </p>
            </div>

            {/* Right: Commercial Financial Breakdown */}
            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 text-slate-600">
                <span>Subtotal Amount:</span>
                <span className="font-mono font-semibold text-slate-800">{formatNpr(quotation.subtotal)}</span>
              </div>
              {quotation.discount_amount > 0 && (
                <div className="flex justify-between py-1 text-rose-600 font-medium">
                  <span>Discount ({quotation.discount_pct}%):</span>
                  <span className="font-mono">-{formatNpr(quotation.discount_amount)}</span>
                </div>
              )}
              <div className="flex justify-between py-1 text-slate-600">
                <span>Nepal Value Added Tax (13% VAT):</span>
                <span className="font-mono font-semibold text-slate-800">{formatNpr(quotation.vat_amount)}</span>
              </div>
              <div className="flex justify-between py-3 border-t-2 border-slate-900 text-sm font-bold text-slate-900">
                <span className="text-[#17466E]">Grand Total (NPR):</span>
                <span className="font-mono text-lg text-[#17466E]">{formatNpr(quotation.total)}</span>
              </div>
              {quotation.currency === 'NPR' && quotation.fx_rate > 0 && (
                <div className="text-right text-[11px] text-slate-700 font-mono">
                  Approx. USD ${(quotation.total / quotation.fx_rate).toFixed(2)} (at NRB rate {quotation.fx_rate})
                </div>
              )}
            </div>
          </div>

          {/* Standard Terms & Conditions */}
          <div className="rounded-2xl bg-slate-50 p-5 border border-slate-200/80 space-y-2 text-xs text-slate-600">
            <span className="font-bold text-slate-800 uppercase tracking-wider text-[11px] block">
              Standard Terms & Conditions
            </span>
            <div className="whitespace-pre-line text-[11px] leading-relaxed text-slate-600">
              {quotation.terms_text || settings?.quote_terms_text}
            </div>
            {quotation.notes && (
              <div className="pt-2 mt-2 border-t border-slate-200 text-[11px] text-slate-700">
                <strong>Special Commercial Notes:</strong> {quotation.notes}
              </div>
            )}
          </div>

          {/* Interactive Acceptance Section (Hidden when printing) */}
          <div id="acceptanceSection" className="print:hidden border-t-2 border-slate-200 pt-8">
            {isAccepted ? (
              <div className="rounded-2xl border-2 border-emerald-300 bg-emerald-50/70 p-6 text-center space-y-3">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-600 text-white shadow-sm">
                  <CheckCircle weight="bold" size={28} />
                </div>
                <h3 className="text-base font-bold text-emerald-950">Quotation Officially Accepted</h3>
                <p className="text-xs text-emerald-800 max-w-lg mx-auto">
                  Thank you! This agreement was accepted by <strong>{quotation.accepted_by_name}</strong>{' '}
                  {quotation.signatory_title && `(${quotation.signatory_title})`} on {formatDateTime(quotation.accepted_at)}.
                  Our engineering and billing team has received the automatic handoff tasks.
                </p>
                <div className="pt-2">
                  <button
                    onClick={handlePrint}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#17466E] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#0f2e4a]"
                  >
                    <Printer weight="bold" size={14} />
                    <span>Download Signed PDF Copy</span>
                  </button>
                </div>
              </div>
            ) : canAccept ? (
              <div className="rounded-2xl border-2 border-blue-200 bg-blue-50/40 p-6 sm:p-8 space-y-6">
                <div>
                  <h3 className="text-base font-bold text-[#17466E] flex items-center gap-2">
                    <ShieldCheck weight="duotone" className="h-5 w-5 text-[#2E9BD6]" />
                    Online Commercial Approval & Digital Acceptance
                  </h3>
                  <p className="text-xs text-slate-600 mt-1">
                    Please review the line items and pricing above. By submitting your legal name and confirming the
                    checkbox below, you bind this quotation as an approved order.
                  </p>
                </div>

                <form onSubmit={handleAccept} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Authorized Signatory Full Name <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={signatoryName}
                        onChange={(e) => setSignatoryName(e.target.value)}
                        placeholder="e.g. Nabin Shrestha"
                        required
                        className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-medium bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Title / Designation <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={signatoryTitle}
                        onChange={(e) => setSignatoryTitle(e.target.value)}
                        placeholder="e.g. Chief Technology Officer / Director"
                        required
                        className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-xs font-medium bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                      />
                    </div>
                  </div>

                  <div className="flex items-start gap-3 rounded-xl bg-white p-3.5 border border-slate-200">
                    <input
                      type="checkbox"
                      id="acceptTermsCheck"
                      checked={confirmedTerms}
                      onChange={(e) => setConfirmedTerms(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 h-4 w-4"
                      required
                    />
                    <label htmlFor="acceptTermsCheck" className="text-xs text-slate-700 select-none cursor-pointer">
                      I confirm that I am authorized to accept this quotation on behalf of{' '}
                      <strong>{quotation.company_name || quotation.client_name}</strong> and agree to the scope,
                      pricing ({formatNpr(quotation.total)} inclusive of 13% VAT), and commercial terms outlined above.
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowChangeModal(true)}
                      className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                    >
                      Request Changes / Question
                    </button>

                    <button
                      type="submit"
                      disabled={submittingAcceptance || !confirmedTerms || !signatoryName.trim()}
                      className="flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 transition-all"
                    >
                      {submittingAcceptance ? (
                        <CircleNotch weight="bold" className="h-4 w-4 animate-spin" />
                      ) : (
                        <CheckCircle weight="bold" className="h-4 w-4" />
                      )}
                      <span>Accept & Digitally Sign Quotation</span>
                    </button>
                  </div>
                </form>
              </div>
            ) : null}
          </div>
        </div>

        {/* Footer info banner */}
        <div className="bg-slate-50 border-t border-slate-200 px-8 py-4 text-center text-[11px] text-slate-700">
          Digo Solution Pvt. Ltd. · Kathmandu, Nepal · Reg. No: 201948/078/079 · PAN: 609823411
        </div>
      </div>

      {/* Revision Request Modal (Hidden on print) */}
      {showChangeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4 print:hidden">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">Request Quotation Revision</h3>
            <p className="text-xs text-slate-600">
              Please specify the modifications or questions regarding the deliverables, quantities, or billing terms.
            </p>
            <textarea
              rows={4}
              value={changeReason}
              onChange={(e) => setChangeReason(e.target.value)}
              placeholder="e.g. Please modify AWS storage to 1TB and add 2 additional Academy training seats..."
              className="w-full rounded-xl border border-slate-300 p-3 text-xs focus:ring-2 focus:ring-blue-500/20 bg-slate-50"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowChangeModal(false)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingChange || !changeReason.trim()}
                onClick={handleRequestChange}
                className="flex items-center gap-1.5 rounded-lg bg-[#17466E] px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-900 disabled:opacity-50"
              >
                {submittingChange && <CircleNotch className="h-3 w-3 animate-spin" />}
                <span>Submit Revision Request</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
