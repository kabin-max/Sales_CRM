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
  pending_evaluation: 'Pending Evaluation',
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

/** Directory entry read from public.profiles (read-only for this module). */
export interface DirectoryProfile {
  id: string;
  email: string;
  full_name: string;
  department_code: string;
  org_role: OrgRole;
  status: string;
  job_title: string | null;
  manager_id: string | null;
}

export interface HrSettings {
  company_name: string;
  /** Public URL of the CRM, used to build candidate offer links. */
  portal_url: string;
  offers_require_approval: boolean;
  /** Days CVs and recruitment records are kept after a final outcome (company policy). */
  retention_days: number;
  hr_notification_email: string | null;
}

export const DEFAULT_SETTINGS: HrSettings = {
  company_name: 'Digo Solution',
  portal_url: 'https://crm.digosolution.com',
  offers_require_approval: true,
  retention_days: 730,
  hr_notification_email: null,
};
