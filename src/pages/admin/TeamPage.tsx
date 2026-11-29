import React, { useState, useEffect } from 'react';
import {
  UserPlus,
  ArrowsLeftRight,
  Target,
  EnvelopeSimple,
  TrendUp,
  Users,
  CurrencyCircleDollar,
} from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  Profile,
  SalesPersonPerformance,
  UserRole,
  UserStatus,
  CurrencyCode,
} from '../../types/crm';
import { formatCurrency } from '../../lib/formatters';
import { InviteUserModal } from '../../components/admin/InviteUserModal';
import { SetTargetModal } from '../../components/admin/SetTargetModal';
import { PortfolioTransferModal } from '../../components/admin/PortfolioTransferModal';

const ROLE_DISPLAY_NAMES: Record<UserRole, string> = {
  admin: 'Manager (Admin)',
  sales: 'Sales Person',
  ops: 'Delivery Team',
  accounts: 'Accounts & Billing',
};

export const TeamPage: React.FC = () => {
  const { profile: currentUserProfile } = useAuth();
  const { showToast } = useToast();

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [performanceList, setPerformanceList] = useState<SalesPersonPerformance[]>([]);
  const [loading, setLoading] = useState(true);

  // Modals
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [targetModalState, setTargetModalState] = useState<{
    profile: Profile;
    clientsTarget: number;
    earningTargetNpr: number;
  } | null>(null);
  const [transferDefaultUser, setTransferDefaultUser] = useState<string | undefined>();

  const isAdmin = currentUserProfile?.role === UserRole.ADMIN;
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const loadData = async () => {
    try {
      setLoading(true);
      const [allProfiles, perf] = await Promise.all([
        crmStore.getProfiles(),
        crmStore.getSalesPerformanceSummary(currentYear, currentMonth),
      ]);
      setProfiles(allProfiles);
      setPerformanceList(perf);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load team details';
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    const handleUpdate = () => loadData();
    window.addEventListener('crm-data-updated', handleUpdate);
    return () => window.removeEventListener('crm-data-updated', handleUpdate);
  }, []);

  const perfByUser = new Map(performanceList.map((p) => [p.userId, p]));

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-y-auto">
      {/* Top Banner */}
      <div className="border-b border-slate-200 bg-white px-6 py-4 shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <p className="caption-5 text-slate-600">
            View each sales person&apos;s client target, earning target, and total simulated earnings from leads &amp; onboarded clients
          </p>

          {isAdmin && (
            <div className="flex items-center gap-3">
              <button
                onClick={() => {
                  setTransferDefaultUser(undefined);
                  setIsTransferOpen(true);
                }}
                className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors shadow-2xs"
              >
                <ArrowsLeftRight weight="bold" size={14} className="text-blue-600" />
                <span>Reassign Clients</span>
              </button>

              <button
                onClick={() => setIsInviteOpen(true)}
                className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 transition-colors"
              >
                <UserPlus weight="bold" size={14} />
                <span>Invite Team Member</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Main Roster Container */}
      <div className="p-6 space-y-6 max-w-6xl mx-auto w-full">
        <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
          <div className="border-b border-slate-200 bg-slate-50/80 px-6 py-4 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Team Members, Monthly Targets &amp; Simulated Earnings</h3>
              <p className="caption-5 text-slate-700">
                Target Month: {currentYear} / Month {currentMonth}
              </p>
            </div>
            <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 font-mono">
              {profiles.length} Members
            </span>
          </div>

          {loading ? (
            <div className="p-12 text-center text-xs text-slate-500">Loading team list...</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {profiles.map((profile) => {
                const isDeactivated = profile.status === UserStatus.DEACTIVATED;
                const perf = perfByUser.get(profile.id);
                const clientTarget = perf?.clientTarget ?? 5;
                const onboardedClients = perf?.onboardedClientsCount ?? 0;
                const earningTarget = perf?.earningTargetNpr ?? 0;
                const confirmedEarning = perf?.confirmedEarningNpr ?? 0;
                const clientDealsSimulated = confirmedEarning + (perf?.openClientDealsSimulatedNpr ?? 0);
                const leadsSimulated = perf?.leadsSimulatedNpr ?? 0;
                const totalSimulated = perf?.totalSimulatedEarningNpr ?? 0;
                const activeLeads = perf?.activeLeadsCount ?? 0;

                const clientProgressPct =
                  clientTarget > 0 ? Math.min(100, Math.round((onboardedClients / clientTarget) * 100)) : 0;
                const earningProgressPct =
                  earningTarget > 0 ? Math.min(100, Math.round((confirmedEarning / earningTarget) * 100)) : 0;

                return (
                  <div
                    key={profile.id}
                    className={`flex flex-col lg:flex-row lg:items-center justify-between p-6 gap-5 transition-colors ${
                      isDeactivated ? 'bg-slate-50/70 opacity-60' : 'hover:bg-slate-50/40'
                    }`}
                  >
                    {/* User Identity */}
                    <div className="flex items-start gap-3.5 min-w-[220px]">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-sm font-bold text-white shadow-xs">
                        {(profile.fullName || profile.full_name || 'U').slice(0, 1)}
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-sm font-bold text-slate-900">
                            {profile.fullName || profile.full_name || 'Team Member'}
                          </h4>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                              isDeactivated
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {isDeactivated ? 'Inactive' : 'Active'}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                            {ROLE_DISPLAY_NAMES[profile.role] || profile.role}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-3 text-xs text-slate-500">
                          <span className="flex items-center gap-1">
                            <EnvelopeSimple size={14} />
                            {profile.email}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Targets & Simulated Earnings (shown for Sales & anyone carrying targets/deals) */}
                    {(profile.role === UserRole.SALES || totalSimulated > 0 || earningTarget > 0) && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 flex-1 max-w-2xl">
                        {/* 1. Client Target */}
                        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                          <div className="flex items-center justify-between text-xs mb-1">
                            <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                              <Users weight="bold" className="h-3.5 w-3.5 text-emerald-600" />
                              Client Target
                            </span>
                            <span className="font-mono font-bold text-slate-900">
                              {onboardedClients} / {clientTarget}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className="h-full bg-emerald-500 rounded-full transition-all"
                              style={{ width: `${clientProgressPct}%` }}
                            />
                          </div>
                          <div className="mt-1 text-[10px] text-slate-500">
                            {onboardedClients} onboarded • {activeLeads} open leads
                          </div>
                        </div>

                        {/* 2. Earning Target */}
                        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                          <div className="flex items-center justify-between text-xs mb-1">
                            <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                              <CurrencyCircleDollar weight="bold" className="h-3.5 w-3.5 text-blue-600" />
                              Earning Target
                            </span>
                            <span className="font-mono font-bold text-slate-900">{earningProgressPct}%</span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className="h-full bg-blue-600 rounded-full transition-all"
                              style={{ width: `${earningProgressPct}%` }}
                            />
                          </div>
                          <div className="mt-1 text-[10px] font-mono text-slate-600 truncate">
                            {formatCurrency(confirmedEarning, CurrencyCode.NPR)} /{' '}
                            {formatCurrency(earningTarget, CurrencyCode.NPR)}
                          </div>
                        </div>

                        {/* 3. Total Simulated Earning */}
                        <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3">
                          <div className="flex items-center justify-between text-xs">
                            <span className="flex items-center gap-1 text-[11px] font-semibold text-indigo-900">
                              <TrendUp weight="bold" className="h-3.5 w-3.5 text-indigo-600" />
                              Simulated Earning
                            </span>
                          </div>
                          <div className="mt-1 font-mono text-sm font-extrabold text-indigo-700">
                            {formatCurrency(totalSimulated, CurrencyCode.NPR)}
                          </div>
                          <div className="mt-0.5 text-[10px] text-slate-600 leading-tight">
                            Clients: {formatCurrency(clientDealsSimulated, CurrencyCode.NPR)} • Leads:{' '}
                            {formatCurrency(leadsSimulated, CurrencyCode.NPR)}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Admin Action Menu */}
                    {isAdmin && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() =>
                            setTargetModalState({
                              profile,
                              clientsTarget: clientTarget,
                              earningTargetNpr: earningTarget || 1000000,
                            })
                          }
                          className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors shadow-2xs"
                          title="Set Monthly Client & Earning Target"
                        >
                          <Target weight="bold" size={12} className="text-amber-600" />
                          <span>Set Targets</span>
                        </button>

                        <button
                          onClick={() => {
                            setTransferDefaultUser(profile.id);
                            setIsTransferOpen(true);
                          }}
                          className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-700 transition-colors shadow-2xs"
                          title="Reassign Clients to Another Sales Person"
                        >
                          <ArrowsLeftRight weight="bold" size={12} className="text-blue-600" />
                          <span>Reassign</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Modals */}
      <InviteUserModal
        isOpen={isInviteOpen}
        onClose={() => setIsInviteOpen(false)}
        onInvited={() => {
          setIsInviteOpen(false);
          loadData();
        }}
      />

      <SetTargetModal
        isOpen={!!targetModalState}
        profile={targetModalState?.profile || null}
        initialClientsTarget={targetModalState?.clientsTarget}
        initialEarningTargetNpr={targetModalState?.earningTargetNpr}
        onClose={() => setTargetModalState(null)}
        onSaved={() => {
          setTargetModalState(null);
          loadData();
        }}
      />

      <PortfolioTransferModal
        isOpen={isTransferOpen}
        defaultDepartingUserId={transferDefaultUser}
        onClose={() => setIsTransferOpen(false)}
        onTransferred={() => {
          setIsTransferOpen(false);
          loadData();
        }}
      />
    </div>
  );
};
