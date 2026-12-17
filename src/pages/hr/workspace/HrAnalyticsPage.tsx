import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from '@phosphor-icons/react';
import { hrApi } from '@/lib/hrms/api';
import { ErrorState, Loading, PageHeader, Section, fmtMoney, useHrLoad } from '../recruitment/ui';

export const HrAnalyticsPage: React.FC = () => {
  const load = useHrLoad(() => hrApi.analytics(), []);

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

  return (
    <div className="crm-page">
      <PageHeader
        title="Enterprise HR Analytics"
        subtitle={`Live metrics across workforce, recruitment, onboarding, attendance, leave, payroll, and performance (as of ${d.as_of}).`}
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Link to="/hr/directory" className="crm-kpi-card group">
          <span className="crm-kpi-label">Active Workforce</span>
          <div className="mt-2 crm-kpi-value">{d.headcount.total_active}</div>
          <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
            <span>{d.headcount.on_probation} on probation</span>
            <ArrowUpRight size={12} className="text-blue-600" />
          </div>
        </Link>
        <Link to="/hr/recruitment" className="crm-kpi-card group">
          <span className="crm-kpi-label">Recruitment Funnel</span>
          <div className="mt-2 crm-kpi-value">{d.recruitment.in_pipeline}</div>
          <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
            <span>{d.recruitment.open_jobs} open jobs · {d.recruitment.hired} hired</span>
            <ArrowUpRight size={12} className="text-blue-600" />
          </div>
        </Link>
        <Link to="/hr/attendance" className="crm-kpi-card group">
          <span className="crm-kpi-label">Month Attendance Rate</span>
          <div className="mt-2 crm-kpi-value">{d.attendance.month_attendance_rate_pct}%</div>
          <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
            <span>{d.attendance.today_present + d.attendance.today_remote} in today · {d.attendance.month_overtime_hours}h OT</span>
            <ArrowUpRight size={12} className="text-blue-600" />
          </div>
        </Link>
        <Link to="/hr/payroll" className="crm-kpi-card group">
          <span className="crm-kpi-label">YTD Net Payroll Paid</span>
          <div className="mt-2 text-lg font-bold text-slate-900 tabular-nums">{fmtMoney(d.payroll.ytd_net_disbursed)}</div>
          <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
            <span>{d.payroll.latest_run ? `${d.payroll.latest_run.period} (${d.payroll.latest_run.status.replace('_', ' ')})` : 'No runs yet'}</span>
            <ArrowUpRight size={12} className="text-blue-600" />
          </div>
        </Link>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Section title="Headcount by Department">
          <div className="space-y-2 text-xs">
            {d.headcount.by_department.map((row) => (
              <div key={row.department} className="flex items-center justify-between border-b border-slate-100 pb-1.5 last:border-0">
                <span className="font-medium text-slate-800 capitalize">{row.department}</span>
                <span className="font-semibold tabular-nums text-slate-900">{row.count}</span>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Attendance & Leave Snapshot">
          <dl className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg border border-slate-200 p-2.5"><div className="text-slate-400">Today Present / Remote</div><div className="mt-1 font-bold text-slate-900">{d.attendance.today_present} / {d.attendance.today_remote}</div></div>
            <div className="rounded-lg border border-slate-200 p-2.5"><div className="text-slate-400">Today Late / Leave / Absent</div><div className="mt-1 font-bold text-slate-900">{d.attendance.today_late} / {d.attendance.today_on_leave} / {d.attendance.today_absent}</div></div>
            <div className="rounded-lg border border-slate-200 p-2.5"><div className="text-slate-400">Pending Leave Requests</div><div className="mt-1 font-bold text-amber-700">{d.leave.pending_requests}</div></div>
            <div className="rounded-lg border border-slate-200 p-2.5"><div className="text-slate-400">Approved Leave Days (YTD)</div><div className="mt-1 font-bold text-slate-900">{d.leave.approved_days_ytd}d</div></div>
          </dl>
        </Section>

        <Section title="Onboarding & Talent Pipeline">
          <dl className="grid grid-cols-3 gap-3 text-xs">
            <div className="rounded-lg border border-slate-200 p-2.5"><div className="text-slate-400">Total Apps</div><div className="mt-1 font-bold text-slate-900">{d.recruitment.total_applications}</div></div>
            <div className="rounded-lg border border-slate-200 p-2.5"><div className="text-slate-400">Offers Accepted</div><div className="mt-1 font-bold text-emerald-700">{d.recruitment.offers_accepted}</div></div>
            <div className="rounded-lg border border-slate-200 p-2.5"><div className="text-slate-400">Onboarding Active</div><div className="mt-1 font-bold text-blue-700">{d.onboarding.in_progress + d.onboarding.awaiting_account}</div></div>
          </dl>
        </Section>

        <Section title="Performance & Goals">
          <dl className="grid grid-cols-3 gap-3 text-xs">
            <div className="rounded-lg border border-slate-200 p-2.5"><div className="text-slate-400">Goals Completed</div><div className="mt-1 font-bold text-slate-900">{d.performance.completed_goals} / {d.performance.total_goals}</div></div>
            <div className="rounded-lg border border-slate-200 p-2.5"><div className="text-slate-400">Avg Review Rating</div><div className="mt-1 font-bold text-slate-900">{d.performance.avg_final_rating ?? '—'} / 5</div></div>
            <div className="rounded-lg border border-slate-200 p-2.5"><div className="text-slate-400">Active PIPs</div><div className="mt-1 font-bold text-amber-700">{d.performance.active_pips}</div></div>
          </dl>
        </Section>
      </div>
    </div>
  );
};
