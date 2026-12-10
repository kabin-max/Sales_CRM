import React, { useEffect, useState } from 'react';
import { X } from '@phosphor-icons/react';

export interface ReasonModalProps {
  isOpen: boolean;
  title: string;
  description?: string;
  placeholder?: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void> | void;
}

export const ReasonModal: React.FC<ReasonModalProps> = ({
  isOpen,
  title,
  description,
  placeholder = 'Enter a reason…',
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'primary',
  onClose,
  onConfirm,
}) => {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setReason('');
      setError(null);
      setSaving(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleConfirm = async () => {
    if (reason.trim().length < 3) {
      setError('Please provide a reason (at least 3 characters).');
      return;
    }
    try {
      setSaving(true);
      setError(null);
      await onConfirm(reason.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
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
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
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
          {description && <p className="text-xs text-slate-600">{description}</p>}
          <textarea
            className="crm-input text-xs w-full"
            rows={4}
            placeholder={placeholder}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            autoFocus
          />
          {error && <p className="text-xs text-rose-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="crm-btn-secondary text-xs"
              onClick={onClose}
              disabled={saving}
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              className={`${tone === 'danger' ? 'crm-btn-danger' : 'crm-btn-primary'} text-xs`}
              onClick={handleConfirm}
              disabled={saving}
            >
              {saving ? 'Saving…' : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ReasonModal;