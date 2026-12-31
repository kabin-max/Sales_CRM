import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CircleNotch,
  ArrowUpRight,
  PencilSimple,
  Plus,
  Users,
  X,
} from '@phosphor-icons/react';
import { crmStore } from '../lib/crmStore';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  Activity,
  DailyProgressLog,
  Profile,
  UserRole,
  ActivityType,
} from '../types/crm';
import { getKathmanduDateString } from '../lib/formatters';
import { normalizeDepartmentCode, resolveOrgRole } from '../lib/rbac';
import { DailyReportHistory } from '../components/daily-progress/DailyReportHistory';
import { usePageLoading, usePageState } from '@/lib/pageMemory';

const HISTORY_PAGE_SIZE = 5;

/** Kathmandu calendar day of an activity, matching how the server counts it. */
function activityDayKey(iso?: string | null): string {
  if (!iso) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso.slice(0, 10) : getKathmanduDateString(parsed);
}

export const DailyProgressPage: React.FC = () => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const todayKathmandu = getKathmanduDateString();
  const [selectedDate, setSelectedDate] = useState(todayKathmandu);
  const [searchParams, setSearchParams] = useSearchParams();

  const [activities, setActivities] = usePageState<Activity[]>('daily:activities', []);
  const [profiles, setProfiles] = usePageState<Profile[]>('daily:profiles', []);
  const [dailyLogs, setDailyLogs] = usePageState<DailyProgressLog[]>(`daily:dailyLogs:${selectedDate}`, []);
  const [loading, setLoading] = usePageLoading(`daily:dailyLogs:${selectedDate}`);
  const [savingLog, setSavingLog] = useState(false);
  const [summaryModalOpen, setSummaryModalOpen] = useState(false);

  const [highlights, setHighlights] = useState('');
  const [highlightsError, setHighlightsError] = useState<string | null>(null);
  const [blockers, setBlockers] = useState('');
  const [tomorrowPriorities, setTomorrowPriorities] = useState('');
  /** The saved report the form was last filled from. */
  const filledFrom = useRef<{ date: string; highlights: string; blockers: string; tomorrowPriorities: string } | null>(null);

  const orgRole = resolveOrgRole(profile);
  const isAdmin = orgRole === 'admin';
  const viewerDeptCode = normalizeDepartmentCode(profile?.department_code ?? profile?.role);
  // The org-wide summary matrix stays Admin-only.
  const canViewTeamMatrix = isAdmin;
  // Admins read anyone's report history; Team Leads read their own team's.
  // The service re-checks this scope on every request.
  const canViewMemberReports = isAdmin || orgRole === 'team_lead';
  const isToday = selectedDate === todayKathmandu;
  // Reports may be viewed for up to 30 days in the past; future dates are blocked.
  const minSelectableDate = (() => {
    const date = new Date(`${todayKathmandu}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() - 30);
    return date.toISOString().slice(0, 10);
  })();

  // Admin "view another user's reports" state. Stored in the query string so
  // the selected user and date filter are linkable/shareable for admins.
  const adminSelectedUserId = canViewMemberReports ? searchParams.get('userId') || '' : '';
  const adminDateFilter = canViewMemberReports ? searchParams.get('date') || '' : '';
  const [adminPage, setAdminPage] = useState(1);
  const [adminReports, setAdminReports] = useState<DailyProgressLog[]>([]);
  const [adminTotal, setAdminTotal] = useState(0);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminLoadingMore, setAdminLoadingMore] = useState(false);

  // Signed-in user's own report history.
  const [myReports, setMyReports] = usePageState<DailyProgressLog[]>('daily:myReports', []);
  const [myTotal, setMyTotal] = usePageState('daily:myTotal', 0);
  const [myPage, setMyPage] = usePageState('daily:myPage', 1);
  const [myLoading, setMyLoading] = usePageLoading('daily:myReports');
  const [myLoadingMore, setMyLoadingMore] = useState(false);

  const loadData = async () => {
    try {
      setLoading(true);
      const [allActs, allProfiles, mySelectedLog] = await Promise.all([
        crmStore.getActivities(),
        crmStore.getProfiles(),
        // Strict self-scoped read: admins do not accidentally load every
        // employee's report just by opening their own check-in form.
        crmStore.getDailyProgressReports({ logDate: selectedDate, pageSize: 1 }),
      ]);
      setActivities(allActs);
      setProfiles(allProfiles);

      const myLog = mySelectedLog.logs.find((l) => (l.userId || l.user_id) === user?.id);
      const saved = {
        date: selectedDate,
        highlights: myLog?.highlights || myLog?.summary_note || '',
        blockers: myLog?.blockers || '',
        tomorrowPriorities: myLog?.tomorrowPriorities || '',
      };
      // This also runs when other records change: only a different saved report
      // may replace what the person is typing.
      if (JSON.stringify(saved) !== JSON.stringify(filledFrom.current)) {
        filledFrom.current = saved;
        setHighlights(saved.highlights);
        setBlockers(saved.blockers);
        setTomorrowPriorities(saved.tomorrowPriorities);
      }

      // Team matrix is a separate, explicitly scoped read for admins/TLs.
      if (canViewTeamMatrix) {
        const teamLogs = await crmStore.getDailyProgressLogs(selectedDate);
        setDailyLogs(teamLogs);
      } else {
        setDailyLogs([]);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load daily report';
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
  }, [user?.id, selectedDate]);

  // Load the signed-in user's own report history (newest first, paginated).
  const loadMyReports = useCallback(
    async (page: number, mode: 'replace' | 'append') => {
      if (!user?.id) return;
      try {
        if (mode === 'append') setMyLoadingMore(true);
        else setMyLoading(true);
        const result = await crmStore.getDailyProgressReports({
          page,
          pageSize: HISTORY_PAGE_SIZE,
        });
        setMyTotal(result.total);
        setMyPage(result.page);
        setMyReports((previous) =>
          mode === 'append' ? [...previous, ...result.logs] : result.logs
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to load report history';
        showToast(message, 'error');
      } finally {
        setMyLoading(false);
        setMyLoadingMore(false);
      }
    },
    [user?.id, showToast]
  );

  useEffect(() => {
    void loadMyReports(1, 'replace');
  }, [loadMyReports]);

  // Admin: load the selected user's reports. The server re-checks admin role
  // on every call; the UI picker is only a convenience.
  const loadAdminReports = useCallback(
    async (targetUserId: string, page: number, dateFilter: string, mode: 'replace' | 'append' = 'replace') => {
      if (!canViewMemberReports || !targetUserId) return;
      try {
        if (mode === 'append') setAdminLoadingMore(true);
        else setAdminLoading(true);
        const result = await crmStore.getAdminDailyProgressReports(targetUserId, {
          page,
          pageSize: HISTORY_PAGE_SIZE,
          logDate: dateFilter || undefined,
        });
        setAdminTotal(result.total);
        setAdminPage(result.page);
        setAdminReports((previous) =>
          mode === 'append' ? [...previous, ...result.logs] : result.logs
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Failed to load user reports';
        showToast(message, 'error');
        setAdminReports([]);
        setAdminTotal(0);
      } finally {
        setAdminLoading(false);
        setAdminLoadingMore(false);
      }
    },
    [canViewMemberReports, showToast]
  );

  useEffect(() => {
    if (!canViewMemberReports || !adminSelectedUserId) {
      setAdminReports([]);
      setAdminTotal(0);
      return;
    }
    void loadAdminReports(adminSelectedUserId, 1, adminDateFilter);
  }, [canViewMemberReports, adminSelectedUserId, adminDateFilter, loadAdminReports]);

  const setAdminView = (nextUserId: string, nextDate: string) => {
    const params = new URLSearchParams(searchParams);
    if (nextUserId) params.set('userId', nextUserId);
    else params.delete('userId');
    if (nextDate) params.set('date', nextDate);
    else params.delete('date');
    setSearchParams(params, { replace: true });
    setAdminPage(1);
  };

  const adminSelectedProfile = useMemo(
    () => profiles.find((p) => p.id === adminSelectedUserId) || null,
    [profiles, adminSelectedUserId]
  );

  const adminUserOptions = useMemo(
    () =>
      [...profiles]
        .filter((p) => p.status === 'active')
        .filter(
          (p) =>
            isAdmin ||
            (p.id !== profile?.id &&
              normalizeDepartmentCode(p.department_code ?? p.role) === viewerDeptCode)
        )
        .sort((a, b) =>
          (a.fullName || a.full_name || a.email).localeCompare(
            b.fullName || b.full_name || b.email
          )
        ),
    [profiles, isAdmin, profile?.id, viewerDeptCode]
  );

  const userTodayMetrics = useMemo(() => {
    const userActs = activities.filter(
      (a) => a.performedBy === user?.id && activityDayKey(a.activityDate) === selectedDate
    );

    const callsCount = userActs.filter((a) => a.type === ActivityType.CALL).length;
    const meetingsCount = userActs.filter((a) => a.type === ActivityType.MEETING).length;
    const tasksDone = userActs.filter((a) => a.isCompleted).length;

    return {
      callsCount,
      meetingsCount,
      tasksDone,
      totalActs: userActs.length,
    };
  }, [activities, user?.id, selectedDate]);

  const handleSubmitCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isToday) return;
    if (highlights.trim().length < 5) {
      setHighlightsError('Write a short summary of your day (at least 5 characters).');
      document.getElementById('daily-highlights')?.focus();
      return;
    }

    try {
      setSavingLog(true);
      await crmStore.saveDailyProgressLog({
        userId: user.id,
        logDate: selectedDate,
        callsCount: userTodayMetrics.callsCount,
        meetingsCount: userTodayMetrics.meetingsCount,
        highlights: highlights.trim(),
        blockers: blockers.trim() || undefined,
        tomorrowPriorities: tomorrowPriorities.trim() || undefined,
      });

      showToast('Daily report saved', 'success');
      setSummaryModalOpen(false);
      loadData();
      void loadMyReports(1, 'replace');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to save daily report';
      showToast(message, 'error');
    } finally {
      setSavingLog(false);
    }
  };

  const hasTodayReport = myReports.some((log) => (log.logDate || log.log_date) === todayKathmandu);
  const openTodayReport = () => {
    setSelectedDate(todayKathmandu);
    setHighlightsError(null);
    setSummaryModalOpen(true);
  };

  const teamMatrix = useMemo(() => {
    const viewerDept = normalizeDepartmentCode(profile?.department_code ?? profile?.role);
    const scopedProfiles = profiles.filter((p) => {
      if (orgRole === 'admin') {
        return normalizeDepartmentCode(p.department_code ?? p.role) === 'sales';
      }
      return normalizeDepartmentCode(p.department_code ?? p.role) === viewerDept;
    });

    const dayActs = activities.filter((a) => activityDayKey(a.activityDate) === selectedDate);

    return scopedProfiles.map((p) => {
      const repActs = dayActs.filter((a) => a.performedBy === p.id);

      const calls = repActs.filter((a) => a.type === ActivityType.CALL).length;
      const meetings = repActs.filter((a) => a.type === ActivityType.MEETING).length;
      const tasksCompleted = repActs.filter((a) => a.isCompleted).length;
      const submittedLog = dailyLogs.find((l) => (l.userId || l.user_id) === p.id);

      return {
        profile: p,
        calls,
        meetings,
        tasksCompleted,
        hasSubmitted: !!submittedLog,
        highlights: submittedLog?.highlights || submittedLog?.summary_note,
      };
    });
  }, [profiles, activities, dailyLogs, selectedDate, orgRole, profile?.department_code, profile?.role]);

  return (
    <div className="crm-page">
      {/* Date selector: view reports for today or up to 30 days in the past */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          {isToday
            ? 'Today’s activity and end-of-day report'
            : `Viewing report for ${selectedDate}`}
        </p>
        <div className="flex items-center gap-2">
          <label htmlFor="daily-report-date" className="text-xs font-medium text-slate-600">
            Report date
          </label>
          <input
            id="daily-report-date"
            type="date"
            className="crm-input text-xs"
            value={selectedDate}
            min={minSelectableDate}
            max={todayKathmandu}
            onChange={(event) => {
              const next = event.target.value;
              if (next >= minSelectableDate && next <= todayKathmandu) {
                setSelectedDate(next);
              }
            }}
          />
          {!isToday && (
            <button
              type="button"
              className="crm-btn-secondary text-xs"
              onClick={() => setSelectedDate(todayKathmandu)}
            >
              Back to today
            </button>
          )}
        </div>
      </div>

      {/* 1. Today's KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Link to="/tasks?filter=today" className="crm-kpi-card group">
          <span className="crm-kpi-label">{isToday ? 'Calls Today' : 'Calls'}</span>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="crm-kpi-value">{userTodayMetrics.callsCount}</span>
            <span className="inline-flex items-center gap-0.5 text-xs font-medium text-blue-600">
              {isToday ? 'Today' : selectedDate} <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
            </span>
          </div>
        </Link>

        <Link to="/dashboard#schedule-calendar" className="crm-kpi-card group">
          <span className="crm-kpi-label">Meetings</span>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="crm-kpi-value">{userTodayMetrics.meetingsCount}</span>
            <span className="inline-flex items-center gap-0.5 text-xs font-medium text-blue-600">
              Calendar <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
            </span>
          </div>
        </Link>

        <Link to="/tasks?filter=completed" className="crm-kpi-card group">
          <span className="crm-kpi-label">Tasks Done</span>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="crm-kpi-value">{userTodayMetrics.tasksDone}</span>
            <span className="inline-flex items-center gap-0.5 text-xs font-medium text-blue-600">
              {isToday ? 'Completed' : selectedDate} <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
            </span>
          </div>
        </Link>

        <Link to="/tasks" className="crm-kpi-card group">
          <span className="crm-kpi-label">Total Actions</span>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="crm-kpi-value">{userTodayMetrics.totalActs}</span>
            <span className="inline-flex items-center gap-0.5 text-xs font-medium text-blue-600">
              All tasks <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
            </span>
          </div>
        </Link>
      </div>

      {/* 2. End-of-Day Summary Modal (opened via "Add Today Log") */}
      {summaryModalOpen && (
        <div
          className="crm-modal-backdrop"
          onClick={() => !savingLog && setSummaryModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="eod-summary-title"
            className="crm-modal max-w-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="crm-modal-header">
              <div className="flex items-center gap-2">
                <h2 id="eod-summary-title" className="text-sm font-semibold text-slate-900">
                  {isToday ? 'End-of-Day Summary' : `Report for ${selectedDate}`}
                </h2>
                <span className="crm-badge crm-badge-neutral tabular-nums">
                  {isToday ? todayKathmandu : selectedDate}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSummaryModalOpen(false)}
                disabled={savingLog}
                aria-label="Close modal"
                className="crm-icon-btn"
              >
                <X weight="bold" size={16} />
              </button>
            </div>

            <form onSubmit={handleSubmitCheckIn} className="flex flex-col flex-1 min-h-0">
              <div className="crm-modal-body space-y-4">
                <div>
                  <label htmlFor="daily-highlights" className="crm-label">
                    Wins &amp; Highlights
                  </label>
                  <textarea
                    id="daily-highlights"
                    rows={3}
                    value={highlights}
                    onChange={(e) => {
                      setHighlights(e.target.value);
                      setHighlightsError(null);
                    }}
                    readOnly={!isToday}
                    aria-required="true"
                    aria-invalid={Boolean(highlightsError)}
                    aria-describedby={highlightsError ? 'daily-highlights-error' : undefined}
                    placeholder="Sent revised quote, confirmed kickoff..."
                    className="crm-textarea"
                  />
                  {highlightsError && (
                    <p id="daily-highlights-error" role="alert" className="mt-1 text-xs text-rose-600">
                      {highlightsError}
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="daily-blockers" className="crm-label">
                    Blockers
                  </label>
                  <textarea
                    id="daily-blockers"
                    rows={3}
                    value={blockers}
                    onChange={(e) => setBlockers(e.target.value)}
                    readOnly={!isToday}
                    placeholder="Waiting on legal review or pricing approval..."
                    className="crm-textarea"
                  />
                </div>

                <div>
                  <label htmlFor="daily-tomorrow" className="crm-label">
                    Tomorrow&apos;s Focus
                  </label>
                  <textarea
                    id="daily-tomorrow"
                    rows={3}
                    value={tomorrowPriorities}
                    onChange={(e) => setTomorrowPriorities(e.target.value)}
                    readOnly={!isToday}
                    placeholder="Follow up on pending quotes..."
                    className="crm-textarea"
                  />
                </div>
              </div>

              <div className="crm-modal-footer">
                <button
                  type="button"
                  onClick={() => setSummaryModalOpen(false)}
                  disabled={savingLog}
                  className="crm-btn-secondary"
                >
                  Cancel
                </button>
                {isToday ? (
                  <button type="submit" disabled={savingLog} className="crm-btn-primary">
                    {savingLog && (
                      <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />
                    )}
                    <span>{savingLog ? 'Saving...' : 'Save Report'}</span>
                  </button>
                ) : (
                  <span className="text-xs text-slate-500">
                    This report is read-only. Only today&apos;s report can be edited.
                  </span>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 3. Admin (anyone) / Team Lead (own team): a member's reports */}
      {canViewMemberReports && (
        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <div>
              <h2 className="crm-section-title">
                {isAdmin ? "View a User's Reports" : "View a Team Member's Reports"}
              </h2>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {isAdmin
                  ? 'Any employee. Access is re-checked on every request.'
                  : 'Members of your team only. Access is re-checked on every request.'}
              </p>
            </div>
            <span className="crm-badge crm-badge-neutral">
              <Users aria-hidden="true" weight="bold" size={12} className="inline" />{' '}
              {isAdmin ? 'Admin' : 'Team Lead'}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 border-b border-slate-100 p-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label htmlFor="admin-report-user" className="crm-label">
                Team member
              </label>
              <select
                id="admin-report-user"
                className="crm-select w-full"
                value={adminSelectedUserId}
                onChange={(event) => setAdminView(event.target.value, adminDateFilter)}
              >
                <option value="">Select a user…</option>
                {adminUserOptions.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.fullName || member.full_name || member.email}
                    {' · '}
                    {normalizeDepartmentCode(member.department_code ?? member.role)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="admin-report-date" className="crm-label">
                Filter by date
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="admin-report-date"
                  type="date"
                  className="crm-input w-full text-xs"
                  value={adminDateFilter}
                  max={todayKathmandu}
                  onChange={(event) =>
                    setAdminView(adminSelectedUserId, event.target.value)
                  }
                />
                {adminDateFilter && (
                  <button
                    type="button"
                    className="crm-btn-secondary text-xs"
                    onClick={() => setAdminView(adminSelectedUserId, '')}
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          </div>

          {!adminSelectedUserId ? (
            <div className="crm-empty py-10">
              <p className="text-sm font-semibold text-slate-700">
                Select a team member to view their daily reports.
              </p>
              <p className="mt-1 text-xs text-slate-500">
                You will see today&apos;s report and their past reports, newest first.
              </p>
            </div>
          ) : (
            <div className="p-4 sm:p-5">
              <div className="mb-4 rounded-lg border border-blue-100 bg-blue-50/60 p-3">
                <p className="text-xs text-blue-900">
                  Viewing reports for{' '}
                  <span className="font-semibold">
                    {adminSelectedProfile?.fullName ||
                      adminSelectedProfile?.full_name ||
                      adminSelectedProfile?.email ||
                      'selected user'}
                  </span>
                  {adminSelectedProfile?.email ? ` (${adminSelectedProfile.email})` : ''}
                  {adminDateFilter ? ` on ${adminDateFilter}` : ' — today and past reports'}
                </p>
              </div>
              <DailyReportHistory
                title="Daily Reports"
                subtitle="Today's report and past reports, newest first"
                logs={adminReports}
                total={adminTotal}
                loading={adminLoading}
                loadingMore={adminLoadingMore}
                hasMore={adminReports.length < adminTotal}
                onLoadMore={() =>
                  loadAdminReports(adminSelectedUserId, adminPage + 1, adminDateFilter, 'append')
                }
                emptyTitle="No reports found"
                emptyDescription={
                  adminDateFilter
                    ? 'This user has no report for the selected date.'
                    : 'This user has not submitted any daily reports yet.'
                }
                ownerLabel={
                  adminSelectedProfile?.fullName ||
                  adminSelectedProfile?.full_name ||
                  adminSelectedProfile?.email ||
                  undefined
                }
              />
            </div>
          )}
        </div>
      )}

      {/* 4. Signed-in user's own past reports */}
      <DailyReportHistory
        title="Your Daily Reports"
        subtitle="Today's report and past reports, newest first"
        logs={myReports}
        total={myTotal}
        loading={myLoading}
        loadingMore={myLoadingMore}
        hasMore={myReports.length < myTotal}
        onLoadMore={() => void loadMyReports(myPage + 1, 'append')}
        emptyTitle="No daily reports yet"
        emptyDescription="Your submitted daily reports will appear here, newest first."
        editableDate={todayKathmandu}
        onEdit={openTodayReport}
        headerAction={
          <button
            type="button"
            onClick={openTodayReport}
            className="crm-btn-primary h-8 text-xs"
          >
            {hasTodayReport ? (
              <PencilSimple aria-hidden="true" weight="bold" size={14} />
            ) : (
              <Plus aria-hidden="true" weight="bold" size={14} />
            )}
            <span>{hasTodayReport ? "Edit Today's Log" : 'Add Today Log'}</span>
          </button>
        }
      />

      {/* 5. Admin Team Daily Summary */}
      {canViewTeamMatrix && (
        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <h2 className="crm-section-title">Team Daily Summary</h2>
            <span className="text-xs tabular-nums text-slate-400">
              {isToday ? todayKathmandu : selectedDate}
            </span>
          </div>

          {loading ? (
            <div className="p-4 space-y-2.5">
              <div className="h-9 crm-skeleton" />
              <div className="h-9 crm-skeleton" />
              <div className="h-9 crm-skeleton" />
            </div>
          ) : teamMatrix.length === 0 ? (
            <div className="crm-empty py-10">
              <p className="text-xs text-slate-500">No team members found.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Team Member</th>
                    <th>Department</th>
                    <th className="text-right">Calls</th>
                    <th className="text-right">Meetings</th>
                    <th className="text-right">Tasks Done</th>
                    <th>Status</th>
                    <th>Highlights</th>
                  </tr>
                </thead>
                <tbody>
                  {teamMatrix.map((item) => (
                    <tr key={item.profile.id}>
                      <td className="font-semibold text-slate-900">
                        {item.profile.fullName || item.profile.full_name}
                      </td>
                      <td className="capitalize text-slate-500">{item.profile.role}</td>
                      <td className="text-right font-mono font-semibold tabular-nums text-slate-800">
                        {item.calls}
                      </td>
                      <td className="text-right font-mono font-semibold tabular-nums text-slate-800">
                        {item.meetings}
                      </td>
                      <td className="text-right font-mono font-semibold tabular-nums text-slate-800">
                        {item.tasksCompleted}
                      </td>
                      <td>
                        <span
                          className={`crm-badge ${
                            item.hasSubmitted ? 'crm-badge-emerald' : 'crm-badge-amber'
                          }`}
                        >
                          {item.hasSubmitted ? 'Submitted' : 'Pending'}
                        </span>
                      </td>
                      <td className="max-w-xs truncate text-slate-600">
                        {item.highlights || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
