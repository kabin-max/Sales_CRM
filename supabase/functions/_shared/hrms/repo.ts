/**
 * HRMS — storage contract.
 *
 * The core works on typed rows through this small interface; two
 * implementations exist:
 *   - MemoryHrRepo   (tests, and the dev JSON store behind the Vite middleware)
 *   - PostgresHrRepo (the `hrms` Edge Function; SUPABASE_DB_URL of the shared project)
 *
 * TABLES is the single list of tables and columns this module may touch. The
 * Postgres repo only ever builds SQL from these names (never from input), and a
 * unit test checks every column exists in the migrations.
 */
import type { CriterionRating, CvProfile, DirectoryProfile, ScreeningCriterion } from './types.ts';

export interface TableSpec {
  columns: readonly string[];
  /** jsonb columns (objects / arrays of objects). */
  json?: readonly string[];
  /** text[] / uuid[] columns. */
  arrays?: readonly string[];
  /** numeric columns returned as strings by Postgres. */
  numeric?: readonly string[];
  /** date columns (returned as YYYY-MM-DD). */
  dates?: readonly string[];
  /** Has an integer `version` column used for optimistic locking. */
  versioned?: boolean;
}

export const TABLES = {
  hr_org_departments: {
    columns: ['id', 'code', 'name', 'description', 'head_profile_id', 'parent_id', 'workspace_department_code', 'status', 'created_at', 'updated_at'],
  },
  hr_designations: {
    columns: ['id', 'name', 'department_id', 'description', 'reporting_level', 'required_skills', 'employment_category', 'status', 'created_at', 'updated_at'],
    arrays: ['required_skills'],
  },
  /**
   * public.careers is readable by anyone (the website selects *), so it holds
   * only what may be public. Internal fields live in hr_job_private.
   */
  careers: {
    columns: [
      'id', 'job_code', 'title', 'department', 'department_id', 'designation_id', 'description', 'responsibilities',
      'qualifications', 'requirements', 'skills', 'experience_min_years', 'experience_max_years', 'employment_type', 'type',
      'positions', 'deadline', 'job_status', 'is_active', 'location', 'work_arrangement', 'salary_currency',
      'salary_visible', 'salary_range', 'benefits', 'questions', 'application_link', 'published_at', 'closed_at',
      'updated_by', 'created_at', 'updated_at', 'version',
    ],
    json: ['questions'],
    arrays: ['skills'],
    numeric: ['experience_min_years', 'experience_max_years'],
    dates: ['deadline'],
    versioned: true,
  },
  /** One row per job opening (id = careers.id). Never exposed to the website. */
  hr_job_private: {
    columns: ['id', 'hiring_manager_id', 'recruiter_id', 'salary_min', 'salary_max', 'created_by', 'updated_at'],
    numeric: ['salary_min', 'salary_max'],
  },
  hr_candidates: {
    columns: ['id', 'candidate_code', 'full_name', 'email', 'phone', 'address', 'linkedin_url', 'portfolio_url', 'created_at', 'updated_at'],
  },
  career_applications: {
    columns: [
      'id', 'application_code', 'career_id', 'candidate_id', 'full_name', 'email', 'phone', 'address', 'education',
      'experience', 'skills', 'linkedin_url', 'portfolio_url', 'cover_letter', 'answers', 'cv_url', 'cv_path',
      'cv_file_name', 'cv_mime', 'source', 'pipeline_status', 'status', 'status_changed_at', 'recruiter_id',
      'hiring_manager_id', 'screening', 'on_hold_from', 'rejection_reason', 'ack_email_status', 'created_at',
      'updated_at', 'version',
    ],
    json: ['answers', 'screening'],
    arrays: ['skills'],
    versioned: true,
  },
  hr_application_events: {
    columns: ['id', 'application_id', 'kind', 'from_status', 'to_status', 'summary', 'reason', 'data', 'actor_id', 'actor_email', 'actor_name', 'created_at'],
    json: ['data'],
  },
  hr_interviews: {
    columns: [
      'id', 'application_id', 'round_no', 'round_name', 'interview_type', 'date', 'start_time', 'end_time', 'mode',
      'meeting_url', 'location', 'interviewer_ids', 'instructions', 'notes', 'status', 'reschedule_count',
      'cancel_reason', 'reminder_sent_at', 'completed_at', 'created_by', 'created_at', 'updated_at', 'version',
    ],
    arrays: ['interviewer_ids'],
    dates: ['date'],
    versioned: true,
  },
  hr_interview_evaluations: {
    columns: [
      'id', 'interview_id', 'application_id', 'interviewer_id', 'interviewer_name', 'form', 'scores', 'overall_score',
      'feedback', 'strengths', 'weaknesses', 'recommendation', 'salary_expectation', 'submitted_at',
    ],
    json: ['scores'],
    numeric: ['overall_score'],
  },
  hr_hiring_decisions: {
    columns: ['id', 'application_id', 'stage', 'decision', 'justification', 'proposed_compensation', 'decided_by_id', 'decided_by_name', 'created_at'],
    json: ['proposed_compensation'],
  },
  hr_offers: {
    columns: [
      'id', 'offer_code', 'application_id', 'status', 'details', 'approved_by_id', 'approved_by_name', 'approved_at',
      'sent_at', 'responded_at', 'response_note', 'response_channel', 'response_recorded_by', 'response_token_hash',
      'pdf_path', 'signed_document_path', 'created_by', 'created_at', 'updated_at', 'version',
    ],
    json: ['details'],
    versioned: true,
  },
  hr_email_templates: {
    columns: ['id', 'key', 'name', 'category', 'subject', 'body', 'is_active', 'updated_by', 'updated_at'],
  },
  hr_email_messages: {
    columns: [
      'id', 'application_id', 'employee_id', 'template_key', 'to_email', 'subject', 'body_text', 'status', 'error',
      'provider', 'sent_by_id', 'sent_by_name', 'created_at',
    ],
  },
  hr_role_grants: {
    columns: ['id', 'profile_id', 'role', 'created_by', 'created_at'],
  },
  hr_settings: {
    columns: [
      'id', 'company_name', 'portal_url', 'offers_require_approval', 'retention_days', 'hr_notification_email',
      'ats_enabled', 'ats_pass_threshold', 'ats_auto_shortlist_email', 'ats_auto_reject_email', 'updated_at',
    ],
  },
  hr_application_ats: {
    columns: [
      'id', 'application_id', 'ats_status', 'score', 'threshold_used', 'decision',
      'matched_skills', 'missing_skills', 'analysis', 'extracted_text', 'provider_meta',
      'error', 'processed_at', 'created_at', 'updated_at',
    ],
    arrays: ['matched_skills', 'missing_skills'],
    json: ['analysis', 'provider_meta'],
  },
  notifications: {
    columns: ['id', 'user_id', 'type', 'title', 'body', 'link', 'read_at', 'created_at'],
  },
  // ---- onboarding (migration 028) ----
  hr_onboarding: {
    columns: [
      'id', 'onboarding_code', 'application_id', 'candidate_id', 'offer_id', 'full_name', 'personal_email', 'status',
      'joining_date', 'workspace_department_code', 'org_department_id', 'designation_id', 'job_title', 'manager_id',
      'employment_type', 'requested_company_email', 'personal', 'tasks', 'token_hash', 'token_expires_at', 'invited_at',
      'submitted_at', 'verified_at', 'verified_by', 'changes_note', 'email_request_id', 'profile_id', 'completed_at',
      'created_by', 'created_at', 'updated_at', 'version',
    ],
    json: ['personal', 'tasks'],
    dates: ['joining_date'],
    versioned: true,
  },
  hr_document_requirements: {
    columns: ['id', 'doc_type', 'label', 'description', 'required', 'sensitive', 'is_active', 'sort_order', 'updated_at'],
  },
  hr_onboarding_documents: {
    columns: [
      'id', 'onboarding_id', 'doc_type', 'file_path', 'file_name', 'mime', 'size_bytes', 'status', 'review_note',
      'reviewed_by', 'reviewed_at', 'uploaded_at', 'is_current',
    ],
  },
  hr_sensitive_info: {
    columns: [
      'id', 'onboarding_id', 'profile_id', 'citizenship_no', 'citizenship_issue_district', 'citizenship_issue_date', 'pan_no',
      'bank_name', 'bank_branch', 'bank_account_name', 'bank_account_no', 'updated_at', 'updated_by',
    ],
    dates: ['citizenship_issue_date'],
  },
  hr_sensitive_access_log: {
    columns: ['id', 'onboarding_id', 'profile_id', 'subject', 'accessed_by', 'accessed_by_email', 'purpose', 'fields', 'created_at'],
    arrays: ['fields'],
  },
  /** Existing new-hire path (migration 010); the HRMS only files and reads requests. */
  email_provisioning_requests: {
    columns: [
      'id', 'full_name', 'requested_company_email', 'personal_email', 'phone', 'job_title', 'department_id', 'department_code',
      'requested_by', 'notes', 'status', 'provisioned_email', 'provisioned_user_id', 'rejection_reason', 'created_at',
    ],
  },
  /** CRM workspaces (migration 005), read-only. */
  departments: {
    columns: ['id', 'code', 'name'],
  },
  // ---- Phase 6: centralized employee records ----
  hr_employee_records: {
    columns: [
      'id', 'profile_id', 'employee_code', 'org_department_id', 'designation_id', 'employment_type',
      'employment_status', 'probation_end_date', 'probation_status', 'work_location', 'work_arrangement',
      'marital_status', 'ssf_enrolled', 'ssf_number', 'personal', 'onboarding_id', 'updated_by',
      'created_at', 'updated_at', 'version',
    ],
    json: ['personal'],
    dates: ['probation_end_date'],
    versioned: true,
  },
  hr_employee_documents: {
    columns: ['id', 'profile_id', 'doc_type', 'title', 'file_path', 'file_name', 'mime', 'size_bytes', 'sensitive', 'notes', 'uploaded_by', 'uploaded_at'],
  },
  hr_employee_trainings: {
    columns: ['id', 'profile_id', 'title', 'provider', 'category', 'status', 'issued_on', 'expires_on', 'credential_id', 'notes', 'created_by', 'created_at', 'updated_at'],
    dates: ['issued_on', 'expires_on'],
  },
  hr_employee_history: {
    columns: ['id', 'profile_id', 'kind', 'summary', 'reason', 'data', 'actor_id', 'actor_email', 'actor_name', 'created_at'],
    json: ['data'],
  },
  // ---- Phase 7: attendance & leave ----
  hr_attendance_settings: {
    columns: ['id', 'work_start_time', 'work_end_time', 'grace_minutes', 'standard_hours', 'half_day_hours', 'weekend_days', 'overtime_enabled', 'stipend_after_hours', 'updated_at'],
    json: ['weekend_days'],
    numeric: ['standard_hours', 'half_day_hours', 'stipend_after_hours'],
  },
  hr_department_working_time: {
    columns: ['id', 'department_code', 'effective_from', 'work_start_time', 'work_end_time', 'stipend_after_hours', 'updated_by', 'updated_at'],
    dates: ['effective_from'],
    numeric: ['stipend_after_hours'],
  },
  hr_public_holidays: {
    columns: ['id', 'name', 'holiday_date', 'year', 'is_optional', 'description', 'created_at'],
    dates: ['holiday_date'],
  },
  hr_attendance_records: {
    columns: [
      'id', 'profile_id', 'work_date', 'check_in_at', 'check_out_at', 'work_mode', 'status',
      'worked_minutes', 'late_minutes', 'early_leave_minutes', 'overtime_minutes', 'source',
      'notes', 'created_by', 'updated_by', 'created_at', 'updated_at', 'version',
    ],
    dates: ['work_date'],
    versioned: true,
  },
  hr_attendance_corrections: {
    columns: [
      'id', 'profile_id', 'work_date', 'requested_check_in', 'requested_check_out', 'requested_work_mode',
      'reason', 'status', 'manager_id', 'manager_note', 'manager_decided_at', 'hr_id', 'hr_note',
      'hr_decided_at', 'created_at', 'updated_at', 'version',
    ],
    dates: ['work_date'],
    versioned: true,
  },
  hr_overtime_requests: {
    columns: [
      'id', 'profile_id', 'year', 'month', 'status', 'days', 'overtime_minutes', 'threshold_hours', 'hourly_rate',
      'amount', 'currency', 'note', 'team_lead_id', 'team_lead_note', 'team_lead_decided_at', 'hr_id', 'hr_note',
      'hr_decided_at', 'payslip_id', 'created_at', 'updated_at', 'version',
    ],
    json: ['days'],
    numeric: ['threshold_hours', 'hourly_rate', 'amount'],
    versioned: true,
  },
  hr_attendance_audit_log: {
    columns: ['id', 'profile_id', 'work_date', 'action', 'actor_id', 'actor_email', 'reason', 'before_data', 'after_data', 'created_at'],
    json: ['before_data', 'after_data'],
    dates: ['work_date'],
  },
  leave_types: {
    columns: [
      'id', 'code', 'name', 'default_days', 'requires_balance', 'is_active',
      'is_paid', 'carry_forward_max', 'accrual_per_month', 'requires_document',
      'requires_hr_verification', 'description', 'created_at',
    ],
    numeric: ['default_days', 'carry_forward_max', 'accrual_per_month'],
  },
  leave_balances: {
    columns: ['id', 'user_id', 'leave_type_id', 'year', 'allotted_days', 'carried_forward', 'used_days', 'updated_at'],
    numeric: ['allotted_days', 'carried_forward', 'used_days'],
  },
  leave_requests: {
    columns: [
      'id', 'user_id', 'leave_type_id', 'start_date', 'end_date', 'working_days', 'reason',
      'attachment_path', 'document_path', 'document_name', 'status', 'manager_id', 'manager_status',
      'manager_note', 'manager_decided_at', 'hr_verified_by', 'hr_verified_at', 'hr_note',
      'approver_id', 'decided_at', 'decision_note', 'created_at', 'updated_at',
    ],
    numeric: ['working_days'],
    dates: ['start_date', 'end_date'],
  },
  // ---- Phase 8: salary & payroll ----
  hr_payroll_config: {
    columns: [
      'id', 'currency', 'fiscal_year', 'scheme', 'ssf_employee_rate', 'ssf_employer_rate',
      'ssf_apply_on', 'working_days_basis', 'overtime_multiplier', 'tax_slabs_single',
      'tax_slabs_married', 'validated_for_payroll', 'validated_by', 'validated_at',
      'validation_note', 'updated_at',
    ],
    json: ['tax_slabs_single', 'tax_slabs_married'],
    numeric: ['ssf_employee_rate', 'ssf_employer_rate', 'overtime_multiplier'],
  },
  hr_salary_structures: {
    columns: [
      'id', 'profile_id', 'effective_from', 'effective_to', 'currency', 'basic_salary',
      'house_rent_allowance', 'transport_allowance', 'other_allowances', 'overtime_hourly_rate',
      'default_bonus', 'default_incentive', 'custom_deductions', 'revision_reason', 'approved_by',
      'created_by', 'is_current', 'created_at', 'updated_at',
    ],
    json: ['other_allowances', 'custom_deductions'],
    numeric: ['basic_salary', 'house_rent_allowance', 'transport_allowance', 'overtime_hourly_rate', 'default_bonus', 'default_incentive'],
    dates: ['effective_from', 'effective_to'],
  },
  hr_salary_adjustments: {
    columns: [
      'id', 'profile_id', 'year', 'month', 'bonus', 'incentive', 'absent_days', 'unpaid_leave_days',
      'note', 'adjusted_by', 'on_hold', 'hold_note', 'created_at', 'updated_at',
    ],
    numeric: ['bonus', 'incentive', 'absent_days', 'unpaid_leave_days'],
  },
  hr_payroll_runs: {
    columns: [
      'id', 'run_code', 'year', 'month', 'period_start', 'period_end', 'currency', 'status',
      'total_gross', 'total_deductions', 'total_employer_ssf', 'total_net', 'employee_count',
      'config_snapshot', 'prepared_by', 'verified_by', 'verified_at', 'approved_by', 'approved_at',
      'paid_by', 'paid_at', 'payment_reference', 'payment_method', 'ssf_deposit_amount', 'ssf_deposit_date',
      'ssf_deposit_reference', 'ssf_deposited_by', 'ssf_deposited_at', 'notes', 'created_at', 'updated_at', 'version',
    ],
    json: ['config_snapshot'],
    numeric: ['total_gross', 'total_deductions', 'total_employer_ssf', 'total_net', 'ssf_deposit_amount'],
    dates: ['period_start', 'period_end', 'ssf_deposit_date'],
    versioned: true,
  },
  hr_payslips: {
    columns: [
      'id', 'run_id', 'payslip_code', 'profile_id', 'org_department_id', 'year', 'month', 'currency',
      'working_days', 'present_days', 'paid_leave_days', 'unpaid_leave_days', 'absent_days',
      'overtime_hours', 'basic_salary', 'house_rent_allowance', 'transport_allowance', 'other_allowances',
      'overtime_pay', 'bonus', 'incentive', 'gross_salary', 'ssf_employee', 'ssf_employer',
      'income_tax', 'unpaid_leave_deduction', 'other_deductions', 'total_deductions', 'net_salary',
      'status', 'payment_reference', 'payment_method', 'on_hold', 'payment_note', 'paid_bank_name',
      'paid_account_last4', 'paid_at', 'pdf_path', 'notified_at', 'created_at', 'updated_at',
    ],
    json: ['other_allowances', 'other_deductions'],
    numeric: [
      'present_days', 'paid_leave_days', 'unpaid_leave_days', 'absent_days', 'overtime_hours',
      'basic_salary', 'house_rent_allowance', 'transport_allowance', 'overtime_pay', 'bonus',
      'incentive', 'gross_salary', 'ssf_employee', 'ssf_employer', 'income_tax',
      'unpaid_leave_deduction', 'total_deductions', 'net_salary',
    ],
  },
  // ---- Phase 9: performance management ----
  hr_goals: {
    columns: [
      'id', 'scope', 'profile_id', 'org_department_id', 'designation_id', 'assigned_by', 'title',
      'kpi_name', 'description', 'measurement_method', 'target_value', 'actual_value', 'unit',
      'start_date', 'due_date', 'progress_pct', 'status', 'manager_comments', 'created_at', 'updated_at', 'version',
    ],
    numeric: ['target_value', 'actual_value'],
    dates: ['start_date', 'due_date'],
    versioned: true,
  },
  hr_review_cycles: {
    columns: ['id', 'name', 'cycle_type', 'period_start', 'period_end', 'due_date', 'status', 'created_by', 'created_at', 'updated_at'],
    dates: ['period_start', 'period_end', 'due_date'],
  },
  hr_performance_reviews: {
    columns: [
      'id', 'cycle_id', 'profile_id', 'reviewer_id', 'status', 'self_rating', 'self_assessment',
      'self_submitted_at', 'manager_rating', 'manager_feedback', 'manager_submitted_at',
      'final_rating', 'salary_revision_recommended', 'recommended_salary_pct', 'promotion_recommended',
      'recommended_designation_id', 'hr_notes', 'hr_reviewed_by', 'hr_reviewed_at', 'approved_by',
      'approved_at', 'approval_notes', 'reminder_sent_at', 'created_at', 'updated_at', 'version',
    ],
    numeric: ['self_rating', 'manager_rating', 'final_rating', 'recommended_salary_pct'],
    versioned: true,
  },
  hr_pips: {
    columns: [
      'id', 'profile_id', 'manager_id', 'gaps', 'objectives', 'start_date', 'end_date',
      'status', 'progress_reviews', 'final_evaluation', 'created_by', 'created_at', 'updated_at', 'version',
    ],
    json: ['objectives', 'progress_reviews'],
    dates: ['start_date', 'end_date'],
    versioned: true,
  },
} as const satisfies Record<string, TableSpec>;

