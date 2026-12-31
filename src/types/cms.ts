export type CmsBlogStatus = 'draft' | 'awaiting_approval' | 'published';

export interface CmsBlogPost {
  id: string;
  title: string;
  slug: string;
  content: string;
  category: string;
  status: CmsBlogStatus;
  featured_image_url: string;
  meta_title?: string;
  meta_description?: string;
  description?: string;
  author_name: string;
  author_email?: string | null;
  author_id?: string | null;
  show_on_solution: boolean;
  show_on_academy: boolean;
  created_at: string;
  updated_at?: string;
  /** CRM-only: when the post was submitted for approval (bridge overlay). */
  submitted_at?: string | null;
  /**
   * CRM-only: the author's unapproved edits to this live post. Visible to
   * the author and the Marketing Lead / Admin only.
   */
  pending_revision?: CmsBlogPendingRevision | null;
  /** CRM-only: when the Lead approved this post after it was submitted. */
  approved_at?: string | null;
  /** CRM-only: when the Lead last approved a revision of this post. */
  revision_approved_at?: string | null;
}

export interface CmsBlogPendingRevision {
  state: 'draft' | 'awaiting_approval' | 'changes_requested';
  fields: Partial<
    Pick<
      CmsBlogPost,
      | 'title'
      | 'slug'
      | 'content'
      | 'category'
      | 'featured_image_url'
      | 'meta_title'
      | 'meta_description'
      | 'description'
      | 'author_name'
      | 'show_on_solution'
      | 'show_on_academy'
    >
  >;
  author_email: string;
  author_name: string;
  updated_at: string;
  submitted_at: string | null;
  review_note?: string | null;
  reviewed_at?: string | null;
}

export interface CmsCareer {
  id: string;
  title: string;
  type: 'Full-time' | 'Part-time' | 'Contract' | 'Internship' | string;
  location?: string;
  description: string;
  requirements: string;
  application_link: string;
  is_active: boolean;
  created_at: string;
  updated_at?: string;
}

export type CmsApplicationStage = 'New' | 'Shortlisted' | 'Interview' | 'Offered' | 'Rejected';

export interface CmsCareerApplication {
  id: string;
  career_id: string;
  full_name: string;
  email: string;
  phone?: string;
  cv_url: string;
  status?: CmsApplicationStage;
  assigned_to?: string | null;
  assigned_name?: string | null;
  assigned_email?: string | null;
  created_at: string;
  careers?: { title: string } | null;
}

export interface CmsPartnerLogo {
  id: string;
  name: string;
  logo_url: string;
  created_at: string;
}

export interface CmsPartnerReview {
  id: string;
  company_name: string;
  reviewer_name: string;
  image: string;
  content: string;
  created_at: string;
}

export type CmsPartnerOnboardingStatus = 'drafted' | 'contacted' | 'approved';

export interface CmsPartnerOnboardingApp {
  id: string;
  companyName: string;
  email: string;
  phone?: string;
  website?: string;
  address?: string;
  status: CmsPartnerOnboardingStatus;
  created_at: string;
}

export type CmsKycDocStatus = 'not_uploaded' | 'uploaded' | 'under_review' | 'verified' | 'rejected';

export interface CmsPartnerKyc {
  id: string;
  partner_id?: string;
  company_name?: string;
  company_address?: string;
  phone_number?: string;
  pan_number?: string;
  vat_number?: string;
  full_name?: string;
  designation?: string;
  company_logo_url?: string;
  company_logo_status?: CmsKycDocStatus;
  digital_signature_url?: string;
  digital_signature_status?: CmsKycDocStatus;
}

export interface CmsPartnerContract {
  id: string;
  partner_id: string;
  template_type: 'signed_physical' | 'custom' | string;
  title: string;
  status: 'active' | 'draft' | 'expired' | string;
  start_date: string;
  document_url?: string;
  contract_url?: string;
  file_url?: string;
  contract_data?: {
    uploaded_by?: string;
    original_file_name?: string;
    file_size?: number;
    uploaded_at?: string;
  };
  created_at: string;
}

export type CmsBillPaymentStatus = 'pending' | 'paid' | 'overdue';

export interface CmsPartnerBill {
  id: string;
  partner_id: string;
  billing_type: 'monthly' | 'annual' | 'one_time' | string;
  service_description: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
  vat_amount: number;
  discount: number;
  discount_type: 'flat' | 'percentage';
  discount_rate: number;
  total: number;
  billing_frequency?: string;
  billing_start_date?: string;
  billing_due_date?: string;
  payment_status: CmsBillPaymentStatus;
  notes?: string;
  external_bill_url?: string | null;
  invoice_pdf_url?: string | null;
  final_invoice_url?: string | null;
  document_url?: string | null;
  created_at: string;
}

