import React, { useState, useEffect } from 'react';
import {
  X,
  Handshake,
  Clock,
  PhoneCall,
  CalendarBlank,
  Users,
  CheckCircle,
  CurrencyCircleDollar,
  ChatText,
  CaretRight,
  Plus,
} from '@phosphor-icons/react';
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

  if (!deal) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-slate-900/40 backdrop-blur-2xs animate-in fade-in duration-150">
      <div className="absolute inset-y-0 right-0 flex max-w-full pl-10">
        <div className="w-screen max-w-xl border-l border-slate-200 bg-white shadow-2xl flex flex-col">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50/70">
            <div className="flex items-center gap-3 truncate">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                <Handshake weight="bold" size={22} />
              </div>
              <div className="truncate">
                <h2 className="text-base font-bold text-slate-900 truncate">{deal.title}</h2>
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <span className="font-semibold text-slate-900">{client?.name || 'Loading client...'}</span>
                  {client?.company && <span>• {client.company}</span>}
                </div>
              </div>
            </div>
            <button
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200 hover:text-slate-600 transition-colors"
            >
              <X weight="bold" size={18} />
            </button>
          </div>

          {/* Quick Details Ribbon */}
          <div className="grid grid-cols-3 border-b border-slate-200 bg-white px-6 py-3.5 text-center">
            <div className="border-r border-slate-100">
              <span className="caption-5 text-slate-700 uppercase tracking-wider">Opportunity Value</span>
              <div className="font-mono text-sm font-bold text-slate-900 mt-0.5">
                {formatCurrency(deal.value || deal.deal_value || 0, deal.currency)}
              </div>
            </div>
            <div className="border-r border-slate-100">
              <span className="caption-5 text-slate-700 uppercase tracking-wider">Current Stage</span>
              <div className="mt-0.5">
                <span className="inline-block rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700 capitalize">
                  {deal.stage.replace('_', ' ')}
                </span>
              </div>
            </div>
            <div>
              <span className="caption-5 text-slate-700 uppercase tracking-wider">Time In Stage</span>
              <div className="font-mono text-sm font-bold text-slate-900 mt-0.5">
                {formatDurationDays(deal.stageEnteredAt)}
              </div>
            </div>
          </div>

          {/* Scrollable Content */}
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {/* Stage Progression Pipeline Breadcrumb */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-3 flex items-center gap-1.5">
                <Clock weight="bold" className="text-blue-600" />
                <span>Stage Duration History (Days in Stage)</span>
              </h4>

              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/50 p-3">
                {stageHistories.length === 0 ? (
                  <div className="text-xs text-slate-700 py-2 text-center">No stage history recorded yet.</div>
                ) : (
                  stageHistories.map((hist, idx) => {
                    const stageKey = hist.stage || hist.to_stage;
                    const stageMeta = stageKey ? STAGE_MAP[stageKey] : { label: 'Initial', color: 'text-slate-700' };
                    const enteredDate = hist.enteredAt || hist.entered_at || hist.changed_at;
                    return (
                      <div
                        key={hist.id || idx}
                        className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 last:border-0"
                      >
                        <div className="flex items-center gap-2">
                          <span className="h-2 w-2 rounded-full bg-blue-600"></span>
                          <span className="font-semibold text-slate-800">{stageMeta.label}</span>
                        </div>
                        <div className="flex items-center gap-3 text-slate-600">
                          <span className="font-mono text-slate-500 text-[11px]">
                            {enteredDate ? new Date(enteredDate).toLocaleDateString() : '--'}
                          </span>
                          <span className="font-mono font-bold text-slate-800">
                            {hist.daysInStage !== undefined ? `${hist.daysInStage} days` : 'Current'}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Scope / Notes */}
            {deal.notes && (
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">Scope & Context</h4>
                <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                  {deal.notes}
                </div>
              </div>
            )}

            {/* Lost Reason if lost */}
            {deal.stage === DealStage.LOST && deal.lostReason && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3">
                <span className="caption-5 text-rose-700 uppercase tracking-wider font-bold">Lost Reason</span>
                <p className="mt-1 text-xs text-rose-900 font-medium">{deal.lostReason}</p>
              </div>
            )}

            {/* Activities Timeline */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <PhoneCall weight="bold" className="text-purple-600" />
                  <span>Activity History ({activities.length})</span>
                </h4>
                <button
                  onClick={() => setIsLogActivityOpen(true)}
                  className="flex items-center gap-1 rounded-lg bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
                >
                  <Plus weight="bold" size={12} />
                  <span>Log Activity</span>
                </button>
              </div>

              <div className="space-y-2.5">
                {activities.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-700">
                    No calls or meetings logged specifically for this deal yet.
                  </div>
                ) : (
                  activities.map((act) => (
                    <div
                      key={act.id}
                      className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs hover:border-slate-300 transition-all"
                    >
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-600">
                            {act.type}
                          </span>
                          {act.title}
                        </span>
                        <span className="text-[11px] font-mono text-slate-700">
                          {new Date(act.activityDate || act.occurred_at || act.created_at || Date.now()).toLocaleDateString()}
                        </span>
                      </div>
                      {act.description && (
                        <p className="text-xs text-slate-600 mt-1 leading-relaxed">{act.description}</p>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Quick Log Modal within Drawer */}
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
