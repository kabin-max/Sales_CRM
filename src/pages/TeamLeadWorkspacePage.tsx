import { hrApplicationsPath, hrmsAvailable } from '@/lib/hrms/availability';
import { HRMS_UPDATED_EVENT, hrApi, type OvertimeRequestView } from '@/lib/hrms/api';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  CalendarCheck,
  ChartBar,
  CheckCircle,
  ClipboardText,
  ClockCountdown,
  Target,
  Users,
  XCircle,
} from '@phosphor-icons/react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { crmStore } from '../lib/crmStore';
import {
  DEPARTMENTS,
  PERMISSIONS,
  departmentDisplayName,
  hasPermission,
  isAdminProfile,
  normalizeDepartmentCode,
  orgRoleDisplayName,
  resolveDepartmentCode,
  resolveOrgRole,
  resolvePermissions,
} from '../lib/rbac';
import { formatCurrency } from '../lib/formatters';
import { decideLeaveRequest, loadLeaveQueue } from '../lib/leaveQueue';
import { CurrencyCode, DepartmentCode, IncentiveRequest, Profile, SalesPersonPerformance, UserStatus } from '../types/crm';
import { OvertimeReviewSection } from './hr/workspace/OvertimeSections';
import { WorkingTimeSection } from './hr/workspace/WorkingTimeSection';
import { SetTargetModal } from '../components/admin/SetTargetModal';

type WorkspaceTab = 'members' | 'progress' | 'approvals';

interface LeaveApprovalItem {
  id: string;
  userId?: string;
  employee: string;
  dept: string;
  type: string;
  dates: string;
  days: number;
  reason: string;
  status: string;
}

const OPERATIONAL_DEPARTMENTS = DEPARTMENTS.filter(
  (d): d is (typeof DEPARTMENTS)[number] & { code: Exclude<DepartmentCode, 'admin'> } =>
    d.code !== 'admin'
);

const DEPT_QUEUE_LINKS: Record<Exclude<DepartmentCode, 'admin'>, { label: string; path: string }[]> = {
  sales: [
    { label: 'Sales Dashboard', path: '/dashboard' },
    { label: 'Leads Pipeline', path: '/leads/pipeline' },
    { label: 'Partner Onboarding', path: '/sales/partner-onboarding' },
  ],
  marketing: [
    { label: 'Blog Library', path: '/marketing/blogs' },
    { label: 'Careers CMS', path: '/marketing/careers' },
    { label: 'Partner Listings', path: '/marketing/partners' },
  ],
  hr: [
    { label: 'Job Applications', path: hrApplicationsPath() },
    { label: 'HR Employees', path: '/hr/employees' },
    { label: 'Leave Queue', path: '/hr/leave' },
  ],
  finance: [
    { label: 'Delivery & Billing', path: '/handoff?tab=accounts' },
    { label: 'Invoices & Billing', path: '/finance/billing' },
    { label: 'AWS Bill Cleaner', path: '/finance/aws-cleaner' },
  ],
  support: [
    { label: 'Support Tickets', path: '/support/tickets' },
    { label: 'Inquiries', path: '/support/inquiries' },
    { label: 'Consultations & Queries', path: '/support/consultations' },
  ],
};