export type TableName = keyof typeof TABLES;

export type Row = Record<string, unknown>;
export type Where = Record<string, string | number | boolean | null>;

export interface HrRepo {
  list<T>(table: TableName, where?: Where): Promise<T[]>;
  get<T>(table: TableName, id: string): Promise<T | null>;
  insert<T>(table: TableName, row: Row): Promise<T>;
  /**
   * Update by id. With `expectVersion`, fails with 409 CONFLICT when the row
   * changed since it was read, and bumps `version`.
   */
  update<T>(table: TableName, id: string, patch: Row, expectVersion?: number): Promise<T>;
  remove(table: TableName, id: string): Promise<void>;
  /** Next value of a named gap-free counter (job codes, application codes…). */
  nextNumber(counter: string): Promise<number>;
  /** Runs fn atomically (one SQL transaction / one synchronous JS turn per write). */
  transaction<T>(fn: (repo: HrRepo) => Promise<T>): Promise<T>;
  /** Waits until no other transaction holds this lock; released when the transaction ends. */
  lock?(name: string): Promise<void>;
  /** Read-only employee directory (public.profiles). */
  profiles(): Promise<DirectoryProfile[]>;
  /**
   * Fill the HR fields of a newly provisioned employee's profile (manager,
   * joining date, job title) where they are still empty. Never creates a
   * profile and never overwrites values someone already set.
   */
  completeProfile(profileId: string, patch: { manager_id: string | null; joined_on: string | null; job_title: string | null }): Promise<void>;
  /**
   * Update HR-managed fields on public.profiles (manager, joining date, job
   * title, phone) explicitly edited by an HR administrator. Never creates a profile.
   */
  updateProfileHr(profileId: string, patch: { manager_id?: string | null; joined_on?: string | null; job_title?: string | null; phone?: string | null }): Promise<void>;
}

