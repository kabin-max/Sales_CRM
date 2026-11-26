import React, { useState } from 'react';
import { X, WarningCircle, CircleNotch, Check } from '@phosphor-icons/react';

interface LostReasonModalProps {
  isOpen: boolean;
  dealTitle: string;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}

const COMMON_LOST_REASONS = [
  'Budget canceled or postponed',
  'Price too high / competitor discount',
  'Competitor chosen (Local/Offshore)',
  'Client unresponsive / ghosted',
  'Scope or technical mismatch',
  'Internal political decision / restructure',
];

export const LostReasonModal: React.FC<LostReasonModalProps> = ({
  isOpen,
  dealTitle,
  onClose,
  onConfirm,
}) => {
  const [selectedReason, setSelectedReason] = useState(COMMON_LOST_REASONS[0]);
  const [customReason, setCustomReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const finalReason = customReason.trim() ? `${selectedReason}: ${customReason.trim()}` : selectedReason;
    setIsSubmitting(true);
    onConfirm(finalReason);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 animate-in fade-in duration-150">
      <div
        className="relative w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
              <WarningCircle weight="bold" size={20} />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Mark Deal as Lost</h3>
              <p className="caption-5 text-slate-700">Required reason for pipeline analytics</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
          >
            <X weight="bold" size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <span className="caption-5 text-slate-700 uppercase tracking-wider">Deal Opportunity:</span>
            <div className="text-xs font-bold text-slate-900 mt-0.5">{dealTitle}</div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Primary Reason for Loss <span className="text-rose-500">*</span>
            </label>
            <div className="space-y-1.5">
              {COMMON_LOST_REASONS.map((reason) => (
                <label
                  key={reason}
                  className={`flex items-center gap-2.5 rounded-xl border p-2.5 text-xs cursor-pointer transition-all ${
                    selectedReason === reason
                      ? 'border-rose-400 bg-rose-50/50 font-semibold text-rose-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="lostReason"
                    value={reason}
                    checked={selectedReason === reason}
                    onChange={() => setSelectedReason(reason)}
                    className="text-rose-600 focus:ring-rose-500 h-4 w-4"
                  />
                  <span>{reason}</span>
                </label>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Additional Details / Learnings
            </label>
            <textarea
              rows={2}
              value={customReason}
              onChange={(e) => setCustomReason(e.target.value)}
              placeholder="e.g. Decided to re-evaluate next fiscal year in Shrawan..."
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/20 resize-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-rose-700 transition-colors"
            >
              {isSubmitting ? (
                <>
                  <CircleNotch weight="bold" className="h-4 w-4 animate-spin" />
                  <span>Recording...</span>
                </>
              ) : (
                <>
                  <Check weight="bold" size={14} />
                  <span>Confirm Lost Deal</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
