export type DepartmentCode = 'admin' | 'marketing' | 'hr' | 'sales' | 'finance' | 'support';

/** Admin management dashboard domains (employee portal departments + management-only domains). */
export type AdminDepartmentSlug =
  | 'sales'
  | 'marketing'
  | 'hr'
  | 'finance'
  | 'support'
  | 'operations'
  | 'workspace';

export type TargetLifecycleStatus = 'active' | 'paused' | 'archived';
export type TargetProgressStatus = 'achieved' | 'on_track' | 'at_risk' | 'behind' | 'not_set';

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

/** Canonical lead status labels shared by employee, board and admin UI. */
export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  new: 'New',
  contacted: 'Spoken',
  qualified: 'Interested',
  converted: 'Onboarded',
  disqualified: 'Not Interested',
};

/** Board column order (left → right). `converted` is system-only via Convert. */
export const LEAD_PIPELINE_COLUMNS: readonly LeadStatus[] = [
  'new',
  'contacted',
  'qualified',
  'converted',
  'disqualified',
];

export type LeadPriority = 'low' | 'medium' | 'high' | 'urgent';

export const LEAD_PRIORITY_LABELS: Record<LeadPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

/** Statuses a user may set manually. `converted` is system-only via Convert. */
export const LEAD_MANUAL_STATUSES: readonly LeadStatus[] = [
  'new',
  'contacted',
  'qualified',
  'disqualified',
];

export function isLeadManualStatus(status: LeadStatus): boolean {
  return (LEAD_MANUAL_STATUSES as readonly string[]).includes(status);
}

/**
 * Allowed manual transitions on the pipeline board.
 * `converted` is intentionally absent — only the Convert action may set it.
 * `disqualified` may transition back to an open status via Reopen (reason required).
 */
export const LEAD_STATUS_TRANSITIONS: Record<LeadStatus, readonly LeadStatus[]> = {
  new: ['contacted', 'qualified', 'disqualified'],
  contacted: ['new', 'qualified', 'disqualified'],
  qualified: ['contacted', 'disqualified'],
  converted: [],
  disqualified: ['new', 'contacted', 'qualified'],
};

