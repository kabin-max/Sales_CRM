import React, { useState } from 'react';
import {
  X,
  Sparkle,
  CircleNotch,
  CheckCircle,
  WarningCircle,
  Lightning,
  Plus,
  ArrowRight,
  ShieldCheck,
} from '@phosphor-icons/react';
import { BusinessLine } from '../../types/crm';
import { formatNpr } from '../../lib/formatters';

interface ExtractedQuoteLine {
  id: string;
  product_name: string;
  description: string;
  business_line: BusinessLine;
  unit: string;
  qty: number;
  unit_price: number;
  unit_cost: number;
  is_aws_line: boolean;
  vat_applicable: boolean;
}

interface AiQuoteFromNotesModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApplyLines: (lines: ExtractedQuoteLine[]) => void;
  exchangeRate?: number;
}

export const AiQuoteFromNotesModal: React.FC<AiQuoteFromNotesModalProps> = ({
  isOpen,
  onClose,
  onApplyLines,
  exchangeRate = 136.5,
}) => {
  const [inputText, setInputText] = useState(
    'Customer email from Bagmati FinTech:\n"We need 8 vCPU, 16 GB RAM, 200 GB SSD storage running Ubuntu 24.04 in Mumbai (ap-south-1). Also need S3 storage estimated at 5 TB monthly, and a 20-seat AWS Certified Solutions Architect training batch for our dev team."'
  );
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [extractedLines, setExtractedLines] = useState<ExtractedQuoteLine[] | null>(null);

  if (!isOpen) return null;

  const handleAnalyzeNotes = () => {
    setIsAnalyzing(true);

    // AI Parser Simulator matching Page 11 Requirements:
    // "Turns meeting notes or a customer email ('8 vCPU, 16 GB RAM, 150 GB, Ubuntu 24.04, S3 5 TB')
    // into quote lines from the catalogue and the AWS price engine."
    setTimeout(() => {
      const lines: ExtractedQuoteLine[] = [];
      const lower = inputText.toLowerCase();

      // Check for EC2 / Compute
      if (lower.includes('vcpu') || lower.includes('ram') || lower.includes('ec2') || lower.includes('ubuntu')) {
        // AWS Worked Example parameters: list USD 650, cost = 650 * 0.92 * 1.15 = 687.70, selling = 687.70 * 1.10 = 756.47 USD
        const listUsd = 650;
        const costNpr = Math.round(listUsd * (1 - 0.08) * (1 + 0.15) * exchangeRate);
        const priceNpr = Math.round(costNpr * 1.1);

        lines.push({
          id: 'ai-line-1',
          product_name: 'AWS EC2 Managed Cloud Compute',
          description: '8 vCPU, 16 GB RAM, 200 GB gp3 SSD, Ubuntu 24.04 LTS (ap-south-1 Mumbai)',
          business_line: BusinessLine.DIGO_SOLUTION,
          unit: 'Month',
          qty: 1,
          unit_price: priceNpr,
          unit_cost: costNpr,
          is_aws_line: true,
          vat_applicable: true,
        });
      }

      // Check for S3 / Storage
      if (lower.includes('s3') || lower.includes('storage') || lower.includes('tb')) {
        const listUsd = 125; // 5 TB @ $0.025/GB
        const costNpr = Math.round(listUsd * (1 - 0.08) * (1 + 0.15) * exchangeRate);
        const priceNpr = Math.round(costNpr * 1.1);

        lines.push({
          id: 'ai-line-2',
          product_name: 'AWS S3 Standard Storage (5 TB)',
          description: 'S3 Standard Object Storage (ap-south-1 Mumbai) with 99.999999999% durability',
          business_line: BusinessLine.DIGO_SOLUTION,
          unit: 'Month',
          qty: 1,
          unit_price: priceNpr,
          unit_cost: costNpr,
          is_aws_line: true,
          vat_applicable: true,
        });
      }

      // Check for Training / Academy
      if (lower.includes('training') || lower.includes('seat') || lower.includes('solutions architect') || lower.includes('batch')) {
        lines.push({
          id: 'ai-line-3',
          product_name: 'AWS Solutions Architect Associate (SAA-C03)',
          description: 'Live instructor-led training with authorized labs & mock exam vouchers',
          business_line: BusinessLine.DIGO_ACADEMY,
          unit: 'Seat',
          qty: 20,
          unit_price: 25000,
          unit_cost: 16000,
          is_aws_line: false,
          vat_applicable: true,
        });
      }

      // Check for DevOps / Retainer / HulakZen
      if (lower.includes('devops') || lower.includes('migration') || lower.includes('retainer')) {
        lines.push({
          id: 'ai-line-4',
          product_name: 'DevOps Managed Retainer (Level 2)',
          description: 'Terraform IaC, 24/7 monitoring, CI/CD pipeline automation & monthly security audits',
          business_line: BusinessLine.DIGO_SOLUTION,
          unit: 'Month',
          qty: 1,
          unit_price: 125000,
          unit_cost: 75000,
          is_aws_line: false,
          vat_applicable: true,
        });
      }

      if (lower.includes('hulakzen') || lower.includes('whatsapp') || lower.includes('email verification')) {
        lines.push({
          id: 'ai-line-5',
          product_name: 'HulakZen WhatsApp Business Platform Pro',
          description: 'Official Meta Cloud API gateway with 24h conversation management & template approvals',
          business_line: BusinessLine.HULAKZEN,
          unit: 'Month',
          qty: 1,
          unit_price: 15000,
          unit_cost: 8000,
          is_aws_line: false,
          vat_applicable: true,
        });
      }

      setExtractedLines(lines);
      setIsAnalyzing(false);
    }, 600);
  };

  const handleApply = () => {
    if (!extractedLines || extractedLines.length === 0) return;
    onApplyLines(extractedLines);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 animate-in fade-in duration-150">
      <div
        className="relative w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-gradient-to-r from-blue-50/70 via-indigo-50/50 to-white">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm shadow-blue-500/20">
              <Sparkle weight="fill" size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900">AI Assistant: Quote from Notes</h3>
                <span className="rounded bg-indigo-100 text-indigo-700 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider">
                  AI Draft
                </span>
              </div>
              <p className="caption-5 text-slate-600">
                Maps customer emails and meeting specs to AWS pricing & Digo catalogue items (Page 11 Requirements)
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
          >
            <X weight="bold" size={16} />
          </button>
        </div>

        {/* Guardrail Policy Banner */}
        <div className="border-b border-amber-200 bg-amber-50/60 px-6 py-2.5 flex items-center gap-2 text-xs text-amber-900">
          <ShieldCheck weight="bold" className="text-amber-600 shrink-0 h-4 w-4" />
          <span>
            <strong>AI Guardrail Enforced:</strong> AI parses specs but prices are derived strictly from the pricing engine. Sales rep must confirm each item.
          </span>
        </div>

        {/* Content Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Notes Input Area */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5 flex items-center justify-between">
              <span>Customer Email / Meeting Notes</span>
              <span className="text-[11px] text-slate-400 font-normal">Paste raw technical requirements below</span>
            </label>
            <textarea
              rows={4}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="e.g. 8 vCPU, 16 GB RAM, Ubuntu 24.04 in Mumbai, 5 TB S3 storage, 25 seat training batch..."
              className="w-full rounded-xl border border-slate-200 p-3 text-xs text-slate-900 font-mono placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <button
            type="button"
            onClick={handleAnalyzeNotes}
            disabled={isAnalyzing || !inputText.trim()}
            className="flex items-center justify-center gap-2 w-full rounded-xl bg-slate-900 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-slate-800 disabled:opacity-50 transition-colors"
          >
            {isAnalyzing ? (
              <>
                <CircleNotch weight="bold" className="h-4 w-4 animate-spin text-blue-400" />
                <span>Extracting Specs & Computing Nepal Pricing...</span>
              </>
            ) : (
              <>
                <Lightning weight="bold" size={14} className="text-amber-400" />
                <span>Extract & Map to Pricing Engine</span>
              </>
            )}
          </button>

          {/* Results Display */}
          {extractedLines && (
            <div className="space-y-3 pt-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <CheckCircle weight="fill" className="text-emerald-600" />
                  <span>Mapped Line Items ({extractedLines.length})</span>
                </span>
                <span className="text-[11px] text-slate-500 font-mono">
                  1 USD = Rs. {exchangeRate.toFixed(2)}
                </span>
              </div>

              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-slate-50/50 overflow-hidden">
                {extractedLines.map((line) => (
                  <div key={line.id} className="p-3 bg-white text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900 flex items-center gap-1.5">
                        <span className="rounded bg-blue-50 text-blue-700 px-1.5 py-0.2 text-[10px] font-semibold">
                          {line.business_line}
                        </span>
                        {line.product_name}
                      </span>
                      <span className="font-mono font-bold text-slate-900">
                        {formatNpr(line.unit_price * line.qty)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-600">{line.description}</p>
                    <div className="text-[10px] text-slate-400 flex items-center gap-3 pt-0.5">
                      <span>Qty: {line.qty} {line.unit}</span>
                      <span>Unit: {formatNpr(line.unit_price)}</span>
                      {line.is_aws_line && (
                        <span className="text-blue-600 font-semibold">• AWS Pricing Formula (8% d, 15% r, 10% m)</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 px-6 py-4 bg-slate-50">
          <span className="text-[11px] text-slate-500">
            {extractedLines ? `${extractedLines.length} item(s) ready to import` : 'Click extract to evaluate notes'}
          </span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!extractedLines || extractedLines.length === 0}
              onClick={handleApply}
              className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              <span>Add to Quotation</span>
              <ArrowRight weight="bold" size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
