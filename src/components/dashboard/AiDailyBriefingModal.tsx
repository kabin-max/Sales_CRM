import React, { useState, useEffect } from 'react';
import { X, ArrowRight, Warning } from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { Lead, Activity, Quotation, LEAD_STATUS_LABELS } from '../../types/crm';
import { formatNpr, getFollowUpDueStatus } from '../../lib/formatters';
import { leadFullValueNpr, leadSimulatedValueNpr } from '../../lib/leadValue';
import { toBikramSambat } from '../../lib/nepalCalendar';
import { logLoadError } from '../../lib/logLoadError';

interface AiDailyBriefingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigateToLead?: (lead: Lead) => void;
  onNavigateToTasks?: () => void;
  onNavigateToQuotes?: () => void;
}

export const AiDailyBriefingModal: React.FC<AiDailyBriefingModalProps> = ({
  isOpen,
  onClose,
  onNavigateToLead,
  onNavigateToTasks,
}) => {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (isOpen) {
      setLoading(true);
      Promise.all([
        crmStore.getLeads(),
        crmStore.getFollowUpTasks(),
        crmStore.listQuotations(),
      ])
        .then(([d, a, q]) => {
          setLeads(d);
          setActivities(a);
          setQuotations(q);
        })
        .catch(logLoadError('daily briefing data'))
        .finally(() => setLoading(false));
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const bsToday = toBikramSambat();

  // Open leads worth pushing today: qualified, or estimated at NPR 2 lakh+.
  const openLeads = leads.filter(
    (l) => !l.is_deleted && l.status !== 'converted' && l.status !== 'disqualified'
  );
  const leadsToPush = openLeads
    .filter((l) => l.status === 'qualified' || leadFullValueNpr(l) >= 200000)
    .slice(0, 4);

  // Same buckets as the Tasks page this links to.
  const dueStatuses = activities.filter((a) => a.is_task).map((a) => ({ task: a, status: getFollowUpDueStatus(a) }));
  const overdueTasks = dueStatuses.filter((d) => d.status === 'overdue').map((d) => d.task);
  const dueTodayCount = dueStatuses.filter((d) => d.status === 'today').length;

  const activeQuotes = quotations.filter(
    (q) => q.status === 'sent' || q.status === 'awaiting_approval'
  );

  const fourteenDaysAgo = new Date(Date.now() - 14 * 86400000).toISOString();
  const staleLeads = openLeads.filter((l) => l.updated_at < fourteenDaysAgo);

  const totalPushValueNpr = leadsToPush.reduce((sum, l) => sum + leadFullValueNpr(l), 0);
  const totalPushSimulatedNpr = leadsToPush.reduce((sum, l) => sum + leadSimulatedValueNpr(l), 0);

  return (
    <div className="crm-modal-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="briefing-modal-title"
        className="crm-modal max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <div className="flex items-center gap-2.5">
            <h3 id="briefing-modal-title" className="text-sm font-semibold text-slate-900">
              Daily Sales Briefing
            </h3>
            <span className="crm-badge crm-badge-neutral tabular-nums">{bsToday.formattedEn}</span>
          </div>
          <button type="button" onClick={onClose} aria-label="Close briefing" className="crm-icon-btn">
            <X weight="bold" size={16} />
          </button>
        </div>

        <div className="crm-modal-body space-y-5">
          {loading ? (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-3">
                <div className="h-16 crm-skeleton" />
                <div className="h-16 crm-skeleton" />
                <div className="h-16 crm-skeleton" />
              </div>
              <div className="h-28 crm-skeleton" />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="crm-kpi-card">
                  <span className="crm-kpi-label">Leads to Advance</span>
                  <div className="mt-1.5 crm-kpi-value">{leadsToPush.length}</div>
                  <div className="mt-0.5 text-[11px] tabular-nums text-slate-500">
                    {formatNpr(totalPushValueNpr)} full value
                    {totalPushValueNpr > 0 && <> · {formatNpr(totalPushSimulatedNpr)} simulated</>}
                  </div>
                </div>

                <div className="crm-kpi-card">
                  <span className="crm-kpi-label">Overdue Tasks</span>
                  <div className="mt-1.5 crm-kpi-value">{overdueTasks.length}</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">{dueTodayCount} more due today</div>
                </div>

                <div className="crm-kpi-card">
                  <span className="crm-kpi-label">Active Quotes</span>
                  <div className="mt-1.5 crm-kpi-value">{activeQuotes.length}</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">Awaiting reply</div>
                </div>
              </div>

              <div className="crm-card overflow-hidden">
                <div className="crm-section-header">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                    Priority Leads
                  </h4>
                </div>
                {leadsToPush.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500">No priority leads right now.</div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {leadsToPush.map((lead) => (
                      <button
                        key={lead.id}
                        type="button"
                        onClick={() => {
                          onNavigateToLead?.(lead);
                          onClose();
                        }}
                        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {lead.company_name || lead.name}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                            {LEAD_STATUS_LABELS[lead.status]} ·{' '}
                            {lead.followup_date ? `Follow up ${lead.followup_date.slice(0, 10)}` : 'Follow up'}
                          </div>
                        </div>
                        <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 shrink-0">
                          {formatNpr(leadFullValueNpr(lead))}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {overdueTasks.length > 0 && (
                <div className="crm-card overflow-hidden">
                  <div className="crm-section-header">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                      Overdue Follow-ups
                    </h4>
                    <button
                      type="button"
                      onClick={() => {
                        onNavigateToTasks?.();
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline"
                    >
                      <span>View Tasks</span>
                      <ArrowRight aria-hidden="true" size={12} />
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {overdueTasks.slice(0, 3).map((task) => (
                      <div key={task.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{task.title || task.summary}</div>
                          <div className="text-[11px] tabular-nums text-slate-500">
                            Due {task.due_at ? task.due_at.split('T')[0] : 'Today'}
                          </div>
                        </div>
                        <span className="crm-badge crm-badge-rose">Overdue</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {staleLeads.length > 0 && (
                <div className="flex items-center gap-2.5 rounded-lg border border-amber-200 bg-amber-50/60 px-3.5 py-2.5 text-xs text-amber-900">
                  <Warning aria-hidden="true" weight="fill" className="h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    <strong>{staleLeads.length} open lead{staleLeads.length === 1 ? '' : 's'}</strong> with no activity in the past 14 days.
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        <div className="crm-modal-footer">
          <button type="button" onClick={onClose} className="crm-btn-primary">
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
