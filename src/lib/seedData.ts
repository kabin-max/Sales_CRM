import type {
  Activity,
  AuditLog,
  Client,
  CrmSettings,
  DailyProgressLog,
  DepartmentTarget,
  EmployeeHandover,
  EmailProvisioningRequest,
  EmployeeContract,
  EmployeeDocument,
  EmployeeTarget,
  HandoffTask,
  IncentiveRequest,
  Lead,
  LeadActivity,
  LeadNote,
  LeaveBalance,
  LeaveRequest,
  LeaveType,
  InternalRequest,
  OwnershipTransfer,
  OwnershipHistoryEntry,
  PriceSettings,
  ProductItem,
  Profile,
  Quotation,
  QuotationItem,
  QuoteEvent,
  SalesTarget,
  UserInvitation,
  WorkspaceInternalRequest,
  WeeklyReport,
  WorkspaceLeaveRequest,
} from '@/types/crm';

export interface CrmDatabaseState {
  settings: CrmSettings;
  profiles: Profile[];
  invitations: UserInvitation[];
  clients: Client[];
  activities: Activity[];
  dailyLogs: DailyProgressLog[];
  targets: SalesTarget[];
  departmentTargets: DepartmentTarget[];
  transfers: OwnershipTransfer[];
  handovers: EmployeeHandover[];
  ownershipHistory: OwnershipHistoryEntry[];
  auditLogs: AuditLog[];
  products: ProductItem[];
  priceSettings: PriceSettings;
  quotations: Quotation[];
  quotationItems: QuotationItem[];
  quoteEvents: QuoteEvent[];
  leads: Lead[];
  leadNotes: LeadNote[];
  leadActivities: LeadActivity[];
  handoffTasks: HandoffTask[];
  employeeDocuments: EmployeeDocument[];
  employeeContracts: EmployeeContract[];
  employeeTargets: EmployeeTarget[];
  emailProvisioningRequests: EmailProvisioningRequest[];
  leaveTypes: LeaveType[];
  leaveBalances: LeaveBalance[];
  leaveRequests: LeaveRequest[];
  internalRequests: InternalRequest[];
  workspaceLeaveRequests: WorkspaceLeaveRequest[];
  workspaceInternalRequests: WorkspaceInternalRequest[];
  incentiveRequests: IncentiveRequest[];
  weeklyReports: WeeklyReport[];
}

export function createEmptyDatabaseState(): CrmDatabaseState {
  const nowIso = new Date().toISOString();
  const parsedFx = Number(import.meta.env.VITE_DEFAULT_USD_TO_NPR);
  const fx = Number.isFinite(parsedFx) && parsedFx > 0 ? parsedFx : 135.5;
  const tz = import.meta.env.VITE_APP_TIMEZONE?.trim() || 'Asia/Kathmandu';

  const priceSettings: PriceSettings = {
    id: 1,
    distributor_discount_pct: 8,
    remittance_fx_pct: 15,
    minimum_margin_pct: 10,
    discount_limit_pct: 10,
    auto_send_ceiling_npr: 500000,
    validity_days_default: 15,
    validity_days_aws: 7,
    nrb_selling_rate: fx,
    quote_terms_text:
      '1. Validity: 15 days from issuance (7 days for AWS lines subject to USD FX fluctuations).\n' +
      '2. Payment Terms: 100% advance for AWS resale credits and SaaS subscriptions; 50% advance for DevOps and consulting milestones.\n' +
      '3. Tax: Prices quoted are subject to 13% Nepal Value Added Tax (VAT) unless statutory exemption certificate is provided.\n' +
      '4. Currency & Exchange: AWS consumption is denominated in USD and invoiced in NPR at the prevailing NRB selling rate on date of invoice.\n' +
      '5. Acceptance: Acceptance of this quotation via digital signature or written confirmation forms a binding agreement.',
    effective_from: nowIso.slice(0, 10),
    updated_at: nowIso,
    updated_by: '',
  };

  // Official leave types defined in supabase/migrations/005_employee_platform.sql
  const leaveTypes: LeaveType[] = [
    {
      id: 'lt-annual',
      code: 'annual',
      name: 'Annual leave',
      default_days: 18,
      requires_balance: true,
      is_active: true,
      created_at: nowIso,
    },
    {
      id: 'lt-sick',
      code: 'sick',
      name: 'Sick leave',
      default_days: 12,
      requires_balance: true,
      is_active: true,
      created_at: nowIso,
    },
    {
      id: 'lt-unpaid',
      code: 'unpaid',
      name: 'Unpaid leave',
      default_days: 0,
      requires_balance: false,
      is_active: true,
      created_at: nowIso,
    },
  ];

  return {
    settings: {
      id: 1,
      company_name: 'Digo Solution',
      default_usd_to_npr: fx,
      timezone: tz,
      updated_at: nowIso,
    },
    profiles: [],
    invitations: [],
    clients: [],
    activities: [],
    dailyLogs: [],
    targets: [],
    departmentTargets: [],
    transfers: [],
    handovers: [],
    ownershipHistory: [],
    auditLogs: [],
    products: [],
    priceSettings,
    quotations: [],
    quotationItems: [],
    quoteEvents: [],
    leads: [],
    leadNotes: [],
    leadActivities: [],
    handoffTasks: [],
    employeeDocuments: [],
    employeeContracts: [],
    employeeTargets: [],
    emailProvisioningRequests: [],
    leaveTypes,
    leaveBalances: [],
    leaveRequests: [],
    internalRequests: [],
    workspaceLeaveRequests: [],
    workspaceInternalRequests: [],
    incentiveRequests: [],
    weeklyReports: [],
  };
}
