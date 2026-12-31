import { supabase, isSupabaseConfigured, assertAllowedCompanyEmail, isDesignatedAdminEmail, loginDirectoryClient } from './supabase';
import { RemoteCrmStore, connectService, toCrmError } from './crmRemote';
import { backUpBrowserRecords, withoutDatabaseRecords } from './browserRecords';
import { createLoginDirectoryLookup, mergeDirectoryProfile } from './loginDirectory';
import { createEmptyDatabaseState, type CrmDatabaseState } from './seedData';
import { recordsUnawareOfHandover } from './handover/staleOwnerGuard';
import { clearPrivateEmployeeFileVault } from './employeeProfileService';
import { getKathmanduDateString, normalizeEmail, normalizePhone } from './formatters';
import { toBikramSambat } from './nepalCalendar';
import {
  DEPARTMENTS,
  PERMISSIONS,
  assertActorHasPermission,
  departmentDisplayName,
  normalizeDepartmentCode,
  rbacService,
  resolveDepartmentCode,
  resolveOrgRole,
  resolvePermissions,
} from './rbac';
import { cmsService } from './cmsService';
import { loadSavedGoogleSession } from './googleAuth';
import {
  hasAdminAuthoredProfileEvent,
  shouldAdoptRemoteProfile,
  type ProfileAuditEntry,
} from './profileAuthority';
import {
  type Activity,
  type ActivityType,
  type AddTeamUserInput,
  type AuditAction,
  type AuditLog,
  type BusinessLine,
  type CalendarEventStatus,
  type CalendarScheduleEvent,
  type Client,
  type ConvertLeadResult,
  type CreateEmailProvisioningRequestInput,
  type CrmSettings,
  type CurrencyCode,
  type AdminDepartmentSlug,
  type DailyProgressLog,
  type DailyProgressReportPage,
  type DailyProgressReportQuery,
  type DepartmentCode,
  type DepartmentTarget,
  type DuplicateCheckResult,
  type EmailProvisioningRequest,
  type EmailProvisioningRequestStatus,
  type EmployeeTarget,
  type HandoffDepartment,
  type HandoffStatus,
  type HandoffTask,
  type HandoffTaskType,
  type IncentiveRequest,
  type InternalRequestStatus,
  type InternalRequestType,
  type Lead,
  type LeadActivity,
  type LeadBoardColumn,
  type LeadBoardQuery,
  type LeadInterest,
  type LeadNote,
  type LeadSource,
  type LeadStatus,
  type LeadTimelineItem,
  type MyTargetProgress,
  isLeadManualStatus,
  isValidLeadStatusTransition,
  LEAD_PIPELINE_COLUMNS,
  LEAD_STATUS_LABELS,
  type LeaveRequestStatus,
  type OrgRole,
  type OwnershipTransfer,
  type PriceSettings,
  type ProductItem,
  type Profile,
  type ProvisionEmployeeEmailInput,
  type ProvisionEmployeeEmailResult,
  type Quotation,
  type QuotationApprovalStatus,
  type QuotationItem,
  type QuotationStatus,
  type QuoteEvent,
  type SalesPersonPerformance,
  type SalesTarget,
  type TargetLifecycleStatus,
  type TargetPeriodType,
  type UserInvitation,
  type UserRole,
  type WeeklyReport,
  type WeeklyReportStatusRow,
  type WorkspaceInternalRequest,
  type WorkspaceLeaveRequest,
} from '@/types/crm';
import { leadFullValueNpr, leadSimulatedValueNpr } from './leadValue';
import { currentWeekStart, isWeekStart, shiftWeek, weekEndFor } from './weeklyReportWeek';
import { clearPageMemory, setPageMemoryOwner } from './pageMemory';

const STORAGE_KEY = 'digo_sales_crm_db_v5';
const ACTIVE_USER_STORAGE_KEY = 'digo_sales_crm_active_user_v1';
const LEGACY_WORKSPACE_LEAVE_KEY = 'digo_crm_leave_requests_v1';
const LEGACY_WORKSPACE_REQUESTS_KEY = 'digo_crm_internal_requests_v1';

const LEGACY_STORAGE_KEYS = [
  'digo_sales_crm_db_v4_dummy',
  'digo_sales_crm_cms_v1',
  'digo_active_persona_id',
];

let memoryFallbackState: CrmDatabaseState | null = null;
let authenticatedActorProfile: Profile | null = null;
let legacyStoragePurged = false;
const inFlightConversions = new Map<string, Promise<ConvertLeadResult>>();
let pendingDevSyncPromise: Promise<void> | null = null;

const isVitestEnv =
  import.meta.env.MODE === 'test' ||
  (typeof process !== 'undefined' && Boolean(process.env?.VITEST));

const isDevBrowserSyncEnabled =
  import.meta.env.DEV &&
  !isVitestEnv &&
  !isSupabaseConfigured &&
  typeof window !== 'undefined' &&
  typeof fetch === 'function';

function canonicalizeProfileRecord(p: Profile): Profile {
  const canonDept = resolveDepartmentCode(p);
  const canonOrgRole: OrgRole | undefined =
    canonDept === 'admin' || p.org_role === 'admin'
      ? 'admin'
      : p.org_role === 'team_lead' || p.org_role === 'employee'
        ? p.org_role
        : undefined;
  const effectiveDept: DepartmentCode = canonOrgRole === 'admin' ? 'admin' : canonDept;
  return {
    ...p,
    role: effectiveDept,
    department_code: effectiveDept,
    department_id: effectiveDept,
    ...(canonOrgRole ? { org_role: canonOrgRole } : {}),
    fullName: p.full_name,
  };
}

function mergeAuditLogLists(
  existingLogs: AuditLog[],
  incomingLogs: AuditLog[],
): { merged: AuditLog[]; added: boolean } {
  const byKey = new Map<string, AuditLog>();
  const makeKey = (log: ProfileAuditEntry & { id?: unknown }): string => {
    const createdAt = String(log.created_at ?? '');
    if (createdAt) {
      return `${String(log.table_name ?? '')}:${String(log.record_id ?? '')}:${String(log.action ?? '')}:${String(log.actor_id ?? '')}:${createdAt}`;
    }
    return `id:${String(log.id ?? '')}:${String(log.table_name ?? '')}:${String(log.record_id ?? '')}`;
  };
  for (const log of existingLogs) {
    byKey.set(makeKey(log), log);
  }
  let added = false;
  for (const log of incomingLogs) {
    const k = makeKey(log);
    if (!byKey.has(k)) {
      byKey.set(k, log);
      added = true;
    }
  }
  const merged = Array.from(byKey.values()).sort((a, b) => {
    const ta = Date.parse(String(a.created_at ?? '')) || 0;
    const tb = Date.parse(String(b.created_at ?? '')) || 0;
    if (tb !== ta) return tb - ta;
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  });
  return { merged, added };
}

function isSelfBootstrappedAdminProfile(state: CrmDatabaseState, prof: Profile): boolean {
  const hasSelfInsert = state.auditLogs.some(
    (log) =>
      log.table_name === 'profiles' &&
      String(log.record_id) === prof.id &&
      log.action === 'INSERT' &&
      log.actor_id === prof.id
  );
  if (!hasSelfInsert) return false;
  const email = normalizeEmail(prof.email);
  const hasAdminInvite = state.invitations.some(
    (inv) => normalizeEmail(inv.email) === email && inv.role === 'admin'
  );
  return !hasAdminInvite;
}

function mergeByIdWithTimestamp<T extends { id: string; updated_at?: string; created_at?: string }>(
  existingRows: T[],
  incomingRows: T[]
): { merged: T[]; added: boolean } {
  const byId = new Map<string, T>();
  for (const row of existingRows) byId.set(row.id, row);
  let added = false;
  for (const row of incomingRows) {
    const existing = byId.get(row.id);
    if (!existing) {
      byId.set(row.id, row);
      added = true;
      continue;
    }
    const existingTime = Date.parse(existing.updated_at || existing.created_at || '') || 0;
    const incomingTime = Date.parse(row.updated_at || row.created_at || '') || 0;
    if (incomingTime >= existingTime) byId.set(row.id, row);
  }
  return { merged: Array.from(byId.values()), added };
}

function resolveIntendedRoleForProfile(state: CrmDatabaseState, prof: Profile): UserRole {
  const email = normalizeEmail(prof.email);
  const invite = state.invitations.find((inv) => normalizeEmail(inv.email) === email);
  if (invite) return invite.role;
  const req = state.emailProvisioningRequests.find(
    (r) =>
      r.status === 'provisioned' &&
      normalizeEmail(r.provisioned_email || r.requested_company_email) === email
  );
  if (req) return req.department_code;
  return 'sales';
}

function purgeLegacyDummyStorage(): void {
  if (legacyStoragePurged) return;
  legacyStoragePurged = true;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      for (const key of LEGACY_STORAGE_KEYS) {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
}

function uid(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function ensureDesignatedAdminsPromoted(state: CrmDatabaseState): boolean {
  let promoted = false;
  const nowIso = new Date().toISOString();
  for (const prof of state.profiles) {
    const dept = normalizeDepartmentCode(prof.department_code ?? prof.role);
    if (isDesignatedAdminEmail(prof.email) && (prof.role !== 'admin' || prof.org_role !== 'admin')) {
      const oldData = structuredClone(prof);
      prof.role = 'admin';
      prof.department_code = 'admin';
      prof.org_role = 'admin';
      prof.updated_at = nowIso;
      appendAudit(state, {
        table_name: 'profiles',
        record_id: prof.id,
        action: 'UPDATE',
        actor_id: prof.id,
        old_data: oldData as unknown as Record<string, unknown>,
        new_data: prof as unknown as Record<string, unknown>,
      });
      promoted = true;
    } else if (
      !isDesignatedAdminEmail(prof.email) &&
      prof.role === 'admin' &&
      isSelfBootstrappedAdminProfile(state, prof)
    ) {
      const intendedRole = resolveIntendedRoleForProfile(state, prof);
      const oldData = structuredClone(prof);
      prof.role = intendedRole;
      prof.department_code = normalizeDepartmentCode(intendedRole) as DepartmentCode;
      prof.department_id = prof.department_code;
      prof.org_role = prof.department_code === 'admin' ? 'admin' : 'employee';
      prof.updated_at = nowIso;
      appendAudit(state, {
        table_name: 'profiles',
        record_id: prof.id,
        action: 'UPDATE',
        actor_id: prof.id,
        old_data: oldData as unknown as Record<string, unknown>,
        new_data: prof as unknown as Record<string, unknown>,
      });
      promoted = true;
    } else if (dept === 'admin' && prof.org_role !== 'admin') {
      prof.org_role = 'admin';
      promoted = true;
    }
  }
  return promoted;
}


// ---------------------------------------------------------------------------
// Team Lead weekly reports
// ---------------------------------------------------------------------------

type ReportDepartment = Exclude<DepartmentCode, 'admin'>;

const WEEKLY_REPORT_DEPARTMENTS: readonly ReportDepartment[] = DEPARTMENTS.map((d) => d.code).filter(
  (code): code is ReportDepartment => code !== 'admin'
);
const WEEKLY_REPORT_FIELD_MAX = 4000;

/**
 * Admins read every department's reports; a Team Lead reads only their own
 * department's. Returns the departments the actor may read, or throws.
 */
function weeklyReportReadScope(actor: Profile): readonly ReportDepartment[] {
  const orgRole = resolveOrgRole(actor);
  if (orgRole === 'admin') return WEEKLY_REPORT_DEPARTMENTS;
  const dept = normalizeDepartmentCode(actor.department_code ?? actor.role);
  if (orgRole === 'team_lead' && dept !== 'admin') return [dept];
  throw new Error('FORBIDDEN: Weekly reports are available to Team Leads and Administrators only.');
}

/** Validates and normalises a weekly report submission; returns the clean fields. */
function validateWeeklyReportInput(input: {
  week_start?: string;
  work_completed: string;
  pending_items?: string;
  comments?: string;
}): { weekStart: string; workCompleted: string; pendingItems: string; comments: string } {
  const thisWeek = currentWeekStart();
  const weekStart = (input.week_start || thisWeek).trim();
  if (!isWeekStart(weekStart)) {
    throw new Error('VALIDATION: The report week must start on a Sunday (YYYY-MM-DD).');
  }
  // The current week, or last week if the Team Lead is filing late.
  if (weekStart !== thisWeek && weekStart !== shiftWeek(thisWeek, -1)) {
    throw new Error('REPORT_LOCKED: Weekly reports can be submitted for this week or last week only.');
  }
  const workCompleted = (input.work_completed || '').trim();
  const pendingItems = (input.pending_items || '').trim();
  const comments = (input.comments || '').trim();
  if (workCompleted.length < 10) {
    throw new Error('VALIDATION: Summarise the work completed (at least 10 characters).');
  }
  for (const [label, value] of [
    ['Work completed', workCompleted],
    ['Pending or blocked items', pendingItems],
    ['Comments', comments],
  ] as const) {
    if (value.length > WEEKLY_REPORT_FIELD_MAX) {
      throw new Error(`VALIDATION: ${label} must be ${WEEKLY_REPORT_FIELD_MAX} characters or fewer.`);
    }
  }
  return { weekStart, workCompleted, pendingItems, comments };
}

/** Active profile for weekly-report actions, from the local directory or Supabase. */
async function resolveWeeklyReportActor(actorId: string): Promise<Profile> {
  const db = loadLocalDb();
  const local = db.profiles.find((p) => p.id === actorId);
  if (local) return requireActiveActor(db, actorId);
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.from('profiles').select('*').eq('id', actorId).maybeSingle();
    if (error) throw error;
    if (data && (data as Profile).status === 'active') return data as Profile;
  }
  throw new Error('UNAUTHORIZED: Active CRM session required.');
}

function sortWeeklyReports(list: WeeklyReport[]): WeeklyReport[] {
  return [...list].sort(
    (a, b) =>
      b.week_start.localeCompare(a.week_start) ||
      a.department_code.localeCompare(b.department_code)
  );
}

function getTeamLeadForDepartment(state: CrmDatabaseState, dept: DepartmentCode): Profile | undefined {
  return state.profiles.find(
    (p) =>
      p.status === 'active' &&
      normalizeDepartmentCode(p.department_code ?? p.role) === dept &&
      resolveOrgRole(p) === 'team_lead'
  );
}

function demoteOtherTeamLeadsInDepartment(
  state: CrmDatabaseState,
  dept: DepartmentCode,
  keepUserId: string | null,
  actorId: string
): void {
  if (dept === 'admin') return;
  const nowIso = new Date().toISOString();
  for (const prof of state.profiles) {
    if (
      normalizeDepartmentCode(prof.department_code ?? prof.role) === dept &&
      prof.id !== keepUserId &&
      prof.org_role === 'team_lead'
    ) {
      const oldData = structuredClone(prof);
      prof.org_role = 'employee';
      prof.manager_id = keepUserId;
      prof.updated_at = nowIso;
      appendAudit(state, {
        table_name: 'profiles',
        record_id: prof.id,
        action: 'UPDATE',
        actor_id: actorId,
        old_data: oldData as unknown as Record<string, unknown>,
        new_data: prof as unknown as Record<string, unknown>,
      });
    } else if (
      keepUserId &&
      normalizeDepartmentCode(prof.department_code ?? prof.role) === dept &&
      prof.id !== keepUserId &&
      prof.manager_id !== keepUserId
    ) {
      prof.manager_id = keepUserId;
      prof.updated_at = nowIso;
    }
  }
}

/**
 * Deals were removed: a client's onboarded value now drives earnings. Data
 * saved before that keeps its value by summing the client's non-lost deals.
 * The legacy `deals`/`stageHistory` arrays are dropped from the state.
 */
type LegacyDeal = {
  client_id?: string;
  stage?: string;
  is_deleted?: boolean;
  deal_value_npr?: number;
};

function migrateLegacyDealValues(parsed: Partial<CrmDatabaseState>): Client[] {
  const clients = parsed.clients ?? [];
  const legacyDeals = ((parsed as { deals?: LegacyDeal[] }).deals ?? []).filter(
    (d) => !d.is_deleted && d.stage !== 'lost'
  );
  if (legacyDeals.length === 0) return clients;
  const valueByClient = new Map<string, number>();
  for (const deal of legacyDeals) {
    if (!deal.client_id) continue;
    valueByClient.set(
      deal.client_id,
      (valueByClient.get(deal.client_id) ?? 0) + (Number(deal.deal_value_npr) || 0)
    );
  }
  return clients.map((client) =>
    client.onboarded_value_npr == null && valueByClient.has(client.id)
      ? { ...client, onboarded_value_npr: valueByClient.get(client.id)! }
      : client
  );
}

/** Handoff tasks saved before deals were removed carried `deal_value_npr`. */
function migrateLegacyHandoffTask(task: HandoffTask): HandoffTask {
  const legacy = task as HandoffTask & {
    deal_id?: string;
    deal_title?: string;
    deal_value_npr?: number;
  };
  if (legacy.value_npr != null && legacy.deal_value_npr === undefined) return task;
  const { deal_id: _id, deal_title: _title, deal_value_npr, ...rest } = legacy;
  return { ...rest, value_npr: legacy.value_npr ?? deal_value_npr ?? 0 };
}

/**
 * Supabase mode: CRM records live in the database and are only held in memory
 * here. The browser's storage keeps the employee directory and data that has
 * no database table; see withoutDatabaseRecords.
 */
const remoteStore: RemoteCrmStore | null =
  isSupabaseConfigured && supabase
    ? new RemoteCrmStore({
        client: supabase,
        empty: createEmptyDatabaseState,
        profile: (row) => canonicalizeProfileRecord(row as unknown as Profile) as unknown as Record<string, unknown>,
        onChange: cacheBrowserOnlyState,
        onNewRecords: () => {
          // Open screens reload on this event; the records are already here.
          announcingNewRecords = true;
          try {
            window.dispatchEvent(new Event('crm-data-updated'));
          } finally {
            announcingNewRecords = false;
          }
        },
      })
    : null;
let announcingNewRecords = false;
/** False while records from before the move to the database could not be backed up. */
let canReplaceBrowserCopy = true;

function cacheBrowserOnlyState(state: CrmDatabaseState): void {
  if (!canReplaceBrowserCopy) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(withoutDatabaseRecords(state)));
  } catch {
    // Storage is only a cache here; the database holds the records.
  }
}

if (remoteStore) {
  canReplaceBrowserCopy = backUpBrowserRecords(STORAGE_KEY);
  remoteStore.seed(withoutDatabaseRecords(readStoredDb()));
}

export function loadLocalDb(): CrmDatabaseState {
  return remoteStore ? remoteStore.load() : readStoredDb();
}

function readStoredDb(): CrmDatabaseState {
  purgeLegacyDummyStorage();
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CrmDatabaseState>;
        const defaults = createEmptyDatabaseState();
        const normalized: CrmDatabaseState = {
          settings: parsed.settings ?? defaults.settings,
          profiles: (parsed.profiles ?? []).map(canonicalizeProfileRecord),
          invitations: parsed.invitations ?? [],
          clients: migrateLegacyDealValues(parsed),
          activities: parsed.activities ?? [],
          dailyLogs: parsed.dailyLogs ?? [],
          targets: (parsed.targets ?? []).map((t) => {
            const { deals_won_target: legacyClientsTarget, ...rest } = t as typeof t & {
              deals_won_target?: number;
            };
            return { ...rest, clients_target: t.clients_target ?? legacyClientsTarget ?? 0 };
          }),
          departmentTargets: parsed.departmentTargets ?? [],
          transfers: parsed.transfers ?? [],
          handovers: parsed.handovers ?? [],
          ownershipHistory: parsed.ownershipHistory ?? [],
          auditLogs: parsed.auditLogs ?? [],
          products: parsed.products ?? [],
          priceSettings: parsed.priceSettings ?? defaults.priceSettings,
          quotations: parsed.quotations ?? [],
          quotationItems: parsed.quotationItems ?? [],
          quoteEvents: parsed.quoteEvents ?? [],
          leads: parsed.leads ?? [],
          leadNotes: parsed.leadNotes ?? [],
          leadActivities: parsed.leadActivities ?? [],
          handoffTasks: (parsed.handoffTasks ?? []).map(migrateLegacyHandoffTask),
          employeeDocuments: parsed.employeeDocuments ?? [],
          employeeContracts: parsed.employeeContracts ?? [],
          employeeTargets: parsed.employeeTargets ?? [],
          emailProvisioningRequests: parsed.emailProvisioningRequests ?? [],
          leaveTypes:
            parsed.leaveTypes && parsed.leaveTypes.length > 0
              ? parsed.leaveTypes
              : defaults.leaveTypes,
          leaveBalances: parsed.leaveBalances ?? [],
          leaveRequests: parsed.leaveRequests ?? [],
          internalRequests: parsed.internalRequests ?? [],
          workspaceLeaveRequests: parsed.workspaceLeaveRequests ?? [],
          workspaceInternalRequests: parsed.workspaceInternalRequests ?? [],
          incentiveRequests: parsed.incentiveRequests ?? [],
          weeklyReports: parsed.weeklyReports ?? [],
        };
        if (ensureDesignatedAdminsPromoted(normalized)) {
          memoryFallbackState = structuredClone(normalized);
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
        }
        if (backfillSalesWorkflow(normalized)) {
          memoryFallbackState = structuredClone(normalized);
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
        }
        return normalized;
      }
      const empty = createEmptyDatabaseState();
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(empty));
      return empty;
    }
  } catch {
    // Fallback to in-memory state when localStorage is unavailable
  }
  if (!memoryFallbackState) {
    memoryFallbackState = createEmptyDatabaseState();
  }
  ensureDesignatedAdminsPromoted(memoryFallbackState);
  backfillSalesWorkflow(memoryFallbackState);
  return structuredClone(memoryFallbackState);
}

export function saveLocalDb(
  state: CrmDatabaseState,
  options?: { skipDevSync?: boolean; resetDevSync?: boolean }
): void {
  if (remoteStore) {
    remoteStore.save(state, options?.skipDevSync || options?.resetDevSync);
    return;
  }
  memoryFallbackState = structuredClone(state);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore storage quota errors in restricted environments
  }
  if (isDevBrowserSyncEnabled && !options?.skipDevSync) {
    const endpoint = options?.resetDevSync ? '/__local_crm_db?reset=1' : '/__local_crm_db';
    const body = JSON.stringify(state);
    const req = (pendingDevSyncPromise ?? Promise.resolve())
      .catch(() => {})
      .then(() =>
        fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
        }).then(() => undefined)
      )
      .catch(() => {});
    pendingDevSyncPromise = req;
    void req.finally(() => {
      if (pendingDevSyncPromise === req) {
        pendingDevSyncPromise = null;
      }
    });
  }
}

/**
 * Local (non-Supabase) mode: ask the dev server to send the employee welcome
 * email, which it does through the same Resend / SES / webhook settings as the
 * HR emails. Outside the dev browser there is no server, so nothing is sent.
 */
async function sendLocalWelcomeEmail(params: {
  personalEmail: string;
  companyEmail: string;
  fullName: string;
  password: string;
  departmentName: string;
}): Promise<{ status: 'sent' | 'failed' | 'not_sent'; error: string | null }> {
  if (!isDevBrowserSyncEnabled) {
    return { status: 'not_sent', error: 'No email server in this environment.' };
  }
  const session = loadSavedGoogleSession();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (session?.accessToken) headers['x-google-access-token'] = session.accessToken;
  else if (session?.devToken) headers['x-digo-dev-token'] = session.devToken;
  try {
    const res = await fetch('/__crm_hrms/admin/welcome-email', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    const json = (await res.json().catch(() => ({}))) as {
      welcomeEmailStatus?: 'sent' | 'failed' | 'not_sent';
      welcomeEmailError?: string | null;
      error?: string;
    };
    if (!res.ok) return { status: 'failed', error: json.error || `Email server HTTP ${res.status}` };
    return { status: json.welcomeEmailStatus ?? 'failed', error: json.welcomeEmailError ?? null };
  } catch (err) {
    return { status: 'failed', error: err instanceof Error ? err.message : 'Could not reach the email server.' };
  }
}

async function syncFromDevServerDb(forceInTest = false): Promise<void> {
  if (!isDevBrowserSyncEnabled && !forceInTest) return;
  try {
    if (pendingDevSyncPromise) {
      await pendingDevSyncPromise;
    }
    const res = await fetch('/__local_crm_db', { cache: 'no-store' });
    if (!res.ok) return;
    const payload = (await res.json()) as { exists?: boolean; state?: Partial<CrmDatabaseState> };
    const db = loadLocalDb();
    if (!payload.exists || !payload.state) {
      if (db.profiles.length > 0) {
        await fetch('/__local_crm_db', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(db),
        });
      }
      return;
    }

    const remote = payload.state;
    const localByEmail = new Map(db.profiles.map((p) => [normalizeEmail(p.email), p]));
    let changed = false;

    if (Array.isArray(remote.profiles)) {
      for (const rp of remote.profiles) {
        const email = normalizeEmail(rp.email);
        if (!email) continue;
        const canonRemote = canonicalizeProfileRecord(rp);
        const lp = localByEmail.get(email);
        if (!lp) {
          db.profiles.push(canonRemote);
          localByEmail.set(email, canonRemote);
          changed = true;
          continue;
        }
        if (isDesignatedAdminEmail(email)) {
          if (
            lp.role !== 'admin' ||
            lp.org_role !== 'admin' ||
            lp.department_code !== 'admin' ||
            lp.department_id !== 'admin'
          ) {
            lp.role = 'admin';
            lp.department_code = 'admin';
            lp.department_id = 'admin';
            lp.org_role = 'admin';
            lp.job_title = canonRemote.job_title ?? lp.job_title;
            lp.phone = canonRemote.phone ?? lp.phone;
            lp.status = canonRemote.status;
            lp.updated_at = canonRemote.updated_at;
            changed = true;
          }
          continue;
        }
        const localHasAdminAudit = hasAdminAuthoredProfileEvent(
          db.auditLogs,
          lp.id,
          lp.email,
        );
        const remoteWins =
          !localHasAdminAudit ||
          shouldAdoptRemoteProfile(canonRemote, remote.auditLogs, lp, db.auditLogs);
        if (remoteWins) {
          const needsUpdate =
            lp.id !== canonRemote.id ||
            lp.role !== canonRemote.role ||
            lp.department_code !== canonRemote.department_code ||
            lp.department_id !== canonRemote.department_id ||
            lp.org_role !== canonRemote.org_role ||
            lp.full_name !== canonRemote.full_name ||
            lp.job_title !== canonRemote.job_title ||
            lp.phone !== canonRemote.phone ||
            lp.manager_id !== canonRemote.manager_id ||
            lp.status !== canonRemote.status ||
            lp.updated_at !== canonRemote.updated_at;
          if (needsUpdate) {
            lp.id = canonRemote.id;
            lp.role = canonRemote.role;
            lp.department_code = canonRemote.department_code;
            lp.department_id = canonRemote.department_id;
            lp.org_role = canonRemote.org_role;
            lp.full_name = canonRemote.full_name || lp.full_name;
            lp.fullName = lp.full_name;
            lp.job_title = canonRemote.job_title ?? lp.job_title;
            lp.phone = canonRemote.phone ?? lp.phone;
            lp.manager_id = canonRemote.manager_id ?? null;
            lp.status = canonRemote.status;
            lp.updated_at = canonRemote.updated_at;
            lp.avatar_url = canonRemote.avatar_url ?? lp.avatar_url;
            changed = true;
          }
        }
      }

      if (remote.profiles.length > 0) {
        const remoteEmails = new Set(
          remote.profiles.map((rp) => normalizeEmail(rp.email)).filter(Boolean),
        );
        const keptProfiles = db.profiles.filter((lp) => {
          const email = normalizeEmail(lp.email);
          if (!email || isDesignatedAdminEmail(email) || remoteEmails.has(email)) {
            return true;
          }
          return hasAdminAuthoredProfileEvent(db.auditLogs, lp.id, lp.email);
        });
        if (keptProfiles.length !== db.profiles.length) {
          db.profiles = keptProfiles;
          changed = true;
        }
      }
    }

    if (Array.isArray(remote.auditLogs) && remote.auditLogs.length > 0) {
      const { merged, added } = mergeAuditLogLists(db.auditLogs, remote.auditLogs);
      if (added) {
        db.auditLogs = merged;
        changed = true;
      }
    }

    const localInviteEmails = new Set(db.invitations.map((i) => normalizeEmail(i.email)));
    for (const ri of remote.invitations ?? []) {
      const email = normalizeEmail(ri.email);
      if (email && !localInviteEmails.has(email)) {
        db.invitations.push(ri);
        localInviteEmails.add(email);
        changed = true;
      }
    }

    const localReqIds = new Set(db.emailProvisioningRequests.map((r) => r.id));
    for (const rr of remote.emailProvisioningRequests ?? []) {
      if (!localReqIds.has(rr.id)) {
        db.emailProvisioningRequests.push(rr);
        localReqIds.add(rr.id);
        changed = true;
      }
    }

    const collectionsToMerge = [
      'leads',
      'clients',
      'activities',
      'dailyLogs',
      'targets',
      'departmentTargets',
      'handoffTasks',
      'transfers',
      'handovers',
      'ownershipHistory',
      // Lead history travels with a handed-over lead to the new owner's browser.
      'leadNotes',
      'leadActivities',
      'quotations',
      'quotationItems',
      'quoteEvents',
      'products',
      'employeeDocuments',
      'employeeContracts',
      'employeeTargets',
      'leaveTypes',
      'leaveBalances',
      'leaveRequests',
      'internalRequests',
      'incentiveRequests',
      'weeklyReports',
    ] as const;

    // Records handed over in another browser: take the server's copy even if
    // this browser edited its stale one later, so the handover is not undone.
    const staleHere = recordsUnawareOfHandover(remote.ownershipHistory, db.ownershipHistory);
    for (const key of ['clients', 'leads', 'activities'] as const) {
      if (staleHere[key].size === 0 || !Array.isArray(remote[key])) continue;
      const remoteById = new Map((remote[key] as Array<{ id: string }>).map((r) => [r.id, r]));
      const rows = (db[key] ?? []) as Array<{ id: string }>;
      (db as unknown as Record<string, unknown>)[key] = rows.map((row) =>
        staleHere[key].has(row.id) && remoteById.has(row.id) ? remoteById.get(row.id)! : row
      );
      changed = true;
    }

    for (const key of collectionsToMerge) {
      const remoteRows = remote[key];
      if (!Array.isArray(remoteRows)) continue;
      const currentRows = (db[key] as unknown as Array<{
        id: string;
        updated_at?: string;
        created_at?: string;
      }>) ?? [];
      const { merged, added } = mergeByIdWithTimestamp(
        currentRows,
        remoteRows as Array<{ id: string; updated_at?: string; created_at?: string }>
      );
      const changedRows =
        added ||
        merged.length !== currentRows.length ||
        merged.some((row, index) => row !== currentRows[index]);
      if (changedRows) {
        (db as unknown as Record<string, unknown>)[key] = merged;
        changed = true;
      }
    }

    db.workspaceLeaveRequests = db.workspaceLeaveRequests ?? [];
    const localLeaveById = new Map(db.workspaceLeaveRequests.map((item, idx) => [item.id, idx]));
    for (const rl of remote.workspaceLeaveRequests ?? []) {
      const idx = localLeaveById.get(rl.id);
      if (idx === undefined) {
        db.workspaceLeaveRequests.push(rl);
        localLeaveById.set(rl.id, db.workspaceLeaveRequests.length - 1);
        changed = true;
      } else {
        const existing = db.workspaceLeaveRequests[idx];
        const remoteTime = Date.parse(rl.decidedAt || rl.createdAt || '') || 0;
        const localTime = Date.parse(existing.decidedAt || existing.createdAt || '') || 0;
        if (remoteTime > localTime || (!existing.decidedAt && Boolean(rl.decidedAt))) {
          db.workspaceLeaveRequests[idx] = rl;
          changed = true;
        }
      }
    }

    db.workspaceInternalRequests = db.workspaceInternalRequests ?? [];
    const localInternalById = new Map(db.workspaceInternalRequests.map((item, idx) => [item.id, idx]));
    for (const ri of remote.workspaceInternalRequests ?? []) {
      const idx = localInternalById.get(ri.id);
      if (idx === undefined) {
        db.workspaceInternalRequests.push(ri);
        localInternalById.set(ri.id, db.workspaceInternalRequests.length - 1);
        changed = true;
      } else {
        const existing = db.workspaceInternalRequests[idx];
        const remoteTime = Date.parse(ri.updatedAt || ri.created || '') || 0;
        const localTime = Date.parse(existing.updatedAt || existing.created || '') || 0;
        if (remoteTime > localTime || (existing.status !== ri.status && Boolean(ri.updatedAt))) {
          db.workspaceInternalRequests[idx] = ri;
          changed = true;
        }
      }
    }

    if (changed) {
      ensureDesignatedAdminsPromoted(db);
      saveLocalDb(db, { skipDevSync: true });
    }
  } catch {
    // Ignore dev sync errors when offline
  }
}

const DEV_PULL_MIN_INTERVAL_MS = 2000;
let lastDevPullAt = 0;
let devPullInFlight: Promise<void> | null = null;

/**
 * Pulls changes made in other browsers (for example a Team Lead handing a
 * client to this employee) before an employee screen reads its own records.
 * Concurrent callers share one request, and it runs at most every 2 s unless
 * `fresh` is set: writes pass it so they are checked against the latest owner.
 */
function pullFromDevServerDb(fresh = false): Promise<void> {
  if (remoteStore) return fresh ? remoteStore.refresh(true) : remoteStore.refreshForRead();
  if (!isDevBrowserSyncEnabled) return Promise.resolve();
  if (devPullInFlight) return devPullInFlight;
  if (!fresh && Date.now() - lastDevPullAt < DEV_PULL_MIN_INTERVAL_MS) return Promise.resolve();
  const readStored = () => {
    try {
      return window.localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  };
  const before = readStored();
  devPullInFlight = syncFromDevServerDb().finally(() => {
    lastDevPullAt = Date.now();
    devPullInFlight = null;
    // Open screens reload on this event; only fire it when something arrived.
    if (readStored() !== before) window.dispatchEvent(new Event('crm-data-updated'));
  });
  return devPullInFlight;
}

/**
 * Sales writes that act on a client, lead or task with a permission check
 * against its current owner. In the local dev DB each browser has its own
 * copy, so they first pull: a departing employee whose browser has not yet
 * seen a handover is then refused instead of editing (and re-owning) the
 * record. The dev server's merge refuses whatever still slips through.
 */
const OWNER_CHECKED_WRITES = [
  'createActivity',
  'completeActivity',
  'rescheduleActivity',
  'scheduleFollowUp',
  'reassignLeadOwner',
  'reassignClientOwner',
  'deleteClient',
  'createQuotation',
  'convertLead',
  'updateLead',
  'transitionLeadStatus',
  'denyLead',
  'reopenLead',
  'completeLeadFollowUp',
  'addLeadNote',
  'deleteLeadNote',
  'deleteLead',
] as const;

if (isDevBrowserSyncEnabled) {
  // Coming back to the tab picks up work handed over from another browser.
  const onReturn = () => {
    if (document.visibilityState === 'visible') void pullFromDevServerDb();
  };
  window.addEventListener('focus', onReturn);
  document.addEventListener('visibilitychange', onReturn);
}

if (remoteStore) {
  // Handovers and other actions that write through their own database function
  // announce themselves with this event: read again before the screens do.
  window.addEventListener('crm-data-updated', () => {
    if (!announcingNewRecords) remoteStore.markStale();
  });
}

export function resetLocalDb(): CrmDatabaseState {
  clearPrivateEmployeeFileVault();
  authenticatedActorProfile = null;
  clearPageMemory();
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(ACTIVE_USER_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
  const empty = createEmptyDatabaseState();
  saveLocalDb(empty, { resetDevSync: true });
  return empty;
}

export function setAuthenticatedActorProfile(profile: Profile | null): void {
  const canonical = profile ? canonicalizeProfileRecord(profile) : null;
  remoteStore?.setActor(canonical?.id ?? null);
  setPageMemoryOwner(canonical);
  authenticatedActorProfile = canonical ? structuredClone(canonical) : null;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (canonical) {
        window.localStorage.setItem(ACTIVE_USER_STORAGE_KEY, canonical.id);
      } else {
        window.localStorage.removeItem(ACTIVE_USER_STORAGE_KEY);
      }
    }
  } catch {
    // ignore
  }
  if (canonical) {
    const db = loadLocalDb();
    const normEmail = normalizeEmail(canonical.email);
    const idx = db.profiles.findIndex(
      (p) => p.id === canonical.id || (normEmail && normalizeEmail(p.email) === normEmail),
    );
    if (idx >= 0) {
      db.profiles[idx] = canonicalizeProfileRecord({ ...db.profiles[idx], ...structuredClone(canonical) });
    } else {
      db.profiles.push(structuredClone(canonical));
    }
    saveLocalDb(db, { skipDevSync: true });
  }
}

