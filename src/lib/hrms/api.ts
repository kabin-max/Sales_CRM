/**
 * HRMS — typed API used by the pages. One function per server route.
 */
import { hrRequest } from './client';
import type {
  Candidate,
  Compensation,
  Designation,
  EmailMessage,
  EmailTemplate,
  Evaluation,
  HrSettings,
  Interview,
  JobOpening,
  Notification,
  Offer,
  OfferDetails,
  Onboarding,
  OnboardingDocument,
  OnboardingPersonal,
  OnboardingStatus,
  DocumentRequirement,
  SensitiveField,
  OrgDepartment,
  PipelineStatus,
  RoleGrant,
} from '../../../supabase/functions/_shared/hrms/types.ts';
import type { ApplicationDetail, ApplicationSummary, RecruitmentDashboard } from '../../../supabase/functions/_shared/hrms/recruitment.ts';
import type { InterviewListItem } from '../../../supabase/functions/_shared/hrms/interviews.ts';
import type { ApprovalQueues } from '../../../supabase/functions/_shared/hrms/decisions.ts';
import type { PublicJob } from '../../../supabase/functions/_shared/hrms/jobs.ts';
import type { ApplyResult } from '../../../supabase/functions/_shared/hrms/intake.ts';
import type { CandidateOfferView } from '../../../supabase/functions/_shared/hrms/offers.ts';
import type { EmployeeDirectoryResponse, EmployeeListItem, EmployeeProfileDetail, OrgTreeNode } from '../../../supabase/functions/_shared/hrms/employees.ts';
import type { AttendanceDashboard, MonthlyAttendanceSummaryRow } from '../../../supabase/functions/_shared/hrms/attendance.ts';
import type { LeaveBalanceView, LeaveRequestView } from '../../../supabase/functions/_shared/hrms/leave.ts';
import type { OvertimePreview, OvertimeRequestView } from '../../../supabase/functions/_shared/hrms/overtime.ts';
import type { WorkingTimeView } from '../../../supabase/functions/_shared/hrms/workingTime.ts';
import type { PayrollRunDetail, BankDetail, SalaryStructureView } from '../../../supabase/functions/_shared/hrms/payroll.ts';
import type { SalarySetupRow } from '../../../supabase/functions/_shared/hrms/salarySetup.ts';
import type { SalarySheet, SalarySheetRow } from '../../../supabase/functions/_shared/hrms/salarySheet.ts';
import type { GoalView, PerformanceReviewView, PipView } from '../../../supabase/functions/_shared/hrms/performance.ts';
import type { HrAnalyticsSummary } from '../../../supabase/functions/_shared/hrms/analytics.ts';
import type {
  AttendanceAuditLog,
  AttendanceCorrection,
  AttendanceRecord,
  AttendanceSettings,
  EmployeeDocument,
  EmployeeTraining,
  Goal,
  HrLeaveBalance,
  HrLeaveType,
  PayrollConfig,
  PayrollRun,
  Payslip,
  PerformanceReview,
  Pip,
  PublicHoliday,
  ReviewCycle,
  SalaryStructure,
} from '../../../supabase/functions/_shared/hrms/types.ts';

export * from '../../../supabase/functions/_shared/hrms/types.ts';
export type {
  ApplicationDetail,
  ApplicationSummary,
  RecruitmentDashboard,
  InterviewListItem,
  ApprovalQueues,
  PublicJob,
  ApplyResult,
  CandidateOfferView,
  EmployeeDirectoryResponse,
  EmployeeListItem,
  EmployeeProfileDetail,
  OrgTreeNode,
  AttendanceDashboard,
  MonthlyAttendanceSummaryRow,
  LeaveBalanceView,
  LeaveRequestView,
  OvertimePreview,
  WorkingTimeView,
  OvertimeRequestView,
  PayrollRunDetail,
  BankDetail,
  SalaryStructureView,
  SalarySetupRow,
  SalarySheet,
  SalarySheetRow,
  GoalView,
  PerformanceReviewView,
  PipView,
  HrAnalyticsSummary,
};
export { HrClientError, HRMS_UPDATED_EVENT, fileToUpload, base64ToBlobUrl, hrTransport } from './client';
export { TRANSITIONS, CLOSED_STATUSES } from '../../../supabase/functions/_shared/hrms/pipeline.ts';
export { TEMPLATE_VARIABLES } from '../../../supabase/functions/_shared/hrms/templates.ts';

