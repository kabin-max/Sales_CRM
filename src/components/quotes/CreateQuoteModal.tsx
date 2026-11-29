import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  FileText,
  Plus,
  Trash,
  Calculator,
  ShieldWarning,
  CheckCircle,
  WarningCircle,
  Info,
  CircleNotch,
  Cloud,
  Buildings,
  GraduationCap,
  PaperPlaneRight,
  Sparkle,
} from '@phosphor-icons/react';
import { crmStore, calculateAwsPricing, calculateQuoteTotals } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { formatNpr } from '../../lib/formatters';
import { AiQuoteFromNotesModal } from '../ai/AiQuoteFromNotesModal';
import {
  BusinessLine,
  BUSINESS_LINE_LABELS,
  Client,
  Deal,
  PriceSettings,
  ProductItem,
  Quotation,
  UserRole,
} from '../../types/crm';

interface CreateQuoteModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (newQuote: Quotation) => void;
  initialDealId?: string;
  initialClientId?: string;
}

interface QuoteFormItem {
  id: string;
  product_id?: string;
  product_name: string;
  description: string;
  business_line: BusinessLine;
  unit: string;
  qty: number;
  unit_price: number;
  unit_cost: number;
  discount_pct: number;
  vat_applicable: boolean;
  is_aws_line: boolean;
  minimum_price: number;
  aws_specs?: {
    service?: string;
    instance_type?: string;
    region?: string;
    monthly_usage_usd?: number;
  };
}

