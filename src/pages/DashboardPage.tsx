import React, { useEffect, useMemo, useState } from 'react';
import {
  ChartPieSlice,
  TrendUp,
  CalendarBlank,
  Users,
  Handshake,
  Clock,
  CaretLeft,
  CaretRight,
  PencilSimple,
  CheckCircle,
  X,
  Check,
  ChartBar,
} from '@phosphor-icons/react';
import { crmStore } from '../lib/crmStore';
import { useToast } from '../context/ToastContext';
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

const PIE_COLORS = ['#2563eb', '#10b981', '#7c3aed', '#f59e0b', '#ec4899', '#06b6d4'];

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
      <div className="flex h-48 items-center justify-center text-xs text-slate-400">
        No data yet
      </div>
    );
  }

  let cumulativeAngle = -Math.PI / 2;
  const cx = 90;
  const cy = 90;
  const outerR = 76;
  const innerR = 44;

  const paths = slices.map((slice, idx) => {
    const fraction = slice.value / total;
    const angle = fraction * Math.PI * 2;
    const startAngle = cumulativeAngle;
    const endAngle = cumulativeAngle + angle;
    cumulativeAngle = endAngle;

    // Handle 100% single slice cleanly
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
    <div className="flex flex-col sm:flex-row items-center gap-6">
      <div className="relative shrink-0">
        <svg width={180} height={180} viewBox="0 0 180 180" className="overflow-visible">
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
                className="cursor-pointer transition-transform duration-200 origin-center hover:scale-[1.04]"
              />
            )
          )}
        </svg>

        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-3">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 truncate max-w-[80px]">
            {activeItem ? activeItem.slice.label : centerLabel}
          </span>
          <span className="font-mono text-sm font-extrabold text-slate-900">
            {activeItem ? `${activeItem.pct}%` : centerValue}
          </span>
        </div>
      </div>

      <div className="flex-1 w-full space-y-2">
        {paths.map((p) => (
          <div
            key={p.idx}
            onMouseEnter={() => setHoveredIdx(p.idx)}
            onMouseLeave={() => setHoveredIdx(null)}
            className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
              hoveredIdx === p.idx ? 'bg-slate-100' : 'hover:bg-slate-50'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="h-3 w-3 rounded-full shrink-0"
                style={{ backgroundColor: p.slice.color }}
              />
              <span className="font-medium text-slate-800 truncate">{p.slice.label}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0 ml-2 font-mono">
              <span className="font-bold text-slate-900">
                {p.slice.subtext || p.slice.value}
              </span>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                {p.pct}%
              </span>
            </div>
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
  scheduled: { label: 'Scheduled', badgeClass: 'bg-blue-50 text-blue-700 border-blue-200' },
  done: { label: 'Done', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  postponed: { label: 'Postponed', badgeClass: 'bg-purple-50 text-purple-700 border-purple-200' },
  lead: { label: 'Lead Follow-up', badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  waiting_client: {
    label: 'Waiting on Client',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  cancelled: { label: 'Cancelled', badgeClass: 'bg-slate-100 text-slate-600 border-slate-200' },
  other: { label: 'Other Status', badgeClass: 'bg-teal-50 text-teal-700 border-teal-200' },
};

export const DashboardPage: React.FC = () => {
  const { showToast } = useToast();

  const [clients, setClients] = useState<Client[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [salesPerf, setSalesPerf] = useState<SalesPersonPerformance[]>([]);
  const [monthlyHistory, setMonthlyHistory] = useState<
    Array<{
      monthLabel: string;
      confirmedNpr: number;
      simulatedNpr: number;
      clientsOnboarded: number;
      growthPct: number | null;
    }>
  >([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarScheduleEvent[]>([]);
  const [loading, setLoading] = useState(true);

  // Chart view toggles
  const [clientPieMode, setClientPieMode] = useState<'salesperson' | 'source'>('salesperson');
  const [salesChartMode, setSalesChartMode] = useState<'bars' | 'pie'>('bars');

  // Calendar month navigation
  const todayStr = getKathmanduDateString();
  const [calendarMonthDate, setCalendarMonthDate] = useState<Date>(() => {
    const [y, m] = todayStr.split('-').map(Number);
    return new Date(y, m - 1, 1);
  });

  // Clicked date popup state
  const [selectedPopupDate, setSelectedPopupDate] = useState<string | null>(null);

  // Event edit form state inside popup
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
    loadDashboard();
    const handleUpdate = () => loadDashboard();
    window.addEventListener('crm-data-updated', handleUpdate);
    return () => window.removeEventListener('crm-data-updated', handleUpdate);
  }, []);

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  // 1. Client Onboarding Pie Slices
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
        subtext: `${value} ${value === 1 ? 'client' : 'clients'}`,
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
      subtext: `${value} ${value === 1 ? 'client' : 'clients'}`,
      color: PIE_COLORS[i % PIE_COLORS.length],
    }));
  }, [clients, clientPieMode, profileMap]);

  // 2. Monthly Sales Improvement Pie Slices
  const monthlyPieSlices: PieSliceItem[] = useMemo(() => {
    return monthlyHistory.map((m, i) => ({
      label: m.monthLabel,
      value: m.simulatedNpr,
      subtext: formatCurrency(m.simulatedNpr, CurrencyCode.NPR),
      color: PIE_COLORS[i % PIE_COLORS.length],
    }));
  }, [monthlyHistory]);

  // Aggregate KPIs
  const totalConfirmedSales = useMemo(
    () => salesPerf.reduce((s, p) => s + p.confirmedEarningNpr, 0),
    [salesPerf]
  );
  const totalSimulatedEarnings = useMemo(
    () => salesPerf.reduce((s, p) => s + p.totalSimulatedEarningNpr, 0),
    [salesPerf]
  );
  const latestGrowthPct =
    monthlyHistory.length > 0 ? monthlyHistory[monthlyHistory.length - 1].growthPct : null;

  // Group Calendar Events by YYYY-MM-DD
  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarScheduleEvent[]>();
    for (const ev of calendarEvents) {
      const arr = map.get(ev.date) || [];
      arr.push(ev);
      map.set(ev.date, arr);
    }
    return map;
  }, [calendarEvents]);

  // Calendar grid generation
  const calendarCells = useMemo(() => {
    const year = calendarMonthDate.getFullYear();
    const month = calendarMonthDate.getMonth(); // 0-11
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

  // Determine date highlight color strictly by event status/type (no clutter text inside cells)
  const getDateHighlightClass = (dateStr: string): string => {
    const dayEvents = eventsByDate.get(dateStr);
    if (!dayEvents || dayEvents.length === 0) {
      return 'bg-white text-slate-700 border-slate-200/80 hover:bg-slate-50 hover:border-slate-300';
    }

    const allDone = dayEvents.every((e) => e.status === 'done');
    if (allDone) {
      return 'bg-emerald-100 text-emerald-900 border-emerald-300 font-bold shadow-2xs hover:bg-emerald-200/70';
    }

    const hasPastPending = dateStr < todayStr && dayEvents.some((e) => e.status !== 'done' && e.status !== 'cancelled');
    if (hasPastPending) {
      return 'bg-rose-100 text-rose-900 border-rose-300 font-bold shadow-2xs hover:bg-rose-200/70';
    }

    if (dayEvents.some((e) => e.status === 'postponed')) {
      return 'bg-purple-100 text-purple-900 border-purple-300 font-bold shadow-2xs hover:bg-purple-200/70';
    }

    if (dayEvents.some((e) => e.sourceType === 'deal')) {
      return 'bg-blue-100 text-blue-900 border-blue-300 font-bold shadow-2xs hover:bg-blue-200/70';
    }

    return 'bg-amber-100 text-amber-900 border-amber-300 font-bold shadow-2xs hover:bg-amber-200/70';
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
      setEditError('Please choose the new date for this postponed item.');
      return;
    }
    if (editStatus === 'lead' && !editLeadText.trim()) {
      setEditError('Please enter lead text details.');
      return;
    }
    if (editStatus === 'other' && !editOtherLabel.trim()) {
      setEditError('Please enter the status name.');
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
      showToast('Schedule status updated!', 'success');
      setEditingEventId(null);
      await loadDashboard();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update schedule';
      setEditError(msg);
    } finally {
      setSavingEvent(false);
    }
  };

  // Events for the popup modal (Selected Date + Upcoming Events from selected date onward)
  const selectedDateEvents = useMemo(
    () => (selectedPopupDate ? eventsByDate.get(selectedPopupDate) || [] : []),
    [selectedPopupDate, eventsByDate]
  );

  const upcomingPopupEvents = useMemo(() => {
    if (!selectedPopupDate) return [];
    return calendarEvents
      .filter((e) => e.date > selectedPopupDate && e.status !== 'done' && e.status !== 'cancelled')
      .slice(0, 8);
  }, [selectedPopupDate, calendarEvents]);

  const calendarHeaderBs = useMemo(
    () => toBikramSambat(new Date(Date.UTC(calendarMonthDate.getFullYear(), calendarMonthDate.getMonth(), 15, 12))),
    [calendarMonthDate]
  );

  const maxMonthlyValue = useMemo(
    () => Math.max(...monthlyHistory.map((m) => m.simulatedNpr), 1),
    [monthlyHistory]
  );

  return (
    <div className="p-6 space-y-6">
      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">
              Onboarded Clients
            </span>
            <Users weight="duotone" className="h-5 w-5 text-emerald-600" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-slate-900">{clients.length}</div>
          <div className="mt-1 text-[11px] text-slate-500">Active clients across sales team</div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">
              Confirmed Sales
            </span>
            <Handshake weight="duotone" className="h-5 w-5 text-blue-600" />
          </div>
          <div className="mt-2 font-mono text-xl font-bold text-slate-900">
            {formatCurrency(totalConfirmedSales, CurrencyCode.NPR)}
          </div>
          <div className="mt-1 text-[11px] text-emerald-700 font-medium">
            Deals won &amp; confirmed
          </div>
        </div>

        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-indigo-900">
              Simulated Earnings
            </span>
            <TrendUp weight="bold" className="h-5 w-5 text-indigo-600" />
          </div>
          <div className="mt-2 font-mono text-xl font-bold text-indigo-700">
            {formatCurrency(totalSimulatedEarnings, CurrencyCode.NPR)}
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {latestGrowthPct !== null && latestGrowthPct >= 0
              ? `+${latestGrowthPct}% improvement vs last month`
              : 'Combined from leads & onboarded clients'}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">
              Scheduled Dates
            </span>
            <Clock weight="duotone" className="h-5 w-5 text-amber-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-slate-900">
            {calendarEvents.filter((e) => e.status !== 'done' && e.status !== 'cancelled').length}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Click any highlighted calendar date below
          </div>
        </div>
      </div>

      {/* Per-Salesperson Targets & Simulated Earnings */}
      <SalesPerformanceStrip />

      {/* Charts Section: Client Onboard Pie Chart + Monthly Sales Improvement Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Client Onboard Pie Chart */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 mb-4 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <ChartPieSlice weight="duotone" className="h-5 w-5 text-emerald-600" />
                <span>Client Onboarding Breakdown</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Share of onboarded clients across your team and sources
              </p>
            </div>

            <div className="flex items-center rounded-xl border border-slate-200 bg-slate-100 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setClientPieMode('salesperson')}
                className={`rounded-lg px-2.5 py-1 font-semibold transition-all ${
                  clientPieMode === 'salesperson'
                    ? 'bg-white text-blue-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                By Sales Person
              </button>
              <button
                type="button"
                onClick={() => setClientPieMode('source')}
                className={`rounded-lg px-2.5 py-1 font-semibold transition-all ${
                  clientPieMode === 'source'
                    ? 'bg-white text-blue-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                By Source
              </button>
            </div>
          </div>

          {loading ? (
            <div className="h-48 flex items-center justify-center text-xs text-slate-400">
              Loading chart...
            </div>
          ) : (
            <SvgDonutPieChart
              slices={clientPieSlices}
              centerLabel="Clients"
              centerValue={String(clients.length)}
            />
          )}
        </div>

        {/* 2. Sales Improvement Across Months */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 mb-4 border-b border-slate-100">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <TrendUp weight="bold" className="h-5 w-5 text-blue-600" />
                <span>Monthly Sales Improvement</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Month-by-month sales growth across recent Nepali BS months
              </p>
            </div>

            <div className="flex items-center rounded-xl border border-slate-200 bg-slate-100 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setSalesChartMode('bars')}
                className={`flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition-all ${
                  salesChartMode === 'bars'
                    ? 'bg-white text-blue-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ChartBar weight="bold" size={13} />
                <span>Growth Bars</span>
              </button>
              <button
                type="button"
                onClick={() => setSalesChartMode('pie')}
                className={`flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition-all ${
                  salesChartMode === 'pie'
                    ? 'bg-white text-blue-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ChartPieSlice weight="bold" size={13} />
                <span>Pie View</span>
              </button>
            </div>
          </div>

          {salesChartMode === 'pie' ? (
            <SvgDonutPieChart
              slices={monthlyPieSlices}
              centerLabel="5 Months"
              centerValue={
                latestGrowthPct !== null && latestGrowthPct >= 0
                  ? `+${latestGrowthPct}%`
                  : 'Growth'
              }
            />
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-5 gap-3 items-end h-44 pt-6 px-2">
                {monthlyHistory.map((m, idx) => {
                  const barHeightPct = Math.max(
                    18,
                    Math.round((m.simulatedNpr / maxMonthlyValue) * 100)
                  );
                  const confirmedHeightPct = Math.max(
                    10,
                    Math.round((m.confirmedNpr / maxMonthlyValue) * 100)
                  );
                  const isCurrent = idx === monthlyHistory.length - 1;

                  return (
                    <div
                      key={m.monthLabel}
                      className="flex flex-col items-center h-full justify-end group"
                    >
                      {m.growthPct !== null && (
                        <span
                          className={`mb-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                            m.growthPct >= 0
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {m.growthPct >= 0 ? `+${m.growthPct}%` : `${m.growthPct}%`}
                        </span>
                      )}
                      <div
                        className="w-full max-w-[46px] rounded-t-xl bg-blue-100 relative overflow-hidden transition-all duration-300 group-hover:ring-2 group-hover:ring-blue-400"
                        style={{ height: `${barHeightPct}%` }}
                        title={`${m.monthLabel}: ${formatCurrency(m.simulatedNpr, CurrencyCode.NPR)} (${m.clientsOnboarded} clients)`}
                      >
                        <div
                          className={`absolute bottom-0 left-0 right-0 rounded-t-lg transition-all ${
                            isCurrent ? 'bg-indigo-600' : 'bg-blue-600'
                          }`}
                          style={{ height: `${Math.min(100, Math.round((confirmedHeightPct / barHeightPct) * 100))}%` }}
                        />
                      </div>
                      <span className="mt-2 text-[11px] font-semibold text-slate-700 text-center leading-tight">
                        {m.monthLabel.split(' ')[0]}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">
                        Rs. {(m.simulatedNpr / 100000).toFixed(1)}L
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                <div className="flex items-center gap-4">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-xs bg-blue-600" /> Confirmed Sales
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-xs bg-blue-100 border border-blue-300" /> Total Simulated Earning
                  </span>
                </div>
                <span className="font-medium text-emerald-700">
                  Steady month-over-month sales growth
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Interactive Schedule, Client Deal & Follow-up Calendar (Date Color Highlight Only) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-4 mb-4 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <CalendarBlank weight="duotone" className="h-5 w-5 text-blue-600" />
              <span>Schedule, Client Deals &amp; Follow-up Calendar</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Dates with tasks, client deals, or follow-ups are highlighted in color — click any date to view upcoming events and update status
            </p>
          </div>

          {/* Month Navigation */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setCalendarMonthDate(
                  new Date(calendarMonthDate.getFullYear(), calendarMonthDate.getMonth() - 1, 1)
                )
              }
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              aria-label="Previous month"
            >
              <CaretLeft weight="bold" size={14} />
            </button>
            <div className="min-w-[190px] text-center">
              <div className="text-xs font-bold text-slate-900">
                {calendarMonthDate.toLocaleDateString('en-US', {
                  month: 'long',
                  year: 'numeric',
                })}
              </div>
              <div className="text-[10px] font-semibold text-blue-600">
                ~ {calendarHeaderBs.year} {calendarHeaderBs.monthNameEn} BS
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                setCalendarMonthDate(
                  new Date(calendarMonthDate.getFullYear(), calendarMonthDate.getMonth() + 1, 1)
                )
              }
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              aria-label="Next month"
            >
              <CaretRight weight="bold" size={14} />
            </button>
            <button
              type="button"
              onClick={() => {
                const [y, m] = todayStr.split('-').map(Number);
                setCalendarMonthDate(new Date(y, m - 1, 1));
              }}
              className="ml-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              Today
            </button>
          </div>
        </div>

        {/* Color Legend */}
        <div className="flex flex-wrap items-center gap-3 mb-4 text-[11px] font-medium text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded bg-blue-200 border border-blue-400" /> Deal with Client
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded bg-amber-200 border border-amber-400" /> Scheduled Task / Follow-up
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded bg-purple-200 border border-purple-400" /> Postponed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded bg-rose-200 border border-rose-400" /> Past Pending
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 rounded bg-emerald-200 border border-emerald-400" /> Completed (Done)
          </span>
        </div>

        {/* Weekday Headers */}
        <div className="grid grid-cols-7 gap-2 mb-2 text-center text-[11px] font-bold uppercase tracking-wider text-slate-500">
          <div>Sun</div>
          <div>Mon</div>
          <div>Tue</div>
          <div>Wed</div>
          <div>Thu</div>
          <div>Fri</div>
          <div className="text-rose-500">Sat</div>
        </div>

        {/* Highlight-Only Date Grid */}
        <div className="grid grid-cols-7 gap-2">
          {calendarCells.map((cell, idx) => {
            if (!cell.dateStr || !cell.dayNum) {
              return <div key={`empty-${idx}`} className="h-12 rounded-xl bg-slate-50/40" />;
            }

            const dayEvents = eventsByDate.get(cell.dateStr) || [];
            const isToday = cell.dateStr === todayStr;
            const highlightClass = getDateHighlightClass(cell.dateStr);

            return (
              <button
                key={cell.dateStr}
                type="button"
                onClick={() => {
                  setSelectedPopupDate(cell.dateStr);
                  setEditingEventId(null);
                  setEditError('');
                }}
                title={
                  dayEvents.length > 0
                    ? `${dayEvents.length} scheduled item(s) — click to open`
                    : 'Click to view upcoming schedule'
                }
                className={`relative flex h-12 items-center justify-center rounded-xl border text-sm transition-all cursor-pointer ${highlightClass} ${
                  isToday ? 'ring-2 ring-blue-600 ring-offset-1' : ''
                }`}
              >
                <span>{cell.dayNum}</span>
                {dayEvents.length > 0 && (
                  <span className="absolute top-1 right-1.5 text-[9px] font-mono opacity-75">
                    {dayEvents.length}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Calendar Date Click Popup Modal: Selected Date & Upcoming Event List + Edit Form */}
      {selectedPopupDate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 animate-in fade-in duration-150"
          onClick={() => {
            setSelectedPopupDate(null);
            setEditingEventId(null);
          }}
        >
          <div
            className="relative w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white">
                  <CalendarBlank weight="bold" size={20} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {toBikramSambat(new Date(`${selectedPopupDate}T12:00:00Z`)).topBarDateEn}
                  </h3>
                  <p className="text-xs text-slate-500">
                    English Date: {selectedPopupDate} • Click Edit on any item to update status
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedPopupDate(null);
                  setEditingEventId(null);
                }}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200 hover:text-slate-700"
              >
                <X weight="bold" size={18} />
              </button>
            </div>

            {/* Scrollable Event List & Inline Edit Box */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {/* 1. Events on Clicked Date */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-3">
                  Scheduled on This Date ({selectedDateEvents.length})
                </h4>

                {selectedDateEvents.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-4 text-center text-xs text-slate-500">
                    No tasks, deals, or follow-ups scheduled directly on {selectedPopupDate}. See upcoming schedule below.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {selectedDateEvents.map((ev) => renderEventCard(ev))}
                  </div>
                )}
              </div>

              {/* 2. Upcoming Event List */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-3">
                  Upcoming Event List ({upcomingPopupEvents.length})
                </h4>

                {upcomingPopupEvents.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                    No upcoming pending events after this date.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {upcomingPopupEvents.map((ev) => renderEventCard(ev, true))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  function renderEventCard(ev: CalendarScheduleEvent, showDateBadge = false) {
    const isEditing = editingEventId === ev.id;
    const statusMeta = STATUS_BADGE_META[ev.status] || STATUS_BADGE_META.scheduled;
    const typeLabel =
      ev.sourceType === 'deal'
        ? 'Deal with Client'
        : ev.sourceType === 'followup'
        ? 'Follow-up Date'
        : 'Scheduled Task';

    return (
      <div
        key={ev.id}
        className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3"
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                  ev.sourceType === 'deal'
                    ? 'bg-blue-100 text-blue-800'
                    : ev.sourceType === 'followup'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                {typeLabel}
              </span>

              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusMeta.badgeClass}`}
              >
                {ev.status === 'other' && ev.otherStatusLabel
                  ? ev.otherStatusLabel
                  : statusMeta.label}
              </span>

              {showDateBadge && (
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                  {ev.date}
                </span>
              )}
            </div>

            <div className="text-sm font-bold text-slate-900">{ev.title}</div>
            <div className="text-xs text-slate-600">
              Client / Company: <strong className="text-slate-800">{ev.clientOrCompany}</strong> •
              Sales Person: <span className="font-medium text-slate-800">{ev.ownerName}</span>
              {ev.dealValueNpr ? (
                <>
                  {' '}
                  • Value:{' '}
                  <strong className="font-mono text-blue-700">
                    {formatCurrency(ev.dealValueNpr, CurrencyCode.NPR)}
                  </strong>
                </>
              ) : null}
            </div>

            {ev.leadText && (
              <div className="text-xs text-indigo-700 font-medium">
                Lead Note: {ev.leadText}
              </div>
            )}
            {ev.description && (
              <div className="text-xs text-slate-500 bg-slate-50 rounded-lg px-2.5 py-1.5 border border-slate-100">
                {ev.description}
              </div>
            )}
          </div>

          {!isEditing && (
            <button
              type="button"
              onClick={() => openEditEventForm(ev)}
              className="flex items-center gap-1.5 shrink-0 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-700 transition-colors"
            >
              <PencilSimple weight="bold" size={13} />
              <span>Edit</span>
            </button>
          )}
        </div>

        {/* Inline Edit Status Form with Required Description */}
        {isEditing && (
          <form
            onSubmit={handleSaveEventUpdate}
            className="mt-3 pt-3 border-t border-slate-200 space-y-3 bg-slate-50/70 -mx-4 -mb-4 p-4 rounded-b-xl"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Update Status <span className="text-rose-500">*</span>
                </label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as CalendarEventStatus)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none"
                >
                  <option value="done">Done</option>
                  <option value="postponed">Postponed</option>
                  <option value="lead">Lead (Add Text)</option>
                  <option value="waiting_client">Waiting on Client</option>
                  <option value="cancelled">Cancelled</option>
                  <option value="other">Other Status</option>
                </select>
              </div>

              {editStatus === 'postponed' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    New Date (Postponed To) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={editPostponedDate}
                    onChange={(e) => setEditPostponedDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              )}

              {editStatus === 'lead' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Lead Details (Text) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={editLeadText}
                    onChange={(e) => setEditLeadText(e.target.value)}
                    placeholder="e.g. Interested in cloud setup, send quote"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              )}

              {editStatus === 'other' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Other Status Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={editOtherLabel}
                    onChange={(e) => setEditOtherLabel(e.target.value)}
                    placeholder="e.g. Under Review"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Description <span className="text-rose-500">* (Required)</span>
              </label>
              <textarea
                rows={2}
                required
                value={editDescription}
                onChange={(e) => {
                  setEditDescription(e.target.value);
                  if (editError) setEditError('');
                }}
                placeholder="Write a clear note explaining what was done, postponed, or discussed..."
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none resize-none"
              />
            </div>

            {editError && (
              <div className="text-xs font-semibold text-rose-600">{editError}</div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingEventId(null);
                  setEditError('');
                }}
                disabled={savingEvent}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEvent}
                className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {savingEvent ? (
                  <span>Saving...</span>
                ) : (
                  <>
                    <Check weight="bold" size={13} />
                    <span>Save Status</span>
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