/**
 * The directory view of a profile for `actor`. HR leaving notes are only for
 * Admin, HR, the profile's own department Team Lead and the person themself;
 * the dev credential hash never leaves the store.
 */
function toDirectoryProfileForActor(actor: Profile, profile: Profile): Profile {
  const copy = structuredClone(profile);
  delete copy.dev_test_password_hash;
  const actorRole = resolveOrgRole(actor);
  const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
  const canSeeHrNotes =
    actorRole === 'admin' ||
    actorDept === 'hr' ||
    actor.id === profile.id ||
    (actorRole === 'team_lead' && normalizeDepartmentCode(profile.department_code ?? profile.role) === actorDept);
  if (!canSeeHrNotes) {
    delete copy.leaving_note;
    delete copy.leaving_marked_at;
    delete copy.leaving_marked_by;
  }
  return copy;
}

/** A public.incentive_requests row (migration 036) in the app's shape. */
function toIncentiveRequest(row: Record<string, unknown>): IncentiveRequest {
  const text = (key: string) => (row[key] as string | null) ?? null;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    employeeName: String(row.employee_name),
    employeeEmail: String(row.employee_email),
    deptCode: normalizeDepartmentCode(String(row.dept_code)) as DepartmentCode,
    periodMonth: String(row.period_month),
    requestedAmountNpr: row.requested_amount_npr == null ? null : Number(row.requested_amount_npr),
    note: text('note') ?? '',
    targetSnapshot: row.target_snapshot as IncentiveRequest['targetSnapshot'],
    status: row.status as IncentiveRequest['status'],
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    teamLeadReviewedBy: text('team_lead_reviewed_by'),
    teamLeadReviewedByName: text('team_lead_reviewed_by_name'),
    teamLeadReviewedAt: text('team_lead_reviewed_at'),
    teamLeadNote: text('team_lead_note'),
    hrReviewedBy: text('hr_reviewed_by'),
    hrReviewedByName: text('hr_reviewed_by_name'),
    hrReviewedAt: text('hr_reviewed_at'),
    hrNote: text('hr_note'),
    rejectionReason: text('rejection_reason'),
  };
}

function requireActiveActor(db: CrmDatabaseState, actorId: string): Profile {
  const actor = db.profiles.find((p) => p.id === actorId);
  if (!actor) {
    throw new Error('UNAUTHORIZED: Active CRM session required.');
  }
  if (actor.status !== 'active') {
    throw new Error('ACCOUNT_DEACTIVATED: Your account has been deactivated by an Administrator.');
  }
  return actor;
}

function requireAdminActor(db: CrmDatabaseState, actorId: string): Profile {
  const actor = requireActiveActor(db, actorId);
  if (resolveOrgRole(actor) !== 'admin') {
    throw new Error('FORBIDDEN: Administrator permission is required for this action.');
  }
  return actor;
}

function requireAdminOrTeamLeadActor(db: CrmDatabaseState, actorId: string): Profile {
  const actor = requireActiveActor(db, actorId);
  const orgRole = resolveOrgRole(actor);
  if (orgRole !== 'admin' && orgRole !== 'team_lead') {
    throw new Error('FORBIDDEN: Team Lead or Administrator permission is required for this action.');
  }
  return actor;
}

function requireHrOrAdminActor(db: CrmDatabaseState, actorId: string): Profile {
  const actor = requireActiveActor(db, actorId);
  const context = assertActorHasPermission(actor, PERMISSIONS.EMPLOYEE_EDIT_HR, {
    message: 'FORBIDDEN: HR or Administrator permission is required for this action.',
  });
  if (context.orgRole !== 'admin' && context.department !== 'hr') {
    throw new Error('FORBIDDEN: HR or Administrator permission is required for this action.');
  }
  return actor;
}

/** HR employees + HR Team Lead + Admin may submit hire requests. */
function requireHireRequestActor(db: CrmDatabaseState, actorId: string): Profile {
  const actor = requireActiveActor(db, actorId);
  const context = assertActorHasPermission(actor, PERMISSIONS.HIRE_REQUEST_CREATE, {
    message: 'FORBIDDEN: Only HR can submit employee hire requests.',
  });
  if (context.orgRole !== 'admin' && context.department !== 'hr') {
    throw new Error('FORBIDDEN: Only HR can submit employee hire requests.');
  }
  return actor;
}

/** HR employees + HR Team Lead + Admin may read/approve leave; TLs may only view/comment. */
function requireLeaveApproverActor(db: CrmDatabaseState, actorId: string): Profile {
  const actor = requireActiveActor(db, actorId);
  const context = assertActorHasPermission(actor, PERMISSIONS.LEAVE_APPROVE, {
    message: 'FORBIDDEN: Only HR can approve or reject leave requests.',
  });
  if (context.orgRole !== 'admin' && context.department !== 'hr') {
    throw new Error('FORBIDDEN: Only HR can approve or reject leave requests.');
  }
  return actor;
}

function getScopedUserIdsForActor(db: CrmDatabaseState, actor: Profile): Set<string> | null {
  const orgRole = resolveOrgRole(actor);
  if (orgRole === 'admin') return null;
  if (orgRole === 'team_lead') {
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const ids = new Set<string>(
      db.profiles
        .filter((p) => normalizeDepartmentCode(p.department_code ?? p.role) === actorDept)
        .map((p) => p.id)
    );
    ids.add(actor.id);
    return ids;
  }
  return new Set<string>([actor.id]);
}

/** Sales-only write guard: sales employee, sales team lead, or admin. */
function requireSalesOrAdminActor(db: CrmDatabaseState, actorId: string): Profile {
  const actor = requireActiveActor(db, actorId);
  const orgRole = resolveOrgRole(actor);
  const dept = normalizeDepartmentCode(actor.department_code ?? actor.role);
  if (orgRole === 'admin') return actor;
  if (dept !== 'sales') {
    throw new Error('FORBIDDEN: Only the Sales department can manage leads.');
  }
  return actor;
}

/**
 * Resolve who will own a new sales record. Employees always own their own;
 * a Sales Team Lead may assign within their team; Admin may assign to any
 * active Sales profile. Anything else is rejected rather than silently
 * creating a record no sales pipeline will show.
 */
function resolveSalesRecordOwner(
  db: CrmDatabaseState,
  actor: Profile,
  requestedOwnerId: string | null | undefined
): string {
  const orgRole = resolveOrgRole(actor);
  if (!requestedOwnerId || requestedOwnerId === actor.id) {
    // An Admin outside Sales would own a record that no Sales pipeline shows.
    if (
      orgRole === 'admin' &&
      normalizeDepartmentCode(actor.department_code ?? actor.role) !== 'sales'
    ) {
      throw new Error('OWNER_REQUIRED: Choose the Sales team member who will own this record.');
    }
    return actor.id;
  }
  if (orgRole === 'employee') return actor.id;
  const owner = db.profiles.find((p) => p.id === requestedOwnerId);
  const ownerIsActiveSales =
    owner?.status === 'active' &&
    normalizeDepartmentCode(owner.department_code ?? owner.role) === 'sales';
  if (!ownerIsActiveSales) {
    throw new Error('FORBIDDEN: Sales records can only be assigned to an active Sales team member.');
  }
  if (orgRole === 'team_lead' && !getScopedUserIdsForActor(db, actor)?.has(owner.id)) {
    throw new Error('FORBIDDEN: You can only assign records within your own team.');
  }
  return owner.id;
}

/**
 * Handoff tasks an actor may see. Shared by reads and writes so a task that is
 * hidden from someone can't be changed by them either.
 */
function visibleHandoffTasks(db: CrmDatabaseState, actor: Profile): HandoffTask[] {
  const orgRole = resolveOrgRole(actor);
  const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
  const list = db.handoffTasks || [];
  if (orgRole === 'admin') return list;
  if (actorDept === 'support' || actorDept === 'finance') {
    const queue: HandoffDepartment = actorDept === 'support' ? 'ops' : 'accounts';
    return list.filter(
      (t) =>
        t.department === queue &&
        (orgRole === 'team_lead' || !t.assigned_to || t.assigned_to === actor.id)
    );
  }
  if (actorDept === 'sales') {
    // Sales sees the delivery/billing progress of its own team's clients.
    const scopedIds = getScopedUserIdsForActor(db, actor);
    const clientIds = new Set(
      db.clients
        .filter((c) => !c.is_deleted && Boolean(scopedIds?.has(c.owner_id)))
        .map((c) => c.id)
    );
    return list.filter((t) => clientIds.has(t.client_id));
  }
  return [];
}

/** Department that works a handoff queue (and whose Team Lead assigns it). */
function handoffOwningDepartment(task: Pick<HandoffTask, 'department'>): DepartmentCode {
  return task.department === 'ops' ? 'support' : 'finance';
}

function canManageLeadRecord(db: CrmDatabaseState, actor: Profile, lead: Lead): boolean {
  const orgRole = resolveOrgRole(actor);
  if (orgRole === 'admin') return true;
  const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
  if (actorDept !== 'sales') return false;
  if (lead.owner_id === actor.id) return true;
  if (orgRole === 'team_lead') {
    const scopedIds = getScopedUserIdsForActor(db, actor);
    return Boolean(scopedIds?.has(lead.owner_id));
  }
  return false;
}

/**
 * Pipeline board write guard. The approved plan makes Admin read-only on the
 * pipeline: they may view everything (owner filter) but never mutate a lead
 * through the pipeline board. Sales employees/Team Leads may write.
 *
 * This is intentionally separate from `canManageLeadRecord`, which also
 * powers the existing `/leads` page where Admin retains its historical
 * write behavior.
 */
function requirePipelineWritableActor(db: CrmDatabaseState, actorId: string): Profile {
  const actor = requireActiveActor(db, actorId);
  const orgRole = resolveOrgRole(actor);
  if (orgRole === 'admin') {
    throw new Error('FORBIDDEN: Administrators have read-only access to the pipeline board.');
  }
  const dept = normalizeDepartmentCode(actor.department_code ?? actor.role);
  if (dept !== 'sales') {
    throw new Error('FORBIDDEN: Only the Sales department can use the pipeline.');
  }
  return actor;
}

function canManageClientRecord(db: CrmDatabaseState, actor: Profile, client: Client): boolean {
  const orgRole = resolveOrgRole(actor);
  if (orgRole === 'admin') return true;
  const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
  if (actorDept === 'finance') return true;
  if (actorDept !== 'sales') return false;
  if (client.owner_id === actor.id) return true;
  if (orgRole === 'team_lead') {
    const scopedIds = getScopedUserIdsForActor(db, actor);
    return Boolean(scopedIds?.has(client.owner_id));
  }
  return false;
}

/**
 * Validates moving a lead/client to a new owner: only Admin or a Team Lead,
 * only to an active Sales member, and a Team Lead only within their team.
 * Shared by the reassign actions and by owner changes made through edits.
 */
function requireSalesReassignTarget(
  db: CrmDatabaseState,
  actor: Profile,
  newOwnerId: string,
  recordLabel: 'Leads' | 'Clients'
): Profile {
  const orgRole = resolveOrgRole(actor);
  if (orgRole !== 'admin' && orgRole !== 'team_lead') {
    throw new Error(
      `FORBIDDEN: Only a Team Lead or Administrator can reassign ${recordLabel.toLowerCase()}.`
    );
  }
  const nextOwner = db.profiles.find((p) => p.id === newOwnerId && p.status === 'active');
  if (!nextOwner) throw new Error('Target owner not found or inactive.');
  if (normalizeDepartmentCode(nextOwner.department_code ?? nextOwner.role) !== 'sales') {
    throw new Error(`${recordLabel} can only be reassigned to Sales team members.`);
  }
  if (orgRole === 'team_lead' && !getScopedUserIdsForActor(db, actor)?.has(nextOwner.id)) {
    throw new Error('FORBIDDEN: You can only reassign within your Sales team.');
  }
  return nextOwner;
}

/** Hands a record's open follow-ups to its new owner so they show in their queue. */
function moveOpenActivitiesToOwner(
  db: CrmDatabaseState,
  field: 'lead_id' | 'client_id',
  recordId: string,
  ownerId: string,
  nowIso: string
): void {
  for (const activity of db.activities || []) {
    if (activity[field] === recordId && !activity.is_deleted && !activity.completed_at) {
      activity.user_id = ownerId;
      activity.updated_at = nowIso;
    }
  }
}

/** Whether the actor may act on an activity owned by `ownerId` (Sales scope). */
function canManageSalesActivity(db: CrmDatabaseState, actor: Profile, ownerId: string): boolean {
  const orgRole = resolveOrgRole(actor);
  if (orgRole === 'admin') return true;
  if (normalizeDepartmentCode(actor.department_code ?? actor.role) !== 'sales') return false;
  if (ownerId === actor.id) return true;
  return orgRole === 'team_lead' && Boolean(getScopedUserIdsForActor(db, actor)?.has(ownerId));
}

/** Calls and meetings a user logged on a Kathmandu calendar day. */
function countCallsAndMeetings(
  activities: ReadonlyArray<Pick<Activity, 'user_id' | 'type' | 'is_task' | 'due_at' | 'occurred_at' | 'created_at' | 'is_deleted'>>,
  userId: string,
  dateKey: string
): { calls: number; meetings: number } {
  let calls = 0;
  let meetings = 0;
  for (const a of activities) {
    if (a.is_deleted || a.user_id !== userId) continue;
    const when = a.is_task && a.due_at ? a.due_at : a.occurred_at || a.created_at;
    if (!when || toKathmanduDateKey(when) !== dateKey) continue;
    if (a.type === 'call') calls += 1;
    else if (a.type === 'meeting') meetings += 1;
  }
  return { calls, meetings };
}

/**
 * Open leads with a follow-up date but no open task for it. A lead's scheduled
 * task already stands for its follow-up, so listing both would count it twice.
 */
function leadsWithUntrackedFollowUp(leads: Lead[], activities: Activity[]): Lead[] {
  const tracked = new Set(
    activities.filter((a) => a.lead_id && a.is_task && !a.completed_at && !a.is_deleted).map((a) => a.lead_id)
  );
  return leads.filter(
    (l) =>
      !l.is_deleted &&
      Boolean(l.followup_date) &&
      l.status !== 'converted' &&
      l.status !== 'disqualified' &&
      !tracked.has(l.id)
  );
}

function syncLeadFollowupDate(db: CrmDatabaseState, leadId: string): void {
  const lead = (db.leads || []).find((l) => l.id === leadId && !l.is_deleted);
  if (!lead) return;
  const openDueDates = (db.activities || [])
    .filter(
      (a) =>
        !a.is_deleted &&
        a.lead_id === leadId &&
        a.is_task &&
        !a.completed_at &&
        Boolean(a.due_at)
    )
    .map((a) => String(a.due_at))
    .sort();
  lead.followup_date = openDueDates[0] ? openDueDates[0].slice(0, 10) : null;
  lead.updated_at = new Date().toISOString();
}


/**
 * Non-destructive migration for legacy converted leads/clients and activities.
 * Safe to run on every load; only mutates when a field is missing/out of sync.
 */
function backfillSalesWorkflow(db: CrmDatabaseState): boolean {
  let changed = false;
  const leads = db.leads || [];
  const clients = db.clients || [];

  for (const lead of leads) {
    if (lead.status !== 'converted' && !lead.converted_client_id) continue;
    let client = clients.find((c) => c.id === lead.converted_client_id && !c.is_deleted);
    if (!client) {
      client = clients.find(
        (c) => !c.is_deleted && (c.notes || '').includes(`Converted from Lead (${lead.id})`)
      );
      if (client) {
        lead.converted_client_id = client.id;
        changed = true;
      }
    }
    if (!client) continue;
    if (client.source_lead_id !== lead.id) {
      client.source_lead_id = lead.id;
      changed = true;
    }
    if (lead.converted_client_id !== client.id) {
      lead.converted_client_id = client.id;
      changed = true;
    }
    const nextCity = client.city || client.address || lead.city || '';
    if (client.city !== nextCity) {
      client.city = nextCity;
      changed = true;
    }
    const nextServices =
      client.services && client.services.length > 0
        ? client.services
        : client.tags && client.tags.length > 0
          ? (client.tags as Lead['interests'])
          : lead.interests || [];
    if (JSON.stringify(client.services || []) !== JSON.stringify(nextServices)) {
      client.services = nextServices;
      changed = true;
    }
    if (!client.converted_at) {
      client.converted_at = lead.converted_at || client.created_at;
      changed = true;
    }
  }

  for (const activity of db.activities || []) {
    if (activity.lead_id === undefined) {
      activity.lead_id = null;
      changed = true;
    }
    if (activity.client_id === undefined) {
      activity.client_id = null;
      changed = true;
    }
    if (activity.notes === undefined) {
      activity.notes = null;
      changed = true;
    }
  }

  return changed;
}

const PASSWORD_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const PASSWORD_LOWER = 'abcdefghijkmnopqrstuvwxyz';
const PASSWORD_DIGITS = '23456789';
const PASSWORD_SYMBOLS = '!@#$%^&*-_';
const PASSWORD_ALL = PASSWORD_UPPER + PASSWORD_LOWER + PASSWORD_DIGITS + PASSWORD_SYMBOLS;

