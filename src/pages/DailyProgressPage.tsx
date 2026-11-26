import React, { useState, useEffect, useMemo } from 'react';
import {
  ChartBar,
  PhoneCall,
  Users,
  CheckCircle,
  CalendarCheck,
  TrendUp,
  CircleNotch,
  FloppyDisk,
  ShieldCheck,
  Clock,
  Sparkle,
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

export const DailyProgressPage: React.FC = () => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();

  const [activities, setActivities] = useState<Activity[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [dailyLogs, setDailyLogs] = useState<DailyProgressLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingLog, setSavingLog] = useState(false);

  // Form inputs for End-of-Day Check-in
  const [highlights, setHighlights] = useState('');
  const [blockers, setBlockers] = useState('');
  const [tomorrowPriorities, setTomorrowPriorities] = useState('');

  const isAdmin = profile?.role === UserRole.ADMIN;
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

      // Populate current user's existing log if submitted
      const myLog = allLogs.find((l) => (l.userId || l.user_id) === user?.id);
      if (myLog) {
        setHighlights(myLog.highlights || myLog.summary_note || '');
        setBlockers(myLog.blockers || '');
        setTomorrowPriorities(myLog.tomorrowPriorities || myLog.blockers || '');
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load progress';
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

  // Compute today's metrics for the logged-in user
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

  // Handle saving the End-of-Day check-in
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

      showToast('Daily progress check-in saved and recorded for management review', 'success');
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to save daily log';
      showToast(message, 'error');
    } finally {
      setSavingLog(false);
    }
  };

  // Matrix roll-up for Admin: per-rep stats today
  const teamMatrix = useMemo(() => {
    return profiles.map((p) => {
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
        blockers: submittedLog?.blockers,
      };
    });
  }, [profiles, activities, dailyLogs, todayKathmandu]);

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-y-auto">
      {/* Header Banner */}
      <div className="border-b border-slate-200 bg-white px-6 py-4 shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="heading-3 text-slate-900 flex items-center gap-2">
              <CalendarCheck weight="bold" className="text-purple-600" />
              <span>Daily Sales Check-in & Activity Rollup</span>
            </h1>
            <p className="caption-5 text-slate-700 mt-0.5">
              Automated daily metric calculation — no manual spreadsheet consolidation required
            </p>
          </div>

          <div className="flex items-center gap-3">
            <span className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs font-semibold text-slate-700">
              Date: {todayKathmandu} (NPT)
            </span>
          </div>
        </div>
      </div>

      <div className="p-6 space-y-8 max-w-6xl mx-auto w-full">
        {/* Metric Cards Today */}
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-3">
            Your Activity Tally Today ({profile?.fullName})
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="caption-5 text-slate-700 uppercase tracking-wider">Calls Logged</span>
                <PhoneCall weight="bold" className="text-blue-600" size={18} />
              </div>
              <div className="font-mono text-2xl font-bold text-slate-900 mt-2">
                {userTodayMetrics.callsCount}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="caption-5 text-slate-700 uppercase tracking-wider">Meetings Held</span>
                <Users weight="bold" className="text-purple-600" size={18} />
              </div>
              <div className="font-mono text-2xl font-bold text-slate-900 mt-2">
                {userTodayMetrics.meetingsCount}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="caption-5 text-slate-700 uppercase tracking-wider">Tasks Done</span>
                <CheckCircle weight="bold" className="text-emerald-600" size={18} />
              </div>
              <div className="font-mono text-2xl font-bold text-slate-900 mt-2">
                {userTodayMetrics.tasksDone}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="caption-5 text-slate-700 uppercase tracking-wider">Total Actions</span>
                <Sparkle weight="bold" className="text-amber-600" size={18} />
              </div>
              <div className="font-mono text-2xl font-bold text-slate-900 mt-2">
                {userTodayMetrics.totalActs}
              </div>
            </div>
          </div>
        </div>

        {/* End-of-Day Check-in Submission Form */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-5">
            <div>
              <h3 className="text-base font-bold text-slate-900">End-of-Day Summary</h3>
              <p className="caption-5 text-slate-700">Take 60 seconds before leaving to log your key highlights</p>
            </div>
            <span className="rounded-full bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700">
              Auto-Synced to Leadership
            </span>
          </div>

          <form onSubmit={handleSubmitCheckIn} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Today's Highlights & Wins
              </label>
              <textarea
                rows={2}
                value={highlights}
                onChange={(e) => setHighlights(e.target.value)}
                placeholder="e.g. Sent revised proposal to Nabil Bank, scheduled CEO meeting with Daraz..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 resize-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Blockers & Challenges
              </label>
              <textarea
                rows={2}
                value={blockers}
                onChange={(e) => setBlockers(e.target.value)}
                placeholder="e.g. Awaiting legal approval on SLA agreement clauses..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 resize-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Top Focus for Tomorrow
              </label>
              <textarea
                rows={2}
                value={tomorrowPriorities}
                onChange={(e) => setTomorrowPriorities(e.target.value)}
                placeholder="e.g. Follow up with Sanima Life procurement, close Q4 retainer contract..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 resize-none"
              />
            </div>

            <div className="flex items-center justify-end pt-2">
              <button
                type="submit"
                disabled={savingLog}
                className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50 transition-colors"
              >
                {savingLog ? (
                  <>
                    <CircleNotch weight="bold" className="h-4 w-4 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <FloppyDisk weight="bold" size={14} />
                    <span>Save Daily Progress</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>

        {/* Admin Team Activity Matrix */}
        {isAdmin && (
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-4">
              <div className="flex items-center gap-2">
                <ShieldCheck weight="bold" className="text-blue-600 h-5 w-5" />
                <h3 className="text-base font-bold text-slate-900">Team Activity Matrix (Admin View)</h3>
              </div>
              <span className="caption-5 text-slate-700 font-mono">Live Rollup for {todayKathmandu}</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold uppercase text-slate-700">
                  <tr>
                    <th className="px-4 py-2.5">Team Member</th>
                    <th className="px-4 py-2.5">Role</th>
                    <th className="px-4 py-2.5 text-center">Calls Made</th>
                    <th className="px-4 py-2.5 text-center">Meetings</th>
                    <th className="px-4 py-2.5 text-center">Tasks Completed</th>
                    <th className="px-4 py-2.5">Check-in Status</th>
                    <th className="px-4 py-2.5">Key Highlights</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {teamMatrix.map((item) => (
                    <tr key={item.profile.id} className="hover:bg-slate-50/50">
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        {item.profile.fullName}
                      </td>
                      <td className="px-4 py-3 text-slate-500 capitalize">
                        {item.profile.role}
                      </td>
                      <td className="px-4 py-3 text-center font-mono font-bold text-slate-800">
                        {item.calls}
                      </td>
                      <td className="px-4 py-3 text-center font-mono font-bold text-slate-800">
                        {item.meetings}
                      </td>
                      <td className="px-4 py-3 text-center font-mono font-bold text-slate-800">
                        {item.tasksCompleted}
                      </td>
                      <td className="px-4 py-3">
                        {item.hasSubmitted ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                            <CheckCircle weight="fill" size={10} /> Submitted
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                            <Clock weight="bold" size={10} /> Pending
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-600 truncate max-w-xs">
                        {item.highlights || '--'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
