import React, { useState, useEffect } from 'react';
import { X, CircleNotch } from '@phosphor-icons/react';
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

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isAnalyzing) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isAnalyzing, onClose]);

  if (!isOpen) return null;

  const handleAnalyzeNotes = () => {
    setIsAnalyzing(true);

    setTimeout(() => {
      const lines: ExtractedQuoteLine[] = [];
      const lower = inputText.toLowerCase();

      if (lower.includes('vcpu') || lower.includes('ram') || lower.includes('ec2') || lower.includes('ubuntu')) {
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

      if (lower.includes('s3') || lower.includes('storage') || lower.includes('tb')) {
        const listUsd = 125;
        const costNpr = Math.round(listUsd * (1 - 0.08) * (1 + 0.15) * exchangeRate);
        const priceNpr = Math.round(costNpr * 1.1);

        lines.push({
          id: 'ai-line-2',
          product_name: 'AWS S3 Standard Storage (5 TB)',
          description: 'S3 Standard Object Storage (ap-south-1 Mumbai)',
          business_line: BusinessLine.DIGO_SOLUTION,
          unit: 'Month',
          qty: 1,
          unit_price: priceNpr,
          unit_cost: costNpr,
          is_aws_line: true,
          vat_applicable: true,
        });
      }

      if (lower.includes('training') || lower.includes('seat') || lower.includes('solutions architect') || lower.includes('batch')) {
        lines.push({
          id: 'ai-line-3',
          product_name: 'AWS Solutions Architect Associate (SAA-C03)',
          description: 'Instructor-led training with labs & mock exam vouchers',
          business_line: BusinessLine.DIGO_ACADEMY,
          unit: 'Seat',
          qty: 20,
          unit_price: 25000,
          unit_cost: 16000,
          is_aws_line: false,
          vat_applicable: true,
        });
      }

      if (lower.includes('devops') || lower.includes('migration') || lower.includes('retainer')) {
        lines.push({
          id: 'ai-line-4',
          product_name: 'DevOps Managed Retainer (Level 2)',
          description: 'Terraform IaC, 24/7 monitoring, CI/CD automation & security audits',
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
          description: 'Meta Cloud API gateway with conversation management',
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
    <div className="crm-modal-backdrop" onClick={() => !isAnalyzing && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="quote-notes-title"
        className="crm-modal max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <h3 id="quote-notes-title" className="text-sm font-semibold text-slate-900">
            Draft Quote from Notes
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="crm-icon-btn"
          >
            <X weight="bold" size={16} />
          </button>
        </div>

        <div className="crm-modal-body space-y-4">
          <div>
            <label htmlFor="quote-raw-notes" className="crm-label">
              Customer Email or Meeting Notes
            </label>
            <textarea
              id="quote-raw-notes"
              rows={4}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              placeholder="e.g. 8 vCPU, 16 GB RAM, Ubuntu 24.04 in Mumbai, 5 TB S3 storage..."
              className="crm-textarea font-mono"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleAnalyzeNotes}
              disabled={isAnalyzing || !inputText.trim()}
              className="crm-btn-secondary"
            >
              {isAnalyzing && <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />}
              <span>{isAnalyzing ? 'Extracting...' : 'Extract Line Items'}</span>
            </button>
          </div>

          {extractedLines && (
            <div className="crm-card overflow-hidden">
              <div className="crm-section-header">
                <span className="text-xs font-semibold text-slate-900">
                  Matched Items ({extractedLines.length})
                </span>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  1 USD = Rs. {exchangeRate.toFixed(2)}
                </span>
              </div>

              {extractedLines.length === 0 ? (
                <div className="p-4 text-xs text-slate-500">No matching catalog items found in notes.</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {extractedLines.map((line) => (
                    <div key={line.id} className="px-4 py-3 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          <span className="crm-badge crm-badge-blue mr-1.5">{line.business_line}</span>
                          {line.product_name}
                        </span>
                        <span className="font-mono font-semibold tabular-nums text-slate-900">
                          {formatNpr(line.unit_price * line.qty)}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">{line.description}</p>
                      <div className="text-[11px] tabular-nums text-slate-400">
                        {line.qty} {line.unit} × {formatNpr(line.unit_price)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="crm-modal-footer">
          <button type="button" onClick={onClose} className="crm-btn-secondary">
            Cancel
          </button>
          <button
            type="button"
            disabled={!extractedLines || extractedLines.length === 0}
            onClick={handleApply}
            className="crm-btn-primary"
          >
            Add to Quote
          </button>
        </div>
      </div>
    </div>
  );
};
