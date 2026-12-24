/**
 * HRMS — HTTP routes (shared by the Edge Function, the dev middleware and the
 * in-process test transport).
 *
 * Public (no sign-in; the careers page and candidate links):
 *   GET  /public/jobs                      published, in-date openings
 *   POST /public/apply                     submit an application (+ CV, base64)
 *   GET  /public/offers/:token             offer for the candidate
 *   POST /public/offers/:token/respond     accept / decline
 *   GET  /public/onboarding/:token         the new hire's onboarding form
 *   POST /public/onboarding/:token         save personal / identity / bank details
 *   POST /public/onboarding/:token/documents   upload a document (base64)
 *   POST /public/onboarding/:token/submit  submit for HR review
 * Scheduled (x-cron-secret):
 *   POST /internal/run-scheduled           close expired jobs, finish intake, reminders, expire offers
 * Everything else requires a signed-in employee; permissions are checked in the modules.
 */
import type { HrContext } from './context.ts';
import { isHiringPanelEligible } from './policy.ts';
import * as analytics from './analytics.ts';
import * as attendance from './attendance.ts';
import * as comms from './communications.ts';
import * as cvScreening from './cvScreening.ts';
import * as decisions from './decisions.ts';
import * as employees from './employees.ts';
import * as intake from './intake.ts';
import * as interviews from './interviews.ts';
import * as jobs from './jobs.ts';
import * as leave from './leave.ts';
import * as offers from './offers.ts';
import * as onboarding from './onboarding.ts';
import * as workingTime from './workingTime.ts';
import * as overtime from './overtime.ts';
import * as payroll from './payroll.ts';
import * as salarySetup from './salarySetup.ts';
import * as salarySheet from './salarySheet.ts';
import * as performance from './performance.ts';
import * as recruitment from './recruitment.ts';
import { HrError } from './types.ts';

export interface RouteRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
}

export interface RouteResponse {
  status: number;
  body: unknown;
}

const ID = '([A-Za-z0-9_-]{1,64})';
const TEMPLATE_ID = '([A-Za-z0-9_:-]{1,80})';

export function isPublicPath(path: string): boolean {
  return path.startsWith('/public/');
}

export function isMutation(method: string): boolean {
  return !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
}

const ok = (body: unknown, status = 200): RouteResponse => ({ status, body });

export async function routePublic(ctx: HrContext, req: RouteRequest): Promise<RouteResponse> {
  const method = req.method.toUpperCase();
  const path = req.path.replace(/\/+$/, '') || '/';
  let m: RegExpExecArray | null;
  if (method === 'GET' && path === '/public/jobs') return ok(await jobs.listPublicJobs(ctx));
  if (method === 'POST' && path === '/public/apply') return ok(await intake.applyPublic(ctx, req.body), 201);
  if ((m = /^\/public\/offers\/([a-f0-9]{64})$/.exec(path)) && method === 'GET') return ok(await offers.publicGetOffer(ctx, m[1]));
  if ((m = /^\/public\/offers\/([a-f0-9]{64})\/respond$/.exec(path)) && method === 'POST') {
    const out = await offers.publicRespond(ctx, m[1], req.body);
    return out.status === 'expired'
      ? ok({ error: 'This offer has expired. Please contact our HR team.', code: 'OFFER_EXPIRED' }, 410)
      : ok(out);
  }
  if ((m = /^\/public\/onboarding\/([a-f0-9]{64})$/.exec(path))) {
    if (method === 'GET') return ok(await onboarding.publicGetOnboarding(ctx, m[1]));
    if (method === 'POST') return ok(await onboarding.publicSaveOnboarding(ctx, m[1], req.body));
  }
  if ((m = /^\/public\/onboarding\/([a-f0-9]{64})\/documents$/.exec(path)) && method === 'POST') {
    return ok(await onboarding.publicUploadDocument(ctx, m[1], req.body));
  }
  if ((m = /^\/public\/onboarding\/([a-f0-9]{64})\/submit$/.exec(path)) && method === 'POST') return ok(await onboarding.publicSubmit(ctx, m[1]));
  throw new HrError(404, 'NO_ROUTE', 'Unknown endpoint.');
}

