import React, { useState, useEffect, useMemo } from 'react';
import {
  CheckSquare,
  Clock,
  Warning,
  CheckCircle,
  Plus,
  CalendarBlank,
  ArrowClockwise,
  PhoneCall,
  Buildings,
  Handshake,
  Check,
} from '@phosphor-icons/react';
import { crmStore } from '../lib/crmStore';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Activity, Client, Deal, ActivityType } from '../types/crm';
import { LogActivityModal } from '../components/activities/LogActivityModal';

export const TasksPage: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [activities, setActivities] = useState<Activity[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [loading, setLoading] = useState(true);

  const [isLogModalOpen, setIsLogModalOpen] = useState(false);

  // Quick Complete Dialog State
  const [completingTask, setCompletingTask] = useState<Activity | null>(null);
  const [outcomeNote, setOutcomeNote] = useState('');

  const loadData = async () => {
    try {
      setLoading(true);
      const [allActs, allClients, allDeals] = await Promise.all([
        crmStore.getActivities(),
        crmStore.getClients(),
        crmStore.getDeals(),
      ]);
      setActivities(allActs);
      setClients(allClients);
      setDeals(allDeals);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load tasks';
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

  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const dealMap = useMemo(() => new Map(deals.map((d) => [d.id, d])), [deals]);

  // Group into Overdue, Today, Upcoming, and Completed
  const { overdue, today, upcoming, completed } = useMemo(() => {
    const todayStr = new Date().toISOString().split('T')[0];
    const overdueList: Activity[] = [];
    const todayList: Activity[] = [];
    const upcomingList: Activity[] = [];
    const completedList: Activity[] = [];

    activities.forEach((act) => {
      if (act.isCompleted) {
        completedList.push(act);
      } else {
        const actDateStr = act.activityDate ? act.activityDate.split('T')[0] : '';
        if (actDateStr < todayStr) {
          overdueList.push(act);
        } else if (actDateStr === todayStr) {
          todayList.push(act);
        } else {
          upcomingList.push(act);
        }
      }
    });

    return {
      overdue: overdueList,
      today: todayList,
      upcoming: upcomingList,
      completed: completedList.slice(0, 10), // Show latest 10 completed
    };
  }, [activities]);

  const handleConfirmComplete = async () => {
    if (!completingTask) return;
    try {
      await crmStore.completeActivity(completingTask.id, outcomeNote);
      showToast('Task marked as completed', 'success');
      setCompletingTask(null);
      setOutcomeNote('');
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to complete task';
      showToast(message, 'error');
    }
  };

  const handlePostpone = async (act: Activity) => {
    try {
      const actDate = act.activityDate || act.occurred_at || new Date().toISOString();
      const currentDate = new Date(actDate);
      currentDate.setDate(currentDate.getDate() + 2);
      await crmStore.rescheduleActivity(act.id, currentDate.toISOString());
      showToast('Task pushed by +2 days', 'info');
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to reschedule';
      showToast(message, 'error');
    }
  };

  const renderTaskItem = (act: Activity, isOverdue: boolean = false) => {
    const client = clientMap.get(act.clientId || act.client_id);
    const deal = (act.dealId || act.deal_id) ? dealMap.get(act.dealId || act.deal_id || '') : null;

    return (
      <div
        key={act.id}
        className={`flex items-start justify-between rounded-xl border p-3.5 transition-all ${
          isOverdue
            ? 'border-rose-200 bg-rose-50/40 hover:border-rose-300'
            : 'border-slate-200 bg-white hover:border-slate-300 shadow-2xs'
        }`}
      >
        <div className="flex items-start gap-3">
          <button
            onClick={() => {
              if (act.isCompleted) return;
              setCompletingTask(act);
              setOutcomeNote('');
            }}
            disabled={act.isCompleted}
            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
              act.isCompleted
                ? 'border-emerald-500 bg-emerald-500 text-white'
                : isOverdue
                ? 'border-rose-300 hover:bg-rose-100'
                : 'border-slate-300 hover:border-blue-500 hover:bg-blue-50'
            }`}
          >
            {act.isCompleted && <Check weight="bold" size={12} />}
          </button>

          <div>
            <div className={`text-xs font-bold ${act.isCompleted ? 'line-through text-slate-400' : 'text-slate-900'}`}>
              {act.title}
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
              <span className="flex items-center gap-1 font-medium text-slate-700">
                <Buildings weight="duotone" size={12} />
                <span>{client?.name || client?.contact_name || 'Client'}</span>
              </span>

              {deal && (
                <>
                  <span>•</span>
                  <span className="flex items-center gap-1 text-blue-600">
                    <Handshake weight="duotone" size={12} />
                    <span>{deal.title}</span>
                  </span>
                </>
              )}

              <span>•</span>
              <span className={`font-mono ${isOverdue ? 'font-bold text-rose-600' : 'text-slate-600'}`}>
                {new Date(act.activityDate || act.occurred_at || new Date().toISOString()).toLocaleDateString()}
              </span>
            </div>

            {act.description && (
              <p className="mt-1.5 text-xs text-slate-600 leading-relaxed bg-white/70 p-1.5 rounded border border-slate-100">
                {act.description}
              </p>
            )}
          </div>
        </div>

        {!act.isCompleted && (
          <div className="flex items-center gap-1.5 shrink-0 ml-3">
            <button
              onClick={() => handlePostpone(act)}
              className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
              title="Postpone by 2 days"
            >
              <ArrowClockwise weight="bold" size={12} />
              <span>+2 Days</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-hidden">
      {/* Top Banner */}
      <div className="border-b border-slate-200 bg-white px-6 py-4 shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="heading-3 text-slate-900 flex items-center gap-2">
              <CheckSquare weight="bold" className="text-blue-600" />
              <span>Sales Follow-ups & Tasks</span>
            </h1>
            <p className="caption-5 text-slate-700 mt-0.5">
              Never miss a scheduled client follow-up, quotation call, or contract review
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => setIsLogModalOpen(true)}
              className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 transition-colors"
            >
              <Plus weight="bold" size={14} />
              <span>Create Task / Follow-up</span>
            </button>
          </div>
        </div>

        {/* Task Counters */}
        <div className="mt-4 grid grid-cols-3 gap-4 pt-3 border-t border-slate-100">
          <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-2.5 text-center">
            <span className="caption-5 text-rose-700 uppercase tracking-wider font-bold">Overdue Action</span>
            <div className="font-mono text-lg font-bold text-rose-600 mt-0.5">{overdue.length}</div>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-2.5 text-center">
            <span className="caption-5 text-amber-700 uppercase tracking-wider font-bold">Due Today</span>
            <div className="font-mono text-lg font-bold text-amber-600 mt-0.5">{today.length}</div>
          </div>
          <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-2.5 text-center">
            <span className="caption-5 text-blue-700 uppercase tracking-wider font-bold">Upcoming</span>
            <div className="font-mono text-lg font-bold text-blue-600 mt-0.5">{upcoming.length}</div>
          </div>
        </div>
      </div>

      {/* Main Task List Content */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-500">Loading scheduled tasks...</div>
        ) : (
          <>
            {/* Overdue Section */}
            {overdue.length > 0 && (
              <div>
                <div className="flex items-center gap-2 mb-3">
                  <Warning weight="fill" className="h-4 w-4 text-rose-600" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-rose-800">
                    Overdue Actions ({overdue.length})
                  </h3>
                </div>
                <div className="space-y-2">
                  {overdue.map((act) => renderTaskItem(act, true))}
                </div>
              </div>
            )}

            {/* Today Section */}
            <div>
              <div className="flex items-center gap-2 mb-3">
                <Clock weight="fill" className="h-4 w-4 text-amber-600" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                  Due Today ({today.length})
                </h3>
              </div>
              <div className="space-y-2">
                {today.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-700">
                    No tasks due today. You are all caught up!
                  </div>
                ) : (
                  today.map((act) => renderTaskItem(act, false))
                )}
              </div>
            </div>

            {/* Upcoming Section */}
            <div>
              <div className="flex items-center gap-2 mb-3">
                <CalendarBlank weight="bold" className="h-4 w-4 text-blue-600" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                  Upcoming Actions ({upcoming.length})
                </h3>
              </div>
              <div className="space-y-2">
                {upcoming.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-700">
                    No upcoming tasks scheduled.
                  </div>
                ) : (
                  upcoming.map((act) => renderTaskItem(act, false))
                )}
              </div>
            </div>

            {/* Completed Section */}
            {completed.length > 0 && (
              <div className="pt-4 border-t border-slate-200">
                <div className="flex items-center gap-2 mb-3">
                  <CheckCircle weight="fill" className="h-4 w-4 text-emerald-600" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Recently Completed ({completed.length})
                  </h3>
                </div>
                <div className="space-y-2 opacity-75">
                  {completed.map((act) => renderTaskItem(act, false))}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Completion Modal */}
      {completingTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900">Complete Follow-up Task</h3>
            <p className="caption-5 text-slate-700 mt-0.5">Record key outcome for the client account history</p>

            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
              <span className="font-semibold text-slate-900">{completingTask.title}</span>
            </div>

            <div className="mt-4">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Outcome Note / Next Steps
              </label>
              <textarea
                rows={3}
                value={outcomeNote}
                onChange={(e) => setOutcomeNote(e.target.value)}
                placeholder="Spoke with client, requested updated quotation by Thursday..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none resize-none"
              />
            </div>

            <div className="mt-5 flex items-center justify-end gap-3">
              <button
                onClick={() => setCompletingTask(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmComplete}
                className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 shadow-sm"
              >
                <Check weight="bold" size={14} />
                <span>Mark as Done</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Create Modal */}
      <LogActivityModal
        isOpen={isLogModalOpen}
        onClose={() => setIsLogModalOpen(false)}
        onLogged={() => {
          setIsLogModalOpen(false);
          loadData();
        }}
      />
    </div>
  );
};
