import React, { useEffect, useState } from 'react';
import { CircleNotch, X } from '@phosphor-icons/react';
import type { Lead } from '@/types/crm';
import { LEAD_SOURCE_LABELS } from '@/types/crm';

export interface ConvertConfirmModalProps {
  isOpen: boolean;
  lead: Lead | null;
  openFollowUpCount?: number;
  onClose: () => void;
  onConfirm: (input: { dealTitle: string; dealValueNpr: number }) => Promise<void>;
}

export const ConvertConfirmModal: React.FC<ConvertConfirmModalProps> = ({
  isOpen,
  lead,
  openFollowUpCount = 0,
  onClose,
  onConfirm,
}) => {
  const [dealTitle, setDealTitle] = useState('');
  // Kept as text so a cleared field is caught instead of becoming 0 silently.
  const [dealValueNpr, setDealValueNpr] = useState('250000');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && lead) {
      setDealTitle(`${lead.company_name} - ${lead.interests[0] || 'Solution Engagement'}`);
      setDealValueNpr(String(lead.expected_value_npr ?? 250000));
      setError(null);
      setSaving(false);
    }
  }, [isOpen, lead]);

  if (!isOpen || !lead) return null;

  const handleConfirm = async () => {
    const value = dealValueNpr.trim() === '' ? NaN : Number(dealValueNpr);
    if (!Number.isFinite(value) || value < 0) {
      setError('Enter an estimated value of 0 or more.');
      return;
    }
    try {
      setSaving(true);
      setError(null);
      await onConfirm({
        dealTitle: dealTitle.trim(),
        dealValueNpr: value,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Conversion failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="crm-modal-backdrop" onClick={() => !saving && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        className="crm-modal max-w-md"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="crm-modal-header">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Convert Lead to Client</h3>
            <p className="text-xs text-slate-500">
              {lead.name} · {lead.company_name}
            </p>
          </div>
          <button
            type="button"
            className="crm-icon-btn"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
          >
            <X weight="bold" size={16} />
          </button>
        </div>

        <div className="crm-modal-body space-y-3">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-700 space-y-1.5">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <span className="text-slate-500">Contact:</span>{' '}
                {lead.phone || lead.email || '—'}
              </div>
              <div>
                <span className="text-slate-500">City:</span> {lead.city || '—'}
              </div>
              <div>
                <span className="text-slate-500">Source:</span>{' '}
                {LEAD_SOURCE_LABELS[lead.source] || lead.source}
              </div>
              <div>
                <span className="text-slate-500">Services:</span>{' '}
                {lead.interests.join(', ') || '—'}
              </div>
            </div>
            <div className="text-[11px] text-blue-700 font-medium">
              {openFollowUpCount} open follow-up{openFollowUpCount === 1 ? '' : 's'} will move to
              the new client.
            </div>
          </div>

          <div>
            <label htmlFor="pipeline-convert-title" className="crm-label">
              Deal Title
            </label>
            <input
              id="pipeline-convert-title"
              className="crm-input w-full"
              value={dealTitle}
              onChange={(event) => setDealTitle(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="pipeline-convert-value" className="crm-label">
              Estimated Value (NPR)
            </label>
            <input
              id="pipeline-convert-value"
              type="number"
              min={0}
              step="5000"
              className="crm-input w-full font-mono tabular-nums"
              value={dealValueNpr}
              onChange={(event) => setDealValueNpr(event.target.value)}
            />
          </div>
        </div>

        <div className="crm-modal-footer">
          <button
            type="button"
            className="crm-btn-secondary"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="button"
            className="crm-btn-primary"
            onClick={handleConfirm}
            disabled={saving}
          >
            {saving && <CircleNotch className="h-3.5 w-3.5 animate-spin" />}
            <span>{saving ? 'Converting…' : 'Convert Lead'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default ConvertConfirmModal;