export type DepartmentCode = 'admin' | 'marketing' | 'hr' | 'sales' | 'finance' | 'support';

export type OrgRole = 'admin' | 'team_lead' | 'employee';

export const ORG_ROLE_LABELS: Record<OrgRole, string> = {
  admin: 'Admin',
  team_lead: 'Team Lead',
  employee: 'Employee',
};

export type UserRole = DepartmentCode | 'ops' | 'accounts';
export const UserRole = {
  ADMIN: 'admin' as const,
  MARKETING: 'marketing' as const,
  HR: 'hr' as const,
  SALES_REP: 'sales' as const,
  SALES: 'sales' as const,
  FINANCE: 'finance' as const,
  SUPPORT: 'support' as const,
  OPS: 'ops' as const,
  ACCOUNTS: 'accounts' as const,
};

export type UserStatus = 'invited' | 'active' | 'deactivated' | 'pending';
export const UserStatus = {
  INVITED: 'invited' as const,
  ACTIVE: 'active' as const,
  DEACTIVATED: 'deactivated' as const,
  PENDING: 'pending' as const,
};

export type InviteStatus = 'pending' | 'accepted' | 'revoked';
export const InviteStatus = {
  PENDING: 'pending' as const,
  ACCEPTED: 'accepted' as const,
  REVOKED: 'revoked' as const,
};

export type DealStage = 'new' | 'contacted' | 'discovery' | 'quoted' | 'negotiation' | 'won' | 'lost';
export const DealStage = {
  NEW: 'new' as const,
  CONTACTED: 'contacted' as const,
  DISCOVERY: 'discovery' as const,
  QUOTED: 'quoted' as const,
  NEGOTIATION: 'negotiation' as const,
  WON: 'won' as const,
  LOST: 'lost' as const,
};

export type CurrencyCode = 'NPR' | 'USD';
export const CurrencyCode = {
  NPR: 'NPR' as const,
  USD: 'USD' as const,
};

export type ActivityType = 'call' | 'meeting' | 'email' | 'follow_up' | 'note';
export const ActivityType = {
  CALL: 'call' as const,
  MEETING: 'meeting' as const,
  EMAIL: 'email' as const,
  FOLLOW_UP: 'follow_up' as const,
  NOTE: 'note' as const,
};

export type AuditAction =
  | 'INSERT'
  | 'UPDATE'
  | 'DELETE'
  | 'SOFT_DELETE'
  | 'RESTORE'
  | 'REASSIGN'
  | 'TRANSFER'
  | 'EXPORT';

export type LeadSource =
  | 'website'
  | 'whatsapp'
  | 'phone_call'
  | 'referral'
  | 'aws_event'
  | 'event'
  | 'linkedin'
  | 'college'
  | 'walk_in'
  | 'cold_call'
  | 'partner'
  | 'other';

export const LEAD_SOURCE_LABELS: Record<LeadSource, string> = {
  website: 'Website form',
  whatsapp: 'WhatsApp',
  phone_call: 'Phone call',
  referral: 'Referral',
  aws_event: 'AWS user group / event',
  event: 'Conference or event',
  linkedin: 'LinkedIn outreach',
  college: 'College / University',
  walk_in: 'Walk-in / Office visit',
  cold_call: 'Cold call',
  partner: 'Channel partner',
  other: 'Other source',
};

export type LeadInterest =
  | 'AWS resale/billing'
  | 'DevOps/migration'
  | 'Training'
  | 'HulakZen';

export const LEAD_INTERESTS: LeadInterest[] = [
  'AWS resale/billing',
  'DevOps/migration',
  'Training',
  'HulakZen',
];

export type LeadStatus = 'new' | 'contacted' | 'qualified' | 'converted' | 'disqualified';

export interface Lead {
  id: string;
  name: string;
  company_name: string;
  phone: string;
  phone_normalized: string | null;
  email: string;
  email_normalized: string | null;
  city: string;
  pan?: string | null;
  source: LeadSource;
  interests: LeadInterest[];
  marketing_consent?: boolean;
  notes: string;
  estimated_value_npr?: number;
  is_contact_hidden?: boolean;
  followup_date?: string | null;
  calendar_status?: CalendarEventStatus;
  calendar_lead_text?: string | null;
  calendar_other_status?: string | null;
  calendar_description?: string | null;
  status: LeadStatus;
  owner_id: string;
  ownerId?: string;
  first_contacted_at?: string | null;
  converted_client_id?: string | null;
  converted_deal_id?: string | null;
  converted_at?: string | null;
  is_deleted: boolean;
  deleted_at?: string | null;
  created_at: string;
  updated_at: string;
}

