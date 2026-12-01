import React, { useState, useEffect } from 'react';
import { X, Plus } from '@phosphor-icons/react';
import { Deal, DealStageHistory, Activity, Client, DealStage, STAGE_MAP } from '../../types/crm';
import { crmStore } from '../../lib/crmStore';
import { formatCurrency, formatDurationDays } from '../../lib/formatters';
import { LogActivityModal } from '../activities/LogActivityModal';

interface DealDrawerProps {
  deal: Deal | null;
  onClose: () => void;
  onDealUpdated: () => void;
}

export const DealDrawer: React.FC<DealDrawerProps> = ({ deal, onClose, onDealUpdated }) => {
  const [client, setClient] = useState<Client | null>(null);
  const [stageHistories, setStageHistories] = useState<DealStageHistory[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [isLogActivityOpen, setIsLogActivityOpen] = useState(false);

  useEffect(() => {
    if (deal) {
      const cId = deal.clientId || deal.client_id;
      if (cId) crmStore.getClientById(cId).then(setClient);
      crmStore.getDealStageHistory(deal.id).then(setStageHistories);
      crmStore.getActivities({ dealId: deal.id }).then(setActivities);
    }
  }, [deal]);

  useEffect(() => {
    if (!deal || isLogActivityOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deal, isLogActivityOpen, onClose]);

  if (!deal) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-slate-900/45" onClick={onClose}>
      <div className="absolute inset-y-0 right-0 flex max-w-full pl-10">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="deal-drawer-title"
          className="w-screen max-w-xl border-l border-slate-200 bg-white shadow-2xl flex flex-col"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div className="min-w-0">
              <h2 id="deal-drawer-title" className="text-base font-semibold text-slate-900 truncate">
                {deal.title}
              </h2>
              <div className="mt-0.5 text-xs text-slate-500 truncate">
                <span className="font-medium text-slate-700">{client?.name || 'Client'}</span>
                {client?.company ? ` · ${client.company}` : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close deal details"
              className="crm-icon-btn"
            >
              <X weight="bold" size={16} />
            </button>
          </div>

          {/* Summary Strip */}
          <div className="grid grid-cols-3 divide-x divide-slate-100 border-b border-slate-200 bg-slate-50/50 px-5 py-3 text-center">
            <div>
              <span className="text-[11px] font-medium text-slate-500">Value</span>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                {formatCurrency(deal.value || deal.deal_value || 0, deal.currency)}
              </div>
            </div>
            <div>
              <span className="text-[11px] font-medium text-slate-500">Stage</span>
              <div className="mt-0.5">
                <span className="crm-badge crm-badge-blue capitalize">
                  {deal.stage.replace('_', ' ')}
                </span>
              </div>
            </div>
            <div>
              <span className="text-[11px] font-medium text-slate-500">In Stage</span>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900">
                {formatDurationDays(deal.stageEnteredAt)}
              </div>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {deal.stage === DealStage.LOST && deal.lostReason && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-rose-700">
                  Lost Reason
                </span>
                <p className="mt-0.5 font-medium text-rose-900">{deal.lostReason}</p>
              </div>
            )}

            {deal.notes && (
              <div className="crm-card p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                  Scope &amp; Notes
                </h3>
                <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                  {deal.notes}
                </p>
              </div>
            )}

            <div className="crm-card overflow-hidden">
              <div className="crm-section-header">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Stage History
                </h3>
              </div>
              {stageHistories.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">No stage history yet.</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {stageHistories.map((hist, idx) => {
                    const stageKey = hist.stage || hist.to_stage;
                    const stageMeta = stageKey
                      ? STAGE_MAP[stageKey]
                      : { label: 'Initial', color: 'text-slate-700' };
                    const enteredDate = hist.enteredAt || hist.entered_at || hist.changed_at;
                    return (
                      <div
                        key={hist.id || idx}
                        className="flex items-center justify-between px-4 py-2.5 text-xs"
                      >
                        <span className="font-medium text-slate-900">{stageMeta.label}</span>
                        <div className="flex items-center gap-3 tabular-nums">
                          <span className="text-[11px] text-slate-500">
                            {enteredDate ? new Date(enteredDate).toLocaleDateString() : '—'}
                          </span>
                          <span className="font-mono font-semibold text-slate-800">
                            {hist.daysInStage !== undefined ? `${hist.daysInStage}d` : 'Current'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="crm-card overflow-hidden">
              <div className="crm-section-header">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Activity ({activities.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setIsLogActivityOpen(true)}
                  className="crm-btn-secondary h-7 px-2.5"
                >
                  <Plus aria-hidden="true" weight="bold" size={12} />
                  <span>Log Activity</span>
                </button>
              </div>

              {activities.length === 0 ? (
                <div className="p-5 text-center text-xs text-slate-500">
                  No activity logged for this deal yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {activities.map((act) => (
                    <div key={act.id} className="px-4 py-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-900 flex items-center gap-1.5 min-w-0">
                          <span className="crm-badge crm-badge-neutral uppercase text-[10px]">
                            {act.type}
                          </span>
                          <span className="truncate">{act.title}</span>
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                          {new Date(
                            act.activityDate || act.occurred_at || act.created_at || Date.now()
                          ).toLocaleDateString()}
                        </span>
                      </div>
                      {act.description && (
                        <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                          {act.description}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <LogActivityModal
            isOpen={isLogActivityOpen}
            onClose={() => setIsLogActivityOpen(false)}
            defaultClientId={deal.clientId}
            defaultDealId={deal.id}
            onLogged={() => {
              setIsLogActivityOpen(false);
              crmStore.getActivities({ dealId: deal.id }).then(setActivities);
              onDealUpdated();
            }}
          />
        </div>
      </div>
    </div>
  );
};
