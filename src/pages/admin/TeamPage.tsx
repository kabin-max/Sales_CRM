import React, { useState, useEffect, useRef } from 'react';
import {
  Plus,
  DotsThree,
  ArrowsLeftRight,
  Target,
  MagnifyingGlass,
  X,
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
  admin: 'Admin',
  marketing: 'Digital Marketing',
  hr: 'Human Resources',
  sales: 'Sales',
  finance: 'Finance',
  support: 'Support',
  ops: 'Support',
  accounts: 'Finance',
};

export const TeamPage: React.FC = () => {
  const { profile: currentUserProfile } = useAuth();
  const { showToast } = useToast();

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [performanceList, setPerformanceList] = useState<SalesPersonPerformance[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [targetModalState, setTargetModalState] = useState<{
    profile: Profile;
    clientsTarget: number;
    earningTargetNpr: number;
  } | null>(null);
  const [transferDefaultUser, setTransferDefaultUser] = useState<string | undefined>();

  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const headerMenuRef = useRef<HTMLDivElement>(null);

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
  }, [currentUserProfile?.id]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('[data-row-menu]')) {
        setOpenMenuId(null);
      }
      if (headerMenuRef.current && !headerMenuRef.current.contains(target)) {
        setShowHeaderMenu(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuId(null);
        setShowHeaderMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  const perfByUser = new Map(performanceList.map((p) => [p.userId, p]));

  const filteredProfiles = profiles.filter((p) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const fullName = (p.fullName || p.full_name || '').toLowerCase();
    const email = (p.email || '').toLowerCase();
    const roleName = (ROLE_DISPLAY_NAMES[p.role] || p.role).toLowerCase();
    return fullName.includes(q) || email.includes(q) || roleName.includes(q);
  });

  const activeCount = profiles.filter((p) => p.status !== UserStatus.DEACTIVATED).length;
  const salesCount = profiles.filter(
    (p) => p.role === UserRole.SALES && p.status !== UserStatus.DEACTIVATED
  ).length;
  const totalSimulated = performanceList.reduce((s, p) => s + p.totalSimulatedEarningNpr, 0);

  return (
    <div className="crm-page">
      {/* KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="crm-kpi-card">
          <span className="crm-kpi-label">Active Employees</span>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="crm-kpi-value">{activeCount}</span>
            <span className="text-xs text-slate-500 tabular-nums">{profiles.length} total</span>
          </div>
        </div>

        <div className="crm-kpi-card">
          <span className="crm-kpi-label">Sales Team</span>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="crm-kpi-value">{salesCount}</span>
            <span className="text-xs text-slate-500">Carrying monthly targets</span>
          </div>
        </div>

        <div className="crm-kpi-card">
          <span className="crm-kpi-label">Team Simulated Earnings</span>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="crm-kpi-value">{formatCurrency(totalSimulated, CurrencyCode.NPR)}</span>
            <span className="text-xs text-slate-500">This month</span>
          </div>
        </div>
      </div>

      {/* Main Directory & Targets Table */}
      <div className="crm-card overflow-visible">
        <div className="crm-toolbar">
          <div className="flex flex-1 flex-wrap items-center gap-2.5">
            <div className="relative w-full sm:w-64">
              <MagnifyingGlass
                aria-hidden="true"
                weight="bold"
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search employees"
                placeholder="Search name, email, or department..."
                className="crm-input w-full pl-8 pr-8"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X weight="bold" className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {isAdmin && (
            <div className="flex items-center gap-2">
              <div ref={headerMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setShowHeaderMenu((prev) => !prev)}
                  aria-label="More team actions"
                  aria-expanded={showHeaderMenu}
                  aria-haspopup="menu"
                  className="crm-btn-secondary px-2.5"
                >
                  <DotsThree aria-hidden="true" weight="bold" size={18} />
                </button>

                {showHeaderMenu && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-1.5 w-48 rounded-xl border border-slate-200 bg-white p-1 shadow-lg z-30"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowHeaderMenu(false);
                        setTransferDefaultUser(undefined);
                        setIsTransferOpen(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <ArrowsLeftRight aria-hidden="true" size={14} className="text-slate-400" />
                      <span>Reassign Portfolio</span>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setIsInviteOpen(true)}
                className="crm-btn-primary"
              >
                <Plus aria-hidden="true" weight="bold" size={14} />
                <span>Invite Member</span>
              </button>
            </div>
          )}
        </div>

        {loading ? (
          <div className="p-4 space-y-2.5">
            <div className="h-10 crm-skeleton" />
            <div className="h-10 crm-skeleton" />
            <div className="h-10 crm-skeleton" />
            <div className="h-10 crm-skeleton" />
          </div>
        ) : filteredProfiles.length === 0 ? (
          <div className="crm-empty">
            <h3 className="text-sm font-semibold text-slate-900">No employees found</h3>
            <p className="mt-1 text-xs text-slate-500">
              {searchQuery ? 'No team members match your search.' : 'Invite your first team member to get started.'}
            </p>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="crm-btn-secondary mt-3"
              >
                Clear search
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Department</th>
                  <th>Status</th>
                  <th>Client Target</th>
                  <th>Earning Target</th>
                  <th className="text-right">Simulated Earning</th>
                  {isAdmin && <th className="w-12 text-right"><span className="sr-only">Actions</span></th>}
                </tr>
              </thead>
              <tbody>
                {filteredProfiles.map((profile) => {
                  const isDeactivated = profile.status === UserStatus.DEACTIVATED;
                  const perf = perfByUser.get(profile.id);
                  const hasSalesTargets =
                    profile.role === UserRole.SALES ||
                    (perf?.totalSimulatedEarningNpr ?? 0) > 0 ||
                    (perf?.earningTargetNpr ?? 0) > 0;

                  const clientTarget = perf?.clientTarget ?? 5;
                  const onboardedClients = perf?.onboardedClientsCount ?? 0;
                  const earningTarget = perf?.earningTargetNpr ?? 0;
                  const confirmedEarning = perf?.confirmedEarningNpr ?? 0;
                  const totalSim = perf?.totalSimulatedEarningNpr ?? 0;

                  const clientPct =
                    clientTarget > 0
                      ? Math.min(100, Math.round((onboardedClients / clientTarget) * 100))
                      : 0;
                  const earningPct =
                    earningTarget > 0
                      ? Math.min(100, Math.round((confirmedEarning / earningTarget) * 100))
                      : 0;
                  const displayName = profile.fullName || profile.full_name || 'Team Member';

                  return (
                    <tr key={profile.id} className={isDeactivated ? 'opacity-60 bg-slate-50/40' : ''}>
                      <td>
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-900 text-xs font-semibold text-white">
                            {displayName.slice(0, 1).toUpperCase()}
                          </span>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">{displayName}</div>
                            <div className="text-[11px] text-slate-500 truncate">{profile.email}</div>
                          </div>
                        </div>
                      </td>

                      <td>
                        <span className="crm-badge crm-badge-neutral">
                          {ROLE_DISPLAY_NAMES[profile.role] || profile.role}
                        </span>
                      </td>

                      <td>
                        <span
                          className={`crm-badge ${
                            isDeactivated ? 'crm-badge-rose' : 'crm-badge-emerald'
                          }`}
                        >
                          {isDeactivated ? 'Inactive' : 'Active'}
                        </span>
                      </td>

                      <td>
                        {hasSalesTargets ? (
                          <div className="w-28">
                            <div className="flex items-center justify-between text-[11px] mb-1">
                              <span className="font-mono font-semibold tabular-nums text-slate-800">
                                {onboardedClients}/{clientTarget}
                              </span>
                              <span className="tabular-nums text-slate-400">{clientPct}%</span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-emerald-600"
                                style={{ width: `${clientPct}%` }}
                              />
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      <td>
                        {hasSalesTargets ? (
                          <div className="w-36">
                            <div className="flex items-center justify-between text-[11px] mb-1">
                              <span className="font-mono tabular-nums text-slate-700 truncate">
                                {formatCurrency(confirmedEarning, CurrencyCode.NPR)}
                              </span>
                              <span className="font-semibold tabular-nums text-slate-800 ml-1">
                                {earningPct}%
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-blue-600"
                                style={{ width: `${earningPct}%` }}
                              />
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>

                      <td className="text-right font-mono font-semibold tabular-nums text-slate-900">
                        {hasSalesTargets ? formatCurrency(totalSim, CurrencyCode.NPR) : <span className="text-slate-400 font-sans font-normal">—</span>}
                      </td>

                      {isAdmin && (
                        <td className="text-right" data-row-menu>
                          <div className="relative inline-block text-left">
                            <button
                              type="button"
                              onClick={() =>
                                setOpenMenuId((prev) => (prev === profile.id ? null : profile.id))
                              }
                              aria-label={`Actions for ${displayName}`}
                              aria-expanded={openMenuId === profile.id}
                              aria-haspopup="menu"
                              className="crm-icon-btn"
                            >
                              <DotsThree weight="bold" size={18} />
                            </button>

                            {openMenuId === profile.id && (
                              <div
                                role="menu"
                                className="absolute right-0 mt-1 w-44 rounded-xl border border-slate-200 bg-white p-1 shadow-lg z-30"
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    setTargetModalState({
                                      profile,
                                      clientsTarget: clientTarget,
                                      earningTargetNpr: earningTarget || 1000000,
                                    });
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <Target aria-hidden="true" size={14} className="text-slate-400" />
                                  <span>Set Targets</span>
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    setTransferDefaultUser(profile.id);
                                    setIsTransferOpen(true);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <ArrowsLeftRight aria-hidden="true" size={14} className="text-slate-400" />
                                  <span>Reassign Clients</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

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
