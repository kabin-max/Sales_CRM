import React, { useState, useEffect, useMemo } from 'react';
import {
  ShieldCheck,
  UserPlus,
  ArrowsLeftRight,
  Target,
  UserCheck,
  UserMinus,
  EnvelopeSimple,
  CurrencyCircleDollar,
  Handshake,
  Users,
} from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { Profile, Client, Deal, SalesTarget, UserRole, UserStatus } from '../../types/crm';
import { formatCurrency } from '../../lib/formatters';
import { InviteUserModal } from '../../components/admin/InviteUserModal';
import { SetTargetModal } from '../../components/admin/SetTargetModal';
import { PortfolioTransferModal } from '../../components/admin/PortfolioTransferModal';

export const TeamPage: React.FC = () => {
  const { profile: currentUserProfile } = useAuth();
  const { showToast } = useToast();

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [targets, setTargets] = useState<SalesTarget[]>([]);
  const [loading, setLoading] = useState(true);

  // Modals
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [targetModalProfile, setTargetModalProfile] = useState<Profile | null>(null);
  const [transferDefaultUser, setTransferDefaultUser] = useState<string | undefined>();

  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const loadData = async () => {
    try {
      setLoading(true);
      const [allProfiles, allClients, allDeals, allTargets] = await Promise.all([
        crmStore.getProfiles(),
        crmStore.getClients(),
        crmStore.getDeals(),
        crmStore.getSalesTargets(currentYear, currentMonth),
      ]);
      setProfiles(allProfiles);
      setClients(allClients);
      setDeals(allDeals);
      setTargets(allTargets);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load team data';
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

  // Compute team metrics per profile
  const repStats = useMemo(() => {
    return profiles.map((p) => {
      const userClients = clients.filter((c) => (c.ownerId || c.owner_id) === p.id);
      const userDeals = deals.filter((d) => (d.ownerId || d.owner_id) === p.id);
      const wonDeals = userDeals.filter((d) => d.stage === 'won');

      const wonTotalNpr = wonDeals.reduce((sum, d) => {
        const val = d.value || d.deal_value || 0;
        return sum + (d.currency === 'USD' ? val * 136.5 : val);
      }, 0);

      const target = targets.find((t) => (t.userId || t.user_id) === p.id);
      const targetAmount = target?.targetAmountNpr || target?.revenue_target_npr || 0;
      const progressPercent = targetAmount > 0 ? Math.min(Math.round((wonTotalNpr / targetAmount) * 100), 100) : 0;

      return {
        profile: p,
        clientsCount: userClients.length,
        dealsCount: userDeals.length,
        wonTotalNpr,
        targetAmount,
        progressPercent,
      };
    });
  }, [profiles, clients, deals, targets]);

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-y-auto">
      {/* Top Banner */}
      <div className="border-b border-slate-200 bg-white px-6 py-4 shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="heading-3 text-slate-900 flex items-center gap-2">
              <ShieldCheck weight="bold" className="text-blue-600" />
              <span>Team & Quota Governance</span>
            </h1>
            <p className="caption-5 text-slate-700 mt-0.5">
              Manage rep quotas, Google Workspace invitations, and atomic portfolio transfers
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                setTransferDefaultUser(undefined);
                setIsTransferOpen(true);
              }}
              className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors shadow-2xs"
            >
              <ArrowsLeftRight weight="bold" size={14} className="text-blue-600" />
              <span>Transfer Portfolio Wizard</span>
            </button>

            <button
              onClick={() => setIsInviteOpen(true)}
              className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 transition-colors"
            >
              <UserPlus weight="bold" size={14} />
              <span>Invite Team Member</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Roster Container */}
      <div className="p-6 space-y-6 max-w-6xl mx-auto w-full">
        <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
          <div className="border-b border-slate-200 bg-slate-50/80 px-6 py-4 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Sales Representatives & Admins</h3>
              <p className="caption-5 text-slate-700">Monthly Target Period: {currentYear} / Month {currentMonth}</p>
            </div>
            <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 font-mono">
              {profiles.length} Accounts
            </span>
          </div>

          {loading ? (
            <div className="p-12 text-center text-xs text-slate-500">Loading team roster...</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {repStats.map(({ profile, clientsCount, dealsCount, wonTotalNpr, targetAmount, progressPercent }) => {
                const isDeactivated = profile.status === UserStatus.DEACTIVATED;

                return (
                  <div
                    key={profile.id}
                    className={`flex flex-col md:flex-row md:items-center justify-between p-6 gap-4 transition-colors ${
                      isDeactivated ? 'bg-slate-50/70 opacity-60' : 'hover:bg-slate-50/40'
                    }`}
                  >
                    {/* User Identity */}
                    <div className="flex items-start gap-3.5">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-sm font-bold text-white shadow-xs">
                        {(profile.fullName || profile.full_name || 'U').slice(0, 1)}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="text-sm font-bold text-slate-900">{profile.fullName || profile.full_name || 'Team Member'}</h4>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                              isDeactivated
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {profile.status}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 capitalize">
                            {profile.role}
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

                    {/* Portfolio Count & Quota Progress */}
                    <div className="flex items-center gap-6">
                      <div className="text-right">
                        <span className="caption-5 text-slate-700 uppercase tracking-wider block">Portfolio</span>
                        <span className="text-xs font-semibold text-slate-800">
                          {clientsCount} Clients • {dealsCount} Deals
                        </span>
                      </div>

                      <div className="w-48 text-right">
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="caption-5 text-slate-700 uppercase tracking-wider">Target Quota</span>
                          <span className="font-mono font-bold text-slate-900">{progressPercent}%</span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className="h-full bg-blue-600 rounded-full transition-all duration-500"
                            style={{ width: `${progressPercent}%` }}
                          />
                        </div>
                        <div className="caption-5 font-mono text-slate-700 mt-1">
                          {formatCurrency(wonTotalNpr, 'NPR')} / {formatCurrency(targetAmount, 'NPR')}
                        </div>
                      </div>

                      {/* Action Menu */}
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setTargetModalProfile(profile)}
                          className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors shadow-2xs"
                          title="Configure Monthly Target"
                        >
                          <Target weight="bold" size={12} className="text-amber-600" />
                          <span>Set Quota</span>
                        </button>

                        <button
                          onClick={() => {
                            setTransferDefaultUser(profile.id);
                            setIsTransferOpen(true);
                          }}
                          className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-700 transition-colors shadow-2xs"
                          title="Transfer Portfolio & Handover"
                        >
                          <ArrowsLeftRight weight="bold" size={12} className="text-blue-600" />
                          <span>Handover</span>
                        </button>
                      </div>
                    </div>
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
        isOpen={!!targetModalProfile}
        profile={targetModalProfile}
        onClose={() => setTargetModalProfile(null)}
        onSaved={() => {
          setTargetModalProfile(null);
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
