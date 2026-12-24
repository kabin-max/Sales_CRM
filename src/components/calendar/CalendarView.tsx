import React, { useEffect, useMemo, useState } from 'react';
import { CaretLeft, CaretRight, CalendarBlank, Plus, Warning } from '@phosphor-icons/react';
import type { CalendarScheduleEvent, CalendarViewMode } from '@/types/crm';
import {
  addDaysToDateKey,
  getCalendarWeekDays,
  getCalendarWeekRange,
  groupCalendarEventsByDate,
  isCalendarEventOverdue,
  toCalendarDateKey,
} from '@/types/crm';
import { toBikramSambat } from '@/lib/nepalCalendar';
import { CalendarGrid } from './CalendarGrid';
import { CalendarEventChip } from './CalendarEventChip';

export interface CalendarViewProps {
  events: CalendarScheduleEvent[];
  todayKey: string;
  focusDate?: string;
  mode?: CalendarViewMode;
  onModeChange?: (mode: CalendarViewMode) => void;
  onEventClick?: (event: CalendarScheduleEvent) => void;
  onEventDrop?: (eventId: string, newDate: string) => Promise<void> | void;
  onCreateOnDate?: (date: string) => void;
  readOnly?: boolean;
}

const startOfMonth = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1);

export const CalendarView: React.FC<CalendarViewProps> = ({
  events,
  todayKey,
  focusDate,
  mode: controlledMode,
  onModeChange,
  onEventClick,
  onEventDrop,
  onCreateOnDate,
  readOnly = false,
}) => {
  const initial = focusDate || todayKey;
  const [mode, setMode] = useState<CalendarViewMode>(controlledMode || 'month');
  const [cursorDate, setCursorDate] = useState(initial);
  const [monthDate, setMonthDate] = useState(() => {
    const [year, month] = initial.split('-').map(Number);
    return startOfMonth(new Date(year, month - 1, 1));
  });
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [draggingEventId, setDraggingEventId] = useState<string | null>(null);

  useEffect(() => {
    if (controlledMode) setMode(controlledMode);
  }, [controlledMode]);

  const setModeAndNotify = (next: CalendarViewMode) => {
    setMode(next);
    onModeChange?.(next);
  };

  const eventsByDate = useMemo(() => groupCalendarEventsByDate(events), [events]);
  const selectedEvents = selectedDate ? eventsByDate.get(selectedDate) || [] : [];
  const bs = useMemo(
    () =>
      toBikramSambat(
        new Date(Date.UTC(monthDate.getFullYear(), monthDate.getMonth(), 15, 12))
      ),
    [monthDate]
  );

  const shift = (direction: -1 | 1) => {
    if (mode === 'month') {
      const next = new Date(monthDate.getFullYear(), monthDate.getMonth() + direction, 1);
      setMonthDate(next);
      setCursorDate(toCalendarDateKey(next));
      return;
    }
    const days = mode === 'week' ? 7 * direction : direction;
    const next = addDaysToDateKey(cursorDate, days);
    setCursorDate(next);
    if (next.slice(0, 7) !== toCalendarDateKey(monthDate).slice(0, 7)) {
      const [year, month] = next.split('-').map(Number);
      setMonthDate(startOfMonth(new Date(year, month - 1, 1)));
    }
  };

  const goToToday = () => {
    const [year, month] = todayKey.split('-').map(Number);
    setMonthDate(startOfMonth(new Date(year, month - 1, 1)));
    setCursorDate(todayKey);
    setSelectedDate(todayKey);
  };

  const handleDrop = async (date: string, dragEvent: React.DragEvent<HTMLDivElement>) => {
    dragEvent.preventDefault();
    const eventId = dragEvent.dataTransfer.getData('text/plain') || draggingEventId;
    setDraggingEventId(null);
    if (!eventId || readOnly || !onEventDrop) return;
    await onEventDrop(eventId, date);
  };

  const weekDays = useMemo(() => getCalendarWeekDays(cursorDate), [cursorDate]);
  const dayEvents = eventsByDate.get(cursorDate) || [];
  const weekRange = getCalendarWeekRange(cursorDate);

  const handleDragStart = (
    dragEvent: React.DragEvent<HTMLDivElement>,
    calendarEvent: CalendarScheduleEvent
  ) => {
    dragEvent.dataTransfer.setData('text/plain', calendarEvent.id);
    setDraggingEventId(calendarEvent.id);
  };

  const headerLabel =
    mode === 'month'
      ? monthDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
      : mode === 'week'
        ? `${weekRange.from} to ${weekRange.to}`
        : cursorDate;

  return (
    <div className="crm-card p-4 space-y-3" data-testid="calendar-view">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="crm-section-title flex items-center gap-1.5">
            <CalendarBlank size={16} />
            Calendar
          </h2>
          <span className="crm-badge crm-badge-neutral tabular-nums">
            {bs.year} {bs.monthNameEn} BS
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
            {(['month', 'week', 'day'] as const).map((item) => (
              <button
                key={item}
                type="button"
                className={`px-2.5 py-1 text-[11px] rounded-md capitalize ${
                  mode === item ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-50'
                }`}
                onClick={() => setModeAndNotify(item)}
              >
                {item}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="crm-icon-btn border border-slate-200"
            onClick={() => shift(-1)}
            aria-label="Previous"
          >
            <CaretLeft weight="bold" size={13} />
          </button>
          <span className="min-w-[130px] text-center text-xs font-semibold text-slate-800">
            {headerLabel}
          </span>
          <button
            type="button"
            className="crm-icon-btn border border-slate-200"
            onClick={() => shift(1)}
            aria-label="Next"
          >
            <CaretRight weight="bold" size={13} />
          </button>
          <button
            type="button"
            className="crm-btn-secondary h-7 px-2.5 text-[11px]"
            onClick={goToToday}
          >
            Today
          </button>
          {onCreateOnDate && !readOnly && (
            <button
              type="button"
              className="crm-btn-primary h-7 px-2.5 text-[11px] inline-flex items-center gap-1"
              onClick={() => onCreateOnDate(selectedDate || cursorDate)}
            >
              <Plus size={12} />
              Follow-up
            </button>
          )}
        </div>
      </div>

      {mode === 'month' && (
        <CalendarGrid
          monthDate={monthDate}
          eventsByDate={eventsByDate}
          todayKey={todayKey}
          selectedDate={selectedDate}
          onSelectDate={setSelectedDate}
          onEventClick={onEventClick}
          onEventDragStart={handleDragStart}
          onEventDragEnd={() => setDraggingEventId(null)}
          onDateDrop={handleDrop}
          draggableEvents={!readOnly}
        />
      )}

      {mode === 'week' && (
        <div className="grid grid-cols-1 md:grid-cols-7 gap-2">
          {weekDays.map((date) => {
            const dayItems = eventsByDate.get(date) || [];
            const hasOverdue = dayItems.some((event) =>
              isCalendarEventOverdue(event, todayKey)
            );
            return (
              <div
                key={date}
                className="rounded-lg border border-slate-200 p-2 min-h-[140px] bg-white"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => handleDrop(date, event)}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`text-[11px] font-semibold ${
                      date === todayKey ? 'text-sky-700' : 'text-slate-600'
                    }`}
                  >
                    {date}
                  </span>
                  {hasOverdue && <Warning size={11} className="text-rose-600" />}
                </div>
                <div className="mt-2 space-y-1">
                  {dayItems.length === 0 && (
                    <p className="text-[10px] text-slate-400">No events</p>
                  )}
                  {dayItems.map((event) => (
                    <CalendarEventChip
                      key={event.id}
                      event={event}
                      todayKey={todayKey}
                      compact
                      draggable={!readOnly}
                      onClick={onEventClick}
                      onDragStart={handleDragStart}
                      onDragEnd={() => setDraggingEventId(null)}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {mode === 'day' && (
        <div className="space-y-2">
          {dayEvents.length === 0 && (
            <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
              No events scheduled on {cursorDate}.
            </div>
          )}
          {dayEvents.map((event) => (
            <CalendarEventChip
              key={event.id}
              event={event}
              todayKey={todayKey}
              onClick={onEventClick}
            />
          ))}
        </div>
      )}

      {selectedDate && mode === 'month' && (
        <div className="rounded-lg border border-slate-200 p-3 bg-slate-50">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold text-slate-700">
              On {selectedDate} ({selectedEvents.length})
            </h4>
            <div className="flex gap-2">
              {onCreateOnDate && !readOnly && (
                <button
                  type="button"
                  className="crm-btn-secondary text-[11px]"
                  onClick={() => onCreateOnDate(selectedDate)}
                >
                  Add follow-up
                </button>
              )}
              <button
                type="button"
                className="crm-btn-ghost text-[11px]"
                onClick={() => setSelectedDate(null)}
              >
                Close
              </button>
            </div>
          </div>
          {selectedEvents.length === 0 ? (
            <p className="text-[11px] text-slate-500 mt-2">No events scheduled.</p>
          ) : (
            <div className="mt-2 space-y-1.5">
              {selectedEvents.map((event) => (
                <CalendarEventChip
                  key={event.id}
                  event={event}
                  todayKey={todayKey}
                  onClick={onEventClick}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default CalendarView;