export function isValidLeadStatusTransition(from: LeadStatus, to: LeadStatus): boolean {
  return LEAD_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

export function transitionRequiresReason(from: LeadStatus, to: LeadStatus): boolean {
  if (to === 'disqualified') return true;
  return from === 'disqualified';
}
export interface LeadBoardQuery {
  search?: string;
  interest?: LeadInterest | 'all';
  source?: LeadSource | 'all';
  ownerId?: string;
  dateFrom?: string;
  dateTo?: string;
  overdueOnly?: boolean;
  /** Max leads per column (default 25). */
  perStatus?: number;
  /** Per-column offset map for "load more". */
  cursorByStatus?: Partial<Record<LeadStatus, number>>;
}

export interface LeadBoardColumn {
  status: LeadStatus;
  label: string;
  totalCount: number;
  leads: Lead[];
  nextCursor: number | null;
}

export type LeadNoteKind = 'note' | 'system';

export interface LeadNote {
  id: string;
  lead_id: string;
  author_id: string;
  body: string;
  kind: LeadNoteKind;
  created_at: string;
  updated_at: string;
  is_deleted: boolean;
}

export type LeadActivityType =
  | 'created'
  | 'status_changed'
  | 'note_added'
  | 'followup_added'
  | 'followup_completed'
  | 'field_edited'
  | 'reassigned'
  | 'converted'
  | 'denied'
  | 'reopened';

export interface LeadActivity {
  id: string;
  lead_id: string;
  actor_id: string;
  type: LeadActivityType;
  body: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface LeadTimelineItem {
  id: string;
  lead_id: string;
  actor_id: string;
  type: LeadActivityType;
  body: string;
  created_at: string;
  metadata?: Record<string, unknown>;
}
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
  /** Pipeline board fields (Phase A+). */
  priority?: LeadPriority;
  expected_value_npr?: number;
  tags?: string[];
  board_position?: number;
  denied_reason?: string | null;
  denied_at?: string | null;
  denied_by?: string | null;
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
  client_id: string;
  client_name: string;
  company_name: string;
  /** Onboarded value of the client this task was created for (NPR). */
  value_npr: number;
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
  /** Set when a Team Lead marks the employee as leaving (handover pending). */
  leaving_marked_at?: string | null;
  leaving_marked_by?: string | null;
  leaving_note?: string | null;
  /** Set only by the local development seed script (never by production auth). */
  dev_seed_id?: string;
  /** PBKDF2 hash used only by the development credential login form. */
  dev_test_password_hash?: string;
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
  /** City copied from the originating lead (kept synced with address). */
  city?: string;
  /** Service interests copied from the originating lead. */
  services?: LeadInterest[];
  pan?: string | null;
  /** 1:1 link back to the lead this client was converted from. */
  source_lead_id?: string | null;
  /** Timestamp of conversion from lead. */
  converted_at?: string | null;
  /** Value agreed when the client was onboarded (NPR). Drives sales earnings. */
  onboarded_value_npr?: number | null;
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

export interface Activity {
  id: string;
  /** Nullable when the activity is scheduled against a lead. */
  client_id: string | null;
  clientId?: string | null;
  /** Set when the activity is scheduled against a lead (retained after convert). */
  lead_id?: string | null;
  leadId?: string | null;
  user_id: string;
  performedBy?: string;
  type: ActivityType;
  outcome?: string | null;
  summary: string;
  title?: string;
  description?: string;
  /** Follow-up meeting/call note, kept separate from completion outcome. */
  notes?: string | null;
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

export interface ConvertLeadResult {
  client: Client;
  lead: Lead;
  alreadyConverted: boolean;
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

/**
 * Query for the daily-report history API. `userId` may only target another
 * user when the caller is an administrator; non-admin callers are forced to
 * (or rejected for) their own id by the service layer.
 */
export interface DailyProgressReportQuery {
  userId?: string;
  /** Exact report date (YYYY-MM-DD). */
  logDate?: string;
  /** Inclusive lower bound (YYYY-MM-DD). */
  fromDate?: string;
  /** Inclusive upper bound (YYYY-MM-DD). */
  toDate?: string;
  /** 1-based page number. */
  page?: number;
  pageSize?: number;
}

export interface DailyProgressReportPage {
  logs: DailyProgressLog[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  /** Whose reports were returned. */
  userId: string;
  /** True when the requested user is the signed-in actor. */
  isOwn: boolean;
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
  /** Clients onboarded in the requested month (what the monthly targets measure). */
  monthOnboardedClientsCount: number;
  activeLeadsCount: number;
  confirmedEarningNpr: number;
  /** Onboarded value of clients converted in the requested month. */
  monthConfirmedEarningNpr: number;
  /** Full value of this person's open leads. */
  openLeadsValueNpr: number;
  /** The share of `openLeadsValueNpr` counted as likely (see leadValue.ts). */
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
  sourceType: 'task' | 'followup';
  recordId: string;
  /** Lead associated with the event (set for lead follow-up/task events). */
  leadId?: string | null;
  date: string; // YYYY-MM-DD
  title: string;
  clientOrCompany: string;
  ownerId: string;
  ownerName: string;
  status: CalendarEventStatus;
  leadText?: string;
  otherStatusLabel?: string;
  description: string;
}

export interface CalendarDayCell {
  dateStr: string | null;
  dayNum: number | null;
}

export type CalendarViewMode = 'month' | 'week' | 'day';

export interface CalendarDateRange {
  from: string;
  to: string;
}

/** Local-date key (YYYY-MM-DD) using the browser's calendar, not UTC. */
export function toCalendarDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDaysToDateKey(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + days);
  return toCalendarDateKey(date);
}

/** Sunday-first week range containing `dateKey`. */
export function getCalendarWeekRange(dateKey: string): CalendarDateRange {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  const start = new Date(date);
  start.setDate(date.getDate() - date.getDay());
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return { from: toCalendarDateKey(start), to: toCalendarDateKey(end) };
}

/** Month grid cells (Sunday-first) with leading blanks. */
export function buildCalendarMonthCells(monthDate: Date): CalendarDayCell[] {
  const year = monthDate.getFullYear();
  const month = monthDate.getMonth();
  const firstDayOfWeek = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < firstDayOfWeek; i += 1) {
    cells.push({ dateStr: null, dayNum: null });
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({
      dateStr: `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      dayNum: day,
    });
  }
  return cells;
}

/** Seven day keys for the week containing `dateKey`. */
export function getCalendarWeekDays(dateKey: string): string[] {
  const { from } = getCalendarWeekRange(dateKey);
  return Array.from({ length: 7 }, (_, index) => addDaysToDateKey(from, index));
}

export function isCalendarEventOverdue(
  event: Pick<CalendarScheduleEvent, 'date' | 'status'>,
  todayKey: string
): boolean {
  return (
    event.date < todayKey && event.status !== 'done' && event.status !== 'cancelled'
  );
}

export function groupCalendarEventsByDate(
  events: CalendarScheduleEvent[]
): Map<string, CalendarScheduleEvent[]> {
  const map = new Map<string, CalendarScheduleEvent[]>();
  for (const event of events) {
    const list = map.get(event.date) || [];
    list.push(event);
    map.set(event.date, list);
  }
  for (const list of map.values()) {
    list.sort((a, b) => a.title.localeCompare(b.title));
  }
  return map;
}

export interface OwnershipTransfer {
  id: string;
  from_user_id: string;
  to_user_id: string;
  transferred_by: string;
  clients_count: number;
  tasks_count: number;
  affected_record_ids: {
    clients: string[];
    tasks: string[];
  };
  reason: string;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Employee handover (offboarding): moving a departing employee's work
// ---------------------------------------------------------------------------

/** Where a handed-over record lives. */
export type HandoverSource = 'crm' | 'marketing' | 'support';

/** What kind of record moved. Each maps to one owner field. */
export type HandoverItemKind =
  | 'client' // clients.owner_id
  | 'deal' // deals.owner_id (open deals)
  | 'lead' // leads.owner_id
  | 'activity' // activities.user_id (upcoming meetings, open follow-ups and tasks)
  | 'intro_task' // a drafted "meet your new contact" task created by the handover
  | 'project' // dm_projects.owner_id / member_ids
  | 'dm_task' // dm_tasks.assignee_id
  | 'content' // social_contents.creator_id
  | 'ticket'; // support_tickets.assigned_to

export interface HandoverItem {
  source: HandoverSource;
  kind: HandoverItemKind;
  record_id: string;
  label: string;
  from_user_id: string;
  to_user_id: string;
  /** Marketing projects: the receiver was already on the team before the handover. */
  to_was_member?: boolean;
}

export type HandoverStatus = 'completed' | 'undone';

export interface EmployeeHandover {
  id: string;
  from_user_id: string;
  from_user_name?: string | null;
  performed_by: string;
  performed_by_name?: string | null;
  department_code: string | null;
  reason: string;
  status: HandoverStatus;
  items: HandoverItem[];
  recipient_ids: string[];
  /** Count of moved records per kind, e.g. { client: 3, lead: 5 }. */
  counts: Partial<Record<HandoverItemKind, number>>;
  draft_client_intro: boolean;
  undo_deadline: string;
  undone_at?: string | null;
  undone_by?: string | null;
  created_at: string;
  updated_at?: string;
}

/** "Owned by X until <date>" trail for a record that changed hands. */
export interface OwnershipHistoryEntry {
  id: string;
  record_table: 'clients' | 'deals' | 'leads' | 'activities';
  record_id: string;
  from_user_id: string;
  from_user_name?: string | null;
  to_user_id: string;
  to_user_name?: string | null;
  owned_until: string;
  handover_id: string | null;
  created_at: string;
  /**
   * Local dev DB only: set when the handover is undone. The entry is kept so
   * the undo reaches other browsers (a deleted row would come back on sync).
   */
  undone_at?: string | null;
  updated_at?: string;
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
  department_code?: AdminDepartmentSlug;
  period_type: TargetPeriodType;
  period_start: string;
  metric: string;
  target_value: number;
  status?: TargetLifecycleStatus;
  notes?: string | null;
  set_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DepartmentTarget {
  id: string;
  department_code: AdminDepartmentSlug;
  period_type: TargetPeriodType;
  period_start: string;
  metric: string;
  target_value: number;
  status: TargetLifecycleStatus;
  notes?: string | null;
  set_by: string | null;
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
 *
 * `deptCode` is the canonical department code at creation time (Phase 0 fix for M1).
 * Filters must use `deptCode`; `dept` is kept for display only.
 */
export interface WorkspaceLeaveRequest {
  id: string;
  userId: string;
  employee: string;
  dept: string;
  /** Canonical department code — never a display name. Added Phase 0. */
  deptCode: string;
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
/**
 * Weekly report a department's Team Lead submits for one Nepal week
 * (Sunday–Saturday). One report per department per week; the Team Lead may
 * revise it until the week ends.
 */
export interface WeeklyReport {
  id: string;
  department_code: Exclude<DepartmentCode, 'admin'>;
  team_lead_id: string;
  team_lead_name: string;
  /** Sunday of the reported week, YYYY-MM-DD (Kathmandu). */
  week_start: string;
  /** Saturday of the reported week, YYYY-MM-DD (Kathmandu). */
  week_end: string;
  work_completed: string;
  pending_items: string;
  comments: string;
  submitted_at: string;
  created_at: string;
  updated_at: string;
}

/** Submission state of one department for a week, as shown to Admin. */
export interface WeeklyReportStatusRow {
  department_code: Exclude<DepartmentCode, 'admin'>;
  department_name: string;
  team_lead_id: string | null;
  team_lead_name: string | null;
  report: WeeklyReport | null;
}

export interface WorkspaceInternalRequest {
  id: string;
  userId: string;
  employee: string;
  dept: string;
  /** Canonical department code — never a display name. Added Phase 0. */
  deptCode: string;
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

export type IncentiveRequestStatus =
  | 'pending_team_lead'
  | 'forwarded_to_hr'
  | 'approved'
  | 'rejected';

export interface IncentiveTargetSnapshot {
  clientTarget: number;
  clientsAchieved: number;
  earningTargetNpr: number;
  earningAchievedNpr: number;
  targetMet: boolean;
}

export interface MyTargetProgress extends IncentiveTargetSnapshot {
  periodMonth: string;
  hasTarget: boolean;
  simulatedEarningNpr: number;
  departmentCode: DepartmentCode;
}

export interface IncentiveRequest {
  id: string;
  userId: string;
  employeeName: string;
  employeeEmail: string;
  deptCode: DepartmentCode;
  periodMonth: string;
  requestedAmountNpr?: number | null;
  note: string;
  targetSnapshot: IncentiveTargetSnapshot;
  status: IncentiveRequestStatus;
  createdAt: string;
  updatedAt: string;
  teamLeadReviewedBy?: string | null;
  teamLeadReviewedByName?: string | null;
  teamLeadReviewedAt?: string | null;
  teamLeadNote?: string | null;
  hrReviewedBy?: string | null;
  hrReviewedByName?: string | null;
  hrReviewedAt?: string | null;
  hrNote?: string | null;
  rejectionReason?: string | null;
}




