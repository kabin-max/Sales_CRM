import React from 'react';
import {
  CalendarBlank,
  CircleNotch,
  Clock,
  PencilSimple,
  Phone,
  Target,
  Trophy,
  WarningCircle,
} from '@phosphor-icons/react';
import type { DailyProgressLog } from '@/types/crm';
import { formatKathmanduTime, formatShortDate } from '@/lib/formatters';

export interface DailyReportHistoryProps {
  title: string;
  subtitle?: string;
  logs: DailyProgressLog[];
  total: number;
  loading?: boolean;
  loadingMore?: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  emptyTitle: string;
  emptyDescription: string;
  /** Optional label shown next to the date, e.g. the report owner's name. */
  ownerLabel?: string;
  /** Optional action element rendered on the right side of the section header. */
  headerAction?: React.ReactNode;
  /** Date (YYYY-MM-DD) of the one report that may still be changed. */
  editableDate?: string;
  onEdit?: () => void;
}

function reportDate(log: DailyProgressLog): string {
  return log.logDate || log.log_date;
}

/** Splits a YYYY-MM-DD report date into calendar-tile parts. */
function reportDateParts(date: string): { month: string; day: string; weekday: string } {
  const parsed = new Date(`${date}T12:00:00Z`);
  if (!date || Number.isNaN(parsed.getTime())) {
    return { month: '—', day: '—', weekday: '' };
  }
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }).format(parsed);
  return {
    month: part({ month: 'short' }),
    day: part({ day: 'numeric' }),
    weekday: part({ weekday: 'short' }),
  };
}

function reportHighlights(log: DailyProgressLog): string {
  return (log.highlights ?? log.summary_note ?? '').trim();
}

function reportPriorities(log: DailyProgressLog): string {
  return (log.tomorrowPriorities ?? log.priorities ?? '').trim();
}

/**
 * Newest-first daily report history with "load more" pagination.
 * Presentational only; data and access checks live in the service layer.
 */
export const DailyReportHistory: React.FC<DailyReportHistoryProps> = ({
  title,
  subtitle,
  logs,
  total,
  loading = false,
  loadingMore = false,
  hasMore,
  onLoadMore,
  emptyTitle,
  emptyDescription,
  ownerLabel,
  headerAction,
  editableDate,
  onEdit,
}) => {
  return (
    <div className="crm-card overflow-hidden">
      <div className="crm-section-header">
        <div>
          <h2 className="crm-section-title">{title}</h2>
          {subtitle && <p className="mt-0.5 text-[11px] text-slate-500">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-2">
          {!loading && total > 0 && (
            <span className="crm-badge crm-badge-neutral tabular-nums">
              {total} {total === 1 ? 'report' : 'reports'}
            </span>
          )}
          {headerAction}
        </div>
      </div>

      {loading ? (
        <div className="p-4 space-y-2.5">
          <div className="h-16 crm-skeleton" />
          <div className="h-16 crm-skeleton" />
          <div className="h-16 crm-skeleton" />
        </div>
      ) : logs.length === 0 ? (
        <div className="crm-empty py-10">
          <p className="text-sm font-semibold text-slate-700">{emptyTitle}</p>
          <p className="mt-1 text-xs text-slate-500">{emptyDescription}</p>
        </div>
      ) : (
        <>
          <ul className="space-y-3 p-4 sm:p-5">
            {logs.map((log) => {
              const dateParts = reportDateParts(reportDate(log));
              const submittedTime = formatKathmanduTime(log.submitted_at);
              const calls = log.callsCount ?? log.calls_count ?? 0;
              const meetings = log.meetingsCount ?? log.meetings_count ?? 0;
              const sections = [
                {
                  key: 'highlights',
                  label: 'Wins & Highlights',
                  Icon: Trophy,
                  accent: 'border-emerald-400',
                  iconColor: 'text-emerald-600',
                  value: reportHighlights(log),
                },
                {
                  key: 'blockers',
                  label: 'Blockers',
                  Icon: WarningCircle,
                  accent: 'border-rose-400',
                  iconColor: 'text-rose-600',
                  value: (log.blockers || '').trim(),
                },
                {
                  key: 'focus',
                  label: "Tomorrow's Focus",
                  Icon: Target,
                  accent: 'border-blue-400',
                  iconColor: 'text-blue-600',
                  value: reportPriorities(log),
                },
              ];

              return (
                <li
                  key={log.id}
                  className="flex gap-4 rounded-lg border border-slate-200 bg-white p-3 sm:p-4"
                >
                  {/* Date tile */}
                  <div
                    className="flex w-14 shrink-0 flex-col items-center self-start overflow-hidden rounded-md border border-slate-200 text-center"
                    title={reportDate(log)}
                  >
                    <span className="w-full bg-slate-800 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                      {dateParts.month}
                    </span>
                    <span className="pt-1 text-lg font-bold leading-none tabular-nums text-slate-900">
                      {dateParts.day}
                    </span>
                    <span className="pb-1 pt-0.5 text-[10px] font-medium uppercase text-slate-500">
                      {dateParts.weekday}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <span className="text-xs font-semibold text-slate-900">
                          {formatShortDate(reportDate(log))}
                        </span>
                        {ownerLabel && (
                          <span className="crm-badge crm-badge-neutral">{ownerLabel}</span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <Clock aria-hidden="true" size={12} />
                          {submittedTime ? `Submitted ${submittedTime}` : 'Submission time unknown'}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-slate-600">
                        <span className="inline-flex items-center gap-1" title="Calls">
                          <Phone aria-hidden="true" size={13} className="text-slate-400" />
                          <span className="font-semibold tabular-nums text-slate-900">{calls}</span>
                          {calls === 1 ? 'call' : 'calls'}
                        </span>
                        <span className="inline-flex items-center gap-1" title="Meetings">
                          <CalendarBlank aria-hidden="true" size={13} className="text-slate-400" />
                          <span className="font-semibold tabular-nums text-slate-900">{meetings}</span>
                          {meetings === 1 ? 'meeting' : 'meetings'}
                        </span>
                        {onEdit && reportDate(log) === editableDate && (
                          <button type="button" className="crm-btn-secondary h-7 px-2.5 text-[11px]" onClick={onEdit}>
                            <PencilSimple aria-hidden="true" weight="bold" size={12} /> Edit
                          </button>
                        )}
                      </div>
                    </div>

                    <dl className="mt-3 grid grid-cols-1 gap-3 text-xs md:grid-cols-3">
                      {sections.map(({ key, label, Icon, accent, iconColor, value }) => (
                        <div key={key} className={`rounded-r-md border-l-2 bg-slate-50 px-3 py-2 ${accent}`}>
                          <dt className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            <Icon aria-hidden="true" weight="bold" size={12} className={iconColor} />
                            {label}
                          </dt>
                          <dd
                            className={`mt-1 whitespace-pre-wrap break-words ${
                              value ? 'text-slate-800' : 'italic text-slate-400'
                            }`}
                          >
                            {value || 'Nothing noted'}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 text-[11px] text-slate-500">
            <span>
              Showing {logs.length} of {total}
            </span>
            {hasMore && (
              <button
                type="button"
                className="crm-btn-secondary text-xs"
                onClick={onLoadMore}
                disabled={loadingMore}
              >
                {loadingMore && (
                  <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>{loadingMore ? 'Loading…' : 'Load more'}</span>
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
};