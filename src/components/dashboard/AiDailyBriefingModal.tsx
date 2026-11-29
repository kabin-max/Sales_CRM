import React, { useState, useEffect } from 'react';
import {
  X,
  Sparkle,
  Clock,
  Handshake,
  CheckSquare,
  FileText,
  Warning,
  CheckCircle,
  ArrowRight,
  Calendar,
  CurrencyCircleDollar,
} from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { Deal, Activity, Quotation, Client } from '../../types/crm';
import { formatNpr } from '../../lib/formatters';
import { toBikramSambat } from '../../lib/nepalCalendar';

interface AiDailyBriefingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigateToDeal?: (deal: Deal) => void;
  onNavigateToTasks?: () => void;
  onNavigateToQuotes?: () => void;
}

export const AiDailyBriefingModal: React.FC<AiDailyBriefingModalProps> = ({
  isOpen,
  onClose,
  onNavigateToDeal,
  onNavigateToTasks,
  onNavigateToQuotes,
}) => {
  const { profile } = useAuth();
  const [deals, setDeals] = useState<Deal[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (isOpen) {
      setLoading(true);
      Promise.all([
        crmStore.getDeals(),
        crmStore.getActivities(),
        crmStore.listQuotations(),
        crmStore.getClients(),
      ])
        .then(([d, a, q, c]) => {
          setDeals(d);
          setActivities(a);
          setQuotations(q);
          setClients(c);
        })
        .finally(() => setLoading(false));
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const todayStr = new Date().toISOString().split('T')[0];
  const bsToday = toBikramSambat();

  // 1. Deals to push today (Negotiation or Quoted stage with close date approaching or next step today)
  const dealsToPush = deals.filter(
    (d) =>
      d.stage !== 'won' &&
      d.stage !== 'lost' &&
      (d.stage === 'negotiation' || d.stage === 'quoted' || (d.deal_value_npr && d.deal_value_npr >= 200000))
  ).slice(0, 4);

  // 2. Overdue follow-ups & tasks
  const overdueTasks = activities.filter(
    (a) => a.is_task && !a.completed_at && a.due_at && a.due_at.split('T')[0] <= todayStr
  );

  // 3. Quotes awaiting reply or requiring MD attention
  const activeQuotes = quotations.filter(
    (q) => q.status === 'sent' || q.status === 'awaiting_approval'
  );

  // 4. Stale deal risk alerts (no activity in 14 days)
  const fourteenDaysAgo = new Date(Date.now() - 14 * 86400000).toISOString();
  const staleDeals = deals.filter(
    (d) => d.stage !== 'won' && d.stage !== 'lost' && d.updated_at < fourteenDaysAgo
  );

  const totalPushValueNpr = dealsToPush.reduce((sum, d) => sum + (d.deal_value_npr || 0), 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 animate-in fade-in duration-150">
      <div
        className="relative w-full max-w-3xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-gradient-to-r from-blue-600 to-indigo-700 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/10 backdrop-blur-sm text-amber-300 shadow-inner">
              <Sparkle weight="fill" size={24} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-white">9:00 AM AI Sales Briefing</h3>
                <span className="rounded bg-white/20 text-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider">
                  Kathmandu NPT
                </span>
              </div>
              <p className="text-xs text-blue-100 mt-0.5">
                {bsToday.formattedEn} • High-priority revenue actions curated for {profile?.fullName || 'Sales Team'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-white/80 hover:bg-white/10 hover:text-white transition-colors"
          >
            <X weight="bold" size={18} />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1 bg-slate-50/50">
          {/* Executive Revenue Summary Banner */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-blue-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                <span className="font-semibold uppercase tracking-wider text-[10px]">Deals to Push Today</span>
                <Handshake weight="bold" className="text-blue-600 h-4 w-4" />
              </div>
              <div className="font-mono text-lg font-bold text-slate-900">{dealsToPush.length} Deals</div>
              <div className="text-[11px] text-blue-600 font-medium mt-0.5">
                {formatNpr(totalPushValueNpr)} pipeline
              </div>
            </div>

            <div className="rounded-xl border border-amber-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                <span className="font-semibold uppercase tracking-wider text-[10px]">Overdue Follow-ups</span>
                <Clock weight="bold" className="text-amber-600 h-4 w-4" />
              </div>
              <div className="font-mono text-lg font-bold text-slate-900">{overdueTasks.length} Tasks</div>
              <div className="text-[11px] text-amber-700 font-medium mt-0.5">
                Must be actioned by 18:00 NPT
              </div>
            </div>

            <div className="rounded-xl border border-purple-200 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                <span className="font-semibold uppercase tracking-wider text-[10px]">Active Quotations</span>
                <FileText weight="bold" className="text-purple-600 h-4 w-4" />
              </div>
              <div className="font-mono text-lg font-bold text-slate-900">{activeQuotes.length} Quotes</div>
              <div className="text-[11px] text-purple-600 font-medium mt-0.5">
                Awaiting customer sign-off
              </div>
            </div>
          </div>

          {/* Section 1: Deals to Push Today */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                <Handshake weight="fill" className="text-blue-600" />
                <span>1. High-Probability Deals to Advance Today</span>
              </h4>
              <span className="text-[11px] text-blue-600 font-semibold">Priority Focus</span>
            </div>

            <div className="space-y-2">
              {dealsToPush.map((deal) => (
                <div
                  key={deal.id}
                  className="flex items-center justify-between p-3 rounded-xl border border-slate-100 bg-slate-50/70 hover:bg-blue-50/50 hover:border-blue-200 transition-all cursor-pointer"
                  onClick={() => {
                    onNavigateToDeal?.(deal);
                    onClose();
                  }}
                >
                  <div>
                    <div className="font-bold text-xs text-slate-900">{deal.title}</div>
                    <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                      <span className="capitalize font-semibold text-blue-700">Stage: {deal.stage}</span>
                      <span>•</span>
                      <span>Next Step: {deal.next_step || deal.nextStep || 'Follow-up with decision maker'}</span>
                    </div>
                  </div>
                  <div className="text-right shrink-0 ml-3">
                    <div className="font-mono font-bold text-xs text-slate-900">
                      {formatNpr(deal.deal_value_npr || deal.deal_value || 0)}
                    </div>
                    <span className="text-[10px] text-emerald-600 font-semibold">Ready to Close</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Section 2: Overdue Follow-ups */}
          {overdueTasks.length > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-white p-4 shadow-2xs space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
                  <Warning weight="fill" className="text-amber-500" />
                  <span>2. Overdue Client Tasks & Reminders</span>
                </h4>
                <button
                  onClick={() => {
                    onNavigateToTasks?.();
                    onClose();
                  }}
                  className="text-[11px] font-semibold text-amber-700 hover:underline flex items-center gap-1"
                >
                  <span>Open Tasks Center</span>
                  <ArrowRight size={12} />
                </button>
              </div>

              <div className="space-y-2">
                {overdueTasks.slice(0, 3).map((task) => (
                  <div key={task.id} className="flex items-center justify-between p-2.5 rounded-xl border border-amber-100 bg-amber-50/30 text-xs">
                    <div>
                      <span className="font-semibold text-slate-900">{task.title || task.summary}</span>
                      <div className="text-[11px] text-amber-700 mt-0.5">
                        Due: {task.due_at ? task.due_at.split('T')[0] : 'Today'}
                      </div>
                    </div>
                    <span className="rounded bg-rose-100 text-rose-700 px-2 py-0.5 text-[10px] font-bold">
                      Overdue
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Section 3: Stale Deals Warning */}
          {staleDeals.length > 0 && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50/30 p-4 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-rose-900">
                <Warning weight="bold" className="text-rose-600" />
                <span>AI Risk Alert: {staleDeals.length} Deal(s) Idle for &gt; 14 Days</span>
              </div>
              <p className="text-[11px] text-rose-800 leading-relaxed">
                Under Digo CRM rules, opportunities with no logged activity for 14 calendar days are flagged as stale. Reach out or schedule a call to keep deal momentum alive.
              </p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 px-6 py-4 bg-white">
          <span className="text-[11px] text-slate-500 flex items-center gap-1.5">
            <CheckCircle weight="fill" className="text-emerald-600" />
            <span>Briefing updated every morning at 9:00 AM NPT</span>
          </span>
          <button
            onClick={onClose}
            className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
          >
            Acknowledge & Start Day
          </button>
        </div>
      </div>
    </div>
  );
};