export async function runScheduled(ctx: HrContext): Promise<Record<string, number>> {
  return {
    jobs_closed: await jobs.closeExpiredJobs(ctx),
    intake_processed: await intake.processPendingIntake(ctx),
    ats_screened: await cvScreening.processPendingCvScreening(ctx),
    reminders_sent: await interviews.sendDueReminders(ctx),
    offers_expired: await offers.expireOffers(ctx),
    accounts_linked: await onboarding.syncProvisionedAccounts(ctx),
    review_reminders_sent: await performance.sendPerformanceReminders(ctx),
    salary_setup_reminders_sent: await salarySetup.sendSalarySetupReminders(ctx),
  };
}

export async function routeHr(ctx: HrContext, req: RouteRequest): Promise<RouteResponse> {
  const method = req.method.toUpperCase();
  const path = req.path.replace(/\/+$/, '') || '/';
  const q = (k: string) => req.query.get(k) || undefined;
  const b = req.body;
  let m: RegExpExecArray | null;
  const match = (re: string) => (m = new RegExp(`^${re}$`).exec(path));

  // ---- me / people / dashboard --------------------------------------------
  if (method === 'GET' && path === '/me') {
    const roles = await ctx.roles();
    return ok({
      profile_id: ctx.actor.profile_id,
      email: ctx.actor.email,
      name: await ctx.actorName(),
      roles: roles.roles,
      can: {
        manage_recruitment: roles.isRecruiter,
        administer_hr: roles.isHrAdmin,
        final_approve: roles.isFinalApprover,
        finance: roles.isFinance,
        admin: roles.isAdmin,
      },
    });
  }
  if (method === 'GET' && path === '/people') {
    // Pickers (interviewers, hiring managers, department heads, payroll/performance): active staff, contact basics only.
    const roles = await ctx.roles();
    const myReports = ctx.actor.profile_id ? await employees.directReportIds(ctx, ctx.actor.profile_id) : [];
    const allowed = roles.isRecruiter || roles.isHrAdmin || roles.isFinance || roles.isFinalApprover || roles.isAdmin || myReports.length > 0;
    if (!allowed) throw new HrError(403, 'FORBIDDEN', 'You do not have permission to do this.');
    return ok(
      (await ctx.directory())
        .filter((p) => p.status === 'active')
        .filter((p) => roles.isRecruiter || roles.isHrAdmin || roles.isFinance || roles.isFinalApprover || roles.isAdmin || p.id === ctx.actor.profile_id || myReports.includes(p.id))
        .map((p) => ({
          id: p.id,
          full_name: p.full_name,
          email: p.email,
          department_code: p.department_code,
          job_title: p.job_title,
          org_role: p.org_role,
          // Team leads, HR and admins can interview and be hiring managers.
          hiring_panel: isHiringPanelEligible(p),
        }))
        .sort((a, b2) => a.full_name.localeCompare(b2.full_name)),
    );
  }
  if (method === 'GET' && path === '/dashboard') return ok(await recruitment.dashboard(ctx));
  if (method === 'GET' && path === '/approvals') return ok(await decisions.approvalQueues(ctx));

  // ---- organisation --------------------------------------------------------
  if (path === '/departments') {
    if (method === 'GET') return ok(await jobs.listDepartments(ctx));
    if (method === 'POST') return ok(await jobs.saveDepartment(ctx, null, b), 201);
  }
  if (method === 'PATCH' && match(`/departments/${ID}`)) return ok(await jobs.saveDepartment(ctx, m![1], b));
  if (path === '/designations') {
    if (method === 'GET') return ok(await jobs.listDesignations(ctx));
    if (method === 'POST') return ok(await jobs.saveDesignation(ctx, null, b), 201);
  }
  if (method === 'PATCH' && match(`/designations/${ID}`)) return ok(await jobs.saveDesignation(ctx, m![1], b));

  // ---- job openings --------------------------------------------------------
  if (path === '/jobs') {
    if (method === 'GET') return ok(await jobs.listJobs(ctx));
    if (method === 'POST') return ok(await jobs.saveJob(ctx, null, b), 201);
  }
  if (match(`/jobs/${ID}`)) {
    if (method === 'GET') return ok(await jobs.getJob(ctx, m![1]));
    if (method === 'PATCH') return ok(await jobs.saveJob(ctx, m![1], b));
  }
  if (method === 'POST' && match(`/jobs/${ID}/status`)) return ok(await jobs.setJobStatus(ctx, m![1], b));

  // ---- applications --------------------------------------------------------
  if (method === 'GET' && path === '/applications') {
    return ok(await recruitment.listApplications(ctx, { career_id: q('career_id'), status: q('status'), q: q('q') }));
  }
  if (method === 'GET' && match(`/applications/${ID}`)) return ok(await recruitment.getApplicationDetail(ctx, m![1]));
  if (method === 'GET' && match(`/applications/${ID}/cv`)) return ok(await recruitment.getCvLink(ctx, m![1]));
  if (method === 'POST' && match(`/applications/${ID}/ats-scan`)) {
    await cvScreening.manualScanCv(ctx, m![1]);
    return ok(await recruitment.getApplicationDetail(ctx, m![1]));
  }
  if (method === 'POST' && match(`/applications/${ID}/actions`)) return ok(await recruitment.runAction(ctx, m![1], b));
  if (method === 'POST' && match(`/applications/${ID}/hm-decision`)) return ok(await decisions.hiringManagerDecision(ctx, m![1], b));
  if (method === 'POST' && match(`/applications/${ID}/submit-approval`)) return ok(await decisions.submitForApproval(ctx, m![1], b));
  if (method === 'POST' && match(`/applications/${ID}/final-decision`)) return ok(await decisions.finalDecision(ctx, m![1], b));
  if (method === 'GET' && match(`/applications/${ID}/offer-defaults`)) return ok(await offers.offerDefaults(ctx, m![1]));
  if (method === 'POST' && match(`/applications/${ID}/offers`)) return ok(await offers.createOffer(ctx, m![1], b), 201);
  if (method === 'POST' && match(`/applications/${ID}/revise-offer`)) {
    await offers.reviseAfterDecline(ctx, m![1], b);
    return ok(await recruitment.getApplicationDetail(ctx, m![1]));
  }
  if (method === 'POST' && match(`/applications/${ID}/email/preview`)) return ok(await comms.previewEmail(ctx, m![1], b));
  if (method === 'POST' && match(`/applications/${ID}/email/send`)) return ok(await comms.sendCandidateEmail(ctx, m![1], b));

  // ---- interviews ----------------------------------------------------------
  if (path === '/interviews') {
    if (method === 'GET') return ok(await interviews.listInterviews(ctx, { from: q('from'), to: q('to'), mine: q('mine') === '1' }));
    if (method === 'POST') return ok(await interviews.scheduleInterview(ctx, b), 201);
  }
  if (method === 'POST' && match(`/interviews/${ID}/reschedule`)) return ok(await interviews.rescheduleInterview(ctx, m![1], b));
  if (method === 'POST' && match(`/interviews/${ID}/cancel`)) return ok(await interviews.cancelInterview(ctx, m![1], b));
  if (method === 'POST' && match(`/interviews/${ID}/complete`)) return ok(await interviews.completeInterview(ctx, m![1], b));
  if (method === 'POST' && match(`/interviews/${ID}/remind`)) return ok(await interviews.sendReminder(ctx, m![1]));
  if (method === 'POST' && match(`/interviews/${ID}/evaluations`)) return ok(await interviews.submitEvaluation(ctx, m![1], b), 201);

  // ---- offers --------------------------------------------------------------
  if (method === 'PATCH' && match(`/offers/${ID}`)) return ok(await offers.updateOffer(ctx, m![1], b));
  if (method === 'POST' && match(`/offers/${ID}/workflow`)) return ok(await offers.offerWorkflow(ctx, m![1], b));
  if (method === 'GET' && match(`/offers/${ID}/preview`)) return ok(await offers.previewOfferPdf(ctx, m![1]));
  if (method === 'GET' && match(`/offers/${ID}/document`)) return ok(await offers.getOfferDocument(ctx, m![1], q('which') === 'signed' ? 'signed' : 'offer'));
  if (method === 'POST' && match(`/offers/${ID}/signed`)) return ok(await offers.uploadSignedOffer(ctx, m![1], b));

  // ---- onboarding ----------------------------------------------------------
  if (method === 'GET' && match(`/applications/${ID}/onboarding-defaults`)) return ok(await onboarding.onboardingDefaults(ctx, m![1]));
  if (method === 'POST' && match(`/applications/${ID}/onboarding`)) return ok(await onboarding.startOnboarding(ctx, m![1], b), 201);
  if (method === 'GET' && path === '/onboarding') return ok(await onboarding.listOnboarding(ctx, { application_id: q('application_id'), status: q('status') }));
  if (match(`/onboarding/${ID}`)) {
    if (method === 'GET') return ok(await onboarding.getOnboarding(ctx, m![1]));
    if (method === 'PATCH') return ok(await onboarding.updateOnboarding(ctx, m![1], b));
  }
  if (method === 'POST' && match(`/onboarding/${ID}/resend`)) return ok(await onboarding.resendInvitation(ctx, m![1]));
  if (method === 'POST' && match(`/onboarding/${ID}/tasks`)) return ok(await onboarding.setTask(ctx, m![1], b));
  if (method === 'POST' && match(`/onboarding/${ID}/request-changes`)) return ok(await onboarding.requestChanges(ctx, m![1], b));
  if (method === 'POST' && match(`/onboarding/${ID}/verify`)) return ok(await onboarding.verifyOnboarding(ctx, m![1]));
  if (method === 'POST' && match(`/onboarding/${ID}/complete`)) return ok(await onboarding.completeOnboarding(ctx, m![1], b));
  if (method === 'POST' && match(`/onboarding/${ID}/cancel`)) return ok(await onboarding.cancelOnboarding(ctx, m![1], b));
  if (method === 'POST' && match(`/onboarding/${ID}/sensitive`)) return ok(await onboarding.revealSensitive(ctx, m![1], b));
  if (method === 'GET' && match(`/onboarding/${ID}/access-log`)) return ok(await onboarding.accessLog(ctx, m![1]));
  if (method === 'GET' && match(`/onboarding-documents/${ID}/link`)) return ok(await onboarding.documentLink(ctx, m![1]));
  if (method === 'POST' && match(`/onboarding-documents/${ID}/review`)) return ok(await onboarding.reviewDocument(ctx, m![1], b));
  if (path === '/document-requirements') {
    if (method === 'GET') return ok(await onboarding.listRequirements(ctx));
    if (method === 'POST') return ok(await onboarding.saveRequirement(ctx, null, b), 201);
  }
  if (method === 'PATCH' && match(`/document-requirements/${ID}`)) return ok(await onboarding.saveRequirement(ctx, m![1], b));

  // ---- templates / settings / grants / notifications -----------------------
  if (path === '/templates') {
    if (method === 'GET') return ok(await comms.listTemplates(ctx));
    if (method === 'POST') return ok(await comms.saveTemplate(ctx, null, b), 201);
  }
  if (method === 'PATCH' && match(`/templates/${TEMPLATE_ID}`)) return ok(await comms.saveTemplate(ctx, m![1], b));
  if (path === '/settings') {
    if (method === 'GET') return ok(await comms.getSettings(ctx));
    if (method === 'PUT') return ok(await comms.saveSettings(ctx, b));
  }
  if (path === '/grants') {
    if (method === 'GET') return ok(await comms.listGrants(ctx));
    if (method === 'POST') return ok(await comms.addGrant(ctx, b), 201);
  }
  if (method === 'DELETE' && match(`/grants/${ID}`)) {
    await comms.removeGrant(ctx, m![1]);
    return ok({ ok: true });
  }
  if (method === 'GET' && path === '/notifications') return ok(await comms.myNotifications(ctx));
  if (method === 'POST' && match(`/notifications/${ID}/read`)) {
    await comms.markNotificationRead(ctx, m![1]);
    return ok({ ok: true });
  }

  // ---- Phase 6: centralized employee directory & 11-tab profile ------------
  if (method === 'GET' && path === '/employees') {
    return ok(await employees.listEmployees(ctx, {
      q: q('q'),
      department_id: q('department_id'),
      status: q('status'),
      employment_type: q('employment_type'),
      sort: q('sort'),
      dir: q('dir'),
      page: q('page') ? Number(q('page')) : undefined,
      page_size: q('page_size') ? Number(q('page_size')) : undefined,
    }));
  }
  if (method === 'GET' && path === '/org-hierarchy') return ok(await employees.getOrgHierarchy(ctx));
  if (match(`/employees/${ID}`)) {
    if (method === 'GET') return ok(await employees.getEmployeeProfile(ctx, m![1]));
    if (method === 'PATCH') return ok(await employees.updateEmployeeRecord(ctx, m![1], b));
  }
  if (method === 'POST' && match(`/employees/${ID}/sensitive/reveal`)) return ok(await employees.revealEmployeeSensitive(ctx, m![1], b));
  if (method === 'PUT' && match(`/employees/${ID}/sensitive`)) return ok(await employees.updateEmployeeSensitive(ctx, m![1], b));
  if (method === 'POST' && match(`/employees/${ID}/documents`)) return ok(await employees.uploadEmployeeDocument(ctx, m![1], b), 201);
  if (method === 'GET' && match(`/employee-documents/${ID}/link`)) return ok(await employees.getEmployeeDocumentLink(ctx, m![1]));
  if (method === 'POST' && match(`/employees/${ID}/trainings`)) return ok(await employees.saveEmployeeTraining(ctx, m![1], null, b), 201);
  if (method === 'PATCH' && match(`/employees/${ID}/trainings/${ID}`)) return ok(await employees.saveEmployeeTraining(ctx, m![1], m![2], b));
  if (method === 'DELETE' && match(`/employees/${ID}/trainings/${ID}`)) {
    await employees.deleteEmployeeTraining(ctx, m![1], m![2]);
    return ok({ ok: true });
  }

  // ---- Phase 7a: portal attendance, corrections, holidays & settings -------
  if (path === '/attendance/settings') {
    if (method === 'GET') return ok(await attendance.getAttendanceSettings(ctx));
    if (method === 'PUT') return ok(await attendance.saveAttendanceSettings(ctx, b));
  }
  if (path === '/attendance/working-time') {
    if (method === 'GET') return ok(await workingTime.getWorkingTime(ctx, q('department')));
    if (method === 'PUT') return ok(await workingTime.saveWorkingTime(ctx, b));
  }
  if (path === '/holidays') {
    if (method === 'GET') return ok(await attendance.listHolidays(ctx, q('year') ? Number(q('year')) : undefined));
    if (method === 'POST') return ok(await attendance.saveHoliday(ctx, b), 201);
  }
  if (method === 'DELETE' && match(`/holidays/${ID}`)) {
    await attendance.deleteHoliday(ctx, m![1]);
    return ok({ ok: true });
  }
  if (method === 'POST' && path === '/attendance/check-in') return ok(await attendance.checkIn(ctx, b), 201);
  if (method === 'POST' && path === '/attendance/check-out') return ok(await attendance.checkOut(ctx, b));
  if (method === 'GET' && path === '/attendance/dashboard') return ok(await attendance.attendanceDashboard(ctx, q('date')));
  if (method === 'GET' && path === '/attendance/records') {
    return ok(await attendance.listAttendanceRecords(ctx, { profile_id: q('profile_id'), from: q('from'), to: q('to'), mine: q('mine') === '1' }));
  }
  if (method === 'GET' && path === '/attendance/summary') {
    const today = ctx.today();
    const yr = q('year') ? Number(q('year')) : Number(today.slice(0, 4));
    const mo = q('month') ? Number(q('month')) : Number(today.slice(5, 7));
    return ok(await attendance.visibleMonthlySummary(ctx, yr, mo, q('profile_id')));
  }
  if (method === 'POST' && path === '/attendance/manual') return ok(await attendance.manualAttendanceEntry(ctx, b), 201);
  if (path === '/attendance/corrections') {
    if (method === 'GET') return ok(await attendance.listCorrections(ctx, { status: q('status'), mine: q('mine') === '1' }));
    if (method === 'POST') return ok(await attendance.submitCorrection(ctx, b), 201);
  }
  if (method === 'POST' && match(`/attendance/corrections/${ID}/decide`)) return ok(await attendance.decideCorrection(ctx, m![1], b));
  if (method === 'GET' && path === '/attendance/audit') return ok(await attendance.listAttendanceAudit(ctx, q('profile_id')));

  // ---- overtime stipend requests -------------------------------------------
  if (method === 'GET' && path === '/overtime/preview') return ok(await overtime.previewOvertime(ctx, q('month')));
  if (path === '/overtime/requests') {
    if (method === 'GET') return ok(await overtime.listOvertimeRequests(ctx, { mine: q('mine') === '1' }));
    if (method === 'POST') return ok(await overtime.requestOvertime(ctx, b), 201);
  }
  if (method === 'POST' && match(`/overtime/requests/${ID}/decide`)) return ok(await overtime.decideOvertime(ctx, m![1], b));

  // ---- Phase 7b: leave management (on existing leave_* tables) -------------
  if (path === '/leave/types') {
    if (method === 'GET') return ok(await leave.ensureLeaveTypes(ctx));
    if (method === 'POST') return ok(await leave.saveLeaveType(ctx, null, b), 201);
  }
  if (method === 'PATCH' && match(`/leave/types/${ID}`)) return ok(await leave.saveLeaveType(ctx, m![1], b));
  if (path === '/leave/balances') {
    if (method === 'GET') return ok(await leave.listLeaveBalances(ctx, { year: q('year') ? Number(q('year')) : undefined, profile_id: q('profile_id'), mine: q('mine') === '1' }));
    if (method === 'PUT') return ok(await leave.updateLeaveBalance(ctx, b));
  }
  if (path === '/leave/requests') {
    if (method === 'GET') return ok(await leave.listLeaveRequests(ctx, { status: q('status'), mine: q('mine') === '1', profile_id: q('profile_id'), year: q('year') ? Number(q('year')) : undefined }));
    if (method === 'POST') return ok(await leave.applyLeave(ctx, b), 201);
  }
  if (method === 'POST' && match(`/leave/requests/${ID}/decide`)) return ok(await leave.decideLeave(ctx, m![1], b));
  if (method === 'POST' && match(`/leave/requests/${ID}/cancel`)) return ok(await leave.cancelLeave(ctx, m![1]));
  if (method === 'GET' && match(`/leave/requests/${ID}/document`)) return ok(await leave.getLeaveDocumentLink(ctx, m![1]));

  // ---- Phase 8: salary structures & monthly Nepal SSF payroll --------------
  if (path === '/payroll/config') {
    if (method === 'GET') return ok(await payroll.getPayrollConfig(ctx));
    if (method === 'PUT') return ok(await payroll.savePayrollConfig(ctx, b));
  }
  if (method === 'GET' && path === '/payroll/salaries') return ok(await payroll.listSalaryStructures(ctx, q('profile_id')));
  if (method === 'POST' && match(`/payroll/salaries/${ID}`)) return ok(await payroll.saveSalaryStructure(ctx, m![1], b), 201);
  if (method === 'GET' && path === '/payroll/salary-setup') return ok(await salarySetup.listSalarySetup(ctx));
  if (method === 'GET' && path === '/payroll/salary-sheet') return ok(await salarySheet.getSalarySheet(ctx, { year: q('year'), month: q('month') }));
  if (method === 'POST' && path === '/payroll/salary-sheet/pay') return ok(await salarySheet.paySalaries(ctx, b));
  if (method === 'POST' && path === '/payroll/salary-sheet/adjust') return ok(await salarySheet.adjustSalary(ctx, b));
  if (method === 'POST' && path === '/payroll/salary-sheet/hold') return ok(await salarySheet.holdSalary(ctx, b));
  if (method === 'POST' && path === '/payroll/salary-sheet/bank-details') return ok(await salarySheet.getSheetBankDetails(ctx, b));
  if (path === '/payroll/runs') {
    if (method === 'GET') return ok(await payroll.listPayrollRuns(ctx));
    if (method === 'POST') return ok(await payroll.generatePayrollRun(ctx, b), 201);
  }
  if (method === 'GET' && match(`/payroll/runs/${ID}`)) return ok(await payroll.getPayrollRun(ctx, m![1]));
  if (method === 'POST' && match(`/payroll/runs/${ID}/workflow`)) return ok(await payroll.advancePayrollRun(ctx, m![1], b));
  if (method === 'POST' && match(`/payroll/runs/${ID}/bank-details`)) return ok(await payroll.getRunBankDetails(ctx, m![1]));
  if (method === 'POST' && match(`/payroll/runs/${ID}/ssf-deposit`)) return ok(await payroll.recordSsfDeposit(ctx, m![1], b));
  if (method === 'POST' && match(`/payroll/payslips/${ID}/payment`)) return ok(await payroll.updatePayslipPayment(ctx, m![1], b));
  if (method === 'PATCH' && match(`/payroll/payslips/${ID}`)) return ok(await payroll.adjustPayslip(ctx, m![1], b));
  if (method === 'GET' && path === '/payroll/my-payslips') return ok(await payroll.listMyPayslips(ctx));
  if (method === 'GET' && match(`/payroll/payslips/${ID}/pdf`)) return ok(await payroll.getPayslipPdf(ctx, m![1]));

  // ---- Phase 9: performance management (goals, cycles, reviews, PIPs) ------
  if (path === '/performance/goals') {
    if (method === 'GET') return ok(await performance.listGoals(ctx, { profile_id: q('profile_id'), org_department_id: q('org_department_id'), mine: q('mine') === '1', status: q('status') }));
    if (method === 'POST') return ok(await performance.createGoal(ctx, b), 201);
  }
  if (method === 'PATCH' && match(`/performance/goals/${ID}`)) return ok(await performance.updateGoal(ctx, m![1], b));
  if (path === '/performance/cycles') {
    if (method === 'GET') return ok(await performance.listReviewCycles(ctx));
    if (method === 'POST') return ok(await performance.createReviewCycle(ctx, b), 201);
  }
  if (method === 'POST' && match(`/performance/cycles/${ID}/status`)) return ok(await performance.setReviewCycleStatus(ctx, m![1], b));
  if (method === 'GET' && path === '/performance/reviews') {
    return ok(await performance.listPerformanceReviews(ctx, { cycle_id: q('cycle_id'), mine: q('mine') === '1', status: q('status'), profile_id: q('profile_id') }));
  }
  if (method === 'POST' && match(`/performance/reviews/${ID}/act`)) return ok(await performance.actOnReview(ctx, m![1], b));
  if (path === '/performance/pips') {
    if (method === 'GET') return ok(await performance.listPips(ctx, { profile_id: q('profile_id'), mine: q('mine') === '1' }));
    if (method === 'POST') return ok(await performance.createPip(ctx, b), 201);
  }
  if (method === 'PATCH' && match(`/performance/pips/${ID}`)) return ok(await performance.updatePip(ctx, m![1], b));

  // ---- Phase 10: enterprise HR analytics -----------------------------------
  if (method === 'GET' && path === '/analytics') return ok(await analytics.getHrAnalytics(ctx));

  throw new HrError(404, 'NO_ROUTE', 'Unknown endpoint.');
}

export function hrErrorResponse(err: unknown): RouteResponse {
  if (err instanceof HrError) {
    return { status: err.status, body: { error: err.message, code: err.code, ...(err.details ? { details: err.details } : {}) } };
  }
  const e = err as { status?: unknown; code?: unknown; message?: unknown; name?: unknown };
  // Identity errors from the shared identity module carry status/code too.
  if (typeof e?.status === 'number' && typeof e?.code === 'string' && e.status >= 400 && e.status < 500) {
    return { status: e.status, body: { error: String(e.message ?? 'Request failed.'), code: e.code } };
  }
  console.error('[hrms] unexpected error', err);
  return { status: 500, body: { error: 'Something went wrong. Try again.', code: 'INTERNAL' } };
}