export interface OnboardingSummary {
  id: string;
  onboarding_code: string;
  application_id: string;
  full_name: string;
  job_title: string | null;
  joining_date: string | null;
  status: OnboardingStatus;
  documents_pending: number;
  documents_verified: number;
  tasks_done: number;
  tasks_total: number;
  profile_id: string | null;
  created_at: string;
}

export interface OnboardingDetail {
  onboarding: Omit<Onboarding, 'token_hash'>;
  application: { id: string; application_code: string | null; pipeline_status: PipelineStatus };
  requirements: DocumentRequirement[];
  documents: Array<Omit<OnboardingDocument, 'file_path'> & { sensitive: boolean }>;
  sensitive: Record<SensitiveField, string | null>;
  sensitive_provided: boolean;
  missing_for_verification: string[];
  email_request: { id: string; status: string; provisioned_email: string | null; rejection_reason: string | null } | null;
  can: { reveal_sensitive: boolean; view_sensitive_documents: boolean; cancel: boolean };
  people: Record<string, string>;
}

export interface OnboardingDefaults {
  joining_date: string | null;
  job_title: string | null;
  employment_type: string | null;
  org_department_id: string | null;
  designation_id: string | null;
  workspace_department_code: string | null;
  manager_id: string | null;
  requested_company_email: string | null;
}

export interface PublicOnboarding {
  company_name: string;
  full_name: string;
  job_title: string | null;
  joining_date: string | null;
  status: OnboardingStatus;
  editable: boolean;
  changes_note: string | null;
  personal: OnboardingPersonal | null;
  sensitive_on_file: Record<SensitiveField, boolean>;
  requirements: Array<{
    doc_type: string;
    label: string;
    description: string | null;
    required: boolean;
    uploaded: { file_name: string; status: 'pending' | 'verified' | 'rejected'; review_note: string | null; uploaded_at: string } | null;
  }>;
  missing: string[];
}

export interface HrMe {
  profile_id: string | null;
  email: string;
  name: string;
  roles: string[];
  can: { manage_recruitment: boolean; administer_hr: boolean; final_approve: boolean; finance: boolean; admin: boolean };
}

export interface Person {
  id: string;
  full_name: string;
  email: string;
  department_code: string;
  job_title: string | null;
  org_role?: string;
  /** Team lead, HR or admin: can interview and be a hiring manager. */
  hiring_panel?: boolean;
}

export interface Upload {
  name: string;
  type: string;
  data: string;
}

type Offerish = Omit<Offer, 'response_token_hash'>;