export function generateSecurePassword(length = 14): string {
  const targetLen = Math.max(12, length);
  const pick = (chars: string): string => {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return chars[buf[0] % chars.length];
    }
    return chars[Math.floor(Math.random() * chars.length)];
  };

  const chars = [
    pick(PASSWORD_UPPER),
    pick(PASSWORD_LOWER),
    pick(PASSWORD_DIGITS),
    pick(PASSWORD_SYMBOLS),
  ];
  while (chars.length < targetLen) {
    chars.push(pick(PASSWORD_ALL));
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j =
      typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function'
        ? (() => {
            const b = new Uint32Array(1);
            crypto.getRandomValues(b);
            return b[0] % (i + 1);
          })()
        : Math.floor(Math.random() * (i + 1));
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function appendAudit(
  db: CrmDatabaseState,
  params: {
    table_name: string;
    record_id: string | number;
    action: AuditAction;
    actor_id: string | null;
    actor_name?: string | null;
    old_data?: Record<string, unknown> | null;
    new_data?: Record<string, unknown> | null;
  }
): void {
  const nextId = db.auditLogs.reduce((max, item) => Math.max(max, Number(item.id) || 0), 1000) + 1;
  let changedFields: string[] | null = null;
  if (params.old_data && params.new_data) {
    changedFields = Object.keys(params.new_data).filter(
      (k) => k !== 'updated_at' && JSON.stringify(params.old_data?.[k]) !== JSON.stringify(params.new_data?.[k])
    );
  }
  db.auditLogs.unshift({
    id: nextId,
    table_name: params.table_name,
    record_id: String(params.record_id),
    action: params.action,
    actor_id: params.actor_id,
    actor_name: params.actor_name,
    old_data: params.old_data ? structuredClone(params.old_data) : null,
    new_data: params.new_data ? structuredClone(params.new_data) : null,
    changed_fields: changedFields,
    created_at: new Date().toISOString(),
  });
}

export function appendLeadActivity(
  db: CrmDatabaseState,
  params: {
    leadId: string;
    actorId: string;
    type: LeadActivity['type'];
    body: string;
    metadata?: Record<string, unknown>;
    createdAt?: string;
  }
): void {
  const entry: LeadActivity = {
    id: uid('lact'),
    lead_id: params.leadId,
    actor_id: params.actorId,
    type: params.type,
    body: params.body,
    metadata: params.metadata ?? {},
    created_at: params.createdAt ?? new Date().toISOString(),
  };
  db.leadActivities = db.leadActivities || [];
  db.leadActivities.unshift(entry);
}

/**
 * Kathmandu calendar day (YYYY-MM-DD) for a stored date or timestamp.
 * Plain date strings are returned as-is; timestamps are converted so events
 * due between 00:00 and 05:45 NPT don't land on the previous UTC day.
 */
function toKathmanduDateKey(raw: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? raw.slice(0, 10) : getKathmanduDateString(parsed);
}

function addDaysDateString(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return getKathmanduDateString(d);
}

function normalizeTargetPeriodStart(
  periodType: TargetPeriodType,
  referenceDateKey: string,
): string {
  const [yearStr, monthStr] = (referenceDateKey || getKathmanduDateString()).split('-');
  const year = Number(yearStr) || new Date().getFullYear();
  const month = Number(monthStr) || 1;
  if (periodType === 'year') return `${year}-01-01`;
  if (periodType === 'quarter') {
    const quarterStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
    return `${year}-${String(quarterStartMonth).padStart(2, '0')}-01`;
  }
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

/**
 * Mirrors monthly Sales EmployeeTarget metrics into the legacy SalesTarget row so
 * /admin/team and the Sales employee dashboard remain synchronized.
 */
function syncSalesTargetFromEmployeeTarget(
  db: CrmDatabaseState,
  actorId: string,
  target: EmployeeTarget,
): void {
  if (target.period_type !== 'month') return;
  const targetUser = db.profiles.find((p) => p.id === target.user_id);
  if (!targetUser) return;
  if (normalizeDepartmentCode(targetUser.department_code ?? targetUser.role) !== 'sales') return;

  const monthPrefix = target.period_start.slice(0, 7);
  const existing = db.targets.find(
    (row) => row.user_id === target.user_id && row.period_month.startsWith(monthPrefix),
  );
  const nowIso = new Date().toISOString();
  const salesTarget: SalesTarget = existing ?? {
    id: uid('tgt'),
    user_id: target.user_id,
    period_month: `${monthPrefix}-01`,
    revenue_target_npr: 0,
    clients_target: 0,
    daily_calls_target: 15,
    daily_meetings_target: 3,
    set_by: actorId,
    created_at: nowIso,
    updated_at: nowIso,
  };

  if (target.metric === 'revenue_npr') salesTarget.revenue_target_npr = target.target_value;
  if (target.metric === 'clients_onboarded') salesTarget.clients_target = target.target_value;
  if (target.metric === 'daily_calls') salesTarget.daily_calls_target = target.target_value;
  if (target.metric === 'daily_meetings') salesTarget.daily_meetings_target = target.target_value;
  salesTarget.set_by = actorId;
  salesTarget.updated_at = nowIso;

  if (!existing) {
    db.targets.push(salesTarget);
    appendAudit(db, {
      table_name: 'sales_targets',
      record_id: salesTarget.id,
      action: 'INSERT',
      actor_id: actorId,
      new_data: salesTarget as unknown as Record<string, unknown>,
    });
  }
}

async function generateFiscalQuoteNumber(db: CrmDatabaseState): Promise<string> {
  const bsYear = 2083;
  const prefix = `DS-QT-${bsYear}-`;
  if (isSupabaseConfigured && supabase) {
    // Counted by the database: this browser may not see every quotation.
    const { data, error } = await supabase.rpc('crm_next_quote_number', { p_prefix: prefix });
    if (error) throw toCrmError(error);
    return String(data);
  }
  const existingForYear = db.quotations.filter((q) => q.number && q.number.startsWith(prefix));
  const nextSeq = existingForYear.length + 1;
  return `${prefix}${String(nextSeq).padStart(3, '0')}`;
}

/** A customer's answer on the quotation link (Supabase mode). */
async function respondToQuotation(
  token: string,
  answer: { accept: boolean; name?: string; title?: string; reason?: string }
): Promise<{ success: boolean; quotation: Quotation }> {
  const { data, error } = await supabase!.rpc('crm_quote_respond', {
    p_token: token,
    p_accept: answer.accept,
    p_name: answer.name ?? null,
    p_title: answer.title ?? null,
    p_reason: answer.reason ?? null,
  });
  if (error) throw toCrmError(error);
  return { success: true, quotation: data as Quotation };
}

/** Looks through every lead and client, including those this person may not open (Supabase mode). */
async function findDuplicateLeadInDatabase(params: {
  phone?: string;
  email?: string;
  pan?: string;
  excludeLeadId?: string;
}): Promise<DuplicateCheckResult> {
  const { data, error } = await supabase!.rpc('crm_check_duplicate_lead', {
    p_phone: params.phone ?? null,
    p_email: params.email ?? null,
    p_pan: params.pan ?? null,
    p_exclude: params.excludeLeadId ?? null,
  });
  if (error) throw toCrmError(error);
  const found = data as DuplicateCheckResult;
  if (!found.is_duplicate) return { is_duplicate: false, isDuplicate: false };
  return {
    ...found,
    isDuplicate: true,
    matchField: found.match_field,
    ownerName: found.owner_name,
    clientId: found.client_id,
  };
}

/**
 * Create the Support (ops) delivery task and the Finance (accounts) billing
 * task for a newly onboarded client. Idempotent per client and department.
 */
function ensureHandoffTasksForClient(db: CrmDatabaseState, client: Client): void {
  db.handoffTasks = db.handoffTasks || [];
  const existingOps = db.handoffTasks.find((t) => t.client_id === client.id && t.department === 'ops');
  const existingAccounts = db.handoffTasks.find(
    (t) => t.client_id === client.id && t.department === 'accounts'
  );
  const nowIso = new Date().toISOString();
  const dueDate = getKathmanduDateString(new Date(Date.now() + 3 * 86_400_000));
  const valueNpr = Number(client.onboarded_value_npr) || 0;
  const label = `${client.company_name} - ${client.services?.[0] || 'Onboarding'}`;

  const keywords = `${label} ${(client.services ?? []).join(' ')}`.toLowerCase();
  let businessLine: HandoffTask['business_line'] = 'Digo Solution';
  let opsTaskType: HandoffTaskType = 'aws_account_setup';
  let opsTitle = `AWS Organization & Root Account Setup - ${label}`;
  let opsDesc = `Provision AWS member account under Digo Master Reseller Payer. Configure AWS IAM Identity Center and architecture review.`;

  if (keywords.includes('training') || keywords.includes('cohort') || keywords.includes('academy')) {
    businessLine = 'Digo Academy';
    opsTaskType = 'cohort_enrollment';
    opsTitle = `Student Cohort Enrollment - ${label}`;
    opsDesc = `Enroll cohort members into AWS certification training batch, grant portal credentials and syllabus.`;
  } else if (keywords.includes('devops') || keywords.includes('migration') || keywords.includes('consolidation')) {
    opsTaskType = 'project_kickoff';
    opsTitle = `DevOps & Migration Technical Kickoff - ${label}`;
    opsDesc = `Hold engineering kickoff meeting with client team, review Terraform architecture and milestone schedule.`;
  } else if (keywords.includes('hulakzen') || keywords.includes('whatsapp') || keywords.includes('sms')) {
    businessLine = 'HulakZen';
    opsTaskType = 'project_kickoff';
    opsTitle = `HulakZen SaaS & Cloud API Provisioning - ${label}`;
    opsDesc = `Provision HulakZen SaaS tenant, configure WhatsApp Business Cloud API webhooks and delivery credits.`;
  }

  // Assign to an active member of the team that works the queue (the Team
  // Lead first); leave unassigned rather than guessing someone else.
  const pickAssignee = (dept: DepartmentCode): Profile | undefined => {
    const members = db.profiles.filter(
      (p) => p.status === 'active' && normalizeDepartmentCode(p.department_code ?? p.role) === dept
    );
    return members.find((p) => resolveOrgRole(p) === 'team_lead') ?? members[0];
  };
  const opsUser = pickAssignee('support');
  const accountsUser = pickAssignee('finance');
  const base = {
    client_id: client.id,
    client_name: client.contact_name || 'Client Contact',
    company_name: client.company_name || 'Client Company',
    value_npr: valueNpr,
    business_line: businessLine,
    status: 'pending' as const,
    due_date: dueDate,
    notes: 'Auto-generated when the client was onboarded.',
    created_at: nowIso,
    updated_at: nowIso,
  };

  if (!existingOps) {
    db.handoffTasks.unshift({
      ...base,
      id: uid('ht'),
      department: 'ops',
      task_type: opsTaskType,
      title: opsTitle,
      description: opsDesc,
      assigned_to: opsUser?.id ?? null,
      assigned_name: opsUser?.full_name ?? null,
    });
  }

  if (!existingAccounts) {
    const vatAmount = Math.round(valueNpr * 0.13 * 100) / 100;
    const totalWithVat = Math.round((valueNpr + vatAmount) * 100) / 100;
    const estTds = Math.round(valueNpr * 0.015 * 100) / 100;
    db.handoffTasks.unshift({
      ...base,
      id: uid('ht'),
      department: 'accounts',
      task_type: 'invoice_issuance',
      title: `Issue 13% VAT Tax Invoice & TDS Notice - ${label}`,
      description: `Generate IRD tax invoice for NPR ${valueNpr.toLocaleString()} + 13% VAT (Total NPR ${totalWithVat.toLocaleString()}). Request 1.5% TDS deposit slip (approx NPR ${estTds.toLocaleString()}).`,
      assigned_to: accountsUser?.id ?? null,
      assigned_name: accountsUser?.full_name ?? null,
      invoice_amount_npr: totalWithVat,
      tds_amount_npr: estTds,
      payment_status: 'unbilled',
    });
  }
}

export interface AwsPricingResult {
  awsListPriceUsd: number;
  distributorDiscountPct: number;
  remittanceFxPct: number;
  marginPct: number;
  costUsd: number;
  priceUsd: number;
  nrbRate: number;
  costNpr: number;
  sellingPriceNpr: number;
  subtotalNpr: number;
  vatNpr: number;
  totalNpr: number;
  floorPriceUsd: number;
  floorPriceNpr: number;
  marginNpr: number;
  isBelowFloor: boolean;
}

export function calculateAwsPricing(
  awsListPriceUsd: number,
  settings: PriceSettings,
  options?: {
    customMarginPct?: number;
    discountPct?: number;
    customNrbRate?: number;
  }
): AwsPricingResult {
  const d = settings.distributor_discount_pct / 100;
  const r = settings.remittance_fx_pct / 100;
  const m =
    (options?.customMarginPct !== undefined ? options.customMarginPct : settings.minimum_margin_pct) /
    100;
  const discountPct = options?.discountPct || 0;
  const nrbRate = options?.customNrbRate || settings.nrb_selling_rate || 136.5;

  const costUsd = Number((awsListPriceUsd * (1 - d) * (1 + r)).toFixed(2));
  const floorPriceUsd = Number((costUsd * (1 + settings.minimum_margin_pct / 100)).toFixed(2));
  const basePriceUsd = Number((costUsd * (1 + m)).toFixed(2));
  const priceUsd = Number((basePriceUsd * (1 - discountPct / 100)).toFixed(2));

  const costNpr = Math.round(costUsd * nrbRate);
  const floorPriceNpr = Math.round(floorPriceUsd * nrbRate);
  const sellingPriceNpr = Math.round(basePriceUsd * nrbRate);
  const subtotalNpr = Math.round(priceUsd * nrbRate);
  const vatNpr = Math.round(subtotalNpr * 0.13);
  const totalNpr = subtotalNpr + vatNpr;
  const marginNpr = subtotalNpr - costNpr;

  const isBelowFloor = priceUsd < floorPriceUsd;

  return {
    awsListPriceUsd,
    distributorDiscountPct: settings.distributor_discount_pct,
    remittanceFxPct: settings.remittance_fx_pct,
    marginPct:
      options?.customMarginPct !== undefined ? options.customMarginPct : settings.minimum_margin_pct,
    costUsd,
    priceUsd,
    nrbRate,
    costNpr,
    sellingPriceNpr,
    subtotalNpr,
    vatNpr,
    totalNpr,
    floorPriceUsd,
    floorPriceNpr,
    marginNpr,
    isBelowFloor,
  };
}

export function calculateQuoteTotals(
  items: Array<{
    unit_price: number;
    unit_cost: number;
    qty: number;
    discount_pct?: number;
    vat_applicable?: boolean;
    is_aws_line?: boolean;
    minimum_price?: number;
  }>,
  settings: PriceSettings,
  globalDiscountPct: number = 0
) {
  let subtotal = 0;
  let totalCost = 0;
  let anyItemBelowFloor = false;
  let vatSubtotal = 0;

  for (const it of items) {
    const itemDisc = it.discount_pct || 0;
    const itemNetUnitPrice = it.unit_price * (1 - itemDisc / 100);
    const itemSubtotal = Math.round(itemNetUnitPrice * it.qty);
    const itemCost = Math.round((it.unit_cost || 0) * it.qty);

    subtotal += itemSubtotal;
    totalCost += itemCost;

    if (it.vat_applicable !== false) {
      vatSubtotal += itemSubtotal;
    }

    if (it.minimum_price && itemNetUnitPrice < it.minimum_price) {
      anyItemBelowFloor = true;
    }
  }

  const effectiveDiscountPct = Math.max(0, globalDiscountPct);
  const discountAmount = Math.round(subtotal * (effectiveDiscountPct / 100));
  const discountedSubtotal = subtotal - discountAmount;
  const discountedVatSubtotal = Math.max(
    0,
    vatSubtotal - Math.round(vatSubtotal * (effectiveDiscountPct / 100))
  );
  const vatAmount = Math.round(discountedVatSubtotal * 0.13);
  const total = discountedSubtotal + vatAmount;

  const margin = discountedSubtotal - totalCost;
  const marginPct =
    discountedSubtotal > 0 ? Number(((margin / discountedSubtotal) * 100).toFixed(2)) : 0;

  const isBelowFloor =
    anyItemBelowFloor ||
    (totalCost > 0 && margin < Math.round(totalCost * (settings.minimum_margin_pct / 100)));
  const isDiscountOverLimit = effectiveDiscountPct > settings.discount_limit_pct;
  const isTotalOverCeiling = total > settings.auto_send_ceiling_npr;

  const approvalReasons: string[] = [];
  if (isBelowFloor) approvalReasons.push('below_floor');
  if (isDiscountOverLimit) approvalReasons.push('discount_over_limit');
  if (isTotalOverCeiling) approvalReasons.push('total_over_ceiling');

  const requiresApproval = approvalReasons.length > 0;
  const approvalStatus: QuotationApprovalStatus = requiresApproval ? 'pending' : 'not_required';

  return {
    subtotal,
    discountAmount,
    discountPct: effectiveDiscountPct,
    vatAmount,
    total,
    cost: totalCost,
    margin,
    marginPct,
    margin_pct: marginPct,
    isBelowFloor,
    requiresApproval,
    approvalReasons,
    approvalStatus,
  };
}

export interface DepartmentProgressSummary {
  code: Exclude<DepartmentCode, 'admin'>;
  name: string;
  homePath: string;
  teamLead: Profile | null;
  activeCount: number;
  totalCount: number;
  headlineMetricLabel: string;
  headlineMetricValue: string;
  secondaryMetricText: string;
  progressPct: number;
}

/**
 * Normalize a daily-log row so both snake_case storage and camelCase UI
 * consumers see the same fields.
 */
function mapDailyProgressLog(log: DailyProgressLog): DailyProgressLog {
  return {
    ...log,
    userId: log.user_id,
    logDate: log.log_date,
    callsCount: log.calls_count,
    meetingsCount: log.meetings_count,
    highlights: log.summary_note,
    tomorrowPriorities: log.priorities || '',
  };
}

function normalizeReportPage(value?: number): number {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function normalizeReportPageSize(value?: number): number {
  const parsed = Math.floor(Number(value));
  if (!Number.isFinite(parsed) || parsed <= 0) return 10;
  return Math.min(parsed, 50);
}

function matchesReportDateFilter(
  logDate: string,
  filters: Pick<DailyProgressReportQuery, 'logDate' | 'fromDate' | 'toDate'>
): boolean {
  if (filters.logDate) return logDate === filters.logDate;
  if (filters.fromDate && logDate < filters.fromDate) return false;
  if (filters.toDate && logDate > filters.toDate) return false;
  return true;
}

function applyReportDateFilters<T extends {
  eq: (column: string, value: string) => T;
  gte: (column: string, value: string) => T;
  lte: (column: string, value: string) => T;
}>(
  query: T,
  filters: Pick<DailyProgressReportQuery, 'logDate' | 'fromDate' | 'toDate'>
): T {
  if (filters.logDate) return query.eq('log_date', filters.logDate);
  let scoped = query;
  if (filters.fromDate) scoped = scoped.gte('log_date', filters.fromDate);
  if (filters.toDate) scoped = scoped.lte('log_date', filters.toDate);
  return scoped;
}

const lookupLoginDirectory = createLoginDirectoryLookup(loginDirectoryClient);

/** Merge the authoritative directory identity over any stale local copy. */
function upsertDirectoryProfile(db: CrmDatabaseState, remote: Profile): Profile {
  const merged = mergeDirectoryProfile(db.profiles, remote, canonicalizeProfileRecord);
  db.profiles = merged.profiles;
  saveLocalDb(db, { skipDevSync: true });
  return merged.profile;
}

export const crmService = {
  // 1. Auth & Company-Domain Google Onboarding Bootstrap
  async authenticateGoogleUser(
    email: string,
    fullName?: string,
    avatarUrl?: string,
    options: { devSeedSession?: boolean } = {}
  ): Promise<Profile> {
    const normEmail = assertAllowedCompanyEmail(email);
    const isDesignatedAdmin = isDesignatedAdminEmail(normEmail);

    if (!isSupabaseConfigured) {
      await syncFromDevServerDb();
    }

    const db = loadLocalDb();
    const nowIso = new Date().toISOString();

    // Production: the shared directory is authoritative for login identity.
    // Local dev/test keeps the existing local-only behavior, and so do dev
    // quick-login sessions (seeded test users exist only in the local dev DB;
    // their password is already verified server-side by /__dev_login). The
    // dev-seed bypass is compiled out of production builds.
    const skipDirectory = import.meta.env.DEV && options.devSeedSession === true;
    if (loginDirectoryClient && !skipDirectory) {
      const directoryProfile = await lookupLoginDirectory(normEmail);

      if (directoryProfile && directoryProfile.status !== 'active') {
        throw new Error(
          'ACCOUNT_DEACTIVATED: Your CRM account has been deactivated by an Administrator.'
        );
      }

      if (directoryProfile) {
        // Refresh the local cache so downstream reads see the same identity.
        const mergedProfile = upsertDirectoryProfile(db, directoryProfile);
        if (!isDesignatedAdmin) {
          setAuthenticatedActorProfile(mergedProfile);
          return mergedProfile;
        }
      } else if (!isDesignatedAdmin) {
        // Never fall back to a stale local profile the Admin has not registered.
        throw new Error(
          'EMPLOYEE_NOT_REGISTERED: Access denied. Your email is not registered in /admin/team. Please ask an Administrator to add your account first.'
        );
      }
    }

    const existing = db.profiles.find((p) => normalizeEmail(p.email) === normEmail);
    if (existing) {
      if (existing.status !== 'active') {
        throw new Error(
          'ACCOUNT_DEACTIVATED: Your CRM account has been deactivated by an Administrator.'
        );
      }
      let rolePromoted = false;
      let localDisplayChanged = false;
      if (isDesignatedAdmin && (existing.role !== 'admin' || existing.org_role !== 'admin' || existing.department_code !== 'admin')) {
        const oldSnapshot = structuredClone(existing);
        existing.role = 'admin';
        existing.department_code = 'admin';
        existing.department_id = 'admin';
        existing.org_role = 'admin';
        existing.updated_at = nowIso;
        appendAudit(db, {
          table_name: 'profiles',
          record_id: existing.id,
          action: 'UPDATE',
          actor_id: existing.id,
          old_data: oldSnapshot as unknown as Record<string, unknown>,
          new_data: existing as unknown as Record<string, unknown>,
        });
        rolePromoted = true;
      } else {
        const canonDept = resolveDepartmentCode(existing);
        const canonOrgRole: OrgRole =
          canonDept === 'admin' || existing.org_role === 'admin'
            ? 'admin'
            : existing.org_role === 'team_lead'
              ? 'team_lead'
              : 'employee';
        if (
          existing.role !== canonDept ||
          existing.department_code !== canonDept ||
          existing.department_id !== canonDept ||
          existing.org_role !== canonOrgRole
        ) {
          existing.role = canonDept;
          existing.department_code = canonDept;
          existing.department_id = canonDept;
          existing.org_role = canonOrgRole;
          localDisplayChanged = true;
        }
      }
      if (!existing.full_name?.trim() && fullName?.trim()) {
        existing.full_name = fullName.trim();
        existing.fullName = existing.full_name;
        localDisplayChanged = true;
      }
      if (avatarUrl && avatarUrl !== existing.avatar_url) {
        existing.avatar_url = avatarUrl;
        localDisplayChanged = true;
      }
      if (rolePromoted) {
        // In Supabase mode the database decides roles; this only updates the cached copy.
        saveLocalDb(db, { skipDevSync: isSupabaseConfigured });
      } else if (localDisplayChanged) {
        saveLocalDb(db, { skipDevSync: true });
      }
      const canonicalExisting = canonicalizeProfileRecord(existing);
      setAuthenticatedActorProfile(canonicalExisting);
      return canonicalExisting;
    }

    if (!isDesignatedAdmin) {
      throw new Error(
        'EMPLOYEE_NOT_REGISTERED: Access denied. Your email is not registered in /admin/team. Please ask an Administrator to add your account first.'
      );
    }

    const invite = db.invitations.find(
      (inv) =>
        normalizeEmail(inv.email) === normEmail &&
        inv.status === 'pending' &&
        new Date(inv.expires_at).getTime() > Date.now()
    );

    const createdProfile: Profile = {
      id: uid('usr'),
      email: normEmail,
      full_name: fullName?.trim() || normEmail.split('@')[0],
      avatar_url: avatarUrl || null,
      role: 'admin',
      department_id: 'admin',
      department_code: 'admin',
      org_role: 'admin',
      manager_id: null,
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    };

    if (invite) {
      invite.status = 'accepted';
      invite.accepted_at = nowIso;
    }
    db.profiles.push(createdProfile);
    appendAudit(db, {
      table_name: 'profiles',
      record_id: createdProfile.id,
      action: 'INSERT',
      actor_id: createdProfile.id,
      new_data: createdProfile as unknown as Record<string, unknown>,
    });
    saveLocalDb(db, { skipDevSync: isSupabaseConfigured });
    setAuthenticatedActorProfile(createdProfile);
    return createdProfile;
  },

  // 2. Settings & Team Management
  async getSettings(actorId: string): Promise<CrmSettings> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.from('crm_settings').select('*').eq('id', 1).single();
      if (error) throw error;
      return data as CrmSettings;
    }
    const db = loadLocalDb();
    requireActiveActor(db, actorId);
    return structuredClone(db.settings);
  },

  async updateExchangeRate(actorId: string, newRate: number): Promise<CrmSettings> {
    if (newRate <= 0) throw new Error('Exchange rate must be greater than zero.');
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('crm_settings')
        .update({
          default_usd_to_npr: newRate,
          updated_by: actorId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', 1)
        .select('*')
        .single();
      if (error) throw error;
      return data as CrmSettings;
    }
    const db = loadLocalDb();
    requireAdminActor(db, actorId);
    const oldData = structuredClone(db.settings);
    db.settings.default_usd_to_npr = newRate;
    db.settings.updated_by = actorId;
    db.settings.updated_at = new Date().toISOString();
    appendAudit(db, {
      table_name: 'crm_settings',
      record_id: actorId,
      action: 'UPDATE',
      actor_id: actorId,
      old_data: oldData as unknown as Record<string, unknown>,
      new_data: db.settings as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return structuredClone(db.settings);
  },

  async listProfiles(actorId: string): Promise<Profile[]> {
    // Supabase mode: the directory was loaded, filtered by row security, with the records.
    await syncFromDevServerDb();
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    return db.profiles.map((p) => toDirectoryProfileForActor(actor, p));
  },

  async listInvitations(actorId: string): Promise<UserInvitation[]> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('user_invitations')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as UserInvitation[];
    }
    const db = loadLocalDb();
    requireAdminActor(db, actorId);
    return structuredClone(db.invitations);
  },

  async createInvitation(
    actorId: string,
    email: string,
    role: UserRole,
    orgRole?: OrgRole
  ): Promise<UserInvitation> {
    const normEmail = assertAllowedCompanyEmail(email);

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('user_invitations')
        .upsert(
          {
            email: normEmail,
            role,
            org_role: orgRole || (role === 'admin' ? 'admin' : 'employee'),
            status: 'pending',
            invited_by: actorId,
            expires_at: new Date(Date.now() + 14 * 86400000).toISOString(),
          },
          { onConflict: 'email' }
        )
        .select('*')
        .single();
      if (error) throw error;
      return data as UserInvitation;
    }

    const db = loadLocalDb();
    requireAdminActor(db, actorId);

    if (db.profiles.some((p) => normalizeEmail(p.email) === normEmail)) {
      throw new Error(`${normEmail} is already registered as a team member.`);
    }

    const existing = db.invitations.find((i) => normalizeEmail(i.email) === normEmail);
    const nowIso = new Date().toISOString();
    const expiresIso = new Date(Date.now() + 14 * 86400000).toISOString();
    const resolvedOrgRole: OrgRole =
      role === 'admin' ? 'admin' : orgRole === 'team_lead' ? 'team_lead' : 'employee';

    if (existing) {
      existing.role = role;
      existing.org_role = resolvedOrgRole;
      existing.status = 'pending';
      existing.expires_at = expiresIso;
      saveLocalDb(db);
      return structuredClone(existing);
    }

    const invite: UserInvitation = {
      id: uid('inv'),
      email: normEmail,
      role,
      org_role: resolvedOrgRole,
      status: 'pending',
      invited_by: actorId,
      expires_at: expiresIso,
      created_at: nowIso,
    };
    db.invitations.unshift(invite);
    appendAudit(db, {
      table_name: 'user_invitations',
      record_id: invite.id,
      action: 'INSERT',
      actor_id: actorId,
      new_data: invite as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return structuredClone(invite);
  },

  async revokeInvitation(actorId: string, inviteId: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('user_invitations')
        .update({ status: 'revoked' })
        .eq('id', inviteId);
      if (error) throw error;
      return;
    }
    const db = loadLocalDb();
    requireAdminActor(db, actorId);
    const inv = db.invitations.find((i) => i.id === inviteId);
    if (inv) {
      inv.status = 'revoked';
      saveLocalDb(db);
    }
  },

  // 2b. HR -> Admin Employee Email Provisioning Workflow
  async listDepartments() {
    return rbacService.listDepartments();
  },

  async listEmailProvisioningRequests(
    actorId: string,
    status?: EmailProvisioningRequestStatus
  ): Promise<EmailProvisioningRequest[]> {
    if (isSupabaseConfigured && supabase) {
      let query = supabase
        .from('email_provisioning_requests')
        .select('*')
        .order('created_at', { ascending: false });
      if (status) query = query.eq('status', status);
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as EmailProvisioningRequest[];
    }

    await syncFromDevServerDb();
    const db = loadLocalDb();
    requireHireRequestActor(db, actorId);
    const profilesById = new Map(db.profiles.map((p) => [p.id, p]));
    const rows = db.emailProvisioningRequests
      .filter((r) => !status || r.status === status)
      .map((r) => ({
        ...r,
        requested_by_name: r.requested_by_name ?? profilesById.get(r.requested_by)?.full_name ?? null,
      }))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    return structuredClone(rows);
  },

  async createEmailProvisioningRequest(
    actorId: string,
    payload: CreateEmailProvisioningRequestInput
  ): Promise<EmailProvisioningRequest> {
    const fullName = payload.fullName.trim();
    const requestedCompanyEmail = assertAllowedCompanyEmail(payload.requestedCompanyEmail);
    const personalEmail = normalizeEmail(payload.personalEmail);
    const deptCode = normalizeDepartmentCode(payload.departmentCode) as DepartmentCode;

    if (!fullName) {
      throw new Error('Employee full name is required.');
    }
    if (!personalEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(personalEmail)) {
      throw new Error('A valid personal email address is required.');
    }

    if (isSupabaseConfigured && supabase) {
      const { data: deptRow, error: deptErr } = await supabase
        .from('departments')
        .select('id, code')
        .eq('code', deptCode)
        .single();
      if (deptErr || !deptRow) {
        throw new Error(`Department "${deptCode}" not found.`);
      }

      const { data, error } = await supabase
        .from('email_provisioning_requests')
        .insert({
          full_name: fullName,
          requested_company_email: requestedCompanyEmail,
          personal_email: personalEmail,
          phone: payload.phone?.trim() || null,
          job_title: payload.jobTitle?.trim() || null,
          department_id: deptRow.id,
          department_code: deptRow.code,
          org_role: payload.orgRole || 'employee',
          requested_by: actorId,
          notes: payload.notes?.trim() || null,
          status: 'pending',
        })
        .select('*')
        .single();
      if (error) throw error;
      return data as EmailProvisioningRequest;
    }

    const db = loadLocalDb();
    const actor = requireHireRequestActor(db, actorId);

    if (db.profiles.some((p) => normalizeEmail(p.email) === requestedCompanyEmail)) {
      throw new Error(`${requestedCompanyEmail} is already registered as an employee account.`);
    }

    const existingPending = db.emailProvisioningRequests.find(
      (r) =>
        r.status === 'pending' &&
        (normalizeEmail(r.personal_email) === personalEmail ||
          normalizeEmail(r.requested_company_email) === requestedCompanyEmail)
    );
    if (existingPending) {
      throw new Error(
        `A pending email request already exists for ${requestedCompanyEmail} or ${personalEmail}.`
      );
    }

    const nowIso = new Date().toISOString();
    const request: EmailProvisioningRequest = {
      id: uid('epr'),
      full_name: fullName,
      requested_company_email: requestedCompanyEmail,
      personal_email: personalEmail,
      phone: payload.phone?.trim() || null,
      job_title: payload.jobTitle?.trim() || null,
      department_id: deptCode,
      department_code: deptCode,
      org_role: payload.orgRole || 'employee',
      requested_by: actor.id,
      requested_by_name: actor.full_name,
      notes: payload.notes?.trim() || null,
      status: 'pending',
      provisioned_email: null,
      provisioned_user_id: null,
      provisioned_by: null,
      provisioned_at: null,
      welcome_email_status: 'not_sent',
      welcome_email_error: null,
      rejection_reason: null,
      created_at: nowIso,
      updated_at: nowIso,
    };

    db.emailProvisioningRequests.unshift(request);
    appendAudit(db, {
      table_name: 'email_provisioning_requests',
      record_id: request.id,
      action: 'INSERT',
      actor_id: actor.id,
      actor_name: actor.full_name,
      new_data: request as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return structuredClone(request);
  },

  async provisionEmployeeEmail(
    actorId: string,
    payload: Omit<ProvisionEmployeeEmailInput, 'personalEmail'> & { personalEmail?: string }
  ): Promise<ProvisionEmployeeEmailResult> {
    const normCompanyEmail = assertAllowedCompanyEmail(payload.companyEmail);
    const normPersonalEmail = payload.personalEmail ? (normalizeEmail(payload.personalEmail) ?? '') : '';
    const fullName = payload.fullName.trim();
    const password = payload.password ?? '';
    const deptCode = normalizeDepartmentCode(payload.departmentCode) as DepartmentCode;
    const resolvedOrgRole: OrgRole =
      deptCode === 'admin' || payload.orgRole === 'admin'
        ? 'admin'
        : payload.orgRole === 'team_lead'
          ? 'team_lead'
          : 'employee';
    const effectiveDeptCode: DepartmentCode = resolvedOrgRole === 'admin' ? 'admin' : deptCode;

    if (!fullName) {
      throw new Error('Employee full name is required.');
    }
    if (payload.requestId && (!normPersonalEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normPersonalEmail))) {
      throw new Error('A valid personal email address is required.');
    }
    if (normPersonalEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normPersonalEmail)) {
      throw new Error('Invalid personal email address.');
    }
    if (password.length < 10) {
      throw new Error('Temporary password must be at least 10 characters.');
    }

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.functions.invoke('provision-employee-email', {
        body: {
          requestId: payload.requestId,
          companyEmail: normCompanyEmail,
          password,
          fullName,
          personalEmail: normPersonalEmail,
          departmentCode: effectiveDeptCode,
          orgRole: resolvedOrgRole,
          jobTitle: payload.jobTitle?.trim() || undefined,
          phone: payload.phone?.trim() || undefined,
        },
      });
      if (error) {
        throw new Error(error.message || 'Failed to provision employee email.');
      }
      const res = data as {
        userId: string;
        companyEmail: string;
        personalEmail: string;
        departmentCode: DepartmentCode;
        welcomeEmailStatus: 'sent' | 'failed' | 'not_sent';
        welcomeEmailError?: string | null;
        error?: string;
      };
      if (res.error) throw new Error(res.error);

      const { data: profileRow } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', res.userId)
        .single();

      const fallbackProfile: Profile = {
        id: res.userId,
        email: res.companyEmail,
        full_name: fullName,
        role: res.departmentCode,
        department_code: res.departmentCode,
        org_role: resolvedOrgRole,
        job_title: payload.jobTitle?.trim() || null,
        phone: payload.phone?.trim() || null,
        status: 'active',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      return {
        userId: res.userId,
        companyEmail: res.companyEmail,
        personalEmail: res.personalEmail,
        departmentCode: res.departmentCode,
        orgRole: resolvedOrgRole,
        welcomeEmailStatus: res.welcomeEmailStatus,
        welcomeEmailError: res.welcomeEmailError ?? null,
        profile: (profileRow as Profile | null) ?? fallbackProfile,
      };
    }

    if (!isSupabaseConfigured) {
      await syncFromDevServerDb();
    }

    const db = loadLocalDb();
    const actor = requireAdminActor(db, actorId);

    if (db.profiles.some((p) => normalizeEmail(p.email) === normCompanyEmail)) {
      throw new Error(`${normCompanyEmail} is already registered as an employee account.`);
    }

    const nowIso = new Date().toISOString();
    const newProfileId = uid('emp');
    const deptLead =
      effectiveDeptCode !== 'admin' && resolvedOrgRole !== 'team_lead'
        ? getTeamLeadForDepartment(db, effectiveDeptCode)
        : undefined;

    const newProfile: Profile = {
      id: newProfileId,
      email: normCompanyEmail,
      full_name: fullName,
      fullName,
      role: effectiveDeptCode,
      department_id: effectiveDeptCode,
      department_code: effectiveDeptCode,
      org_role: resolvedOrgRole,
      manager_id: deptLead?.id ?? null,
      job_title: payload.jobTitle?.trim() || null,
      phone: payload.phone?.trim() || null,
      joined_on: getKathmanduDateString(),
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    };

    db.profiles.push(newProfile);
    if (resolvedOrgRole === 'team_lead' && effectiveDeptCode !== 'admin') {
      demoteOtherTeamLeadsInDepartment(db, effectiveDeptCode, newProfile.id, actor.id);
    }
    appendAudit(db, {
      table_name: 'profiles',
      record_id: newProfile.id,
      action: 'INSERT',
      actor_id: actor.id,
      actor_name: actor.full_name,
      new_data: {
        id: newProfile.id,
        email: newProfile.email,
        full_name: newProfile.full_name,
        role: effectiveDeptCode,
        department_code: effectiveDeptCode,
        org_role: resolvedOrgRole,
        status: 'active',
      },
    });

    if (payload.requestId) {
      const reqRow = db.emailProvisioningRequests.find((r) => r.id === payload.requestId);
      if (!reqRow) throw new Error('Email provisioning request not found.');
      if (reqRow.status !== 'pending') throw new Error(`Request is already ${reqRow.status}.`);
      const oldReq = structuredClone(reqRow);
      reqRow.department_id = effectiveDeptCode;
      reqRow.department_code = effectiveDeptCode;
      reqRow.org_role = resolvedOrgRole;
      reqRow.status = 'provisioned';
      reqRow.provisioned_email = normCompanyEmail;
      reqRow.provisioned_user_id = newProfile.id;
      reqRow.provisioned_by = actor.id;
      reqRow.provisioned_at = nowIso;
      reqRow.welcome_email_status = 'not_sent';
      reqRow.welcome_email_error = null;
      reqRow.updated_at = nowIso;

      appendAudit(db, {
        table_name: 'email_provisioning_requests',
        record_id: reqRow.id,
        action: 'UPDATE',
        actor_id: actor.id,
        actor_name: actor.full_name,
        old_data: oldReq as unknown as Record<string, unknown>,
        new_data: reqRow as unknown as Record<string, unknown>,
      });
    }

    saveLocalDb(db);

    const welcome = normPersonalEmail
      ? await sendLocalWelcomeEmail({
          personalEmail: normPersonalEmail,
          companyEmail: normCompanyEmail,
          fullName,
          password,
          departmentName: DEPARTMENTS.find((d) => d.code === effectiveDeptCode)?.name ?? effectiveDeptCode,
        })
      : { status: 'not_sent' as const, error: null };

    if (payload.requestId) {
      const saved = loadLocalDb();
      const row = saved.emailProvisioningRequests?.find((r) => r.id === payload.requestId);
      if (row) {
        row.welcome_email_status = welcome.status;
        row.welcome_email_error = welcome.error;
        saveLocalDb(saved);
      }
    }

    return {
      userId: newProfile.id,
      companyEmail: normCompanyEmail,
      personalEmail: normPersonalEmail,
      departmentCode: effectiveDeptCode,
      orgRole: resolvedOrgRole,
      welcomeEmailStatus: welcome.status,
      welcomeEmailError: welcome.error,
      profile: structuredClone(newProfile),
    };
  },

  async addTeamUser(
    actorId: string,
    payload: AddTeamUserInput
  ): Promise<ProvisionEmployeeEmailResult> {
    return crmService.provisionEmployeeEmail(actorId, {
      fullName: payload.fullName,
      companyEmail: payload.companyEmail,
      password: payload.password,
      departmentCode: payload.departmentCode,
      orgRole: payload.orgRole,
      personalEmail: payload.personalEmail,
      jobTitle: payload.jobTitle,
      phone: payload.phone,
    });
  },

  async updateEmployeeRoleAndDepartment(
    actorId: string,
    userId: string,
    updates: {
      fullName?: string;
      departmentCode: DepartmentCode;
      orgRole: OrgRole;
      jobTitle?: string;
      phone?: string;
      status?: Profile['status'];
    }
  ): Promise<Profile> {
    if (!isSupabaseConfigured) {
      await syncFromDevServerDb();
    }
    const db = loadLocalDb();
    const actor = requireAdminActor(db, actorId);
    const target = db.profiles.find((p) => p.id === userId);
    if (!target) throw new Error('Employee profile not found.');
    if (actor.id === target.id && updates.status === 'deactivated') {
      throw new Error('You cannot deactivate your own active Admin account.');
    }
    if (actor.id === target.id && updates.orgRole !== 'admin') {
      throw new Error('You cannot demote your own active Admin account.');
    }

    const oldData = structuredClone(target);
    const nextOrgRole: OrgRole =
      updates.orgRole === 'admin' || updates.departmentCode === 'admin'
        ? 'admin'
        : updates.orgRole === 'team_lead'
          ? 'team_lead'
          : 'employee';
    const nextDept: DepartmentCode =
      nextOrgRole === 'admin' ? 'admin' : normalizeDepartmentCode(updates.departmentCode);
    const nowIso = new Date().toISOString();

    if (updates.fullName?.trim()) {
      target.full_name = updates.fullName.trim();
      target.fullName = updates.fullName.trim();
    }
    target.role = nextDept;
    target.department_id = nextDept;
    target.department_code = nextDept;
    target.org_role = nextOrgRole;
    if (updates.jobTitle !== undefined) target.job_title = updates.jobTitle.trim() || null;
    if (updates.phone !== undefined) target.phone = updates.phone.trim() || null;
    if (updates.status) {
      target.status = updates.status;
      if (updates.status === 'deactivated') {
        target.deactivated_at = nowIso;
        target.deactivated_by = actor.id;
      } else if (updates.status === 'active') {
        target.deactivated_at = null;
        target.deactivated_by = null;
      }
    }
    target.updated_at = nowIso;

    if (nextOrgRole === 'team_lead' && nextDept !== 'admin' && target.status === 'active') {
      target.manager_id = null;
      demoteOtherTeamLeadsInDepartment(db, nextDept, target.id, actor.id);
    } else if (nextDept !== 'admin') {
      const lead = getTeamLeadForDepartment(db, nextDept);
      target.manager_id = lead && lead.id !== target.id ? lead.id : null;
    } else {
      target.manager_id = null;
    }

    appendAudit(db, {
      table_name: 'profiles',
      record_id: target.id,
      action: 'UPDATE',
      actor_id: actor.id,
      actor_name: actor.full_name,
      old_data: oldData as unknown as Record<string, unknown>,
      new_data: target as unknown as Record<string, unknown>,
    });

    saveLocalDb(db);
    return structuredClone(target);
  },

  async assignDepartmentTeamLead(
    actorId: string,
    departmentCode: Exclude<DepartmentCode, 'admin'>,
    userId: string | null
  ): Promise<void> {
    if (!isSupabaseConfigured) {
      await syncFromDevServerDb();
    }
    const db = loadLocalDb();
    const actor = requireAdminActor(db, actorId);
    const normDept = normalizeDepartmentCode(departmentCode);
    if (normDept === 'admin') {
      throw new Error('Admin does not use a single Team Lead slot.');
    }
    if (!userId) {
      demoteOtherTeamLeadsInDepartment(db, normDept, null, actor.id);
      saveLocalDb(db);
      return;
    }
    const target = db.profiles.find((p) => p.id === userId);
    if (!target) throw new Error('Selected employee not found.');
    if (target.status !== 'active') {
      throw new Error('Only an active employee can be assigned as Team Lead.');
    }
    await this.updateEmployeeRoleAndDepartment(actorId, userId, {
      departmentCode: normDept,
      orgRole: 'team_lead',
    });
  },

  async setUserActiveStatus(actorId: string, userId: string, active: boolean): Promise<Profile> {
    if (!isSupabaseConfigured) {
      await syncFromDevServerDb();
    }
    const db = loadLocalDb();
    requireAdminActor(db, actorId);
    const target = db.profiles.find((p) => p.id === userId);
    if (!target) throw new Error('Employee not found.');
    if (!active) {
      await this.deactivateUserAndRevoke(actorId, {
        userId,
        reason: 'Deactivated by Administrator',
      });
    } else {
      await this.reactivateUser(actorId, userId);
    }
    if (remoteStore) await pullFromDevServerDb(true);
    const updated = loadLocalDb().profiles.find((p) => p.id === userId);
    if (!updated) throw new Error('Employee not found.');
    return structuredClone(updated);
  },

  async rejectEmailProvisioningRequest(
    actorId: string,
    requestId: string,
    reason: string
  ): Promise<EmailProvisioningRequest> {
    const cleanReason = reason.trim() || 'Rejected by Administrator';
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('email_provisioning_requests')
        .update({ status: 'rejected', rejection_reason: cleanReason })
        .eq('id', requestId)
        .select('*')
        .single();
      if (error) throw error;
      return data as EmailProvisioningRequest;
    }

    const db = loadLocalDb();
    const actor = requireAdminActor(db, actorId);
    const reqRow = db.emailProvisioningRequests.find((r) => r.id === requestId);
    if (!reqRow) throw new Error('Email provisioning request not found.');
    if (reqRow.status !== 'pending') {
      throw new Error(`Cannot reject a request that is already ${reqRow.status}.`);
    }
    const oldReq = structuredClone(reqRow);
    reqRow.status = 'rejected';
    reqRow.rejection_reason = cleanReason;
    reqRow.updated_at = new Date().toISOString();
    appendAudit(db, {
      table_name: 'email_provisioning_requests',
      record_id: reqRow.id,
      action: 'UPDATE',
      actor_id: actor.id,
      actor_name: actor.full_name,
      old_data: oldReq as unknown as Record<string, unknown>,
      new_data: reqRow as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return structuredClone(reqRow);
  },

  async cancelEmailProvisioningRequest(
    actorId: string,
    requestId: string
  ): Promise<EmailProvisioningRequest> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('email_provisioning_requests')
        .update({ status: 'cancelled' })
        .eq('id', requestId)
        .select('*')
        .single();
      if (error) throw error;
      return data as EmailProvisioningRequest;
    }

    const db = loadLocalDb();
    const actor = requireHrOrAdminActor(db, actorId);
    const reqRow = db.emailProvisioningRequests.find((r) => r.id === requestId);
    if (!reqRow) throw new Error('Email provisioning request not found.');
    if (reqRow.status !== 'pending') {
      throw new Error(`Cannot cancel a request that is already ${reqRow.status}.`);
    }
    if (resolveOrgRole(actor) !== 'admin' && reqRow.requested_by !== actor.id) {
      throw new Error('FORBIDDEN: Only the requester or an Admin can cancel this request.');
    }
    const oldReq = structuredClone(reqRow);
    reqRow.status = 'cancelled';
    reqRow.updated_at = new Date().toISOString();
    appendAudit(db, {
      table_name: 'email_provisioning_requests',
      record_id: reqRow.id,
      action: 'UPDATE',
      actor_id: actor.id,
      actor_name: actor.full_name,
      old_data: oldReq as unknown as Record<string, unknown>,
      new_data: reqRow as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return structuredClone(reqRow);
  },

  // 3. Duplicate Client Detection (Cross-Rep Safe Metadata Only)
  async checkDuplicateClient(
    actorId: string,
    params: { email?: string; phone?: string; excludeClientId?: string }
  ): Promise<DuplicateCheckResult> {
    const normEmail = normalizeEmail(params.email);
    const normPhone = normalizePhone(params.phone);
    if (!normEmail && !normPhone) return { is_duplicate: false };

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('check_duplicate_client', {
        p_email: params.email || null,
        p_phone: params.phone || null,
        p_exclude_client_id: params.excludeClientId || null,
      });
      if (error) throw error;
      return data as DuplicateCheckResult;
    }

    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const matched = db.clients.find((c) => {
      if (c.is_deleted) return false;
      if (params.excludeClientId && c.id === params.excludeClientId) return false;
      const phoneMatch = normPhone && c.phone_normalized === normPhone;
      const emailMatch = normEmail && c.email_normalized === normEmail;
      return Boolean(phoneMatch || emailMatch);
    });
    if (!matched) return { is_duplicate: false };

    const owner = db.profiles.find((p) => p.id === matched.owner_id);
    const isMineOrAdmin = matched.owner_id === actor.id || resolveOrgRole(actor) === 'admin';
    const matchField: 'phone' | 'email' =
      normPhone && matched.phone_normalized === normPhone ? 'phone' : 'email';

    return {
      is_duplicate: true,
      match_field: matchField,
      owner_name: owner?.full_name || 'Another Sales Rep',
      is_mine: isMineOrAdmin,
      client_id: isMineOrAdmin ? matched.id : null,
    };
  },

  // 4. Clients CRUD
  async listClients(
    actorId: string,
    options?: { includeDeleted?: boolean; ownOnly?: boolean }
  ): Promise<Client[]> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const isAdmin = orgRole === 'admin';
    const isFinance = actorDept === 'finance';
    // Finance employees don't hold client.view_all: they see client rows (for
    // handoffs) but with contact details masked, like the permission set says.
    const financeSeesContacts = isFinance && resolvePermissions(actor).has(PERMISSIONS.CLIENT_VIEW_ALL);
    const isSalesTeamLead = orgRole === 'team_lead' && actorDept === 'sales';
    const scopedSalesIds = getScopedUserIdsForActor(db, actor);

    return db.clients
      .filter((c) => {
        if (isAdmin && options?.includeDeleted) return true;
        if (c.is_deleted) return false;
        // Only Sales, Finance and Admin may see client records at all. (Sales
        // reps see colleagues' clients with contacts masked, below; other
        // departments previously got every client via getClientById.)
        if (!isAdmin && !isFinance && actorDept !== 'sales') return false;
        if (options?.ownOnly && !isAdmin) {
          if (isFinance) return true;
          if (isSalesTeamLead && scopedSalesIds) return scopedSalesIds.has(c.owner_id);
          if (actorDept === 'sales') return c.owner_id === actor.id;
          return false;
        }
        return true;
      })
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map((c) => {
        const copy = structuredClone(c);
        const canSeeContact =
          isAdmin ||
          financeSeesContacts ||
          copy.owner_id === actor.id ||
          (isSalesTeamLead && Boolean(scopedSalesIds?.has(copy.owner_id)));
        if (!canSeeContact) {
          return {
            ...copy,
            phone: '',
            phone_normalized: null,
            email: '',
            email_normalized: null,
            is_contact_hidden: true,
          };
        }
        return { ...copy, is_contact_hidden: false };
      });
  },

  async getClientById(actorId: string, clientId: string): Promise<Client | null> {
    const list = await this.listClients(actorId, { includeDeleted: false });
    const client = list.find((c) => c.id === clientId) || null;
    if (!client) return client;
    // A Sales employee may only open their own clients by id (RLS clients_select
    // is owner-only too); colleagues' records stay out of reach.
    const actor = requireActiveActor(loadLocalDb(), actorId);
    if (
      resolveOrgRole(actor) === 'employee' &&
      normalizeDepartmentCode(actor.department_code ?? actor.role) === 'sales' &&
      client.owner_id !== actor.id
    ) {
      return null;
    }
    return client;
  },

  async createClient(
    actorId: string,
    input: {
      contact_name: string;
      company_name?: string;
      phone?: string;
      email?: string;
      address?: string;
      source: LeadSource;
      tags?: string[];
      notes?: string;
      onboarded_value_npr?: number;
      owner_id?: string;
    }
  ): Promise<Client> {
    const normEmail = normalizeEmail(input.email);
    const normPhone = normalizePhone(input.phone);

    if (!input.contact_name || input.contact_name.trim().length < 2) {
      throw new Error('Contact name must be at least 2 characters.');
    }
    if (!normEmail && !normPhone) {
      throw new Error('Provide at least a phone number or an email address.');
    }

    const dup = await this.checkDuplicateClient(actorId, { email: input.email, phone: input.phone });
    if (dup.is_duplicate) {
      throw new Error(
        `DUPLICATE_CLIENT: Matching ${dup.match_field} is already registered and assigned to ${dup.owner_name}.`
      );
    }

    const db = loadLocalDb();
    // Clients are created by Sales (or Admin); other departments only view them.
    const actor = requireSalesOrAdminActor(db, actorId);
    const nowIso = new Date().toISOString();
    const assignedOwner = resolveSalesRecordOwner(db, actor, input.owner_id);

    const newClient: Client = {
      id: uid('cli'),
      owner_id: assignedOwner,
      contact_name: input.contact_name.trim(),
      company_name: input.company_name?.trim() || '',
      phone: input.phone?.trim() || '',
      phone_normalized: normPhone,
      email: input.email?.trim() || '',
      email_normalized: normEmail,
      address: input.address?.trim() || '',
      source: input.source,
      tags: (input.tags || []).map((t) => t.trim()).filter(Boolean),
      notes: input.notes?.trim() || '',
      onboarded_value_npr: Math.max(0, Math.round(Number(input.onboarded_value_npr) || 0)),
      last_contacted_at: null,
      is_deleted: false,
      created_by: actor.id,
      created_at: nowIso,
      updated_at: nowIso,
    };

    db.clients.unshift(newClient);
    appendAudit(db, {
      table_name: 'clients',
      record_id: newClient.id,
      action: 'INSERT',
      actor_id: actor.id,
      new_data: newClient as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return structuredClone(newClient);
  },

  async updateClient(
    actorId: string,
    clientId: string,
    patch: Partial<
      Pick<
        Client,
        'contact_name' | 'company_name' | 'phone' | 'email' | 'address' | 'source' | 'tags' | 'notes' | 'owner_id'
      >
    >
  ): Promise<Client> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    const scopedIds = getScopedUserIdsForActor(db, actor);
    const client = db.clients.find((c) => c.id === clientId && !c.is_deleted);
    if (!client) throw new Error('Client record not found.');
    const canEdit =
      orgRole === 'admin' ||
      (orgRole === 'team_lead' && Boolean(scopedIds?.has(client.owner_id))) ||
      client.owner_id === actor.id;
    if (!canEdit) {
      throw new Error('FORBIDDEN: You can only edit clients assigned to you.');
    }
    const isOwnerChange = Boolean(patch.owner_id && patch.owner_id !== client.owner_id);
    if (isOwnerChange) {
      // Same rules as reassignClientOwner: active Sales member, own team for a Team Lead.
      requireSalesReassignTarget(db, actor, patch.owner_id as string, 'Clients');
    }

    const nextEmail = patch.email !== undefined ? patch.email : client.email;
    const nextPhone = patch.phone !== undefined ? patch.phone : client.phone;
    const normEmail = normalizeEmail(nextEmail);
    const normPhone = normalizePhone(nextPhone);
    if (!normEmail && !normPhone) {
      throw new Error('Client must retain at least a phone number or an email address.');
    }

    const dup = await this.checkDuplicateClient(actorId, {
      email: nextEmail,
      phone: nextPhone,
      excludeClientId: clientId,
    });
    if (dup.is_duplicate) {
      throw new Error(
        `DUPLICATE_CLIENT: Matching ${dup.match_field} is already registered and assigned to ${dup.owner_name}.`
      );
    }

    const oldData = structuredClone(client);
    const isReassign = isOwnerChange;
    const updatedAt = new Date().toISOString();

    Object.assign(client, {
      ...patch,
      phone_normalized: normPhone,
      email_normalized: normEmail,
      updated_at: updatedAt,
    });
    if (isReassign) {
      moveOpenActivitiesToOwner(db, 'client_id', client.id, client.owner_id, updatedAt);
    }

    appendAudit(db, {
      table_name: 'clients',
      record_id: client.id,
      action: isReassign ? 'REASSIGN' : 'UPDATE',
      actor_id: actor.id,
      old_data: oldData as unknown as Record<string, unknown>,
      new_data: client as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return structuredClone(client);
  },

  async softDeleteClient(actorId: string, clientId: string): Promise<void> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const client = db.clients.find((c) => c.id === clientId && !c.is_deleted);
    if (!client) throw new Error('Client record not found.');
    if (resolveOrgRole(actor) === 'employee') {
      throw new Error('FORBIDDEN: Employees cannot delete client records.');
    }
    if (orgRole !== 'admin') {
      const scopedIds = getScopedUserIdsForActor(db, actor);
      if (actorDept !== 'sales' || !scopedIds?.has(client.owner_id)) {
        throw new Error('FORBIDDEN: Cannot archive another salesperson client.');
      }
    }

    const oldData = structuredClone(client);
    const nowIso = new Date().toISOString();
    client.is_deleted = true;
    client.deleted_at = nowIso;
    client.deleted_by = actor.id;
    client.updated_at = nowIso;

    appendAudit(db, {
      table_name: 'clients',
      record_id: client.id,
      action: 'SOFT_DELETE',
      actor_id: actor.id,
      old_data: oldData as unknown as Record<string, unknown>,
      new_data: client as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
  },

  // 6. Activities & Follow-Up Tasks
  async listActivities(
    actorId: string,
    options?: { clientId?: string; onlyOpenTasks?: boolean; includeDeleted?: boolean }
  ): Promise<Activity[]> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const scopedIds = getScopedUserIdsForActor(db, actor);
    // A client's timeline shows its whole history to the current owner,
    // including what a previous owner logged before the client was handed over
    // (same rule as the Supabase activities_select policy). Unfiltered lists
    // stay limited to the actor's own work: they feed Tasks and daily tallies.
    const historyClient = options?.clientId
      ? db.clients.find((c) => c.id === options.clientId && !c.is_deleted)
      : undefined;
    const ownsHistoryClient = Boolean(historyClient && scopedIds?.has(historyClient.owner_id));

    return db.activities
      .filter((a) => {
        if (!options?.includeDeleted && a.is_deleted) return false;
        if (options?.clientId && a.client_id !== options.clientId) return false;
        if (options?.onlyOpenTasks && (!a.is_task || Boolean(a.completed_at))) return false;
        if (orgRole === 'admin') return true;
        if (actorDept === 'sales' && scopedIds) return ownsHistoryClient || scopedIds.has(a.user_id);
        return false;
      })
      .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
      .map((a) => structuredClone(a));
  },

  async createActivity(
    actorId: string,
    input: {
      client_id?: string | null;
      lead_id?: string | null;
      type: ActivityType;
      outcome?: string;
      summary: string;
      notes?: string;
      is_task?: boolean;
      due_at?: string | null;
    }
  ): Promise<Activity> {
    if (!input.summary || input.summary.trim().length < 2) {
      throw new Error('Activity summary must be at least 2 characters.');
    }
    if (!input.client_id && !input.lead_id) {
      throw new Error('Select a Lead or Client for this follow-up.');
    }

    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    const scopedIds = getScopedUserIdsForActor(db, actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const client = input.client_id
      ? db.clients.find((c) => c.id === input.client_id && !c.is_deleted)
      : null;
    const lead = input.lead_id
      ? (db.leads || []).find((l) => l.id === input.lead_id && !l.is_deleted)
      : null;
    if (input.client_id && !client) throw new Error('Client not found.');
    // The database hides a converted lead from the client's new owner. The
    // client decides access then, and the link to the lead is kept.
    const hiddenLeadId = remoteStore && client && !lead ? input.lead_id : null;
    if (input.lead_id && !lead && !hiddenLeadId) throw new Error('Lead not found.');

    const targetOwnerId = client?.owner_id || lead?.owner_id || actor.id;
    const canLog =
      orgRole === 'admin' ||
      (orgRole === 'team_lead' &&
        actorDept === 'sales' &&
        Boolean(scopedIds?.has(targetOwnerId))) ||
      targetOwnerId === actor.id;
    if (!canLog) {
      throw new Error('FORBIDDEN: Cannot log activity on another salesperson record.');
    }

    const nowIso = new Date().toISOString();
    const act: Activity = {
      id: uid('act'),
      client_id: client?.id || null,
      lead_id: lead?.id || hiddenLeadId || null,
      // Assign the follow-up to the record owner (not the creator) so it shows
      // up in the owner's /follow-ups even when a Team Lead schedules it.
      user_id: targetOwnerId,
      type: input.type,
      outcome: input.outcome?.trim() || null,
      notes: input.notes?.trim() || null,
      summary: input.summary.trim(),
      occurred_at: nowIso,
      is_task: Boolean(input.is_task),
      due_at: input.due_at || null,
      completed_at: null,
      is_deleted: false,
      created_at: nowIso,
      updated_at: nowIso,
    };

    db.activities.unshift(act);
    if (!act.is_task && client) {
      client.last_contacted_at = nowIso;
      client.updated_at = nowIso;
    }
    if (act.is_task && act.due_at && act.lead_id) {
      syncLeadFollowupDate(db, act.lead_id);
    }

    appendAudit(db, {
      table_name: 'activities',
      record_id: act.id,
      action: 'INSERT',
      actor_id: actor.id,
      new_data: act as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return structuredClone(act);
  },

  async completeTask(
    actorId: string,
    taskId: string,
    params: {
      outcome: string;
      nextFollowupDate?: string | null;
      nextSummary?: string | null;
    }
  ): Promise<void> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    const scopedIds = getScopedUserIdsForActor(db, actor);

    const task = db.activities.find((a) => a.id === taskId && !a.is_deleted);
    if (!task) throw new Error('Task not found.');
    const canComplete =
      orgRole === 'admin' ||
      (orgRole === 'team_lead' && Boolean(scopedIds?.has(task.user_id))) ||
      task.user_id === actor.id;
    if (!canComplete) {
      throw new Error('FORBIDDEN: You can only complete tasks assigned to you.');
    }

    const oldData = structuredClone(task);
    const nowIso = new Date().toISOString();
    task.completed_at = nowIso;
    task.outcome = params.outcome.trim() || 'Completed';
    task.occurred_at = nowIso;
    task.updated_at = nowIso;

    const client = db.clients.find((c) => c.id === task.client_id);
    if (client) {
      client.last_contacted_at = nowIso;
      client.updated_at = nowIso;
    }
    if (task.lead_id) syncLeadFollowupDate(db, task.lead_id);

    appendAudit(db, {
      table_name: 'activities',
      record_id: task.id,
      action: 'UPDATE',
      actor_id: actor.id,
      old_data: oldData as unknown as Record<string, unknown>,
      new_data: task as unknown as Record<string, unknown>,
    });

    saveLocalDb(db);

    if (params.nextFollowupDate) {
      await this.createActivity(actorId, {
        client_id: task.client_id,
        lead_id: task.lead_id,
        type: 'follow_up',
        summary: params.nextSummary?.trim() || 'Next scheduled follow up',
        is_task: true,
        due_at: `${params.nextFollowupDate}T10:00:00.000Z`,
      });
    }
  },

  /** Schedule a follow-up against an unconverted lead or an existing client. */
  async scheduleFollowUp(
    actorId: string,
    input: {
      leadId?: string | null;
      clientId?: string | null;
      type: ActivityType;
      summary?: string;
      notes: string;
      dueAt: string;
    }
  ): Promise<Activity> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    if (!input.leadId && !input.clientId) {
      throw new Error('Select a Lead or Client for this follow-up.');
    }
    const lead = input.leadId
      ? (db.leads || []).find((l) => l.id === input.leadId && !l.is_deleted)
      : null;
    const client = input.clientId
      ? db.clients.find((c) => c.id === input.clientId && !c.is_deleted)
      : null;
    if (input.leadId && !lead) throw new Error('Lead not found.');
    if (input.clientId && !client) throw new Error('Client not found.');
    if (lead && !canManageLeadRecord(db, actor, lead)) {
      throw new Error('FORBIDDEN: You can only schedule follow-ups for your own leads.');
    }
    if (client && !canManageClientRecord(db, actor, client)) {
      throw new Error('FORBIDDEN: You can only schedule follow-ups for your own clients.');
    }

    const label =
      input.summary?.trim() ||
      `${input.type === 'call' ? 'Call' : input.type === 'meeting' ? 'Meeting' : 'Follow-up'}: ${
        lead?.name || client?.contact_name || 'Follow-up'
      }`;
    const created = await this.createActivity(actorId, {
      client_id: client?.id ?? null,
      lead_id: lead?.id ?? null,
      type: input.type,
      summary: label,
      notes: input.notes,
      is_task: true,
      due_at: input.dueAt,
    });

    if (lead) {
      const activityDb = loadLocalDb();
      appendLeadActivity(activityDb, {
        leadId: lead.id,
        actorId: actor.id,
        type: 'followup_added',
        body: `${label} on ${input.dueAt.slice(0, 10)}`,
        metadata: { activity_id: created.id, type: input.type, due_at: input.dueAt },
      });
      saveLocalDb(activityDb);
    }
    return created;
  },

  async reassignLeadOwner(
    actorId: string,
    leadId: string,
    newOwnerId: string
  ): Promise<Lead> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    if (orgRole !== 'admin' && orgRole !== 'team_lead') {
      throw new Error('FORBIDDEN: Only a Team Lead or Administrator can reassign leads.');
    }
    const lead = (db.leads || []).find((l) => l.id === leadId && !l.is_deleted);
    if (!lead) throw new Error('Lead not found.');
    if (!canManageLeadRecord(db, actor, lead)) {
      throw new Error('FORBIDDEN: You can only reassign Sales leads.');
    }
    const nextOwner = requireSalesReassignTarget(db, actor, newOwnerId, 'Leads');

    const oldOwner = lead.owner_id;
    lead.owner_id = nextOwner.id;
    lead.updated_at = new Date().toISOString();
    moveOpenActivitiesToOwner(db, 'lead_id', lead.id, nextOwner.id, lead.updated_at);
    appendLeadActivity(db, {
      leadId: lead.id,
      actorId: actor.id,
      type: 'reassigned',
      body: `Reassigned from ${oldOwner} to ${nextOwner.id}`,
      metadata: { from: oldOwner, to: nextOwner.id },
    });
    appendAudit(db, {
      table_name: 'leads',
      record_id: lead.id,
      action: 'REASSIGN',
      actor_id: actor.id,
      old_data: { owner_id: oldOwner },
      new_data: { owner_id: nextOwner.id },
    });
    saveLocalDb(db);
    return structuredClone(lead);
  },

  async reassignClientOwner(
    actorId: string,
    clientId: string,
    newOwnerId: string
  ): Promise<Client> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    if (orgRole !== 'admin' && orgRole !== 'team_lead') {
      throw new Error('FORBIDDEN: Only a Team Lead or Administrator can reassign clients.');
    }
    const client = db.clients.find((c) => c.id === clientId && !c.is_deleted);
    if (!client) throw new Error('Client not found.');
    if (!canManageClientRecord(db, actor, client)) {
      throw new Error('FORBIDDEN: You can only reassign Sales clients.');
    }
    const nextOwner = requireSalesReassignTarget(db, actor, newOwnerId, 'Clients');

    const oldOwner = client.owner_id;
    client.owner_id = nextOwner.id;
    client.updated_at = new Date().toISOString();
    moveOpenActivitiesToOwner(db, 'client_id', client.id, nextOwner.id, client.updated_at);
    appendAudit(db, {
      table_name: 'clients',
      record_id: client.id,
      action: 'REASSIGN',
      actor_id: actor.id,
      old_data: { owner_id: oldOwner },
      new_data: { owner_id: nextOwner.id },
    });
    saveLocalDb(db);
    return structuredClone(client);
  },

  // 7. Daily Progress Auto-Tally & Check-Ins
  async getDailyAutoRollup(
    actorId: string,
    targetUserId: string,
    dateStr: string = getKathmanduDateString()
  ): Promise<{ calls: number; meetings: number; followups: number }> {
    const acts = await this.listActivities(actorId);

    const dayActs = acts.filter(
      (a) =>
        !a.is_deleted &&
        a.user_id === targetUserId &&
        getKathmanduDateString(new Date(a.occurred_at)) === dateStr
    );

    const calls = dayActs.filter((a) => a.type === 'call' && !a.is_task).length;
    const meetings = dayActs.filter((a) => a.type === 'meeting' && !a.is_task).length;
    const followups = dayActs.filter(
      (a) => a.is_task && a.completed_at && getKathmanduDateString(new Date(a.completed_at)) === dateStr
    ).length;
    return { calls, meetings, followups };
  },

  /**
 * Paginated daily-report history with a strict server-side access boundary.
 *
 * - Employees may only read their own reports.
 * - Team Leads may read reports of members of their own department.
 * - Administrators may read any user's reports.
 * - The target user is always resolved from the `userId` argument, never
 *   trusted from the client. Asking for someone outside your scope gets
 *   FORBIDDEN rather than a silently scoped result.
 */
async listDailyProgressReports(
  actorId: string,
  query: DailyProgressReportQuery = {}
): Promise<DailyProgressReportPage> {
  const page = normalizeReportPage(query.page);
  const pageSize = normalizeReportPageSize(query.pageSize);
  const requestedUserId = (query.userId || '').trim();
  const dateFilters = {
    logDate: query.logDate?.trim() || undefined,
    fromDate: query.fromDate?.trim() || undefined,
    toDate: query.toDate?.trim() || undefined,
  };

  if (isSupabaseConfigured && supabase) {
    const { data: actor, error: actorError } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', actorId)
      .maybeSingle();
    if (actorError) throw actorError;
    if (!actor || (actor as Profile).status !== 'active') {
      throw new Error('UNAUTHORIZED: Active CRM session required.');
    }
    const actorOrgRole = resolveOrgRole(actor as Profile);
    const targetUserId = requestedUserId || actorId;
    if (targetUserId !== actorId && actorOrgRole === 'employee') {
      throw new Error("FORBIDDEN: You can only view your own daily reports.");
    }

    if (targetUserId !== actorId) {
      const { data: target, error: targetError } = await supabase
        .from('profiles')
        .select('id, department_code, role')
        .eq('id', targetUserId)
        .maybeSingle();
      if (targetError) throw targetError;
      if (!target) throw new Error('Employee not found.');
      if (
        actorOrgRole === 'team_lead' &&
        normalizeDepartmentCode(target.department_code ?? target.role) !==
          normalizeDepartmentCode((actor as Profile).department_code ?? (actor as Profile).role)
      ) {
        throw new Error('FORBIDDEN: You can only view daily reports of your own team.');
      }
    }

    let scoped = supabase
      .from('daily_progress_logs')
      .select('*', { count: 'exact' })
      .eq('user_id', targetUserId);
    scoped = applyReportDateFilters(scoped, dateFilters);
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    const { data, error, count } = await scoped
      .order('log_date', { ascending: false })
      .range(from, to);
    if (error) throw error;

    const total = count ?? 0;
    return {
      logs: ((data || []) as DailyProgressLog[]).map(mapDailyProgressLog),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      userId: targetUserId,
      isOwn: targetUserId === actorId,
    };
  }

  const db = loadLocalDb();
  const actor = requireActiveActor(db, actorId);
  const targetUserId = requestedUserId || actorId;

  // Security boundary: employees see only their own reports; a Team Lead
  // sees their department's members; an Admin sees anyone.
  if (targetUserId !== actorId && resolveOrgRole(actor) === 'employee') {
    throw new Error('FORBIDDEN: You can only view your own daily reports.');
  }

  const target = db.profiles.find((p) => p.id === targetUserId);
  if (!target) throw new Error('Employee not found.');
  const scopedIds = getScopedUserIdsForActor(db, actor);
  if (scopedIds && !scopedIds.has(targetUserId)) {
    throw new Error('FORBIDDEN: You can only view daily reports of your own team.');
  }

  const filtered = db.dailyLogs
    .filter((log) => log.user_id === targetUserId)
    .filter((log) => matchesReportDateFilter(log.log_date, dateFilters))
    .sort((a, b) => {
      const byDate = b.log_date.localeCompare(a.log_date);
      if (byDate !== 0) return byDate;
      return String(b.created_at || '').localeCompare(String(a.created_at || ''));
    });

  const total = filtered.length;
  const from = (page - 1) * pageSize;
  const pageRows = filtered.slice(from, from + pageSize);

  return {
    logs: pageRows.map((log) => mapDailyProgressLog(structuredClone(log))),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    userId: targetUserId,
    isOwn: targetUserId === actorId,
  };
},

  async listDailyLogs(actorId: string): Promise<DailyProgressLog[]> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('daily_progress_logs')
        .select('*')
        .order('log_date', { ascending: false });
      if (error) throw error;
      return (data || []) as DailyProgressLog[];
    }
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const scopedIds = getScopedUserIdsForActor(db, actor);
    return db.dailyLogs
      .filter((l) => !scopedIds || scopedIds.has(l.user_id))
      .sort((a, b) => b.log_date.localeCompare(a.log_date))
      .map((l) => structuredClone(l));
  },

  async upsertDailyLog(
    actorId: string,
    input: {
      log_date: string;
      calls_count: number;
      meetings_count: number;
      followups_completed: number;
      summary_note: string;
      blockers?: string;
      priorities?: string;
    }
  ): Promise<DailyProgressLog> {
    if (!input.summary_note || input.summary_note.trim().length < 5) {
      throw new Error('Write at least a short daily summary note.');
    }
    // Past reports are read-only: only today's (Kathmandu) report can be saved.
    if (input.log_date !== getKathmanduDateString()) {
      throw new Error("REPORT_LOCKED: Only today's daily report can be submitted or edited.");
    }

    if (isSupabaseConfigured && supabase) {
      // Count calls/meetings from the user's own activities, not the client's numbers.
      const { data: actRows, error: actError } = await supabase
        .from('activities')
        .select('user_id, type, is_task, due_at, occurred_at, created_at, is_deleted')
        .eq('user_id', actorId)
        .eq('is_deleted', false)
        .in('type', ['call', 'meeting']);
      if (actError) throw actError;
      const remoteCounts = countCallsAndMeetings(
        (actRows || []) as Activity[],
        actorId,
        input.log_date
      );
      const { data, error } = await supabase
        .from('daily_progress_logs')
        .upsert(
          {
            user_id: actorId,
            log_date: input.log_date,
            calls_count: remoteCounts.calls,
            meetings_count: remoteCounts.meetings,
            followups_completed: input.followups_completed,
            summary_note: input.summary_note.trim(),
            blockers: input.blockers?.trim() || null,
            priorities: input.priorities?.trim() || null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,log_date' }
        )
        .select('*')
        .single();
      if (error) throw error;
      return data as DailyProgressLog;
    }

    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const nowIso = new Date().toISOString();
    const counts = countCallsAndMeetings(db.activities || [], actor.id, input.log_date);
    const existing = db.dailyLogs.find((l) => l.user_id === actor.id && l.log_date === input.log_date);

    if (existing) {
      const oldData = structuredClone(existing);
      Object.assign(existing, {
        calls_count: counts.calls,
        meetings_count: counts.meetings,
        followups_completed: Math.max(0, Number(input.followups_completed) || 0),
        summary_note: input.summary_note.trim(),
        blockers: input.blockers?.trim() || null,
        priorities: input.priorities?.trim() || null,
        updated_at: nowIso,
      });
      appendAudit(db, {
        table_name: 'daily_progress_logs',
        record_id: existing.id,
        action: 'UPDATE',
        actor_id: actor.id,
        old_data: oldData as unknown as Record<string, unknown>,
        new_data: existing as unknown as Record<string, unknown>,
      });
      saveLocalDb(db);
      return structuredClone(existing);
    }

    const created: DailyProgressLog = {
      id: uid('dlog'),
      user_id: actor.id,
      log_date: input.log_date,
      calls_count: counts.calls,
      meetings_count: counts.meetings,
      followups_completed: Math.max(0, Number(input.followups_completed) || 0),
      summary_note: input.summary_note.trim(),
      blockers: input.blockers?.trim() || null,
      priorities: input.priorities?.trim() || null,
      submitted_at: nowIso,
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.dailyLogs.unshift(created);
    appendAudit(db, {
      table_name: 'daily_progress_logs',
      record_id: created.id,
      action: 'INSERT',
      actor_id: actor.id,
      new_data: created as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return structuredClone(created);
  },

  // 7b. Team Lead weekly reports
  /** Weekly reports the actor may read, newest week first. */
  async listWeeklyReports(
    actorId: string,
    filters?: { department?: ReportDepartment; weekStart?: string }
  ): Promise<WeeklyReport[]> {
    const actor = await resolveWeeklyReportActor(actorId);
    const scope = weeklyReportReadScope(actor);
    if (filters?.department && !scope.includes(filters.department)) {
      throw new Error("FORBIDDEN: You can only view your own department's weekly reports.");
    }
    const departments = filters?.department ? [filters.department] : scope;

    if (isSupabaseConfigured && supabase) {
      let query = supabase
        .from('weekly_reports')
        .select('*')
        .in('department_code', departments as string[])
        .order('week_start', { ascending: false });
      if (filters?.weekStart) query = query.eq('week_start', filters.weekStart);
      const { data, error } = await query;
      if (error) throw error;
      return sortWeeklyReports((data || []) as WeeklyReport[]);
    }

    const db = loadLocalDb();
    return sortWeeklyReports(
      (db.weeklyReports || []).filter(
        (r) =>
          departments.includes(r.department_code) &&
          (!filters?.weekStart || r.week_start === filters.weekStart)
      )
    ).map((r) => structuredClone(r));
  },

  /**
   * Per-department submission state for a week (default: this week). Admins
   * get every department; a Team Lead gets their own.
   */
  async getWeeklyReportStatus(actorId: string, weekStart?: string): Promise<WeeklyReportStatusRow[]> {
    const actor = await resolveWeeklyReportActor(actorId);
    const scope = weeklyReportReadScope(actor);
    const week = weekStart || currentWeekStart();
    if (!isWeekStart(week)) {
      throw new Error('VALIDATION: The report week must start on a Sunday (YYYY-MM-DD).');
    }
    const [reports, profiles] = await Promise.all([
      this.listWeeklyReports(actorId, { weekStart: week }),
      this.listProfiles(actorId).catch(() => loadLocalDb().profiles),
    ]);
    return scope.map((dept) => {
      const lead = profiles.find(
        (p) =>
          p.status === 'active' &&
          normalizeDepartmentCode(p.department_code ?? p.role) === dept &&
          resolveOrgRole(p) === 'team_lead'
      );
      return {
        department_code: dept,
        department_name: departmentDisplayName(dept),
        team_lead_id: lead?.id ?? null,
        team_lead_name: lead ? lead.full_name || lead.email : null,
        report: reports.find((r) => r.department_code === dept) ?? null,
      };
    });
  },

  /**
   * A Team Lead submits (or revises) their own department's report for this
   * week or last week. Admins and employees cannot submit.
   */
  async submitWeeklyReport(
    actorId: string,
    input: { week_start?: string; work_completed: string; pending_items?: string; comments?: string }
  ): Promise<WeeklyReport> {
    const actor = await resolveWeeklyReportActor(actorId);
    const dept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    if (resolveOrgRole(actor) !== 'team_lead' || dept === 'admin') {
      throw new Error('FORBIDDEN: Only a department Team Lead can submit its weekly report.');
    }
    const clean = validateWeeklyReportInput(input);
    const nowIso = new Date().toISOString();
    const fields = {
      department_code: dept as ReportDepartment,
      team_lead_id: actor.id,
      team_lead_name: actor.full_name || actor.email,
      week_start: clean.weekStart,
      week_end: weekEndFor(clean.weekStart),
      work_completed: clean.workCompleted,
      pending_items: clean.pendingItems,
      comments: clean.comments,
      submitted_at: nowIso,
      updated_at: nowIso,
    };

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('weekly_reports')
        .upsert(fields, { onConflict: 'department_code,week_start' })
        .select('*')
        .single();
      if (error) throw error;
      return data as WeeklyReport;
    }

    const db = loadLocalDb();
    db.weeklyReports = db.weeklyReports || [];
    const existing = db.weeklyReports.find(
      (r) => r.department_code === fields.department_code && r.week_start === fields.week_start
    );
    if (existing) {
      const oldData = structuredClone(existing);
      Object.assign(existing, fields);
      appendAudit(db, {
        table_name: 'weekly_reports',
        record_id: existing.id,
        action: 'UPDATE',
        actor_id: actor.id,
        old_data: oldData as unknown as Record<string, unknown>,
        new_data: existing as unknown as Record<string, unknown>,
      });
      saveLocalDb(db);
      return structuredClone(existing);
    }
    const created: WeeklyReport = { id: uid('wrep'), ...fields, created_at: nowIso };
    db.weeklyReports.unshift(created);
    appendAudit(db, {
      table_name: 'weekly_reports',
      record_id: created.id,
      action: 'INSERT',
      actor_id: actor.id,
      new_data: created as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return structuredClone(created);
  },

  // 8. Monthly Revenue & Activity Targets
  async listTargets(actorId: string, periodMonth?: string): Promise<SalesTarget[]> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const scopedIds = getScopedUserIdsForActor(db, actor);
    const monthPrefix = periodMonth ? periodMonth.slice(0, 7) : undefined;
    return db.targets
      .filter((t) => {
        if (scopedIds && !scopedIds.has(t.user_id)) return false;
        if (monthPrefix && !t.period_month.startsWith(monthPrefix)) return false;
        return true;
      })
      .map((t) => structuredClone(t));
  },

  async upsertTarget(
    actorId: string,
    input: {
      user_id: string;
      period_month: string;
      revenue_target_npr: number;
      clients_target?: number;
      daily_calls_target: number;
      daily_meetings_target: number;
    }
  ): Promise<SalesTarget> {
    const db = loadLocalDb();
    const actor = requireAdminOrTeamLeadActor(db, actorId);
    if (resolveOrgRole(actor) === 'team_lead') {
      const targetUser = db.profiles.find((p) => p.id === input.user_id);
      const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
      const targetDept = normalizeDepartmentCode(targetUser?.department_code ?? targetUser?.role);
      if (!targetUser || targetDept !== actorDept) {
        throw new Error(
          'FORBIDDEN: Team Leads can only set targets for members of their own department.'
        );
      }
    }

    const nowIso = new Date().toISOString();
    const monthPrefix = input.period_month.slice(0, 7);
    const existing = db.targets.find(
      (t) => t.user_id === input.user_id && t.period_month.startsWith(monthPrefix)
    );

    if (existing) {
      const oldData = structuredClone(existing);
      Object.assign(existing, { ...input, set_by: actorId, updated_at: nowIso });
      appendAudit(db, {
        table_name: 'sales_targets',
        record_id: existing.id,
        action: 'UPDATE',
        actor_id: actorId,
        old_data: oldData as unknown as Record<string, unknown>,
        new_data: existing as unknown as Record<string, unknown>,
      });
      saveLocalDb(db);
      return structuredClone(existing);
    }

    const created: SalesTarget = {
      id: uid('tgt'),
      ...input,
      set_by: actorId,
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.targets.push(created);
    appendAudit(db, {
      table_name: 'sales_targets',
      record_id: created.id,
      action: 'INSERT',
      actor_id: actorId,
      new_data: created as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return structuredClone(created);
  },

  // ---------------------------------------------------------------------------
  // Department & Employee Targets (Admin management dashboards)
  // ---------------------------------------------------------------------------
  async listDepartmentTargets(
    actorId: string,
    filters: {
      department_code?: AdminDepartmentSlug;
      period_type?: TargetPeriodType;
      period_start?: string;
    } = {},
  ): Promise<DepartmentTarget[]> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    if (orgRole !== 'admin' && orgRole !== 'team_lead') {
      throw new Error('FORBIDDEN: Department targets are restricted to Admin and Team Leads.');
    }
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    return structuredClone(
      (db.departmentTargets ?? []).filter((row) => {
        if (filters.department_code && row.department_code !== filters.department_code) return false;
        if (filters.period_type && row.period_type !== filters.period_type) return false;
        if (filters.period_start && row.period_start !== filters.period_start) return false;
        if (orgRole === 'team_lead') {
          return row.department_code === actorDept;
        }
        return true;
      }),
    );
  },

  async upsertDepartmentTarget(
    actorId: string,
    input: {
      department_code: AdminDepartmentSlug;
      period_type: TargetPeriodType;
      period_start: string;
      metric: string;
      target_value: number;
      status?: TargetLifecycleStatus;
      notes?: string | null;
    },
  ): Promise<DepartmentTarget> {
    const db = loadLocalDb();
    const actor = requireAdminActor(db, actorId);
    if (!input.metric.trim()) throw new Error('Select a target metric.');
    if (!Number.isFinite(input.target_value) || input.target_value < 0) {
      throw new Error('Target value must be a non-negative number.');
    }
    const nowIso = new Date().toISOString();
    const periodStart = normalizeTargetPeriodStart(input.period_type, input.period_start);
    db.departmentTargets = db.departmentTargets ?? [];
    const existing = db.departmentTargets.find(
      (row) =>
        row.department_code === input.department_code &&
        row.period_type === input.period_type &&
        row.period_start === periodStart &&
        row.metric === input.metric,
    );
    if (existing) {
      const oldData = structuredClone(existing);
      existing.target_value = input.target_value;
      existing.status = input.status ?? existing.status ?? 'active';
      existing.notes = input.notes ?? existing.notes ?? null;
      existing.set_by = actor.id;
      existing.updated_at = nowIso;
      appendAudit(db, {
        table_name: 'department_targets',
        record_id: existing.id,
        action: 'UPDATE',
        actor_id: actor.id,
        old_data: oldData as unknown as Record<string, unknown>,
        new_data: existing as unknown as Record<string, unknown>,
      });
      saveLocalDb(db);
      return structuredClone(existing);
    }
    const created: DepartmentTarget = {
      id: uid('dtgt'),
      department_code: input.department_code,
      period_type: input.period_type,
      period_start: periodStart,
      metric: input.metric,
      target_value: input.target_value,
      status: input.status ?? 'active',
      notes: input.notes ?? null,
      set_by: actor.id,
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.departmentTargets.unshift(created);
    appendAudit(db, {
      table_name: 'department_targets',
      record_id: created.id,
      action: 'INSERT',
      actor_id: actor.id,
      new_data: created as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return structuredClone(created);
  },

  async deleteDepartmentTarget(actorId: string, targetId: string): Promise<void> {
    const db = loadLocalDb();
    const actor = requireAdminActor(db, actorId);
    const index = (db.departmentTargets ?? []).findIndex((row) => row.id === targetId);
    if (index < 0) throw new Error('Department target not found.');
    const [removed] = db.departmentTargets.splice(index, 1);
    appendAudit(db, {
      table_name: 'department_targets',
      record_id: removed.id,
      action: 'DELETE',
      actor_id: actor.id,
      old_data: removed as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
  },

  async listEmployeeTargets(
    actorId: string,
    filters: {
      department_code?: AdminDepartmentSlug;
      user_id?: string;
      period_type?: TargetPeriodType;
      period_start?: string;
    } = {},
  ): Promise<EmployeeTarget[]> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    if (orgRole === 'employee' && filters.user_id && filters.user_id !== actor.id) {
      throw new Error('FORBIDDEN: Employees can only view their own targets.');
    }
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const scopedIds =
      orgRole === 'team_lead'
        ? new Set(
            db.profiles
              .filter((p) => normalizeDepartmentCode(p.department_code ?? p.role) === actorDept)
              .map((p) => p.id),
          )
        : null;
    return structuredClone(
      (db.employeeTargets ?? []).filter((row) => {
        if (filters.department_code && row.department_code !== filters.department_code) {
          return false;
        }
        if (filters.user_id && row.user_id !== filters.user_id) return false;
        if (filters.period_type && row.period_type !== filters.period_type) return false;
        if (filters.period_start && row.period_start !== filters.period_start) return false;
        if (orgRole === 'employee') return row.user_id === actor.id;
        if (orgRole === 'team_lead' && scopedIds) return scopedIds.has(row.user_id);
        return true;
      }),
    );
  },

  async upsertEmployeeTarget(
    actorId: string,
    input: {
      user_id: string;
      department_code?: AdminDepartmentSlug;
      period_type: TargetPeriodType;
      period_start: string;
      metric: string;
      target_value: number;
      status?: TargetLifecycleStatus;
      notes?: string | null;
    },
  ): Promise<EmployeeTarget> {
    const db = loadLocalDb();
    const actor = requireAdminActor(db, actorId);
    const targetUser = db.profiles.find((p) => p.id === input.user_id);
    if (!targetUser) throw new Error('Employee profile not found.');
    if (!input.metric.trim()) throw new Error('Select a target metric.');
    if (!Number.isFinite(input.target_value) || input.target_value < 0) {
      throw new Error('Target value must be a non-negative number.');
    }
    const nowIso = new Date().toISOString();
    const periodStart = normalizeTargetPeriodStart(input.period_type, input.period_start);
    const departmentCode =
      input.department_code ??
      (normalizeDepartmentCode(
        targetUser.department_code ?? targetUser.role,
      ) as AdminDepartmentSlug);
    db.employeeTargets = db.employeeTargets ?? [];
    const existing = db.employeeTargets.find(
      (row) =>
        row.user_id === input.user_id &&
        row.period_type === input.period_type &&
        row.period_start === periodStart &&
        row.metric === input.metric,
    );
    let saved: EmployeeTarget;
    if (existing) {
      const oldData = structuredClone(existing);
      existing.department_code = departmentCode;
      existing.target_value = input.target_value;
      existing.status = input.status ?? existing.status ?? 'active';
      existing.notes = input.notes ?? existing.notes ?? null;
      existing.set_by = actor.id;
      existing.updated_at = nowIso;
      appendAudit(db, {
        table_name: 'employee_targets',
        record_id: existing.id,
        action: 'UPDATE',
        actor_id: actor.id,
        old_data: oldData as unknown as Record<string, unknown>,
        new_data: existing as unknown as Record<string, unknown>,
      });
      saved = existing;
    } else {
      const created: EmployeeTarget = {
        id: uid('etgt'),
        user_id: input.user_id,
        department_code: departmentCode,
        period_type: input.period_type,
        period_start: periodStart,
        metric: input.metric,
        target_value: input.target_value,
        status: input.status ?? 'active',
        notes: input.notes ?? null,
        set_by: actor.id,
        created_at: nowIso,
        updated_at: nowIso,
      };
      db.employeeTargets.unshift(created);
      appendAudit(db, {
        table_name: 'employee_targets',
        record_id: created.id,
        action: 'INSERT',
        actor_id: actor.id,
        new_data: created as unknown as Record<string, unknown>,
      });
      saved = created;
    }
    syncSalesTargetFromEmployeeTarget(db, actor.id, saved);
    saveLocalDb(db);
    return structuredClone(saved);
  },

  // 9. Offboarding Kill-Switch & Atomic Portfolio Transfer
  async transferUserPortfolio(
    actorId: string,
    params: {
      fromUserId: string;
      toUserId: string;
      clientIds?: string[];
      reason: string;
    }
  ): Promise<{ clients_moved: number; tasks_moved: number }> {
    if (params.fromUserId === params.toUserId) {
      throw new Error('Source and target assignee must be different team members.');
    }

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('transfer_user_portfolio', {
        p_from_user: params.fromUserId,
        p_to_user: params.toUserId,
        p_client_ids: params.clientIds || null,
        p_reason: params.reason,
      });
      if (error) throw error;
      return data as { clients_moved: number; tasks_moved: number };
    }

    const db = loadLocalDb();
    const actor = requireAdminOrTeamLeadActor(db, actorId);
    const targetProfile = db.profiles.find((p) => p.id === params.toUserId && p.status === 'active');
    if (!targetProfile) {
      throw new Error('Target assignee must be an active user.');
    }
    // A portfolio is Sales clients and tasks: it can only go to an active Sales
    // member, or the records end up where no Sales lead can see them.
    if (normalizeDepartmentCode(targetProfile.department_code ?? targetProfile.role) !== 'sales') {
      throw new Error('FORBIDDEN: A Sales portfolio can only be transferred to an active Sales team member.');
    }
    if (resolveOrgRole(actor) === 'team_lead') {
      const sourceProfile = db.profiles.find((p) => p.id === params.fromUserId);
      const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
      if (
        normalizeDepartmentCode(sourceProfile?.department_code ?? sourceProfile?.role) !== actorDept ||
        normalizeDepartmentCode(targetProfile.department_code ?? targetProfile.role) !== actorDept
      ) {
        throw new Error('FORBIDDEN: Team Leads can only transfer portfolios within their own department.');
      }
    }

    const filterSet = params.clientIds ? new Set(params.clientIds) : null;
    const nowIso = new Date().toISOString();

    const movedClientIds: string[] = [];
    for (const c of db.clients) {
      if (!c.is_deleted && c.owner_id === params.fromUserId && (!filterSet || filterSet.has(c.id))) {
        const oldClient = structuredClone(c);
        c.owner_id = params.toUserId;
        c.updated_at = nowIso;
        movedClientIds.push(c.id);
        appendAudit(db, {
          table_name: 'clients',
          record_id: c.id,
          action: 'REASSIGN',
          actor_id: actorId,
          old_data: oldClient as unknown as Record<string, unknown>,
          new_data: c as unknown as Record<string, unknown>,
        });
      }
    }

    const movedClientSet = new Set(movedClientIds);
    const movedTaskIds: string[] = [];
    for (const a of db.activities) {
      const matchesScope = filterSet
        ? (Boolean(a.client_id) && movedClientSet.has(a.client_id as string)) ||
          (Boolean(a.lead_id) &&
            (db.leads || []).some(
              (lead) => lead.id === a.lead_id && lead.owner_id === params.fromUserId,
            ))
        : a.user_id === params.fromUserId;
      if (!a.is_deleted && a.is_task && !a.completed_at && matchesScope) {
        a.user_id = params.toUserId;
        a.updated_at = nowIso;
        movedTaskIds.push(a.id);
      }
    }

    // Move leads owned by the source rep (and their open lead follow-ups are
    // handled by the activity loop above when no client filter is applied).
    const movedLeadIds: string[] = [];
    if (!filterSet) {
      for (const lead of db.leads || []) {
        if (!lead.is_deleted && lead.owner_id === params.fromUserId) {
          const oldLead = structuredClone(lead);
          lead.owner_id = params.toUserId;
          lead.updated_at = nowIso;
          movedLeadIds.push(lead.id);
          appendAudit(db, {
            table_name: 'leads',
            record_id: lead.id,
            action: 'REASSIGN',
            actor_id: actorId,
            old_data: oldLead as unknown as Record<string, unknown>,
            new_data: lead as unknown as Record<string, unknown>,
          });
        }
      }
    }

    const transferRecord: OwnershipTransfer = {
      id: uid('trf'),
      from_user_id: params.fromUserId,
      to_user_id: params.toUserId,
      transferred_by: actorId,
      clients_count: movedClientIds.length,
      tasks_count: movedTaskIds.length,
      affected_record_ids: {
        clients: movedClientIds,
        tasks: movedTaskIds,
      },
      reason: params.reason.trim() || 'Portfolio transfer',
      created_at: nowIso,
    };

    db.transfers.unshift(transferRecord);
    appendAudit(db, {
      table_name: 'ownership_transfers',
      record_id: transferRecord.id,
      action: 'TRANSFER',
      actor_id: actorId,
      new_data: transferRecord as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);

    return {
      clients_moved: movedClientIds.length,
      tasks_moved: movedTaskIds.length,
    };
  },

  async deactivateUserAndRevoke(
    actorId: string,
    params: { userId: string; transferToUserId?: string; reason: string }
  ): Promise<{ clients_moved: number; tasks_moved: number }> {
    if (actorId === params.userId) {
      throw new Error('You cannot deactivate your own active Admin account.');
    }

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('deactivate_user_and_revoke', {
        p_user_id: params.userId,
        p_transfer_to_user_id: params.transferToUserId || null,
        p_reason: params.reason,
      });
      if (error) throw error;
      return (data?.transfer || { clients_moved: 0, tasks_moved: 0 }) as {
        clients_moved: number;
        tasks_moved: number;
      };
    }

    const db = loadLocalDb();
    requireAdminActor(db, actorId);
    const target = db.profiles.find((p) => p.id === params.userId);
    if (!target) throw new Error('User profile not found.');

    const oldProfile = structuredClone(target);
    const nowIso = new Date().toISOString();
    target.status = 'deactivated';
    target.deactivated_at = nowIso;
    target.deactivated_by = actorId;
    target.updated_at = nowIso;

    appendAudit(db, {
      table_name: 'profiles',
      record_id: target.id,
      action: 'UPDATE',
      actor_id: actorId,
      old_data: oldProfile as unknown as Record<string, unknown>,
      new_data: target as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);

    if (params.transferToUserId) {
      return this.transferUserPortfolio(actorId, {
        fromUserId: params.userId,
        toUserId: params.transferToUserId,
        reason: params.reason,
      });
    }
    return { clients_moved: 0, tasks_moved: 0 };
  },

  async reactivateUser(actorId: string, userId: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('profiles')
        .update({ status: 'active', deactivated_at: null, deactivated_by: null })
        .eq('id', userId);
      if (error) throw error;
      return;
    }
    const db = loadLocalDb();
    requireAdminActor(db, actorId);
    const target = db.profiles.find((p) => p.id === userId);
    if (!target) throw new Error('User not found.');
    const oldData = structuredClone(target);
    target.status = 'active';
    target.deactivated_at = null;
    target.deactivated_by = null;
    target.updated_at = new Date().toISOString();
    appendAudit(db, {
      table_name: 'profiles',
      record_id: target.id,
      action: 'UPDATE',
      actor_id: actorId,
      old_data: oldData as unknown as Record<string, unknown>,
      new_data: target as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
  },

  // 10. Audit Logs, Trash Restore & Export Ledger (Admin Only)
  async listAuditLogs(actorId: string): Promise<AuditLog[]> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data || []) as AuditLog[];
    }
    const db = loadLocalDb();
    requireAdminActor(db, actorId);
    return structuredClone(db.auditLogs);
  },

  async listTransfers(actorId: string): Promise<OwnershipTransfer[]> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('ownership_transfers')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as OwnershipTransfer[];
    }
    const db = loadLocalDb();
    requireAdminActor(db, actorId);
    return structuredClone(db.transfers);
  },

  async restoreSoftDeletedRecord(
    actorId: string,
    tableName: 'clients' | 'activities',
    recordId: string
  ): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.rpc('restore_soft_deleted_record', {
        p_table_name: tableName,
        p_record_id: recordId,
      });
      if (error) throw error;
      return;
    }

    const db = loadLocalDb();
    requireAdminActor(db, actorId);
    const nowIso = new Date().toISOString();

    if (tableName === 'clients') {
      const rec = db.clients.find((c) => c.id === recordId);
      if (!rec) throw new Error('Client not found in Trash.');
      const oldData = structuredClone(rec);
      rec.is_deleted = false;
      rec.deleted_at = null;
      rec.deleted_by = null;
      rec.updated_at = nowIso;
      appendAudit(db, {
        table_name: 'clients',
        record_id: rec.id,
        action: 'RESTORE',
        actor_id: actorId,
        old_data: oldData as unknown as Record<string, unknown>,
        new_data: rec as unknown as Record<string, unknown>,
      });
    } else {
      const rec = db.activities.find((a) => a.id === recordId);
      if (!rec) throw new Error('Activity not found in Trash.');
      const oldData = structuredClone(rec);
      rec.is_deleted = false;
      rec.deleted_at = null;
      rec.deleted_by = null;
      rec.updated_at = nowIso;
      appendAudit(db, {
        table_name: 'activities',
        record_id: rec.id,
        action: 'RESTORE',
        actor_id: actorId,
        old_data: oldData as unknown as Record<string, unknown>,
        new_data: rec as unknown as Record<string, unknown>,
      });
    }

    saveLocalDb(db);
  },

  async logAdminExport(
    actorId: string,
    exportType: string,
    rowCount: number,
    filters: Record<string, unknown> = {}
  ): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.rpc('log_admin_export', {
        p_export_type: exportType,
        p_row_count: rowCount,
        p_filters: filters,
      });
      if (error) throw error;
      return;
    }

    const db = loadLocalDb();
    requireAdminActor(db, actorId);
    appendAudit(db, {
      table_name: exportType,
      record_id: actorId,
      action: 'EXPORT',
      actor_id: actorId,
      new_data: { row_count: rowCount, filters },
    });
    saveLocalDb(db);
  },

  // 11. Quotation & Pricing Engine Methods
  async listProducts(_actorId?: string, businessLine?: BusinessLine): Promise<ProductItem[]> {
    const db = loadLocalDb();
    let prods = db.products.filter((p) => p.active);
    if (businessLine) prods = prods.filter((p) => p.business_line === businessLine);
    return prods;
  },

  async createProduct(
    actorId: string,
    payload: Omit<ProductItem, 'id' | 'created_at' | 'updated_at'>
  ): Promise<ProductItem> {
    const db = loadLocalDb();
    requireAdminActor(db, actorId);
    const nowIso = new Date().toISOString();
    const item: ProductItem = {
      ...payload,
      id: uid('prod'),
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.products.push(item);
    appendAudit(db, {
      table_name: 'products',
      record_id: item.id,
      action: 'INSERT',
      actor_id: actorId,
      new_data: item as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return item;
  },

  async getPriceSettings(_actorId?: string): Promise<PriceSettings> {
    const db = loadLocalDb();
    return db.priceSettings;
  },

  async updatePriceSettings(actorId: string, payload: Partial<PriceSettings>): Promise<PriceSettings> {
    const db = loadLocalDb();
    requireAdminActor(db, actorId);
    const old = { ...db.priceSettings };
    db.priceSettings = {
      ...db.priceSettings,
      ...payload,
      updated_at: new Date().toISOString(),
      updated_by: actorId,
    };
    appendAudit(db, {
      table_name: 'price_settings',
      record_id: db.priceSettings.id,
      action: 'UPDATE',
      actor_id: actorId,
      old_data: old as unknown as Record<string, unknown>,
      new_data: db.priceSettings as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return db.priceSettings;
  },

  async listQuotations(
    actorId: string,
    filters?: { clientId?: string; status?: QuotationStatus; businessLine?: BusinessLine }
  ): Promise<Quotation[]> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const isAdmin = orgRole === 'admin';
    const isFinance = actorDept === 'finance';
    const isSales = actorDept === 'sales';

    if (!isAdmin && !isFinance && !isSales) return [];

    let quotes = db.quotations;
    if (filters?.clientId) quotes = quotes.filter((q) => q.client_id === filters.clientId);
    if (filters?.status) quotes = quotes.filter((q) => q.status === filters.status);
    if (filters?.businessLine) quotes = quotes.filter((q) => q.business_line === filters.businessLine);

    if (isSales && orgRole !== 'team_lead') {
      const myClientIds = new Set(db.clients.filter((c) => c.owner_id === actorId).map((c) => c.id));
      quotes = quotes.filter((q) => q.created_by === actorId || myClientIds.has(q.client_id));
    }

    return quotes.map((q) => {
      const items = db.quotationItems.filter((qi) => qi.quotation_id === q.id);
      if (!isAdmin) {
        return { ...q, items, cost: 0, margin: 0, margin_pct: 0 };
      }
      return { ...q, items };
    });
  },

  async getQuotationById(actorId: string, quotationId: string): Promise<Quotation | null> {
    const quotes = await this.listQuotations(actorId);
    return quotes.find((q) => q.id === quotationId) || null;
  },

  async getQuotationByToken(
    token: string
  ): Promise<{ quotation: Quotation; items: QuotationItem[]; settings: PriceSettings; events: QuoteEvent[] } | null> {
    if (isSupabaseConfigured && supabase) {
      // The customer is not signed in: the link's token is their access.
      const { data, error } = await supabase.rpc('crm_quote_by_token', { p_token: token });
      if (error) throw toCrmError(error);
      if (!data) return null;
      const found = data as { quotation: Quotation; items: QuotationItem[]; settings: Partial<PriceSettings>; events: QuoteEvent[] };
      return { ...found, settings: { ...createEmptyDatabaseState().priceSettings, ...found.settings } };
    }
    const db = loadLocalDb();
    const quote = db.quotations.find((q) => q.public_link_token === token);
    if (!quote) return null;

    const items = db.quotationItems.filter((qi) => qi.quotation_id === quote.id);
    const events = db.quoteEvents.filter((qe) => qe.quotation_id === quote.id);

    const today = getKathmanduDateString();
    if (quote.status === 'sent' && quote.valid_until && quote.valid_until < today) {
      quote.status = 'expired';
      saveLocalDb(db);
    }

    return { quotation: quote, items, settings: db.priceSettings, events };
  },

  async createQuotation(
    actorId: string,
    payload: {
      client_id: string;
      business_line: BusinessLine;
      currency?: CurrencyCode;
      discount_pct?: number;
      validity_days?: number;
      notes?: string;
      auto_send?: boolean;
      items: Array<{
        product_id?: string;
        product_name: string;
        description: string;
        business_line: BusinessLine;
        unit: string;
        qty: number;
        unit_price: number;
        unit_cost?: number;
        discount_pct?: number;
        vat_applicable?: boolean;
        is_aws_line?: boolean;
        minimum_price?: number;
        aws_specs?: {
          service?: string;
          instance_type?: string;
          region?: string;
          monthly_usage_usd?: number;
        };
      }>;
    }
  ): Promise<Quotation> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const settings = db.priceSettings;

    const client = db.clients.find((c) => c.id === payload.client_id);
    const visibleClients = await this.listClients(actorId);
    if (!client || !visibleClients.some((c) => c.id === client.id)) {
      throw new Error('Client record not found.');
    }

    const hasAwsLines = payload.items.some((i) => i.is_aws_line);
    const validityDays =
      payload.validity_days || (hasAwsLines ? settings.validity_days_aws : settings.validity_days_default);

    const calculated = calculateQuoteTotals(
      payload.items.map((it) => ({
        unit_price: it.unit_price,
        unit_cost: it.unit_cost || 0,
        qty: it.qty,
        discount_pct: it.discount_pct,
        vat_applicable: it.vat_applicable !== false,
        is_aws_line: it.is_aws_line,
        minimum_price: it.minimum_price,
      })),
      settings,
      payload.discount_pct || 0
    );

    const quoteId = uid('qt');
    const quoteNumber = await generateFiscalQuoteNumber(db);
    const token = `qt_${crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    const nowIso = new Date().toISOString();
    const validUntil = addDaysDateString(validityDays);

    let initialStatus: QuotationStatus = 'draft';
    const hasValidEmail = Boolean(client.email && client.email.includes('@'));
    if (calculated.requiresApproval) {
      initialStatus = 'awaiting_approval';
    } else if (payload.auto_send && hasValidEmail) {
      initialStatus = 'sent';
    }

    const newQuotation: Quotation = {
      id: quoteId,
      client_id: client.id,
      client_name: client.contact_name,
      company_name: client.company_name,
      client_email: client.email,
      client_phone: client.phone,
      number: quoteNumber,
      version: 1,
      status: initialStatus,
      valid_until: validUntil,
      business_line: payload.business_line,
      currency: payload.currency || 'NPR',
      fx_rate: settings.nrb_selling_rate,
      subtotal: calculated.subtotal,
      discount_amount: calculated.discountAmount,
      discount_pct: calculated.discountPct,
      vat_amount: calculated.vatAmount,
      total: calculated.total,
      cost: calculated.cost,
      margin: calculated.margin,
      margin_pct: calculated.marginPct,
      is_below_floor: calculated.isBelowFloor,
      requires_approval: calculated.requiresApproval,
      approval_reasons: calculated.approvalReasons,
      approval_status: calculated.approvalStatus,
      public_link_token: token,
      notes: payload.notes || null,
      terms_text: settings.quote_terms_text,
      created_by: actor.id,
      created_at: nowIso,
      updated_at: nowIso,
      sent_at: initialStatus === 'sent' ? nowIso : null,
    };

    db.quotations.push(newQuotation);

    const createdItems: QuotationItem[] = payload.items.map((it) => {
      const itDisc = it.discount_pct || 0;
      const netUnitPrice = it.unit_price * (1 - itDisc / 100);
      const sub = Math.round(netUnitPrice * it.qty);
      const itemRecord: QuotationItem = {
        id: uid('qti'),
        quotation_id: quoteId,
        product_id: it.product_id || null,
        product_name: it.product_name,
        description: it.description,
        business_line: it.business_line,
        unit: it.unit,
        qty: it.qty,
        unit_price: it.unit_price,
        unit_cost: it.unit_cost || 0,
        discount_pct: itDisc,
        vat_applicable: it.vat_applicable !== false,
        subtotal: sub,
        is_aws_line: it.is_aws_line,
        aws_specs: it.aws_specs,
      };
      db.quotationItems.push(itemRecord);
      return itemRecord;
    });

    db.quoteEvents.push({
      id: uid('qte'),
      quotation_id: quoteId,
      event: 'created',
      actor_name: actor.full_name,
      notes: `Quotation ${quoteNumber} generated. Status: ${initialStatus}.`,
      created_at: nowIso,
    });

    if (initialStatus === 'sent') {
      db.quoteEvents.push({
        id: uid('qte'),
        quotation_id: quoteId,
        event: 'sent',
        actor_name: 'Automation Engine',
        notes: `Auto-sent quote to ${client.email} with token link.`,
        created_at: nowIso,
      });
    }

    appendAudit(db, {
      table_name: 'quotations',
      record_id: quoteId,
      action: 'INSERT',
      actor_id: actorId,
      new_data: newQuotation as unknown as Record<string, unknown>,
    });

    saveLocalDb(db);
    newQuotation.items = createdItems;
    return newQuotation;
  },

  async updateQuotationStatus(
    actorId: string,
    quotationId: string,
    status: QuotationStatus,
    notes?: string
  ): Promise<Quotation> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const quote = db.quotations.find((q) => q.id === quotationId);
    const visibleQuotes = await this.listQuotations(actorId);
    if (!quote || !visibleQuotes.some((q) => q.id === quotationId)) {
      throw new Error('Quotation not found.');
    }
    if (resolveOrgRole(actor) !== 'admin') {
      // Acceptance comes from the customer link (acceptQuotationByToken) or an Admin.
      if (status === 'accepted') {
        throw new Error('FORBIDDEN: Only the customer or an Administrator can accept a quotation.');
      }
      // A quote awaiting or refused MD approval can't be released by status edits.
      if (
        status === 'sent' &&
        (quote.approval_status === 'pending' || quote.approval_status === 'rejected')
      ) {
        throw new Error('APPROVAL_REQUIRED: This quotation must be approved by an Administrator before sending.');
      }
    }

    const oldStatus = quote.status;
    quote.status = status;
    quote.updated_at = new Date().toISOString();
    if (status === 'sent' && !quote.sent_at) quote.sent_at = quote.updated_at;

    db.quoteEvents.push({
      id: uid('qte'),
      quotation_id: quote.id,
      event: status === 'sent' ? 'sent' : status === 'rejected' ? 'rejected' : 'created',
      actor_name: actor.full_name,
      notes: notes || `Status changed from ${oldStatus} to ${status}`,
      created_at: quote.updated_at,
    });

    saveLocalDb(db);
    return quote;
  },

  async approveQuotation(
    actorId: string,
    quotationId: string,
    approvalNotes?: string
  ): Promise<Quotation> {
    const db = loadLocalDb();
    const actor = requireAdminActor(db, actorId);
    const quote = db.quotations.find((q) => q.id === quotationId);
    if (!quote) throw new Error('Quotation not found.');

    const nowIso = new Date().toISOString();
    quote.approval_status = 'approved';
    quote.approved_by = actor.id;
    quote.approved_at = nowIso;
    quote.approval_notes = approvalNotes || 'Approved by MD';
    quote.status = 'sent';
    quote.sent_at = nowIso;
    quote.updated_at = nowIso;

    db.quoteEvents.push({
      id: uid('qte'),
      quotation_id: quote.id,
      event: 'approved',
      actor_name: actor.full_name,
      notes: approvalNotes || 'Quote approved and released for customer sending by MD.',
      created_at: nowIso,
    });

    saveLocalDb(db);
    return quote;
  },

  async rejectQuotation(actorId: string, quotationId: string, reason: string): Promise<Quotation> {
    const db = loadLocalDb();
    const actor = requireAdminActor(db, actorId);
    const quote = db.quotations.find((q) => q.id === quotationId);
    if (!quote) throw new Error('Quotation not found.');

    const nowIso = new Date().toISOString();
    quote.approval_status = 'rejected';
    quote.status = 'rejected';
    quote.approval_notes = reason;
    quote.updated_at = nowIso;

    db.quoteEvents.push({
      id: uid('qte'),
      quotation_id: quote.id,
      event: 'rejected',
      actor_name: actor.full_name,
      notes: `Rejected by MD: ${reason}`,
      created_at: nowIso,
    });

    saveLocalDb(db);
    return quote;
  },

  async acceptQuotationByToken(
    token: string,
    payload: { acceptedByName: string; signatoryTitle?: string; ipAddress?: string }
  ): Promise<{ success: boolean; quotation: Quotation }> {
    if (isSupabaseConfigured) {
      return respondToQuotation(token, { accept: true, name: payload.acceptedByName, title: payload.signatoryTitle });
    }
    const db = loadLocalDb();
    const quote = db.quotations.find((q) => q.public_link_token === token);
    if (!quote) throw new Error('Invalid or non-existent quotation link.');

    if (quote.status === 'superseded') {
      throw new Error('This quotation has been superseded by a newer version and cannot be accepted.');
    }

    const today = getKathmanduDateString();
    if (quote.status === 'expired' || (quote.valid_until && quote.valid_until < today)) {
      quote.status = 'expired';
      saveLocalDb(db);
      throw new Error('This quotation has expired. Please contact Digo Solution for a revised quotation.');
    }

    if (quote.status === 'accepted') {
      return { success: true, quotation: quote };
    }

    const nowIso = new Date().toISOString();
    quote.status = 'accepted';
    quote.accepted_at = nowIso;
    quote.accepted_by_name = payload.acceptedByName;
    quote.signatory_title = payload.signatoryTitle || 'Authorized Signatory';
    quote.updated_at = nowIso;

    db.quoteEvents.push({
      id: uid('qte'),
      quotation_id: quote.id,
      event: 'accepted',
      actor_name: payload.acceptedByName,
      actor_ip: payload.ipAddress || 'Web Client',
      notes: `Customer accepted online. Title: ${payload.signatoryTitle || 'Authorized Signatory'}`,
      created_at: nowIso,
    });

    db.activities.push({
      id: uid('act'),
      client_id: quote.client_id,
      user_id: quote.created_by,
      type: 'follow_up',
      summary: `[Handoff: Ops] Technical Setup & Kickoff: ${quote.company_name || quote.client_name}`,
      outcome: `Quotation ${quote.number} accepted for NPR ${quote.total.toLocaleString()}. Setup AWS account / DevOps provisioning / cohort schedule.`,
      occurred_at: nowIso,
      due_at: addDaysDateString(2),
      is_task: true,
      completed_at: null,
      is_deleted: false,
      created_at: nowIso,
      updated_at: nowIso,
    });

    db.activities.push({
      id: uid('act'),
      client_id: quote.client_id,
      user_id: quote.created_by,
      type: 'follow_up',
      summary: `[Handoff: Accounts] Tax Invoice Generation: ${quote.number} (${quote.company_name})`,
      outcome: `Quotation ${quote.number} accepted by ${payload.acceptedByName}. Issue VAT invoice of NPR ${quote.total.toLocaleString()} and verify payment terms.`,
      occurred_at: nowIso,
      due_at: addDaysDateString(1),
      is_task: true,
      completed_at: null,
      is_deleted: false,
      created_at: nowIso,
      updated_at: nowIso,
    });

    appendAudit(db, {
      table_name: 'quotations',
      record_id: quote.id,
      action: 'UPDATE',
      actor_id: null,
      actor_name: payload.acceptedByName,
      new_data: {
        status: 'accepted',
        accepted_by_name: payload.acceptedByName,
      },
    });

    saveLocalDb(db);
    return { success: true, quotation: quote };
  },

  async requestQuotationChangesByToken(
    token: string,
    reason: string
  ): Promise<{ success: boolean; quotation: Quotation }> {
    if (isSupabaseConfigured) return respondToQuotation(token, { accept: false, reason });
    const db = loadLocalDb();
    const quote = db.quotations.find((q) => q.public_link_token === token);
    if (!quote) throw new Error('Invalid or non-existent quotation link.');

    const nowIso = new Date().toISOString();
    db.quoteEvents.push({
      id: uid('qte'),
      quotation_id: quote.id,
      event: 'change_requested',
      actor_name: quote.client_name || 'Customer',
      notes: reason,
      created_at: nowIso,
    });

    db.activities.push({
      id: uid('act'),
      client_id: quote.client_id,
      user_id: quote.created_by,
      type: 'follow_up',
      summary: `Quotation Revision Requested: ${quote.company_name || quote.client_name}`,
      outcome: `Customer requested changes on ${quote.number}: "${reason}". Review and send revised quote.`,
      occurred_at: nowIso,
      due_at: addDaysDateString(1),
      is_task: true,
      completed_at: null,
      is_deleted: false,
      created_at: nowIso,
      updated_at: nowIso,
    });

    saveLocalDb(db);
    return { success: true, quotation: quote };
  },

  async duplicateQuotationAsNewVersion(actorId: string, quotationId: string): Promise<Quotation> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const original = db.quotations.find((q) => q.id === quotationId);
    if (!original) throw new Error('Quotation not found.');

    const origItems = db.quotationItems.filter((qi) => qi.quotation_id === original.id);
    const nowIso = new Date().toISOString();

    original.status = 'superseded';
    original.updated_at = nowIso;

    const newQuoteId = uid('qt');
    const newVersion = original.version + 1;
    const newToken = `qt_${crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
    const newValidUntil = addDaysDateString(
      origItems.some((i) => i.is_aws_line)
        ? db.priceSettings.validity_days_aws
        : db.priceSettings.validity_days_default
    );

    const newQuote: Quotation = {
      ...original,
      id: newQuoteId,
      version: newVersion,
      status: 'draft',
      public_link_token: newToken,
      valid_until: newValidUntil,
      created_by: actor.id,
      created_at: nowIso,
      updated_at: nowIso,
      sent_at: null,
      accepted_at: null,
      accepted_by_name: null,
      signatory_title: null,
      approval_status: original.requires_approval ? 'pending' : 'not_required',
    };

    db.quotations.push(newQuote);

    const copiedItems: QuotationItem[] = origItems.map((it) => {
      const newItem: QuotationItem = { ...it, id: uid('qti'), quotation_id: newQuoteId };
      db.quotationItems.push(newItem);
      return newItem;
    });

    db.quoteEvents.push({
      id: uid('qte'),
      quotation_id: newQuoteId,
      event: 'created',
      actor_name: actor.full_name,
      notes: `Created Version ${newVersion} as revision of ${original.number} (v${original.version}).`,
      created_at: nowIso,
    });

    saveLocalDb(db);
    newQuote.items = copiedItems;
    return newQuote;
  },

  // --- LEADS MANAGEMENT ---
  async checkDuplicateLead(
    actorId: string,
    params: { phone?: string; email?: string; pan?: string; excludeLeadId?: string }
  ): Promise<DuplicateCheckResult> {
    const db = loadLocalDb();
    const actor = requireSalesOrAdminActor(db, actorId);
    // Only reveal a client id the actor could open anyway (mirrors checkDuplicateClient).
    const canOpenClient = (ownerId: string) => canManageSalesActivity(db, actor, ownerId);
    const normPhone = normalizePhone(params.phone);
    const normEmail = normalizeEmail(params.email);
    const cleanPan = params.pan ? params.pan.replace(/\s+/g, '').toUpperCase() : null;

    if (!normPhone && !normEmail && !cleanPan) {
      return { is_duplicate: false, isDuplicate: false };
    }
    if (isSupabaseConfigured) return findDuplicateLeadInDatabase(params);

    for (const lead of db.leads || []) {
      if (lead.is_deleted) continue;
      if (params.excludeLeadId && lead.id === params.excludeLeadId) continue;

      if (cleanPan && lead.pan && lead.pan.replace(/\s+/g, '').toUpperCase() === cleanPan) {
        const owner = db.profiles.find((p) => p.id === lead.owner_id);
        return {
          is_duplicate: true,
          isDuplicate: true,
          match_field: 'pan',
          matchField: 'pan',
          owner_name: owner?.full_name || 'Another Representative',
          ownerName: owner?.full_name || 'Another Representative',
          matched_name: lead.name,
        };
      }

      if (normPhone && lead.phone_normalized === normPhone) {
        const owner = db.profiles.find((p) => p.id === lead.owner_id);
        return {
          is_duplicate: true,
          isDuplicate: true,
          match_field: 'phone',
          matchField: 'phone',
          owner_name: owner?.full_name || 'Another Representative',
          ownerName: owner?.full_name || 'Another Representative',
          matched_name: lead.name,
        };
      }

      if (normEmail && lead.email_normalized === normEmail) {
        const owner = db.profiles.find((p) => p.id === lead.owner_id);
        return {
          is_duplicate: true,
          isDuplicate: true,
          match_field: 'email',
          matchField: 'email',
          owner_name: owner?.full_name || 'Another Representative',
          ownerName: owner?.full_name || 'Another Representative',
          matched_name: lead.name,
        };
      }
    }

    for (const client of db.clients || []) {
      if (client.is_deleted) continue;
      if (normPhone && client.phone_normalized === normPhone) {
        const owner = db.profiles.find((p) => p.id === client.owner_id);
        return {
          is_duplicate: true,
          isDuplicate: true,
          match_field: 'phone',
          matchField: 'phone',
          owner_name: owner?.full_name || 'Another Representative',
          ownerName: owner?.full_name || 'Another Representative',
          matched_name: client.contact_name,
          client_id: canOpenClient(client.owner_id) ? client.id : null,
          clientId: canOpenClient(client.owner_id) ? client.id : null,
        };
      }

      if (normEmail && client.email_normalized === normEmail) {
        const owner = db.profiles.find((p) => p.id === client.owner_id);
        return {
          is_duplicate: true,
          isDuplicate: true,
          match_field: 'email',
          matchField: 'email',
          owner_name: owner?.full_name || 'Another Representative',
          ownerName: owner?.full_name || 'Another Representative',
          matched_name: client.contact_name,
          client_id: canOpenClient(client.owner_id) ? client.id : null,
          clientId: canOpenClient(client.owner_id) ? client.id : null,
        };
      }
    }

    return { is_duplicate: false, isDuplicate: false };
  },

  async listLeads(
    actorId: string,
    options?: { status?: LeadStatus; search?: string; ownerId?: string; ownOnly?: boolean }
  ): Promise<Lead[]> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const scopedIds = getScopedUserIdsForActor(db, actor);

    // Leads are Sales data: other departments see none (access matrix). Sales
    // reps still see colleagues' leads with contacts masked, below.
    if (orgRole !== 'admin' && actorDept !== 'sales') return [];

    let list = (db.leads || []).filter((l) => !l.is_deleted);

    if (options?.ownOnly && orgRole !== 'admin') {
      if (actorDept === 'sales' && scopedIds) {
        list = list.filter((l) => scopedIds.has(l.owner_id));
      } else {
        return [];
      }
    }

    if (options?.ownerId) {
      list = list.filter((l) => l.owner_id === options.ownerId);
    }
    if (options?.status) {
      list = list.filter((l) => l.status === options.status);
    }
    if (options?.search) {
      const q = options.search.toLowerCase().trim();
      list = list.filter((l) => {
        const canSeeContact =
          orgRole === 'admin' ||
          (orgRole === 'team_lead' && actorDept === 'sales' && Boolean(scopedIds?.has(l.owner_id))) ||
          l.owner_id === actor.id;
        return (
          l.name.toLowerCase().includes(q) ||
          l.company_name.toLowerCase().includes(q) ||
          (canSeeContact && l.phone.includes(q)) ||
          (canSeeContact && l.email.toLowerCase().includes(q)) ||
          (l.pan && l.pan.toLowerCase().includes(q)) ||
          l.city.toLowerCase().includes(q)
        );
      });
    }

    return list
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((l) => {
        const copy = structuredClone(l);
        const canSeeContact =
          orgRole === 'admin' ||
          (orgRole === 'team_lead' && actorDept === 'sales' && Boolean(scopedIds?.has(copy.owner_id))) ||
          copy.owner_id === actor.id;
        if (!canSeeContact) {
          return {
            ...copy,
            phone: '',
            phone_normalized: null,
            email: '',
            email_normalized: null,
            is_contact_hidden: true,
          };
        }
        return { ...copy, is_contact_hidden: false };
      });
  },

  /**
   * Pipeline board list. Backend-scoped exactly like `listLeads`:
   * - Admin: every lead (read-only in UI)
   * - Sales Team Lead: every lead in the Sales department
   * - Sales employee: only leads they own
   * Returns leads grouped by status with per-column counts and cursor paging.
   */
  async listLeadBoard(
    actorId: string,
    query: LeadBoardQuery = {}
  ): Promise<{ columns: LeadBoardColumn[]; totalVisible: number }> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const scopedIds = getScopedUserIdsForActor(db, actor);

    let list = (db.leads || []).filter((l) => !l.is_deleted);

    if (orgRole === 'admin') {
      // Admin sees all leads.
    } else if (actorDept === 'sales' && scopedIds) {
      // Employee: own leads; Sales Team Lead: whole Sales team.
      list = list.filter((l) => scopedIds.has(l.owner_id));
    } else {
      list = [];
    }

    const search = query.search?.toLowerCase().trim();
    if (search) {
      list = list.filter((lead) => {
        const canSeeContact =
          orgRole === 'admin' ||
          (orgRole === 'team_lead' && actorDept === 'sales' && Boolean(scopedIds?.has(lead.owner_id))) ||
          lead.owner_id === actor.id;
        return (
          lead.name.toLowerCase().includes(search) ||
          lead.company_name.toLowerCase().includes(search) ||
          lead.city.toLowerCase().includes(search) ||
          (canSeeContact && lead.phone.includes(search)) ||
          (canSeeContact && lead.email.toLowerCase().includes(search)) ||
          (lead.pan || '').toLowerCase().includes(search)
        );
      });
    }

    if (query.interest && query.interest !== 'all') {
      list = list.filter((lead) => lead.interests?.includes(query.interest as LeadInterest));
    }
    if (query.source && query.source !== 'all') {
      list = list.filter((lead) => lead.source === query.source);
    }
    if (query.ownerId && query.ownerId !== 'all') {
      list = list.filter((lead) => lead.owner_id === query.ownerId);
    }
    if (query.dateFrom) {
      list = list.filter((lead) => (lead.created_at || '').slice(0, 10) >= query.dateFrom!);
    }
    if (query.dateTo) {
      list = list.filter((lead) => (lead.created_at || '').slice(0, 10) <= query.dateTo!);
    }
    if (query.overdueOnly) {
      const today = getKathmanduDateString();
      list = list.filter(
        (lead) =>
          lead.status !== 'converted' &&
          lead.status !== 'disqualified' &&
          Boolean(lead.followup_date) &&
          (lead.followup_date as string).slice(0, 10) < today
      );
    }

    const perStatus = Math.max(1, Math.min(100, query.perStatus ?? 25));
    const columns: LeadBoardColumn[] = LEAD_PIPELINE_COLUMNS.map((status) => {
      const statusLeads = list
        .filter((lead) => lead.status === status)
        .sort((a, b) => {
          const posDiff = (a.board_position ?? 0) - (b.board_position ?? 0);
          if (posDiff !== 0) return posDiff;
          return b.created_at.localeCompare(a.created_at);
        });
      const totalCount = statusLeads.length;
      const cursor = Math.max(0, query.cursorByStatus?.[status] ?? 0);
      const page = statusLeads.slice(cursor, cursor + perStatus);
      const nextCursor = cursor + perStatus < totalCount ? cursor + perStatus : null;

      return {
        status,
        label: LEAD_STATUS_LABELS[status],
        totalCount,
        leads: page.map((lead) => {
          const copy = structuredClone(lead);
          const canSeeContact =
            orgRole === 'admin' ||
            (orgRole === 'team_lead' && actorDept === 'sales' && Boolean(scopedIds?.has(copy.owner_id))) ||
            copy.owner_id === actor.id;
          if (!canSeeContact) {
            return {
              ...copy,
              phone: '',
              phone_normalized: null,
              email: '',
              email_normalized: null,
              is_contact_hidden: true,
            };
          }
          return { ...copy, is_contact_hidden: false };
        }),
        nextCursor,
      };
    });

    return { columns, totalVisible: list.length };
  },

  /** Scoped lead lookup used by Phase B/C/D actions. */
  async getLeadForActor(actorId: string, leadId: string): Promise<Lead | null> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const lead = (db.leads || []).find((l) => l.id === leadId && !l.is_deleted);
    if (!lead) return null;
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const scopedIds = getScopedUserIdsForActor(db, actor);
    const canSee =
      orgRole === 'admin' ||
      (orgRole === 'team_lead' && actorDept === 'sales' && Boolean(scopedIds?.has(lead.owner_id))) ||
      lead.owner_id === actor.id;
    if (!canSee) return null;
    return structuredClone(lead);
  },

  async getLeadById(actorId: string, leadId: string): Promise<Lead | null> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const scopedIds = getScopedUserIdsForActor(db, actor);
    // Leads are Sales data: other departments see none (same as listLeads).
    if (orgRole !== 'admin' && actorDept !== 'sales') return null;
    const lead = (db.leads || []).find((l) => l.id === leadId && !l.is_deleted);
    if (!lead) return null;
    const copy = structuredClone(lead);
    const canSeeContact =
      orgRole === 'admin' ||
      (orgRole === 'team_lead' && actorDept === 'sales' && Boolean(scopedIds?.has(copy.owner_id))) ||
      copy.owner_id === actor.id;
    // Opening a colleague's lead by id is not allowed (matches getLeadForActor
    // and RLS leads_sales_select).
    if (!canSeeContact) return null;
    return { ...copy, is_contact_hidden: false };
  },
  /**
   * Marks a lead follow-up complete and logs the timeline entry. Optionally
   * creates the next follow-up in the same call (the "Mark Done → next" flow).
   */
  async completeLeadFollowUp(
    actorId: string,
    activityId: string,
    input: { outcome?: string; next?: { dueAt: string; type: ActivityType; notes: string } }
  ): Promise<void> {
    const db = loadLocalDb();
    const actor = requirePipelineWritableActor(db, actorId);
    const activity = (db.activities || []).find(
      (item) => item.id === activityId && !item.is_deleted
    );
    if (!activity || !activity.lead_id) throw new Error('Follow-up not found.');
    const lead = (db.leads || []).find(
      (item) => item.id === activity.lead_id && !item.is_deleted
    );
    if (!lead) throw new Error('Lead not found.');

    const orgRole = resolveOrgRole(actor);
    const scopedIds = getScopedUserIdsForActor(db, actor);
    const canComplete =
      orgRole === 'admin' ||
      (orgRole === 'team_lead' && Boolean(scopedIds?.has(activity.user_id))) ||
      activity.user_id === actor.id;
    if (!canComplete) {
      throw new Error('FORBIDDEN: You can only complete follow-ups assigned to you.');
    }

    const nowIso = new Date().toISOString();
    activity.completed_at = nowIso;
    activity.outcome = input.outcome?.trim() || 'Completed';
    activity.updated_at = nowIso;
    syncLeadFollowupDate(db, lead.id);
    appendLeadActivity(db, {
      leadId: lead.id,
      actorId: actor.id,
      type: 'followup_completed',
      body: `${activity.summary} marked done${input.outcome ? `: ${input.outcome.trim()}` : ''}`,
      metadata: { activity_id: activity.id, outcome: activity.outcome },
    });
    appendAudit(db, {
      table_name: 'activities',
      record_id: activity.id,
      action: 'UPDATE',
      actor_id: actor.id,
      old_data: { completed_at: null },
      new_data: { completed_at: nowIso, outcome: activity.outcome },
    });
    saveLocalDb(db);

    if (input.next) {
      await this.scheduleFollowUp(actorId, {
        leadId: lead.id,
        type: input.next.type,
        notes: input.next.notes,
        dueAt: input.next.dueAt,
      });
    }
  },

  /** List all follow-up activities for a lead, newest scheduled first. */
  async listLeadFollowUps(actorId: string, leadId: string): Promise<Activity[]> {
    const db = loadLocalDb();
    requireActiveActor(db, actorId);
    const lead = await this.getLeadForActor(actorId, leadId);
    if (!lead) return [];
    return (db.activities || [])
      .filter((activity) => activity.lead_id === leadId && !activity.is_deleted)
      .sort((a, b) => {
        const aTime = a.due_at || a.occurred_at || a.created_at;
        const bTime = b.due_at || b.occurred_at || b.created_at;
        return bTime.localeCompare(aTime);
      })
      .map((activity) => structuredClone(activity));
  },

  async listLeadNotes(actorId: string, leadId: string): Promise<LeadNote[]> {
    const db = loadLocalDb();
    requireActiveActor(db, actorId);
    const lead = await this.getLeadForActor(actorId, leadId);
    if (!lead) return [];
    return (db.leadNotes || [])
      .filter((note) => note.lead_id === leadId && !note.is_deleted)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((note) => structuredClone(note));
  },

  async listLeadActivities(actorId: string, leadId: string): Promise<LeadTimelineItem[]> {
    const db = loadLocalDb();
    requireActiveActor(db, actorId);
    const lead = await this.getLeadForActor(actorId, leadId);
    if (!lead) return [];
    return (db.leadActivities || [])
      .filter((item) => item.lead_id === leadId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((item) => structuredClone(item));
  },

  async addLeadNote(actorId: string, leadId: string, body: string): Promise<LeadNote> {
    const db = loadLocalDb();
    const actor = requirePipelineWritableActor(db, actorId);
    const lead = (db.leads || []).find((l) => l.id === leadId && !l.is_deleted);
    if (!lead) throw new Error('Lead not found.');
    if (lead.status === 'converted') {
      throw new Error('LEAD_ALREADY_CONVERTED: Converted leads are read-only.');
    }
    if (!canManageLeadRecord(db, actor, lead)) {
      throw new Error('FORBIDDEN: You can only add notes to your own leads.');
    }
    const trimmed = body.trim();
    if (!trimmed) throw new Error('Note text is required.');

    const nowIso = new Date().toISOString();
    const note: LeadNote = {
      id: uid('lnote'),
      lead_id: leadId,
      author_id: actor.id,
      body: trimmed,
      kind: 'note',
      created_at: nowIso,
      updated_at: nowIso,
      is_deleted: false,
    };
    db.leadNotes = db.leadNotes || [];
    db.leadNotes.unshift(note);

    const activity: LeadActivity = {
      id: uid('lact'),
      lead_id: leadId,
      actor_id: actor.id,
      type: 'note_added',
      body: trimmed,
      metadata: { note_id: note.id },
      created_at: nowIso,
    };
    db.leadActivities = db.leadActivities || [];
    db.leadActivities.unshift(activity);

    appendAudit(db, {
      table_name: 'lead_notes',
      record_id: note.id,
      action: 'INSERT',
      actor_id: actor.id,
      new_data: note as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return structuredClone(note);
  },

  async deleteLeadNote(actorId: string, noteId: string): Promise<void> {
    const db = loadLocalDb();
    const actor = requirePipelineWritableActor(db, actorId);
    const note = (db.leadNotes || []).find((n) => n.id === noteId && !n.is_deleted);
    if (!note) throw new Error('Note not found.');
    const lead = (db.leads || []).find((l) => l.id === note.lead_id && !l.is_deleted);
    if (!lead) throw new Error('Lead not found.');
    const orgRole = resolveOrgRole(actor);
    if (note.author_id !== actor.id && orgRole !== 'admin') {
      throw new Error('FORBIDDEN: You can only delete your own notes.');
    }
    if (!canManageLeadRecord(db, actor, lead)) {
      throw new Error('FORBIDDEN: You cannot manage this lead.');
    }
    note.is_deleted = true;
    note.updated_at = new Date().toISOString();
    appendAudit(db, {
      table_name: 'lead_notes',
      record_id: note.id,
      action: 'UPDATE',
      actor_id: actor.id,
      new_data: { is_deleted: true },
    });
    saveLocalDb(db);
  },

  async createLead(
    actorId: string,
    input: {
      name: string;
      company_name: string;
      phone: string;
      email?: string;
      city?: string;
      pan?: string;
      source: LeadSource;
      interests?: LeadInterest[];
      notes?: string;
      marketing_consent?: boolean;
      owner_id?: string;
    }
  ): Promise<Lead> {
    const db = loadLocalDb();
    const actor = requireSalesOrAdminActor(db, actorId);

    if (!input.name || input.name.trim().length < 2) {
      throw new Error('Lead contact name is required.');
    }
    if (!input.company_name || input.company_name.trim().length < 2) {
      throw new Error('Lead company name is required.');
    }

    const normPhone = normalizePhone(input.phone);
    const normEmail = normalizeEmail(input.email);
    if (!normPhone && !normEmail) {
      throw new Error('A valid phone number (+977) or email is required.');
    }

    const dup = await this.checkDuplicateLead(actorId, {
      phone: input.phone,
      email: input.email,
      pan: input.pan,
    });
    if (dup.is_duplicate) {
      throw new Error(
        `DUPLICATE_FOUND: Record with matching ${dup.match_field} already registered in CRM (owned by ${dup.owner_name}).`
      );
    }

    const nowIso = new Date().toISOString();
    const orgRole = resolveOrgRole(actor);
    const newLead: Lead = {
      id: uid('lead'),
      name: input.name.trim(),
      company_name: input.company_name.trim(),
      phone: input.phone.trim(),
      phone_normalized: normPhone,
      email: input.email?.trim() || '',
      email_normalized: normEmail,
      city: input.city?.trim() || 'Kathmandu',
      pan: input.pan?.trim() || null,
      source: input.source,
      interests: input.interests || [],
      marketing_consent: input.marketing_consent ?? true,
      notes: input.notes?.trim() || '',
      status: 'new',
      priority: 'medium',
      tags: [],
      board_position: 0,
      owner_id: resolveSalesRecordOwner(db, actor, input.owner_id),
      first_contacted_at: null,
      is_deleted: false,
      created_at: nowIso,
      updated_at: nowIso,
    };

    db.leads = db.leads || [];
    db.leads.unshift(newLead);
    appendLeadActivity(db, {
      leadId: newLead.id,
      actorId: actor.id,
      type: 'created',
      body: `Lead created for ${newLead.company_name}`,
      metadata: { source: newLead.source },
    });
    appendAudit(db, {
      table_name: 'leads',
      record_id: newLead.id,
      action: 'INSERT',
      actor_id: actorId,
      new_data: newLead as unknown as Record<string, unknown>,
    });

    saveLocalDb(db);
    return structuredClone(newLead);
  },

  async importLeads(
    actorId: string,
    payload: {
      rows: Array<Record<string, unknown>>;
      columnMapping: Record<string, string>;
      skipDuplicates?: boolean;
      /** Owner of every imported lead; required when an Admin imports. */
      ownerId?: string;
    }
  ): Promise<{
    importedCount: number;
    skippedCount: number;
    duplicateDetails: Array<{ row: number; reason: string; name: string }>;
    leads: Lead[];
  }> {
    const db = loadLocalDb();
    const actor = requireSalesOrAdminActor(db, actorId);
    const importOwnerId = resolveSalesRecordOwner(db, actor, payload.ownerId);

    const { rows, columnMapping, skipDuplicates = true } = payload;
    let importedCount = 0;
    let skippedCount = 0;
    const duplicateDetails: Array<{ row: number; reason: string; name: string }> = [];
    const addedLeads: Lead[] = [];
    const nowIso = new Date().toISOString();
    db.leads = db.leads || [];
    // Rows already taken from this file. checkDuplicateLead reads saved data,
    // which doesn't include them until the batch is saved at the end.
    const batchPhones = new Set<string>();
    const batchEmails = new Set<string>();
    const batchPans = new Set<string>();

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const name = String(row[columnMapping.name] || '').trim();
      const company = String(row[columnMapping.company_name] || row[columnMapping.company] || '').trim();
      const phone = String(row[columnMapping.phone] || '').trim();
      const email = String(row[columnMapping.email] || '').trim();
      const city = String(row[columnMapping.city] || 'Kathmandu').trim();
      const pan = String(row[columnMapping.pan] || '').trim();
      const sourceRaw = String(row[columnMapping.source] || 'referral').trim().toLowerCase();
      const interestsRaw = String(row[columnMapping.interests] || '').trim();
      const notes = String(row[columnMapping.notes] || '').trim();

      if (!name || (!phone && !email)) {
        skippedCount++;
        duplicateDetails.push({ row: i + 1, reason: 'Missing name or contact info', name: name || 'Unnamed' });
        continue;
      }

      const normPhone = normalizePhone(phone);
      const normEmail = normalizeEmail(email);

      const cleanPan = pan ? pan.replace(/\s+/g, '').toUpperCase() : '';
      const inBatchField =
        cleanPan && batchPans.has(cleanPan)
          ? 'pan'
          : normPhone && batchPhones.has(normPhone)
            ? 'phone'
            : normEmail && batchEmails.has(normEmail)
              ? 'email'
              : null;
      if (inBatchField && skipDuplicates) {
        skippedCount++;
        duplicateDetails.push({
          row: i + 1,
          reason: `Duplicate ${inBatchField} (repeated earlier in this file)`,
          name,
        });
        continue;
      }

      const dup = await this.checkDuplicateLead(actorId, { phone, email, pan });
      if (dup.is_duplicate && skipDuplicates) {
        skippedCount++;
        duplicateDetails.push({
          row: i + 1,
          reason: `Duplicate ${dup.match_field} (owned by ${dup.owner_name})`,
          name,
        });
        continue;
      }

      const validSources: LeadSource[] = [
        'website',
        'whatsapp',
        'phone_call',
        'referral',
        'aws_event',
        'event',
        'linkedin',
        'college',
        'walk_in',
        'cold_call',
        'partner',
        'other',
      ];
      const matchedSource = validSources.find((s) => sourceRaw.includes(s)) || 'referral';

      const interests: LeadInterest[] = [];
      if (interestsRaw.toLowerCase().includes('aws') || interestsRaw.toLowerCase().includes('resale') || interestsRaw.toLowerCase().includes('billing')) {
        interests.push('AWS resale/billing');
      }
      if (interestsRaw.toLowerCase().includes('devops') || interestsRaw.toLowerCase().includes('migration')) {
        interests.push('DevOps/migration');
      }
      if (interestsRaw.toLowerCase().includes('training') || interestsRaw.toLowerCase().includes('academy')) {
        interests.push('Training');
      }
      if (interestsRaw.toLowerCase().includes('hulakzen') || interestsRaw.toLowerCase().includes('whatsapp')) {
        interests.push('HulakZen');
      }
      if (interests.length === 0) interests.push('AWS resale/billing');

      const newLead: Lead = {
        id: uid('lead'),
        name,
        company_name: company || `${name}'s Org`,
        phone,
        phone_normalized: normPhone,
        email,
        email_normalized: normEmail,
        city,
        pan: pan || null,
        source: matchedSource,
        interests,
        marketing_consent: true,
        notes,
        status: 'new',
        owner_id: importOwnerId,
        first_contacted_at: null,
        is_deleted: false,
        created_at: nowIso,
        updated_at: nowIso,
      };

      db.leads.unshift(newLead);
      addedLeads.push(newLead);
      importedCount++;
      if (normPhone) batchPhones.add(normPhone);
      if (normEmail) batchEmails.add(normEmail);
      if (cleanPan) batchPans.add(cleanPan);
    }

    if (importedCount > 0) {
      appendAudit(db, {
        table_name: 'leads',
        record_id: 'batch-import',
        action: 'INSERT',
        actor_id: actorId,
        new_data: { count: importedCount, source: 'csv_excel_import' },
      });
      saveLocalDb(db);
    }

    return { importedCount, skippedCount, duplicateDetails, leads: addedLeads };
  },

  /**
   * Transactional, idempotent lead conversion.
   * - Locks per lead to prevent double-click duplicate clients.
   * - Clones the DB and commits once via saveLocalDb(txDb).
   * - Validates required fields + duplicate client contacts before any write.
   * - Re-parents all lead activities (open + historical) to the new client.
   */
  /**
   * Onboard a lead as a client. Records the agreed value on the client (it
   * drives sales earnings) and creates the Support delivery and Finance
   * billing tasks for it.
   */
  async convertLeadToClient(
    actorId: string,
    leadId: string,
    options?: { valueNpr?: number }
  ): Promise<ConvertLeadResult> {
    const inFlight = inFlightConversions.get(leadId);
    if (inFlight) return inFlight;
    if (
      options?.valueNpr !== undefined &&
      (!Number.isFinite(options.valueNpr) || options.valueNpr < 0)
    ) {
      throw new Error('INVALID_VALUE: The onboarded value must be 0 or more.');
    }

    const promise = (async (): Promise<ConvertLeadResult> => {
      await syncFromDevServerDb();
      const db = loadLocalDb();
      const actor = requireActiveActor(db, actorId);
      const lead = (db.leads || []).find((l) => l.id === leadId && !l.is_deleted);
      if (!lead) throw new Error('Lead not found.');
      if (!canManageLeadRecord(db, actor, lead)) {
        throw new Error('FORBIDDEN: You can only convert leads assigned to you.');
      }

      const existingClient = (db.clients || []).find(
        (c) => !c.is_deleted && (c.source_lead_id === lead.id || c.id === lead.converted_client_id)
      );
      if (lead.status === 'converted' || existingClient) {
        const alreadyClient = existingClient ||
          (db.clients || []).find((c) => c.id === lead.converted_client_id);
        if (!alreadyClient) {
          throw new Error('LEAD_ALREADY_CONVERTED: Converted client record is missing.');
        }
        if (lead.status !== 'converted') {
          lead.status = 'converted';
          lead.converted_client_id = alreadyClient.id;
          lead.converted_at = lead.converted_at || new Date().toISOString();
          lead.updated_at = new Date().toISOString();
          saveLocalDb(db);
        }
        return {
          client: structuredClone(alreadyClient),
          lead: structuredClone(lead),
          alreadyConverted: true,
        };
      }

      if (lead.name.trim().length < 2 || lead.company_name.trim().length < 2) {
        throw new Error('LEAD_INCOMPLETE: Name and company are required before conversion.');
      }
      if (lead.status === 'disqualified') {
        throw new Error(
          'LEAD_NOT_INTERESTED: A lead marked Not Interested cannot be converted. Re-open it first.'
        );
      }
      if (!lead.phone_normalized && !lead.email_normalized) {
        throw new Error(
          'LEAD_INCOMPLETE: A valid phone number or email is required before conversion.'
        );
      }

      const duplicate = (db.clients || []).find((c) => {
        if (c.is_deleted) return false;
        if (c.source_lead_id === lead.id) return false;
        const phoneMatch =
          Boolean(lead.phone_normalized) && c.phone_normalized === lead.phone_normalized;
        const emailMatch =
          Boolean(lead.email_normalized) && c.email_normalized === lead.email_normalized;
        return phoneMatch || emailMatch;
      });
      if (duplicate) {
        const owner = db.profiles.find((p) => p.id === duplicate.owner_id);
        const ownerName = owner?.full_name || owner?.fullName || owner?.email || 'another rep';
        const field = lead.phone_normalized && duplicate.phone_normalized === lead.phone_normalized
          ? 'phone'
          : 'email';
        throw new Error(`DUPLICATE_CLIENT: Matching ${field} already exists under ${ownerName}.`);
      }

      const txDb = structuredClone(db);
      const txLead = (txDb.leads || []).find((l) => l.id === leadId)!;
      const nowIso = new Date().toISOString();
      const ownerId = txLead.owner_id || actor.id;
      const clientId = uid('cli');

      const newClient: Client = {
        id: clientId,
        owner_id: ownerId,
        contact_name: txLead.name,
        company_name: txLead.company_name,
        phone: txLead.phone,
        phone_normalized: txLead.phone_normalized,
        email: txLead.email,
        email_normalized: txLead.email_normalized,
        address: txLead.city || 'Kathmandu',
        city: txLead.city || '',
        services: [...(txLead.interests || [])],
        pan: txLead.pan || null,
        source: txLead.source,
        tags: txLead.interests || [],
        notes: `Converted from Lead (${txLead.id}). ${txLead.notes}`.trim(),
        source_lead_id: txLead.id,
        converted_at: nowIso,
        onboarded_value_npr: options?.valueNpr ?? leadFullValueNpr(txLead),
        last_contacted_at: txLead.first_contacted_at || nowIso,
        is_deleted: false,
        created_by: actor.id,
        created_at: nowIso,
        updated_at: nowIso,
      };
      txDb.clients.unshift(newClient);

      ensureHandoffTasksForClient(txDb, newClient);

      // Move open + historical lead follow-ups to the new client, preserving
      // lead_id for traceability and open tasks for /follow-ups.
      for (const activity of txDb.activities || []) {
        if (activity.lead_id !== txLead.id) continue;
        activity.client_id = newClient.id;
        activity.updated_at = nowIso;
      }

      txLead.status = 'converted';
      txLead.converted_client_id = newClient.id;
      txLead.converted_at = nowIso;
      txLead.updated_at = nowIso;

      appendLeadActivity(txDb, {
        leadId: txLead.id,
        actorId: actor.id,
        type: 'converted',
        body: `Converted to client ${newClient.company_name || newClient.contact_name}`,
        metadata: {
          client_id: newClient.id,
          onboarded_value_npr: newClient.onboarded_value_npr ?? 0,
        },
      });

      appendAudit(txDb, {
        table_name: 'clients',
        record_id: newClient.id,
        action: 'INSERT',
        actor_id: actor.id,
        new_data: {
          id: newClient.id,
          source_lead_id: txLead.id,
          owner_id: newClient.owner_id,
        },
      });
      appendAudit(txDb, {
        table_name: 'leads',
        record_id: txLead.id,
        action: 'UPDATE',
        actor_id: actor.id,
        new_data: {
          status: 'converted',
          converted_client_id: newClient.id,
        },
      });

      saveLocalDb(txDb);
      return {
        client: structuredClone(newClient),
        lead: structuredClone(txLead),
        alreadyConverted: false,
      };
    })();

    inFlightConversions.set(leadId, promise);
    try {
      return await promise;
    } finally {
      inFlightConversions.delete(leadId);
    }
  },

  async updateLead(actorId: string, leadId: string, patch: Partial<Lead>): Promise<Lead> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    const lead = (db.leads || []).find((l) => l.id === leadId && !l.is_deleted);
    if (!lead) throw new Error('Lead not found.');
    if (!canManageLeadRecord(db, actor, lead)) {
      throw new Error('FORBIDDEN: You can only update leads assigned to you.');
    }
    if (lead.status === 'converted') {
      throw new Error('LEAD_ALREADY_CONVERTED: Converted leads cannot be edited.');
    }
    if (patch.status === 'converted') {
      throw new Error('USE_CONVERT_ACTION: Use Convert Lead to onboard a lead into a client.');
    }
    if (patch.status && !isLeadManualStatus(patch.status)) {
      throw new Error(`INVALID_STATUS: ${patch.status} is not a valid lead status.`);
    }
    const isStatusChange = Boolean(patch.status && patch.status !== lead.status);
    let deniedReason = '';
    if (isStatusChange) {
      if (!isValidLeadStatusTransition(lead.status, patch.status as LeadStatus)) {
        throw new Error(
          `INVALID_TRANSITION: ${lead.status} → ${patch.status} is not allowed.`
        );
      }
      // Leaving Not Interested needs a logged reason: use Reopen.
      if (lead.status === 'disqualified') {
        throw new Error('USE_REOPEN_ACTION: Use Reopen to move a denied lead back into the pipeline.');
      }
      // Marking Not Interested needs a reason, same as denyLead.
      if (patch.status === 'disqualified') {
        deniedReason = (patch.denied_reason || '').trim();
        if (deniedReason.length < 3) {
          throw new Error('REASON_REQUIRED: Provide a reason (at least 3 characters).');
        }
      }
    }
    const isOwnerChange = Boolean(patch.owner_id && patch.owner_id !== lead.owner_id);
    if (isOwnerChange) {
      // Same rules as reassignLeadOwner: active Sales member, own team for a Team Lead.
      requireSalesReassignTarget(db, actor, patch.owner_id as string, 'Leads');
    }

    const oldData = structuredClone(lead);
    const nowIso = new Date().toISOString();

    if (patch.phone) {
      lead.phone = patch.phone;
      lead.phone_normalized = normalizePhone(patch.phone);
    }
    if (patch.email !== undefined) {
      lead.email = patch.email;
      lead.email_normalized = normalizeEmail(patch.email);
    }
    if (patch.name) lead.name = patch.name.trim();
    if (patch.company_name) lead.company_name = patch.company_name.trim();
    if (patch.city) lead.city = patch.city.trim();
    if (patch.pan !== undefined) lead.pan = patch.pan?.trim() || null;
    if (patch.source) lead.source = patch.source;
    if (patch.interests) lead.interests = patch.interests;
    if (patch.notes !== undefined) lead.notes = patch.notes;
    if (patch.priority !== undefined) lead.priority = patch.priority;
    if (patch.expected_value_npr !== undefined) {
      lead.expected_value_npr = patch.expected_value_npr;
    }
    if (patch.tags !== undefined) lead.tags = patch.tags;
    if (patch.status) {
      lead.status = patch.status;
      if (
        (patch.status === 'contacted' || patch.status === 'qualified') &&
        !lead.first_contacted_at
      ) {
        lead.first_contacted_at = nowIso;
      }
      if (isStatusChange && patch.status === 'disqualified') {
        lead.denied_reason = deniedReason;
        lead.denied_at = nowIso;
        lead.denied_by = actor.id;
      }
    }
    if (isOwnerChange) {
      lead.owner_id = patch.owner_id as string;
      moveOpenActivitiesToOwner(db, 'lead_id', lead.id, lead.owner_id, nowIso);
    }
    lead.updated_at = nowIso;

    const changedFields: string[] = [];
    const editableFields: Array<keyof Lead> = [
      'name',
      'company_name',
      'phone',
      'email',
      'city',
      'pan',
      'source',
      'interests',
      'notes',
      'priority',
      'expected_value_npr',
      'tags',
    ];
    for (const field of editableFields) {
      if (JSON.stringify(oldData[field]) !== JSON.stringify(lead[field])) {
        changedFields.push(String(field));
      }
    }
    if (isStatusChange && patch.status === 'disqualified') {
      appendLeadActivity(db, {
        leadId: lead.id,
        actorId: actor.id,
        type: 'denied',
        body: `Marked Not Interested: ${deniedReason}`,
        metadata: { from: oldData.status, reason: deniedReason },
      });
    } else if (patch.status && oldData.status !== patch.status) {
      appendLeadActivity(db, {
        leadId: lead.id,
        actorId: actor.id,
        type: 'status_changed',
        body: `Status changed from ${oldData.status} to ${patch.status}`,
        metadata: { from: oldData.status, to: patch.status },
      });
    } else if (changedFields.length > 0) {
      appendLeadActivity(db, {
        leadId: lead.id,
        actorId: actor.id,
        type: 'field_edited',
        body: `Updated ${changedFields.join(', ')}`,
        metadata: { fields: changedFields },
      });
    }

    appendAudit(db, {
      table_name: 'leads',
      record_id: lead.id,
      action: 'UPDATE',
      actor_id: actor.id,
      old_data: oldData as unknown as Record<string, unknown>,
      new_data: lead as unknown as Record<string, unknown>,
    });

    saveLocalDb(db);
    return structuredClone(lead);
  },
  /**
   * Board status transition with explicit rules. Converted is never a manual
   * target; denials must go through `denyLead`; reopening through `reopenLead`.
   */
  async transitionLeadStatus(
    actorId: string,
    leadId: string,
    to: LeadStatus
  ): Promise<Lead> {
    const db = loadLocalDb();
    const actor = requirePipelineWritableActor(db, actorId);
    const lead = (db.leads || []).find((l) => l.id === leadId && !l.is_deleted);
    if (!lead) throw new Error('Lead not found.');
    if (!canManageLeadRecord(db, actor, lead)) {
      throw new Error('FORBIDDEN: You can only update leads assigned to you.');
    }
    if (lead.status === 'converted') {
      throw new Error('LEAD_ALREADY_CONVERTED: Converted leads are read-only.');
    }
    if (to === 'converted') {
      throw new Error('USE_CONVERT_ACTION: Use Convert Lead to onboard a lead into a client.');
    }
    if (to === 'disqualified') {
      throw new Error('USE_DENY_ACTION: Use Mark Not Interested with a reason.');
    }
    if (lead.status === 'disqualified') {
      throw new Error('USE_REOPEN_ACTION: Use Reopen to move a denied lead back into the pipeline.');
    }
    if (!isValidLeadStatusTransition(lead.status, to)) {
      throw new Error(`INVALID_TRANSITION: ${lead.status} → ${to} is not allowed.`);
    }

    const oldStatus = lead.status;
    lead.status = to;
    if ((to === 'contacted' || to === 'qualified') && !lead.first_contacted_at) {
      lead.first_contacted_at = new Date().toISOString();
    }
    lead.updated_at = new Date().toISOString();

    appendLeadActivity(db, {
      leadId: lead.id,
      actorId: actor.id,
      type: 'status_changed',
      body: `Status changed from ${oldStatus} to ${to}`,
      metadata: { from: oldStatus, to },
    });
    appendAudit(db, {
      table_name: 'leads',
      record_id: lead.id,
      action: 'UPDATE',
      actor_id: actor.id,
      old_data: { status: oldStatus },
      new_data: { status: to },
    });
    saveLocalDb(db);
    return structuredClone(lead);
  },

  /** Marks a lead Not Interested (Denied). Reason is mandatory. */
  async denyLead(actorId: string, leadId: string, reason: string): Promise<Lead> {
    const db = loadLocalDb();
    const actor = requirePipelineWritableActor(db, actorId);
    const lead = (db.leads || []).find((l) => l.id === leadId && !l.is_deleted);
    if (!lead) throw new Error('Lead not found.');
    if (!canManageLeadRecord(db, actor, lead)) {
      throw new Error('FORBIDDEN: You can only update leads assigned to you.');
    }
    if (lead.status === 'converted') {
      throw new Error('LEAD_ALREADY_CONVERTED: Converted leads are read-only.');
    }
    if (lead.status === 'disqualified') {
      throw new Error('Lead is already marked Not Interested.');
    }
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3) {
      throw new Error('REASON_REQUIRED: Provide a reason (at least 3 characters).');
    }

    const oldStatus = lead.status;
    const nowIso = new Date().toISOString();
    lead.status = 'disqualified';
    lead.denied_reason = trimmedReason;
    lead.denied_at = nowIso;
    lead.denied_by = actor.id;
    lead.updated_at = nowIso;

    appendLeadActivity(db, {
      leadId: lead.id,
      actorId: actor.id,
      type: 'denied',
      body: `Marked Not Interested: ${trimmedReason}`,
      metadata: { from: oldStatus, reason: trimmedReason },
    });
    appendAudit(db, {
      table_name: 'leads',
      record_id: lead.id,
      action: 'UPDATE',
      actor_id: actor.id,
      old_data: { status: oldStatus },
      new_data: { status: 'disqualified', denied_reason: trimmedReason },
    });
    saveLocalDb(db);
    return structuredClone(lead);
  },

  /** Reopens a denied lead. Reason is required and logged. */
  async reopenLead(actorId: string, leadId: string, reason: string): Promise<Lead> {
    const db = loadLocalDb();
    const actor = requirePipelineWritableActor(db, actorId);
    const lead = (db.leads || []).find((l) => l.id === leadId && !l.is_deleted);
    if (!lead) throw new Error('Lead not found.');
    if (!canManageLeadRecord(db, actor, lead)) {
      throw new Error('FORBIDDEN: You can only update leads assigned to you.');
    }
    if (lead.status !== 'disqualified') {
      throw new Error('Only Not Interested leads can be reopened.');
    }
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3) {
      throw new Error('REASON_REQUIRED: Provide a reopen reason (at least 3 characters).');
    }

    const nowIso = new Date().toISOString();
    lead.status = 'new';
    lead.denied_reason = null;
    lead.denied_at = null;
    lead.denied_by = null;
    lead.updated_at = nowIso;

    appendLeadActivity(db, {
      leadId: lead.id,
      actorId: actor.id,
      type: 'reopened',
      body: `Lead reopened: ${trimmedReason}`,
      metadata: { reason: trimmedReason },
    });
    appendAudit(db, {
      table_name: 'leads',
      record_id: lead.id,
      action: 'UPDATE',
      actor_id: actor.id,
      old_data: { status: 'disqualified' },
      new_data: { status: 'new' },
    });
    saveLocalDb(db);
    return structuredClone(lead);
  },

  async softDeleteLead(actorId: string, leadId: string): Promise<void> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    if (actor.org_role === 'employee' || (orgRole !== 'admin' && orgRole !== 'team_lead')) {
      throw new Error('FORBIDDEN: Only a Team Lead or Administrator can delete lead records.');
    }
    const lead = (db.leads || []).find((l) => l.id === leadId && !l.is_deleted);
    if (!lead) throw new Error('Lead not found.');
    if (!canManageLeadRecord(db, actor, lead)) {
      throw new Error('FORBIDDEN: You can only delete leads owned by your team.');
    }

    lead.is_deleted = true;
    lead.deleted_at = new Date().toISOString();
    lead.updated_at = new Date().toISOString();

    appendAudit(db, {
      table_name: 'leads',
      record_id: lead.id,
      action: 'SOFT_DELETE',
      actor_id: actor.id,
    });
    saveLocalDb(db);
  },

  // --- HANDOFF TASKS (OPS/SUPPORT & ACCOUNTS/FINANCE) ---
  async listHandoffTasks(
    actorId: string,
    options?: { department?: HandoffDepartment; status?: HandoffStatus; clientId?: string }
  ): Promise<HandoffTask[]> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);

    let list = visibleHandoffTasks(db, actor);

    if (options?.department) list = list.filter((t) => t.department === options.department);
    if (options?.status) list = list.filter((t) => t.status === options.status);
    if (options?.clientId) list = list.filter((t) => t.client_id === options.clientId);

    return structuredClone(list).sort((a, b) => b.created_at.localeCompare(a.created_at));
  },

  async getHandoffTaskById(actorId: string, taskId: string): Promise<HandoffTask | null> {
    // Same visibility as the list: a task outside the actor's queue is "not found".
    const tasks = await this.listHandoffTasks(actorId);
    return tasks.find((t) => t.id === taskId) ?? null;
  },

  async assignHandoffTask(
    actorId: string,
    taskId: string,
    assigneeId: string | null
  ): Promise<HandoffTask> {
    const db = loadLocalDb();
    requireAdminOrTeamLeadActor(db, actorId);
    return this.updateHandoffTask(actorId, taskId, {
      assigned_to: assigneeId,
    });
  },

  async updateHandoffTask(
    actorId: string,
    taskId: string,
    patch: Partial<HandoffTask>
  ): Promise<HandoffTask> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    db.handoffTasks = db.handoffTasks || [];
    const task = db.handoffTasks.find((t) => t.id === taskId);
    // A task outside the actor's queue is reported as missing, not forbidden.
    if (!task || !visibleHandoffTasks(db, actor).some((t) => t.id === taskId)) {
      throw new Error('Handoff task not found.');
    }
    const owningDept = handoffOwningDepartment(task);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const worksThisQueue = orgRole === 'admin' || actorDept === owningDept;
    if (!worksThisQueue) {
      throw new Error('FORBIDDEN: Only the team that works this handoff queue can update it.');
    }

    if ('assigned_to' in patch) {
      if (orgRole === 'employee') {
        throw new Error('FORBIDDEN: Only Team Leads or Admin can assign handoff tasks.');
      }
      if (patch.assigned_to) {
        const assignee = db.profiles.find((p) => p.id === patch.assigned_to);
        const assigneeDept = normalizeDepartmentCode(assignee?.department_code ?? assignee?.role);
        if (assignee?.status !== 'active' || assigneeDept !== owningDept) {
          throw new Error('FORBIDDEN: Assign this task to an active member of the team that works it.');
        }
      }
    }

    const oldData = structuredClone(task);
    const nowIso = new Date().toISOString();

    if (patch.status) {
      task.status = patch.status;
      if (patch.status === 'completed' && !task.completed_at) {
        task.completed_at = nowIso;
        task.completed_by = actor.full_name;
      } else if (patch.status !== 'completed') {
        task.completed_at = null;
        task.completed_by = null;
      }
    }
    if (patch.notes !== undefined) task.notes = patch.notes;
    if ('assigned_to' in patch) {
      task.assigned_to = patch.assigned_to || null;
      const assigned = patch.assigned_to ? db.profiles.find((p) => p.id === patch.assigned_to) : null;
      task.assigned_name = assigned?.full_name || null;
    }
    if (patch.due_date) task.due_date = patch.due_date;

    if (patch.aws_account_id !== undefined) task.aws_account_id = patch.aws_account_id;
    if (patch.cohort_name !== undefined) task.cohort_name = patch.cohort_name;
    if (patch.seats_count !== undefined) task.seats_count = patch.seats_count;

    if (patch.invoice_number !== undefined) task.invoice_number = patch.invoice_number;
    if (patch.invoice_amount_npr !== undefined) task.invoice_amount_npr = patch.invoice_amount_npr;
    if (patch.tds_amount_npr !== undefined) task.tds_amount_npr = patch.tds_amount_npr;
    if (patch.payment_status !== undefined) task.payment_status = patch.payment_status;
    if (patch.payment_due_date !== undefined) task.payment_due_date = patch.payment_due_date;

    task.updated_at = nowIso;

    appendAudit(db, {
      table_name: 'handoff_tasks',
      record_id: task.id,
      action: 'UPDATE',
      actor_id: actor.id,
      old_data: oldData as unknown as Record<string, unknown>,
      new_data: task as unknown as Record<string, unknown>,
    });

    saveLocalDb(db);
    return structuredClone(task);
  },

  async createHandoffTask(
    actorId: string,
    payload: Omit<HandoffTask, 'id' | 'created_at' | 'updated_at'>
  ): Promise<HandoffTask> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    if (resolveOrgRole(actor) !== 'admin') {
      const client = db.clients.find((c) => c.id === payload.client_id && !c.is_deleted);
      if (!client || !getScopedUserIdsForActor(db, actor)?.has(client.owner_id)) {
        throw new Error('FORBIDDEN: You can only create handoff tasks for clients in your team.');
      }
    }
    const nowIso = new Date().toISOString();

    // Only the receiving department (via updateHandoffTask) may move a task
    // forward. A non-admin creator always files a fresh, pending task, and may
    // only pre-assign it to an active member of the department that owns it.
    let safePayload = payload;
    if (resolveOrgRole(actor) !== 'admin') {
      const owningDept = payload.department === 'accounts' ? 'finance' : 'support';
      const assignee = payload.assigned_to
        ? db.profiles.find((p) => p.id === payload.assigned_to)
        : undefined;
      const assigneeOk =
        Boolean(assignee) &&
        assignee!.status === 'active' &&
        normalizeDepartmentCode(assignee!.department_code ?? assignee!.role) === owningDept;
      safePayload = {
        ...payload,
        status: 'pending',
        payment_status: payload.department === 'accounts' ? 'unbilled' : payload.payment_status,
        completed_at: null,
        completed_by: null,
        assigned_to: assigneeOk ? payload.assigned_to : null,
        assigned_name: assigneeOk ? payload.assigned_name : null,
      };
    }

    const newTask: HandoffTask = {
      ...safePayload,
      id: uid('ht'),
      created_at: nowIso,
      updated_at: nowIso,
    };

    db.handoffTasks = db.handoffTasks || [];
    db.handoffTasks.unshift(newTask);
    appendAudit(db, {
      table_name: 'handoff_tasks',
      record_id: newTask.id,
      action: 'INSERT',
      actor_id: actor.id,
      new_data: newTask as unknown as Record<string, unknown>,
    });

    saveLocalDb(db);
    return structuredClone(newTask);
  },
};

