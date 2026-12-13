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

export * from '../../../supabase/functions/_shared/hrms/types.ts';
export type { ApplicationDetail, ApplicationSummary, RecruitmentDashboard, InterviewListItem, ApprovalQueues, PublicJob, ApplyResult, CandidateOfferView };
export { HrClientError, HRMS_UPDATED_EVENT, fileToUpload, base64ToBlobUrl, hrTransport } from './client';
export { TRANSITIONS, CLOSED_STATUSES } from '../../../supabase/functions/_shared/hrms/pipeline.ts';
export { TEMPLATE_VARIABLES } from '../../../supabase/functions/_shared/hrms/templates.ts';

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

  // public (careers page, candidate links)
  publicJobs: () => hrRequest<PublicJob[]>('GET', '/public/jobs'),
  apply: (body: Record<string, unknown>) => hrRequest<ApplyResult>('POST', '/public/apply', body),
  publicOffer: (token: string) => hrRequest<CandidateOfferView & { pdf: string }>('GET', `/public/offers/${token}`),
  respondOffer: (token: string, body: { response: 'accepted' | 'declined'; full_name: string; note?: string }) =>
    hrRequest<{ status: string }>('POST', `/public/offers/${token}/respond`, body),
};

export type { Candidate };