export const hrApi = {
  me: () => hrRequest<HrMe>('GET', '/me'),
  people: () => hrRequest<Person[]>('GET', '/people'),
  dashboard: () => hrRequest<RecruitmentDashboard>('GET', '/dashboard'),
  approvals: () => hrRequest<ApprovalQueues>('GET', '/approvals'),

  departments: () => hrRequest<OrgDepartment[]>('GET', '/departments'),
  saveDepartment: (id: string | null, body: Partial<OrgDepartment>) =>
    id ? hrRequest<OrgDepartment>('PATCH', `/departments/${id}`, body) : hrRequest<OrgDepartment>('POST', '/departments', body),
  designations: () => hrRequest<Designation[]>('GET', '/designations'),
  saveDesignation: (id: string | null, body: Partial<Designation>) =>
    id ? hrRequest<Designation>('PATCH', `/designations/${id}`, body) : hrRequest<Designation>('POST', '/designations', body),

  jobs: () => hrRequest<JobOpening[]>('GET', '/jobs'),
  job: (id: string) => hrRequest<JobOpening>('GET', `/jobs/${id}`),
  saveJob: (id: string | null, body: Record<string, unknown>) =>
    id ? hrRequest<JobOpening>('PATCH', `/jobs/${id}`, body) : hrRequest<JobOpening>('POST', '/jobs', body),
  jobStatus: (id: string, action: 'publish' | 'unpublish' | 'close' | 'reopen' | 'archive') =>
    hrRequest<JobOpening>('POST', `/jobs/${id}/status`, { action }),

  applications: (q: { career_id?: string; status?: PipelineStatus | ''; q?: string } = {}) =>
    hrRequest<ApplicationSummary[]>('GET', '/applications', undefined, { career_id: q.career_id, status: q.status || undefined, q: q.q }),
  application: (id: string) => hrRequest<ApplicationDetail>('GET', `/applications/${id}`),
  cvLink: (id: string) => hrRequest<{ url: string; file_name: string | null; expires_in: number | null }>('GET', `/applications/${id}/cv`),
  scanCv: (id: string) => hrRequest<ApplicationDetail>('POST', `/applications/${id}/ats-scan`, {}),
  action: (id: string, body: Record<string, unknown>) => hrRequest<ApplicationDetail>('POST', `/applications/${id}/actions`, body),
  hmDecision: (id: string, body: { decision: string; justification: string; proposed_compensation?: Compensation | null }) =>
    hrRequest<ApplicationDetail>('POST', `/applications/${id}/hm-decision`, body),
  submitForApproval: (id: string, body: { justification: string; proposed_compensation: Compensation }) =>
    hrRequest<ApplicationDetail>('POST', `/applications/${id}/submit-approval`, body),
  finalDecision: (id: string, body: { decision: 'approve' | 'reject' | 'request_evaluation'; comments: string }) =>
    hrRequest<ApplicationDetail>('POST', `/applications/${id}/final-decision`, body),
  offerDefaults: (id: string) => hrRequest<Partial<OfferDetails>>('GET', `/applications/${id}/offer-defaults`),
  createOffer: (id: string, body: Record<string, unknown>) => hrRequest<Offerish>('POST', `/applications/${id}/offers`, body),
  reviseOffer: (id: string, reason: string) => hrRequest<ApplicationDetail>('POST', `/applications/${id}/revise-offer`, { reason }),
  previewEmail: (id: string, body: { template_key: string; template_id?: string | null; context?: Record<string, string>; subject?: string; body?: string }) =>
    hrRequest<{ subject: string; text: string; html: string; missing: string[]; to: string; template_subject: string; template_body: string }>(
      'POST',
      `/applications/${id}/email/preview`,
      body,
    ),
  sendEmail: (id: string, body: { template_key: string; template_id?: string | null; subject?: string; body?: string }) =>
    hrRequest<EmailMessage>('POST', `/applications/${id}/email/send`, body),

  interviews: (q: { from?: string; to?: string; mine?: boolean } = {}) =>
    hrRequest<InterviewListItem[]>('GET', '/interviews', undefined, { from: q.from, to: q.to, mine: q.mine ? '1' : undefined }),
  schedule: (body: Record<string, unknown>) => hrRequest<Interview>('POST', '/interviews', body),
  reschedule: (id: string, body: Record<string, unknown>) => hrRequest<Interview>('POST', `/interviews/${id}/reschedule`, body),
  cancelInterview: (id: string, body: { reason: string; notify_candidate: boolean }) => hrRequest<Interview>('POST', `/interviews/${id}/cancel`, body),
  completeInterview: (id: string, body: { outcome: 'completed' | 'no_show'; note?: string }) => hrRequest<Interview>('POST', `/interviews/${id}/complete`, body),
  remind: (id: string) => hrRequest<Interview>('POST', `/interviews/${id}/remind`, {}),
  evaluate: (interviewId: string, body: Record<string, unknown>) => hrRequest<Evaluation>('POST', `/interviews/${interviewId}/evaluations`, body),

  updateOffer: (id: string, body: Record<string, unknown>) => hrRequest<Offerish>('PATCH', `/offers/${id}`, body),
  offerWorkflow: (id: string, body: Record<string, unknown>) => hrRequest<Offerish>('POST', `/offers/${id}/workflow`, body),
  offerPreview: (id: string) => hrRequest<{ file_name: string; data: string }>('GET', `/offers/${id}/preview`),
  offerDocument: (id: string, which: 'offer' | 'signed') => hrRequest<{ url: string }>('GET', `/offers/${id}/document`, undefined, { which }),
  uploadSignedOffer: (id: string, file: Upload) => hrRequest<Offerish>('POST', `/offers/${id}/signed`, { file }),

  templates: () => hrRequest<Array<EmailTemplate & { is_default: boolean }>>('GET', '/templates'),
  saveTemplate: (id: string | null, body: Partial<EmailTemplate>) =>
    id ? hrRequest<EmailTemplate>('PATCH', `/templates/${id}`, body) : hrRequest<EmailTemplate>('POST', '/templates', body),
  settings: () => hrRequest<HrSettings>('GET', '/settings'),
  saveSettings: (body: HrSettings) => hrRequest<HrSettings>('PUT', '/settings', body),
  grants: () => hrRequest<RoleGrant[]>('GET', '/grants'),
  addGrant: (body: { profile_id: string; role: string }) => hrRequest<RoleGrant>('POST', '/grants', body),
  removeGrant: (id: string) => hrRequest<{ ok: true }>('DELETE', `/grants/${id}`),
  notifications: () => hrRequest<Notification[]>('GET', '/notifications'),
  readNotification: (id: string) => hrRequest<{ ok: true }>('POST', `/notifications/${id}/read`, {}),

  // onboarding
  onboardingDefaults: (appId: string) => hrRequest<OnboardingDefaults>('GET', `/applications/${appId}/onboarding-defaults`),
  startOnboarding: (appId: string, body: object) => hrRequest<Omit<Onboarding, 'token_hash'>>('POST', `/applications/${appId}/onboarding`, body),
  onboardingList: (q: { application_id?: string; status?: string } = {}) => hrRequest<OnboardingSummary[]>('GET', '/onboarding', undefined, q),
  onboarding: (id: string) => hrRequest<OnboardingDetail>('GET', `/onboarding/${id}`),
  updateOnboarding: (id: string, body: Record<string, unknown>) => hrRequest<Omit<Onboarding, 'token_hash'>>('PATCH', `/onboarding/${id}`, body),
  onboardingAction: (id: string, action: 'resend' | 'verify' | 'complete' | 'request-changes' | 'cancel' | 'tasks', body: Record<string, unknown> = {}) =>
    hrRequest<Omit<Onboarding, 'token_hash'>>('POST', `/onboarding/${id}/${action}`, body),
  revealSensitive: (id: string, purpose: string) => hrRequest<Record<SensitiveField, string | null>>('POST', `/onboarding/${id}/sensitive`, { purpose }),
  sensitiveAccessLog: (id: string) =>
    hrRequest<Array<{ id: string; subject: string; accessed_by_email: string; purpose: string; created_at: string }>>('GET', `/onboarding/${id}/access-log`),
  onboardingDocumentLink: (docId: string) => hrRequest<{ url: string; file_name: string }>('GET', `/onboarding-documents/${docId}/link`),
  reviewOnboardingDocument: (docId: string, body: { decision: 'verified' | 'rejected'; note?: string }) => hrRequest<unknown>('POST', `/onboarding-documents/${docId}/review`, body),
  documentRequirements: () => hrRequest<DocumentRequirement[]>('GET', '/document-requirements'),
  saveDocumentRequirement: (id: string | null, body: Partial<DocumentRequirement>) =>
    id ? hrRequest<DocumentRequirement>('PATCH', `/document-requirements/${id}`, body) : hrRequest<DocumentRequirement>('POST', '/document-requirements', body),

  // public (careers page, candidate links)
  publicJobs: () => hrRequest<PublicJob[]>('GET', '/public/jobs'),
  apply: (body: Record<string, unknown>) => hrRequest<ApplyResult>('POST', '/public/apply', body),
  publicOffer: (token: string) => hrRequest<CandidateOfferView & { pdf: string }>('GET', `/public/offers/${token}`),
  respondOffer: (token: string, body: { response: 'accepted' | 'declined'; full_name: string; note?: string }) =>
    hrRequest<{ status: string }>('POST', `/public/offers/${token}/respond`, body),
  publicOnboarding: (token: string) => hrRequest<PublicOnboarding>('GET', `/public/onboarding/${token}`),
  savePublicOnboarding: (token: string, body: Record<string, unknown>) => hrRequest<PublicOnboarding>('POST', `/public/onboarding/${token}`, body),
  uploadOnboardingDocument: (token: string, docType: string, file: Upload) =>
    hrRequest<PublicOnboarding>('POST', `/public/onboarding/${token}/documents`, { doc_type: docType, file }),
  submitOnboarding: (token: string) => hrRequest<PublicOnboarding>('POST', `/public/onboarding/${token}/submit`, {}),

  // Phase 6: centralized employee directory & 11-tab profile
  employees: (q: { q?: string; department_id?: string; status?: string; employment_type?: string; sort?: string; dir?: string; page?: number; page_size?: number } = {}) =>
    hrRequest<EmployeeDirectoryResponse>('GET', '/employees', undefined, {
      q: q.q,
      department_id: q.department_id,
      status: q.status,
      employment_type: q.employment_type,
      sort: q.sort,
      dir: q.dir,
      page: q.page ? String(q.page) : undefined,
      page_size: q.page_size ? String(q.page_size) : undefined,
    }),
  orgHierarchy: () => hrRequest<{ roots: OrgTreeNode[]; total_active: number }>('GET', '/org-hierarchy'),
  employee: (profileId: string) => hrRequest<EmployeeProfileDetail>('GET', `/employees/${profileId}`),
  updateEmployee: (profileId: string, body: Record<string, unknown>) => hrRequest<EmployeeProfileDetail>('PATCH', `/employees/${profileId}`, body),
  revealEmployeeSensitive: (profileId: string, purpose: string) =>
    hrRequest<Record<SensitiveField, string | null>>('POST', `/employees/${profileId}/sensitive/reveal`, { purpose }),
  updateEmployeeSensitive: (profileId: string, body: Record<string, unknown>) =>
    hrRequest<Record<SensitiveField, string | null>>('PUT', `/employees/${profileId}/sensitive`, body),
  uploadEmployeeDocument: (profileId: string, body: { title: string; doc_type?: string; sensitive?: boolean; notes?: string; file: Upload }) =>
    hrRequest<Omit<EmployeeDocument, 'file_path'>>('POST', `/employees/${profileId}/documents`, body),
  employeeDocumentLink: (docId: string) => hrRequest<{ url: string; file_name: string }>('GET', `/employee-documents/${docId}/link`),
  saveEmployeeTraining: (profileId: string, trainingId: string | null, body: Record<string, unknown>) =>
    trainingId
      ? hrRequest<EmployeeTraining>('PATCH', `/employees/${profileId}/trainings/${trainingId}`, body)
      : hrRequest<EmployeeTraining>('POST', `/employees/${profileId}/trainings`, body),
  deleteEmployeeTraining: (profileId: string, trainingId: string) =>
    hrRequest<{ ok: true }>('DELETE', `/employees/${profileId}/trainings/${trainingId}`),

  // Phase 7a: attendance
  attendanceSettings: () => hrRequest<AttendanceSettings>('GET', '/attendance/settings'),
  saveAttendanceSettings: (body: Record<string, unknown>) => hrRequest<AttendanceSettings>('PUT', '/attendance/settings', body),
  workingTime: (department?: string) => hrRequest<WorkingTimeView>('GET', '/attendance/working-time', undefined, { department }),
  saveWorkingTime: (body: { department_code: string; work_start_time: string; work_end_time: string; stipend_after_hours: number }) =>
    hrRequest<WorkingTimeView>('PUT', '/attendance/working-time', body),
  holidays: (year?: number) => hrRequest<PublicHoliday[]>('GET', '/holidays', undefined, year ? { year: String(year) } : undefined),
  saveHoliday: (body: Record<string, unknown>) => hrRequest<PublicHoliday>('POST', '/holidays', body),
  deleteHoliday: (id: string) => hrRequest<{ ok: true }>('DELETE', `/holidays/${id}`),
  checkIn: (body: { work_mode?: string; notes?: string } = {}) => hrRequest<AttendanceRecord>('POST', '/attendance/check-in', body),
  checkOut: (body: { notes?: string } = {}) => hrRequest<AttendanceRecord>('POST', '/attendance/check-out', body),
  attendanceDashboard: (date?: string) => hrRequest<AttendanceDashboard>('GET', '/attendance/dashboard', undefined, date ? { date } : undefined),
  attendanceRecords: (q: { profile_id?: string; from?: string; to?: string; mine?: boolean } = {}) =>
    hrRequest<{ records: AttendanceRecord[]; today: AttendanceRecord | null; open_shift: AttendanceRecord | null; settings: AttendanceSettings }>('GET', '/attendance/records', undefined, {
      profile_id: q.profile_id,
      from: q.from,
      to: q.to,
      mine: q.mine ? '1' : undefined,
    }),
  attendanceSummary: (year: number, month: number, profileId?: string) =>
    hrRequest<{ year: number; month: number; period_start: string; period_end: string; working_days: number; rows: MonthlyAttendanceSummaryRow[] }>(
      'GET',
      '/attendance/summary',
      undefined,
      { year: String(year), month: String(month), profile_id: profileId },
    ),
  manualAttendance: (body: Record<string, unknown>) => hrRequest<AttendanceRecord>('POST', '/attendance/manual', body),
  attendanceCorrections: (q: { status?: string; mine?: boolean } = {}) =>
    hrRequest<Array<AttendanceCorrection & { employee_name: string; manager_name: string | null }>>('GET', '/attendance/corrections', undefined, {
      status: q.status,
      mine: q.mine ? '1' : undefined,
    }),
  submitCorrection: (body: Record<string, unknown>) => hrRequest<AttendanceCorrection>('POST', '/attendance/corrections', body),
  decideCorrection: (id: string, body: { decision: 'approve' | 'reject'; note?: string }) =>
    hrRequest<AttendanceCorrection>('POST', `/attendance/corrections/${id}/decide`, body),
  attendanceAudit: (profileId?: string) =>
    hrRequest<AttendanceAuditLog[]>('GET', '/attendance/audit', undefined, profileId ? { profile_id: profileId } : undefined),

  // Overtime stipend requests
  overtimePreview: (month: string) => hrRequest<OvertimePreview>('GET', '/overtime/preview', undefined, { month }),
  overtimeRequests: (q: { mine?: boolean } = {}) =>
    hrRequest<OvertimeRequestView[]>('GET', '/overtime/requests', undefined, { mine: q.mine ? '1' : undefined }),
  requestOvertime: (body: { month: string; note?: string }) => hrRequest<OvertimeRequestView>('POST', '/overtime/requests', body),
  decideOvertime: (id: string, body: { decision: 'approve' | 'reject'; note?: string }) =>
    hrRequest<{ id: string; status: OvertimeRequestView['status'] }>('POST', `/overtime/requests/${id}/decide`, body),

  // Phase 7b: leave
  leaveTypes: () => hrRequest<HrLeaveType[]>('GET', '/leave/types'),
  saveLeaveType: (id: string | null, body: Record<string, unknown>) =>
    id ? hrRequest<HrLeaveType>('PATCH', `/leave/types/${id}`, body) : hrRequest<HrLeaveType>('POST', '/leave/types', body),
  leaveBalances: (q: { year?: number; profile_id?: string; mine?: boolean } = {}) =>
    hrRequest<LeaveBalanceView[]>('GET', '/leave/balances', undefined, {
      year: q.year ? String(q.year) : undefined,
      profile_id: q.profile_id,
      mine: q.mine ? '1' : undefined,
    }),
  updateLeaveBalance: (body: { user_id: string; leave_type_id: string; year: number; allotted_days: number; carried_forward?: number }) =>
    hrRequest<HrLeaveBalance>('PUT', '/leave/balances', body),
  leaveRequests: (q: { status?: string; mine?: boolean; profile_id?: string; year?: number } = {}) =>
    hrRequest<LeaveRequestView[]>('GET', '/leave/requests', undefined, {
      status: q.status,
      mine: q.mine ? '1' : undefined,
      profile_id: q.profile_id,
      year: q.year ? String(q.year) : undefined,
    }),
  applyLeave: (body: Record<string, unknown>) => hrRequest<LeaveRequestView>('POST', '/leave/requests', body),
  decideLeave: (id: string, body: { decision: 'approve' | 'reject'; note?: string; stage?: 'manager' | 'hr' }) =>
    hrRequest<LeaveRequestView>('POST', `/leave/requests/${id}/decide`, body),
  cancelLeave: (id: string) => hrRequest<LeaveRequestView>('POST', `/leave/requests/${id}/cancel`, {}),
  leaveDocumentLink: (id: string) => hrRequest<{ url: string; file_name: string }>('GET', `/leave/requests/${id}/document`),

  // Phase 8: payroll
  payrollConfig: () => hrRequest<PayrollConfig>('GET', '/payroll/config'),
  savePayrollConfig: (body: Record<string, unknown>) => hrRequest<PayrollConfig>('PUT', '/payroll/config', body),
  salaryStructures: (profileId?: string) =>
    hrRequest<SalaryStructureView[]>('GET', '/payroll/salaries', undefined, profileId ? { profile_id: profileId } : undefined),
  saveSalaryStructure: (profileId: string, body: Record<string, unknown>) =>
    hrRequest<SalaryStructure>('POST', `/payroll/salaries/${profileId}`, body),
  /** Employees whose salary or bank information HR still has to complete. */
  salarySetup: () => hrRequest<SalarySetupRow[]>('GET', '/payroll/salary-setup'),
  /** Every employee's pay for a month, calculated live until it is paid. */
  salarySheet: (year: number, month: number) =>
    hrRequest<SalarySheet>('GET', '/payroll/salary-sheet', undefined, { year: String(year), month: String(month) }),
  /** `net_salary` is the amount shown on screen; the server refuses if it has changed since. */
  paySalaries: (body: {
    year: number;
    month: number;
    employees: Array<{ profile_id: string; net_salary: number }>;
    payment_reference: string;
    payment_method?: string;
    payment_date?: string;
  }) => hrRequest<SalarySheet>('POST', '/payroll/salary-sheet/pay', body),
  adjustSalary: (body: Record<string, unknown>) => hrRequest<SalarySheet>('POST', '/payroll/salary-sheet/adjust', body),
  holdSalary: (body: { year: number; month: number; profile_id: string; hold: boolean; note?: string }) =>
    hrRequest<SalarySheet>('POST', '/payroll/salary-sheet/hold', body),
  /** Full bank details for the month's employees. Every call is logged. */
  salarySheetBankDetails: (year: number, month: number) =>
    hrRequest<BankDetail[]>('POST', '/payroll/salary-sheet/bank-details', { year, month }),
  payrollRuns: () => hrRequest<PayrollRun[]>('GET', '/payroll/runs'),
  generatePayrollRun: (body: { year: number; month: number; notes?: string }) =>
    hrRequest<PayrollRunDetail>('POST', '/payroll/runs', body),
  payrollRun: (runId: string) => hrRequest<PayrollRunDetail>('GET', `/payroll/runs/${runId}`),
  advancePayrollRun: (runId: string, body: Record<string, unknown>) =>
    hrRequest<PayrollRunDetail>('POST', `/payroll/runs/${runId}/workflow`, body),
  /** Full bank details for the run. Every call is logged. */
  payrollBankDetails: (runId: string) => hrRequest<BankDetail[]>('POST', `/payroll/runs/${runId}/bank-details`, {}),
  recordSsfDeposit: (runId: string, body: { amount: number; deposit_date: string; reference: string }) =>
    hrRequest<PayrollRunDetail>('POST', `/payroll/runs/${runId}/ssf-deposit`, body),
  updatePayslipPayment: (payslipId: string, body: Record<string, unknown>) =>
    hrRequest<PayrollRunDetail>('POST', `/payroll/payslips/${payslipId}/payment`, body),
  adjustPayslip: (payslipId: string, body: Record<string, unknown>) =>
    hrRequest<PayrollRunDetail>('PATCH', `/payroll/payslips/${payslipId}`, body),
  myPayslips: () => hrRequest<Payslip[]>('GET', '/payroll/my-payslips'),
  payslipPdf: (payslipId: string) => hrRequest<{ url?: string; file_name: string; data?: string }>('GET', `/payroll/payslips/${payslipId}/pdf`),

  // Phase 9: performance
  goals: (q: { profile_id?: string; org_department_id?: string; mine?: boolean; status?: string } = {}) =>
    hrRequest<GoalView[]>('GET', '/performance/goals', undefined, {
      profile_id: q.profile_id,
      org_department_id: q.org_department_id,
      mine: q.mine ? '1' : undefined,
      status: q.status,
    }),
  createGoal: (body: Record<string, unknown>) => hrRequest<Goal>('POST', '/performance/goals', body),
  updateGoal: (id: string, body: Record<string, unknown>) => hrRequest<Goal>('PATCH', `/performance/goals/${id}`, body),
  reviewCycles: () => hrRequest<ReviewCycle[]>('GET', '/performance/cycles'),
  createReviewCycle: (body: Record<string, unknown>) => hrRequest<{ cycle: ReviewCycle; reviews_created: number }>('POST', '/performance/cycles', body),
  setReviewCycleStatus: (id: string, status: 'open' | 'closed') =>
    hrRequest<{ cycle: ReviewCycle; reviews_created: number }>('POST', `/performance/cycles/${id}/status`, { status }),
  performanceReviews: (q: { cycle_id?: string; mine?: boolean; status?: string; profile_id?: string } = {}) =>
    hrRequest<PerformanceReviewView[]>('GET', '/performance/reviews', undefined, {
      cycle_id: q.cycle_id,
      mine: q.mine ? '1' : undefined,
      status: q.status,
      profile_id: q.profile_id,
    }),
  actOnReview: (id: string, body: Record<string, unknown>) => hrRequest<PerformanceReview>('POST', `/performance/reviews/${id}/act`, body),
  pips: (q: { profile_id?: string; mine?: boolean } = {}) =>
    hrRequest<PipView[]>('GET', '/performance/pips', undefined, { profile_id: q.profile_id, mine: q.mine ? '1' : undefined }),
  createPip: (body: Record<string, unknown>) => hrRequest<Pip>('POST', '/performance/pips', body),
  updatePip: (id: string, body: Record<string, unknown>) => hrRequest<Pip>('PATCH', `/performance/pips/${id}`, body),

  // Phase 10: analytics
  analytics: () => hrRequest<HrAnalyticsSummary>('GET', '/analytics'),
};

export type { Candidate };
