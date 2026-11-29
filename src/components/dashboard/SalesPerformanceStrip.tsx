import React, { useEffect, useState } from 'react';
import { Users, TrendUp, Target, CurrencyCircleDollar } from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { CurrencyCode, SalesPersonPerformance, UserStatus } from '../../types/crm';
import { formatCurrency } from '../../lib/formatters';

interface SalesPerformanceStripProps {
  compact?: boolean;
}

export const SalesPerformanceStrip: React.FC<SalesPerformanceStripProps> = ({ compact = false }) => {
  const { user } = useAuth();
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
  }, []);

  if (salesPeople.length === 0) return null;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <Target weight="duotone" className="h-4 w-4 text-blue-600" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
            Sales Team Targets &amp; Simulated Earnings (This Month)
          </h3>
        </div>
        <span className="text-[11px] text-slate-500">
          Simulated earning combines onboarded client deals and open leads
        </span>
      </div>

      <div className={`grid grid-cols-1 ${compact ? 'md:grid-cols-3' : 'lg:grid-cols-3'} gap-3.5`}>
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
              className={`rounded-xl border p-3.5 transition-all ${
                isMe
                  ? 'border-blue-300 bg-blue-50/30 ring-1 ring-blue-500/15'
                  : 'border-slate-200 bg-slate-50/40'
              }`}
            >
              {/* Salesperson Name */}
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/70">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-xs font-bold text-white">
                    {rep.fullName.slice(0, 1).toUpperCase()}
                  </div>
                  <span className="text-xs font-bold text-slate-900 truncate">{rep.fullName}</span>
                </div>
                {isMe && (
                  <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                    You
                  </span>
                )}
              </div>

              {/* Client Target & Earning Target */}
              <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="flex items-center justify-between text-[11px] text-slate-600 mb-1">
                    <span className="flex items-center gap-1 font-medium">
                      <Users weight="bold" className="h-3 w-3 text-emerald-600" />
                      Client Target
                    </span>
                    <span className="font-mono font-bold text-slate-900">
                      {rep.onboardedClientsCount}/{rep.clientTarget}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-500 transition-all"
                      style={{ width: `${clientPct}%` }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[11px] text-slate-600 mb-1">
                    <span className="flex items-center gap-1 font-medium">
                      <CurrencyCircleDollar weight="bold" className="h-3 w-3 text-blue-600" />
                      Earning Target
                    </span>
                    <span className="font-mono font-bold text-slate-900">{earningPct}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-blue-600 transition-all"
                      style={{ width: `${earningPct}%` }}
                    />
                  </div>
                  <div className="mt-1 text-[10px] font-mono text-slate-600 truncate">
                    {formatCurrency(rep.confirmedEarningNpr, CurrencyCode.NPR)} /{' '}
                    {formatCurrency(rep.earningTargetNpr, CurrencyCode.NPR)}
                  </div>
                </div>
              </div>

              {/* Total Simulated Earning */}
              <div className="mt-3 rounded-lg border border-indigo-200/80 bg-white px-3 py-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1 text-[11px] font-semibold text-indigo-900">
                    <TrendUp weight="bold" className="h-3.5 w-3.5 text-indigo-600" />
                    Total Simulated Earning
                  </span>
                  <span className="font-mono text-xs font-extrabold text-indigo-700">
                    {formatCurrency(rep.totalSimulatedEarningNpr, CurrencyCode.NPR)}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-500">
                  <span>
                    Onboarded Clients: <strong className="font-mono text-slate-700">{formatCurrency(clientTotalSimulated, CurrencyCode.NPR)}</strong>
                  </span>
                  <span>
                    Leads ({rep.activeLeadsCount}): <strong className="font-mono text-slate-700">{formatCurrency(rep.leadsSimulatedNpr, CurrencyCode.NPR)}</strong>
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
