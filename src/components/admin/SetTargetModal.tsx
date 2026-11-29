import React, { useState, useEffect } from 'react';
import { X, Target, CircleNotch, Check } from '@phosphor-icons/react';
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

  if (!isOpen || !profile) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (targetAmount === '' || Number(targetAmount) <= 0) {
      showToast('Please enter a valid monthly earning target', 'error');
      return;
    }
    if (clientsTarget === '' || Number(clientsTarget) <= 0) {
      showToast('Please enter a valid client target count', 'error');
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
      showToast(`Monthly client & earning targets updated for ${profile.fullName}`, 'success');
      onSaved();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to save target';
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 animate-in fade-in duration-150">
      <div
        className="relative w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
              <Target weight="bold" size={20} />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Set Monthly Targets</h3>
              <p className="caption-5 text-slate-700">
                Client &amp; earning goals for {profile.fullName || profile.full_name}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100"
          >
            <X weight="bold" size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Year</label>
              <input
                type="number"
                value={periodYear}
                onChange={(e) => setPeriodYear(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Month</label>
              <select
                value={periodMonth}
                onChange={(e) => setPeriodMonth(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>
                    Month {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Target Number of Clients to Onboard <span className="text-rose-500">*</span>
            </label>
            <input
              type="number"
              min="1"
              required
              value={clientsTarget}
              onChange={(e) => setClientsTarget(e.target.value === '' ? '' : Number(e.target.value))}
              placeholder="5"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-mono text-slate-900 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Target Monthly Earning <span className="text-rose-500">*</span>
              </label>
              <input
                type="number"
                min="0"
                required
                value={targetAmount}
                onChange={(e) => setTargetAmount(e.target.value === '' ? '' : Number(e.target.value))}
                placeholder="1200000"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-mono text-slate-900 focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Currency</label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none"
              >
                <option value={CurrencyCode.NPR}>NPR (Rs.)</option>
                <option value={CurrencyCode.USD}>USD ($)</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700"
            >
              {loading ? (
                <>
                  <CircleNotch weight="bold" className="h-4 w-4 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Check weight="bold" size={14} />
                  <span>Save Targets</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
