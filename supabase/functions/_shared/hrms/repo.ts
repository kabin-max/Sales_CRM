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
import type { DirectoryProfile } from './types.ts';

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
    columns: ['id', 'company_name', 'portal_url', 'offers_require_approval', 'retention_days', 'hr_notification_email', 'updated_at'],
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
      'requested_by', 'notes', 'status', 'provisioned_email', 'provisioned_user_id', 'created_at',
    ],
  },
  /** CRM workspaces (migration 005), read-only. */
  departments: {
    columns: ['id', 'code', 'name'],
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
  /** Read-only employee directory (public.profiles). */
  profiles(): Promise<DirectoryProfile[]>;
  /**
   * Fill the HR fields of a newly provisioned employee's profile (manager,
   * joining date, job title) where they are still empty. Never creates a
   * profile and never overwrites values someone already set.
   */
  completeProfile(profileId: string, patch: { manager_id: string | null; joined_on: string | null; job_title: string | null }): Promise<void>;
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
