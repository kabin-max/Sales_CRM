import React, { useState, useEffect } from 'react';
import { X, CircleNotch } from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { Profile, CurrencyCode } from '../../types/crm';

interface SetTargetModalProps {
  isOpen: boolean;
  profile: Profile | null;
  initialClientsTarget?: number;
  initialEarningTargetNpr?: number;
  onClose: () => void;
  onSaved: () => void;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export const SetTargetModal: React.FC<SetTargetModalProps> = ({
  isOpen,
  profile,
  initialClientsTarget = 5,
  initialEarningTargetNpr = 1000000,
  onClose,
  onSaved,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const [clientsTarget, setClientsTarget] = useState<number | ''>(initialClientsTarget);
  const [targetAmount, setTargetAmount] = useState<number | ''>(initialEarningTargetNpr);
  const [currency, setCurrency] = useState<CurrencyCode>(CurrencyCode.NPR);
  const [periodYear, setPeriodYear] = useState(currentYear);
  const [periodMonth, setPeriodMonth] = useState(currentMonth);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (isOpen && profile) {
      setClientsTarget(initialClientsTarget || 5);
      setTargetAmount(initialEarningTargetNpr || 1000000);
      setCurrency(CurrencyCode.NPR);
    }
  }, [isOpen, profile, initialClientsTarget, initialEarningTargetNpr]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, loading, onClose]);

  if (!isOpen || !profile) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (targetAmount === '' || Number(targetAmount) <= 0) {
      showToast('Enter a valid monthly earning target', 'error');
      return;
    }
    if (clientsTarget === '' || Number(clientsTarget) <= 0) {
      showToast('Enter a valid client target count', 'error');
      return;
    }

    try {
      setLoading(true);
      await crmStore.setSalesTarget({
        userId: profile.id,
        periodYear,
        periodMonth,
        clientsTarget: Number(clientsTarget),
        targetAmountNpr:
          currency === CurrencyCode.USD ? Number(targetAmount) * 136.5 : Number(targetAmount),
        currency,
        setBy: user?.id || '',
      });

      window.dispatchEvent(new CustomEvent('crm-data-updated'));
      showToast(`Targets updated for ${profile.fullName || profile.full_name}`, 'success');
      onSaved();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to save target';
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="crm-modal-backdrop" onClick={() => !loading && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="set-target-title"
        className="crm-modal max-w-md"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <div>
            <h3 id="set-target-title" className="text-sm font-semibold text-slate-900">
              Set Monthly Targets
            </h3>
            <p className="text-xs text-slate-500">{profile.fullName || profile.full_name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            aria-label="Close modal"
            className="crm-icon-btn"
          >
            <X weight="bold" size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="crm-modal-body space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="target-year" className="crm-label">Year</label>
                <input
                  id="target-year"
                  type="number"
                  value={periodYear}
                  onChange={(e) => setPeriodYear(Number(e.target.value))}
                  className="crm-input w-full tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="target-month" className="crm-label">Month</label>
                <select
                  id="target-month"
                  value={periodMonth}
                  onChange={(e) => setPeriodMonth(Number(e.target.value))}
                  className="crm-select w-full"
                >
                  {MONTH_NAMES.map((name, idx) => (
                    <option key={idx + 1} value={idx + 1}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="target-clients" className="crm-label">
                Client Target <span className="text-rose-500">*</span>
              </label>
              <input
                id="target-clients"
                type="number"
                min="1"
                required
                value={clientsTarget}
                onChange={(e) => setClientsTarget(e.target.value === '' ? '' : Number(e.target.value))}
                placeholder="5"
                className="crm-input w-full font-mono tabular-nums"
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label htmlFor="target-earning" className="crm-label">
                  Earning Target <span className="text-rose-500">*</span>
                </label>
                <input
                  id="target-earning"
                  type="number"
                  min="0"
                  required
                  value={targetAmount}
                  onChange={(e) => setTargetAmount(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder="1000000"
                  className="crm-input w-full font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="target-currency" className="crm-label">Currency</label>
                <select
                  id="target-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                  className="crm-select w-full"
                >
                  <option value={CurrencyCode.NPR}>NPR</option>
                  <option value={CurrencyCode.USD}>USD</option>
                </select>
              </div>
            </div>
          </div>

          <div className="crm-modal-footer">
            <button type="button" onClick={onClose} disabled={loading} className="crm-btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={loading} className="crm-btn-primary">
              {loading && <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />}
              <span>{loading ? 'Saving...' : 'Save Targets'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
