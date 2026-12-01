import React, { useState, useEffect } from 'react';
import { X, CircleNotch } from '@phosphor-icons/react';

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
  'Client unresponsive',
  'Scope or technical mismatch',
  'Internal restructure',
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

  useEffect(() => {
    if (!isOpen) return;
    setIsSubmitting(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const finalReason = customReason.trim()
      ? `${selectedReason}: ${customReason.trim()}`
      : selectedReason;
    setIsSubmitting(true);
    onConfirm(finalReason);
  };

  return (
    <div className="crm-modal-backdrop" onClick={() => !isSubmitting && onClose()}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="lost-deal-title"
        className="crm-modal max-w-md"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <div>
            <h3 id="lost-deal-title" className="text-sm font-semibold text-slate-900">
              Mark Deal as Lost
            </h3>
            <p className="text-xs text-slate-500 truncate max-w-xs">{dealTitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close modal"
            className="crm-icon-btn"
          >
            <X weight="bold" size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="crm-modal-body space-y-3.5">
            <fieldset>
              <legend className="crm-label">
                Reason <span className="text-rose-500">*</span>
              </legend>
              <div className="space-y-1.5">
                {COMMON_LOST_REASONS.map((reason) => (
                  <label
                    key={reason}
                    className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-xs cursor-pointer transition-colors ${
                      selectedReason === reason
                        ? 'border-rose-400 bg-rose-50/50 font-medium text-rose-900'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="lostReason"
                      value={reason}
                      checked={selectedReason === reason}
                      onChange={() => setSelectedReason(reason)}
                      className="h-4 w-4 text-rose-600 focus:ring-rose-500"
                    />
                    <span>{reason}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div>
              <label htmlFor="lost-notes" className="crm-label">Notes</label>
              <textarea
                id="lost-notes"
                rows={2}
                value={customReason}
                onChange={(e) => setCustomReason(e.target.value)}
                placeholder="Optional context..."
                className="crm-textarea"
              />
            </div>
          </div>

          <div className="crm-modal-footer">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="crm-btn-secondary"
            >
              Cancel
            </button>
            <button type="submit" disabled={isSubmitting} className="crm-btn-danger">
              {isSubmitting && (
                <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />
              )}
              <span>{isSubmitting ? 'Saving...' : 'Mark as Lost'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