/** Private file storage (bucket `hr-private`). Never returns public URLs. */
export interface FileStore {
  put(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(path: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
  /** Short-lived link for one file. */
  signedUrl(path: string, ttlSeconds: number): Promise<string>;
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments?: Array<{ filename: string; content: Uint8Array }>;
}

export interface MailResult {
  status: 'sent' | 'failed' | 'not_configured';
  provider: string | null;
  error?: string;
}

export interface Mailer {
  send(msg: MailMessage): Promise<MailResult>;
}

export interface AtsExtractInput {
  bytes: Uint8Array;
  mime: string;
  fileName: string;
}

export interface AtsScoreInput {
  job: {
    title: string;
    department: string | null;
    description: string;
    responsibilities: string | null;
    qualifications: string | null;
    skills: string[];
    experience_min_years: number | null;
    experience_max_years: number | null;
    questions: Array<{ id: string; label: string }>;
  };
  candidate: {
    full_name: string;
    education: string | null;
    experience: string | null;
    skills: string[];
    cover_letter: string | null;
    answers: Record<string, string>;
  };
  cvText: string | null;
  pdfBytes?: Uint8Array | null;
  methodUsed?: string;
}

export interface AtsScoreOutput {
  score: number;
  summary: string;
  matched_skills: string[];
  missing_skills: string[];
  strengths: string[];
  concerns: string[];
  criteria: Partial<Record<ScreeningCriterion, CriterionRating>>;
  /** Contact/profile details read from the CV (null when the model gave none). */
  profile?: CvProfile | null;
  model_id: string;
  extraction_method: string;
}

export interface AtsProvider {
  configured(): boolean;
  extractCvText(input: AtsExtractInput): Promise<{ text: string | null; usePdfWithNova?: boolean; method: string; pageCount?: number }>;
  scoreCandidate(input: AtsScoreInput): Promise<AtsScoreOutput>;
}