function migrateLegacyWorkspaceRequests(db: CrmDatabaseState): void {
  let changed = false;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const rawLeaves = window.localStorage.getItem(LEGACY_WORKSPACE_LEAVE_KEY);
      if (rawLeaves && db.workspaceLeaveRequests.length === 0) {
        const parsed = JSON.parse(rawLeaves);
        if (Array.isArray(parsed)) {
          db.workspaceLeaveRequests = (parsed as Array<Record<string, unknown>>).map((row) => {
            const start = String(row.startDate || row.dates || '').slice(0, 10);
            const end = String(row.endDate || start);
            return {
              id: String(row.id || uid('leave')),
              userId: String(row.userId || ''),
              employee: String(row.employee || 'Employee'),
              dept: String(row.dept || 'Workspace'),
              deptCode: String(row.deptCode || 'admin'),
              type: String(row.type || 'Leave'),
              dates: String(row.dates || start),
              startDate: start,
              endDate: end,
              days: Number(row.days) || 1,
              reason: String(row.reason || ''),
              status: (row.status as LeaveRequestStatus) || 'pending',
              createdAt: String(row.createdAt || new Date().toISOString()),
            };
          });
          changed = true;
        }
      }
      const rawRequests = window.localStorage.getItem(LEGACY_WORKSPACE_REQUESTS_KEY);
      if (rawRequests && db.workspaceInternalRequests.length === 0) {
        const parsed = JSON.parse(rawRequests);
        if (Array.isArray(parsed)) {
          db.workspaceInternalRequests = (parsed as Array<Record<string, unknown>>).map((row) => ({
            id: String(row.id || uid('req')),
            userId: String(row.userId || ''),
            employee: String(row.employee || 'Employee'),
            dept: String(row.dept || 'Workspace'),
            deptCode: String(row.deptCode || 'admin'),
            type: (row.type as InternalRequestType) || 'other',
            subject: String(row.subject || ''),
            status: (row.status as InternalRequestStatus) || 'open',
            created: String(row.created || new Date().toISOString().slice(0, 10)),
          }));
          changed = true;
        }
      }
      window.localStorage.removeItem(LEGACY_WORKSPACE_LEAVE_KEY);
      window.localStorage.removeItem(LEGACY_WORKSPACE_REQUESTS_KEY);
    }
  } catch {
    // Ignore malformed legacy data / storage restrictions.
  }
  if (changed) saveLocalDb(db);
}

