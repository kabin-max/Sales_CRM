/**
 * HRMS — email templates.
 *
 * Templates are plain text with {{variables}}. Rendering only ever sees a
 * TemplateContext built from whitelisted, candidate-safe fields (see
 * `candidateContext` in core.ts): internal notes, rejection reasons and
 * interview feedback are never part of it, so a template cannot leak them.
 */
import type { EmailTemplate, TemplateKey } from './types.ts';

export const TEMPLATE_VARIABLES = [
  'company_name',
  'candidate_name',
  'job_title',
  'application_code',
  'interview_round',
  'interview_date',
  'interview_time',
  'interview_mode',
  'meeting_details',
  'interview_instructions',
  'interviewer_name',
  'offer_expiry',
  'offer_link',
  'joining_date',
  'position',
  'portal_link',
  'employee_name',
  'missing_items',
  'leave_type',
  'leave_dates',
  'leave_decision',
  'pay_period',
  'review_name',
  'due_date',
] as const;
export type TemplateVariable = (typeof TEMPLATE_VARIABLES)[number];
export type TemplateContext = Partial<Record<TemplateVariable, string>>;

type Seed = Pick<EmailTemplate, 'key' | 'name' | 'category' | 'subject' | 'body'>;

const SIGN = '\n\nKind regards,\nTalent Acquisition Team\n{{company_name}}';

export const DEFAULT_TEMPLATES: readonly Seed[] = [
  {
    key: 'application_received',
    name: 'Application received',
    category: 'recruitment',
    subject: 'We received your application for {{job_title}}',
    body:
      'Dear {{candidate_name}},\n\nThank you for applying for the {{job_title}} position at {{company_name}}. Your application reference is {{application_code}}.\n\nOur team will review your application and contact you if your profile matches the role.' +
      SIGN,
  },
  {
    key: 'application_shortlisted',
    name: 'Moved to interview round (shortlisted)',
    category: 'recruitment',
    subject: 'You are moving forward to the interview round — {{job_title}}',
    body:
      'Dear {{candidate_name}},\n\nGood news — your application ({{application_code}}) for {{job_title}} at {{company_name}} has passed initial CV screening, and you are now in the interview round.\n\nOur talent team will reach out shortly with interview scheduling details.' +
      SIGN,
  },
  {
    key: 'interview_invitation',
    name: 'Interview invitation',
    category: 'recruitment',
    subject: 'Interview invitation: {{job_title}} — {{interview_round}}',
    body:
      'Dear {{candidate_name}},\n\nWe would like to invite you to the {{interview_round}} for the {{job_title}} position.\n\nDate: {{interview_date}}\nTime: {{interview_time}} (Nepal Time)\nMode: {{interview_mode}}\n{{meeting_details}}\n\n{{interview_instructions}}\n\nPlease reply to this email to confirm your availability.' +
      SIGN,
  },
  {
    key: 'interview_rescheduled',
    name: 'Interview rescheduled',
    category: 'recruitment',
    subject: 'Updated interview schedule: {{job_title}} — {{interview_round}}',
    body:
      'Dear {{candidate_name}},\n\nYour {{interview_round}} for {{job_title}} has been rescheduled.\n\nNew date: {{interview_date}}\nNew time: {{interview_time}} (Nepal Time)\nMode: {{interview_mode}}\n{{meeting_details}}\n\nWe apologise for any inconvenience.' +
      SIGN,
  },
  {
    key: 'interview_cancelled',
    name: 'Interview cancelled',
    category: 'recruitment',
    subject: 'Interview cancelled: {{job_title}} — {{interview_round}}',
    body:
      'Dear {{candidate_name}},\n\nYour {{interview_round}} for {{job_title}} scheduled on {{interview_date}} has been cancelled. We will contact you if a new time is arranged.' +
      SIGN,
  },
  {
    key: 'interview_reminder',
    name: 'Interview reminder',
    category: 'recruitment',
    subject: 'Reminder: {{interview_round}} on {{interview_date}}',
    body:
      'Dear {{candidate_name}},\n\nThis is a reminder of your {{interview_round}} for {{job_title}}.\n\nDate: {{interview_date}}\nTime: {{interview_time}} (Nepal Time)\nMode: {{interview_mode}}\n{{meeting_details}}' +
      SIGN,
  },
  {
    key: 'interviewer_assigned',
    name: 'Interviewer assignment (internal)',
    category: 'recruitment',
    subject: 'You are interviewing {{candidate_name}} — {{interview_round}}',
    body:
      'Hello {{interviewer_name}},\n\nYou have been assigned to the {{interview_round}} for {{candidate_name}} ({{job_title}}).\n\nDate: {{interview_date}}\nTime: {{interview_time}} (Nepal Time)\nMode: {{interview_mode}}\n{{meeting_details}}\n\nThe candidate profile and the evaluation form are in the HR portal: {{portal_link}}',
  },
  {
    key: 'selection_notification',
    name: 'Selection notification',
    category: 'recruitment',
    subject: 'Congratulations — you have been selected for {{job_title}}',
    body:
      'Dear {{candidate_name}},\n\nWe are pleased to let you know that you have been selected for the {{job_title}} position at {{company_name}}. Your formal offer letter will follow shortly.' +
      SIGN,
  },
  {
    key: 'rejection',
    name: 'Rejection — standard',
    category: 'recruitment',
    subject: 'Your application for {{job_title}}',
    body:
      'Dear {{candidate_name}},\n\nThank you for your interest in the {{job_title}} position at {{company_name}} and for the time you invested in our process.\n\nAfter careful consideration, we have decided not to move forward with your application at this time. We will keep your details on file and encourage you to apply for future openings that match your experience.\n\nWe wish you every success.' +
      SIGN,
  },
  {
    key: 'offer_letter',
    name: 'Offer letter',
    category: 'recruitment',
    subject: 'Offer of employment — {{position}} at {{company_name}}',
    body:
      'Dear {{candidate_name}},\n\nWe are delighted to offer you the position of {{position}} at {{company_name}}. Your offer letter is attached.\n\nPlease review it and respond by {{offer_expiry}} using this secure link:\n{{offer_link}}\n\nWe look forward to welcoming you on {{joining_date}}.' +
      SIGN,
  },
  {
    key: 'offer_acceptance_ack',
    name: 'Offer acceptance acknowledgement',
    category: 'recruitment',
    subject: 'Welcome to {{company_name}}!',
    body:
      'Dear {{candidate_name}},\n\nThank you for accepting our offer for the {{position}} position. Our HR team will send your onboarding details shortly. Your joining date is {{joining_date}}.' +
      SIGN,
  },
  {
    key: 'onboarding_invitation',
    name: 'Onboarding invitation',
    category: 'onboarding',
    subject: 'Complete your onboarding at {{company_name}}',
    body:
      'Dear {{candidate_name}},\n\nPlease complete your employee information and upload the requested documents using this secure link:\n{{portal_link}}\n\nThe link is personal — do not share it.' +
      SIGN,
  },
  {
    key: 'missing_documents',
    name: 'Missing document reminder',
    category: 'onboarding',
    subject: 'Action needed: onboarding information for {{company_name}}',
    body:
      'Dear {{candidate_name}},\n\nWe still need the following to complete your onboarding:\n{{missing_items}}\n\nPlease use your secure link: {{portal_link}}' +
      SIGN,
  },
  {
    key: 'onboarding_complete',
    name: 'Onboarding completion',
    category: 'onboarding',
    subject: 'Your onboarding is complete',
    body:
      'Dear {{employee_name}},\n\nYour onboarding at {{company_name}} is complete. You can now sign in to the employee portal: {{portal_link}}' +
      SIGN,
  },
  {
    key: 'leave_decision',
    name: 'Leave approval / rejection',
    category: 'leave',
    subject: 'Your {{leave_type}} request was {{leave_decision}}',
    body: 'Hello {{employee_name}},\n\nYour {{leave_type}} request for {{leave_dates}} was {{leave_decision}}.\n\nDetails are in the employee portal: {{portal_link}}',
  },
  {
    key: 'payroll_notification',
    name: 'Payroll notification',
    category: 'payroll',
    subject: 'Your payslip for {{pay_period}} is available',
    body: 'Hello {{employee_name}},\n\nYour payslip for {{pay_period}} is available in the employee portal: {{portal_link}}',
  },
  {
    key: 'performance_review_reminder',
    name: 'Performance review reminder',
    category: 'performance',
    subject: 'Reminder: {{review_name}} is due {{due_date}}',
    body: 'Hello {{employee_name}},\n\nPlease complete {{review_name}} by {{due_date}} in the employee portal: {{portal_link}}',
  },
];

