import React from 'react';
import { CircleNotch } from '@phosphor-icons/react';
import type { DailyProgressLog } from '@/types/crm';
import { formatShortDate } from '@/lib/formatters';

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
}

function reportDate(log: DailyProgressLog): string {
  return log.logDate || log.log_date;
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
}) => {
  return (
    <div className="crm-card overflow-hidden">
      <div className="crm-section-header">
        <div>
          <h2 className="crm-section-title">{title}</h2>
          {subtitle && <p className="mt-0.5 text-[11px] text-slate-500">{subtitle}</p>}
        </div>
        {!loading && total > 0 && (
          <span className="crm-badge crm-badge-neutral tabular-nums">
            {total} {total === 1 ? 'report' : 'reports'}
          </span>
        )}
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
          <ul className="divide-y divide-slate-100">
            {logs.map((log) => {
              const highlights = reportHighlights(log);
              const blockers = (log.blockers || '').trim();
              const priorities = reportPriorities(log);
              return (
                <li key={log.id} className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-semibold text-slate-900">
                          {formatShortDate(reportDate(log))}
                        </span>
                        <span className="font-mono text-[11px] text-slate-400">
                          {reportDate(log)}
                        </span>
                        {ownerLabel && (
                          <span className="crm-badge crm-badge-neutral">{ownerLabel}</span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500">
                        Submitted {log.submitted_at ? new Date(log.submitted_at).toLocaleString() : '—'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="crm-badge crm-badge-neutral">
                        {log.callsCount ?? log.calls_count ?? 0} calls
                      </span>
                      <span className="crm-badge crm-badge-neutral">
                        {log.meetingsCount ?? log.meetings_count ?? 0} meetings
                      </span>
                      <span className="crm-badge crm-badge-neutral">
                        {log.dealsMovedCount ?? log.deals_updated ?? 0} deals
                      </span>
                    </div>
                  </div>

                  <dl className="mt-3 space-y-2 text-xs">
                    <div>
                      <dt className="font-semibold text-slate-600">Wins &amp; Highlights</dt>
                      <dd className="mt-0.5 whitespace-pre-wrap text-slate-800">
                        {highlights || '—'}
                      </dd>
                    </div>
                    {blockers && (
                      <div>
                        <dt className="font-semibold text-slate-600">Blockers</dt>
                        <dd className="mt-0.5 whitespace-pre-wrap text-slate-800">{blockers}</dd>
                      </div>
                    )}
                    {priorities && (
                      <div>
                        <dt className="font-semibold text-slate-600">Tomorrow&apos;s Focus</dt>
                        <dd className="mt-0.5 whitespace-pre-wrap text-slate-800">{priorities}</dd>
                      </div>
                    )}
                  </dl>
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