export function getCurrentActorId(): string {
  if (typeof window !== 'undefined' && window.localStorage) {
    const activeUser = window.localStorage.getItem(ACTIVE_USER_STORAGE_KEY);
    if (activeUser) return activeUser;
  }
  if (authenticatedActorProfile?.id) {
    return authenticatedActorProfile.id;
  }
  return '';
}

export const crmStore = {
  ...crmService,
  resetLocalDb: async () => {
    return resetLocalDb();
  },
  setAuthenticatedActorProfile,
  syncFromDevServerDb,
  loadLocalDb,
  saveLocalDb,
  getCurrentActorId,
  getAdminActorId: () => getCurrentActorId(),

  async getCrmSettings() {
    const actorId = getCurrentActorId();
    const settings = await crmService.getSettings(actorId);
    return { ...settings, usdToNprRate: settings.default_usd_to_npr };
  },

  async getProfiles() {
    const actorId = getCurrentActorId();
    const list = await crmService.listProfiles(actorId);
    return list.map((p) => ({ ...p, fullName: p.full_name }));
  },

  async getAdminHandoffTasks(options?: {
    department?: HandoffDepartment;
    status?: HandoffStatus;
    clientId?: string;
  }) {
    const db = loadLocalDb();
    requireAdminActor(db, getCurrentActorId());
    return crmService.listHandoffTasks(getCurrentActorId(), options);
  },

  async getAdminDailyProgressLogs(_dateStr?: string) {
    const db = loadLocalDb();
    requireAdminActor(db, getCurrentActorId());
    return crmService.listDailyLogs(getCurrentActorId());
  },

  async getAdminEmailProvisioningRequests(status?: EmailProvisioningRequestStatus) {
    const db = loadLocalDb();
    requireAdminActor(db, getCurrentActorId());
    return crmService.listEmailProvisioningRequests(getCurrentActorId(), status);
  },

  async getAdminWorkspaceLeaveRequests(options?: {
    userId?: string;
    departmentCode?: DepartmentCode;
  }) {
    const db = loadLocalDb();
    requireAdminActor(db, getCurrentActorId());
    return crmStore.getWorkspaceLeaveRequests(options);
  },

  async getAdminWorkspaceInternalRequests(options?: {
    userId?: string;
    departmentCode?: DepartmentCode;
  }) {
    const db = loadLocalDb();
    requireAdminActor(db, getCurrentActorId());
    return crmStore.getWorkspaceInternalRequests(options);
  },

  async getAdminProfiles() {
    const db = loadLocalDb();
    requireAdminActor(db, getCurrentActorId());
    return crmService.listProfiles(getCurrentActorId());
  },

    async getAdminLeads(options?: { status?: LeadStatus; search?: string; ownerId?: string }) {
    await syncFromDevServerDb();
    const db = loadLocalDb();
    requireAdminActor(db, getCurrentActorId());
    return crmService.listLeads(getCurrentActorId(), { ...options, ownOnly: false });
  },

  async getAdminClients(filters?: { ownerId?: string; includeDeleted?: boolean }) {
    await syncFromDevServerDb();
    const db = loadLocalDb();
    requireAdminActor(db, getCurrentActorId());
    const list = await crmService.listClients(getCurrentActorId(), {
      ownOnly: false,
      includeDeleted: filters?.includeDeleted,
    });
    return list
      .filter((client) => !filters?.ownerId || client.owner_id === filters.ownerId)
      .map((client) => ({
        ...client,
        name: client.contact_name,
        company: client.company_name,
        ownerId: client.owner_id,
        leadSource: client.source,
        lastContactedAt: client.last_contacted_at,
        createdAt: client.created_at,
      }));
  },

  async getAdminActivities(filters?: { clientId?: string; leadId?: string }) {
    await syncFromDevServerDb();
    const db = loadLocalDb();
    requireAdminActor(db, getCurrentActorId());
    const list = await crmService.listActivities(getCurrentActorId(), filters);
    return list.map((a) => ({
      ...a,
      title: a.summary,
      description: a.outcome || a.summary,
      activityDate: a.is_task && a.due_at ? a.due_at : a.occurred_at || a.created_at,
      isCompleted: !a.is_task || !!a.completed_at,
      performedBy: a.user_id,
      clientId: a.client_id,
      leadId: a.lead_id,
    }));
  },

  async listDepartmentTargets(
    filters: Parameters<typeof crmService.listDepartmentTargets>[1] = {},
  ) {
    return crmService.listDepartmentTargets(getCurrentActorId(), filters);
  },

  async upsertDepartmentTarget(
    input: Parameters<typeof crmService.upsertDepartmentTarget>[1],
  ) {
    return crmService.upsertDepartmentTarget(getCurrentActorId(), input);
  },

  async deleteDepartmentTarget(targetId: string) {
    return crmService.deleteDepartmentTarget(getCurrentActorId(), targetId);
  },

  async listEmployeeTargets(
    filters: Parameters<typeof crmService.listEmployeeTargets>[1] = {},
  ) {
    return crmService.listEmployeeTargets(getCurrentActorId(), filters);
  },

  async upsertEmployeeTarget(
    input: Parameters<typeof crmService.upsertEmployeeTarget>[1],
  ) {
    return crmService.upsertEmployeeTarget(getCurrentActorId(), input);
  },

  async getClients(filters?: { ownerId?: string }) {
    await pullFromDevServerDb();
    const actorId = getCurrentActorId();
    const list = await crmService.listClients(actorId, { ownOnly: true });
    let filtered = list;
    if (filters?.ownerId) filtered = filtered.filter((c) => c.owner_id === filters.ownerId);
    return filtered.map((c) => ({
      ...c,
      name: c.contact_name,
      company: c.company_name,
      ownerId: c.owner_id,
      leadSource: c.source,
      lastContactedAt: c.last_contacted_at,
      createdAt: c.created_at,
    }));
  },

  async getClientById(clientId: string) {
    await pullFromDevServerDb();
    const actorId = getCurrentActorId();
    const c = await crmService.getClientById(actorId, clientId);
    if (!c) return null;
    return {
      ...c,
      name: c.contact_name,
      company: c.company_name,
      ownerId: c.owner_id,
      leadSource: c.source,
      lastContactedAt: c.last_contacted_at,
      createdAt: c.created_at,
    };
  },

  async createClient(payload: {
    name?: string;
    contact_name?: string;
    phone: string;
    email?: string;
    company?: string;
    company_name?: string;
    address?: string;
    leadSource?: string;
    source?: LeadSource;
    notes?: string;
    onboarded_value_npr?: number;
    valueNpr?: number;
    ownerId?: string;
    owner_id?: string;
    tags?: string[];
  }) {
    const actorId = getCurrentActorId();
    const created = await crmService.createClient(actorId, {
      contact_name: payload.name || payload.contact_name || 'Client',
      company_name: payload.company || payload.company_name,
      phone: payload.phone,
      email: payload.email,
      address: payload.address,
      source: (payload.leadSource || payload.source || 'Organic') as LeadSource,
      notes: payload.notes,
      onboarded_value_npr: payload.onboarded_value_npr ?? payload.valueNpr,
      tags: payload.tags || [],
      owner_id: payload.ownerId || payload.owner_id,
    });
    return {
      ...created,
      name: created.contact_name,
      company: created.company_name,
      ownerId: created.owner_id,
      leadSource: created.source,
    };
  },

  async deleteClient(clientId: string) {
    const actorId = getCurrentActorId();
    await crmService.softDeleteClient(actorId, clientId);
  },

  async checkDuplicateClient(phone?: string, email?: string) {
    const actorId = getCurrentActorId();
    const res = await crmService.checkDuplicateClient(actorId, { phone, email });
    return {
      isDuplicate: res.is_duplicate,
      is_duplicate: res.is_duplicate,
      ownerName: res.owner_name,
      owner_name: res.owner_name,
      matchField: res.match_field,
      clientId: res.client_id,
    };
  },







  async getActivities(filters?: { clientId?: string; leadId?: string }) {
    await pullFromDevServerDb();
    const actorId = getCurrentActorId();
    const list = await crmService.listActivities(actorId, filters);
    return list.map((a) => ({
      ...a,
      title: a.summary,
      description: a.outcome || a.summary,
      activityDate: a.is_task && a.due_at ? a.due_at : a.occurred_at || a.created_at,
      isCompleted: !a.is_task || !!a.completed_at,
      performedBy: a.user_id,
      clientId: a.client_id,
      leadId: a.lead_id,
    }));
  },

  /**
   * Follow-ups for the Tasks page and the daily briefing: the same open items
   * the Schedule Calendar shows. A follow-up date set on a lead without a task
   * is listed with the id `lead:<id>`; completeActivity and rescheduleActivity
   * accept that id.
   */
  async getFollowUpTasks() {
    const [activities, leads] = await Promise.all([this.getActivities(), this.getLeads()]);
    const open = activities.filter((a) => a.completed_at || a.calendar_status !== 'cancelled');
    const fromLeads = leadsWithUntrackedFollowUp(leads, activities)
      .filter((l) => l.calendar_status !== 'done' && l.calendar_status !== 'cancelled')
      .map((l): (typeof activities)[number] => {
        const dueAt = `${l.followup_date!.slice(0, 10)}T12:00:00+05:45`; // a date without a time
        const title = `Follow up with ${l.name}`;
        return {
          id: `lead:${l.id}`,
          client_id: null,
          clientId: null,
          lead_id: l.id,
          leadId: l.id,
          user_id: l.owner_id,
          performedBy: l.owner_id,
          type: 'follow_up',
          summary: title,
          title,
          description: l.calendar_description || l.notes || '',
          occurred_at: dueAt,
          activityDate: dueAt,
          is_task: true,
          due_at: dueAt,
          completed_at: null,
          isCompleted: false,
          is_deleted: false,
          created_at: l.created_at,
          updated_at: l.updated_at,
        };
      });
    return [...open, ...fromLeads];
  },

  async createActivity(payload: {
    clientId?: string;
    client_id?: string;
    leadId?: string;
    lead_id?: string;
    performedBy?: string;
    user_id?: string;
    type: ActivityType;
    title?: string;
    summary?: string;
    description?: string;
    outcome?: string;
    notes?: string;
    activityDate?: string;
    occurred_at?: string;
    durationMinutes?: number;
    isCompleted?: boolean;
  }) {
    const actorId = getCurrentActorId();
    const isTask =
      payload.isCompleted === false || (payload.type === 'follow_up' && payload.isCompleted !== true);
    const created = await crmService.createActivity(actorId, {
      client_id: payload.clientId || payload.client_id || null,
      lead_id: payload.leadId || payload.lead_id || null,
      type: payload.type,
      summary: payload.title || payload.summary || 'Activity',
      outcome: payload.description || payload.outcome,
      notes: payload.notes,
      is_task: isTask,
      due_at: isTask ? payload.activityDate || new Date().toISOString() : undefined,
    });
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('crm-data-updated'));
    return {
      ...created,
      title: created.summary,
      description: created.outcome || created.summary,
      activityDate:
        created.is_task && created.due_at ? created.due_at : created.occurred_at || created.created_at,
      isCompleted: !created.is_task || !!created.completed_at,
      performedBy: created.user_id,
      clientId: created.client_id,
      leadId: created.lead_id,
    };
  },

  async completeActivity(activityId: string, outcomeNote?: string) {
    const actorId = getCurrentActorId();
    if (activityId.startsWith('lead:')) {
      await this.updateCalendarEvent({
        eventId: activityId,
        status: 'done',
        description: outcomeNote?.trim() || 'Completed',
      });
    } else {
      await crmService.completeTask(actorId, activityId, { outcome: outcomeNote || 'Completed' });
    }
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('crm-data-updated'));
  },

  async rescheduleActivity(activityId: string, newDate: string) {
    if (activityId.startsWith('lead:')) {
      const date = toKathmanduDateKey(newDate);
      await this.updateCalendarEvent({
        eventId: activityId,
        status: 'postponed',
        description: `Rescheduled to ${date}`,
        postponedDate: date,
      });
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('crm-data-updated'));
      return;
    }
    const actorId = getCurrentActorId();
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const act = db.activities.find((a) => a.id === activityId && !a.is_deleted);
    if (!act) return;
    const orgRole = resolveOrgRole(actor);
    const scopedIds = getScopedUserIdsForActor(db, actor);
    const canReschedule =
      orgRole === 'admin' ||
      (orgRole === 'team_lead' && Boolean(scopedIds?.has(act.user_id))) ||
      act.user_id === actor.id;
    if (!canReschedule) {
      throw new Error('FORBIDDEN: You can only reschedule your own follow-ups.');
    }
    act.due_at = newDate;
    act.occurred_at = newDate;
    act.updated_at = new Date().toISOString();
    if (act.lead_id) syncLeadFollowupDate(db, act.lead_id);
    saveLocalDb(db);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('crm-data-updated'));
  },

  async scheduleFollowUp(payload: {
    leadId?: string | null;
    clientId?: string | null;
    type: ActivityType;
    summary?: string;
    notes: string;
    dueAt: string;
  }) {
    const actorId = getCurrentActorId();
    const created = await crmService.scheduleFollowUp(actorId, payload);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('crm-data-updated'));
    return {
      ...created,
      title: created.summary,
      description: created.outcome || created.summary,
      activityDate:
        created.is_task && created.due_at ? created.due_at : created.occurred_at || created.created_at,
      isCompleted: !created.is_task || !!created.completed_at,
      performedBy: created.user_id,
      clientId: created.client_id,
      leadId: created.lead_id,
    };
  },

  async reassignLeadOwner(leadId: string, newOwnerId: string) {
    const actorId = getCurrentActorId();
    const lead = await crmService.reassignLeadOwner(actorId, leadId, newOwnerId);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('crm-data-updated'));
    return lead;
  },

  async reassignClientOwner(clientId: string, newOwnerId: string) {
    const actorId = getCurrentActorId();
    const client = await crmService.reassignClientOwner(actorId, clientId, newOwnerId);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('crm-data-updated'));
    return client;
  },

  async getDailyProgressReports(query: DailyProgressReportQuery = {}) {
    const actorId = getCurrentActorId();
    return crmService.listDailyProgressReports(actorId, query);
  },

  /** Another member's report history: Admins (anyone) and Team Leads (own team). */
  async getAdminDailyProgressReports(
    userId: string,
    query: Omit<DailyProgressReportQuery, 'userId'> = {}
  ) {
    return crmService.listDailyProgressReports(getCurrentActorId(), {
      ...query,
      userId,
    });
  },

  async getDailyProgressLogs(dateStr?: string) {
    const actorId = getCurrentActorId();
    const list = await crmService.listDailyLogs(actorId);
    let filtered = list;
    if (dateStr) filtered = filtered.filter((l) => l.log_date === dateStr);
    return filtered.map((l) => ({
      ...l,
      userId: l.user_id,
      logDate: l.log_date,
      callsCount: l.calls_count,
      meetingsCount: l.meetings_count,
      highlights: l.summary_note,
      tomorrowPriorities: l.priorities || '',
    }));
  },

  async getWeeklyReports(filters?: { department?: Exclude<DepartmentCode, 'admin'>; weekStart?: string }) {
    return crmService.listWeeklyReports(getCurrentActorId(), filters);
  },

  async getWeeklyReportStatus(weekStart?: string) {
    return crmService.getWeeklyReportStatus(getCurrentActorId(), weekStart);
  },

  async submitWeeklyReport(input: {
    week_start?: string;
    work_completed: string;
    pending_items?: string;
    comments?: string;
  }) {
    const report = await crmService.submitWeeklyReport(getCurrentActorId(), input);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
    return report;
  },

  async saveDailyProgressLog(payload: {
    userId: string;
    logDate: string;
    callsCount: number;
    meetingsCount: number;
    highlights?: string;
    blockers?: string;
    tomorrowPriorities?: string;
  }) {
    const actorId = getCurrentActorId();
    return crmService.upsertDailyLog(actorId, {
      log_date: payload.logDate,
      calls_count: payload.callsCount,
      meetings_count: payload.meetingsCount,
      followups_completed: 0,
      summary_note: payload.highlights ?? '',
      blockers: payload.blockers,
      priorities: payload.tomorrowPriorities,
    });
  },

  async getSalesTargets(year: number, month: number) {
    const actorId = getCurrentActorId();
    const periodMonth = `${year}-${String(month).padStart(2, '0')}`;
    const list = await crmService.listTargets(actorId, periodMonth);
    return list.map((t) => ({
      ...t,
      userId: t.user_id,
      targetAmountNpr: t.revenue_target_npr,
      clientsTarget: t.clients_target ?? 5,
      currency: 'NPR' as CurrencyCode,
    }));
  },

  async setSalesTarget(payload: {
    userId: string;
    periodYear: number;
    periodMonth: number;
    targetAmountNpr: number;
    clientsTarget?: number;
    currency: CurrencyCode;
    setBy: string;
  }) {
    const actorId = getCurrentActorId();
    const periodMonth = `${payload.periodYear}-${String(payload.periodMonth).padStart(2, '0')}-01`;
    const clientsTargetVal = Math.max(1, Number(payload.clientsTarget ?? 5));
    return crmService.upsertTarget(actorId, {
      user_id: payload.userId,
      period_month: periodMonth,
      revenue_target_npr: payload.targetAmountNpr,
      clients_target: clientsTargetVal,
      daily_calls_target: 15,
      daily_meetings_target: 3,
    });
  },

  async getSalesPerformanceSummary(
    year: number = new Date().getFullYear(),
    month: number = new Date().getMonth() + 1,
    /** Pass the profiles the caller is already loading to avoid fetching them twice. */
    profiles?: Promise<Profile[]>
  ): Promise<SalesPersonPerformance[]> {
    const actorId = getCurrentActorId();
    if (!actorId) return [];

    let allProfiles: Profile[] = [];
    try {
      allProfiles = await (profiles ?? this.getProfiles());
    } catch {
      return [];
    }
    const actor =
      (authenticatedActorProfile?.id === actorId ? authenticatedActorProfile : null) ||
      allProfiles.find((p) => p.id === actorId) ||
      null;
    if (!actor || actor.status !== 'active') return [];
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const isAdmin = orgRole === 'admin';
    if (!isAdmin && actorDept !== 'sales') return [];

    const [activeClients, activeLeads, monthTargets] = await Promise.all([
      this.getClients().catch(() => []),
      this.getLeads().catch(() => []),
      this.getSalesTargets(year, month).catch(() => []),
    ]);

    const targetMonthKey = `${year}-${String(month).padStart(2, '0')}`;

    const scopedProfiles = isAdmin
      ? allProfiles
      : orgRole === 'team_lead'
        ? allProfiles.filter((p) => normalizeDepartmentCode(p.department_code ?? p.role) === 'sales')
        : allProfiles.filter((p) => p.id === actor.id);

    return scopedProfiles.map((p) => {
      const target = monthTargets.find((t) => t.user_id === p.id);
      const clientTarget = target?.clients_target ?? 0;
      const earningTargetNpr = target?.revenue_target_npr ?? 0;

      const userClients = activeClients.filter((c) => c.owner_id === p.id);
      // Monthly targets are measured against clients onboarded in that month.
      const monthClients = userClients.filter(
        (c) => toKathmanduDateKey(c.converted_at || c.created_at || '').slice(0, 7) === targetMonthKey
      );
      const userOpenLeads = activeLeads.filter(
        (l) => l.owner_id === p.id && l.status !== 'converted' && l.status !== 'disqualified'
      );

      // Confirmed earnings = the agreed value of every client this rep onboarded.
      const confirmedEarningNpr = userClients.reduce(
        (sum, c) => sum + Math.round(Number(c.onboarded_value_npr) || 0),
        0
      );

      const openLeadsValueNpr = userOpenLeads.reduce((sum, l) => sum + leadFullValueNpr(l), 0);
      const leadsSimulatedNpr = userOpenLeads.reduce((sum, l) => sum + leadSimulatedValueNpr(l), 0);

      const totalSimulatedEarningNpr = confirmedEarningNpr + leadsSimulatedNpr;

      return {
        userId: p.id,
        fullName: p.full_name || p.fullName || p.email,
        email: p.email,
        role: p.role,
        status: p.status,
        clientTarget,
        earningTargetNpr,
        onboardedClientsCount: userClients.length,
        monthOnboardedClientsCount: monthClients.length,
        activeLeadsCount: userOpenLeads.length,
        confirmedEarningNpr,
        monthConfirmedEarningNpr: monthClients.reduce(
          (sum, c) => sum + Math.round(Number(c.onboarded_value_npr) || 0),
          0
        ),
        openLeadsValueNpr,
        leadsSimulatedNpr,
        totalSimulatedEarningNpr,
      };
    });
  },

  async exportContactList(actorId?: string): Promise<never> {
    const db = loadLocalDb();
    const actor = actorId || getCurrentActorId();
    const nextId =
      db.auditLogs.reduce((max, item) => Math.max(max, Number(item.id) || 0), 1000) + 1;
    db.auditLogs.unshift({
      id: nextId,
      table_name: 'contacts_export_blocked',
      record_id: 'contact-list',
      action: 'EXPORT',
      actor_id: actor,
      new_data: {
        status: 'DENIED',
        reason: 'Downloading the client or lead contact list is strictly prohibited.',
      },
      created_at: new Date().toISOString(),
    });
    saveLocalDb(db);
    throw new Error(
      'CONTACT_DOWNLOAD_DENIED: Downloading the contact list is strictly not allowed to protect client privacy.'
    );
  },

  async getMonthlySalesHistory(): Promise<
    Array<{
      monthLabel: string;
      confirmedNpr: number;
      simulatedNpr: number;
      clientsOnboarded: number;
      growthPct: number | null;
    }>
  > {
    const actorId = getCurrentActorId();
    if (!actorId) return [];

    let allProfiles: Profile[] = [];
    try {
      allProfiles = await this.getProfiles();
    } catch {
      return [];
    }
    const actor =
      (authenticatedActorProfile?.id === actorId ? authenticatedActorProfile : null) ||
      allProfiles.find((p) => p.id === actorId) ||
      null;
    if (!actor || actor.status !== 'active') return [];
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    if (orgRole !== 'admin' && actorDept !== 'sales') return [];

    const activeClients = await this.getClients().catch(() => [] as Client[]);
    if (activeClients.length === 0) return [];

    const todayStr = getKathmanduDateString();
    const [curY, curM] = todayStr.split('-').map(Number);

    const buckets: Array<{
      monthKey: string;
      monthLabel: string;
      confirmedNpr: number;
      simulatedNpr: number;
      clientsOnboarded: number;
    }> = [];

    for (let offset = 4; offset >= 0; offset--) {
      const refDate = new Date(Date.UTC(curY, curM - 1 - offset, 15, 12));
      const y = refDate.getUTCFullYear();
      const m = refDate.getUTCMonth() + 1;
      const monthKey = `${y}-${String(m).padStart(2, '0')}`;
      const bs = toBikramSambat(refDate);

      // A client counts in the month it was onboarded (converted, or created
      // directly), with its agreed value as that month's confirmed revenue.
      const monthClients = activeClients.filter(
        (c) => (c.converted_at || c.created_at || '').slice(0, 7) === monthKey
      );
      const confirmedNpr = monthClients.reduce(
        (sum, c) => sum + Math.round(Number(c.onboarded_value_npr) || 0),
        0
      );
      const clientsOnboarded = monthClients.length;

      buckets.push({
        monthKey,
        monthLabel: `${bs.monthNameEn} ${bs.year}`,
        confirmedNpr,
        simulatedNpr: confirmedNpr,
        clientsOnboarded,
      });
    }

    return buckets.map((item, idx) => {
      if (idx === 0) {
        return {
          monthLabel: item.monthLabel,
          confirmedNpr: item.confirmedNpr,
          simulatedNpr: item.simulatedNpr,
          clientsOnboarded: item.clientsOnboarded,
          growthPct: null,
        };
      }
      const prev = buckets[idx - 1].simulatedNpr;
      const growthPct =
        prev > 0
          ? Math.round(((item.simulatedNpr - prev) / prev) * 100)
          : item.simulatedNpr > 0
            ? 100
            : 0;
      return {
        monthLabel: item.monthLabel,
        confirmedNpr: item.confirmedNpr,
        simulatedNpr: item.simulatedNpr,
        clientsOnboarded: item.clientsOnboarded,
        growthPct,
      };
    });
  },

  async getCalendarEvents(): Promise<CalendarScheduleEvent[]> {
    await pullFromDevServerDb();
    const actorId = getCurrentActorId();
    if (!actorId) return [];

    let profilesList: Profile[] = [];
    try {
      profilesList = await this.getProfiles();
    } catch {
      return [];
    }
    const actor =
      (authenticatedActorProfile?.id === actorId ? authenticatedActorProfile : null) ||
      profilesList.find((p) => p.id === actorId) ||
      null;
    if (!actor || actor.status !== 'active') return [];
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const isAdmin = orgRole === 'admin';
    if (!isAdmin && actorDept !== 'sales') return [];

    const [clientsList, activitiesList, leadsList] = await Promise.all([
      this.getClients().catch(() => []),
      this.getActivities().catch(() => []),
      this.getLeads().catch(() => []),
    ]);

    const profileMap = new Map(profilesList.map((p) => [p.id, p]));
    const clientMap = new Map(clientsList.map((c) => [c.id, c]));
    const events: CalendarScheduleEvent[] = [];

    for (const act of activitiesList) {
      if (act.is_deleted || (!act.is_task && !act.due_at)) continue;
      const rawDate = act.due_at || act.occurred_at || act.created_at;
      if (!rawDate) continue;
      const client = act.client_id ? clientMap.get(act.client_id) : undefined;
      const owner = profileMap.get(act.user_id);
      const status: CalendarEventStatus =
        act.calendar_status || (act.completed_at ? 'done' : 'scheduled');
      events.push({
        id: `task:${act.id}`,
        sourceType: act.type === 'follow_up' ? 'followup' : 'task',
        recordId: act.id,
        leadId: act.lead_id ?? null,
        date: toKathmanduDateKey(rawDate),
        title: act.summary,
        clientOrCompany: client?.company_name || client?.contact_name || 'General Task',
        ownerId: act.user_id,
        ownerName: owner?.full_name || 'Sales Team',
        status,
        leadText: act.calendar_lead_text || undefined,
        otherStatusLabel: act.calendar_other_status || undefined,
        description: act.calendar_description || act.outcome || act.summary,
      });
    }

    for (const lead of leadsWithUntrackedFollowUp(leadsList, activitiesList)) {
      const dateStr = toKathmanduDateKey(lead.followup_date!);
      const owner = profileMap.get(lead.owner_id);
      const status: CalendarEventStatus = lead.calendar_status || 'scheduled';
      events.push({
        id: `lead:${lead.id}`,
        sourceType: 'followup',
        recordId: lead.id,
        leadId: lead.id,
        date: dateStr,
        title: `Follow up with ${lead.name}`,
        clientOrCompany: lead.company_name,
        ownerId: lead.owner_id,
        ownerName: owner?.full_name || 'Sales Team',
        status,
        leadText: lead.calendar_lead_text || undefined,
        otherStatusLabel: lead.calendar_other_status || undefined,
        description: lead.calendar_description || lead.notes || 'Lead inquiry follow-up',
      });
    }

    const db = loadLocalDb();
    const scopedIds = getScopedUserIdsForActor(db, actor);
    const visibleEvents = !scopedIds ? events : events.filter((ev) => scopedIds.has(ev.ownerId));
    return visibleEvents.sort((a, b) => a.date.localeCompare(b.date));
  },

  /**
   * Pipeline calendar feed. Reuses the same `getCalendarEvents` query as
   * /follow-ups and applies date-range, owner and overdue filters on top.
   * Scoping is inherited from `getCalendarEvents` (Sales/Admin only).
   */
  async getLeadCalendar(options?: {
    from?: string;
    to?: string;
    ownerId?: string;
    search?: string;
    interest?: LeadInterest | 'all';
    source?: LeadSource | 'all';
    overdueOnly?: boolean;
  }): Promise<CalendarScheduleEvent[]> {
    await pullFromDevServerDb();
    const actorId = getCurrentActorId();
    if (!actorId) return [];
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    if (orgRole !== 'admin' && actorDept !== 'sales') return [];

    const events = await this.getCalendarEvents();
    const today = getKathmanduDateString();
    const search = options?.search?.trim().toLowerCase();
    const filterByLead =
      (options?.interest && options.interest !== 'all') ||
      (options?.source && options.source !== 'all');

    const leadById = new Map(
      (db.leads || []).filter((lead) => !lead.is_deleted).map((lead) => [lead.id, lead])
    );
    const activityById = new Map(
      (db.activities || [])
        .filter((activity) => !activity.is_deleted)
        .map((activity) => [activity.id, activity])
    );

    const resolveLeadId = (event: CalendarScheduleEvent): string | null => {
      if (event.id.startsWith('lead:')) return event.recordId;
      if (event.id.startsWith('task:')) {
        return activityById.get(event.recordId)?.lead_id ?? null;
      }
      return null;
    };

    return events.filter((event) => {
      if (options?.from && event.date < options.from) return false;
      if (options?.to && event.date > options.to) return false;
      if (options?.ownerId && options.ownerId !== 'all' && event.ownerId !== options.ownerId) {
        return false;
      }
      if (
        options?.overdueOnly &&
        !(event.date < today && event.status !== 'done' && event.status !== 'cancelled')
      ) {
        return false;
      }
      if (search) {
        const haystack = `${event.title} ${event.clientOrCompany} ${event.ownerName}`.toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      if (filterByLead) {
        const leadId = resolveLeadId(event);
        const lead = leadId ? leadById.get(leadId) : null;
        if (!lead) return false;
        if (
          options?.interest &&
          options.interest !== 'all' &&
          !lead.interests?.includes(options.interest)
        ) {
          return false;
        }
        if (
          options?.source &&
          options.source !== 'all' &&
          lead.source !== options.source
        ) {
          return false;
        }
      }
      return true;
    });
  },

  async updateCalendarEvent(payload: {
    eventId: string;
    status: CalendarEventStatus;
    description: string;
    postponedDate?: string;
    leadText?: string;
    otherStatusLabel?: string;
  }): Promise<void> {
    const desc = payload.description?.trim() || '';
    if (!desc) throw new Error('DESCRIPTION_REQUIRED: Description is required to update a scheduled event.');
    if (payload.status === 'postponed' && !payload.postponedDate) {
      throw new Error('POSTPONED_DATE_REQUIRED: Please select a new date when postponing an event.');
    }
    if (payload.status === 'lead' && (!payload.leadText || !payload.leadText.trim())) {
      throw new Error('LEAD_TEXT_REQUIRED: Please enter lead details text.');
    }

    const db = loadLocalDb();
    const actorId = getCurrentActorId();
    // Same scope as the calendar feed: the owner, their Sales Team Lead, or Admin.
    const actor = requireActiveActor(db, actorId);
    const nowIso = new Date().toISOString();
    const [kind, recordId] = payload.eventId.split(':');

    if (kind === 'task') {
      const act = (db.activities || []).find((a) => a.id === recordId && !a.is_deleted);
      if (!act) throw new Error('Scheduled task not found.');
      if (!canManageSalesActivity(db, actor, act.user_id)) {
        throw new Error('FORBIDDEN: You can only update scheduled events assigned to you or your team.');
      }
      act.calendar_status = payload.status;
      act.calendar_description = desc;
      act.outcome = desc;
      act.calendar_lead_text = payload.status === 'lead' ? payload.leadText?.trim() || '' : null;
      act.calendar_other_status =
        payload.status === 'other' ? payload.otherStatusLabel?.trim() || 'Other' : null;
      act.completed_at = payload.status === 'done' ? nowIso : null;
      if (payload.status === 'postponed' && payload.postponedDate) {
        act.due_at = `${payload.postponedDate}T10:00:00.000Z`;
        act.occurred_at = `${payload.postponedDate}T10:00:00.000Z`;
      }
      act.updated_at = nowIso;
      if (act.lead_id) syncLeadFollowupDate(db, act.lead_id);
    } else if (kind === 'lead') {
      const lead = (db.leads || []).find((l) => l.id === recordId && !l.is_deleted);
      if (!lead) throw new Error('Scheduled lead follow-up not found.');
      if (!canManageLeadRecord(db, actor, lead)) {
        throw new Error('FORBIDDEN: You can only update follow-ups for your own or your team’s leads.');
      }
      if (lead.status === 'converted') {
        throw new Error('LEAD_ALREADY_CONVERTED: Converted leads are read-only.');
      }
      lead.calendar_status = payload.status;
      lead.calendar_description = desc;
      lead.calendar_lead_text = payload.status === 'lead' ? payload.leadText?.trim() || '' : null;
      lead.calendar_other_status =
        payload.status === 'other' ? payload.otherStatusLabel?.trim() || 'Other' : null;
      if (payload.status === 'done' && lead.status === 'new') {
        lead.status = 'contacted';
        lead.first_contacted_at = nowIso;
      }
      if (payload.status === 'postponed' && payload.postponedDate) {
        lead.followup_date = payload.postponedDate;
      }
      lead.notes = `${lead.notes ? `${lead.notes} | ` : ''}${desc}`;
      lead.updated_at = nowIso;
    } else {
      throw new Error('Unknown calendar event type.');
    }

    const nextId = db.auditLogs.reduce((max, item) => Math.max(max, Number(item.id) || 0), 1000) + 1;
    db.auditLogs.unshift({
      id: nextId,
      table_name: 'calendar_events',
      record_id: payload.eventId,
      action: 'UPDATE',
      actor_id: actor.id,
      new_data: {
        status: payload.status,
        postponedDate: payload.postponedDate || null,
        leadText: payload.leadText || null,
        otherStatusLabel: payload.otherStatusLabel || null,
        description: desc,
      },
      created_at: nowIso,
    });

    saveLocalDb(db);
  },

  async transferUserPortfolio(payload: {
    fromUserId: string;
    toUserId: string;
    deactivateSourceUser?: boolean;
    reason?: string;
    performedBy?: string;
  }) {
    // Always act as the signed-in user; a caller-supplied performedBy is ignored
    // so nobody can run an Admin action under another person's id.
    const actorId = getCurrentActorId();
    const res = await crmService.transferUserPortfolio(actorId, {
      fromUserId: payload.fromUserId,
      toUserId: payload.toUserId,
      reason: payload.reason || 'Handover',
    });
    if (payload.deactivateSourceUser) {
      await crmService.deactivateUserAndRevoke(actorId, {
        userId: payload.fromUserId,
        reason: payload.reason || 'Offboarding & Portfolio Reassigned',
      });
    }
    return {
      transferredClients: res.clients_moved,
      transferredTasks: res.tasks_moved,
    };
  },

  async createInvitation(payload: { email: string; role: UserRole; invitedBy: string; orgRole?: OrgRole }) {
    const actorId = getCurrentActorId(); // never trust payload.invitedBy
    return crmService.createInvitation(actorId, payload.email, payload.role, payload.orgRole);
  },

  async listDepartments() {
    return crmService.listDepartments();
  },

  async getEmailProvisioningRequests(status?: EmailProvisioningRequestStatus) {
    const actorId = getCurrentActorId();
    return crmService.listEmailProvisioningRequests(actorId, status);
  },

  async createEmailProvisioningRequest(payload: CreateEmailProvisioningRequestInput) {
    const actorId = getCurrentActorId(); // never trust payload.requestedBy
    const res = await crmService.createEmailProvisioningRequest(actorId, payload);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
    return res;
  },

  async provisionEmployeeEmail(payload: ProvisionEmployeeEmailInput) {
    const actorId = getCurrentActorId();
    const res = await crmService.provisionEmployeeEmail(actorId, payload);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
    return res;
  },

  async addTeamUser(payload: AddTeamUserInput) {
    const actorId = getCurrentActorId();
    const res = await crmService.addTeamUser(actorId, payload);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
    return res;
  },

  async updateEmployeeRoleAndDepartment(
    userId: string,
    updates: Parameters<typeof crmService.updateEmployeeRoleAndDepartment>[2]
  ) {
    const actorId = getCurrentActorId();
    const res = await crmService.updateEmployeeRoleAndDepartment(actorId, userId, updates);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
    return res;
  },

  async assignDepartmentTeamLead(
    departmentCode: Exclude<DepartmentCode, 'admin'>,
    userId: string | null
  ) {
    const actorId = getCurrentActorId();
    await crmService.assignDepartmentTeamLead(actorId, departmentCode, userId);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
  },

  async setUserActiveStatus(userId: string, active: boolean) {
    const actorId = getCurrentActorId();
    const res = await crmService.setUserActiveStatus(actorId, userId, active);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
    return res;
  },

  async rejectEmailProvisioningRequest(requestId: string, reason: string) {
    const actorId = getCurrentActorId();
    const res = await crmService.rejectEmailProvisioningRequest(actorId, requestId, reason);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
    return res;
  },

  async cancelEmailProvisioningRequest(requestId: string) {
    const actorId = getCurrentActorId();
    const res = await crmService.cancelEmailProvisioningRequest(actorId, requestId);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
    return res;
  },

  async getAuditLogs() {
    const actorId = getCurrentActorId();
    const list = await crmService.listAuditLogs(actorId);
    return list.map((l) => ({
      ...l,
      entityType: l.table_name,
      userName: l.actor_id,
      details: l.new_data || l.changed_fields,
      createdAt: l.created_at,
    }));
  },

  async getDeletedRecords() {
    if (isSupabaseConfigured && supabase) {
      if (authenticatedActorProfile?.role !== 'admin') {
        return { clients: [], activities: [], leads: [] };
      }
      const [clientsRes, actsRes, leadsRes] = await Promise.all([
        supabase.from('clients').select('*').eq('is_deleted', true),
        supabase.from('activities').select('*').eq('is_deleted', true),
        supabase.from('leads').select('*').eq('is_deleted', true),
      ]);
      return {
        clients: ((clientsRes.data || []) as Client[]).map((c) => ({
          ...c,
          name: c.contact_name,
          company: c.company_name,
          ownerId: c.owner_id,
        })),
        activities: ((actsRes.data || []) as Activity[]).map((a) => ({
          ...a,
          title: a.summary,
        })),
        leads: (leadsRes.data || []) as Lead[],
      };
    }

    const db = loadLocalDb();
    const actorId = getCurrentActorId();
    const actor = db.profiles.find((p) => p.id === actorId);
    if (!actor || resolveOrgRole(actor) !== 'admin') {
      return { clients: [], activities: [], leads: [] };
    }
    return {
      clients: db.clients
        .filter((c) => c.is_deleted)
        .map((c) => ({ ...c, name: c.contact_name, company: c.company_name, ownerId: c.owner_id })),
      activities: db.activities.filter((a) => a.is_deleted).map((a) => ({ ...a, title: a.summary })),
      leads: (db.leads || []).filter((l) => l.is_deleted),
    };
  },

  async restoreSoftDeletedRecord(tableName: 'clients' | 'activities', id: string) {
    const actorId = getCurrentActorId();
    await crmService.restoreSoftDeletedRecord(actorId, tableName, id);
  },

  async logAdminExport(filename: string, _actorId?: string) {
    // The export is always attributed to the signed-in user.
    const actor = getCurrentActorId();
    await crmService.logAdminExport(actor, filename, 100);
  },

  calculateAwsPricing,
  calculateQuoteTotals,

  async getProducts(businessLine?: BusinessLine) {
    const actorId = getCurrentActorId();
    return crmService.listProducts(actorId, businessLine);
  },

  async createProduct(payload: Omit<ProductItem, 'id' | 'created_at' | 'updated_at'>) {
    const actorId = getCurrentActorId();
    return crmService.createProduct(actorId, payload);
  },

  async getPriceSettings() {
    const actorId = getCurrentActorId();
    return crmService.getPriceSettings(actorId);
  },

  async updatePriceSettings(payload: Partial<PriceSettings>) {
    const actorId = getCurrentActorId();
    return crmService.updatePriceSettings(actorId, payload);
  },

  async getQuotations(filters?: {
    clientId?: string;
    status?: QuotationStatus;
    businessLine?: BusinessLine;
  }) {
    const actorId = getCurrentActorId();
    return crmService.listQuotations(actorId, filters);
  },

  async listQuotations(filters?: {
    clientId?: string;
    status?: QuotationStatus;
    businessLine?: BusinessLine;
  }) {
    const actorId = getCurrentActorId();
    return crmService.listQuotations(actorId, filters);
  },

  async getQuotationById(id: string) {
    const actorId = getCurrentActorId();
    return crmService.getQuotationById(actorId, id);
  },

  async getQuotationByToken(token: string) {
    return crmService.getQuotationByToken(token);
  },

  async createQuotation(payload: Parameters<typeof crmService.createQuotation>[1]) {
    const actorId = getCurrentActorId();
    return crmService.createQuotation(actorId, payload);
  },

  async updateQuotationStatus(id: string, status: QuotationStatus, notes?: string) {
    const actorId = getCurrentActorId();
    return crmService.updateQuotationStatus(actorId, id, status, notes);
  },

  async approveQuotation(id: string, notes?: string) {
    const actorId = getCurrentActorId();
    return crmService.approveQuotation(actorId, id, notes);
  },

  async rejectQuotation(id: string, reason: string) {
    const actorId = getCurrentActorId();
    return crmService.rejectQuotation(actorId, id, reason);
  },

  async acceptQuotationByToken(
    token: string,
    payload: Parameters<typeof crmService.acceptQuotationByToken>[1]
  ) {
    return crmService.acceptQuotationByToken(token, payload);
  },

  async requestQuotationChangesByToken(token: string, reason: string) {
    return crmService.requestQuotationChangesByToken(token, reason);
  },

  async duplicateQuotationAsNewVersion(id: string) {
    const actorId = getCurrentActorId();
    return crmService.duplicateQuotationAsNewVersion(actorId, id);
  },

  // Leads Facade
  async getLeads(options?: { status?: LeadStatus; search?: string; ownerId?: string }) {
    await pullFromDevServerDb();
    const actorId = getCurrentActorId();
    return crmService.listLeads(actorId, { ...options, ownOnly: true });
  },

  async getLeadById(id: string) {
    const actorId = getCurrentActorId();
    return crmService.getLeadById(actorId, id);
  },

  async listLeadBoard(query: Parameters<typeof crmService.listLeadBoard>[1] = {}) {
    await pullFromDevServerDb();
    const actorId = getCurrentActorId();
    return crmService.listLeadBoard(actorId, query);
  },

  async createLead(payload: Parameters<typeof crmService.createLead>[1]) {
    const actorId = getCurrentActorId();
    return crmService.createLead(actorId, payload);
  },

  async importLeads(payload: Parameters<typeof crmService.importLeads>[1]) {
    const actorId = getCurrentActorId();
    return crmService.importLeads(actorId, payload);
  },

  async convertLead(
    leadId: string,
    options?: Parameters<typeof crmService.convertLeadToClient>[2]
  ) {
    const actorId = getCurrentActorId();
    const result = await crmService.convertLeadToClient(actorId, leadId, options);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('crm-data-updated'));
    return result;
  },

  async updateLead(leadId: string, patch: Partial<Lead>) {
    const actorId = getCurrentActorId();
    return crmService.updateLead(actorId, leadId, patch);
  },

  async transitionLeadStatus(leadId: string, to: LeadStatus) {
    const actorId = getCurrentActorId();
    const lead = await crmService.transitionLeadStatus(actorId, leadId, to);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('crm-data-updated'));
    return lead;
  },

  async denyLead(leadId: string, reason: string) {
    const actorId = getCurrentActorId();
    const lead = await crmService.denyLead(actorId, leadId, reason);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('crm-data-updated'));
    return lead;
  },

  async reopenLead(leadId: string, reason: string) {
    const actorId = getCurrentActorId();
    const lead = await crmService.reopenLead(actorId, leadId, reason);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('crm-data-updated'));
    return lead;
  },

  async getLeadForActor(id: string) {
    await pullFromDevServerDb();
    const actorId = getCurrentActorId();
    return crmService.getLeadForActor(actorId, id);
  },

  async listLeadFollowUps(leadId: string) {
    await pullFromDevServerDb();
    const actorId = getCurrentActorId();
    return crmService.listLeadFollowUps(actorId, leadId);
  },

  async completeLeadFollowUp(
    activityId: string,
    input: { outcome?: string; next?: { dueAt: string; type: ActivityType; notes: string } }
  ) {
    const actorId = getCurrentActorId();
    await crmService.completeLeadFollowUp(actorId, activityId, input);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('crm-data-updated'));
  },

  async listLeadNotes(leadId: string) {
    await pullFromDevServerDb();
    const actorId = getCurrentActorId();
    return crmService.listLeadNotes(actorId, leadId);
  },

  async listLeadActivities(leadId: string) {
    await pullFromDevServerDb();
    const actorId = getCurrentActorId();
    return crmService.listLeadActivities(actorId, leadId);
  },

  async addLeadNote(leadId: string, body: string) {
    const actorId = getCurrentActorId();
    const note = await crmService.addLeadNote(actorId, leadId, body);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('crm-data-updated'));
    return note;
  },

  async deleteLeadNote(noteId: string) {
    const actorId = getCurrentActorId();
    await crmService.deleteLeadNote(actorId, noteId);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('crm-data-updated'));
  },

  async deleteLead(leadId: string) {
    const actorId = getCurrentActorId();
    return crmService.softDeleteLead(actorId, leadId);
  },

  async checkDuplicateLead(params: { phone?: string; email?: string; pan?: string; excludeLeadId?: string }) {
    const actorId = getCurrentActorId();
    return crmService.checkDuplicateLead(actorId, params);
  },

  // Handoff Tasks Facade
  async getHandoffTasks(options?: {
    department?: HandoffDepartment;
    status?: HandoffStatus;
    clientId?: string;
  }) {
    const actorId = getCurrentActorId();
    return crmService.listHandoffTasks(actorId, options);
  },

  async getHandoffTaskById(id: string) {
    const actorId = getCurrentActorId();
    return crmService.getHandoffTaskById(actorId, id);
  },

  async assignHandoffTask(taskId: string, assigneeId: string | null) {
    const actorId = getCurrentActorId();
    return crmService.assignHandoffTask(actorId, taskId, assigneeId);
  },

  async createHandoffTask(payload: Parameters<typeof crmService.createHandoffTask>[1]) {
    const actorId = getCurrentActorId();
    return crmService.createHandoffTask(actorId, payload);
  },

  async updateHandoffTask(id: string, patch: Partial<HandoffTask>) {
    const actorId = getCurrentActorId();
    return crmService.updateHandoffTask(actorId, id, patch);
  },

  // Admin All-Department Live Progress Aggregator
  async getAllDepartmentsProgressOverview(): Promise<DepartmentProgressSummary[]> {
    const actorId = getCurrentActorId();
    const profiles = await crmService.listProfiles(actorId).catch(() => []);
    const db = loadLocalDb();
    const actor = profiles.find((p) => p.id === actorId) ?? null;

    const [
      blogs,
      careers,
      apps,
      partnerProfiles,
      partnerLogos,
      tickets,
      inquiries,
      consultations,
      productQueries,
    ] = await Promise.all([
      cmsService.listBlogs(actor).catch(() => []),
      cmsService.listCareers(actor).catch(() => []),
      cmsService.listCareerApplications(undefined, actor).catch(() => []),
      cmsService.listPartnerProfiles(actor).catch(() => []),
      cmsService.listPartnerLogos(actor).catch(() => []),
      cmsService.listSupportTickets(actor).catch(() => []),
      cmsService.listInquiries(actor).catch(() => []),
      cmsService.listConsultations(actor).catch(() => []),
      cmsService.listProductQueries(actor).catch(() => []),
    ]);

    const activeClients = db.clients.filter((c) => !c.is_deleted);
    const leads = db.leads.filter((l) => !l.is_deleted);
    const handoffs = db.handoffTasks || [];
    const curMonthPrefix = getKathmanduDateString().slice(0, 7);
    const monthTargets = db.targets.filter((t) => t.period_month.startsWith(curMonthPrefix));
    const allBills = partnerProfiles.flatMap((p) => p.partner_billing || []);

    const operationalDepts = DEPARTMENTS.filter(
      (d): d is { code: Exclude<DepartmentCode, 'admin'>; name: string; homePath: string } =>
        d.code !== 'admin'
    );

    return operationalDepts.map((dept) => {
      const deptProfiles = profiles.filter(
        (p) => normalizeDepartmentCode(p.department_code ?? p.role) === dept.code
      );
      const activeProfiles = deptProfiles.filter((p) => p.status === 'active');
      const teamLead =
        activeProfiles.find((p) => resolveOrgRole(p) === 'team_lead') ?? null;

      if (dept.code === 'sales') {
        const wonValue = activeClients.reduce(
          (sum, c) => sum + (Number(c.onboarded_value_npr) || 0),
          0
        );
        const totalTarget = monthTargets.reduce((sum, t) => sum + (t.revenue_target_npr || 0), 0);
        const pct =
          totalTarget > 0
            ? Math.min(100, Math.round((wonValue / totalTarget) * 100))
            : partnerProfiles.length > 0
              ? Math.min(
                  100,
                  Math.round(
                    (partnerProfiles.filter((p) => p.agreement_status === 'approved').length /
                      partnerProfiles.length) *
                      100
                  )
                )
              : 0;
        return {
          code: dept.code,
          name: dept.name,
          homePath: dept.homePath,
          teamLead,
          activeCount: activeProfiles.length,
          totalCount: deptProfiles.length,
          headlineMetricLabel: 'Partners & Pipeline',
          headlineMetricValue: `${partnerProfiles.length} partners · ${activeClients.length} clients`,
          secondaryMetricText: `${leads.length} leads · NPR ${wonValue.toLocaleString()} onboarded`,
          progressPct: pct,
        };
      }

      if (dept.code === 'marketing') {
        const published = blogs.filter((b) => b.status === 'published').length;
        const pct = blogs.length > 0 ? Math.round((published / blogs.length) * 100) : 0;
        return {
          code: dept.code,
          name: dept.name,
          homePath: dept.homePath,
          teamLead,
          activeCount: activeProfiles.length,
          totalCount: deptProfiles.length,
          headlineMetricLabel: 'Published Blogs',
          headlineMetricValue: `${published}/${blogs.length} blogs`,
          secondaryMetricText: `${careers.filter((c) => c.is_active).length} active roles · ${partnerLogos.length} partner logos`,
          progressPct: pct,
        };
      }

      if (dept.code === 'hr') {
        const reviewed = apps.filter((a) => a.status && a.status !== 'New').length;
        const pct = apps.length > 0 ? Math.round((reviewed / apps.length) * 100) : 0;
        const pendingEmail = db.emailProvisioningRequests.filter((r) => r.status === 'pending').length;
        return {
          code: dept.code,
          name: dept.name,
          homePath: dept.homePath,
          teamLead,
          activeCount: activeProfiles.length,
          totalCount: deptProfiles.length,
          headlineMetricLabel: 'Applications Screened',
          headlineMetricValue: `${reviewed}/${apps.length} reviewed`,
          secondaryMetricText: `${careers.filter((c) => c.is_active).length} open roles · ${pendingEmail} email reqs`,
          progressPct: pct,
        };
      }

      if (dept.code === 'finance') {
        const paidBills = allBills.filter((b) => b.payment_status === 'paid').length;
        const finHandoffs = handoffs.filter((h) => h.department === 'accounts');
        const pct = allBills.length > 0 ? Math.round((paidBills / allBills.length) * 100) : 0;
        return {
          code: dept.code,
          name: dept.name,
          homePath: dept.homePath,
          teamLead,
          activeCount: activeProfiles.length,
          totalCount: deptProfiles.length,
          headlineMetricLabel: 'Partner Bills Paid',
          headlineMetricValue: `${paidBills}/${allBills.length} bills`,
          secondaryMetricText: `${finHandoffs.filter((h) => h.status !== 'completed').length} pending billing handoffs`,
          progressPct: pct,
        };
      }

      // Support
      const resolvedTickets = tickets.filter(
        (t) => t.status === 'resolved' || t.status === 'closed'
      ).length;
      const pct = tickets.length > 0 ? Math.round((resolvedTickets / tickets.length) * 100) : 0;
      const escalated = tickets.filter((t) => t.status === 'escalated').length;
      return {
        code: dept.code,
        name: dept.name,
        homePath: dept.homePath,
        teamLead,
        activeCount: activeProfiles.length,
        totalCount: deptProfiles.length,
        headlineMetricLabel: 'Tickets Resolved',
        headlineMetricValue: `${resolvedTickets}/${tickets.length} resolved`,
        secondaryMetricText: `${escalated} escalated · ${inquiries.length} inq · ${consultations.length} cons · ${productQueries.length} queries`,
        progressPct: pct,
      };
    });
  },

  // Shared Workspace Leave & Internal Request Queues
  async getWorkspaceLeaveRequests(options?: {
    userId?: string;
    departmentCode?: DepartmentCode;
  }): Promise<WorkspaceLeaveRequest[]> {
    await syncFromDevServerDb();
    const db = loadLocalDb();
    const actor = requireActiveActor(db, getCurrentActorId());
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const scopedIds = getScopedUserIdsForActor(db, actor);
    const actorPerms = resolvePermissions(actor);
    const canViewHrQueue = actorPerms.has(PERMISSIONS.LEAVE_APPROVE);

    let list = [...(db.workspaceLeaveRequests ?? [])];
    if (options?.userId) {
      if (orgRole === 'employee' && options.userId !== actor.id && !canViewHrQueue) {
        throw new Error('FORBIDDEN: Employees can only view their own leave requests.');
      }
      if (orgRole === 'team_lead' && actorDept !== 'hr' && scopedIds && !scopedIds.has(options.userId)) {
        throw new Error('FORBIDDEN: You can only view leave requests within your department.');
      }
      list = list.filter((item) => item.userId === options.userId);
    } else if (orgRole === 'employee' && !canViewHrQueue) {
      list = list.filter((item) => item.userId === actor.id);
    } else if (orgRole === 'team_lead' && actorDept !== 'hr') {
      list = list.filter((item) => {
        if (scopedIds && item.userId && scopedIds.has(item.userId)) return true;
        return normalizeDepartmentCode(item.dept) === actorDept;
      });
    }

    if (options?.departmentCode && orgRole === 'admin') {
      list = list.filter((item) => normalizeDepartmentCode(item.dept) === options.departmentCode);
    }
    return list
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((item) => structuredClone(item));
  },

  async createWorkspaceLeaveRequest(input: {
    startDate: string;
    endDate: string;
    days?: number;
    reason: string;
    type?: string;
  }): Promise<WorkspaceLeaveRequest> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, getCurrentActorId());
    assertActorHasPermission(actor, PERMISSIONS.LEAVE_APPLY, {
      message: 'FORBIDDEN: You do not have permission to apply for leave.',
    });
    const reason = input.reason.trim();
    if (reason.length < 3) {
      throw new Error('Please enter a leave reason (at least 3 characters).');
    }
    const startMs = new Date(input.startDate).getTime();
    const endMs = new Date(input.endDate).getTime();
    const days =
      typeof input.days === 'number' && Number.isInteger(input.days) && input.days >= 1
        ? input.days
        : Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs
          ? Math.round((endMs - startMs) / 86400000) + 1
          : 1;
    const nowIso = new Date().toISOString();
    const deptCode = normalizeDepartmentCode(actor.department_code ?? actor.role);

    const entry: WorkspaceLeaveRequest = {
      id: uid('wleave'),
      userId: actor.id,
      employee: actor.full_name || actor.email,
      dept: departmentDisplayName(deptCode),
      deptCode,
      type: input.type?.trim() || 'Annual Leave',
      dates: input.startDate === input.endDate ? input.startDate : `${input.startDate} – ${input.endDate}`,
      startDate: input.startDate,
      endDate: input.endDate,
      days,
      reason,
      status: 'pending' as LeaveRequestStatus,
      createdAt: nowIso,
      decidedBy: null,
      decidedAt: null,
    };

    db.workspaceLeaveRequests = db.workspaceLeaveRequests ?? [];
    db.workspaceLeaveRequests.unshift(entry);
    saveLocalDb(db);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
    return structuredClone(entry);
  },

  async decideWorkspaceLeaveRequest(
    requestId: string,
    status: 'approved' | 'rejected'
  ): Promise<WorkspaceLeaveRequest> {
    const db = loadLocalDb();
    const actor = requireLeaveApproverActor(db, getCurrentActorId());
    const orgRole = resolveOrgRole(actor);
    db.workspaceLeaveRequests = db.workspaceLeaveRequests ?? [];
    const target = db.workspaceLeaveRequests.find((item) => item.id === requestId);
    if (!target) {
      throw new Error('Leave request not found.');
    }
    if (target.userId === actor.id && orgRole !== 'admin') {
      throw new Error('FORBIDDEN: Self-approval is not allowed for your own leave request.');
    }

    const nowIso = new Date().toISOString();
    target.status = status;
    target.decidedBy = actor.id;
    target.decidedAt = nowIso;
    saveLocalDb(db);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
    return structuredClone(target);
  },

  async getWorkspaceInternalRequests(options?: {
    userId?: string;
    departmentCode?: DepartmentCode;
  }): Promise<WorkspaceInternalRequest[]> {
    await syncFromDevServerDb();
    const db = loadLocalDb();
    const actor = requireActiveActor(db, getCurrentActorId());
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const scopedIds = getScopedUserIdsForActor(db, actor);

    let list = [...(db.workspaceInternalRequests ?? [])];
    if (options?.userId) {
      if (orgRole === 'employee' && options.userId !== actor.id) {
        throw new Error('FORBIDDEN: Employees can only view their own internal requests.');
      }
      if (orgRole === 'team_lead' && scopedIds && !scopedIds.has(options.userId)) {
        throw new Error('FORBIDDEN: You can only view internal requests within your department.');
      }
      list = list.filter((item) => item.userId === options.userId);
    } else if (orgRole === 'employee') {
      list = list.filter((item) => item.userId === actor.id);
    } else if (orgRole === 'team_lead') {
      list = list.filter((item) => {
        if (scopedIds && item.userId && scopedIds.has(item.userId)) return true;
        return normalizeDepartmentCode(item.dept) === actorDept;
      });
    }

    if (options?.departmentCode && orgRole === 'admin') {
      list = list.filter((item) => normalizeDepartmentCode(item.dept) === options.departmentCode);
    }
    return list
      .sort((a, b) => b.created.localeCompare(a.created))
      .map((item) => structuredClone(item));
  },

  async createWorkspaceInternalRequest(input: {
    subject: string;
    type?: InternalRequestType;
  }): Promise<WorkspaceInternalRequest> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, getCurrentActorId());
    const subject = input.subject.trim();
    if (subject.length < 3) {
      throw new Error('Please enter request details (at least 3 characters).');
    }
    const nowIso = new Date().toISOString();
    const deptCode = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const entry: WorkspaceInternalRequest = {
      id: uid('wreq'),
      userId: actor.id,
      employee: actor.full_name || actor.email,
      dept: departmentDisplayName(deptCode),
      deptCode,
      type: input.type || 'other',
      subject,
      status: 'open',
      created: nowIso.slice(0, 10),
      handledBy: null,
      updatedAt: nowIso,
    };
    db.workspaceInternalRequests = db.workspaceInternalRequests ?? [];
    db.workspaceInternalRequests.unshift(entry);
    saveLocalDb(db);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
    return structuredClone(entry);
  },

  async updateWorkspaceInternalRequestStatus(
    requestId: string,
    status: InternalRequestStatus
  ): Promise<WorkspaceInternalRequest> {
    const db = loadLocalDb();
    const actor = requireAdminOrTeamLeadActor(db, getCurrentActorId());
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    db.workspaceInternalRequests = db.workspaceInternalRequests ?? [];
    const target = db.workspaceInternalRequests.find((item) => item.id === requestId);
    if (!target) {
      throw new Error('Internal request not found.');
    }
    if (target.userId === actor.id && orgRole !== 'admin') {
      throw new Error('FORBIDDEN: Self-approval is not allowed for your own internal request.');
    }
    if (orgRole === 'team_lead') {
      const targetUser = db.profiles.find((p) => p.id === target.userId);
      const targetDept = targetUser
        ? normalizeDepartmentCode(targetUser.department_code ?? targetUser.role)
        : normalizeDepartmentCode(target.dept);
      if (targetDept !== actorDept) {
        throw new Error('FORBIDDEN: Team Leads can only handle requests within their own department.');
      }
    }
    target.status = status;
    target.handledBy = actor.id;
    target.updatedAt = new Date().toISOString();
    saveLocalDb(db);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
    return structuredClone(target);
  },

  async getMyTargetProgress(
    year?: number,
    month?: number
  ): Promise<MyTargetProgress> {
    await syncFromDevServerDb();
    const db = loadLocalDb();
    const actor = requireActiveActor(db, getCurrentActorId());
    const nowKey = toKathmanduDateKey(new Date().toISOString());
    const targetYear = year ?? Number(nowKey.slice(0, 4));
    const targetMonth = month ?? Number(nowKey.slice(5, 7));
    const periodMonth = `${targetYear}-${String(targetMonth).padStart(2, '0')}`;
    const deptCode = normalizeDepartmentCode(actor.department_code ?? actor.role);

    if (deptCode === 'sales') {
      const summary = await this.getSalesPerformanceSummary(targetYear, targetMonth);
      const mine = summary.find((row) => row.userId === actor.id);
      const clientTarget = mine?.clientTarget ?? 0;
      const clientsAchieved = mine?.monthOnboardedClientsCount ?? 0;
      const earningTargetNpr = mine?.earningTargetNpr ?? 0;
      const earningAchievedNpr = mine?.monthConfirmedEarningNpr ?? 0;
      const simulatedEarningNpr = mine?.totalSimulatedEarningNpr ?? 0;
      const hasTarget = clientTarget > 0 || earningTargetNpr > 0;
      const targetMet =
        hasTarget &&
        (clientTarget <= 0 || clientsAchieved >= clientTarget) &&
        (earningTargetNpr <= 0 || earningAchievedNpr >= earningTargetNpr);
      return {
        periodMonth,
        hasTarget,
        targetMet,
        clientTarget,
        clientsAchieved,
        earningTargetNpr,
        earningAchievedNpr,
        simulatedEarningNpr,
        departmentCode: deptCode,
      };
    }

    const monthlyEmployeeTargets = (db.employeeTargets ?? []).filter(
      (t) =>
        t.user_id === actor.id &&
        t.period_type === 'month' &&
        t.period_start.startsWith(periodMonth) &&
        t.status === 'active'
    );
    const hasTarget = monthlyEmployeeTargets.length > 0;
    const targetMet = false;

    return {
      periodMonth,
      hasTarget,
      targetMet,
      clientTarget: 0,
      clientsAchieved: 0,
      earningTargetNpr: 0,
      earningAchievedNpr: 0,
      simulatedEarningNpr: 0,
      departmentCode: deptCode,
    };
  },

  async listIncentiveRequests(): Promise<IncentiveRequest[]> {
    if (isSupabaseConfigured && supabase) {
      // Row level security returns only the requests this person may see.
      const { data, error } = await supabase
        .from('incentive_requests')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return (data ?? []).map(toIncentiveRequest);
    }

    await syncFromDevServerDb();
    const db = loadLocalDb();
    const actor = requireActiveActor(db, getCurrentActorId());
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    const actorPerms = resolvePermissions(actor);
    const isHrPayrollReviewer =
      actorDept === 'hr' ||
      actorPerms.has(PERMISSIONS.PAYROLL_RUN) ||
      actorPerms.has(PERMISSIONS.PAYROLL_APPROVE) ||
      actorPerms.has(PERMISSIONS.SALARY_MANAGE);

    const list = [...(db.incentiveRequests ?? [])].filter((item) => {
      if (orgRole === 'admin') return true;
      if (item.userId === actor.id) return true;
      if (isHrPayrollReviewer) {
        return (
          item.status === 'forwarded_to_hr' ||
          item.status === 'approved' ||
          (item.status === 'rejected' && Boolean(item.hrReviewedAt)) ||
          item.deptCode === actorDept
        );
      }
      if (orgRole === 'team_lead') {
        return item.deptCode === actorDept;
      }
      return false;
    });

    return list
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((item) => structuredClone(item));
  },

  async createIncentiveRequest(input: {
    periodMonth?: string;
    requestedAmountNpr?: number | null;
    note?: string;
  } = {}): Promise<IncentiveRequest> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, getCurrentActorId());
    const nowKey = toKathmanduDateKey(new Date().toISOString());
    const targetPeriod = input.periodMonth || nowKey.slice(0, 7);
    const [yrStr, moStr] = targetPeriod.split('-');
    const progress = await this.getMyTargetProgress(Number(yrStr), Number(moStr));

    if (!progress.targetMet) {
      throw new Error(
        'TARGET_NOT_MET: You can only request an incentive after your monthly target is met.'
      );
    }

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('crm_request_incentive', {
        p_period_month: progress.periodMonth,
        p_amount: input.requestedAmountNpr ?? null,
        p_note: input.note ?? '',
        p_target: {
          clientTarget: progress.clientTarget,
          clientsAchieved: progress.clientsAchieved,
          earningTargetNpr: progress.earningTargetNpr,
          earningAchievedNpr: progress.earningAchievedNpr,
          targetMet: progress.targetMet,
        },
      });
      if (error) throw new Error(error.message);
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
      return toIncentiveRequest(data as Record<string, unknown>);
    }

    db.incentiveRequests = db.incentiveRequests ?? [];
    const duplicate = db.incentiveRequests.find(
      (r) =>
        r.userId === actor.id &&
        r.periodMonth === progress.periodMonth &&
        r.status !== 'rejected'
    );
    if (duplicate) {
      throw new Error(
        `An incentive request for ${progress.periodMonth} is already ${duplicate.status.replace(/_/g, ' ')}.`
      );
    }

    const amount =
      input.requestedAmountNpr !== undefined &&
      input.requestedAmountNpr !== null &&
      Number.isFinite(Number(input.requestedAmountNpr)) &&
      Number(input.requestedAmountNpr) > 0
        ? Math.round(Number(input.requestedAmountNpr))
        : null;

    const nowIso = new Date().toISOString();
    const entry: IncentiveRequest = {
      id: uid('inc'),
      userId: actor.id,
      employeeName: actor.full_name || actor.fullName || actor.email,
      employeeEmail: actor.email,
      deptCode: progress.departmentCode,
      periodMonth: progress.periodMonth,
      requestedAmountNpr: amount,
      note: (input.note || '').trim(),
      targetSnapshot: {
        clientTarget: progress.clientTarget,
        clientsAchieved: progress.clientsAchieved,
        earningTargetNpr: progress.earningTargetNpr,
        earningAchievedNpr: progress.earningAchievedNpr,
        targetMet: progress.targetMet,
      },
      status: 'pending_team_lead',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    db.incentiveRequests.unshift(entry);
    saveLocalDb(db);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
    return structuredClone(entry);
  },

  async reviewIncentiveRequest(
    requestId: string,
    input: {
      action: 'forward_to_hr' | 'approve' | 'reject';
      note?: string;
    }
  ): Promise<IncentiveRequest> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('crm_review_incentive', {
        p_id: requestId,
        p_action: input.action,
        p_note: input.note ?? '',
      });
      if (error) throw new Error(error.message);
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
      return toIncentiveRequest(data as Record<string, unknown>);
    }

    const db = loadLocalDb();
    const actor = requireActiveActor(db, getCurrentActorId());
    const orgRole = resolveOrgRole(actor);
    const actorDept = normalizeDepartmentCode(actor.department_code ?? actor.role);
    // Finance pays incentives but does not approve them.
    const isHrApprover = orgRole === 'admin' || (actorDept === 'hr' && orgRole === 'team_lead');

    db.incentiveRequests = db.incentiveRequests ?? [];
    const target = db.incentiveRequests.find((item) => item.id === requestId);
    if (!target) {
      throw new Error('Incentive request not found.');
    }

    if (target.userId === actor.id && orgRole !== 'admin') {
      throw new Error('FORBIDDEN: Self-approval is not allowed for your own incentive request.');
    }

    const nowIso = new Date().toISOString();
    const reviewerName = actor.full_name || actor.fullName || actor.email;
    const note = (input.note || '').trim() || null;

    if (input.action === 'forward_to_hr') {
      if (orgRole !== 'admin' && (orgRole !== 'team_lead' || target.deptCode !== actorDept)) {
        throw new Error(
          'FORBIDDEN: Only the department Team Lead can verify and forward this incentive request.'
        );
      }
      if (target.status !== 'pending_team_lead') {
        throw new Error('Only requests pending Team Lead review can be forwarded to HR.');
      }
      target.status = 'forwarded_to_hr';
      target.teamLeadReviewedBy = actor.id;
      target.teamLeadReviewedByName = reviewerName;
      target.teamLeadReviewedAt = nowIso;
      target.teamLeadNote = note;
      target.updatedAt = nowIso;
    } else if (input.action === 'approve') {
      if (!isHrApprover) {
        throw new Error('FORBIDDEN: Only the HR Team Lead or Admin can approve forwarded incentive requests.');
      }
      if (target.status !== 'forwarded_to_hr') {
        throw new Error('This incentive request must be verified and forwarded by a Team Lead first.');
      }
      target.status = 'approved';
      target.hrReviewedBy = actor.id;
      target.hrReviewedByName = reviewerName;
      target.hrReviewedAt = nowIso;
      target.hrNote = note;
      target.updatedAt = nowIso;
    } else if (input.action === 'reject') {
      if (target.status === 'pending_team_lead') {
        if (orgRole !== 'admin' && (orgRole !== 'team_lead' || target.deptCode !== actorDept)) {
          throw new Error('FORBIDDEN: Only the department Team Lead can reject this request.');
        }
        target.teamLeadReviewedBy = actor.id;
        target.teamLeadReviewedByName = reviewerName;
        target.teamLeadReviewedAt = nowIso;
        target.teamLeadNote = note;
      } else if (target.status === 'forwarded_to_hr') {
        if (!isHrApprover) {
          throw new Error('FORBIDDEN: Only the HR Team Lead or Admin can reject a forwarded request.');
        }
        target.hrReviewedBy = actor.id;
        target.hrReviewedByName = reviewerName;
        target.hrReviewedAt = nowIso;
        target.hrNote = note;
      } else {
        throw new Error('This incentive request has already been decided.');
      }
      target.status = 'rejected';
      target.rejectionReason = note || 'Rejected';
      target.updatedAt = nowIso;
    }

    saveLocalDb(db);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
    return structuredClone(target);
  },
};

for (const name of OWNER_CHECKED_WRITES) {
  const write = crmStore[name] as (...args: unknown[]) => Promise<unknown>;
  (crmStore as Record<string, unknown>)[name] = async (...args: unknown[]) => {
    await pullFromDevServerDb(true);
    return write.apply(crmStore, args);
  };
}

if (remoteStore) {
  // Sign-in runs before there is a database session.
  connectService(crmService, remoteStore, ['authenticateGoogleUser']);
  connectService(crmStore, remoteStore);
}
