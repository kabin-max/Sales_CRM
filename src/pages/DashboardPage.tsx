import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  CaretLeft,
  CaretRight,
  X,
  Check,
  ArrowRight,
  ArrowUpRight,
} from '@phosphor-icons/react';
import { crmStore } from '../lib/crmStore';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { resolveDepartmentCode, resolveOrgRole } from '../lib/rbac';
import {
  CalendarEventStatus,
  CalendarScheduleEvent,
  Client,
  CurrencyCode,
  Profile,
  SalesPersonPerformance,
} from '../types/crm';
import { formatCurrency, getKathmanduDateString } from '../lib/formatters';
import { toBikramSambat } from '../lib/nepalCalendar';
import { SalesPerformanceStrip } from '../components/dashboard/SalesPerformanceStrip';
import { usePageLoading, usePageState } from '@/lib/pageMemory';

const PIE_COLORS = ['#2563eb', '#059669', '#64748b', '#d97706', '#0284c7', '#475569'];

interface PieSliceItem {
  label: string;
  value: number;
  subtext?: string;
  color: string;
}

const SvgDonutPieChart: React.FC<{
  slices: PieSliceItem[];
  centerLabel: string;
  centerValue: string;
}> = ({ slices, centerLabel, centerValue }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const total = slices.reduce((s, item) => s + item.value, 0);

  if (total <= 0) {
    return (
      <div className="flex h-44 w-full items-center justify-center text-xs text-slate-400">
        No records available
      </div>
    );
  }

  let cumulativeAngle = -Math.PI / 2;
  const cx = 80;
  const cy = 80;
  const outerR = 68;
  const innerR = 42;

  const paths = slices.map((slice, idx) => {
    const fraction = slice.value / total;
    const angle = fraction * Math.PI * 2;
    const startAngle = cumulativeAngle;
    const endAngle = cumulativeAngle + angle;
    cumulativeAngle = endAngle;

    if (fraction >= 0.9999) {
      return {
        idx,
        slice,
        pct: 100,
        isFullCircle: true,
        d: '',
      };
    }

    const x1Out = cx + outerR * Math.cos(startAngle);
    const y1Out = cy + outerR * Math.sin(startAngle);
    const x2Out = cx + outerR * Math.cos(endAngle);
    const y2Out = cy + outerR * Math.sin(endAngle);

    const x1In = cx + innerR * Math.cos(endAngle);
    const y1In = cy + innerR * Math.sin(endAngle);
    const x2In = cx + innerR * Math.cos(startAngle);
    const y2In = cy + innerR * Math.sin(startAngle);

    const largeArc = angle > Math.PI ? 1 : 0;

    const d = [
      `M ${x1Out} ${y1Out}`,
      `A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2Out} ${y2Out}`,
      `L ${x1In} ${y1In}`,
      `A ${innerR} ${innerR} 0 ${largeArc} 0 ${x2In} ${y2In}`,
      'Z',
    ].join(' ');

    return {
      idx,
      slice,
      pct: Math.round(fraction * 100),
      isFullCircle: false,
      d,
    };
  });

  const activeItem = hoveredIdx !== null ? paths[hoveredIdx] : null;

  return (
    <div className="flex flex-col sm:flex-row items-center gap-5 w-full">
      <div className="relative shrink-0">
        <svg width={160} height={160} viewBox="0 0 160 160" className="overflow-visible" aria-hidden="true">
          {paths.map((p) =>
            p.isFullCircle ? (
              <circle
                key={p.idx}
                cx={cx}
                cy={cy}
                r={(outerR + innerR) / 2}
                fill="none"
                stroke={p.slice.color}
                strokeWidth={outerR - innerR}
              />
            ) : (
              <path
                key={p.idx}
                d={p.d}
                fill={p.slice.color}
                stroke="#ffffff"
                strokeWidth={2}
                onMouseEnter={() => setHoveredIdx(p.idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className="cursor-pointer transition-opacity duration-150 hover:opacity-90"
              />
            )
          )}
        </svg>

        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-3">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 truncate max-w-[72px]">
            {activeItem ? activeItem.slice.label : centerLabel}
          </span>
          <span className="text-sm font-bold tabular-nums text-slate-900 mt-0.5">
            {activeItem ? `${activeItem.pct}%` : centerValue}
          </span>
        </div>
      </div>

      <div className="flex-1 w-full divide-y divide-slate-100">
        {paths.map((p) => (
          <div
            key={p.idx}
            onMouseEnter={() => setHoveredIdx(p.idx)}
            onMouseLeave={() => setHoveredIdx(null)}
            className={`grid grid-cols-[minmax(0,1fr)_auto_2.5rem] items-center gap-3 px-2 py-1.5 text-xs transition-colors ${
              hoveredIdx === p.idx ? 'bg-slate-50 rounded-md' : ''
            }`}
          >
            <div className="flex items-center gap-2 min-w-0 text-left">
              <span
                className="h-2 w-2 rounded-full shrink-0"
                style={{ backgroundColor: p.slice.color }}
              />
              <span className="font-medium text-slate-700 truncate">{p.slice.label}</span>
            </div>
            <span className="text-right font-semibold tabular-nums text-slate-900">
              {p.slice.subtext || p.slice.value}
            </span>
            <span className="text-right tabular-nums text-[11px] text-slate-400">
              {p.pct}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

const STATUS_BADGE_META: Record<
  CalendarEventStatus,
  { label: string; badgeClass: string }
> = {
  scheduled: { label: 'Scheduled', badgeClass: 'crm-badge-blue' },
  done: { label: 'Done', badgeClass: 'crm-badge-emerald' },
  postponed: { label: 'Postponed', badgeClass: 'crm-badge-amber' },
  lead: { label: 'Lead', badgeClass: 'crm-badge-blue' },
  waiting_client: { label: 'Waiting on Client', badgeClass: 'crm-badge-amber' },
  cancelled: { label: 'Cancelled', badgeClass: 'crm-badge-neutral' },
  other: { label: 'Other', badgeClass: 'crm-badge-neutral' },
};

/** Shared by every row: creating one per row made long lists slow. */
const SHORT_MONTH = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' });

export const DashboardPage: React.FC = () => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const location = useLocation();
  const isAdmin = resolveDepartmentCode(profile) === 'admin';
  const isSalesTeamLead =
    resolveOrgRole(profile) === 'team_lead' && resolveDepartmentCode(profile) === 'sales';
  const canViewTeam = isAdmin || isSalesTeamLead;

  const [clients, setClients] = usePageState<Client[]>('sales-dashboard:clients', []);
  const [profiles, setProfiles] = usePageState<Profile[]>('sales-dashboard:profiles', []);
  const [salesPerf, setSalesPerf] = usePageState<SalesPersonPerformance[]>('sales-dashboard:salesPerf', []);
  const [monthlyHistory, setMonthlyHistory] = usePageState<
    Array<{
      monthLabel: string;
      confirmedNpr: number;
      simulatedNpr: number;
      clientsOnboarded: number;
      growthPct: number | null;
    }>
  >('sales-dashboard:monthlyHistory', []);
  const [calendarEvents, setCalendarEvents] = usePageState<CalendarScheduleEvent[]>('sales-dashboard:calendarEvents', []);
  const [loading, setLoading] = usePageLoading('sales-dashboard:clients');

  const [clientPieMode, setClientPieMode] = useState<'salesperson' | 'source'>(
    canViewTeam ? 'salesperson' : 'source',
  );
  const [salesChartMode, setSalesChartMode] = useState<'bars' | 'pie'>('bars');
  const [isExploreTargetsOpen, setIsExploreTargetsOpen] = useState<boolean>(false);

  const todayStr = getKathmanduDateString();
  const [calendarMonthDate, setCalendarMonthDate] = useState<Date>(() => {
    const [y, m] = todayStr.split('-').map(Number);
    return new Date(y, m - 1, 1);
  });

  const [selectedPopupDate, setSelectedPopupDate] = useState<string | null>(null);
  // Date picked on the Schedule Calendar; the side panel then shows only that day.
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(null);

  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [editStatus, setEditStatus] = useState<CalendarEventStatus>('done');
  const [editPostponedDate, setEditPostponedDate] = useState<string>('');
  const [editLeadText, setEditLeadText] = useState<string>('');
  const [editOtherLabel, setEditOtherLabel] = useState<string>('');
  const [editDescription, setEditDescription] = useState<string>('');
  const [editError, setEditError] = useState<string>('');
  const [savingEvent, setSavingEvent] = useState<boolean>(false);

  const loadDashboard = async () => {
    try {
      setLoading(true);
      const [allClients, allProfiles, perf, history, events] = await Promise.all([
        crmStore.getClients(),
        crmStore.getProfiles(),
        crmStore.getSalesPerformanceSummary(),
        crmStore.getMonthlySalesHistory(),
        crmStore.getCalendarEvents(),
      ]);
      setClients(allClients);
      setProfiles(allProfiles);
      setSalesPerf(perf);
      setMonthlyHistory(history);
      setCalendarEvents(events);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to load dashboard';
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setClientPieMode(canViewTeam ? 'salesperson' : 'source');
    loadDashboard();
    const handleUpdate = () => loadDashboard();
    window.addEventListener('crm-data-updated', handleUpdate);
    return () => window.removeEventListener('crm-data-updated', handleUpdate);
  }, [user?.id, canViewTeam]);

  useEffect(() => {
    if (location.hash === '#schedule-calendar') {
      const el = document.getElementById('schedule-calendar');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }, [location.hash, loading]);

  useEffect(() => {
    if (!isExploreTargetsOpen && !selectedPopupDate) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingEvent) {
        setIsExploreTargetsOpen(false);
        setSelectedPopupDate(null);
        setEditingEventId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isExploreTargetsOpen, selectedPopupDate, savingEvent]);

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  const clientPieSlices: PieSliceItem[] = useMemo(() => {
    if (clientPieMode === 'salesperson') {
      const counts = new Map<string, number>();
      for (const c of clients) {
        const ownerId = c.ownerId || c.owner_id;
        const ownerName =
          profileMap.get(ownerId)?.fullName ||
          profileMap.get(ownerId)?.full_name ||
          'Unassigned';
        counts.set(ownerName, (counts.get(ownerName) || 0) + 1);
      }
      return Array.from(counts.entries()).map(([label, value], i) => ({
        label,
        value,
        subtext: String(value),
        color: PIE_COLORS[i % PIE_COLORS.length],
      }));
    }

    const sourceCounts = new Map<string, number>();
    for (const c of clients) {
      const src = (c.leadSource || c.source || 'Direct').replace(/_/g, ' ');
      const cleanLabel = src.charAt(0).toUpperCase() + src.slice(1);
      sourceCounts.set(cleanLabel, (sourceCounts.get(cleanLabel) || 0) + 1);
    }
    return Array.from(sourceCounts.entries()).map(([label, value], i) => ({
      label,
      value,
      subtext: String(value),
      color: PIE_COLORS[i % PIE_COLORS.length],
    }));
  }, [clients, clientPieMode, profileMap]);

  const monthlyPieSlices: PieSliceItem[] = useMemo(() => {
    return monthlyHistory.map((m, i) => ({
      label: m.monthLabel.split(' ')[0],
      value: m.simulatedNpr,
      subtext: `Rs. ${(m.simulatedNpr / 100000).toFixed(1)}L`,
      color: PIE_COLORS[i % PIE_COLORS.length],
    }));
  }, [monthlyHistory]);

  const totalConfirmedSales = useMemo(
    () => salesPerf.reduce((s, p) => s + p.confirmedEarningNpr, 0),
    [salesPerf]
  );
  const totalSimulatedEarnings = useMemo(
    () => salesPerf.reduce((s, p) => s + p.totalSimulatedEarningNpr, 0),
    [salesPerf]
  );
  const openLeadsValue = salesPerf.reduce((s, p) => s + p.openLeadsValueNpr, 0);
  const likelyLeadsValue = salesPerf.reduce((s, p) => s + p.leadsSimulatedNpr, 0);
  const latestGrowthPct =
    monthlyHistory.length > 0 ? monthlyHistory[monthlyHistory.length - 1].growthPct : null;

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarScheduleEvent[]>();
    for (const ev of calendarEvents) {
      const arr = map.get(ev.date) || [];
      arr.push(ev);
      map.set(ev.date, arr);
    }
    return map;
  }, [calendarEvents]);

  const calendarCells = useMemo(() => {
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

  const getDateHighlightClass = (dateStr: string): string => {
    const dayEvents = eventsByDate.get(dateStr);
    if (!dayEvents || dayEvents.length === 0) {
      return 'bg-white text-slate-700 border-slate-200/70 hover:bg-slate-50 hover:border-slate-300';
    }

    if (dayEvents.every((e) => e.status === 'done')) {
      return 'bg-emerald-50 text-emerald-800 border-emerald-300 font-semibold hover:bg-emerald-100/80';
    }

    const hasPastPending =
      dateStr < todayStr &&
      dayEvents.some((e) => e.status !== 'done' && e.status !== 'cancelled');
    if (hasPastPending) {
      return 'bg-rose-50 text-rose-800 border-rose-300 font-semibold hover:bg-rose-100/80';
    }

    if (dayEvents.some((e) => e.status === 'postponed')) {
      return 'bg-amber-50 text-amber-900 border-amber-300 font-semibold hover:bg-amber-100/80';
    }

    return 'bg-amber-50 text-amber-900 border-amber-300 font-semibold hover:bg-amber-100/80';
  };

  const openEditEventForm = (ev: CalendarScheduleEvent) => {
    setEditingEventId(ev.id);
    setEditStatus(ev.status === 'scheduled' ? 'done' : ev.status);
    setEditPostponedDate(ev.date);
    setEditLeadText(ev.leadText || '');
    setEditOtherLabel(ev.otherStatusLabel || '');
    setEditDescription(ev.description || '');
    setEditError('');
  };

  const handleSaveEventUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEventId) return;

    if (!editDescription.trim()) {
      setEditError('Description is required before saving.');
      return;
    }
    if (editStatus === 'postponed' && !editPostponedDate) {
      setEditError('Choose the new date.');
      return;
    }
    if (editStatus === 'lead' && !editLeadText.trim()) {
      setEditError('Enter lead details.');
      return;
    }
    if (editStatus === 'other' && !editOtherLabel.trim()) {
      setEditError('Enter the status name.');
      return;
    }

    try {
      setSavingEvent(true);
      await crmStore.updateCalendarEvent({
        eventId: editingEventId,
        status: editStatus,
        description: editDescription.trim(),
        postponedDate: editStatus === 'postponed' ? editPostponedDate : undefined,
        leadText: editStatus === 'lead' ? editLeadText.trim() : undefined,
        otherStatusLabel: editStatus === 'other' ? editOtherLabel.trim() : undefined,
      });

      window.dispatchEvent(new CustomEvent('crm-data-updated'));
      showToast('Schedule updated', 'success');
      setEditingEventId(null);
      await loadDashboard();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update schedule';
      setEditError(msg);
    } finally {
      setSavingEvent(false);
    }
  };

  const selectedDateEvents = useMemo(
    () => (selectedPopupDate ? eventsByDate.get(selectedPopupDate) || [] : []),
    [selectedPopupDate, eventsByDate]
  );

  const calendarHeaderBs = useMemo(
    () =>
      toBikramSambat(
        new Date(
          Date.UTC(calendarMonthDate.getFullYear(), calendarMonthDate.getMonth(), 15, 12)
        )
      ),
    [calendarMonthDate]
  );

  const maxMonthlyValue = useMemo(
    () => Math.max(...monthlyHistory.map((m) => m.simulatedNpr), 1),
    [monthlyHistory]
  );

  const upcomingEventsFromToday = useMemo(
    () =>
      calendarEvents.filter(
        (e) => e.date >= todayStr && e.status !== 'done' && e.status !== 'cancelled'
      ),
    [calendarEvents, todayStr]
  );

  const plannedCalendarEvents = useMemo(
    () =>
      calendarEvents
        .filter((e) => e.status !== 'done' && e.status !== 'cancelled')
        .sort((a, b) => a.date.localeCompare(b.date)),
    [calendarEvents]
  );

  // Side panel: the picked date's events (any status), else all planned events.
  const sidePanelEvents = useMemo(
    () =>
      selectedCalendarDate
        ? eventsByDate.get(selectedCalendarDate) || []
        : plannedCalendarEvents,
    [selectedCalendarDate, eventsByDate, plannedCalendarEvents]
  );

  const nextUpcomingEvent = upcomingEventsFromToday[0] || null;
  const overdueEventsCount = plannedCalendarEvents.length - upcomingEventsFromToday.length;

  return (
    <div className="crm-page">
      {/* 1. Top KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Link to="/clients" className="crm-kpi-card group">
          <span className="crm-kpi-label">Confirmed Sales</span>
          <div className="mt-2 w-full">
            <div className="crm-kpi-value">
              {formatCurrency(totalConfirmedSales, CurrencyCode.NPR)}
            </div>
            <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
              <span>Onboarded clients</span>
              <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                Clients <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </div>
        </Link>

        <Link to="/leads/pipeline" className="crm-kpi-card group">
          <span className="crm-kpi-label">Simulated Earnings</span>
          <div className="mt-2 w-full">
            <div className="crm-kpi-value">
              {formatCurrency(totalSimulatedEarnings, CurrencyCode.NPR)}
            </div>
            {openLeadsValue > 0 && (
              <div
                className="mt-0.5 text-[11px] tabular-nums text-slate-500"
                title="Each open lead counts by its status: New 20%, Spoken 35%, Interested 60%."
              >
                Counts {formatCurrency(likelyLeadsValue, CurrencyCode.NPR)} of{' '}
                {formatCurrency(openLeadsValue, CurrencyCode.NPR)} in open leads
              </div>
            )}
            <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
              <span>
                Clients &amp; leads
                {latestGrowthPct !== null && latestGrowthPct >= 0 && (
                  <span className="ml-1.5 font-semibold tabular-nums text-emerald-600">
                    +{latestGrowthPct}%
                  </span>
                )}
              </span>
              <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                Leads <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </div>
        </Link>

        <Link to="/tasks" className="crm-kpi-card group">
          <span className="crm-kpi-label">Upcoming Events</span>
          <div className="mt-2 w-full">
            <div className="crm-kpi-value">{upcomingEventsFromToday.length}</div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span className="truncate">
                {overdueEventsCount > 0
                  ? `${overdueEventsCount} overdue`
                  : nextUpcomingEvent
                    ? `Next: ${nextUpcomingEvent.clientOrCompany}`
                    : 'No scheduled events'}
              </span>
              <span className="inline-flex items-center gap-0.5 shrink-0 font-medium text-blue-600">
                Tasks <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </div>
        </Link>
      </div>

      {/* 2. 2-Column Charts Section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Left: Client Onboarding */}
        <div className="crm-card p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-slate-100">
            <h2 className="crm-section-title">
              {canViewTeam ? 'Client Onboarding' : 'My Client Onboarding'}
            </h2>

            {canViewTeam ? (
              <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setClientPieMode('salesperson')}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    clientPieMode === 'salesperson'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Sales Person
                </button>
                <button
                  type="button"
                  onClick={() => setClientPieMode('source')}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                    clientPieMode === 'source'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Source
                </button>
              </div>
            ) : (
              <span className="crm-badge crm-badge-neutral">By Source</span>
            )}
          </div>

          <div className="my-4 min-h-[180px] flex items-center">
            {loading ? (
              <div className="w-full h-36 crm-skeleton" />
            ) : (
              <SvgDonutPieChart
                slices={clientPieSlices}
                centerLabel="Total"
                centerValue={String(clients.length)}
              />
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
            <span className="text-xs text-slate-500">
              <strong className="font-mono tabular-nums text-slate-800">{clients.length}</strong> clients
            </span>
            <button
              type="button"
              onClick={() => setIsExploreTargetsOpen(true)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
            >
              <span>View Targets</span>
              <ArrowRight aria-hidden="true" weight="bold" size={12} />
            </button>
          </div>
        </div>

        {/* Right: Monthly Sales Growth */}
        <div className="crm-card p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-3 pb-3.5 border-b border-slate-100">
            <h2 className="crm-section-title">
              {canViewTeam ? 'Monthly Sales Growth' : 'My Monthly Sales Growth'}
            </h2>

            <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setSalesChartMode('bars')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  salesChartMode === 'bars'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Bars
              </button>
              <button
                type="button"
                onClick={() => setSalesChartMode('pie')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                  salesChartMode === 'pie'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Pie
              </button>
            </div>
          </div>

          <div className="my-4 min-h-[180px] flex items-center">
            {loading ? (
              <div className="w-full h-36 crm-skeleton" />
            ) : monthlyHistory.length === 0 ||
              monthlyHistory.every((m) => m.simulatedNpr <= 0 && m.confirmedNpr <= 0) ? (
              <div className="flex h-44 w-full items-center justify-center text-xs text-slate-400">
                No records available
              </div>
            ) : salesChartMode === 'pie' ? (
              <SvgDonutPieChart
                slices={monthlyPieSlices}
                centerLabel="Growth"
                centerValue={
                  latestGrowthPct !== null && latestGrowthPct >= 0
                    ? `+${latestGrowthPct}%`
                    : '5 Mo'
                }
              />
            ) : (
              <div className="grid grid-cols-5 gap-3 sm:gap-4 w-full px-1">
                {monthlyHistory.map((m, idx) => {
                  const barHeightPct = Math.max(
                    20,
                    Math.round((m.simulatedNpr / maxMonthlyValue) * 100)
                  );
                  const confirmedHeightPct = Math.max(
                    12,
                    Math.round((m.confirmedNpr / maxMonthlyValue) * 100)
                  );
                  const isCurrent = idx === monthlyHistory.length - 1;

                  return (
                    <div key={m.monthLabel} className="flex flex-col items-center">
                      <div className="flex flex-col items-center justify-end h-32 w-full">
                        <span
                          className={`mb-1 text-[10px] font-semibold tabular-nums ${
                            m.growthPct === null
                              ? 'invisible'
                              : m.growthPct >= 0
                                ? 'text-emerald-600'
                                : 'text-rose-600'
                          }`}
                        >
                          {m.growthPct === null
                            ? '0%'
                            : m.growthPct >= 0
                              ? `+${m.growthPct}%`
                              : `${m.growthPct}%`}
                        </span>
                        <div
                          className="w-full max-w-[36px] rounded-t-md bg-slate-100 relative overflow-hidden"
                          style={{ height: `${barHeightPct}%` }}
                          title={`${m.monthLabel}: ${formatCurrency(m.simulatedNpr, CurrencyCode.NPR)}`}
                        >
                          <div
                            className={`absolute bottom-0 left-0 right-0 rounded-t-md ${
                              isCurrent ? 'bg-blue-600' : 'bg-slate-700'
                            }`}
                            style={{
                              height: `${Math.min(
                                100,
                                Math.round((confirmedHeightPct / barHeightPct) * 100)
                              )}%`,
                            }}
                          />
                        </div>
                      </div>

                      <div className="pt-2 text-center w-full border-t border-slate-100">
                        <div className="text-xs font-medium text-slate-700 leading-tight">
                          {m.monthLabel.split(' ')[0]}
                        </div>
                        <div className="mt-0.5 text-[11px] tabular-nums text-slate-400">
                          {(m.simulatedNpr / 100000).toFixed(1)}L
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-blue-600" /> Confirmed
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-slate-300" /> Simulated
              </span>
            </div>
            {latestGrowthPct !== null && latestGrowthPct >= 0 && (
              <span className="font-medium tabular-nums text-emerald-600">
                +{latestGrowthPct}% MoM
              </span>
            )}
          </div>
        </div>
      </div>

      {/* 3. Schedule Calendar & Upcoming Events */}
      <div
        id="schedule-calendar"
        className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch scroll-mt-16"
      >
        {/* Schedule Calendar */}
        <div className="lg:col-span-7 xl:col-span-8 crm-card p-5 flex flex-col justify-between">
          <div>
            <div className="flex flex-col gap-2.5 pb-3.5 mb-3.5 border-b border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2">
                  <h2 className="crm-section-title">Schedule Calendar</h2>
                  <span className="crm-badge crm-badge-neutral tabular-nums">
                    {calendarHeaderBs.year} {calendarHeaderBs.monthNameEn} BS
                  </span>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarMonthDate(
                        new Date(calendarMonthDate.getFullYear(), calendarMonthDate.getMonth() - 1, 1)
                      )
                    }
                    className="crm-icon-btn border border-slate-200"
                    aria-label="Previous month"
                  >
                    <CaretLeft weight="bold" size={13} />
                  </button>
                  <span className="min-w-[116px] text-center text-xs font-semibold text-slate-800">
                    {calendarMonthDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarMonthDate(
                        new Date(calendarMonthDate.getFullYear(), calendarMonthDate.getMonth() + 1, 1)
                      )
                    }
                    className="crm-icon-btn border border-slate-200"
                    aria-label="Next month"
                  >
                    <CaretRight weight="bold" size={13} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const [y, m] = todayStr.split('-').map(Number);
                      setCalendarMonthDate(new Date(y, m - 1, 1));
                    }}
                    className="crm-btn-secondary h-8 px-2.5 ml-1"
                  >
                    Today
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-amber-500" /> Follow-up
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-rose-500" /> Overdue
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" /> Done
                </span>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1.5 mb-1.5 text-center text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <div className="py-1">Sun</div>
              <div className="py-1">Mon</div>
              <div className="py-1">Tue</div>
              <div className="py-1">Wed</div>
              <div className="py-1">Thu</div>
              <div className="py-1">Fri</div>
              <div className="py-1 text-rose-500">Sat</div>
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {calendarCells.map((cell, idx) => {
                if (!cell.dateStr || !cell.dayNum) {
                  return <div key={`empty-${idx}`} className="h-10" />;
                }
                const isToday = cell.dateStr === todayStr;
                const isSelected = cell.dateStr === selectedCalendarDate;
                const highlightClass = isSelected
                  ? 'bg-blue-600 text-white border-blue-600 font-bold'
                  : getDateHighlightClass(cell.dateStr);
                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    aria-label={`View schedule for ${cell.dateStr}`}
                    aria-pressed={isSelected}
                    onClick={() => {
                      // Clicking the picked date again goes back to all upcoming events.
                      setSelectedCalendarDate(isSelected ? null : cell.dateStr);
                      setEditingEventId(null);
                      setEditError('');
                    }}
                    className={`flex h-10 items-center justify-center rounded-lg border text-xs tabular-nums transition-colors ${highlightClass} ${
                      isToday && !isSelected ? 'ring-2 ring-blue-600 font-bold' : ''
                    } ${isToday && isSelected ? 'ring-2 ring-blue-300' : ''}`}
                  >
                    {cell.dayNum}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Upcoming Events */}
        <div className="lg:col-span-5 xl:col-span-4 crm-card flex flex-col overflow-hidden">
          <div className="crm-section-header">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="crm-section-title truncate">
                {selectedCalendarDate
                  ? new Date(`${selectedCalendarDate}T12:00:00Z`).toLocaleDateString('en-US', {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                      timeZone: 'UTC',
                    })
                  : 'Upcoming'}
              </h2>
              <span className="crm-badge crm-badge-neutral tabular-nums">
                {sidePanelEvents.length}
              </span>
            </div>
            {selectedCalendarDate ? (
              <button
                type="button"
                onClick={() => setSelectedCalendarDate(null)}
                className="crm-btn-secondary h-7 px-2.5 text-[11px] shrink-0"
              >
                All upcoming
              </button>
            ) : (
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('open-ai-briefing'))}
                className="crm-btn-secondary h-7 px-2.5 text-[11px]"
              >
                Daily Briefing
              </button>
            )}
          </div>
          {selectedCalendarDate && (
            <div className="border-b border-slate-100 bg-blue-50/60 px-4 py-1.5 text-[11px] text-blue-900">
              {toBikramSambat(new Date(`${selectedCalendarDate}T12:00:00Z`)).topBarDateEn}
            </div>
          )}

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 max-h-[360px]">
            {sidePanelEvents.length === 0 ? (
              <div className="crm-empty py-10">
                <p className="text-xs text-slate-500">
                  {selectedCalendarDate
                    ? 'No events scheduled on this date.'
                    : 'No upcoming events planned.'}
                </p>
              </div>
            ) : (
              sidePanelEvents.map((ev) => {
                const meta = STATUS_BADGE_META[ev.status] ?? STATUS_BADGE_META.scheduled;
                const evDateObj = new Date(`${ev.date}T12:00:00Z`);
                return (
                  <div
                    key={ev.id}
                    className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-slate-50/70 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPopupDate(ev.date);
                        setEditingEventId(null);
                        setEditError('');
                      }}
                      className="flex items-start gap-3 text-left min-w-0 flex-1 focus:outline-none group"
                    >
                      <div className="flex flex-col items-center justify-center rounded-md border border-slate-200 bg-slate-50 px-2 py-1 min-w-[40px] shrink-0">
                        <span className="text-[10px] font-semibold text-slate-500 uppercase leading-none">
                          {SHORT_MONTH.format(evDateObj)}
                        </span>
                        <span className="text-xs font-bold tabular-nums text-slate-900 leading-tight mt-0.5">
                          {evDateObj.getUTCDate()}
                        </span>
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-1 text-xs font-semibold text-slate-900 group-hover:text-blue-600">
                          {ev.title}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className={`crm-badge ${meta.badgeClass}`}>
                            {ev.status === 'other' && ev.otherStatusLabel
                              ? ev.otherStatusLabel
                              : meta.label}
                          </span>
                          <span className="text-[11px] text-slate-500 truncate">
                            {ev.ownerName}
                          </span>
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPopupDate(ev.date);
                        openEditEventForm(ev);
                      }}
                      className="crm-btn-ghost h-7 px-2 text-[11px] shrink-0"
                    >
                      Edit
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Targets Modal */}
      {isExploreTargetsOpen && (
        <div
          className="crm-modal-backdrop"
          onClick={() => setIsExploreTargetsOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="targets-modal-title"
            className="crm-modal max-w-4xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="crm-modal-header">
              <h3 id="targets-modal-title" className="text-sm font-semibold text-slate-900">
                {canViewTeam ? 'Team Targets & Simulated Earnings' : 'My Targets & Simulated Earnings'}
              </h3>
              <button
                type="button"
                onClick={() => setIsExploreTargetsOpen(false)}
                className="crm-icon-btn"
                aria-label="Close targets modal"
              >
                <X weight="bold" size={16} />
              </button>
            </div>
            <div className="crm-modal-body">
              <SalesPerformanceStrip />
            </div>
          </div>
        </div>
      )}

      {/* Calendar Date Modal */}
      {selectedPopupDate && (
        <div
          className="crm-modal-backdrop"
          onClick={() => {
            if (!savingEvent) {
              setSelectedPopupDate(null);
              setEditingEventId(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="calendar-date-title"
            className="crm-modal max-w-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="crm-modal-header">
              <h3 id="calendar-date-title" className="text-sm font-semibold text-slate-900">
                {toBikramSambat(new Date(`${selectedPopupDate}T12:00:00Z`)).topBarDateEn}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setSelectedPopupDate(null);
                  setEditingEventId(null);
                }}
                aria-label="Close schedule modal"
                className="crm-icon-btn"
              >
                <X weight="bold" size={16} />
              </button>
            </div>

            <div className="crm-modal-body space-y-5">
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  On This Date ({selectedDateEvents.length})
                </h4>

                {selectedDateEvents.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 p-3.5 text-center text-xs text-slate-500">
                    No events scheduled on this date.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {selectedDateEvents.map((ev) => renderEventCard(ev))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  function renderEventCard(ev: CalendarScheduleEvent) {
    const isEditing = editingEventId === ev.id;
    const statusMeta = STATUS_BADGE_META[ev.status] || STATUS_BADGE_META.scheduled;

    return (
      <div
        key={ev.id}
        className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-900 truncate">
                {ev.title}
              </span>
              <span className={`crm-badge ${statusMeta.badgeClass}`}>
                {ev.status === 'other' && ev.otherStatusLabel
                  ? ev.otherStatusLabel
                  : statusMeta.label}
              </span>
            </div>

            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {ev.ownerName} · {ev.date}
            </div>
          </div>

          {!isEditing && (
            <button
              type="button"
              onClick={() => openEditEventForm(ev)}
              className="crm-btn-secondary h-7 px-2.5"
            >
              Edit
            </button>
          )}
        </div>

        {isEditing && (
          <form
            onSubmit={handleSaveEventUpdate}
            className="mt-3 pt-3 border-t border-slate-100 space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor={`ev-status-${ev.id}`} className="crm-label">
                  Status <span className="text-rose-500">*</span>
                </label>
                <select
                  id={`ev-status-${ev.id}`}
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as CalendarEventStatus)}
                  className="crm-select w-full"
                >
                  <option value="done">Done</option>
                  <option value="postponed">Postponed</option>
                  <option value="lead">Lead</option>
                  <option value="waiting_client">Waiting on Client</option>
                  <option value="cancelled">Cancelled</option>
                  <option value="other">Other</option>
                </select>
              </div>

              {editStatus === 'postponed' && (
                <div>
                  <label htmlFor={`ev-date-${ev.id}`} className="crm-label">
                    New Date <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id={`ev-date-${ev.id}`}
                    type="date"
                    required
                    value={editPostponedDate}
                    onChange={(e) => setEditPostponedDate(e.target.value)}
                    className="crm-input w-full tabular-nums"
                  />
                </div>
              )}

              {editStatus === 'lead' && (
                <div>
                  <label htmlFor={`ev-lead-${ev.id}`} className="crm-label">
                    Lead Note <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id={`ev-lead-${ev.id}`}
                    type="text"
                    required
                    value={editLeadText}
                    onChange={(e) => setEditLeadText(e.target.value)}
                    placeholder="Next step..."
                    className="crm-input w-full"
                  />
                </div>
              )}

              {editStatus === 'other' && (
                <div>
                  <label htmlFor={`ev-other-${ev.id}`} className="crm-label">
                    Status Label <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id={`ev-other-${ev.id}`}
                    type="text"
                    required
                    value={editOtherLabel}
                    onChange={(e) => setEditOtherLabel(e.target.value)}
                    placeholder="Specify status"
                    className="crm-input w-full"
                  />
                </div>
              )}
            </div>

            <div>
              <label htmlFor={`ev-desc-${ev.id}`} className="crm-label">
                Notes <span className="text-rose-500">*</span>
              </label>
              <textarea
                id={`ev-desc-${ev.id}`}
                rows={2}
                required
                value={editDescription}
                onChange={(e) => {
                  setEditDescription(e.target.value);
                  if (editError) setEditError('');
                }}
                placeholder="Update summary..."
                className="crm-textarea"
              />
            </div>

            {editError && (
              <div role="alert" className="text-xs font-medium text-rose-600">
                {editError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingEventId(null);
                  setEditError('');
                }}
                disabled={savingEvent}
                className="crm-btn-secondary h-8"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEvent}
                className="crm-btn-primary h-8"
              >
                {savingEvent ? (
                  <span>Saving...</span>
                ) : (
                  <>
                    <Check aria-hidden="true" weight="bold" size={12} />
                    <span>Save</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    );
  }
};
