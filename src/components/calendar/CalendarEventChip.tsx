import React from 'react';
import {
  CalendarBlank,
  CheckCircle,
  Clock,
  Warning,
  type IconProps,
} from '@phosphor-icons/react';
import type { CalendarEventStatus, CalendarScheduleEvent } from '@/types/crm';
import { isCalendarEventOverdue } from '@/types/crm';

const STATUS_META: Record<
  CalendarEventStatus,
  { label: string; className: string; icon: React.ComponentType<IconProps> }
> = {
  scheduled: { label: 'Scheduled', className: 'crm-badge-blue', icon: Clock },
  done: { label: 'Done', className: 'crm-badge-emerald', icon: CheckCircle },
  postponed: { label: 'Postponed', className: 'crm-badge-amber', icon: Clock },
  lead: { label: 'Lead', className: 'crm-badge-blue', icon: CalendarBlank },
  waiting_client: { label: 'Waiting on client', className: 'crm-badge-amber', icon: Clock },
  cancelled: { label: 'Cancelled', className: 'crm-badge-neutral', icon: CalendarBlank },
  other: { label: 'Other', className: 'crm-badge-neutral', icon: CalendarBlank },
};

export interface CalendarEventChipProps {
  event: CalendarScheduleEvent;
  todayKey: string;
  compact?: boolean;
  draggable?: boolean;
  onClick?: (event: CalendarScheduleEvent) => void;
  onDragStart?: (event: React.DragEvent<HTMLDivElement>, calendarEvent: CalendarScheduleEvent) => void;
  onDragEnd?: (event: React.DragEvent<HTMLDivElement>) => void;
}

export const CalendarEventChip: React.FC<CalendarEventChipProps> = ({
  event,
  todayKey,
  compact = false,
  draggable = false,
  onClick,
  onDragStart,
  onDragEnd,
}) => {
  const meta = STATUS_META[event.status] ?? STATUS_META.scheduled;
  const overdue = isCalendarEventOverdue(event, todayKey);

  return (
    <div
      role="button"
      tabIndex={0}
      draggable={draggable}
      onDragStart={(dragEvent) => onDragStart?.(dragEvent, event)}
      onDragEnd={onDragEnd}
      onClick={() => onClick?.(event)}
      onKeyDown={(keyEvent) => {
        if (keyEvent.key === 'Enter' || keyEvent.key === ' ') {
          keyEvent.preventDefault();
          onClick?.(event);
        }
      }}
      className={`rounded-md border px-2 py-1.5 text-left cursor-pointer transition-colors ${
        overdue
          ? 'border-rose-300 bg-rose-50 hover:bg-rose-100'
          : 'border-slate-200 bg-white hover:bg-slate-50'
      }`}
      data-testid={`calendar-event-${event.id}`}
    >
      <div className="flex items-start justify-between gap-1">
        <span
          className={`text-[11px] font-medium text-slate-800 ${
            compact ? 'truncate' : 'whitespace-normal'
          }`}
        >
          {event.title}
        </span>
        {overdue && <Warning size={11} className="text-rose-600 shrink-0 mt-0.5" />}
      </div>
      <div className="mt-0.5 flex items-center gap-1 flex-wrap">
        <span className={`crm-badge ${meta.className} text-[9px] px-1.5 py-0`}>
          {event.status === 'other' && event.otherStatusLabel
            ? event.otherStatusLabel
            : meta.label}
        </span>
        <span className="text-[10px] text-slate-500 truncate">
          {event.clientOrCompany}
        </span>
      </div>
      {!compact && (
        <div className="text-[10px] text-slate-400 mt-0.5 truncate">{event.ownerName}</div>
      )}
    </div>
  );
};

export default CalendarEventChip;