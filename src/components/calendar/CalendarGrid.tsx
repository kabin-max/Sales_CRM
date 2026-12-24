import React, { useMemo } from 'react';
import type { CalendarScheduleEvent } from '@/types/crm';
import { buildCalendarMonthCells, isCalendarEventOverdue } from '@/types/crm';
import { CalendarEventChip } from './CalendarEventChip';

export interface CalendarGridProps {
  monthDate: Date;
  eventsByDate: Map<string, CalendarScheduleEvent[]>;
  todayKey: string;
  selectedDate?: string | null;
  onSelectDate?: (date: string) => void;
  onEventClick?: (event: CalendarScheduleEvent) => void;
  onEventDragStart?: (
    event: React.DragEvent<HTMLDivElement>,
    calendarEvent: CalendarScheduleEvent
  ) => void;
  onEventDragEnd?: (event: React.DragEvent<HTMLDivElement>) => void;
  onDateDrop?: (date: string, event: React.DragEvent<HTMLDivElement>) => void;
  draggableEvents?: boolean;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const CalendarGrid: React.FC<CalendarGridProps> = ({
  monthDate,
  eventsByDate,
  todayKey,
  selectedDate,
  onSelectDate,
  onEventClick,
  onEventDragStart,
  onEventDragEnd,
  onDateDrop,
  draggableEvents = false,
}) => {
  const cells = useMemo(() => buildCalendarMonthCells(monthDate), [monthDate]);

  return (
    <div className="rounded-xl border border-slate-200 overflow-hidden bg-white">
      <div className="grid grid-cols-7 bg-slate-50 border-b border-slate-200">
        {WEEKDAYS.map((day) => (
          <div
            key={day}
            className="py-2 text-center text-[10px] font-semibold text-slate-500 uppercase"
          >
            {day}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {cells.map((cell, index) => {
          if (!cell.dateStr || !cell.dayNum) {
            return <div key={`blank-${index}`} className="min-h-[64px] sm:min-h-[92px] bg-slate-50/50" />;
          }
          const dateStr = cell.dateStr;
          const dayEvents = eventsByDate.get(dateStr) || [];
          const isToday = dateStr === todayKey;
          const isSelected = dateStr === selectedDate;
          const hasOverdue = dayEvents.some((event) =>
            isCalendarEventOverdue(event, todayKey)
          );

          return (
            <div
              key={dateStr}
              className={`min-h-[64px] sm:min-h-[92px] border-b border-r border-slate-100 p-1.5 ${
                isSelected ? 'bg-sky-50' : 'bg-white'
              }`}
              onDragOver={(event) => {
                if (onDateDrop) event.preventDefault();
              }}
              onDrop={(event) => onDateDrop?.(dateStr, event)}
              data-testid={`calendar-day-${dateStr}`}
            >
              <button
                type="button"
                onClick={() => onSelectDate?.(dateStr)}
                className={`text-[11px] font-semibold w-6 h-6 rounded-full flex items-center justify-center ${
                  isToday
                    ? 'bg-blue-600 text-white'
                    : isSelected
                      ? 'text-sky-700 bg-sky-100'
                      : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {cell.dayNum}
              </button>
              {hasOverdue && (
                <span className="ml-1 hidden text-[9px] font-semibold text-rose-600 sm:inline">Overdue</span>
              )}
              {/* Phones: a day is too narrow for names, so show a count that opens the day list below. */}
              {dayEvents.length > 0 && (
                <button
                  type="button"
                  onClick={() => onSelectDate?.(dateStr)}
                  aria-label={`${dayEvents.length} ${dayEvents.length === 1 ? 'event' : 'events'} on ${dateStr}${hasOverdue ? ', overdue' : ''}`}
                  className={`mt-1 flex w-full items-center justify-center rounded-md px-1 py-0.5 text-[11px] font-semibold tabular-nums sm:hidden ${
                    hasOverdue ? 'bg-rose-100 text-rose-700' : 'bg-blue-100 text-blue-700'
                  }`}
                >
                  {dayEvents.length}
                </button>
              )}
              <div className="mt-1 hidden space-y-1 sm:block">
                {dayEvents.slice(0, 3).map((event) => (
                  <CalendarEventChip
                    key={event.id}
                    event={event}
                    todayKey={todayKey}
                    compact
                    draggable={draggableEvents}
                    onClick={onEventClick}
                    onDragStart={onEventDragStart}
                    onDragEnd={onEventDragEnd}
                  />
                ))}
                {dayEvents.length > 3 && (
                  <button
                    type="button"
                    className="text-[10px] text-sky-700 hover:underline"
                    onClick={() => onSelectDate?.(dateStr)}
                  >
                    +{dayEvents.length - 3} more
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default CalendarGrid;