export const TeamLeadWorkspacePage: React.FC = () => {
  const { profile: currentUser } = useAuth();
  const { showToast } = useToast();

  const isAdmin = isAdminProfile(currentUser);
  // Only HR (and Admin) decide leave; other Team Leads can see it but not approve it.
  const canDecideLeave =
    isAdmin ||
    (hasPermission(resolvePermissions(currentUser), PERMISSIONS.LEAVE_APPROVE) &&
      resolveDepartmentCode(currentUser) === 'hr');
  const ownDeptCode = resolveDepartmentCode(currentUser);
  const defaultDept: Exclude<DepartmentCode, 'admin'> =
    ownDeptCode === 'admin' ? 'sales' : ownDeptCode;

  const [selectedDept, setSelectedDept] = useState<Exclude<DepartmentCode, 'admin'>>(defaultDept);
  const activeDept = isAdmin ? selectedDept : defaultDept;

  const [searchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(searchParams.get('tab') === 'approvals' ? 'approvals' : 'members');
  const [loading, setLoading] = useState(true);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [performanceList, setPerformanceList] = useState<SalesPersonPerformance[]>([]);
  const [dailyLogs, setDailyLogs] = useState<Awaited<ReturnType<typeof crmStore.getDailyProgressLogs>>>([]);
  const [leaveItems, setLeaveItems] = useState<LeaveApprovalItem[]>([]);
  const [incentiveItems, setIncentiveItems] = useState<IncentiveRequest[]>([]);
  const [overtimeItems, setOvertimeItems] = useState<OvertimeRequestView[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState<string>('all');
  const [targetModalState, setTargetModalState] = useState<{
    profile: Profile;
    clientsTarget: number;
    earningTargetNpr: number;
  } | null>(null);

  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().getMonth() + 1;

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const [allProfiles, perf, logs] = await Promise.all([
        crmStore.getProfiles(),
        crmStore.getSalesPerformanceSummary(currentYear, currentMonth).catch(() => []),
        crmStore.getDailyProgressLogs().catch(() => []),
      ]);

      setProfiles(allProfiles);
      setPerformanceList(perf);
      setDailyLogs(logs);

      const [leaves, incentives] = await Promise.all([
        loadLeaveQueue().catch(() => []),
        crmStore.listIncentiveRequests().catch(() => []),
      ]);

      setLeaveItems(
        leaves.map((row) => ({
          id: row.id,
          userId: row.userId,
          employee: row.employee || 'Employee',
          dept: row.dept || 'Workspace',
          type: row.type || 'Leave',
          dates: row.dates,
          days: row.days,
          reason: row.reason,
          status: row.status,
        }))
      );
      setIncentiveItems(incentives);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to load department workspace';
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [currentYear, currentMonth, showToast]);

  useEffect(() => {
    loadData();
    const onRefresh = () => loadData();
    window.addEventListener('crm-data-updated', onRefresh);
    return () => window.removeEventListener('crm-data-updated', onRefresh);
  }, [loadData]);

  const loadOvertime = useCallback(async () => {
    if (!hrmsAvailable()) return;
    try {
      setOvertimeItems(await hrApi.overtimeRequests());
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load overtime requests', 'error');
    }
  }, [showToast]);

  useEffect(() => {
    loadOvertime();
    window.addEventListener(HRMS_UPDATED_EVENT, loadOvertime);
    return () => window.removeEventListener(HRMS_UPDATED_EVENT, loadOvertime);
  }, [loadOvertime]);

  const deptOvertimeItems = useMemo(
    // Reviewers also see requests from outside the department that wait for them.
    () => overtimeItems.filter((r) => r.department_code === activeDept || (!isAdmin && r.can_review)),
    [overtimeItems, activeDept, isAdmin]
  );

  const deptMembers = useMemo(
    () => profiles.filter((p) => resolveDepartmentCode(p) === activeDept),
    [profiles, activeDept]
  );

  const deptMemberIds = useMemo(() => new Set(deptMembers.map((m) => m.id)), [deptMembers]);
  const memberById = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const perfByUser = useMemo(() => new Map(performanceList.map((p) => [p.userId, p])), [performanceList]);

  const deptLogs = useMemo(() => {
    return dailyLogs
      .filter((log) => deptMemberIds.has(log.userId || log.user_id))
      .filter((log) => selectedMemberId === 'all' || (log.userId || log.user_id) === selectedMemberId)
      .sort((a, b) => String(b.logDate || b.log_date).localeCompare(String(a.logDate || a.log_date)));
  }, [dailyLogs, deptMemberIds, selectedMemberId]);

  const deptLeaveItems = useMemo(() => {
    return leaveItems.filter((item) => {
      if (item.userId && deptMemberIds.has(item.userId)) return true;
      return normalizeDepartmentCode(item.dept) === activeDept;
    });
  }, [leaveItems, deptMemberIds, activeDept]);

  const deptIncentiveItems = useMemo(() => {
    return incentiveItems.filter((item) => {
      if (activeDept === 'hr') {
        return (
          item.status === 'forwarded_to_hr' ||
          item.status === 'approved' ||
          (item.status === 'rejected' && Boolean(item.hrReviewedAt)) ||
          item.deptCode === 'hr'
        );
      }
      return item.deptCode === activeDept;
    });
  }, [incentiveItems, activeDept]);

  const pendingIncentiveCount = deptIncentiveItems.filter((item) =>
    activeDept === 'hr'
      ? item.status === 'forwarded_to_hr' || (item.deptCode === 'hr' && item.status === 'pending_team_lead')
      : item.status === 'pending_team_lead'
  ).length;

  const pendingApprovalsCount =
    deptLeaveItems.filter((l) => l.status === 'pending').length +
    pendingIncentiveCount +
    deptOvertimeItems.filter((r) => r.can_review).length;

  const handleLeaveDecision = async (item: LeaveApprovalItem, nextStatus: 'approved' | 'rejected') => {
    if (item.userId && currentUser?.id && item.userId === currentUser.id) {
      showToast('Self-approval is not allowed. Ask Admin to review your leave.', 'error');
      return;
    }

    try {
      await decideLeaveRequest(item.id, nextStatus);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update leave request.', 'error');
      return;
    }

    showToast(`Leave request ${nextStatus} for ${item.employee}`, 'success');
    loadData();
  };

  const handleIncentiveDecision = async (
    item: IncentiveRequest,
    action: 'forward_to_hr' | 'approve' | 'reject'
  ) => {
    if (item.userId && currentUser?.id && item.userId === currentUser.id && !isAdmin) {
      showToast('Self-approval is not allowed for your own incentive request.', 'error');
      return;
    }

    try {
      await crmStore.reviewIncentiveRequest(item.id, { action });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update incentive request.', 'error');
      return;
    }

    const label =
      action === 'forward_to_hr'
        ? 'verified & forwarded to HR Team Lead'
        : action === 'approve'
          ? 'approved'
          : 'rejected';
    showToast(`Incentive request ${label} for ${item.employeeName}`, 'success');
    loadData();
  };

  const deptLabel = departmentDisplayName(activeDept);
  const currentLead = deptMembers.find(
    (m) => resolveOrgRole(m) === 'team_lead' && m.status !== UserStatus.DEACTIVATED
  );
  const activeCount = deptMembers.filter((m) => m.status !== UserStatus.DEACTIVATED).length;
  const totalCalls = deptLogs.reduce((s, l) => s + (l.callsCount || l.calls_count || 0), 0);
  const totalMeetings = deptLogs.reduce((s, l) => s + (l.meetingsCount || l.meetings_count || 0), 0);

  return (
    <div className="crm-page">
      {/* Header + Admin Dept Switcher */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-slate-500">
          {currentLead
            ? `Team Lead: ${currentLead.fullName || currentLead.full_name || currentLead.email}`
            : 'No Team Lead assigned yet'}{' '}
          · Manage department targets, daily progress logs, and leave approvals.
        </p>

        <div className="flex flex-wrap items-center gap-1.5">
          {DEPT_QUEUE_LINKS[activeDept].map((q) => (
            <Link key={q.path} to={q.path} className="crm-btn-secondary h-8 text-xs">
              <span>{q.label}</span>
              <ArrowRight size={12} weight="bold" />
            </Link>
          ))}
        </div>
      </div>

      {isAdmin && (
        <div className="flex flex-wrap items-center gap-1.5">
          {OPERATIONAL_DEPARTMENTS.map((dept) => (
            <button
              key={dept.code}
              type="button"
              onClick={() => {
                setSelectedDept(dept.code);
                setSelectedMemberId('all');
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeDept === dept.code
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {dept.name}
            </button>
          ))}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="crm-kpi-card">
          <span className="crm-kpi-label">{deptLabel} Active Members</span>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="crm-kpi-value">{activeCount}</span>
            <span className="text-xs text-slate-500 tabular-nums">{deptMembers.length} total</span>
          </div>
        </div>

        <div className="crm-kpi-card">
          <span className="crm-kpi-label">Department Daily Logs</span>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="crm-kpi-value">{deptLogs.length}</span>
            <span className="text-xs text-slate-500 tabular-nums">
              {totalCalls} calls · {totalMeetings} meetings
            </span>
          </div>
        </div>

        <div className="crm-kpi-card">
          <span className="crm-kpi-label">Pending Approvals</span>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="crm-kpi-value">{pendingApprovalsCount}</span>
            <span className="text-xs text-slate-500">Leave, incentive &amp; overtime requests</span>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap border-b border-slate-200 gap-1">
        <button
          type="button"
          onClick={() => setActiveTab('members')}
          className={`flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors ${
            activeTab === 'members'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          <Users size={15} weight="duotone" />
          <span>Team &amp; Monthly Targets ({deptMembers.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('progress')}
          className={`flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors ${
            activeTab === 'progress'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          <ChartBar size={15} weight="duotone" />
          <span>Department Daily Progress ({deptLogs.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('approvals')}
          className={`flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors ${
            activeTab === 'approvals'
              ? 'border-blue-600 text-blue-600'
              : 'border-transparent text-slate-500 hover:text-slate-900'
          }`}
        >
          <CalendarCheck size={15} weight="duotone" />
          <span>Leave &amp; Requests</span>
          {pendingApprovalsCount > 0 && (
            <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
              {pendingApprovalsCount}
            </span>
          )}
        </button>
      </div>

      {/* Tab Content */}
      {loading ? (
        <div className="crm-card p-4 space-y-2.5">
          <div className="h-10 crm-skeleton" />
          <div className="h-10 crm-skeleton" />
          <div className="h-10 crm-skeleton" />
        </div>
      ) : activeTab === 'members' ? (
        <div className="space-y-4">
        {hrmsAvailable() && <WorkingTimeSection key={activeDept} department={activeDept} />}
        <div className="crm-card overflow-hidden">
          {deptMembers.length === 0 ? (
            <div className="crm-empty">
              <h3 className="text-sm font-semibold text-slate-900">No members in {deptLabel}</h3>
              <p className="mt-1 text-xs text-slate-500">
                Admins can assign employees to {deptLabel} from Employees &amp; Invites.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Member</th>
                    <th>Role</th>
                    <th>Status</th>
                    <th>Client Target</th>
                    <th>Earning Target</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {deptMembers.map((member) => {
                    const orgRole = resolveOrgRole(member);
                    const isDeactivated = member.status === UserStatus.DEACTIVATED;
                    const perf = perfByUser.get(member.id);
                    const clientTarget = perf?.clientTarget ?? 5;
                    // Monthly targets compare against this month's onboarding.
                  const onboardedClients = perf?.monthOnboardedClientsCount ?? 0;
                    const earningTarget = perf?.earningTargetNpr ?? 0;
                    const confirmedEarning = perf?.monthConfirmedEarningNpr ?? 0;
                    const clientPct =
                      clientTarget > 0
                        ? Math.min(100, Math.round((onboardedClients / clientTarget) * 100))
                        : 0;
                    const earningPct =
                      earningTarget > 0
                        ? Math.min(100, Math.round((confirmedEarning / earningTarget) * 100))
                        : 0;
                    const displayName = member.fullName || member.full_name || 'Team Member';

                    return (
                      <tr key={member.id} className={isDeactivated ? 'opacity-60 bg-slate-50/40' : ''}>
                        <td>
                          <div className="font-semibold text-slate-900">{displayName}</div>
                          <div className="text-[11px] text-slate-500">{member.email}</div>
                        </td>
                        <td>
                          <span
                            className={`crm-badge ${
                              orgRole === 'team_lead' ? 'crm-badge-amber' : 'crm-badge-neutral'
                            }`}
                          >
                            {orgRoleDisplayName(orgRole)}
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
                          <div className="w-28">
                            <div className="flex items-center justify-between text-[11px] mb-1">
                              <span className="font-mono font-semibold tabular-nums">
                                {onboardedClients}/{clientTarget}
                              </span>
                              <span className="text-slate-400">{clientPct}%</span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-emerald-600"
                                style={{ width: `${clientPct}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td>
                          <div className="w-36">
                            <div className="flex items-center justify-between text-[11px] mb-1">
                              <span className="font-mono tabular-nums truncate">
                                {formatCurrency(confirmedEarning, CurrencyCode.NPR)}
                              </span>
                              <span className="font-semibold">{earningPct}%</span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-blue-600"
                                style={{ width: `${earningPct}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setTargetModalState({
                                profile: member,
                                clientsTarget: clientTarget,
                                earningTargetNpr: earningTarget || 1000000,
                              })
                            }
                            className="crm-btn-secondary h-8 text-xs inline-flex items-center gap-1.5"
                          >
                            <Target size={14} className="text-blue-600" />
                            <span>Set Target</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        </div>
      ) : activeTab === 'progress' ? (
        <div className="crm-card overflow-hidden">
          <div className="crm-toolbar">
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <ClipboardText size={16} className="text-slate-400" />
              <span className="font-semibold text-slate-900">Employee Filter:</span>
              <select
                value={selectedMemberId}
                onChange={(e) => setSelectedMemberId(e.target.value)}
                aria-label="Filter logs by department member"
                className="crm-select h-8 text-xs"
              >
                <option value="all">All {deptLabel} Members</option>
                {deptMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.fullName || m.full_name || m.email}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {deptLogs.length === 0 ? (
            <div className="crm-empty">
              <h3 className="text-sm font-semibold text-slate-900">No daily progress logs yet</h3>
              <p className="mt-1 text-xs text-slate-500">
                Logs submitted by {deptLabel} members will appear here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {deptLogs.map((log) => {
                const author = memberById.get(log.userId || log.user_id);
                return (
                  <div key={log.id} className="p-4 flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-900">
                          {author?.fullName || author?.full_name || author?.email || 'Member'}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">
                          {log.logDate || log.log_date}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-slate-600">
                        <span className="crm-badge crm-badge-neutral">
                          {log.callsCount ?? log.calls_count ?? 0} calls
                        </span>
                        <span className="crm-badge crm-badge-neutral">
                          {log.meetingsCount ?? log.meetings_count ?? 0} meetings
                        </span>
                      </div>
                    </div>
                    <p className="text-xs text-slate-700">{log.highlights || log.summary_note}</p>
                    {(log.tomorrowPriorities || log.blockers) && (
                      <p className="text-[11px] text-slate-500">
                        Blockers / Next: {log.tomorrowPriorities || log.blockers}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Leave Queue */}
          <div className="crm-card overflow-hidden lg:col-span-2">
            <div className="crm-section-header">
              <h3 className="crm-section-title">Department Leave Requests</h3>
            </div>
            {deptLeaveItems.length === 0 ? (
              <div className="crm-empty">
                <p className="text-xs text-slate-500">No leave requests for {deptLabel}.</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {deptLeaveItems.map((item) => {
                  const isSelf = Boolean(item.userId && currentUser?.id && item.userId === currentUser.id);
                  return (
                    <div key={item.id} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-slate-900">{item.employee}</div>
                          <div className="text-[11px] text-slate-500">
                            {item.type} · {item.dates} ({item.days}d)
                          </div>
                        </div>
                        <span
                          className={`crm-badge ${
                            item.status === 'approved'
                              ? 'crm-badge-emerald'
                              : item.status === 'rejected'
                                ? 'crm-badge-rose'
                                : 'crm-badge-amber'
                          }`}
                        >
                          {item.status}
                        </span>
                      </div>
                      {item.reason && <p className="text-xs text-slate-600">{item.reason}</p>}
                      {item.status === 'pending' && (
                        <div className="flex items-center gap-2 pt-1">
                          {!canDecideLeave ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                              <ClockCountdown size={13} />
                              Awaiting HR decision
                            </span>
                          ) : isSelf ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-amber-700">
                              <ClockCountdown size={13} />
                              Self-approval disabled (requires Admin)
                            </span>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => handleLeaveDecision(item, 'approved')}
                                className="crm-btn-primary h-7 px-2.5 text-xs bg-emerald-600 hover:bg-emerald-700"
                              >
                                <CheckCircle size={13} weight="bold" />
                                <span>Approve</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleLeaveDecision(item, 'rejected')}
                                className="crm-btn-secondary h-7 px-2.5 text-xs text-rose-600 hover:bg-rose-50"
                              >
                                <XCircle size={13} weight="bold" />
                                <span>Reject</span>
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Incentive Requests Queue */}
          <div className="crm-card overflow-hidden lg:col-span-2">
            <div className="crm-section-header">
              <h3 className="crm-section-title">
                {activeDept === 'hr' ? 'Incentive Requests (Forwarded to HR)' : 'Incentive Requests'}
              </h3>
            </div>
            {deptIncentiveItems.length === 0 ? (
              <div className="crm-empty">
                <p className="text-xs text-slate-500">
                  {activeDept === 'hr'
                    ? 'No incentive requests forwarded to HR yet.'
                    : `No incentive requests for ${deptLabel}.`}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {deptIncentiveItems.map((item) => {
                  const isSelf = Boolean(item.userId && currentUser?.id && item.userId === currentUser.id);
                  const canTeamLeadForward =
                    item.status === 'pending_team_lead' && item.deptCode === activeDept;
                  const canHrApprove =
                    item.status === 'forwarded_to_hr' && (activeDept === 'hr' || isAdmin);
                  const badgeTone =
                    item.status === 'approved'
                      ? 'crm-badge-emerald'
                      : item.status === 'rejected'
                        ? 'crm-badge-rose'
                        : item.status === 'forwarded_to_hr'
                          ? 'crm-badge-blue'
                          : 'crm-badge-amber';
                  const statusLabel =
                    item.status === 'pending_team_lead'
                      ? 'Pending Team Lead'
                      : item.status === 'forwarded_to_hr'
                        ? 'Forwarded to HR'
                        : item.status === 'approved'
                          ? 'Approved by HR'
                          : 'Rejected';

                  return (
                    <div key={item.id} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-slate-900">
                            {item.employeeName} · {item.periodMonth}
                            {item.requestedAmountNpr
                              ? ` (${formatCurrency(item.requestedAmountNpr, CurrencyCode.NPR)})`
                              : ''}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {item.targetSnapshot.clientTarget > 0
                              ? `Clients: ${item.targetSnapshot.clientsAchieved}/${item.targetSnapshot.clientTarget}`
                              : ''}
                            {item.targetSnapshot.clientTarget > 0 && item.targetSnapshot.earningTargetNpr > 0
                              ? ' · '
                              : ''}
                            {item.targetSnapshot.earningTargetNpr > 0
                              ? `Earnings: ${formatCurrency(item.targetSnapshot.earningAchievedNpr, CurrencyCode.NPR)} / ${formatCurrency(item.targetSnapshot.earningTargetNpr, CurrencyCode.NPR)}`
                              : ''}
                            {item.teamLeadReviewedByName ? ` · Verified by ${item.teamLeadReviewedByName}` : ''}
                          </div>
                        </div>
                        <span className={`crm-badge ${badgeTone}`}>{statusLabel}</span>
                      </div>
                      {item.note && <p className="text-xs text-slate-600">{item.note}</p>}
                      {(canTeamLeadForward || canHrApprove) && (
                        <div className="flex items-center gap-2 pt-1">
                          {isSelf && !isAdmin ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-amber-700">
                              <ClockCountdown size={13} />
                              Self-approval disabled
                            </span>
                          ) : (
                            <>
                              {canTeamLeadForward && (
                                <button
                                  type="button"
                                  onClick={() => handleIncentiveDecision(item, 'forward_to_hr')}
                                  className="crm-btn-primary h-7 px-2.5 text-xs bg-blue-600 hover:bg-blue-700"
                                >
                                  <CheckCircle size={13} weight="bold" />
                                  <span>Verify &amp; Forward to HR</span>
                                </button>
                              )}
                              {canHrApprove && (
                                <button
                                  type="button"
                                  onClick={() => handleIncentiveDecision(item, 'approve')}
                                  className="crm-btn-primary h-7 px-2.5 text-xs bg-emerald-600 hover:bg-emerald-700"
                                >
                                  <CheckCircle size={13} weight="bold" />
                                  <span>Approve Incentive</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleIncentiveDecision(item, 'reject')}
                                className="crm-btn-secondary h-7 px-2.5 text-xs text-rose-600 hover:bg-rose-50"
                              >
                                <XCircle size={13} weight="bold" />
                                <span>Reject</span>
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {hrmsAvailable() && (
            <OvertimeReviewSection requests={deptOvertimeItems} onChanged={loadOvertime} className="lg:col-span-2" />
          )}
        </div>
      )}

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
    </div>
  );
};

export default TeamLeadWorkspacePage;