export type HandoffDepartment = 'ops' | 'accounts';

export type HandoffTaskType =
  | 'aws_account_setup'
  | 'project_kickoff'
  | 'cohort_enrollment'
  | 'invoice_issuance'
  | 'tds_verification'
  | 'payment_collection';

export type HandoffStatus = 'pending' | 'in_progress' | 'completed' | 'blocked';

export interface HandoffTask {
  id: string;
  deal_id: string;
  deal_title: string;
  client_id: string;
  client_name: string;
  company_name: string;
  deal_value_npr: number;
  business_line: 'Digo Solution' | 'Digo Academy' | 'HulakZen';
  department: HandoffDepartment;
  task_type: HandoffTaskType;
  title: string;
  description: string;
  status: HandoffStatus;
  assigned_to?: string | null;
  assigned_name?: string | null;
  due_date: string;
  completed_at?: string | null;
  completed_by?: string | null;
  notes?: string;
  aws_account_id?: string | null;
  cohort_name?: string | null;
  seats_count?: number | null;
  invoice_number?: string | null;
  invoice_amount_npr?: number | null;
  tds_amount_npr?: number | null;
  payment_status?: 'unbilled' | 'invoiced' | 'partially_paid' | 'paid' | 'overdue';
  payment_due_date?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CrmSettings {
  id: number;
  company_name: string;
  default_usd_to_npr: number;
  usd_to_npr_rate?: number;
  usdToNprRate?: number;
  timezone: string;
  updated_by?: string | null;
  updated_at: string;
}

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  fullName?: string;
  avatar_url?: string | null;
  department_id?: string;
  department_code?: DepartmentCode;
  role: UserRole;
  org_role?: OrgRole;
  job_title?: string | null;
  manager_id?: string | null;
  phone?: string | null;
  joined_on?: string | null;
  status: UserStatus;
  deactivated_at?: string | null;
  deactivated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface UserInvitation {
  id: string;
  email: string;
  full_name?: string | null;
  department_id?: string;
  role: UserRole;
  org_role?: OrgRole;
  job_title?: string | null;
  manager_id?: string | null;
  phone?: string | null;
  joined_on?: string | null;
  status: InviteStatus;
  invited_by: string;
  expires_at: string;
  accepted_at?: string | null;
  created_at: string;
}

export interface Client {
  id: string;
  owner_id: string;
  ownerId?: string;
  contact_name: string;
  name?: string;
  company_name: string;
  company?: string;
  phone: string;
  phone_normalized: string | null;
  email: string;
  email_normalized: string | null;
  is_contact_hidden?: boolean;
  address: string;
  source: LeadSource;
  leadSource?: string;
  tags: string[];
  notes: string;
  last_contacted_at?: string | null;
  lastContactedAt?: string | null;
  is_deleted: boolean;
  deleted_at?: string | null;
  deleted_by?: string | null;
  created_by: string;
  created_at: string;
  createdAt?: string;
  updated_at: string;
}

export interface Deal {
  id: string;
  client_id: string;
  clientId?: string;
  owner_id: string;
  ownerId?: string;
  title: string;
  stage: DealStage;
  position: number;
  currency: CurrencyCode;
  deal_value: number;
  value?: number;
  exchange_rate_to_npr: number;
  deal_value_npr: number;
  expected_close_date?: string | null;
  expectedCloseDate?: string | null;
  next_followup_date?: string | null;
  next_step?: string | null;
  nextStep?: string | null;
  next_step_date?: string | null;
  nextStepDate?: string | null;
  business_line?: 'Digo Solution' | 'Digo Academy' | 'HulakZen';
  businessLine?: 'Digo Solution' | 'Digo Academy' | 'HulakZen';
  deal_type?: 'one_time' | 'monthly_recurring' | 'per_seat';
  dealType?: 'one_time' | 'monthly_recurring' | 'per_seat';
  monthly_value_npr?: number | null;
  monthlyValueNpr?: number | null;
  stageEnteredAt?: string;
  closed_at?: string | null;
  lost_reason?: string | null;
  lostReason?: string | null;
  notes: string;
  calendar_status?: CalendarEventStatus;
  calendar_lead_text?: string | null;
  calendar_other_status?: string | null;
  calendar_description?: string | null;
  is_deleted: boolean;
  deleted_at?: string | null;
  deleted_by?: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface DealStageHistory {
  id: string;
  deal_id: string;
  from_stage: DealStage | null;
  to_stage: DealStage;
  stage?: DealStage;
  changed_by: string;
  duration_seconds: number | null;
  daysInStage?: number;
  days_in_stage?: number;
  enteredAt?: string;
  entered_at?: string;
  note?: string | null;
  changed_at: string;
}

export interface Activity {
  id: string;
  client_id: string;
  clientId?: string;
  deal_id?: string | null;
  dealId?: string | null;
  user_id: string;
  performedBy?: string;
  type: ActivityType;
  outcome?: string | null;
  summary: string;
  title?: string;
  description?: string;
  occurred_at: string;
  activityDate?: string;
  is_task: boolean;
  due_at?: string | null;
  completed_at?: string | null;
  isCompleted?: boolean;
  calendar_status?: CalendarEventStatus;
  calendar_lead_text?: string | null;
  calendar_other_status?: string | null;
  calendar_description?: string | null;
  is_deleted: boolean;
  deleted_at?: string | null;
  deleted_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DailyProgressLog {
  id: string;
  user_id: string;
  userId?: string;
  log_date: string;
  logDate?: string;
  period_date?: string;
  calls_count: number;
  callsCount?: number;
  meetings_count: number;
  meetingsCount?: number;
  followups_completed: number;
  deals_updated: number;
  dealsMovedCount?: number;
  summary_note: string;
  highlights?: string | null;
  blockers?: string | null;
  tomorrowPriorities?: string | null;
  priorities?: string | null;
  submitted_at?: string | null;
  created_at?: string;
  createdAt?: string;
  updated_at?: string;
  updatedAt?: string;
}

export interface SalesTarget {
  id: string;
  user_id: string;
  userId?: string;
  period_month: string;
  revenue_target_npr: number;
  target_npr?: number;
  targetAmountNpr?: number;
  clients_target?: number;
  clientsTarget?: number;
  deals_won_target: number;
  daily_calls_target: number;
  daily_meetings_target: number;
  set_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SalesPersonPerformance {
  userId: string;
  fullName: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  clientTarget: number;
  earningTargetNpr: number;
  onboardedClientsCount: number;
  activeLeadsCount: number;
  confirmedEarningNpr: number;
  openClientDealsSimulatedNpr: number;
  leadsSimulatedNpr: number;
  totalSimulatedEarningNpr: number;
}

export type CalendarEventStatus =
  | 'scheduled'
  | 'done'
  | 'postponed'
  | 'lead'
  | 'waiting_client'
  | 'cancelled'
  | 'other';

export interface CalendarScheduleEvent {
  id: string;
  sourceType: 'task' | 'deal' | 'followup';
  recordId: string;
  date: string; // YYYY-MM-DD
  title: string;
  clientOrCompany: string;
  ownerId: string;
  ownerName: string;
  status: CalendarEventStatus;
  leadText?: string;
  otherStatusLabel?: string;
  description: string;
  dealValueNpr?: number;
}

export interface OwnershipTransfer {
  id: string;
  from_user_id: string;
  to_user_id: string;
  transferred_by: string;
  clients_count: number;
  deals_count: number;
  tasks_count: number;
  affected_record_ids: {
    clients: string[];
    deals: string[];
    tasks: string[];
  };
  reason: string;
  created_at: string;
}

export interface AuditLog {
  id: string | number;
  table_name: string;
  entityType?: string;
  record_id: string | number;
  action: AuditAction;
  actor_id: string | null;
  actor_name?: string | null;
  userName?: string | null;
  performedBy?: string | null;
  old_data?: Record<string, unknown> | null;
  new_data?: Record<string, unknown> | null;
  details?: Record<string, unknown> | string[] | null;
  changed_fields?: string[] | null;
  created_at: string;
  createdAt?: string;
}

export interface DuplicateCheckResult {
  is_duplicate: boolean;
  isDuplicate?: boolean;
  match_field?: 'phone' | 'email' | 'pan';
  matchField?: 'phone' | 'email' | 'pan';
  owner_name?: string;
  ownerName?: string;
  is_mine?: boolean;
  client_id?: string | null;
  clientId?: string | null;
  matched_name?: string;
}

export interface StageMetadata {
  key: DealStage;
  id: DealStage;
  label: string;
  weight: number;
  pillBg: string;
  pillText: string;
  dotColor: string;
  headerBg: string;
  color: string;
}

export const DEAL_STAGES: StageMetadata[] = [
  {
    key: 'new',
    id: 'new',
    label: 'New Inquiry',
    weight: 0.1,
    pillBg: 'bg-slate-800',
    pillText: 'text-white',
    dotColor: 'bg-slate-600',
    headerBg: 'bg-slate-100',
    color: 'bg-slate-500',
  },
  {
    key: 'contacted',
    id: 'contacted',
    label: 'Spoken To',
    weight: 0.2,
    pillBg: 'bg-blue-600',
    pillText: 'text-white',
    dotColor: 'bg-blue-600',
    headerBg: 'bg-blue-50',
    color: 'bg-blue-500',
  },
  {
    key: 'discovery',
    id: 'discovery',
    label: 'Needs Checked',
    weight: 0.4,
    pillBg: 'bg-indigo-600',
    pillText: 'text-white',
    dotColor: 'bg-indigo-600',
    headerBg: 'bg-indigo-50',
    color: 'bg-indigo-500',
  },
  {
    key: 'quoted',
    id: 'quoted',
    label: 'Price Sent',
    weight: 0.6,
    pillBg: 'bg-purple-600',
    pillText: 'text-white',
    dotColor: 'bg-purple-600',
    headerBg: 'bg-purple-50',
    color: 'bg-purple-500',
  },
  {
    key: 'negotiation',
    id: 'negotiation',
    label: 'Final Discussion',
    weight: 0.8,
    pillBg: 'bg-amber-500',
    pillText: 'text-slate-950',
    dotColor: 'bg-amber-500',
    headerBg: 'bg-amber-50',
    color: 'bg-amber-500',
  },
  {
    key: 'won',
    id: 'won',
    label: 'Confirmed (Won)',
    weight: 1.0,
    pillBg: 'bg-emerald-600',
    pillText: 'text-white',
    dotColor: 'bg-emerald-600',
    headerBg: 'bg-emerald-50',
    color: 'bg-emerald-500',
  },
  {
    key: 'lost',
    id: 'lost',
    label: 'Closed (Not Won)',
    weight: 0.0,
    pillBg: 'bg-rose-600',
    pillText: 'text-white',
    dotColor: 'bg-rose-600',
    headerBg: 'bg-rose-50',
    color: 'bg-rose-500',
  },
];

export const STAGE_MAP: Record<DealStage, StageMetadata> = DEAL_STAGES.reduce(
  (acc, item) => {
    acc[item.key] = item;
    return acc;
  },
  {} as Record<DealStage, StageMetadata>
);

export const LEAD_SOURCES: string[] = [
  'Referral',
  'Website inquiry',
  'LinkedIn outreach',
  'Direct call',
  'Conference or event',
  'Channel partner',
  'Office visit',
  'Other source',
];

export type BusinessLine = 'digo_solution' | 'digo_academy' | 'hulakzen';
export const BusinessLine = {
  DIGO_SOLUTION: 'digo_solution' as const,
  DIGO_ACADEMY: 'digo_academy' as const,
  HULAKZEN: 'hulakzen' as const,
};

export const BUSINESS_LINE_LABELS: Record<BusinessLine, string> = {
  digo_solution: 'Digo Solution (AWS & DevOps)',
  digo_academy: 'Digo Academy (AWS Training)',
  hulakzen: 'HulakZen (SaaS & WhatsApp)',
};

export type QuotationStatus =
  | 'draft'
  | 'awaiting_approval'
  | 'sent'
  | 'accepted'
  | 'rejected'
  | 'expired'
  | 'superseded';

export type QuotationApprovalStatus =
  | 'not_required'
  | 'pending'
  | 'approved'
  | 'rejected';

export interface ProductItem {
  id: string;
  name: string;
  business_line: BusinessLine;
  unit: string;
  standard_price: number;
  minimum_price: number;
  currency: CurrencyCode;
  vat_flag: boolean;
  active: boolean;
  is_aws_line?: boolean;
  description?: string;
  created_at: string;
  updated_at: string;
}

export interface PriceSettings {
  id: number;
  distributor_discount_pct: number; // d = 8%
  remittance_fx_pct: number; // r = 15%
  minimum_margin_pct: number; // m = 10%
  discount_limit_pct: number; // max discount before MD approval (10%)
  auto_send_ceiling_npr: number; // ceiling NPR 5,00,000
  validity_days_default: number; // 15 days
  validity_days_aws: number; // 7 days
  nrb_selling_rate: number; // e.g. 136.50
  quote_terms_text: string;
  effective_from: string;
  updated_at: string;
  updated_by?: string | null;
}

export interface QuotationItem {
  id: string;
  quotation_id: string;
  product_id?: string | null;
  product_name: string;
  description: string;
  business_line: BusinessLine;
  unit: string;
  qty: number;
  unit_price: number;
  unit_cost: number;
  discount_pct: number;
  vat_applicable: boolean;
  subtotal: number;
  is_aws_line?: boolean;
  aws_specs?: {
    service?: string;
    instance_type?: string;
    region?: string;
    monthly_usage_usd?: number;
  };
}

export interface QuoteEvent {
  id: string;
  quotation_id: string;
  event: 'created' | 'sent' | 'viewed' | 'accepted' | 'change_requested' | 'expired' | 'approved' | 'rejected';
  actor_name?: string | null;
  actor_ip?: string | null;
  notes?: string | null;
  created_at: string;
}

export interface Quotation {
  id: string;
  deal_id?: string | null;
  deal_title?: string | null;
  client_id: string;
  client_name?: string;
  company_name?: string;
  client_email?: string;
  client_phone?: string;
  client_pan?: string;
  number: string; // e.g. 'DS-QT-2083-001'
  version: number;
  status: QuotationStatus;
  valid_until: string;
  business_line: BusinessLine;
  currency: CurrencyCode;
  fx_rate: number;
  subtotal: number;
  discount_amount: number;
  discount_pct: number;
  vat_amount: number;
  total: number;
  total_usd?: number;
  cost: number;
  margin: number;
  margin_pct: number;
  is_below_floor: boolean;
  requires_approval: boolean;
  approval_reasons: string[];
  approval_status: QuotationApprovalStatus;
  approved_by?: string | null;
  approved_at?: string | null;
  approval_notes?: string | null;
  public_link_token: string;
  pdf_link?: string | null;
  notes?: string | null;
  terms_text?: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  sent_at?: string | null;
  accepted_at?: string | null;
  accepted_by_name?: string | null;
  signatory_title?: string | null;
  items?: QuotationItem[];
}

// ============================================================================
// Employee Management & Operations Platform Types (Migrations 005 / 006)
// ============================================================================

export interface Department {
  id: string;
  code: DepartmentCode;
  name: string;
  home_path: string;
  team_lead_id?: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface Permission {
  code: string;
  module: string;
  description: string;
  created_at: string;
}

export interface DepartmentPermission {
  id: string;
  department_id: string;
  permission_code: string;
  granted_by?: string | null;
  created_at: string;
}

export type TargetPeriodType = 'month' | 'quarter' | 'year';

export interface EmployeeTarget {
  id: string;
  user_id: string;
  period_type: TargetPeriodType;
  period_start: string;
  metric: string;
  target_value: number;
  set_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface LeaveType {
  id: string;
  code: string;
  name: string;
  default_days: number;
  requires_balance: boolean;
  is_active: boolean;
  created_at: string;
}

export interface LeaveBalance {
  id: string;
  user_id: string;
  leave_type_id: string;
  year: number;
  allotted_days: number;
  used_days: number;
  updated_at: string;
}

export type LeaveRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface LeaveRequest {
  id: string;
  user_id: string;
  leave_type_id: string;
  start_date: string;
  end_date: string;
  days: number;
  reason: string;
  attachment_path?: string | null;
  status: LeaveRequestStatus;
  approver_id?: string | null;
  decided_at?: string | null;
  decision_note?: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Flat leave-request record used by the CRM workspace UI and the shared local
 * development database. Kept denormalized (employee/department/type labels) so
 * employee self-service, HR approval queues and Team Lead queues all read the
 * exact same rows instead of browser-local copies.
 */
export interface WorkspaceLeaveRequest {
  id: string;
  userId: string;
  employee: string;
  dept: string;
  type: string;
  dates: string;
  startDate: string;
  endDate: string;
  days: number;
  reason: string;
  status: LeaveRequestStatus;
  createdAt: string;
  decidedBy?: string | null;
  decidedAt?: string | null;
}

export type InternalRequestType = 'equipment' | 'document' | 'reimbursement' | 'access' | 'other';
export type InternalRequestStatus = 'open' | 'in_review' | 'approved' | 'rejected' | 'closed';

/** Flat internal-request record shared across employee/HR/Team Lead queues. */
export interface WorkspaceInternalRequest {
  id: string;
  userId: string;
  employee: string;
  dept: string;
  type: InternalRequestType;
  subject: string;
  status: InternalRequestStatus;
  created: string;
  handledBy?: string | null;
  updatedAt?: string | null;
}

export interface InternalRequest {
  id: string;
  user_id: string;
  type: InternalRequestType;
  subject: string;
  body?: string | null;
  status: InternalRequestStatus;
  handled_by?: string | null;
  history: Array<{ at: string; actor_id?: string; action: string; note?: string }>;
  created_at: string;
  updated_at: string;
}

export interface NotificationItem {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body?: string | null;
  link?: string | null;
  read_at?: string | null;
  created_at: string;
}

export type TicketPriority = 'low' | 'medium' | 'high' | 'urgent';
export type TicketStatus = 'new' | 'open' | 'pending' | 'resolved' | 'closed';

export interface SupportTicket {
  id: string;
  ticket_no: string;
  subject: string;
  description?: string | null;
  priority: TicketPriority;
  status: TicketStatus;
  requester_name?: string | null;
  requester_email?: string | null;
  client_id?: string | null;
  assignee_id?: string | null;
  created_by?: string | null;
  attachments: Array<{ name: string; path: string; size?: number }>;
  first_response_at?: string | null;
  resolved_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface TicketComment {
  id: string;
  ticket_id: string;
  author_id: string;
  body: string;
  is_internal: boolean;
  attachments: Array<{ name: string; path: string; size?: number }>;
  created_at: string;
}

export type InvoiceStatus = 'draft' | 'sent' | 'partially_paid' | 'paid' | 'overdue' | 'void';

export interface Invoice {
  id: string;
  invoice_no: string;
  client_id: string;
  deal_id?: string | null;
  currency: CurrencyCode;
  issue_date: string;
  due_date?: string | null;
  subtotal: number;
  discount_amount: number;
  tax_rate: number;
  tax_amount: number;
  total: number;
  amount_paid: number;
  status: InvoiceStatus;
  notes?: string | null;
  sent_at?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface InvoiceItem {
  id: string;
  invoice_id: string;
  description: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  sort_order: number;
}

export type PaymentMethod = 'bank_transfer' | 'cash' | 'cheque' | 'card' | 'esewa' | 'khalti' | 'other';

export interface Payment {
  id: string;
  invoice_id: string;
  amount: number;
  paid_on: string;
  method: PaymentMethod;
  reference?: string | null;
  recorded_by?: string | null;
  created_at: string;
}

export interface IncentiveRule {
  id: string;
  name: string;
  department_id: string;
  rule: Record<string, unknown>;
  is_active: boolean;
  effective_from: string;
  effective_to?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

// ============================================================================
// Employee Self-Service Profile Types (Migration 007)
// ============================================================================

export type EmployeeDocumentType =
  | 'pan_card'
  | 'citizenship'
  | 'passport'
  | 'academic_certificate'
  | 'bank_details'
  | 'other';

export const EMPLOYEE_DOCUMENT_TYPE_LABELS: Record<EmployeeDocumentType, string> = {
  pan_card: 'PAN Card',
  citizenship: 'Citizenship',
  passport: 'Passport',
  academic_certificate: 'Academic Certificate',
  bank_details: 'Bank Details',
  other: 'Other Document',
};

export type AllowedEmployeeFileMime = 'application/pdf' | 'image/jpeg' | 'image/png';

export type EmployeeDocumentStatus = 'pending' | 'verified' | 'rejected';

export interface EmployeeDocument {
  id: string;
  user_id: string;
  document_type: EmployeeDocumentType;
  file_name: string;
  storage_path: string;
  mime_type: AllowedEmployeeFileMime;
  file_size_bytes: number;
  status?: EmployeeDocumentStatus | null;
  uploaded_at: string;
  updated_at: string;
}

export interface EmployeeContract {
  id: string;
  user_id: string;
  title: string;
  file_name: string;
  storage_path: string;
  mime_type: AllowedEmployeeFileMime;
  file_size_bytes: number;
  effective_from?: string | null;
  effective_to?: string | null;
  uploaded_by?: string | null;
  created_at: string;
  updated_at: string;
}

export type EmployeeKpiStatus = 'achieved' | 'in_progress' | 'not_started';

export interface EmployeeKpiItem {
  id: string;
  label: string;
  formattedTarget: string;
  formattedProgress: string | null;
  progressPct: number | null;
  status: EmployeeKpiStatus | null;
}

export interface EmployeeLeaveSummaryItem {
  id: string;
  leaveTypeName: string;
  startDate: string;
  endDate: string;
  days: number;
  status: LeaveRequestStatus;
  reason?: string;
}

export interface EmployeeWorkSummary {
  month: string; // YYYY-MM
  year: number;
  workingDays: {
    daysWorked: number;
    scheduledWorkingDays: number;
    loggedDates: string[];
    hasAttendanceSource: boolean;
  };
  kpis: EmployeeKpiItem[];
  leave: {
    year: number;
    leaveTakenDays: number;
    leaveRemainingDays: number | null;
    hasBalanceAllocation: boolean;
    requests: EmployeeLeaveSummaryItem[];
  };
}

export type EmailProvisioningRequestStatus =
  | 'pending'
  | 'provisioned'
  | 'rejected'
  | 'cancelled';

export type WelcomeEmailStatus = 'not_sent' | 'sent' | 'failed';

export interface EmailProvisioningRequest {
  id: string;
  full_name: string;
  requested_company_email?: string | null;
  personal_email: string;
  phone?: string | null;
  job_title?: string | null;
  department_id: string;
  department_code: DepartmentCode;
  org_role?: OrgRole;
  requested_by: string;
  requested_by_name?: string | null;
  notes?: string | null;
  status: EmailProvisioningRequestStatus;
  provisioned_email?: string | null;
  provisioned_user_id?: string | null;
  provisioned_by?: string | null;
  provisioned_at?: string | null;
  welcome_email_status: WelcomeEmailStatus;
  welcome_email_error?: string | null;
  rejection_reason?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateEmailProvisioningRequestInput {
  fullName: string;
  requestedCompanyEmail: string;
  personalEmail: string;
  departmentCode: DepartmentCode;
  orgRole?: OrgRole;
  jobTitle?: string;
  phone?: string;
  notes?: string;
  requestedBy?: string;
}

export interface ProvisionEmployeeEmailInput {
  requestId?: string;
  companyEmail: string;
  password: string;
  fullName: string;
  personalEmail: string;
  departmentCode: DepartmentCode;
  orgRole?: OrgRole;
  jobTitle?: string;
  phone?: string;
}

export interface ProvisionEmployeeEmailResult {
  userId: string;
  companyEmail: string;
  personalEmail: string;
  departmentCode: DepartmentCode;
  orgRole?: OrgRole;
  welcomeEmailStatus: WelcomeEmailStatus;
  welcomeEmailError?: string | null;
  profile: Profile;
}

export interface AddTeamUserInput {
  fullName: string;
  companyEmail: string;
  password: string;
  departmentCode: DepartmentCode;
  orgRole?: OrgRole;
  personalEmail?: string;
  jobTitle?: string;
  phone?: string;
}




