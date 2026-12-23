import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ClockCountdown, ListChecks, WarningCircle } from '@phosphor-icons/react';
import { useOptionalAuth } from '@/context/AuthContext';
import { isTaskOverdue } from '@/lib/marketing/dmDomain';
import { dmService, DM_DATA_EVENT } from '@/lib/marketing/dmService';
import { todayStr } from '@/components/marketing/dmUi';

interface MarketingTaskCounts {
  total: number;
  inProgress: number;
  inReview: number;
  overdue: number;
}

export const MarketingTasksKpiStrip: React.FC = () => {
  const auth = useOptionalAuth();
  const profile = auth?.profile ?? null;
  const [counts, setCounts] = useState<MarketingTaskCounts | null>(null);

  useEffect(() => {
    if (!profile) return;
    let active = true;
    const today = todayStr();

    const load = () => {
      dmService
        .getSnapshot(profile)
        .then((snap) => {
          if (!active) return;
          const mine = snap.tasks.filter((t) => t.assignee_id === profile.id);
          setCounts({
            total: mine.length,
            inProgress: mine.filter((t) => t.status === 'in_progress').length,
            inReview: mine.filter((t) => t.status === 'in_review').length,
            overdue: mine.filter((t) => isTaskOverdue(t, today)).length,
          });
        })
        .catch(() => {
          if (active) setCounts(null);
        });
    };

    load();
    window.addEventListener(DM_DATA_EVENT, load);
    return () => {
      active = false;
      window.removeEventListener(DM_DATA_EVENT, load);
    };
  }, [profile]);

  if (!counts) return null;

  const cards = [
    {
      label: 'My Tasks',
      value: counts.total,
      tone: '',
      icon: <ListChecks size={16} weight="duotone" />,
      iconBg: 'bg-slate-100 text-slate-600',
      to: '/marketing/tasks',
    },
    {
      label: 'In Progress',
      value: counts.inProgress,
      tone: 'text-blue-700',
      icon: <ClockCountdown size={16} weight="duotone" />,
      iconBg: 'bg-blue-50 text-blue-600',
      to: '/marketing/tasks',
    },
    {
      label: 'Awaiting Review',
      value: counts.inReview,
      tone: 'text-amber-700',
      icon: <ClockCountdown size={16} weight="duotone" />,
      iconBg: 'bg-amber-50 text-amber-600',
      to: '/marketing/tasks',
    },
    {
      label: 'Overdue',
      value: counts.overdue,
      tone: 'text-rose-700',
      icon: <WarningCircle size={16} weight="duotone" />,
      iconBg: 'bg-rose-50 text-rose-600',
      to: '/marketing/tasks',
    },
  ];

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
      {cards.map((card) => (
        <Link
          key={card.label}
          to={card.to}
          className="crm-kpi-card group hover:border-blue-200 transition-colors"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <span className="crm-kpi-label">{card.label}</span>
              <div className={`mt-1.5 crm-kpi-value ${card.tone}`}>{card.value}</div>
            </div>
            <div className="flex flex-col items-end justify-between gap-2 shrink-0">
              <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${card.iconBg}`}>
                {card.icon}
              </span>
              <ArrowUpRight
                aria-hidden="true"
                size={13}
                weight="bold"
                className="text-slate-300 transition-colors group-hover:text-blue-600"
              />
            </div>
          </div>
        </Link>
      ))}
    </div>
  );
};
