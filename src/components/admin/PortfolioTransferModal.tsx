import React, { useState, useEffect, useMemo } from 'react';
import { X, CircleNotch, Warning } from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { Profile, Client, Deal, Activity, UserStatus } from '../../types/crm';
import { formatCurrency } from '../../lib/formatters';

interface PortfolioTransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  onTransferred: () => void;
  defaultDepartingUserId?: string;
}

export const PortfolioTransferModal: React.FC<PortfolioTransferModalProps> = ({
  isOpen,
  onClose,
  onTransferred,
  defaultDepartingUserId,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);

  const [fromUserId, setFromUserId] = useState(defaultDepartingUserId || '');
  const [toUserId, setToUserId] = useState('');
  const [deactivateUser, setDeactivateUser] = useState(true);
  const [reason, setReason] = useState('Employee Handover');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (isOpen) {
      crmStore.getProfiles().then(setProfiles);
      crmStore.getClients().then(setClients);
      crmStore.getDeals().then(setDeals);
      crmStore.getActivities().then(setActivities);

      if (defaultDepartingUserId) {
        setFromUserId(defaultDepartingUserId);
      }
    }
  }, [isOpen, defaultDepartingUserId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, loading, onClose]);

  const inventory = useMemo(() => {
    if (!fromUserId) return { clientsCount: 0, dealsCount: 0, dealsTotalNpr: 0, tasksCount: 0 };

    const userClients = clients.filter((c) => c.ownerId === fromUserId);
    const userDeals = deals.filter((d) => d.ownerId === fromUserId);
    const userTasks = activities.filter((a) => a.performedBy === fromUserId && !a.isCompleted);

    const totalNpr = userDeals.reduce((sum, d) => {
      const val = d.deal_value ?? d.value ?? 0;
      return sum + (d.currency === 'USD' ? val * 136.5 : val);
    }, 0);

    return {
      clientsCount: userClients.length,
      dealsCount: userDeals.length,
      dealsTotalNpr: totalNpr,
      tasksCount: userTasks.length,
    };
  }, [fromUserId, clients, deals, activities]);

  if (!isOpen) return null;

  const activeDestinationProfiles = profiles.filter(
    (p) => p.id !== fromUserId && p.status === UserStatus.ACTIVE
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fromUserId || !toUserId) {
      showToast('Select both current and new owner', 'error');
      return;
    }
    if (fromUserId === toUserId) {
      showToast('Current and new owner must be different', 'error');
      return;
    }

    try {
      setLoading(true);
      const result = await crmStore.transferUserPortfolio({
        fromUserId,
        toUserId,
        deactivateSourceUser: deactivateUser,
        reason: reason.trim() || undefined,
        performedBy: user?.id || '',
      });

      showToast(
        `Reassigned ${result.transferredClients} clients and ${result.transferredDeals} deals.`,
        'success'
      );
      onTransferred();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Reassignment failed';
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
        aria-labelledby="transfer-modal-title"
        className="crm-modal max-w-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <h3 id="transfer-modal-title" className="text-sm font-semibold text-slate-900">
            Reassign Client Portfolio
          </h3>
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
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="transfer-from" className="crm-label">
                  From Member <span className="text-rose-500">*</span>
                </label>
                <select
                  id="transfer-from"
                  required
                  value={fromUserId}
                  onChange={(e) => setFromUserId(e.target.value)}
                  className="crm-select w-full"
                >
                  <option value="">Select member...</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName} ({p.role})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="transfer-to" className="crm-label">
                  To Active Member <span className="text-rose-500">*</span>
                </label>
                <select
                  id="transfer-to"
                  required
                  value={toUserId}
                  onChange={(e) => setToUserId(e.target.value)}
                  className="crm-select w-full"
                >
                  <option value="">Select member...</option>
                  {activeDestinationProfiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName} ({p.role})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {fromUserId && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <div className="grid grid-cols-3 divide-x divide-slate-200 text-center text-xs">
                  <div>
                    <div className="text-[11px] text-slate-500">Clients</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {inventory.clientsCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Deals</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {inventory.dealsCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Open Tasks</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                      {inventory.tasksCount}
                    </div>
                  </div>
                </div>
                <div className="border-t border-slate-200/70 pt-2 flex items-center justify-between text-xs">
                  <span className="text-slate-500">Total Deal Value</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {formatCurrency(inventory.dealsTotalNpr, 'NPR')}
                  </span>
                </div>
              </div>
            )}

            <div>
              <label htmlFor="transfer-reason" className="crm-label">Reason</label>
              <input
                id="transfer-reason"
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Resignation or territory change"
                className="crm-input w-full"
              />
            </div>

            <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deactivateUser}
                  onChange={(e) => setDeactivateUser(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <div className="text-xs">
                  <span className="font-semibold text-amber-950 flex items-center gap-1.5">
                    <Warning aria-hidden="true" weight="fill" className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                    Deactivate departing member immediately
                  </span>
                  <span className="mt-0.5 block text-[11px] text-amber-800">
                    Revokes sign-in and workspace access as soon as records are reassigned.
                  </span>
                </div>
              </label>
            </div>
          </div>

          <div className="crm-modal-footer">
            <button type="button" onClick={onClose} disabled={loading} className="crm-btn-secondary">
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || !fromUserId || !toUserId}
              className={deactivateUser ? 'crm-btn-danger' : 'crm-btn-primary'}
            >
              {loading && <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />}
              <span>{loading ? 'Reassigning...' : deactivateUser ? 'Reassign & Deactivate' : 'Reassign Portfolio'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