export type CmsAgreementStatus =
  | 'draft'
  | 'pending_signature'
  | 'pending_approval'
  | 'under_review'
  | 'approved'
  | 'rejected'
  | 'hidden'
  | 'disabled';

export interface CmsPartnerProfile {
  id: string;
  company_name: string;
  email: string;
  company_address?: string;
  onboarding_status: 'incomplete' | 'in_progress' | 'submitted' | 'approved' | string;
  agreement_status: CmsAgreementStatus;
  onboarding_approved_at?: string | null;
  onboarding_rejection_reason?: string | null;
  partner_discount_rate: number;
  signed_agreement_url?: string | null;
  created_at: string;
  partner_kyc?: CmsPartnerKyc[] | CmsPartnerKyc | null;
  partner_billing?: CmsPartnerBill[];
  partner_contracts?: CmsPartnerContract[];
}

export interface CmsPartnerAnnouncement {
  id: string;
  title: string;
  content: string;
  type: 'announcement' | 'offer' | 'maintenance' | 'update' | string;
  status: 'active' | 'inactive';
  created_at: string;
}

export type CmsSupportTicketStatus =
  | 'open'
  | 'ai_responded'
  | 'escalated'
  | 'in_progress'
  | 'waiting_for_partner'
  | 'resolved'
  | 'closed';

export type CmsSupportTicketPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface CmsSupportAttachment {
  name: string;
  path: string;
}

export interface CmsSupportCitation {
  source: string;
  excerpt: string;
}

export interface CmsSupportMessage {
  id: string;
  ticket_id: string;
  sender_type: 'partner' | 'admin' | 'ai' | 'system';
  sender_id?: string | null;
  sender_name?: string | null;
  message: string;
  attachments?: CmsSupportAttachment[];
  citations?: CmsSupportCitation[];
  created_at: string;
}

export interface CmsSupportTicket {
  id: string;
  ticket_number: string;
  partner_id?: string | null;
  subject: string;
  category: string;
  priority: CmsSupportTicketPriority;
  status: CmsSupportTicketStatus;
  handler_mode: 'ai' | 'human';
  assigned_admin_email?: string | null;
  /** When someone else gave the ticket to its current agent (kept by the CRM). */
  assigned_at?: string | null;
  assigned_to?: string | null;
  assigned_name?: string | null;
  escalation_reason?: string | null;
  escalated_at?: string | null;
  resolved_at?: string | null;
  related_resource?: string | null;
  last_message_at: string;
  created_at: string;
  partner_profiles?: { id?: string; company_name?: string; email?: string | null } | null;
  support_ticket_messages?: CmsSupportMessage[];
  message_count?: number;
  last_sender_type?: string | null;
  last_partner_sender_name?: string | null;
}

export interface CmsInquiry {
  id: string;
  name: string;
  company?: string;
  email: string;
  subject: string;
  message: string;
  status: 'new' | 'assigned' | 'in_progress' | 'resolved' | string;
  assigned_to?: string | null;
  assigned_name?: string | null;
  assigned_email?: string | null;
  /** Set when a Team Lead hands the inquiry to another department's Team Lead. */
  transfer_reason?: string | null;
  transferred_by?: string | null;
  transferred_by_name?: string | null;
  transferred_from_department?: string | null;
  transferred_at?: string | null;
  created_at: string;
}

export type CmsConsultationStatus = 'new' | 'contacted' | 'scheduled' | 'completed' | 'canceled';

export interface CmsConsultation {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  service?: string;
  subject: string;
  status: CmsConsultationStatus;
  assigned_to?: string | null;
  assigned_name?: string | null;
  assigned_email?: string | null;
  created_at: string;
}

export interface CmsProductQuery {
  id: string;
  full_name: string;
  company_name?: string;
  email: string;
  country_code?: string;
  contact_number?: string;
  selected_plan: string;
  description?: string;
  status: 'new' | 'contacted' | 'answered' | 'closed' | string;
  assigned_to?: string | null;
  assigned_name?: string | null;
  assigned_email?: string | null;
  created_at: string;
}

export interface CmsNotificationItem {
  id: string;
  type: 'inquiry' | 'application' | 'blog' | 'ticket' | 'handover';
  title: string;
  message: string;
  path: string;
  time: string;
}
