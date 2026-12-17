/**
 * HRMS — Phase 10: Enterprise HR Analytics across all modules.
 */
import { attendanceDashboard, monthlyAttendanceSummary } from './attendance.ts';
import type { HrContext } from './context.ts';
import { ensureLeaveTypes } from './leave.ts';
import { ensure } from './policy.ts';
import type {
  Application,
  EmployeeRecord,
  Goal,
  HrLeaveRequest,
  JobOpening,
  Onboarding,
  OrgDepartment,
  PayrollRun,
  PerformanceReview,
  Pip,
} from './types.ts';

export interface HrAnalyticsSummary {
  as_of: string;
  headcount: {
    total_active: number;
    on_probation: number;
    by_department: Array<{ department: string; count: number }>;
    by_employment_type: Array<{ type: string; count: number }>;
  };
  recruitment: {
    open_jobs: number;
    total_applications: number;
    in_pipeline: number;
    offers_sent: number;
    offers_accepted: number;
    hired: number;
    rejected: number;
  };
  onboarding: {
    in_progress: number;
    awaiting_account: number;
    completed: number;
  };
  attendance: {
    today_present: number;
    today_late: number;
    today_remote: number;
    today_on_leave: number;
    today_absent: number;
    month_attendance_rate_pct: number;
    month_overtime_hours: number;
  };
  leave: {
    pending_requests: number;
    approved_days_ytd: number;
    by_type: Array<{ leave_type: string; days: number }>;
  };
  payroll: {
    latest_run: {
      run_code: string;
      period: string;
      status: string;
      currency: string;
      employee_count: number;
      total_gross: number;
      total_deductions: number;
      total_employer_ssf: number;
      total_net: number;
    } | null;
    ytd_net_disbursed: number;
  };
  performance: {
    total_goals: number;
    completed_goals: number;
    at_risk_goals: number;
    reviews_total: number;
    reviews_completed: number;
    avg_final_rating: number | null;
    active_pips: number;
  };
}

