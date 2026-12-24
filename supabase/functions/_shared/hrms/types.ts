/**
 * HRMS — shared types.
 *
 * This folder (supabase/functions/_shared/hrms) is runtime-neutral: the `hrms`
 * Edge Function (Deno), the Vite dev middleware (Node) and Vitest all import it.
 * Keep it free of DOM, Node and Deno APIs and use explicit `.ts` extensions on
 * relative imports (Deno requires them).
 *
 * Storage: the SHARED Digo Supabase project. Job openings ARE the `careers`
 * rows the public website reads, and applications ARE the `career_applications`
 * rows the website writes — there is no second copy to keep in sync.
 */

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class HrError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'HrError';
  }
}

export const notFound = (what: string) => new HrError(404, 'NOT_FOUND', `${what} was not found.`);
export const forbidden = (msg = 'You do not have permission to do this.') => new HrError(403, 'FORBIDDEN', msg);
export const conflict = (msg: string, code = 'CONFLICT') => new HrError(409, code, msg);
export const invalid = (fields: Record<string, string>, msg = 'Some fields need attention.') =>
  new HrError(422, 'VALIDATION', msg, { fields });

// ---------------------------------------------------------------------------
// Actor (who is calling) — same shape as the partner-billing Actor
// ---------------------------------------------------------------------------

export type OrgRole = 'admin' | 'team_lead' | 'employee';

export interface Actor {
  profile_id: string | null;
  email: string;
  department_code: string;
  org_role: OrgRole;
  status: string;
  full_name?: string | null;
}

/** Public (unauthenticated) callers: the careers page and offer/onboarding links. */
export const PUBLIC_ACTOR: Actor = {
  profile_id: null,
  email: 'public@careers',
  department_code: 'public',
  org_role: 'employee',
  status: 'active',
  full_name: 'Careers website',
};

/** Scheduled jobs (deadline closing, reminders) run as this actor. */
export const SYSTEM_ACTOR: Actor = {
  profile_id: null,
  email: 'system@hrms',
  department_code: 'admin',
  org_role: 'admin',
  status: 'active',
  full_name: 'System',
};

// ---------------------------------------------------------------------------
// Recruitment pipeline
// ---------------------------------------------------------------------------

/** Primary order — exactly as the recruitment process runs. */
export const PIPELINE_STATUSES = [
  'applied',
  'under_screening',
  'shortlisted',
  'interview_scheduled',
  'interview_completed',
  'pending_evaluation',
  'recommended',
  'pending_final_approval',
  'selected',
  'offer_sent',
  'offer_accepted',
  'hired',
] as const;

export const EXCEPTION_STATUSES = ['rejected', 'withdrawn', 'on_hold', 'offer_declined'] as const;

export type PipelineStatus = (typeof PIPELINE_STATUSES)[number] | (typeof EXCEPTION_STATUSES)[number];

export const ALL_STATUSES: readonly PipelineStatus[] = [...PIPELINE_STATUSES, ...EXCEPTION_STATUSES];

export const STATUS_LABELS: Record<PipelineStatus, string> = {
  applied: 'Applied',
  under_screening: 'Under HR Screening',
  shortlisted: 'Shortlisted',
  interview_scheduled: 'Interview Scheduled',
  interview_completed: 'Interview Completed',
  pending_evaluation: 'Awaiting Hiring Decision',
  recommended: 'Recommended for Selection',
  pending_final_approval: 'Pending Final Approval',
  selected: 'Selected',
  offer_sent: 'Offer Sent',
  offer_accepted: 'Offer Accepted',
  hired: 'Hired',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
  on_hold: 'On Hold',
  offer_declined: 'Offer Declined',
};

/** Old 5-stage column still read by Digo-CMS and the legacy CRM page. */
export type LegacyStage = 'New' | 'Shortlisted' | 'Interview' | 'Offered' | 'Rejected';

// ---------------------------------------------------------------------------
// Organisation (used by job openings now; full management in the org module)
// ---------------------------------------------------------------------------

export type RecordStatus = 'active' | 'inactive';

export interface OrgDepartment {
  id: string;
  code: string;
  name: string;
  description: string | null;
  head_profile_id: string | null;
  parent_id: string | null;
  /** Optional link to the CRM workspace department that drives app access. */
  workspace_department_code: string | null;
  status: RecordStatus;
  created_at: string;
  updated_at: string;
}

export const REPORTING_LEVELS = ['ceo', 'department_head', 'manager', 'team_leader', 'employee'] as const;
export type ReportingLevel = (typeof REPORTING_LEVELS)[number];

export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'contract', 'internship', 'temporary'] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const EMPLOYMENT_TYPE_LABELS: Record<EmploymentType, string> = {
  full_time: 'Full-time',
  part_time: 'Part-time',
  contract: 'Contract',
  internship: 'Internship',
  temporary: 'Temporary',
};

