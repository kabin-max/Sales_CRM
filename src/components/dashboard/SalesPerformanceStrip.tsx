import React, { useEffect, useState } from 'react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { CurrencyCode, SalesPersonPerformance, UserStatus } from '../../types/crm';
import { formatCurrency } from '../../lib/formatters';
import { canViewDepartmentRecords } from '../../lib/rbac';

interface SalesPerformanceStripProps {
  compact?: boolean;
}

export const SalesPerformanceStrip: React.FC<SalesPerformanceStripProps> = ({ compact = false }) => {
  const { user, profile } = useAuth();
  const isAdmin = profile?.role === 'admin';
  const isSalesTeamLead = canViewDepartmentRecords(profile, 'sales') && !isAdmin;
  const [salesPeople, setSalesPeople] = useState<SalesPersonPerformance[]>([]);

  const loadSummary = async () => {
    try {
      const all = await crmStore.getSalesPerformanceSummary();
      const activeSales = all.filter(
        (p) => p.role === 'sales' && p.status !== UserStatus.DEACTIVATED
      );
      setSalesPeople(activeSales);
    } catch {
      // Non-blocking widget
    }
  };

  useEffect(() => {
    loadSummary();
    const handleUpdate = () => loadSummary();
    window.addEventListener('crm-data-updated', handleUpdate);
    return () => window.removeEventListener('crm-data-updated', handleUpdate);
  }, [user?.id]);

  if (salesPeople.length === 0) return null;

  return (
    <div className="crm-card overflow-hidden">
      <div className="crm-section-header">
        <h3 className="crm-section-title">
          {isAdmin
            ? 'Monthly Targets & Simulated Earnings'
            : isSalesTeamLead
              ? 'Team Monthly Targets'
              : 'My Monthly Targets'}
        </h3>
      </div>

      <div className={`grid grid-cols-1 ${compact ? 'md:grid-cols-3' : 'lg:grid-cols-3'} divide-y md:divide-y-0 md:divide-x divide-slate-100`}>
        {salesPeople.map((rep) => {
          const isMe = user?.id === rep.userId;
          const clientPct =
            rep.clientTarget > 0
              ? Math.min(100, Math.round((rep.onboardedClientsCount / rep.clientTarget) * 100))
              : 0;
          const earningPct =
            rep.earningTargetNpr > 0
              ? Math.min(100, Math.round((rep.confirmedEarningNpr / rep.earningTargetNpr) * 100))
              : 0;
          const clientTotalSimulated = rep.confirmedEarningNpr + rep.openClientDealsSimulatedNpr;

          return (
            <div
              key={rep.userId}
              className={`p-4 space-y-3.5 ${isMe ? 'bg-blue-50/20' : 'bg-white'}`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-900 text-[11px] font-semibold text-white">
                    {rep.fullName.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="text-xs font-semibold text-slate-900 truncate">{rep.fullName}</span>
                </div>
                {isMe && <span className="crm-badge crm-badge-blue">You</span>}
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                    <span>Clients</span>
                    <span className="tabular-nums font-semibold text-slate-900">
                      {rep.onboardedClientsCount}/{rep.clientTarget}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-600"
                      style={{ width: `${clientPct}%` }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                    <span>Earning Target</span>
                    <span className="tabular-nums font-semibold text-slate-900">{earningPct}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-blue-600"
                      style={{ width: `${earningPct}%` }}
                    />
                  </div>
                  <div className="mt-1 text-[11px] tabular-nums text-slate-500 truncate">
                    {formatCurrency(rep.confirmedEarningNpr, CurrencyCode.NPR)} /{' '}
                    {formatCurrency(rep.earningTargetNpr, CurrencyCode.NPR)}
                  </div>
                </div>
              </div>

              <div className="pt-2.5 border-t border-slate-100 space-y-1 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-700">Total Simulated Earning</span>
                  <span className="tabular-nums font-semibold text-slate-900">
                    {formatCurrency(rep.totalSimulatedEarningNpr, CurrencyCode.NPR)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>Client deals</span>
                  <span className="tabular-nums text-slate-700">
                    {formatCurrency(clientTotalSimulated, CurrencyCode.NPR)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>Open leads ({rep.activeLeadsCount})</span>
                  <span className="tabular-nums text-slate-700">
                    {formatCurrency(rep.leadsSimulatedNpr, CurrencyCode.NPR)}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
