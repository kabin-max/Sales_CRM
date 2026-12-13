import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Briefcase, CalendarCheck, ClipboardText, Gavel, UserPlus } from '@phosphor-icons/react';
import { hrApi, PIPELINE_STATUSES, STATUS_LABELS } from '@/lib/hrms/api';
import { ErrorState, Loading, PageHeader, useHrLoad, useRecruitment } from './ui';

const Kpi: React.FC<{ label: string; value: number; to?: string; hint?: string }> = ({ label, value, to, hint }) => {
  const body = (
    <>
      <span className="crm-kpi-label">{label}</span>
      <span className="crm-kpi-value tabular-nums">{value}</span>
      {hint && <span className="text-[11px] text-slate-400">{hint}</span>}
    </>
  );
  return to ? (
    <Link to={to} className="crm-kpi-card">
      {body}
    </Link>
  ) : (
    <div className="crm-kpi-card">{body}</div>
  );
};

const Todo: React.FC<{ icon: React.ReactNode; count: number; label: string; to: string }> = ({ icon, count, label, to }) => (
  <Link to={to} className="crm-card flex items-center gap-3 p-4 hover:border-blue-300 transition-colors">
    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 text-blue-600">{icon}</div>
    <div className="min-w-0 flex-1">
      <div className="text-sm font-bold text-slate-900 tabular-nums">{count}</div>
      <div className="text-xs text-slate-500">{label}</div>
    </div>
    <ArrowRight size={14} className="text-slate-400" />
  </Link>
);

export const RecruitmentOverviewPage: React.FC = () => {
  const { me } = useRecruitment();
  const { data, error, loading, reload } = useHrLoad(() => hrApi.dashboard(), []);
  const hr = me.can.manage_recruitment;

  return (
    <>
      <PageHeader
        title="Recruitment"
        subtitle={hr ? 'Hiring pipeline from the careers page to the offer letter.' : 'Interviews to evaluate and hiring decisions waiting for you.'}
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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Todo icon={<ClipboardText size={18} weight="duotone" />} count={data.my.interviews_to_evaluate} label="Interviews waiting for your evaluation" to="/hr/recruitment/interviews?mine=1" />
            <Todo icon={<UserPlus size={18} weight="duotone" />} count={data.my.hm_reviews} label="Candidates waiting for your hiring decision" to="/hr/recruitment/approvals" />
            <Todo icon={<Gavel size={18} weight="duotone" />} count={data.my.approvals} label="Final approvals and offers to approve" to="/hr/recruitment/approvals" />
          </div>

          {hr && (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
                <Kpi label="Open positions" value={data.open_jobs} to="/hr/recruitment/jobs" />
                <Kpi label="Total candidates" value={data.total} to="/hr/recruitment/applications" />
                <Kpi label="New this week" value={data.new_last_7_days} to="/hr/recruitment/applications?status=applied" />
                <Kpi label="Upcoming interviews" value={data.upcoming_interviews} to="/hr/recruitment/interviews" />
                <Kpi label="Awaiting evaluation" value={data.interviews_awaiting_evaluation} to="/hr/recruitment/applications?status=pending_evaluation" />
                <Kpi label="Pending approval" value={data.pending_final_approvals} to="/hr/recruitment/applications?status=pending_final_approval" />
                <Kpi label="Offers sent" value={data.offers_sent} to="/hr/recruitment/applications?status=offer_sent" />
                <Kpi label="Offers accepted" value={data.offers_accepted} to="/hr/recruitment/applications?status=offer_accepted" />
                <Kpi label="Hired" value={data.hires} to="/hr/recruitment/applications?status=hired" />
                <Kpi label="Rejected" value={data.rejected} to="/hr/recruitment/applications?status=rejected" />
              </div>

              <section className="crm-card overflow-hidden">
                <div className="crm-section-header">
                  <h3 className="crm-section-title">
                    <CalendarCheck size={14} weight="bold" className="mr-1.5 inline" />
                    Pipeline
                  </h3>
                </div>
                <div className="p-4 space-y-1.5">
                  {PIPELINE_STATUSES.map((s) => {
                    const n = data.by_status[s] ?? 0;
                    const max = Math.max(1, ...PIPELINE_STATUSES.map((x) => data.by_status[x] ?? 0));
                    return (
                      <Link key={s} to={`/hr/recruitment/applications?status=${s}`} className="group flex items-center gap-3 text-xs">
                        <span className="w-48 shrink-0 text-slate-600 group-hover:text-blue-700">{STATUS_LABELS[s]}</span>
                        <span className="relative h-4 flex-1 rounded bg-slate-100">
                          <span className="absolute inset-y-0 left-0 rounded bg-blue-500/80" style={{ width: `${(n / max) * 100}%` }} />
                        </span>
                        <span className="w-8 text-right font-semibold tabular-nums text-slate-800">{n}</span>
                      </Link>
                    );
                  })}
                </div>
              </section>
            </>
          )}
        </>
      ) : null}
    </>
  );
};