export async function getHrAnalytics(ctx: HrContext): Promise<HrAnalyticsSummary> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin || roles.isRecruiter || roles.isFinance || roles.isFinalApprover || roles.isAdmin, 'You do not have permission to view HR analytics.');

  const today = ctx.today();
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));

  const [dir, empRecs, depts, jobs, apps, onbs, attDash, attMonth, leaveTypes, leaveReqs, runs, goals, reviews, pips] =
    await Promise.all([
      ctx.directory(),
      ctx.repo.list<EmployeeRecord>('hr_employee_records'),
      ctx.repo.list<OrgDepartment>('hr_org_departments'),
      ctx.repo.list<JobOpening>('careers'),
      ctx.repo.list<Application>('career_applications'),
      ctx.repo.list<Onboarding>('hr_onboarding'),
      attendanceDashboard(ctx, today),
      monthlyAttendanceSummary(ctx, year, month),
      ensureLeaveTypes(ctx),
      ctx.repo.list<HrLeaveRequest>('leave_requests'),
      ctx.repo.list<PayrollRun>('hr_payroll_runs'),
      ctx.repo.list<Goal>('hr_goals'),
      ctx.repo.list<PerformanceReview>('hr_performance_reviews'),
      ctx.repo.list<Pip>('hr_pips'),
    ]);

  const activeDir = dir.filter((p) => p.status === 'active');
  const recByProfile = new Map(empRecs.map((r) => [r.profile_id, r]));
  const deptById = new Map(depts.map((d) => [d.id, d.name]));

  const deptCounts = new Map<string, number>();
  const typeCounts = new Map<string, number>();
  let onProbation = 0;
  for (const p of activeDir) {
    const r = recByProfile.get(p.id);
    const dName = (r?.org_department_id && deptById.get(r.org_department_id)) || p.department_code || 'Unassigned';
    deptCounts.set(dName, (deptCounts.get(dName) ?? 0) + 1);
    const empType = r?.employment_type ?? 'full_time';
    typeCounts.set(empType, (typeCounts.get(empType) ?? 0) + 1);
    if (r?.employment_status === 'probation' || r?.probation_status === 'in_progress') onProbation += 1;
  }

  // Monthly attendance rate across active staff
  const totalPresentEquiv = attMonth.rows.reduce((s, r) => s + r.present_days + r.paid_leave_days, 0);
  const totalExpected = attMonth.rows.reduce((s, r) => s + r.present_days + r.paid_leave_days + r.unpaid_leave_days + r.absent_days, 0);
  const monthRate = totalExpected > 0 ? Math.round((totalPresentEquiv / totalExpected) * 1000) / 10 : 0;
  const monthOvertime = Math.round(attMonth.rows.reduce((s, r) => s + r.overtime_hours, 0) * 10) / 10;

  // Leave YTD
  const ltById = new Map(leaveTypes.map((t) => [t.id, t.name]));
  const ytdApproved = leaveReqs.filter((l) => l.status === 'approved' && l.start_date.startsWith(String(year)));
  const leaveByType = new Map<string, number>();
  let approvedDaysYtd = 0;
  for (const l of ytdApproved) {
    const d = Number(l.working_days ?? l.days ?? 1);
    approvedDaysYtd += d;
    const name = ltById.get(l.leave_type_id) ?? 'Leave';
    leaveByType.set(name, (leaveByType.get(name) ?? 0) + d);
  }

  // Payroll
  const nonCancelledRuns = runs.filter((r) => r.status !== 'cancelled').sort((a, b) => b.year - a.year || b.month - a.month);
  const latest = nonCancelledRuns[0] ?? null;
  const ytdPaidNet = Math.round(
    runs.filter((r) => r.status === 'paid' && r.year === year).reduce((s, r) => s + Number(r.total_net), 0) * 100,
  ) / 100;

  // Performance
  const rated = reviews.filter((r) => r.final_rating !== null);
  const avgRating = rated.length ? Math.round((rated.reduce((s, r) => s + Number(r.final_rating), 0) / rated.length) * 100) / 100 : null;

  return {
    as_of: today,
    headcount: {
      total_active: activeDir.length,
      on_probation: onProbation,
      by_department: [...deptCounts.entries()].map(([department, count]) => ({ department, count })).sort((a, b) => b.count - a.count),
      by_employment_type: [...typeCounts.entries()].map(([type, count]) => ({ type, count })),
    },
    recruitment: {
      open_jobs: jobs.filter((j) => j.job_status === 'published' || j.is_active).length,
      total_applications: apps.length,
      in_pipeline: apps.filter((a) => !['hired', 'rejected', 'withdrawn', 'offer_declined'].includes(a.pipeline_status)).length,
      offers_sent: apps.filter((a) => ['offer_sent', 'offer_accepted', 'hired', 'offer_declined'].includes(a.pipeline_status)).length,
      offers_accepted: apps.filter((a) => ['offer_accepted', 'hired'].includes(a.pipeline_status)).length,
      hired: apps.filter((a) => a.pipeline_status === 'hired').length,
      rejected: apps.filter((a) => a.pipeline_status === 'rejected').length,
    },
    onboarding: {
      in_progress: onbs.filter((o) => ['invited', 'submitted', 'changes_requested', 'verified'].includes(o.status)).length,
      awaiting_account: onbs.filter((o) => o.status === 'account_requested').length,
      completed: onbs.filter((o) => o.status === 'completed').length,
    },
    attendance: {
      today_present: attDash.counts.present,
      today_late: attDash.counts.late,
      today_remote: attDash.counts.remote,
      today_on_leave: attDash.counts.on_leave,
      today_absent: attDash.counts.absent,
      month_attendance_rate_pct: monthRate,
      month_overtime_hours: monthOvertime,
    },
    leave: {
      pending_requests: leaveReqs.filter((l) => l.status === 'pending').length,
      approved_days_ytd: Math.round(approvedDaysYtd * 10) / 10,
      by_type: [...leaveByType.entries()].map(([leave_type, days]) => ({ leave_type, days })),
    },
    payroll: {
      latest_run: latest
        ? {
            run_code: latest.run_code,
            period: `${latest.year}-${String(latest.month).padStart(2, '0')}`,
            status: latest.status,
            currency: latest.currency,
            employee_count: Number(latest.employee_count),
            total_gross: Number(latest.total_gross),
            total_deductions: Number(latest.total_deductions),
            total_employer_ssf: Number(latest.total_employer_ssf),
            total_net: Number(latest.total_net),
          }
        : null,
      ytd_net_disbursed: ytdPaidNet,
    },
    performance: {
      total_goals: goals.filter((g) => g.status !== 'cancelled').length,
      completed_goals: goals.filter((g) => g.status === 'completed').length,
      at_risk_goals: goals.filter((g) => g.status === 'at_risk').length,
      reviews_total: reviews.length,
      reviews_completed: reviews.filter((r) => r.status === 'completed').length,
      avg_final_rating: avgRating,
      active_pips: pips.filter((p) => p.status === 'active' || p.status === 'extended').length,
    },
  };
}