export interface Designation {
  id: string;
  name: string;
  department_id: string | null;
  description: string | null;
  reporting_level: ReportingLevel;
  required_skills: string[];
  employment_category: EmploymentType | null;
  status: RecordStatus;
  created_at: string;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// Job openings (= public.careers rows)
// ---------------------------------------------------------------------------

export const JOB_STATUSES = ['draft', 'published', 'closed', 'archived'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const WORK_ARRANGEMENTS = ['onsite', 'hybrid', 'remote'] as const;
export type WorkArrangement = (typeof WORK_ARRANGEMENTS)[number];

export const QUESTION_TYPES = ['short_text', 'long_text', 'yes_no', 'number'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export interface JobQuestion {
  id: string;
  label: string;
  type: QuestionType;
  required: boolean;
}

export interface JobOpening {
  id: string;
  job_code: string | null;
  title: string;
  /** Legacy text column the website shows; kept equal to the department's name. */
  department: string | null;
  department_id: string | null;
  designation_id: string | null;
  description: string;
  responsibilities: string | null;
  qualifications: string | null;
  /** Legacy column the website shows; kept equal to `qualifications`. */
  requirements: string | null;
  skills: string[];
  experience_min_years: number | null;
  experience_max_years: number | null;
  employment_type: EmploymentType | null;
  /** Legacy display column ("Full-time"…) the website shows. */
  type: string | null;
  positions: number;
  deadline: string | null;
  job_status: JobStatus;
  /** Legacy flag the website filters on; derived: published and not past deadline. */
  is_active: boolean;
  location: string | null;
  work_arrangement: WorkArrangement | null;
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  salary_visible: boolean;
  /** Legacy text column the website shows; derived from the salary fields when visible. */
  salary_range: string | null;
  benefits: string | null;
  questions: JobQuestion[];
  hiring_manager_id: string | null;
  recruiter_id: string | null;
  application_link: string | null;
  published_at: string | null;
  closed_at: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string | null;
  version: number;
}

// ---------------------------------------------------------------------------
// Candidates and applications (= public.career_applications rows)
// ---------------------------------------------------------------------------

export interface Candidate {
  id: string;
  candidate_code: string;
  full_name: string;
  email: string;
  phone: string | null;
  address: string | null;
  linkedin_url: string | null;
  portfolio_url: string | null;
  created_at: string;
  updated_at: string;
}

export type CriterionRating = 'meets' | 'partial' | 'not_met';
export const SCREENING_CRITERIA = [
  'education',
  'experience',
  'technical_skills',
  'qualifications',
  'communication',
  'eligibility',
] as const;
export type ScreeningCriterion = (typeof SCREENING_CRITERIA)[number];

export interface Screening {
  decision: 'suitable' | 'unsuitable';
  criteria: Partial<Record<ScreeningCriterion, CriterionRating>>;
  notes: string;
  by_id: string | null;
  by_name: string;
  at: string;
}

export const ATS_STATUSES = ['pending', 'processing', 'scored', 'failed', 'skipped'] as const;
export type AtsStatus = (typeof ATS_STATUSES)[number];

/**
 * Candidate details read from the CV by the AI scan. Shown to HR only where
 * the applicant left the form field empty; never written over what they typed.
 */
export interface CvProfile {
  phone: string | null;
  address: string | null;
  education: string | null;
  experience: string | null;
  skills: string[];
  linkedin_url: string | null;
  portfolio_url: string | null;
  /** Email written on the CV, when it differs from the one on the form. */
  email?: string | null;
  /** Key projects (one line each), useful when there is no job history. */
  projects?: string[];
  certifications?: string[];
  languages?: string[];
}

export interface AtsAnalysis {
  summary: string;
  strengths: string[];
  concerns: string[];
  criteria: Partial<Record<ScreeningCriterion, CriterionRating>>;
  /** Absent on scans made before CV details were extracted. */
  profile?: CvProfile | null;
}

export interface ApplicationAts {
  id: string;
  application_id: string;
  ats_status: AtsStatus;
  score: number | null;
  threshold_used: number;
  decision: 'suitable' | 'unsuitable' | null;
  matched_skills: string[];
  missing_skills: string[];
  analysis: AtsAnalysis | null;
  extracted_text: string | null;
  provider_meta: { extraction_method?: string; model_id?: string; page_count?: number } | null;
  error: string | null;
  processed_at: string | null;
  created_at: string;
  updated_at: string;
}

export type ApplicationSource = 'website' | 'hr_portal' | 'legacy';

export interface Application {
  id: string;
  application_code: string | null;
  career_id: string;
  candidate_id: string | null;
  full_name: string;
  email: string;
  phone: string | null;
  address: string | null;
  education: string | null;
  experience: string | null;
  skills: string[];
  linkedin_url: string | null;
  portfolio_url: string | null;
  cover_letter: string | null;
  answers: Record<string, string>;
  /** Legacy public URL written by the old website form (shown as-is). */
  cv_url: string | null;
  /** Private storage path (hr-private bucket); served only through signed URLs. */
  cv_path: string | null;
  cv_file_name: string | null;
  cv_mime: string | null;
  source: ApplicationSource;
  pipeline_status: PipelineStatus;
  /** Legacy 5-stage column (Digo-CMS reads it); derived from pipeline_status. */
  status: LegacyStage | null;
  status_changed_at: string | null;
  recruiter_id: string | null;
  hiring_manager_id: string | null;
  screening: Screening | null;
  on_hold_from: PipelineStatus | null;
  /** INTERNAL — never placed in a candidate-facing message. */
  rejection_reason: string | null;
  /** null = acknowledgement still to send; 'skipped' = received before this module (never emailed late). */
  ack_email_status: 'sent' | 'failed' | 'not_configured' | 'skipped' | null;
  /** Legacy assignment overlay columns (kept for the old page). */
  assigned_to?: string | null;
  created_at: string;
  updated_at: string | null;
  version: number;
}

export type EventKind =
  | 'status'
  | 'note'
  | 'assignment'
  | 'screening'
  | 'interview'
  | 'evaluation'
  | 'decision'
  | 'offer'
  | 'email'
  | 'onboarding'
  | 'system';

export interface ApplicationEvent {
  id: string;
  application_id: string;
  kind: EventKind;
  from_status: PipelineStatus | null;
  to_status: PipelineStatus | null;
  summary: string;
  /** INTERNAL text (reason / note). */
  reason: string | null;
  data: Record<string, unknown> | null;
  actor_id: string | null;
  actor_email: string;
  actor_name: string;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Interviews and evaluations
// ---------------------------------------------------------------------------

export const INTERVIEW_TYPES = ['hr', 'technical', 'practical', 'management', 'other'] as const;
export type InterviewType = (typeof INTERVIEW_TYPES)[number];
export const INTERVIEW_TYPE_LABELS: Record<InterviewType, string> = {
  hr: 'HR Interview',
  technical: 'Technical Interview',
  practical: 'Practical Assessment',
  management: 'Final Management Interview',
  other: 'Other',
};

export type InterviewMode = 'online' | 'offline';
export type InterviewStatus = 'scheduled' | 'completed' | 'cancelled' | 'no_show';

export interface Interview {
  id: string;
  application_id: string;
  round_no: number;
  round_name: string;
  interview_type: InterviewType;
  date: string; // YYYY-MM-DD (Asia/Kathmandu)
  start_time: string; // HH:MM
  end_time: string; // HH:MM
  mode: InterviewMode;
  meeting_url: string | null;
  location: string | null;
  interviewer_ids: string[];
  instructions: string | null;
  notes: string | null;
  status: InterviewStatus;
  reschedule_count: number;
  cancel_reason: string | null;
  reminder_sent_at: string | null;
  completed_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

export type EvaluationForm = 'technical' | 'hr' | 'general';
export type Recommendation = 'select' | 'reject' | 'further_evaluation';

export const EVALUATION_CRITERIA: Record<EvaluationForm, ReadonlyArray<{ key: string; label: string }>> = {
  technical: [
    { key: 'technical_knowledge', label: 'Technical knowledge' },
    { key: 'problem_solving', label: 'Problem-solving ability' },
    { key: 'practical_skills', label: 'Practical skills' },
    { key: 'relevant_experience', label: 'Relevant experience' },
    { key: 'communication', label: 'Communication' },
    { key: 'overall_suitability', label: 'Overall suitability' },
  ],
  hr: [
    { key: 'communication', label: 'Communication skills' },
    { key: 'professional_attitude', label: 'Professional attitude' },
    { key: 'experience', label: 'Experience' },
    { key: 'cultural_fit', label: 'Cultural and organizational suitability' },
    { key: 'availability', label: 'Availability' },
    { key: 'salary_expectations', label: 'Salary expectations' },
  ],
  general: [
    { key: 'role_knowledge', label: 'Role knowledge' },
    { key: 'communication', label: 'Communication' },
    { key: 'overall_suitability', label: 'Overall suitability' },
  ],
};

export function evaluationFormFor(type: InterviewType): EvaluationForm {
  if (type === 'technical' || type === 'practical') return 'technical';
  if (type === 'hr') return 'hr';
  return 'general';
}

export interface Evaluation {
  id: string;
  interview_id: string;
  application_id: string;
  interviewer_id: string;
  interviewer_name: string;
  form: EvaluationForm;
  /** 1–5 per criterion. */
  scores: Record<string, number>;
  overall_score: number;
  feedback: string;
  strengths: string;
  weaknesses: string;
  recommendation: Recommendation;
  /** HR interview only: candidate's stated expectation (free text). */
  salary_expectation: string | null;
  submitted_at: string;
}

// ---------------------------------------------------------------------------
// Decisions (hiring manager recommendation, final approval)
// ---------------------------------------------------------------------------

export type HiringManagerDecision = 'recommend_select' | 'recommend_reject' | 'request_interview' | 'hold';
export type FinalDecision = 'approve' | 'reject' | 'request_evaluation';

export interface Allowance {
  name: string;
  amount: number;
}

export interface Compensation {
  currency: string;
  basic_salary: number;
  allowances: Allowance[];
  notes: string | null;
}

export interface HiringDecision {
  id: string;
  application_id: string;
  stage: 'hiring_manager' | 'final_approval' | 'submission';
  decision: HiringManagerDecision | FinalDecision | 'submitted';
  justification: string;
  proposed_compensation: Compensation | null;
  decided_by_id: string | null;
  decided_by_name: string;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Offers
// ---------------------------------------------------------------------------

export type OfferStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'sent'
  | 'accepted'
  | 'declined'
  | 'expired'
  | 'withdrawn';

export interface OfferDetails {
  company_name: string;
  candidate_name: string;
  position: string;
  department: string;
  designation: string;
  employment_type: EmploymentType;
  reporting_manager: string;
  joining_date: string;
  currency: string;
  basic_salary: number;
  allowances: Allowance[];
  benefits: string;
  working_schedule: string;
  probation_months: number;
  terms: string;
  expiry_date: string;
  signatory_name: string;
  signatory_title: string;
}

export interface Offer {
  id: string;
  offer_code: string;
  application_id: string;
  status: OfferStatus;
  details: OfferDetails;
  approved_by_id: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
  sent_at: string | null;
  responded_at: string | null;
  response_note: string | null;
  response_channel: 'candidate_link' | 'manual' | null;
  response_recorded_by: string | null;
  /** sha256 hex of the candidate link token; the token itself is only ever emailed. */
  response_token_hash: string | null;
  pdf_path: string | null;
  signed_document_path: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

// ---------------------------------------------------------------------------
// Communication
// ---------------------------------------------------------------------------

export const TEMPLATE_KEYS = [
  'application_received',
  'application_shortlisted',
  'interview_invitation',
  'interview_rescheduled',
  'interview_cancelled',
  'interview_reminder',
  'interviewer_assigned',
  'selection_notification',
  'rejection',
  'offer_letter',
  'offer_acceptance_ack',
  'onboarding_invitation',
  'missing_documents',
  'onboarding_complete',
  'leave_decision',
  'payroll_notification',
  'performance_review_reminder',
] as const;
export type TemplateKey = (typeof TEMPLATE_KEYS)[number];

export interface EmailTemplate {
  id: string;
  key: TemplateKey;
  /** Several rejection variants may exist; others have exactly one active template. */
  name: string;
  category: 'recruitment' | 'onboarding' | 'leave' | 'payroll' | 'performance';
  subject: string;
  body: string;
  is_active: boolean;
  updated_by: string | null;
  updated_at: string;
}

export type EmailStatus = 'sent' | 'failed' | 'not_configured';

export interface EmailMessage {
  id: string;
  application_id: string | null;
  employee_id: string | null;
  template_key: TemplateKey | 'custom';
  to_email: string;
  subject: string;
  body_text: string;
  status: EmailStatus;
  error: string | null;
  provider: string | null;
  sent_by_id: string | null;
  sent_by_name: string;
  created_at: string;
}

export interface Notification {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Roles granted on top of department/org role
// ---------------------------------------------------------------------------

export const GRANTABLE_ROLES = ['hr_admin', 'recruiter', 'final_approver', 'finance_approver'] as const;
export type GrantableRole = (typeof GRANTABLE_ROLES)[number];

export interface RoleGrant {
  id: string;
  profile_id: string;
  role: GrantableRole;
  created_by: string | null;
  created_at: string;
}

/** Directory entry read from public.profiles (single source of truth for employees). */
export interface DirectoryProfile {
  id: string;
  email: string;
  full_name: string;
  department_code: string;
  org_role: OrgRole;
  status: string;
  job_title: string | null;
  manager_id: string | null;
  phone?: string | null;
  joined_on?: string | null;
}

export interface HrSettings {
  company_name: string;
  /** Public URL of the CRM, used to build candidate offer links. */
  portal_url: string;
  offers_require_approval: boolean;
  /** Days CVs and recruitment records are kept after a final outcome (company policy). */
  retention_days: number;
  hr_notification_email: string | null;
  ats_enabled: boolean;
  ats_pass_threshold: number;
  ats_auto_shortlist_email: boolean;
  ats_auto_reject_email: boolean;
}

export const DEFAULT_SETTINGS: HrSettings = {
  company_name: 'Digo Solution',
  portal_url: 'https://crm.digosolution.com',
  offers_require_approval: true,
  retention_days: 730,
  hr_notification_email: null,
  ats_enabled: true,
  ats_pass_threshold: 70,
  ats_auto_shortlist_email: true,
  ats_auto_reject_email: false,
};

// ---------------------------------------------------------------------------
// Onboarding (phase 5)
// ---------------------------------------------------------------------------

/**
 * invited → submitted ⇄ changes_requested → verified → account_requested → completed.
 * `account_requested`: an email-provisioning request was filed (the existing
 * new-hire path); `completed`: the admin provisioned the account and the new
 * profile is linked. `cancelled` from any state before completion.
 */
export const ONBOARDING_STATUSES = ['invited', 'submitted', 'changes_requested', 'verified', 'account_requested', 'completed', 'cancelled'] as const;
export type OnboardingStatus = (typeof ONBOARDING_STATUSES)[number];

export const ONBOARDING_STATUS_LABELS: Record<OnboardingStatus, string> = {
  invited: 'Invited',
  submitted: 'Submitted — review',
  changes_requested: 'Changes requested',
  verified: 'Verified',
  account_requested: 'Account requested',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

/** Non-sensitive personal details the new hire provides. */
export interface OnboardingPersonal {
  date_of_birth: string | null;
  gender: string | null;
  marital_status: string | null;
  permanent_address: string | null;
  current_address: string | null;
  personal_phone: string | null;
  emergency_contact_name: string | null;
  emergency_contact_relation: string | null;
  emergency_contact_phone: string | null;
}

export interface OnboardingTask {
  id: string;
  label: string;
  done: boolean;
  done_by: string | null;
  done_at: string | null;
}

export interface Onboarding {
  id: string;
  onboarding_code: string;
  application_id: string;
  candidate_id: string | null;
  offer_id: string | null;
  full_name: string;
  personal_email: string;
  status: OnboardingStatus;
  joining_date: string | null;
  /** CRM workspace department (public.departments.code) the account goes into. */
  workspace_department_code: string | null;
  org_department_id: string | null;
  designation_id: string | null;
  job_title: string | null;
  manager_id: string | null;
  employment_type: EmploymentType | null;
  requested_company_email: string | null;
  personal: OnboardingPersonal | null;
  tasks: OnboardingTask[];
  /** sha256 of the candidate's link token (the token itself is only emailed). */
  token_hash: string | null;
  token_expires_at: string | null;
  invited_at: string | null;
  submitted_at: string | null;
  verified_at: string | null;
  verified_by: string | null;
  changes_note: string | null;
  email_request_id: string | null;
  profile_id: string | null;
  completed_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

export interface DocumentRequirement {
  id: string;
  doc_type: string;
  label: string;
  description: string | null;
  required: boolean;
  /** Identity documents (citizenship, PAN…): only HR administrators can open them. */
  sensitive: boolean;
  is_active: boolean;
  sort_order: number;
  updated_at: string;
}

export const DEFAULT_DOCUMENT_REQUIREMENTS: ReadonlyArray<Pick<DocumentRequirement, 'doc_type' | 'label' | 'description' | 'required' | 'sensitive' | 'sort_order'>> = [
  { doc_type: 'citizenship', label: 'Citizenship certificate (both sides)', description: null, required: true, sensitive: true, sort_order: 10 },
  { doc_type: 'pan_card', label: 'PAN card', description: 'If you have one.', required: false, sensitive: true, sort_order: 20 },
  { doc_type: 'bank_document', label: 'Bank document', description: 'Cheque leaf, passbook page or bank letter showing your name and account number.', required: true, sensitive: true, sort_order: 25 },
  { doc_type: 'photo', label: 'Passport-size photo', description: null, required: true, sensitive: false, sort_order: 30 },
  { doc_type: 'academic', label: 'Highest academic certificate / transcript', description: null, required: true, sensitive: false, sort_order: 40 },
  { doc_type: 'experience_letter', label: 'Experience / relieving letter', description: 'From your last employer, if any.', required: false, sensitive: false, sort_order: 50 },
  { doc_type: 'signed_offer', label: 'Signed offer letter', description: null, required: false, sensitive: false, sort_order: 60 },
];

export const DEFAULT_ONBOARDING_TASKS = ['Company email account', 'Laptop / equipment issued', 'Policies acknowledged', 'Added to payroll', 'Orientation completed'];

export type DocumentStatus = 'pending' | 'verified' | 'rejected';

export interface OnboardingDocument {
  id: string;
  onboarding_id: string;
  doc_type: string;
  file_path: string;
  file_name: string;
  mime: string;
  size_bytes: number;
  status: DocumentStatus;
  review_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  uploaded_at: string;
  /** Superseded uploads stay for audit but are not current. */
  is_current: boolean;
}

/**
 * Sensitive identity and bank details. Stored apart from everything else, never
 * returned in lists, masked by default, and every reveal is logged.
 */
export interface SensitiveInfo {
  id: string;
  onboarding_id: string;
  profile_id: string | null;
  citizenship_no: string | null;
  citizenship_issue_district: string | null;
  citizenship_issue_date: string | null;
  pan_no: string | null;
  bank_name: string | null;
  bank_branch: string | null;
  bank_account_name: string | null;
  bank_account_no: string | null;
  updated_at: string;
  updated_by: string | null;
}

export const SENSITIVE_FIELDS = [
  'citizenship_no',
  'citizenship_issue_district',
  'citizenship_issue_date',
  'pan_no',
  'bank_name',
  'bank_branch',
  'bank_account_name',
  'bank_account_no',
] as const;
export type SensitiveField = (typeof SENSITIVE_FIELDS)[number];

/** What Finance needs to pay salaries and file tax. Citizenship details stay with HR administrators. */
export const FINANCE_SENSITIVE_FIELDS: readonly SensitiveField[] = ['pan_no', 'bank_name', 'bank_branch', 'bank_account_name', 'bank_account_no'];

export interface SensitiveAccessLog {
  id: string;
  onboarding_id: string | null;
  profile_id: string | null;
  subject: string;
  accessed_by: string | null;
  accessed_by_email: string;
  purpose: string;
  fields: string[];
  created_at: string;
}

/** Subset of public.email_provisioning_requests the HRMS files (existing new-hire path). */
export interface EmailProvisioningRequest {
  id: string;
  full_name: string;
  requested_company_email: string | null;
  personal_email: string;
  phone: string | null;
  job_title: string | null;
  department_id: string;
  department_code: string;
  requested_by: string;
  notes: string | null;
  status: 'pending' | 'provisioned' | 'rejected' | 'cancelled';
  provisioned_email: string | null;
  provisioned_user_id: string | null;
  rejection_reason?: string | null;
  created_at: string;
}

/** public.departments (CRM workspaces), read-only. */
export interface WorkspaceDepartment {
  id: string;
  code: string;
  name: string;
}

// ---------------------------------------------------------------------------
// Phase 6: Centralized Employee Records, Documents, Trainings, History
// ---------------------------------------------------------------------------

export const EMPLOYMENT_STATUSES = ['active', 'probation', 'on_leave', 'notice_period', 'resigned', 'terminated'] as const;
export type EmploymentStatus = (typeof EMPLOYMENT_STATUSES)[number];
export const EMPLOYMENT_STATUS_LABELS: Record<EmploymentStatus, string> = {
  active: 'Active',
  probation: 'On probation',
  on_leave: 'On leave',
  notice_period: 'Notice period',
  resigned: 'Resigned',
  terminated: 'Terminated',
};

export const PROBATION_STATUSES = ['not_applicable', 'in_progress', 'extended', 'confirmed'] as const;
export type ProbationStatus = (typeof PROBATION_STATUSES)[number];

export interface EmployeeRecord {
  id: string;
  profile_id: string;
  employee_code: string;
  org_department_id: string | null;
  designation_id: string | null;
  employment_type: EmploymentType;
  employment_status: EmploymentStatus;
  probation_end_date: string | null;
  probation_status: ProbationStatus;
  work_location: string | null;
  work_arrangement: WorkArrangement | null;
  marital_status: 'single' | 'married';
  ssf_enrolled: boolean;
  ssf_number: string | null;
  personal: OnboardingPersonal | null;
  onboarding_id: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

export interface EmployeeDocument {
  id: string;
  profile_id: string;
  doc_type: string;
  title: string;
  file_path: string;
  file_name: string;
  mime: string;
  size_bytes: number;
  sensitive: boolean;
  notes: string | null;
  uploaded_by: string | null;
  uploaded_at: string;
}

export type TrainingCategory = 'training' | 'certification' | 'workshop' | 'compliance';
export type TrainingStatus = 'planned' | 'in_progress' | 'completed' | 'expired';

export interface EmployeeTraining {
  id: string;
  profile_id: string;
  title: string;
  provider: string | null;
  category: TrainingCategory;
  status: TrainingStatus;
  issued_on: string | null;
  expires_on: string | null;
  credential_id: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type EmployeeHistoryKind =
  | 'profile'
  | 'department'
  | 'designation'
  | 'manager'
  | 'probation'
  | 'status'
  | 'salary'
  | 'document'
  | 'onboarding'
  | 'leave'
  | 'attendance'
  | 'performance';

export interface EmployeeHistoryEvent {
  id: string;
  profile_id: string;
  kind: EmployeeHistoryKind;
  summary: string;
  reason: string | null;
  data: Record<string, unknown> | null;
  actor_id: string | null;
  actor_email: string;
  actor_name: string;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Phase 7: Attendance & Leave Management
// ---------------------------------------------------------------------------

export interface AttendanceSettings {
  id: string;
  work_start_time: string;
  work_end_time: string;
  grace_minutes: number;
  standard_hours: number;
  half_day_hours: number;
  /** Day-of-week indices (0=Sun..6=Sat). Nepal default: [6] (Saturday). */
  weekend_days: number[];
  overtime_enabled: boolean;
  /** Office hours per day after which time counts towards the overtime stipend. */
  stipend_after_hours: number;
  updated_at: string;
}

/** One department's working time from a date on (see workingTime.ts). */
export interface DepartmentWorkingTime {
  id: string;
  department_code: string;
  effective_from: string;
  work_start_time: string;
  work_end_time: string;
  stipend_after_hours: number;
  updated_by: string | null;
  updated_at: string;
}

export const DEFAULT_ATTENDANCE_SETTINGS: AttendanceSettings = {
  id: 'default',
  work_start_time: '10:00',
  work_end_time: '18:00',
  grace_minutes: 15,
  standard_hours: 8,
  half_day_hours: 4,
  weekend_days: [6],
  overtime_enabled: true,
  stipend_after_hours: 6,
  updated_at: '',
};

export interface PublicHoliday {
  id: string;
  name: string;
  holiday_date: string;
  year: number;
  is_optional: boolean;
  description: string | null;
  created_at: string;
}

export const ATTENDANCE_STATUSES = ['present', 'late', 'half_day', 'remote', 'incomplete', 'on_leave', 'absent'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
export const ATTENDANCE_MODES = ['office', 'remote', 'field'] as const;
export type AttendanceWorkMode = (typeof ATTENDANCE_MODES)[number];
export type AttendanceSource = 'portal_checkin' | 'manual_hr' | 'correction_approved' | 'leave_sync';

export interface AttendanceRecord {
  id: string;
  profile_id: string;
  work_date: string;
  check_in_at: string | null;
  check_out_at: string | null;
  work_mode: AttendanceWorkMode;
  status: AttendanceStatus;
  worked_minutes: number;
  late_minutes: number;
  early_leave_minutes: number;
  overtime_minutes: number;
  source: AttendanceSource;
  notes: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

export type CorrectionStatus = 'pending_manager' | 'pending_hr' | 'approved' | 'rejected' | 'cancelled';

export interface AttendanceCorrection {
  id: string;
  profile_id: string;
  work_date: string;
  requested_check_in: string | null;
  requested_check_out: string | null;
  requested_work_mode: AttendanceWorkMode;
  reason: string;
  status: CorrectionStatus;
  manager_id: string | null;
  manager_note: string | null;
  manager_decided_at: string | null;
  hr_id: string | null;
  hr_note: string | null;
  hr_decided_at: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

export interface OvertimeDay {
  date: string;
  /** The daily limit in force that day. */
  limit_hours: number;
  worked_minutes: number;
  overtime_minutes: number;
}

export type OvertimeRequestStatus = 'pending_team_lead' | 'pending_hr' | 'approved' | 'rejected';

export interface OvertimeRequest {
  id: string;
  profile_id: string;
  year: number;
  month: number;
  status: OvertimeRequestStatus;
  days: OvertimeDay[];
  overtime_minutes: number;
  threshold_hours: number;
  hourly_rate: number;
  amount: number;
  currency: string;
  note: string | null;
  team_lead_id: string | null;
  team_lead_note: string | null;
  team_lead_decided_at: string | null;
  hr_id: string | null;
  hr_note: string | null;
  hr_decided_at: string | null;
  /** The payslip that pays it; null until a payroll run picks it up. */
  payslip_id: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

export interface AttendanceAuditLog {
  id: string;
  profile_id: string;
  work_date: string;
  action: 'manual_entry' | 'manual_update' | 'correction_approved';
  actor_id: string | null;
  actor_email: string;
  reason: string;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
  created_at: string;
}

export interface HrLeaveType {
  id: string;
  code: string;
  name: string;
  default_days: number;
  requires_balance: boolean;
  is_active: boolean;
  is_paid: boolean;
  carry_forward_max: number;
  accrual_per_month: number;
  requires_document: boolean;
  requires_hr_verification: boolean;
  description: string | null;
  created_at: string;
}

export interface HrLeaveBalance {
  id: string;
  user_id: string;
  leave_type_id: string;
  year: number;
  allotted_days: number;
  carried_forward: number;
  used_days: number;
  updated_at: string;
}

export interface HrLeaveRequest {
  id: string;
  user_id: string;
  leave_type_id: string;
  start_date: string;
  end_date: string;
  days?: number;
  working_days: number | null;
  reason: string;
  attachment_path: string | null;
  document_path: string | null;
  document_name: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  manager_id: string | null;
  manager_status: 'pending' | 'approved' | 'rejected' | 'skipped' | null;
  manager_note: string | null;
  manager_decided_at: string | null;
  hr_verified_by: string | null;
  hr_verified_at: string | null;
  hr_note: string | null;
  approver_id: string | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// Phase 8: Salary Structures & Nepal SSF Payroll
// ---------------------------------------------------------------------------

export interface TaxSlab {
  /** Annual taxable income ceiling in NPR; null means unlimited top bracket. */
  up_to: number | null;
  /** Marginal tax percentage (0–60). */
  rate: number;
}

export interface PayrollConfig {
  id: string;
  currency: string;
  fiscal_year: string;
  scheme: 'ssf' | 'pf' | 'none';
  ssf_employee_rate: number;
  ssf_employer_rate: number;
  ssf_apply_on: 'basic' | 'gross';
  working_days_basis: number;
  overtime_multiplier: number;
  tax_slabs_single: TaxSlab[];
  tax_slabs_married: TaxSlab[];
  validated_for_payroll: boolean;
  validated_by: string | null;
  validated_at: string | null;
  validation_note: string | null;
  updated_at: string;
}

export const DEFAULT_PAYROLL_CONFIG: PayrollConfig = {
  id: 'default',
  currency: 'NPR',
  fiscal_year: '',
  scheme: 'ssf',
  ssf_employee_rate: 0,
  ssf_employer_rate: 0,
  ssf_apply_on: 'basic',
  working_days_basis: 26,
  overtime_multiplier: 1.5,
  tax_slabs_single: [],
  tax_slabs_married: [],
  validated_for_payroll: false,
  validated_by: null,
  validated_at: null,
  validation_note: null,
  updated_at: '',
};

export interface NamedAmount {
  name: string;
  amount: number;
}

export interface SalaryStructure {
  id: string;
  profile_id: string;
  effective_from: string;
  effective_to: string | null;
  currency: string;
  basic_salary: number;
  house_rent_allowance: number;
  transport_allowance: number;
  other_allowances: NamedAmount[];
  overtime_hourly_rate: number;
  default_bonus: number;
  default_incentive: number;
  custom_deductions: NamedAmount[];
  revision_reason: string | null;
  approved_by: string | null;
  created_by: string | null;
  is_current: boolean;
  created_at: string;
  updated_at: string;
}

/** One month's exceptions for one employee, used when that month is paid. */
export interface SalaryAdjustment {
  id: string;
  profile_id: string;
  year: number;
  month: number;
  /** Set by HR; null keeps the automatic value. */
  bonus: number | null;
  incentive: number | null;
  absent_days: number | null;
  unpaid_leave_days: number | null;
  note: string | null;
  adjusted_by: string | null;
  /** Set by Finance. */
  on_hold: boolean;
  hold_note: string | null;
  created_at: string;
  updated_at: string;
}

export type PayrollRunStatus = 'draft' | 'hr_verified' | 'finance_approved' | 'paid' | 'cancelled';

export interface PayrollRun {
  id: string;
  run_code: string;
  year: number;
  month: number;
  period_start: string;
  period_end: string;
  currency: string;
  status: PayrollRunStatus;
  total_gross: number;
  total_deductions: number;
  total_employer_ssf: number;
  total_net: number;
  employee_count: number;
  config_snapshot: Record<string, unknown>;
  prepared_by: string | null;
  verified_by: string | null;
  verified_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  paid_by: string | null;
  paid_at: string | null;
  payment_reference: string | null;
  payment_method: string | null;
  /** The month's Social Security Fund deposit (employee + employer shares), recorded by Finance. */
  ssf_deposit_amount: number | null;
  ssf_deposit_date: string | null;
  ssf_deposit_reference: string | null;
  ssf_deposited_by: string | null;
  ssf_deposited_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

export interface Payslip {
  id: string;
  run_id: string;
  payslip_code: string;
  profile_id: string;
  org_department_id: string | null;
  year: number;
  month: number;
  currency: string;
  working_days: number;
  present_days: number;
  paid_leave_days: number;
  unpaid_leave_days: number;
  absent_days: number;
  overtime_hours: number;
  basic_salary: number;
  house_rent_allowance: number;
  transport_allowance: number;
  other_allowances: NamedAmount[];
  overtime_pay: number;
  bonus: number;
  incentive: number;
  gross_salary: number;
  ssf_employee: number;
  ssf_employer: number;
  income_tax: number;
  unpaid_leave_deduction: number;
  other_deductions: NamedAmount[];
  total_deductions: number;
  net_salary: number;
  status: 'draft' | 'verified' | 'approved' | 'paid' | 'cancelled';
  payment_reference: string | null;
  payment_method: string | null;
  /** Finance is holding this payment back; "mark paid" for the run skips it. */
  on_hold: boolean;
  /** Finance's own note. Never sent to the employee. */
  payment_note: string | null;
  /** The account that was paid, copied at payment time. */
  paid_bank_name: string | null;
  paid_account_last4: string | null;
  paid_at: string | null;
  pdf_path: string | null;
  notified_at: string | null;
  created_at: string;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// Phase 9: Performance Management — Goals, KPIs, Reviews, Appraisals, PIPs
// ---------------------------------------------------------------------------

export type GoalStatus = 'not_started' | 'in_progress' | 'completed' | 'at_risk' | 'cancelled';

export interface Goal {
  id: string;
  scope: 'individual' | 'department';
  profile_id: string | null;
  org_department_id: string | null;
  designation_id: string | null;
  assigned_by: string | null;
  title: string;
  kpi_name: string;
  description: string | null;
  measurement_method: string | null;
  target_value: number | null;
  actual_value: number;
  unit: string | null;
  start_date: string;
  due_date: string;
  progress_pct: number;
  status: GoalStatus;
  manager_comments: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

export type ReviewCycleType = 'quarterly' | 'half_yearly' | 'annual';
export type ReviewCycleStatus = 'draft' | 'open' | 'closed';

export interface ReviewCycle {
  id: string;
  name: string;
  cycle_type: ReviewCycleType;
  period_start: string;
  period_end: string;
  due_date: string;
  status: ReviewCycleStatus;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type PerformanceReviewStatus = 'pending_self' | 'pending_manager' | 'pending_hr' | 'pending_approval' | 'completed';

export interface PerformanceReview {
  id: string;
  cycle_id: string;
  profile_id: string;
  reviewer_id: string | null;
  status: PerformanceReviewStatus;
  self_rating: number | null;
  self_assessment: string | null;
  self_submitted_at: string | null;
  manager_rating: number | null;
  manager_feedback: string | null;
  manager_submitted_at: string | null;
  final_rating: number | null;
  salary_revision_recommended: boolean;
  recommended_salary_pct: number | null;
  promotion_recommended: boolean;
  recommended_designation_id: string | null;
  hr_notes: string | null;
  hr_reviewed_by: string | null;
  hr_reviewed_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  approval_notes: string | null;
  reminder_sent_at: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

export interface PipObjective {
  id: string;
  text: string;
  target: string;
  done: boolean;
}

export interface PipProgressReview {
  date: string;
  reviewer_id: string;
  reviewer_name: string;
  notes: string;
  rating: 'on_track' | 'needs_improvement' | 'at_risk' | 'met';
}

export type PipStatus = 'active' | 'extended' | 'completed_success' | 'completed_failed' | 'cancelled';

export interface Pip {
  id: string;
  profile_id: string;
  manager_id: string | null;
  gaps: string;
  objectives: PipObjective[];
  start_date: string;
  end_date: string;
  status: PipStatus;
  progress_reviews: PipProgressReview[];
  final_evaluation: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}