export interface Rendered {
  subject: string;
  text: string;
  html: string;
  /** Variables the template uses that had no value. */
  missing: string[];
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const VAR_RE = /\{\{\s*([a-z_]+)\s*\}\}/g;

export function unknownVariables(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(VAR_RE)) {
    if (!(TEMPLATE_VARIABLES as readonly string[]).includes(m[1])) out.add(m[1]);
  }
  return [...out];
}

function fill(text: string, ctx: TemplateContext, missing: Set<string>): string {
  return text.replace(VAR_RE, (_all, name: string) => {
    const v = (ctx as Record<string, string | undefined>)[name];
    if (v === undefined || v === '') {
      missing.add(name);
      return '';
    }
    return v;
  });
}

function linkify(escaped: string): string {
  return escaped.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#2563eb;">$1</a>');
}

export function renderTemplate(subject: string, body: string, ctx: TemplateContext): Rendered {
  const missing = new Set<string>();
  const s = fill(subject, ctx, missing).replace(/\s+/g, ' ').trim();
  // collapse blank lines left by empty optional variables
  const text = fill(body, ctx, missing).replace(/\n{3,}/g, '\n\n').trim();
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155;">${linkify(escapeHtml(p)).replace(/\n/g, '<br/>')}</p>`)
    .join('');
  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#0f172a;">${paragraphs}</div>`;
  return { subject: s, text, html, missing: [...missing] };
}