export const CreateQuoteModal: React.FC<CreateQuoteModalProps> = ({
  isOpen,
  onClose,
  onCreated,
  initialDealId,
  initialClientId,
}) => {
  const { profile } = useAuth();
  const { showToast } = useToast();

  const isAdmin = profile?.role === UserRole.ADMIN;

  const [loading, setLoading] = useState(false);
  const [clients, setClients] = useState<Client[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [priceSettings, setPriceSettings] = useState<PriceSettings | null>(null);

  // Form State
  const [selectedClientId, setSelectedClientId] = useState<string>('');
  const [selectedDealId, setSelectedDealId] = useState<string>('');
  const [businessLine, setBusinessLine] = useState<BusinessLine>(BusinessLine.DIGO_SOLUTION);
  const [items, setItems] = useState<QuoteFormItem[]>([]);
  const [globalDiscountPct, setGlobalDiscountPct] = useState<number>(0);
  const [validityDays, setValidityDays] = useState<number>(15);
  const [notes, setNotes] = useState<string>('');
  const [autoSend, setAutoSend] = useState<boolean>(true);
  const [mdOverrideReason, setMdOverrideReason] = useState<string>('');
  const [showAiNotesModal, setShowAiNotesModal] = useState<boolean>(false);

  // AWS Helper Modal/Card State
  const [showAwsCalculator, setShowAwsCalculator] = useState(false);
  const [awsListUsd, setAwsListUsd] = useState<number>(1000);
  const [awsService, setAwsService] = useState<string>('EC2 & RDS Postgres');
  const [awsInstanceType, setAwsInstanceType] = useState<string>('m6i.xlarge, db.m6g.large Multi-AZ');
  const [awsRegion, setAwsRegion] = useState<string>('ap-south-1 (Mumbai)');
  const [awsTargetMarginPct, setAwsTargetMarginPct] = useState<number>(10);

  // Load baseline CRM data
  useEffect(() => {
    if (isOpen) {
      Promise.all([
        crmStore.getClients(),
        crmStore.getDeals(),
        crmStore.getProducts(),
        crmStore.getPriceSettings(),
      ]).then(([cls, dls, prods, settings]) => {
        setClients(cls);
        setDeals(dls);
        setProducts(prods);
        setPriceSettings(settings);

        if (initialClientId) {
          setSelectedClientId(initialClientId);
        } else if (cls.length > 0) {
          setSelectedClientId(cls[0].id);
        }

        if (initialDealId) {
          setSelectedDealId(initialDealId);
        }
      });
    }
  }, [isOpen, initialClientId, initialDealId]);

  // When client changes, filter deals or auto-match
  const availableDeals = useMemo(() => {
    if (!selectedClientId) return deals;
    return deals.filter((d) => d.client_id === selectedClientId || d.clientId === selectedClientId);
  }, [deals, selectedClientId]);

  // Adjust validity days when items include AWS lines (7 days for AWS lines, 15 days default)
  const hasAwsLines = useMemo(() => items.some((i) => i.is_aws_line), [items]);
  useEffect(() => {
    if (priceSettings) {
      setValidityDays(hasAwsLines ? priceSettings.validity_days_aws : priceSettings.validity_days_default);
    }
  }, [hasAwsLines, priceSettings]);

  // Live AWS calculation breakdown
  const awsPricingPreview = useMemo(() => {
    if (!priceSettings) return null;
    return calculateAwsPricing(awsListUsd, priceSettings, {
      customMarginPct: awsTargetMarginPct,
    });
  }, [awsListUsd, priceSettings, awsTargetMarginPct]);

  // Live quote totals and guardrail evaluation
  const quoteEvaluation = useMemo(() => {
    if (!priceSettings) {
      return {
        subtotal: 0,
        discountAmount: 0,
        discountPct: 0,
        vatAmount: 0,
        total: 0,
        cost: 0,
        margin: 0,
        marginPct: 0,
        margin_pct: 0,
        isBelowFloor: false,
        requiresApproval: false,
        approvalReasons: [],
        approvalStatus: 'not_required' as const,
      };
    }

    return calculateQuoteTotals(
      items.map((i) => ({
        unit_price: i.unit_price,
        unit_cost: i.unit_cost,
        qty: i.qty,
        discount_pct: i.discount_pct,
        vat_applicable: i.vat_applicable,
        is_aws_line: i.is_aws_line,
        minimum_price: i.minimum_price,
      })),
      priceSettings,
      globalDiscountPct
    );
  }, [items, priceSettings, globalDiscountPct]);

  // Add line item from catalogue
  const handleAddCatalogueProduct = (product: ProductItem) => {
    const newItem: QuoteFormItem = {
      id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      product_id: product.id,
      product_name: product.name,
      description: product.description || '',
      business_line: product.business_line,
      unit: product.unit,
      qty: 1,
      unit_price: product.standard_price,
      unit_cost: product.minimum_price * 0.9,
      discount_pct: 0,
      vat_applicable: product.vat_flag,
      is_aws_line: Boolean(product.is_aws_line),
      minimum_price: product.minimum_price,
    };
    setItems((prev) => [...prev, newItem]);
    setBusinessLine(product.business_line);
  };

  // Add line item from AWS calculator
  const handleApplyAwsCalculator = () => {
    if (!awsPricingPreview || !priceSettings) return;

    const newItem: QuoteFormItem = {
      id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      product_name: `AWS Cloud Usage: ${awsService}`,
      description: `Region: ${awsRegion} | Specs: ${awsInstanceType} | Est. Usage: $${awsListUsd.toLocaleString()} USD/mo. Price calculated using Digo AWS pricing formula (d=8%, r=15%, m=${awsTargetMarginPct}%, NRB Rate: Rs. ${priceSettings.nrb_selling_rate}).`,
      business_line: BusinessLine.DIGO_SOLUTION,
      unit: 'monthly_usage',
      qty: 1,
      unit_price: awsPricingPreview.sellingPriceNpr,
      unit_cost: awsPricingPreview.costNpr,
      discount_pct: 0,
      vat_applicable: true,
      is_aws_line: true,
      minimum_price: awsPricingPreview.floorPriceNpr,
      aws_specs: {
        service: awsService,
        instance_type: awsInstanceType,
        region: awsRegion,
        monthly_usage_usd: awsListUsd,
      },
    };

    setItems((prev) => [...prev, newItem]);
    setBusinessLine(BusinessLine.DIGO_SOLUTION);
    setShowAwsCalculator(false);
    showToast('AWS calculated line added to quote', 'success');
  };

  // Add generic custom line item
  const handleAddCustomLine = () => {
    const newItem: QuoteFormItem = {
      id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      product_name: 'Custom Cloud / Consulting Service',
      description: 'Scope of deliverables as discussed with customer',
      business_line: businessLine,
      unit: 'service',
      qty: 1,
      unit_price: 50000,
      unit_cost: 35000,
      discount_pct: 0,
      vat_applicable: true,
      is_aws_line: false,
      minimum_price: 40000,
    };
    setItems((prev) => [...prev, newItem]);
  };

  const handleRemoveItem = (id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
  };

  const handleUpdateItem = (id: string, updates: Partial<QuoteFormItem>) => {
    setItems((prev) =>
      prev.map((i) => {
        if (i.id !== id) return i;
        const updated = { ...i, ...updates };
        return updated;
      })
    );
  };

  const selectedClient = clients.find((c) => c.id === selectedClientId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClientId) {
      showToast('Please select a client recipient', 'error');
      return;
    }
    if (items.length === 0) {
      showToast('Please add at least one line item to the quotation', 'error');
      return;
    }

    if (quoteEvaluation.isBelowFloor && !isAdmin) {
      showToast(
        'Quotation is priced below Digo minimum cost floor. Sales reps cannot submit loss-making quotes.',
        'error'
      );
      return;
    }

    setLoading(true);
    try {
      const created = await crmStore.createQuotation({
        client_id: selectedClientId,
        deal_id: selectedDealId || undefined,
        business_line: businessLine,
        currency: 'NPR',
        discount_pct: globalDiscountPct,
        validity_days: validityDays,
        notes: notes || undefined,
        auto_send: autoSend,
        items: items.map((i) => ({
          product_id: i.product_id,
          product_name: i.product_name,
          description: i.description,
          business_line: i.business_line,
          unit: i.unit,
          qty: Number(i.qty),
          unit_price: Number(i.unit_price),
          unit_cost: Number(i.unit_cost),
          discount_pct: Number(i.discount_pct || 0),
          vat_applicable: i.vat_applicable,
          is_aws_line: i.is_aws_line,
          minimum_price: i.minimum_price,
          aws_specs: i.aws_specs,
        })),
      });

      if (created.status === 'awaiting_approval') {
        showToast(
          `Quotation ${created.number} submitted for MD approval (${created.approval_reasons.join(', ')})`,
          'info'
        );
      } else if (created.status === 'sent') {
        showToast(`Quotation ${created.number} generated and sent with public token link!`, 'success');
      } else {
        showToast(`Quotation ${created.number} saved as draft`, 'success');
      }

      onCreated(created);
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to generate quotation';
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="relative w-full max-w-4xl max-h-[92vh] flex flex-col rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50/80">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#17466E] text-white shadow-sm">
              <FileText weight="duotone" className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 tracking-tight flex items-center gap-2">
                Create Branded Quotation
                <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-blue-100 text-[#17466E]">
                  DS-QT-2083
                </span>
              </h2>
              <p className="text-xs text-slate-700">
                Live pricing engine, AWS formula calculation, floor protection & 13% Nepal VAT.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition-colors"
          >
            <X weight="bold" size={18} />
          </button>
        </div>

        {/* Modal Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Top Row: Client, Deal & Business Line */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Client / Company <span className="text-rose-500">*</span>
              </label>
              <select
                value={selectedClientId}
                onChange={(e) => setSelectedClientId(e.target.value)}
                required
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="">Select a client...</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.company_name || c.contact_name} ({c.contact_name})
                  </option>
                ))}
              </select>
              {selectedClient?.email ? (
                <span className="text-[11px] text-emerald-600 mt-1 flex items-center gap-1">
                  <CheckCircle size={12} weight="fill" /> Sendable email: {selectedClient.email}
                </span>
              ) : (
                <span className="text-[11px] text-amber-600 mt-1 flex items-center gap-1">
                  <WarningCircle size={12} weight="fill" /> No email on file (quote cannot auto-send)
                </span>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Linked Pipeline Deal <span className="text-slate-400 font-normal">(Optional)</span>
              </label>
              <select
                value={selectedDealId}
                onChange={(e) => setSelectedDealId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="">None (Standalone Quotation)</option>
                {availableDeals.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} ({formatNpr(d.deal_value_npr || d.deal_value)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Primary Business Line <span className="text-rose-500">*</span>
              </label>
              <select
                value={businessLine}
                onChange={(e) => setBusinessLine(e.target.value as BusinessLine)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              >
                <option value={BusinessLine.DIGO_SOLUTION}>{BUSINESS_LINE_LABELS.digo_solution}</option>
                <option value={BusinessLine.DIGO_ACADEMY}>{BUSINESS_LINE_LABELS.digo_academy}</option>
                <option value={BusinessLine.HULAKZEN}>{BUSINESS_LINE_LABELS.hulakzen}</option>
              </select>
            </div>
          </div>

          {/* Line Items Management Section */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-800">Quotation Line Items</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                  {items.length} {items.length === 1 ? 'item' : 'items'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAiNotesModal(true)}
                  className="flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 transition-colors shadow-2xs"
                  title="Extract quote line items directly from customer notes or email"
                >
                  <Sparkle weight="fill" size={14} className="text-indigo-600" />
                  <span>AI: Quote from Notes</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowAwsCalculator(!showAwsCalculator)}
                  className="flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-[#17466E] hover:bg-blue-100 transition-colors"
                >
                  <Calculator weight="bold" size={14} className="text-[#2E9BD6]" />
                  <span>AWS Pricing Engine</span>
                </button>
                <button
                  type="button"
                  onClick={handleAddCustomLine}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  <Plus weight="bold" size={14} />
                  <span>Custom Item</span>
                </button>
              </div>
            </div>

            {/* AWS Formula Calculator Card (Collapsible) */}
            {showAwsCalculator && priceSettings && (
              <div className="rounded-xl border-2 border-blue-200 bg-blue-50/50 p-4 space-y-4 animate-in fade-in duration-200">
                <div className="flex items-center justify-between border-b border-blue-200 pb-2">
                  <div className="flex items-center gap-2">
                    <Cloud weight="duotone" className="h-5 w-5 text-[#2E9BD6]" />
                    <span className="text-xs font-bold text-[#17466E] uppercase tracking-wide">
                      AWS Official Resale Pricing Formula
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-slate-600">
                    Price = List USD × (1 - 8%) × (1 + 15%) × (1 + 10%) × NRB Rate ({priceSettings.nrb_selling_rate})
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">AWS List Price (USD)</label>
                    <div className="relative">
                      <span className="absolute left-2.5 top-2 text-slate-500 font-bold">$</span>
                      <input
                        type="number"
                        min="1"
                        value={awsListUsd}
                        onChange={(e) => setAwsListUsd(Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 pl-6 pr-2 py-1.5 font-medium bg-white"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">AWS Service</label>
                    <input
                      type="text"
                      value={awsService}
                      onChange={(e) => setAwsService(e.target.value)}
                      placeholder="e.g. EC2, RDS, S3"
                      className="w-full rounded-lg border border-slate-300 px-2 py-1.5 bg-white"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Region / Location</label>
                    <input
                      type="text"
                      value={awsRegion}
                      onChange={(e) => setAwsRegion(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-2 py-1.5 bg-white"
                    />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 block mb-1">Specs & Architecture</label>
                    <input
                      type="text"
                      value={awsInstanceType}
                      onChange={(e) => setAwsInstanceType(e.target.value)}
                      placeholder="e.g. 8 vCPU, 32GB RAM"
                      className="w-full rounded-lg border border-slate-300 px-2 py-1.5 bg-white"
                    />
                  </div>
                </div>

                {/* Calculation Breakdown Grid */}
                {awsPricingPreview && (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 rounded-lg bg-white p-3 border border-blue-200 text-xs">
                    <div>
                      <span className="text-[10px] text-slate-500 block uppercase">AWS List (USD)</span>
                      <span className="font-bold text-slate-900">${awsPricingPreview.awsListPriceUsd.toFixed(2)}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block uppercase">Digo Cost (USD)</span>
                      <span className="font-bold text-slate-700">${awsPricingPreview.costUsd.toFixed(2)}</span>
                      <span className="text-[10px] text-slate-700 block">(-8% d, +15% r)</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block uppercase">Selling USD (+10% m)</span>
                      <span className="font-bold text-blue-700">${awsPricingPreview.priceUsd.toFixed(2)}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block uppercase">Subtotal (NPR)</span>
                      <span className="font-bold text-slate-900 font-mono">
                        {formatNpr(awsPricingPreview.subtotalNpr)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block uppercase">Total + 13% VAT</span>
                      <span className="font-bold text-emerald-700 font-mono">
                        {formatNpr(awsPricingPreview.totalNpr)}
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAwsCalculator(false)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium text-slate-600 hover:bg-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleApplyAwsCalculator}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#17466E] text-xs font-semibold text-white hover:bg-blue-900 shadow-xs"
                  >
                    <Plus weight="bold" size={12} />
                    <span>Apply AWS Line to Quote</span>
                  </button>
                </div>
              </div>
            )}

            {/* Quick Catalogue Picker Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto py-1">
              <span className="text-[11px] font-semibold text-slate-500 shrink-0">Quick add:</span>
              {products.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handleAddCatalogueProduct(p)}
                  className="shrink-0 flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 hover:border-blue-400 hover:bg-blue-50/50 transition-colors"
                >
                  <span className="truncate max-w-[150px]">{p.name}</span>
                  <span className="font-mono text-[10px] font-semibold text-slate-500">
                    Rs. {Math.round(p.standard_price / 1000)}k
                  </span>
                </button>
              ))}
            </div>

            {/* Items Table */}
            {items.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center bg-slate-50/50">
                <FileText className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                <p className="text-sm font-medium text-slate-600">No items added yet</p>
                <p className="text-xs text-slate-700 mt-1">
                  Pick a product from the quick-add buttons above, open the AWS calculator, or add a custom service.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[10px]">
                    <tr>
                      <th className="px-3 py-2.5">Item & Specs</th>
                      <th className="px-2 py-2.5 w-16">Unit</th>
                      <th className="px-2 py-2.5 w-16">Qty</th>
                      <th className="px-2 py-2.5 w-28">Unit Price (NPR)</th>
                      <th className="px-2 py-2.5 w-16">Disc %</th>
                      <th className="px-2 py-2.5 w-16 text-center">VAT</th>
                      <th className="px-3 py-2.5 w-28 text-right">Subtotal</th>
                      <th className="px-2 py-2.5 w-8"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map((item) => {
                      const netUnitPrice = item.unit_price * (1 - (item.discount_pct || 0) / 100);
                      const lineSubtotal = Math.round(netUnitPrice * item.qty);
                      const isItemBelowFloor = item.minimum_price > 0 && netUnitPrice < item.minimum_price;

                      return (
                        <tr key={item.id} className={isItemBelowFloor ? 'bg-rose-50/40' : 'hover:bg-slate-50/50'}>
                          <td className="px-3 py-2">
                            <input
                              type="text"
                              value={item.product_name}
                              onChange={(e) => handleUpdateItem(item.id, { product_name: e.target.value })}
                              className="font-medium text-slate-900 w-full border-0 p-0 focus:ring-0 bg-transparent"
                            />
                            <input
                              type="text"
                              value={item.description}
                              onChange={(e) => handleUpdateItem(item.id, { description: e.target.value })}
                              placeholder="Description / specs"
                              className="text-[11px] text-slate-500 w-full border-0 p-0 focus:ring-0 bg-transparent mt-0.5"
                            />
                            {isItemBelowFloor && (
                              <span className="text-[10px] text-rose-600 font-semibold flex items-center gap-1 mt-0.5">
                                <ShieldWarning size={12} weight="fill" /> Below Minimum Floor (Cost + Min Margin)
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="text"
                              value={item.unit}
                              onChange={(e) => handleUpdateItem(item.id, { unit: e.target.value })}
                              className="w-full rounded border border-slate-200 px-1.5 py-1 text-xs"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="number"
                              min="1"
                              value={item.qty}
                              onChange={(e) => handleUpdateItem(item.id, { qty: Number(e.target.value) || 1 })}
                              className="w-full rounded border border-slate-200 px-1.5 py-1 text-xs font-mono"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="number"
                              min="0"
                              value={item.unit_price}
                              onChange={(e) => handleUpdateItem(item.id, { unit_price: Number(e.target.value) || 0 })}
                              className="w-full rounded border border-slate-200 px-1.5 py-1 text-xs font-mono"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="number"
                              min="0"
                              max="100"
                              value={item.discount_pct}
                              onChange={(e) =>
                                handleUpdateItem(item.id, { discount_pct: Number(e.target.value) || 0 })
                              }
                              className="w-full rounded border border-slate-200 px-1.5 py-1 text-xs font-mono"
                            />
                          </td>
                          <td className="px-2 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={item.vat_applicable}
                              onChange={(e) => handleUpdateItem(item.id, { vat_applicable: e.target.checked })}
                              className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 h-4 w-4"
                            />
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                            {formatNpr(lineSubtotal)}
                          </td>
                          <td className="px-2 py-2 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(item.id)}
                              className="text-slate-400 hover:text-rose-600 p-1 rounded"
                            >
                              <Trash size={14} />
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

          {/* Pricing Guardrails & Commercial Controls */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Left: Commercial parameters & terms */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-800 block">
                Commercial Parameters
              </span>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">Overall Discount (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={globalDiscountPct}
                    onChange={(e) => setGlobalDiscountPct(Number(e.target.value) || 0)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono bg-white"
                  />
                  <span className="text-[10px] text-slate-700 mt-0.5 block">
                    Discounts &gt; 10% require MD sign-off
                  </span>
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">Validity (Days)</label>
                  <input
                    type="number"
                    min="1"
                    max="60"
                    value={validityDays}
                    onChange={(e) => setValidityDays(Number(e.target.value) || 15)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono bg-white"
                  />
                  <span className="text-[10px] text-slate-700 mt-0.5 block">
                    {hasAwsLines ? '7 days (AWS rate volatility)' : '15 days standard'}
                  </span>
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Customer Notes & Special Terms
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Special SLA notes, deployment milestones, or client payment terms..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="autoSendCheck"
                  checked={autoSend}
                  onChange={(e) => setAutoSend(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 h-4 w-4"
                />
                <label htmlFor="autoSendCheck" className="text-xs font-medium text-slate-700 cursor-pointer select-none">
                  Automatically send quote link if all guardrails pass
                </label>
              </div>
            </div>

            {/* Right: Guardrails Inspector & Totals Summary */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between space-y-4 shadow-2xs">
              <div className="space-y-3">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-800 block border-b border-slate-100 pb-1">
                  Guardrails & Margin Health
                </span>

                {/* 3 Mandatory Guardrail Badges */}
                <div className="space-y-2 text-xs">
                  {/* Guardrail 1: Floor Check */}
                  <div className="flex items-start gap-2">
                    {quoteEvaluation.isBelowFloor ? (
                      <ShieldWarning size={16} weight="fill" className="text-rose-500 shrink-0 mt-0.5" />
                    ) : (
                      <CheckCircle size={16} weight="fill" className="text-emerald-500 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <span className="font-semibold text-slate-800">1. Floor Margin Check: </span>
                      {quoteEvaluation.isBelowFloor ? (
                        <span className="text-rose-600 font-medium">Below Cost Floor (Needs MD Override)</span>
                      ) : (
                        <span className="text-emerald-700 font-medium">Above Cost + Minimum Margin</span>
                      )}
                    </div>
                  </div>

                  {/* Guardrail 2: Discount Ladder */}
                  <div className="flex items-start gap-2">
                    {globalDiscountPct > (priceSettings?.discount_limit_pct || 10) ? (
                      <WarningCircle size={16} weight="fill" className="text-amber-500 shrink-0 mt-0.5" />
                    ) : (
                      <CheckCircle size={16} weight="fill" className="text-emerald-500 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <span className="font-semibold text-slate-800">2. Discount Ladder: </span>
                      {globalDiscountPct > (priceSettings?.discount_limit_pct || 10) ? (
                        <span className="text-amber-700 font-medium">
                          {globalDiscountPct}% discount &gt; 10% (Requires MD Approval)
                        </span>
                      ) : (
                        <span className="text-emerald-700 font-medium">Within Rep Discretion (&lt;= 10%)</span>
                      )}
                    </div>
                  </div>

                  {/* Guardrail 3: Auto-send Ceiling */}
                  <div className="flex items-start gap-2">
                    {quoteEvaluation.total > (priceSettings?.auto_send_ceiling_npr || 500000) ? (
                      <WarningCircle size={16} weight="fill" className="text-amber-500 shrink-0 mt-0.5" />
                    ) : (
                      <CheckCircle size={16} weight="fill" className="text-emerald-500 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <span className="font-semibold text-slate-800">3. Auto-Send Ceiling: </span>
                      {quoteEvaluation.total > (priceSettings?.auto_send_ceiling_npr || 500000) ? (
                        <span className="text-amber-700 font-medium">
                          &gt; NPR 5,00,000 (Requires MD Review before send)
                        </span>
                      ) : (
                        <span className="text-emerald-700 font-medium">Within Ceiling (&lt;= NPR 5,00,000)</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Admin-only Margin Insight */}
                {isAdmin && (
                  <div className="rounded-lg bg-slate-50 p-2.5 border border-slate-200 text-xs flex justify-between items-center">
                    <div>
                      <span className="text-slate-500 block text-[10px] uppercase font-bold">Internal Cost</span>
                      <span className="font-mono font-semibold text-slate-800">
                        {formatNpr(quoteEvaluation.cost)}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px] uppercase font-bold">Gross Margin</span>
                      <span className="font-mono font-semibold text-emerald-700">
                        {formatNpr(quoteEvaluation.margin)} ({quoteEvaluation.marginPct}%)
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Price Breakdown Summary */}
              <div className="border-t border-slate-200 pt-3 space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Gross Subtotal:</span>
                  <span className="font-mono">{formatNpr(quoteEvaluation.subtotal)}</span>
                </div>
                {quoteEvaluation.discountAmount > 0 && (
                  <div className="flex justify-between text-rose-600 font-medium">
                    <span>Discount ({quoteEvaluation.discountPct}%):</span>
                    <span className="font-mono">-{formatNpr(quoteEvaluation.discountAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-slate-600">
                  <span>Nepal VAT (13%):</span>
                  <span className="font-mono">{formatNpr(quoteEvaluation.vatAmount)}</span>
                </div>
                <div className="flex justify-between text-sm font-bold text-slate-900 border-t border-slate-200 pt-1.5">
                  <span className="text-[#17466E]">Total Amount (NPR):</span>
                  <span className="font-mono text-[#17466E] text-base">{formatNpr(quoteEvaluation.total)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Modal Footer */}
          <div className="flex items-center justify-between border-t border-slate-200 pt-4">
            <div className="flex items-center gap-2">
              {quoteEvaluation.requiresApproval ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
                  <WarningCircle size={14} weight="fill" />
                  Requires MD Approval
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-800">
                  <CheckCircle size={14} weight="fill" />
                  Eligible for Direct Sending
                </span>
              )}
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading || items.length === 0}
                className="flex items-center gap-2 rounded-xl bg-[#17466E] hover:bg-[#0f2e4a] px-5 py-2 text-xs font-semibold text-white shadow-sm disabled:opacity-50 transition-all"
              >
                {loading && <CircleNotch weight="bold" className="h-4 w-4 animate-spin" />}
                {!loading && <PaperPlaneRight weight="bold" className="h-4 w-4" />}
                <span>
                  {quoteEvaluation.requiresApproval
                    ? 'Submit for MD Approval'
                    : autoSend && selectedClient?.email
                    ? 'Generate & Send Quote'
                    : 'Save & Generate Quote'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* AI Quote From Notes Modal */}
      <AiQuoteFromNotesModal
        isOpen={showAiNotesModal}
        onClose={() => setShowAiNotesModal(false)}
        exchangeRate={priceSettings?.nrb_selling_rate || 136.5}
        onApplyLines={(aiLines) => {
          const formatted: QuoteFormItem[] = aiLines.map((l) => ({
            ...l,
            discount_pct: 0,
            minimum_price: l.unit_cost * 1.05,
          }));
          setItems((prev) => [...prev, ...formatted]);
          showToast(`Added ${aiLines.length} line(s) from AI specs analysis`, 'success');
        }}
      />
    </div>
  );
};
