import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ArrowUpRight,
  Briefcase,
  CalendarCheck,
  CheckCircle,
  ClipboardText,
  Gavel,
  UserPlus,
  Users,
} from '@phosphor-icons/react';
import { hrApi, PIPELINE_STATUSES, STATUS_LABELS } from '@/lib/hrms/api';
import { ErrorState, Loading, PageHeader, useHrLoad, useRecruitment } from './ui';

const Kpi: React.FC<{
  label: string;
  value: number;
  to: string;
  sub?: string;
  icon: React.ReactNode;
  iconBg: string;
}> = ({ label, value, to, sub, icon, iconBg }) => (
  <Link to={to} className="crm-kpi-card group hover:border-blue-200 transition-colors">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <span className="crm-kpi-label">{label}</span>
        <div className="mt-1.5 crm-kpi-value tabular-nums">{value}</div>
        {sub && <span className="mt-1 block text-[11px] text-slate-500">{sub}</span>}
      </div>
      <div className="flex flex-col items-end gap-2 shrink-0">
        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${iconBg}`}>
          {icon}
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
);

const Todo: React.FC<{ icon: React.ReactNode; count: number; label: string; to: string }> = ({
  icon,
  count,
  label,
  to,
}) => (
  <Link
    to={to}
    className={`crm-card flex items-center gap-3 p-3.5 transition-colors hover:border-blue-300 ${
      count > 0 ? 'border-blue-200/80 bg-blue-50/20' : ''
    }`}
  >
    <div
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
        count > 0 ? 'bg-blue-50 text-blue-600' : 'bg-slate-100 text-slate-400'
      }`}
    >
      {icon}
    </div>
    <div className="min-w-0 flex-1">
      <div className="text-base font-bold text-slate-900 tabular-nums leading-tight">{count}</div>
      <div className="text-xs text-slate-500 truncate">{label}</div>
    </div>
    <ArrowRight size={14} className="text-slate-400 shrink-0" />
  </Link>
);

export const RecruitmentOverviewPage: React.FC = () => {
  const { me } = useRecruitment();
  const { data, error, loading, reload } = useHrLoad(() => hrApi.dashboard(), [], 'recruitment');
  const hr = me.can.manage_recruitment;

  const maxStageCount = data
    ? Math.max(1, ...PIPELINE_STATUSES.map((x) => data.by_status[x] ?? 0))
    : 1;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recruitment"
        subtitle={
          hr
            ? 'Hiring pipeline from the careers page to the offer letter.'
            : 'Interviews to evaluate and hiring decisions waiting for you.'
        }
        actions={
          hr && (
            <Link to="/hr/recruitment/jobs/new" className="crm-btn-primary">
              <Briefcase size={14} weight="bold" /> New job opening
            </Link>
          )
        }
      />
      {error ? (
        <div className="crm-card">
          <ErrorState message={error} onRetry={reload} />
        </div>
      ) : loading && !data ? (
        <div className="crm-card">
          <Loading rows={4} />
        </div>
      ) : data ? (
        <>
          {/* 1. Action items */}
          <section className="space-y-2.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Needs your attention
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Todo
                icon={<ClipboardText size={18} weight="duotone" />}
                count={data.my.interviews_to_evaluate}
                label="Interviews to evaluate"
                to="/hr/recruitment/interviews?mine=1"
              />
              <Todo
                icon={<UserPlus size={18} weight="duotone" />}
                count={data.my.hm_reviews}
                label="Hiring decisions"
                to="/hr/recruitment/approvals"
              />
              <Todo
                icon={<Gavel size={18} weight="duotone" />}
                count={data.my.approvals}
                label="Final & offer approvals"
                to="/hr/recruitment/approvals"
              />
            </div>
          </section>

          {hr && (
            <>
              {/* 2. High-signal snapshot (4 cards instead of 10) */}
              <section className="space-y-2.5">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Hiring snapshot
                </h3>
                <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
                  <Kpi
                    label="Open positions"
                    value={data.open_jobs}
                    icon={<Briefcase size={16} weight="duotone" />}
                    iconBg="bg-slate-100 text-slate-600"
                    to="/hr/recruitment/jobs"
                  />
                  <Kpi
                    label="Total candidates"
                    value={data.total}
                    sub={`${data.new_last_7_days} new this week`}
                    icon={<Users size={16} weight="duotone" />}
                    iconBg="bg-blue-50 text-blue-600"
                    to="/hr/recruitment/applications"
                  />
                  <Kpi
                    label="Upcoming interviews"
                    value={data.upcoming_interviews}
                    sub={`${data.interviews_awaiting_evaluation} awaiting evaluation`}
                    icon={<CalendarCheck size={16} weight="duotone" />}
                    iconBg="bg-amber-50 text-amber-600"
                    to="/hr/recruitment/interviews"
                  />
                  <Kpi
                    label="Hired"
                    value={data.hires}
                    sub={`${data.offers_sent} sent · ${data.offers_accepted} accepted`}
                    icon={<CheckCircle size={16} weight="duotone" />}
                    iconBg="bg-emerald-50 text-emerald-600"
                    to="/hr/recruitment/applications?status=hired"
                  />
                </div>
              </section>

              {/* 3. Pipeline breakdown in a calm 2-column grid */}
              <section className="crm-card overflow-hidden">
                <div className="crm-section-header">
                  <h3 className="crm-section-title">Pipeline stages</h3>
                  <Link
                    to="/hr/recruitment/applications"
                    className="crm-btn-secondary h-7 px-2.5 text-[11px]"
                  >
                    View all
                  </Link>
                </div>
                <div className="grid grid-cols-1 gap-x-8 gap-y-3 p-4 sm:grid-cols-2">
                  {PIPELINE_STATUSES.map((s) => {
                    const n = data.by_status[s] ?? 0;
                    const pct = Math.round((n / maxStageCount) * 100);
                    return (
                      <Link
                        key={s}
                        to={`/hr/recruitment/applications?status=${s}`}
                        className="group flex items-center gap-3 rounded-md px-1.5 py-1 text-xs hover:bg-slate-50"
                      >
                        <span className="w-40 shrink-0 truncate text-slate-600 group-hover:text-blue-700">
                          {STATUS_LABELS[s]}
                        </span>
                        <span className="relative h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                          <span
                            className="absolute inset-y-0 left-0 rounded-full bg-blue-500/80 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </span>
                        <span className="w-7 text-right font-semibold tabular-nums text-slate-800">
                          {n}
                        </span>
                      </Link>
                    );
                  })}
                </div>
              </section>
            </>
          )}
        </>
      ) : null}
    </div>
  );
};
