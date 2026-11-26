import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  ArrowsLeftRight,
  Warning,
  CircleNotch,
  CheckCircle,
  Users,
  Handshake,
  CheckSquare,
} from '@phosphor-icons/react';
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
  const [reason, setReason] = useState('Employee Resignation & Handover');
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

  // Inventory Calculation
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
      showToast('Please select both source and destination team members', 'error');
      return;
    }
    if (fromUserId === toUserId) {
      showToast('Source and destination cannot be the same user', 'error');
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
        `Portfolio transferred successfully! Reassigned ${result.transferredClients} clients and ${result.transferredDeals} deals.`,
        'success'
      );
      onTransferred();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Portfolio transfer failed';
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 animate-in fade-in duration-150">
      <div
        className="relative w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50/80">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <ArrowsLeftRight weight="bold" size={22} />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Atomic Portfolio Transfer</h3>
              <p className="caption-5 text-slate-700">Zero data loss offboarding and client rebalancing</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200 hover:text-slate-600 transition-colors"
          >
            <X weight="bold" size={16} />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Departing / Reassigning Rep <span className="text-rose-500">*</span>
              </label>
              <select
                required
                value={fromUserId}
                onChange={(e) => setFromUserId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-900 focus:border-blue-500 focus:outline-none"
              >
                <option value="">Select source rep...</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.fullName} ({p.role}) - {p.status}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Receiving Active Rep <span className="text-rose-500">*</span>
              </label>
              <select
                required
                value={toUserId}
                onChange={(e) => setToUserId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-900 focus:border-blue-500 focus:outline-none"
              >
                <option value="">Select receiving rep...</option>
                {activeDestinationProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.fullName} ({p.role})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Live Inventory Preview */}
          {fromUserId && (
            <div className="rounded-xl border border-blue-100 bg-blue-50/50 p-4">
              <span className="caption-5 text-blue-900 uppercase tracking-wider font-bold">
                Portfolio Inventory to Transfer:
              </span>
              <div className="grid grid-cols-3 gap-3 mt-3 text-center">
                <div className="rounded-lg bg-white p-2 border border-blue-200/60 shadow-2xs">
                  <div className="flex items-center justify-center gap-1 text-[11px] text-slate-500">
                    <Users size={12} /> Clients
                  </div>
                  <div className="font-mono text-base font-bold text-slate-900 mt-0.5">
                    {inventory.clientsCount}
                  </div>
                </div>

                <div className="rounded-lg bg-white p-2 border border-blue-200/60 shadow-2xs">
                  <div className="flex items-center justify-center gap-1 text-[11px] text-slate-500">
                    <Handshake size={12} /> Deals
                  </div>
                  <div className="font-mono text-base font-bold text-blue-600 mt-0.5">
                    {inventory.dealsCount}
                  </div>
                </div>

                <div className="rounded-lg bg-white p-2 border border-blue-200/60 shadow-2xs">
                  <div className="flex items-center justify-center gap-1 text-[11px] text-slate-500">
                    <CheckSquare size={12} /> Pending
                  </div>
                  <div className="font-mono text-base font-bold text-slate-900 mt-0.5">
                    {inventory.tasksCount}
                  </div>
                </div>
              </div>

              <div className="mt-3 text-center text-xs font-mono font-semibold text-blue-900">
                Pipeline Value: {formatCurrency(inventory.dealsTotalNpr, 'NPR')}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Reason / Transfer Log
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Resignation, territory rebalance..."
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
            />
          </div>

          {/* Deactivation Checkbox */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={deactivateUser}
                onChange={(e) => setDeactivateUser(e.target.checked)}
                className="mt-0.5 rounded text-blue-600 focus:ring-blue-500 h-4 w-4"
              />
              <div className="text-xs">
                <span className="font-bold text-slate-900 block">
                  Deactivate departing user immediately
                </span>
                <span className="text-slate-600 text-[11px]">
                  Revokes access to Digo CRM to prevent any data or client list leakage.
                </span>
              </div>
            </label>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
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
              disabled={loading || !fromUserId || !toUserId}
              className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              {loading ? (
                <>
                  <CircleNotch weight="bold" className="h-4 w-4 animate-spin" />
                  <span>Transferring Portfolio...</span>
                </>
              ) : (
                <>
                  <ArrowsLeftRight weight="bold" size={14} />
                  <span>Execute Atomic Transfer</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
