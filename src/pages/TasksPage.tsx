import React, { useState, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Plus,
  Check,
  X,
  ArrowUpRight,
  CaretLeft,
  CaretRight,
} from '@phosphor-icons/react';
import { crmStore } from '../lib/crmStore';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Activity, ActivityType, Client, Lead } from '../types/crm';
import { LogActivityModal } from '../components/activities/LogActivityModal';
import { HandoverBadge } from '../components/handover/HandoverBadge';
import {
  getFollowUpDueStatus,
  getKathmanduDateString,
  formatKathmanduDateTime,
} from '../lib/formatters';
import { toBikramSambat } from '../lib/nepalCalendar';
import { useOpenFromQuery } from '@/lib/useOpenFromQuery';
import { usePageLoading, usePageState } from '@/lib/pageMemory';

const FOLLOW_UP_TYPE_LABELS: Record<string, string> = {
  call: 'Phone Call',
  meeting: 'Meeting',
  email: 'Email',
  note: 'Note / WhatsApp',
  follow_up: 'Scheduled Follow-up',
};

export const TasksPage: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawFilter = searchParams.get('filter');
  const activeFilter: 'all' | 'overdue' | 'today' | 'upcoming' | 'completed' =
    rawFilter === 'overdue' ||
    rawFilter === 'today' ||
    rawFilter === 'upcoming' ||
    rawFilter === 'completed'
      ? rawFilter
      : 'all';

  const selectTaskFilter = (next: 'overdue' | 'today' | 'upcoming' | 'completed') => {
    if (activeFilter === next) {
      setSearchParams({});
    } else {
      setSearchParams({ filter: next });
    }
  };

  const [activities, setActivities] = usePageState<Activity[]>('tasks:activities', []);
  const [clients, setClients] = usePageState<Client[]>('tasks:clients', []);
  const [leads, setLeads] = usePageState<Lead[]>('tasks:leads', []);
  const [loading, setLoading] = usePageLoading('tasks:activities');
  const [loadError, setLoadError] = useState<string | null>(null);

  const [isLogModalOpen, setIsLogModalOpen] = useState(false);
  useOpenFromQuery(() => setIsLogModalOpen(true));

  const [completingTask, setCompletingTask] = useState<Activity | null>(null);
  const [outcomeNote, setOutcomeNote] = useState('');

  const todayStr = getKathmanduDateString();
  const [calendarMonthDate, setCalendarMonthDate] = useState<Date>(() => {
    const [y, m] = todayStr.split('-').map(Number);
    return new Date(y, m - 1, 1);
  });
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(null);

  const loadData = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const [allActs, allClients, allLeads] = await Promise.all([
        crmStore.getFollowUpTasks(),
        crmStore.getClients(),
        crmStore.getLeads(),
      ]);
      setActivities(allActs);
      setClients(allClients);
      setLeads(allLeads);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load tasks';
      setLoadError(message);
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

  useEffect(() => {
    if (!completingTask) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCompletingTask(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [completingTask]);

  const clientMap = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const leadMap = useMemo(() => new Map(leads.map((l) => [l.id, l])), [leads]);

  const { overdue, today, upcoming, completed } = useMemo(() => {
    const overdueList: Activity[] = [];
    const todayList: Activity[] = [];
    const upcomingList: Activity[] = [];
    const completedList: Activity[] = [];

    activities.forEach((act) => {
      if (!act.is_task) return;
      const status = getFollowUpDueStatus(act);
      if (status === 'completed') completedList.push(act);
      else if (status === 'overdue') overdueList.push(act);
      else if (status === 'today') todayList.push(act);
      else upcomingList.push(act);
    });

    return {
      overdue: overdueList,
      today: todayList,
      upcoming: upcomingList,
      completed: completedList.slice(0, 10),
    };
  }, [activities]);

  const tasksByDate = useMemo(() => {
    const map = new Map<string, Activity[]>();
    for (const act of activities) {
      const dateStr = (act.due_at || act.activityDate || act.occurred_at || '').slice(0, 10);
      if (!dateStr) continue;
      const list = map.get(dateStr) || [];
      list.push(act);
      map.set(dateStr, list);
    }
    return map;
  }, [activities]);

  const miniCalendarCells = useMemo(() => {
    const year = calendarMonthDate.getFullYear();
    const month = calendarMonthDate.getMonth();
    const firstDayOfWeek = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const cells: Array<{ dateStr: string | null; dayNum: number | null }> = [];
    for (let i = 0; i < firstDayOfWeek; i++) {
      cells.push({ dateStr: null, dayNum: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ dateStr, dayNum: d });
    }
    return cells;
  }, [calendarMonthDate]);

  const miniCalendarBs = useMemo(
    () =>
      toBikramSambat(
        new Date(Date.UTC(calendarMonthDate.getFullYear(), calendarMonthDate.getMonth(), 15, 12))
      ),
    [calendarMonthDate]
  );

  const selectedDateTasks = useMemo(
    () => (selectedCalendarDate ? tasksByDate.get(selectedCalendarDate) || [] : []),
    [selectedCalendarDate, tasksByDate]
  );

  const handleConfirmComplete = async () => {
    if (!completingTask) return;
    try {
      await crmStore.completeActivity(completingTask.id, outcomeNote);
      showToast('Task completed', 'success');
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
      showToast('Moved forward by 2 days', 'info');
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to reschedule';
      showToast(message, 'error');
    }
  };

  const renderTaskItem = (act: Activity, isOverdue: boolean = false) => {
    const client = clientMap.get(act.clientId || act.client_id || '');
    const lead = leadMap.get(act.leadId || act.lead_id || '');
    const targetLabel = lead
      ? `Lead: ${lead.name}${lead.company_name ? ` · ${lead.company_name}` : ''}`
      : client?.name || client?.contact_name || 'Client';
    const targetLink = lead
      ? `/leads/pipeline/${lead.id}`
      : act.clientId || act.client_id
        ? `/clients?clientId=${act.clientId || act.client_id}`
        : '/clients';
    const dueStatus = getFollowUpDueStatus(act);

    return (
      <div
        key={act.id}
        className={`flex items-center justify-between gap-3 px-4 py-3 transition-colors ${
          isOverdue ? 'bg-rose-50/30 hover:bg-rose-50/50' : 'hover:bg-slate-50/70'
        }`}
      >
        <div className="flex items-start gap-3 min-w-0">
          <button
            type="button"
            aria-label={`Mark "${act.title}" as done`}
            onClick={() => {
              if (act.isCompleted) return;
              setCompletingTask(act);
              setOutcomeNote('');
            }}
            disabled={act.isCompleted}
            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
              act.isCompleted
                ? 'border-emerald-600 bg-emerald-600 text-white'
                : isOverdue
                  ? 'border-rose-400 bg-white hover:bg-rose-50'
                  : 'border-slate-300 bg-white hover:border-blue-500'
            }`}
          >
            {act.isCompleted && <Check aria-hidden="true" weight="bold" size={11} />}
          </button>

          <div className="min-w-0">
            <div
              className={`text-xs font-semibold ${
                act.isCompleted ? 'line-through text-slate-400' : 'text-slate-900'
              }`}
            >
              {act.title}
              <HandoverBadge
                table="activities"
                recordId={act.id}
                ownerId={act.user_id}
                className="ml-1.5 align-middle"
              />
            </div>

            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
              <span
                className={`crm-badge ${
                  lead ? 'crm-badge-amber' : 'crm-badge-neutral'
                }`}
              >
                {lead ? 'Lead' : 'Client'}
              </span>
              <Link
                to={targetLink}
                className="font-medium text-slate-700 hover:text-blue-600 hover:underline"
              >
                {targetLabel}
              </Link>
              <span>·</span>
              <span className="crm-badge crm-badge-blue">
                {FOLLOW_UP_TYPE_LABELS[act.type] || act.type}
              </span>
              <span>·</span>
              <span
                className={`tabular-nums ${
                  isOverdue ? 'font-semibold text-rose-600' : 'text-slate-400'
                }`}
              >
                {formatKathmanduDateTime(act.due_at || act.activityDate || act.occurred_at)}
              </span>
              {dueStatus === 'overdue' && <span className="crm-badge crm-badge-rose">Overdue</span>}
              {dueStatus === 'today' && <span className="crm-badge crm-badge-amber">Today</span>}
            </div>

            {(act.notes || act.description) && (
              <p className="mt-0.5 text-[11px] text-slate-500 line-clamp-1">
                {act.notes || act.description}
              </p>
            )}
          </div>
        </div>

        {!act.isCompleted && (
          <button
            type="button"
            onClick={() => handlePostpone(act)}
            className="crm-btn-secondary h-7 px-2 text-[11px] shrink-0"
            title="Postpone by 2 days"
          >
            +2d
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="crm-page">
      {loadError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-rose-700">{loadError}</span>
          <button type="button" onClick={loadData} className="crm-btn-secondary h-8 text-xs">
            Retry
          </button>
        </div>
      )}

      {/* 1. Summary KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <button
          type="button"
          onClick={() => selectTaskFilter('overdue')}
          className={`crm-kpi-card ${activeFilter === 'overdue' ? 'crm-kpi-card-active' : ''}`}
        >
          <span className="crm-kpi-label">Overdue</span>
          <div className="mt-2 flex items-baseline justify-between gap-2 w-full">
            <span className={`crm-kpi-value ${overdue.length > 0 ? 'text-rose-600' : 'text-slate-900'}`}>
              {overdue.length}
            </span>
            <span className="text-xs font-medium text-slate-500">
              {activeFilter === 'overdue' ? 'Filtered' : 'Filter'}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => selectTaskFilter('today')}
          className={`crm-kpi-card ${activeFilter === 'today' ? 'crm-kpi-card-active' : ''}`}
        >
          <span className="crm-kpi-label">Due Today</span>
          <div className="mt-2 flex items-baseline justify-between gap-2 w-full">
            <span className="crm-kpi-value">{today.length}</span>
            <span className="text-xs font-medium text-slate-500">
              {activeFilter === 'today' ? 'Filtered' : 'Filter'}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => selectTaskFilter('upcoming')}
          className={`crm-kpi-card ${activeFilter === 'upcoming' ? 'crm-kpi-card-active' : ''}`}
        >
          <span className="crm-kpi-label">Upcoming</span>
          <div className="mt-2 flex items-baseline justify-between gap-2 w-full">
            <span className="crm-kpi-value">{upcoming.length}</span>
            <span className="text-xs font-medium text-slate-500">
              {activeFilter === 'upcoming' ? 'Filtered' : 'Filter'}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => selectTaskFilter('completed')}
          className={`crm-kpi-card ${activeFilter === 'completed' ? 'crm-kpi-card-active' : ''}`}
        >
          <span className="crm-kpi-label">Completed</span>
          <div className="mt-2 flex items-baseline justify-between gap-2 w-full">
            <span className="crm-kpi-value">{completed.length}</span>
            <span className="text-xs font-medium text-slate-500">
              {activeFilter === 'completed' ? 'Filtered' : 'Filter'}
            </span>
          </div>
        </button>
      </div>

      {/* 2. Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {activeFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setSearchParams({})}
              className="crm-badge crm-badge-blue hover:bg-blue-100 transition-colors"
            >
              <span className="capitalize">Filter: {activeFilter}</span>
              <X aria-hidden="true" weight="bold" size={11} />
            </button>
          )}
          {selectedCalendarDate && (
            <button
              type="button"
              onClick={() => setSelectedCalendarDate(null)}
              className="crm-badge crm-badge-blue hover:bg-blue-100 transition-colors"
            >
              <span className="tabular-nums">Date: {selectedCalendarDate}</span>
              <X aria-hidden="true" weight="bold" size={11} />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setIsLogModalOpen(true)}
          className="crm-btn-primary ml-auto"
        >
          <Plus aria-hidden="true" weight="bold" size={14} />
          <span>Add Follow-up</span>
        </button>
      </div>

      {/* 3. Main Layout: Task Lists + Compact Calendar */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_296px] gap-5 items-start">
        <div className="space-y-4 min-w-0">
          {loading ? (
            <div className="crm-card p-4 space-y-2.5">
              <div className="h-10 crm-skeleton" />
              <div className="h-10 crm-skeleton" />
              <div className="h-10 crm-skeleton" />
            </div>
          ) : selectedCalendarDate ? (
            <div className="crm-card overflow-hidden">
              <div className="crm-section-header">
                <span className="text-xs font-semibold text-slate-900 tabular-nums">
                  {selectedCalendarDate} ({selectedDateTasks.length})
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedCalendarDate(null)}
                  className="crm-btn-ghost h-7 px-2"
                >
                  Show all dates
                </button>
              </div>
              {selectedDateTasks.length === 0 ? (
                <div className="crm-empty py-10">
                  <p className="text-xs text-slate-500">No tasks scheduled for {selectedCalendarDate}.</p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {selectedDateTasks.map((act) =>
                    renderTaskItem(
                      act,
                      !act.isCompleted &&
                        (act.due_at || act.activityDate || '').slice(0, 10) < todayStr
                    )
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {(activeFilter === 'overdue' || (activeFilter === 'all' && overdue.length > 0)) && (
                <div className="crm-card overflow-hidden">
                  <div className="crm-section-header bg-rose-50/40">
                    <span className="text-xs font-semibold uppercase tracking-wider text-rose-700">
                      Overdue ({overdue.length})
                    </span>
                  </div>
                  {overdue.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs text-slate-400">
                      No overdue tasks.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {overdue.map((act) => renderTaskItem(act, true))}
                    </div>
                  )}
                </div>
              )}

              {(activeFilter === 'all' || activeFilter === 'today') && (
                <div className="crm-card overflow-hidden">
                  <div className="crm-section-header">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                      Due Today ({today.length})
                    </span>
                  </div>
                  {today.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs text-slate-400">
                      No tasks due today.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {today.map((act) => renderTaskItem(act, false))}
                    </div>
                  )}
                </div>
              )}

              {(activeFilter === 'all' || activeFilter === 'upcoming') && (
                <div className="crm-card overflow-hidden">
                  <div className="crm-section-header">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                      Upcoming ({upcoming.length})
                    </span>
                  </div>
                  {upcoming.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs text-slate-400">
                      No upcoming tasks scheduled.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {upcoming.map((act) => renderTaskItem(act, false))}
                    </div>
                  )}
                </div>
              )}

              {(activeFilter === 'completed' || (activeFilter === 'all' && completed.length > 0)) && (
                <div className="crm-card overflow-hidden">
                  <div className="crm-section-header">
                    <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Completed ({completed.length})
                    </span>
                  </div>
                  {completed.length === 0 ? (
                    <div className="px-4 py-6 text-center text-xs text-slate-400">
                      No completed tasks yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 opacity-80">
                      {completed.map((act) => renderTaskItem(act, false))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Compact Date Filter Calendar */}
        <aside className="crm-card p-4 space-y-3 xl:sticky xl:top-20" aria-label="Task calendar">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div>
              <h2 className="text-xs font-semibold text-slate-900">Calendar</h2>
              <p className="text-[11px] tabular-nums text-slate-400">
                {miniCalendarBs.year} {miniCalendarBs.monthNameEn} BS
              </p>
            </div>
            <Link
              to="/dashboard#schedule-calendar"
              className="inline-flex items-center gap-0.5 text-xs font-medium text-blue-600 hover:text-blue-700"
            >
              Full view <ArrowUpRight aria-hidden="true" weight="bold" size={11} />
            </Link>
          </div>

          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() =>
                setCalendarMonthDate(
                  new Date(calendarMonthDate.getFullYear(), calendarMonthDate.getMonth() - 1, 1)
                )
              }
              aria-label="Previous month"
              className="crm-icon-btn h-7 w-7 border border-slate-200"
            >
              <CaretLeft weight="bold" size={12} />
            </button>
            <span className="text-xs font-semibold text-slate-800">
              {calendarMonthDate.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  const [y, m] = todayStr.split('-').map(Number);
                  setCalendarMonthDate(new Date(y, m - 1, 1));
                  setSelectedCalendarDate(todayStr);
                }}
                className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() =>
                  setCalendarMonthDate(
                    new Date(calendarMonthDate.getFullYear(), calendarMonthDate.getMonth() + 1, 1)
                  )
                }
                aria-label="Next month"
                className="crm-icon-btn h-7 w-7 border border-slate-200"
              >
                <CaretRight weight="bold" size={12} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold uppercase text-slate-400">
            <div>S</div>
            <div>M</div>
            <div>T</div>
            <div>W</div>
            <div>T</div>
            <div>F</div>
            <div className="text-rose-500">S</div>
          </div>

          <div className="grid grid-cols-7 gap-1">
            {miniCalendarCells.map((cell, idx) => {
              if (!cell.dateStr || !cell.dayNum) {
                return <div key={`mini-empty-${idx}`} className="h-8" />;
              }
              const dayTasks = tasksByDate.get(cell.dateStr) || [];
              const isToday = cell.dateStr === todayStr;
              const isSelected = cell.dateStr === selectedCalendarDate;
              const hasOverdue =
                cell.dateStr < todayStr && dayTasks.some((t) => !t.isCompleted);
              const hasPending = dayTasks.some((t) => !t.isCompleted);
              const allDone = dayTasks.length > 0 && dayTasks.every((t) => t.isCompleted);

              let cellStyle = 'border-transparent bg-white text-slate-700 hover:bg-slate-100';
              if (isSelected) {
                cellStyle = 'border-blue-600 bg-blue-600 text-white font-semibold';
              } else if (hasOverdue) {
                cellStyle = 'border-rose-200 bg-rose-50 text-rose-700 font-semibold';
              } else if (hasPending) {
                cellStyle =
                  cell.dateStr === todayStr
                    ? 'border-amber-300 bg-amber-50 text-amber-800 font-semibold'
                    : 'border-blue-200 bg-blue-50 text-blue-700 font-semibold';
              } else if (allDone) {
                cellStyle = 'border-emerald-200 bg-emerald-50 text-emerald-700 font-semibold';
              }

              return (
                <button
                  key={cell.dateStr}
                  type="button"
                  aria-label={`Filter tasks on ${cell.dateStr}`}
                  onClick={() =>
                    setSelectedCalendarDate((prev) =>
                      prev === cell.dateStr ? null : cell.dateStr
                    )
                  }
                  className={`relative flex h-8 flex-col items-center justify-center rounded-md border text-[11px] tabular-nums transition-colors ${cellStyle} ${
                    isToday && !isSelected ? 'ring-1 ring-blue-500 font-bold' : ''
                  }`}
                >
                  <span className="leading-none">{cell.dayNum}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[10px] text-slate-500">
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-rose-500" /> Overdue
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" /> Today
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-blue-500" /> Planned
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Done
            </span>
          </div>
        </aside>
      </div>

      {/* Complete Task Modal */}
      {completingTask && (
        <div className="crm-modal-backdrop" onClick={() => setCompletingTask(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="complete-task-title"
            className="crm-modal max-w-md"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="crm-modal-header">
              <h3 id="complete-task-title" className="text-sm font-semibold text-slate-900">
                Complete Follow-up
              </h3>
              <button
                type="button"
                onClick={() => setCompletingTask(null)}
                aria-label="Close modal"
                className="crm-icon-btn"
              >
                <X weight="bold" size={16} />
              </button>
            </div>

            <div className="crm-modal-body space-y-3.5">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs font-medium text-slate-900">
                {completingTask.title}
              </div>

              <div>
                <label htmlFor="task-outcome" className="crm-label">
                  Outcome / Next Steps
                </label>
                <textarea
                  id="task-outcome"
                  rows={3}
                  value={outcomeNote}
                  onChange={(e) => setOutcomeNote(e.target.value)}
                  placeholder="Spoke with client, sending revised quote by Thursday..."
                  className="crm-textarea"
                />
              </div>
            </div>

            <div className="crm-modal-footer">
              <button
                type="button"
                onClick={() => setCompletingTask(null)}
                className="crm-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmComplete}
                className="crm-btn-primary"
              >
                <Check aria-hidden="true" weight="bold" size={14} />
                <span>Mark Done</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <LogActivityModal
        isOpen={isLogModalOpen}
        onClose={() => setIsLogModalOpen(false)}
        defaultType={ActivityType.FOLLOW_UP}
        defaultDate={selectedCalendarDate || todayStr}
        scheduleMode
        onLogged={() => {
          setIsLogModalOpen(false);
          loadData();
        }}
      />
    </div>
  );
};
