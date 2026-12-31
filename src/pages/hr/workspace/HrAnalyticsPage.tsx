import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Briefcase, CalendarCheck, CurrencyDollar, Users } from '@phosphor-icons/react';
import { hrApi } from '@/lib/hrms/api';
import { useAuth } from '@/context/AuthContext';
import { PERMISSIONS, hasPermission, resolvePermissions } from '@/lib/rbac';
import { ErrorState, Loading, PageHeader, Section, fmtMoney, useHrLoad } from '../recruitment/ui';

const AnalyticsKpi: React.FC<{
  label: string;
  value: React.ReactNode;
  sub: string;
  to: string;
  icon: React.ReactNode;
  iconBg: string;
}> = ({ label, value, sub, to, icon, iconBg }) => (
  <Link to={to} className="crm-kpi-card group hover:border-blue-200 transition-colors">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <span className="crm-kpi-label">{label}</span>
        <div className="mt-1.5 crm-kpi-value tabular-nums">{value}</div>
        <span className="mt-1 block text-[11px] text-slate-500 truncate">{sub}</span>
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

const MetricTile: React.FC<{ label: string; value: React.ReactNode; tone?: string }> = ({
  label,
  value,
  tone = 'text-slate-900',
}) => (
  <div className="rounded-lg bg-slate-50/80 px-3 py-2.5">
    <div className="text-[11px] font-medium text-slate-500">{label}</div>
    <div className={`mt-1 text-base font-bold tabular-nums ${tone}`}>{value}</div>
  </div>
);

export const HrAnalyticsPage: React.FC = () => {
  const load = useHrLoad(() => hrApi.analytics(), [], 'analytics');
  const { profile } = useAuth();
  // Payroll totals (and the link to Payroll) only for people who work payroll:
  // on a one-person run the total is that person's salary.
  const canSeePayroll = hasPermission(resolvePermissions(profile), [
    PERMISSIONS.PAYROLL_RUN,
    PERMISSIONS.SALARY_MANAGE,
    PERMISSIONS.PAYROLL_APPROVE,
  ]);

  if (load.error) {
    return (
      <div className="crm-page">
        <div className="crm-card"><ErrorState message={load.error} onRetry={load.reload} /></div>
      </div>
    );
  }
  if (load.loading && !load.data) {
    return (
      <div className="crm-page">
        <div className="crm-card"><Loading rows={5} /></div>
      </div>
    );
  }
  if (!load.data) return null;

  const d = load.data;
  const maxDeptCount = Math.max(1, ...d.headcount.by_department.map((r) => r.count));

  return (
    <div className="crm-page space-y-6">
      <PageHeader
        title="Enterprise HR Analytics"
        subtitle={`Live metrics across workforce, recruitment, attendance, leave, and performance (as of ${d.as_of}).`}
      />

      <div className={`grid grid-cols-2 ${canSeePayroll ? 'lg:grid-cols-4' : 'lg:grid-cols-3'} gap-4`}>
        <AnalyticsKpi
          label="Active Workforce"
          value={d.headcount.total_active}
          sub={`${d.headcount.on_probation} on probation`}
          to="/hr/directory"
          icon={<Users size={16} weight="duotone" />}
          iconBg="bg-slate-100 text-slate-600"
        />
        <AnalyticsKpi
          label="Recruitment Funnel"
          value={d.recruitment.in_pipeline}
          sub={`${d.recruitment.open_jobs} open jobs · ${d.recruitment.hired} hired`}
          to="/hr/recruitment"
          icon={<Briefcase size={16} weight="duotone" />}
          iconBg="bg-blue-50 text-blue-600"
        />
        <AnalyticsKpi
          label="Month Attendance"
          value={`${d.attendance.month_attendance_rate_pct}%`}
          sub={`${d.attendance.today_present + d.attendance.today_remote} in today · ${d.attendance.month_overtime_hours}h OT`}
          to="/hr/attendance"
          icon={<CalendarCheck size={16} weight="duotone" />}
          iconBg="bg-emerald-50 text-emerald-600"
        />
        {canSeePayroll && (
          <AnalyticsKpi
            label="YTD Net Payroll"
            value={fmtMoney(d.payroll.ytd_net_disbursed)}
            sub={d.payroll.latest_run ? `${d.payroll.latest_run.period} (${d.payroll.latest_run.status.replace('_', ' ')})` : 'No runs yet'}
            to="/hr/payroll"
            icon={<CurrencyDollar size={16} weight="duotone" />}
            iconBg="bg-amber-50 text-amber-600"
          />
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Section
          title="Headcount by Department"
          actions={<Link to="/hr/directory" className="crm-btn-secondary h-7 px-2.5 text-[11px]">Directory</Link>}
        >
          <div className="space-y-2.5 text-xs">
            {d.headcount.by_department.map((row) => {
              const pct = Math.round((row.count / maxDeptCount) * 100);
              return (
                <div key={row.department} className="flex items-center gap-3">
                  <span className="w-28 shrink-0 font-medium text-slate-700 capitalize truncate">
                    {row.department}
                  </span>
                  <span className="relative h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <span
                      className="absolute inset-y-0 left-0 rounded-full bg-blue-500/80"
                      style={{ width: `${pct}%` }}
                    />
                  </span>
                  <span className="w-6 text-right font-semibold tabular-nums text-slate-900">
                    {row.count}
                  </span>
                </div>
              );
            })}
          </div>
        </Section>

        <Section
          title="Attendance & Leave"
          actions={<Link to="/hr/attendance" className="crm-btn-secondary h-7 px-2.5 text-[11px]">Attendance</Link>}
        >
          <dl className="grid grid-cols-2 gap-2.5">
            <MetricTile label="Present / Remote Today" value={`${d.attendance.today_present} / ${d.attendance.today_remote}`} />
            <MetricTile label="Late / Leave / Absent" value={`${d.attendance.today_late} / ${d.attendance.today_on_leave} / ${d.attendance.today_absent}`} />
            <MetricTile label="Pending Leave" value={d.leave.pending_requests} tone={d.leave.pending_requests > 0 ? 'text-amber-700' : 'text-slate-900'} />
            <MetricTile label="Leave Days (YTD)" value={`${d.leave.approved_days_ytd}d`} />
          </dl>
        </Section>

        <Section
          title="Talent & Onboarding"
          actions={<Link to="/hr/recruitment" className="crm-btn-secondary h-7 px-2.5 text-[11px]">Recruitment</Link>}
        >
          <dl className="grid grid-cols-3 gap-2.5">
            <MetricTile label="Applications" value={d.recruitment.total_applications} />
            <MetricTile label="Offers Accepted" value={d.recruitment.offers_accepted} tone="text-emerald-700" />
            <MetricTile label="Onboarding" value={d.onboarding.in_progress + d.onboarding.awaiting_account} tone="text-blue-700" />
          </dl>
        </Section>

        <Section
          title="Performance & Goals"
          actions={<Link to="/hr/performance" className="crm-btn-secondary h-7 px-2.5 text-[11px]">Performance</Link>}
        >
          <dl className="grid grid-cols-3 gap-2.5">
            <MetricTile label="Goals Done" value={`${d.performance.completed_goals} / ${d.performance.total_goals}`} />
            <MetricTile label="Avg Rating" value={`${d.performance.avg_final_rating ?? '—'} / 5`} />
            <MetricTile label="Active PIPs" value={d.performance.active_pips} tone={d.performance.active_pips > 0 ? 'text-amber-700' : 'text-slate-900'} />
          </dl>
        </Section>
      </div>
    </div>
  );
};
