import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  CircleNotch,
  ArrowUpRight,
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

export const DailyProgressPage: React.FC = () => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();

  const [activities, setActivities] = useState<Activity[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [dailyLogs, setDailyLogs] = useState<DailyProgressLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingLog, setSavingLog] = useState(false);

  const [highlights, setHighlights] = useState('');
  const [blockers, setBlockers] = useState('');
  const [tomorrowPriorities, setTomorrowPriorities] = useState('');

  const orgRole = resolveOrgRole(profile);
  const canViewTeamMatrix = orgRole === 'admin' || orgRole === 'team_lead';
  const todayKathmandu = getKathmanduDateString();

  const loadData = async () => {
    try {
      setLoading(true);
      const [allActs, allProfiles, allLogs] = await Promise.all([
        crmStore.getActivities(),
        crmStore.getProfiles(),
        crmStore.getDailyProgressLogs(todayKathmandu),
      ]);
      setActivities(allActs);
      setProfiles(allProfiles);
      setDailyLogs(allLogs);

      const myLog = allLogs.find((l) => (l.userId || l.user_id) === user?.id);
      if (myLog) {
        setHighlights(myLog.highlights || myLog.summary_note || '');
        setBlockers(myLog.blockers || '');
        setTomorrowPriorities(myLog.tomorrowPriorities || '');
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
  }, [user?.id]);

  const userTodayMetrics = useMemo(() => {
    const userActs = activities.filter((a) => {
      const isMyAct = a.performedBy === user?.id;
      const actDate = a.activityDate ? a.activityDate.split('T')[0] : '';
      return isMyAct && actDate === todayKathmandu;
    });

    const callsCount = userActs.filter((a) => a.type === ActivityType.CALL).length;
    const meetingsCount = userActs.filter((a) => a.type === ActivityType.MEETING).length;
    const tasksDone = userActs.filter((a) => a.isCompleted).length;

    return {
      callsCount,
      meetingsCount,
      tasksDone,
      totalActs: userActs.length,
    };
  }, [activities, user?.id, todayKathmandu]);

  const handleSubmitCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;

    try {
      setSavingLog(true);
      await crmStore.saveDailyProgressLog({
        userId: user.id,
        logDate: todayKathmandu,
        callsCount: userTodayMetrics.callsCount,
        meetingsCount: userTodayMetrics.meetingsCount,
        dealsMovedCount: 0,
        highlights: highlights.trim() || undefined,
        blockers: blockers.trim() || undefined,
        tomorrowPriorities: tomorrowPriorities.trim() || undefined,
      });

      showToast('Daily report saved', 'success');
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to save daily report';
      showToast(message, 'error');
    } finally {
      setSavingLog(false);
    }
  };

  const teamMatrix = useMemo(() => {
    const viewerDept = normalizeDepartmentCode(profile?.department_code ?? profile?.role);
    const scopedProfiles = profiles.filter((p) => {
      if (orgRole === 'admin') {
        return normalizeDepartmentCode(p.department_code ?? p.role) === 'sales';
      }
      return normalizeDepartmentCode(p.department_code ?? p.role) === viewerDept;
    });

    return scopedProfiles.map((p) => {
      const repActs = activities.filter((a) => {
        const isRep = a.performedBy === p.id;
        const actDate = a.activityDate ? a.activityDate.split('T')[0] : '';
        return isRep && actDate === todayKathmandu;
      });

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
  }, [profiles, activities, dailyLogs, todayKathmandu, orgRole, profile?.department_code, profile?.role]);

  return (
    <div className="crm-page">
      {/* 1. Today's KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Link to="/tasks?filter=today" className="crm-kpi-card group">
          <span className="crm-kpi-label">Calls Today</span>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="crm-kpi-value">{userTodayMetrics.callsCount}</span>
            <span className="inline-flex items-center gap-0.5 text-xs font-medium text-blue-600">
              Today <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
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
              Completed <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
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

      {/* 2. End-of-Day Summary Form */}
      <div className="crm-card overflow-hidden">
        <div className="crm-section-header">
          <h2 className="crm-section-title">End-of-Day Summary</h2>
          <span className="crm-badge crm-badge-neutral tabular-nums">{todayKathmandu}</span>
        </div>

        <form onSubmit={handleSubmitCheckIn} className="p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div>
              <label htmlFor="daily-highlights" className="crm-label">
                Wins &amp; Highlights
              </label>
              <textarea
                id="daily-highlights"
                rows={3}
                value={highlights}
                onChange={(e) => setHighlights(e.target.value)}
                placeholder="Sent revised quote, confirmed kickoff..."
                className="crm-textarea"
              />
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
                placeholder="Follow up on pending quotes..."
                className="crm-textarea"
              />
            </div>
          </div>

          <div className="flex items-center justify-end pt-3 border-t border-slate-100">
            <button type="submit" disabled={savingLog} className="crm-btn-primary">
              {savingLog && (
                <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />
              )}
              <span>{savingLog ? 'Saving...' : 'Save Report'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* 3. Admin Team Daily Summary */}
      {canViewTeamMatrix && (
        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <h2 className="crm-section-title">Team Daily Summary</h2>
            <span className="text-xs tabular-nums text-slate-400">{todayKathmandu}</span>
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
