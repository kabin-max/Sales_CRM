import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  DotsThree,
  ArrowsLeftRight,
  Target,
  MagnifyingGlass,
  X,
  EnvelopeSimple,
  CheckCircle,
  XCircle,
  Key,
  UserPlus,
  PencilSimple,
  Crown,
  Prohibit,
} from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  DEPARTMENTS,
  departmentDisplayName,
  isAdminProfile,
  orgRoleDisplayName,
  resolveDepartmentCode,
  resolveOrgRole,
} from '../../lib/rbac';
import {
  Profile,
  SalesPersonPerformance,
  UserRole,
  UserStatus,
  CurrencyCode,
  type DepartmentCode,
  type OrgRole,
  type EmailProvisioningRequest,
} from '../../types/crm';
import { formatCurrency } from '../../lib/formatters';
import { AddUserModal } from '../../components/admin/AddUserModal';
import { SetTargetModal } from '../../components/admin/SetTargetModal';
import { PortfolioTransferModal } from '../../components/admin/PortfolioTransferModal';
import { ProvisionEmailModal } from '../../components/admin/ProvisionEmailModal';
import {
  filterTeamProfiles,
  parseTeamDepartmentFilter,
  parseTeamStatusFilter,
  teamFilterStatusLabel,
  type TeamDepartmentFilter,
  type TeamStatusFilter,
} from '../../lib/teamFilters';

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
  const [emailRequests, setEmailRequests] = useState<EmailProvisioningRequest[]>([]);
  const [showRequestHistory, setShowRequestHistory] = useState(false);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  const [isAddUserOpen, setIsAddUserOpen] = useState(false);
  const [provisionModalState, setProvisionModalState] = useState<{
    isOpen: boolean;
    request: EmailProvisioningRequest | null;
  }>({ isOpen: false, request: null });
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
  const [editUserState, setEditUserState] = useState<{
    profile: Profile;
    fullName: string;
    departmentCode: DepartmentCode;
    orgRole: OrgRole;
    jobTitle: string;
    phone: string;
    saving: boolean;
  } | null>(null);

  const [searchParams, setSearchParams] = useSearchParams();
  const departmentFilter = parseTeamDepartmentFilter(searchParams.get('department'));
  const statusFilter = parseTeamStatusFilter(searchParams.get('status'));

  const updateDrilldownFilter = (
    key: 'department' | 'status',
    value: TeamDepartmentFilter | TeamStatusFilter,
  ) => {
    const next = new URLSearchParams(searchParams);
    const encoded =
      key === 'status'
        ? value === 'inactive'
          ? 'deactivated'
          : value
        : value;
    if (encoded === 'all') {
      next.delete(key);
    } else {
      next.set(key, encoded);
    }
    setSearchParams(next, { replace: true });
  };

  const clearDrilldownFilters = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('department');
    next.delete('status');
    setSearchParams(next, { replace: true });
  };

  const isAdmin = isAdminProfile(currentUserProfile);
  const ownDepartment = resolveDepartmentCode(currentUserProfile);
  const operationalDepartments = DEPARTMENTS.filter(
    (d): d is (typeof DEPARTMENTS)[number] & { code: Exclude<DepartmentCode, 'admin'> } =>
      d.code !== 'admin' && (isAdmin || d.code === ownDepartment)
  );
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const loadData = async () => {
    try {
      setLoading(true);
      const [allProfiles, perf, requests] = await Promise.all([
        crmStore.getProfiles(),
        crmStore.getSalesPerformanceSummary(currentYear, currentMonth),
        isAdmin ? crmStore.getEmailProvisioningRequests().catch(() => []) : Promise.resolve([]),
      ]);
      setProfiles(allProfiles);
      setPerformanceList(perf);
      setEmailRequests(requests);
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

  // Team Leads only see members of their own department.
  const scopedProfiles = isAdmin
    ? profiles
    : profiles.filter((p) => resolveDepartmentCode(p) === ownDepartment);

  const filteredProfiles = filterTeamProfiles(scopedProfiles, {
    department: departmentFilter,
    status: statusFilter,
    search: searchQuery,
  });
  const hasDrilldownFilters = departmentFilter !== 'all' || statusFilter !== 'all';

  const activeCount = scopedProfiles.filter((p) => p.status !== UserStatus.DEACTIVATED).length;
  const salesCount = scopedProfiles.filter(
    (p) => resolveDepartmentCode(p) === 'sales' && p.status !== UserStatus.DEACTIVATED
  ).length;
  const totalSimulated = performanceList.reduce((s, p) => s + p.totalSimulatedEarningNpr, 0);
  const pendingEmailRequests = emailRequests.filter((r) => r.status === 'pending');
  const historyEmailRequests = emailRequests.filter((r) => r.status !== 'pending');

  const handleRejectRequest = async (req: EmailProvisioningRequest) => {
    const reason = window.prompt(`Reason for rejecting email request for ${req.full_name}:`, 'Incomplete details');
    if (reason === null) return;
    try {
      await crmStore.rejectEmailProvisioningRequest(req.id, reason);
      showToast(`Rejected email request for ${req.full_name}`, 'info');
      loadData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to reject request';
      showToast(msg, 'error');
    }
  };

  const handleAssignLead = async (
    deptCode: Exclude<DepartmentCode, 'admin'>,
    userId: string | null
  ) => {
    try {
      await crmStore.assignDepartmentTeamLead(deptCode, userId);
      showToast(
        userId
          ? `Updated ${departmentDisplayName(deptCode)} Team Lead`
          : `Cleared ${departmentDisplayName(deptCode)} Team Lead`,
        'success'
      );
      loadData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to assign team lead';
      showToast(msg, 'error');
    }
  };

  const handleToggleUserStatus = async (targetProfile: Profile) => {
    const nextActive = targetProfile.status === UserStatus.DEACTIVATED;
    try {
      await crmStore.setUserActiveStatus(targetProfile.id, nextActive);
      showToast(
        `${nextActive ? 'Activated' : 'Deactivated'} ${
          targetProfile.fullName || targetProfile.full_name || targetProfile.email
        }`,
        'success'
      );
      loadData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update employee status';
      showToast(msg, 'error');
    }
  };

  const handleSaveEditUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editUserState) return;
    try {
      setEditUserState((prev) => (prev ? { ...prev, saving: true } : prev));
      await crmStore.updateEmployeeRoleAndDepartment(editUserState.profile.id, {
        fullName: editUserState.fullName.trim() || undefined,
        departmentCode: editUserState.departmentCode,
        orgRole: editUserState.orgRole,
        jobTitle: editUserState.jobTitle.trim() || undefined,
        phone: editUserState.phone.trim() || undefined,
      });
      showToast('Updated employee role & department', 'success');
      setEditUserState(null);
      loadData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update employee';
      showToast(msg, 'error');
      setEditUserState((prev) => (prev ? { ...prev, saving: false } : prev));
    }
  };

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

      {/* HR Email Provisioning Requests */}
      {isAdmin && (pendingEmailRequests.length > 0 || historyEmailRequests.length > 0) && (
        <div className="crm-card overflow-hidden">
          <div className="crm-section-header flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <EnvelopeSimple weight="duotone" size={18} className="text-blue-600" />
              <h2 className="crm-section-title">
                New Hire Email Requests
              </h2>
              {pendingEmailRequests.length > 0 && (
                <span className="crm-badge crm-badge-amber tabular-nums">
                  {pendingEmailRequests.length} pending
                </span>
              )}
            </div>
            {historyEmailRequests.length > 0 && (
              <button
                type="button"
                onClick={() => setShowRequestHistory((prev) => !prev)}
                className="text-xs font-medium text-blue-600 hover:text-blue-700"
              >
                {showRequestHistory
                  ? 'Hide history'
                  : `View history (${historyEmailRequests.length})`}
              </button>
            )}
          </div>

          {pendingEmailRequests.length === 0 ? (
            <div className="px-4 py-3 text-xs text-slate-500">
              No pending email requests from HR.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Employee Name</th>
                    <th>New Company Email</th>
                    <th>Personal Email (Welcome Mail)</th>
                    <th>Department</th>
                    <th>Requested By</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingEmailRequests.map((req) => (
                    <tr key={req.id}>
                      <td>
                        <div className="font-semibold text-slate-900">{req.full_name}</div>
                        <div className="text-[11px] text-slate-500">
                          {req.job_title || 'New Employee'}
                          {req.notes ? ` · ${req.notes}` : ''}
                        </div>
                      </td>
                      <td className="font-mono text-xs text-slate-800">
                        {req.requested_company_email || '—'}
                      </td>
                      <td className="text-xs text-slate-600">{req.personal_email}</td>
                      <td>
                        <span className="crm-badge crm-badge-neutral">
                          {departmentDisplayName(req.department_code)}
                        </span>
                      </td>
                      <td className="text-xs text-slate-500">
                        <div>{req.requested_by_name || 'HR Team'}</div>
                        <div className="text-[11px] text-slate-400">
                          {new Date(req.created_at).toLocaleDateString()}
                        </div>
                      </td>
                      <td className="text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setProvisionModalState({ isOpen: true, request: req })}
                            className="crm-btn-primary h-7 px-2.5 text-xs"
                          >
                            <Key aria-hidden="true" weight="bold" size={13} />
                            <span>Create Email</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRejectRequest(req)}
                            className="crm-btn-secondary h-7 px-2 text-xs text-rose-600 hover:bg-rose-50"
                            title="Reject request"
                          >
                            <XCircle aria-hidden="true" size={14} />
                            <span>Reject</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {showRequestHistory && historyEmailRequests.length > 0 && (
            <div className="border-t border-slate-100 bg-slate-50/50 overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Company Email</th>
                    <th>Department</th>
                    <th>Status</th>
                    <th>Welcome Mail</th>
                  </tr>
                </thead>
                <tbody>
                  {historyEmailRequests.map((req) => (
                    <tr key={req.id}>
                      <td className="text-xs font-medium text-slate-800">{req.full_name}</td>
                      <td className="font-mono text-[11px] text-slate-600">
                        {req.provisioned_email || '—'}
                      </td>
                      <td className="text-xs text-slate-600">
                        {departmentDisplayName(req.department_code)}
                      </td>
                      <td>
                        <span
                          className={`crm-badge capitalize ${
                            req.status === 'provisioned'
                              ? 'crm-badge-emerald'
                              : req.status === 'rejected'
                                ? 'crm-badge-rose'
                                : 'crm-badge-neutral'
                          }`}
                        >
                          {req.status}
                        </span>
                      </td>
                      <td className="text-xs text-slate-500">
                        {req.status === 'provisioned' ? (
                          <span className="inline-flex items-center gap-1">
                            {req.welcome_email_status === 'sent' ? (
                              <CheckCircle size={13} className="text-emerald-600" />
                            ) : null}
                            <span className="capitalize">{req.welcome_email_status.replace('_', ' ')}</span>
                          </span>
                        ) : (
                          req.rejection_reason || '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Department Team Leads Strip */}
      {isAdmin && (
        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <div>
              <h2 className="crm-section-title">Department Team Leads</h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Assign one active Team Lead per operational department (previous lead is demoted automatically).
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:gap-px bg-slate-100">
            {operationalDepartments.map((dept) => {
              const deptMembers = profiles.filter(
                (p) =>
                  resolveDepartmentCode(p) === dept.code &&
                  p.status !== UserStatus.DEACTIVATED
              );
              const currentLead = deptMembers.find((p) => resolveOrgRole(p) === 'team_lead');
              return (
                <div key={dept.code} className="bg-white p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">{dept.name}</span>
                    <span className="text-[11px] font-mono text-slate-400">
                      {deptMembers.length} active
                    </span>
                  </div>
                  <select
                    aria-label={`${dept.name} Team Lead`}
                    value={currentLead?.id || ''}
                    disabled={deptMembers.length === 0}
                    onChange={(e) => handleAssignLead(dept.code, e.target.value || null)}
                    className="crm-select w-full h-8 text-xs"
                  >
                    <option value="">
                      {deptMembers.length === 0 ? 'No dept members' : '-- Unassigned --'}
                    </option>
                    {deptMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.fullName || m.full_name || m.email}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        </div>
      )}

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

            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                <span>Department</span>
                <select
                  aria-label="Filter employees by department"
                  value={departmentFilter}
                  onChange={(e) =>
                    updateDrilldownFilter('department', e.target.value as TeamDepartmentFilter)
                  }
                  className="crm-select h-8 text-xs"
                >
                  <option value="all">All Departments</option>
                  {operationalDepartments.map((dept) => (
                    <option key={dept.code} value={dept.code}>
                      {dept.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
                <span>Status</span>
                <select
                  aria-label="Filter employees by status"
                  value={statusFilter}
                  onChange={(e) =>
                    updateDrilldownFilter('status', e.target.value as TeamStatusFilter)
                  }
                  className="crm-select h-8 text-xs"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>

              {hasDrilldownFilters && (
                <button
                  type="button"
                  onClick={clearDrilldownFilters}
                  className="crm-btn-secondary h-8 px-2.5 text-xs"
                >
                  <X aria-hidden="true" weight="bold" size={12} />
                  <span>
                    Clear drill-down
                    {departmentFilter !== 'all' || statusFilter !== 'all'
                      ? ` (${[
                          departmentFilter !== 'all'
                            ? departmentDisplayName(departmentFilter)
                            : null,
                          statusFilter !== 'all' ? teamFilterStatusLabel(statusFilter) : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')})`
                      : ''}
                  </span>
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
                onClick={() => setIsAddUserOpen(true)}
                className="crm-btn-primary"
              >
                <UserPlus aria-hidden="true" weight="bold" size={14} />
                <span>Add User</span>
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
              {searchQuery || hasDrilldownFilters
                ? 'No team members match your current search or drill-down filters.'
                : 'Invite your first team member to get started.'}
            </p>
            {(searchQuery || hasDrilldownFilters) && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  clearDrilldownFilters();
                }}
                className="crm-btn-secondary mt-3"
              >
                Clear search &amp; filters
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
                  <th>Role</th>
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
                  // Monthly targets compare against this month's onboarding.
                  const onboardedClients = perf?.monthOnboardedClientsCount ?? 0;
                  const earningTarget = perf?.earningTargetNpr ?? 0;
                  const confirmedEarning = perf?.monthConfirmedEarningNpr ?? 0;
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
                          {departmentDisplayName(resolveDepartmentCode(profile))}
                        </span>
                      </td>

                      <td>
                        {(() => {
                          const orgRole = resolveOrgRole(profile);
                          const badgeCls =
                            orgRole === 'admin'
                              ? 'crm-badge-blue'
                              : orgRole === 'team_lead'
                                ? 'crm-badge-amber'
                                : 'crm-badge-neutral';
                          return (
                            <span className={`crm-badge ${badgeCls}`}>
                              {orgRoleDisplayName(orgRole)}
                            </span>
                          );
                        })()}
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
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    setEditUserState({
                                      profile,
                                      fullName: profile.fullName || profile.full_name || '',
                                      departmentCode: resolveDepartmentCode(profile),
                                      orgRole: resolveOrgRole(profile),
                                      jobTitle: profile.job_title || '',
                                      phone: profile.phone || '',
                                      saving: false,
                                    });
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  <PencilSimple aria-hidden="true" size={14} className="text-slate-400" />
                                  <span>Edit Role &amp; Dept</span>
                                </button>
                                {resolveDepartmentCode(profile) !== 'admin' &&
                                  resolveOrgRole(profile) !== 'team_lead' &&
                                  !isDeactivated && (
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setOpenMenuId(null);
                                        const dept = resolveDepartmentCode(profile);
                                        if (dept !== 'admin') handleAssignLead(dept, profile.id);
                                      }}
                                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-amber-700 hover:bg-amber-50"
                                    >
                                      <Crown aria-hidden="true" size={14} className="text-amber-500" />
                                      <span>Make Team Lead</span>
                                    </button>
                                  )}
                                {profile.id !== currentUserProfile?.id && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setOpenMenuId(null);
                                      handleToggleUserStatus(profile);
                                    }}
                                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium ${
                                      isDeactivated
                                        ? 'text-emerald-700 hover:bg-emerald-50'
                                        : 'text-rose-600 hover:bg-rose-50'
                                    }`}
                                  >
                                    <Prohibit aria-hidden="true" size={14} />
                                    <span>{isDeactivated ? 'Activate User' : 'Deactivate User'}</span>
                                  </button>
                                )}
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

      <AddUserModal
        isOpen={isAddUserOpen}
        onClose={() => setIsAddUserOpen(false)}
        onAdded={() => {
          setIsAddUserOpen(false);
          loadData();
        }}
      />

      <ProvisionEmailModal
        isOpen={provisionModalState.isOpen}
        request={provisionModalState.request}
        onClose={() => setProvisionModalState({ isOpen: false, request: null })}
        onProvisioned={() => {
          setProvisionModalState({ isOpen: false, request: null });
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

      {editUserState && (
        <div
          className="crm-modal-backdrop"
          onClick={() => !editUserState.saving && setEditUserState(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-role-modal-title"
            className="crm-modal max-w-md"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="crm-modal-header">
              <h3 id="edit-role-modal-title" className="text-sm font-semibold text-slate-900">
                Edit Role &amp; Department
              </h3>
              <button
                type="button"
                disabled={editUserState.saving}
                onClick={() => setEditUserState(null)}
                className="crm-icon-btn"
              >
                <X weight="bold" size={16} />
              </button>
            </div>
            <form onSubmit={handleSaveEditUser} className="flex flex-col flex-1 min-h-0">
              <div className="crm-modal-body space-y-3">
                <div>
                  <label className="crm-label">Full Name</label>
                  <input
                    type="text"
                    value={editUserState.fullName}
                    onChange={(e) =>
                      setEditUserState((prev) => (prev ? { ...prev, fullName: e.target.value } : prev))
                    }
                    className="crm-input w-full"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="crm-label">Organization Role</label>
                    <select
                      value={editUserState.orgRole}
                      onChange={(e) => {
                        const nextRole = e.target.value as OrgRole;
                        setEditUserState((prev) =>
                          prev
                            ? {
                                ...prev,
                                orgRole: nextRole,
                                departmentCode:
                                  nextRole === 'admin'
                                    ? 'admin'
                                    : prev.departmentCode === 'admin'
                                      ? 'sales'
                                      : prev.departmentCode,
                              }
                            : prev
                        );
                      }}
                      className="crm-select w-full"
                    >
                      <option value="employee">Employee</option>
                      <option value="team_lead">Team Lead</option>
                      <option value="admin">Admin</option>
                    </select>
                  </div>
                  <div>
                    <label className="crm-label">Department</label>
                    <select
                      value={editUserState.departmentCode}
                      onChange={(e) => {
                        const nextDept = e.target.value as DepartmentCode;
                        setEditUserState((prev) =>
                          prev
                            ? {
                                ...prev,
                                departmentCode: nextDept,
                                orgRole:
                                  nextDept === 'admin'
                                    ? 'admin'
                                    : prev.orgRole === 'admin'
                                      ? 'employee'
                                      : prev.orgRole,
                              }
                            : prev
                        );
                      }}
                      className="crm-select w-full"
                    >
                      {DEPARTMENTS.map((d) => (
                        <option key={d.code} value={d.code}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="crm-label">Job Title</label>
                    <input
                      type="text"
                      value={editUserState.jobTitle}
                      onChange={(e) =>
                        setEditUserState((prev) => (prev ? { ...prev, jobTitle: e.target.value } : prev))
                      }
                      className="crm-input w-full"
                    />
                  </div>
                  <div>
                    <label className="crm-label">Phone</label>
                    <input
                      type="text"
                      value={editUserState.phone}
                      onChange={(e) =>
                        setEditUserState((prev) => (prev ? { ...prev, phone: e.target.value } : prev))
                      }
                      className="crm-input w-full"
                    />
                  </div>
                </div>
              </div>
              <div className="crm-modal-footer">
                <button
                  type="button"
                  disabled={editUserState.saving}
                  onClick={() => setEditUserState(null)}
                  className="crm-btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editUserState.saving}
                  className="crm-btn-primary"
                >
                  {editUserState.saving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
