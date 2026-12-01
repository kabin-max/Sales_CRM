import { supabase, isSupabaseConfigured } from './supabase';
import { createInitialSeedState, DEMO_USERS, type CrmDatabaseState } from './seedData';
import { clearPrivateEmployeeFileVault } from './employeeProfileService';
import { getKathmanduDateString, normalizeEmail, normalizePhone } from './formatters';
import {
  STAGE_MAP,
  type Activity,
  type ActivityType,
  type AuditAction,
  type AuditLog,
  type BusinessLine,
  type CalendarEventStatus,
  type CalendarScheduleEvent,
  type Client,
  type CrmSettings,
  type CurrencyCode,
  type DailyProgressLog,
  type Deal,
  type DealStage,
  type DealStageHistory,
  type DuplicateCheckResult,
  type HandoffDepartment,
  type HandoffStatus,
  type HandoffTask,
  type HandoffTaskType,
  type Lead,
  type LeadInterest,
  type LeadSource,
  type LeadStatus,
  type OwnershipTransfer,
  type PriceSettings,
  type ProductItem,
  type Profile,
  type Quotation,
  type QuotationApprovalStatus,
  type QuotationItem,
  type QuotationStatus,
  type QuoteEvent,
  type SalesPersonPerformance,
  type SalesTarget,
  type UserInvitation,
  type UserRole,
} from '@/types/crm';

const STORAGE_KEY = 'digo_sales_crm_db_v4_dummy';

let memoryFallbackState: CrmDatabaseState | null = null;

function uid(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function loadLocalDb(): CrmDatabaseState {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as CrmDatabaseState;
        // Merge in any missing collections if storage is from an older schema version
        const fresh = createInitialSeedState();
        if (!parsed.products || parsed.products.length === 0) parsed.products = fresh.products;
        if (!parsed.priceSettings) parsed.priceSettings = fresh.priceSettings;
        if (!parsed.quotations || parsed.quotations.length === 0) parsed.quotations = fresh.quotations;
        if (!parsed.quotationItems || parsed.quotationItems.length === 0) parsed.quotationItems = fresh.quotationItems;
        if (!parsed.quoteEvents || parsed.quoteEvents.length === 0) parsed.quoteEvents = fresh.quoteEvents;
        if (!parsed.leads || parsed.leads.length === 0) parsed.leads = fresh.leads;
        if (!parsed.handoffTasks || parsed.handoffTasks.length === 0) parsed.handoffTasks = fresh.handoffTasks;
        if (!parsed.clients || parsed.clients.length === 0) parsed.clients = fresh.clients;
        if (!parsed.deals || parsed.deals.length === 0) parsed.deals = fresh.deals;
        if (!parsed.activities || parsed.activities.length === 0) parsed.activities = fresh.activities;
        if (!parsed.profiles || parsed.profiles.length === 0) {
          parsed.profiles = fresh.profiles;
        } else {
          const existingIds = new Set(parsed.profiles.map((p) => p.id));
          for (const fp of fresh.profiles) {
            if (!existingIds.has(fp.id)) {
              parsed.profiles.push(fp);
            }
          }
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
        }
        if (!parsed.dailyLogs || parsed.dailyLogs.length === 0) parsed.dailyLogs = fresh.dailyLogs;
        if (!parsed.targets || parsed.targets.length === 0) {
          parsed.targets = fresh.targets;
        } else {
          parsed.targets.forEach((t) => {
            if (t.clients_target === undefined) {
              t.clients_target = (t.deals_won_target || 3) + 2;
            }
          });
        }
        if (!parsed.employeeDocuments) parsed.employeeDocuments = [];
        if (!parsed.employeeContracts) parsed.employeeContracts = [];
        if (!parsed.employeeTargets) parsed.employeeTargets = [];
        if (!parsed.leaveTypes || parsed.leaveTypes.length === 0) parsed.leaveTypes = fresh.leaveTypes;
        if (!parsed.leaveBalances) parsed.leaveBalances = [];
        if (!parsed.leaveRequests) parsed.leaveRequests = [];
        return parsed;
      }
      const seeded = createInitialSeedState();
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
      return seeded;
    }
  } catch {
    // Fallback to in-memory state when localStorage is unavailable
  }
  if (!memoryFallbackState) {
    memoryFallbackState = createInitialSeedState();
  }
  return structuredClone(memoryFallbackState);
}

export function saveLocalDb(state: CrmDatabaseState): void {
  memoryFallbackState = structuredClone(state);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore storage quota errors in restricted environments
  }
}

export function resetLocalDbToSeed(emptyForBootstrapTest = false): CrmDatabaseState {
  clearPrivateEmployeeFileVault();
  const fresh = createInitialSeedState();
  if (emptyForBootstrapTest) {
    fresh.profiles = [];
    fresh.invitations = [];
    fresh.clients = [];
    fresh.deals = [];
    fresh.stageHistory = [];
    fresh.activities = [];
    fresh.dailyLogs = [];
    fresh.targets = [];
    fresh.transfers = [];
    fresh.auditLogs = [];
    fresh.products = [];
    fresh.quotations = [];
    fresh.quotationItems = [];
    fresh.quoteEvents = [];
    fresh.leads = [];
    fresh.handoffTasks = [];
    fresh.employeeDocuments = [];
    fresh.employeeContracts = [];
    fresh.employeeTargets = [];
    fresh.leaveBalances = [];
    fresh.leaveRequests = [];
  }
  saveLocalDb(fresh);
  return fresh;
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
  if (actor.role !== 'admin') {
    throw new Error('FORBIDDEN: Administrator permission is required for this action.');
  }
  return actor;
}

function appendAudit(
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

function addDaysDateString(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return getKathmanduDateString(d);
}

function generateFiscalQuoteNumber(db: CrmDatabaseState): string {
  const bsYear = 2083;
  const prefix = `DS-QT-${bsYear}-`;
  const existingForYear = db.quotations.filter((q) => q.number && q.number.startsWith(prefix));
  const nextSeq = existingForYear.length + 1;
  return `${prefix}${String(nextSeq).padStart(3, '0')}`;
}

function ensureHandoffTasksForDeal(db: CrmDatabaseState, deal: Deal, actorId: string): void {
  db.handoffTasks = db.handoffTasks || [];
  const existingOps = db.handoffTasks.find((t) => t.deal_id === deal.id && t.department === 'ops');
  const existingAccounts = db.handoffTasks.find((t) => t.deal_id === deal.id && t.department === 'accounts');
  const client = db.clients.find((c) => c.id === deal.client_id);
  const nowIso = new Date().toISOString();
  const d = new Date();
  d.setDate(d.getDate() + 3);
  const dueDate = getKathmanduDateString(d);

  const titleLower = deal.title.toLowerCase();
  let businessLine: 'Digo Solution' | 'Digo Academy' | 'HulakZen' = 'Digo Solution';
  let opsTaskType: HandoffTaskType = 'aws_account_setup';
  let opsTitle = `AWS Organization & Root Account Setup - ${deal.title}`;
  let opsDesc = `Provision AWS member account under Digo Master Reseller Payer. Configure AWS IAM Identity Center and architecture review.`;

  if (titleLower.includes('training') || titleLower.includes('cohort') || titleLower.includes('academy')) {
    businessLine = 'Digo Academy';
    opsTaskType = 'cohort_enrollment';
    opsTitle = `Student Cohort Enrollment - ${deal.title}`;
    opsDesc = `Enroll cohort members into AWS certification training batch, grant portal credentials and syllabus.`;
  } else if (titleLower.includes('devops') || titleLower.includes('migration') || titleLower.includes('consolidation')) {
    businessLine = 'Digo Solution';
    opsTaskType = 'project_kickoff';
    opsTitle = `DevOps & Migration Technical Kickoff - ${deal.title}`;
    opsDesc = `Hold engineering kickoff meeting with client team, review Terraform architecture and milestone schedule.`;
  } else if (titleLower.includes('hulakzen') || titleLower.includes('whatsapp') || titleLower.includes('sms')) {
    businessLine = 'HulakZen';
    opsTaskType = 'project_kickoff';
    opsTitle = `HulakZen SaaS & Cloud API Provisioning - ${deal.title}`;
    opsDesc = `Provision HulakZen SaaS tenant, configure WhatsApp Business Cloud API webhooks and delivery credits.`;
  }

  const opsUser = db.profiles.find((p) => p.role === 'ops') || db.profiles[0];
  const accountsUser = db.profiles.find((p) => p.role === 'accounts') || db.profiles[0];

  if (!existingOps) {
    db.handoffTasks.unshift({
      id: uid('ht'),
      deal_id: deal.id,
      deal_title: deal.title,
      client_id: deal.client_id,
      client_name: client?.contact_name || 'Client Contact',
      company_name: client?.company_name || 'Client Company',
      deal_value_npr: deal.deal_value_npr,
      business_line: businessLine,
      department: 'ops',
      task_type: opsTaskType,
      title: opsTitle,
      description: opsDesc,
      status: 'pending',
      assigned_to: opsUser?.id || null,
      assigned_name: opsUser?.full_name || 'Ops Team',
      due_date: dueDate,
      notes: 'Auto-generated upon Deal Won state transition.',
      created_at: nowIso,
      updated_at: nowIso,
    });
  }

  if (!existingAccounts) {
    const vatAmount = Math.round(deal.deal_value_npr * 0.13 * 100) / 100;
    const totalWithVat = Math.round((deal.deal_value_npr + vatAmount) * 100) / 100;
    const estTds = Math.round(deal.deal_value_npr * 0.015 * 100) / 100;

    db.handoffTasks.unshift({
      id: uid('ht'),
      deal_id: deal.id,
      deal_title: deal.title,
      client_id: deal.client_id,
      client_name: client?.contact_name || 'Client Contact',
      company_name: client?.company_name || 'Client Company',
      deal_value_npr: deal.deal_value_npr,
      business_line: businessLine,
      department: 'accounts',
      task_type: 'invoice_issuance',
      title: `Issue 13% VAT Tax Invoice & TDS Notice - ${deal.title}`,
      description: `Generate IRD tax invoice for NPR ${deal.deal_value_npr.toLocaleString()} + 13% VAT (Total NPR ${totalWithVat.toLocaleString()}). Request 1.5% TDS deposit slip (approx NPR ${estTds.toLocaleString()}).`,
      status: 'pending',
      assigned_to: accountsUser?.id || null,
      assigned_name: accountsUser?.full_name || 'Accounts Team',
      due_date: dueDate,
      invoice_amount_npr: totalWithVat,
      tds_amount_npr: estTds,
      payment_status: 'unbilled',
      notes: 'Auto-generated upon Deal Won state transition.',
      created_at: nowIso,
      updated_at: nowIso,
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
  const m = (options?.customMarginPct !== undefined ? options.customMarginPct : settings.minimum_margin_pct) / 100;
  const discountPct = options?.discountPct || 0;
  const nrbRate = options?.customNrbRate || settings.nrb_selling_rate || 136.5;

  // Cost in USD: AWS list price * (1 - d) * (1 + r)
  // For $1000 list: 1000 * (1 - 0.08) * (1 + 0.15) = $1,058
  const costUsd = Number((awsListPriceUsd * (1 - d) * (1 + r)).toFixed(2));

  // Floor in USD: Cost * (1 + minimum_margin_pct)
  const floorPriceUsd = Number((costUsd * (1 + settings.minimum_margin_pct / 100)).toFixed(2));

  // Base selling price in USD: Cost * (1 + m)
  // For $1000 list with m=10%: 1058 * 1.10 = $1,163.80
  const basePriceUsd = Number((costUsd * (1 + m)).toFixed(2));
  const priceUsd = Number((basePriceUsd * (1 - discountPct / 100)).toFixed(2));

  const costNpr = Math.round(costUsd * nrbRate);
  const floorPriceNpr = Math.round(floorPriceUsd * nrbRate);
  const sellingPriceNpr = Math.round(basePriceUsd * nrbRate);
  const subtotalNpr = Math.round(priceUsd * nrbRate);
  const vatNpr = Math.round(subtotalNpr * 0.13);
  const totalNpr = subtotalNpr + vatNpr;
  const marginNpr = subtotalNpr - costNpr;

  // Floor check: Quoting at list price ($1000) when cost is $1058 is below floor ($1163.80)
  const isBelowFloor = priceUsd < floorPriceUsd;

  return {
    awsListPriceUsd,
    distributorDiscountPct: settings.distributor_discount_pct,
    remittanceFxPct: settings.remittance_fx_pct,
    marginPct: options?.customMarginPct !== undefined ? options.customMarginPct : settings.minimum_margin_pct,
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
  const discountedVatSubtotal = Math.max(0, vatSubtotal - Math.round(vatSubtotal * (effectiveDiscountPct / 100)));
  const vatAmount = Math.round(discountedVatSubtotal * 0.13);
  const total = discountedSubtotal + vatAmount;

  const margin = discountedSubtotal - totalCost;
  const marginPct = discountedSubtotal > 0 ? Number(((margin / discountedSubtotal) * 100).toFixed(2)) : 0;

  const isBelowFloor = anyItemBelowFloor || (totalCost > 0 && margin < Math.round(totalCost * (settings.minimum_margin_pct / 100)));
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

export const crmService = {
  // 1. Auth & Invite-Only Onboarding Bootstrap
  async authenticateGoogleUser(email: string, fullName?: string, avatarUrl?: string): Promise<Profile> {
    const normEmail = normalizeEmail(email);
    if (!normEmail) {
      throw new Error('A valid Google email address is required.');
    }

    if (isSupabaseConfigured && supabase) {
      const { data: sessionData } = await supabase.auth.getUser();
      const authUser = sessionData.user;
      if (!authUser) {
        throw new Error('No active Supabase session found.');
      }
      const { data: profile, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', authUser.id)
        .single();
      if (error || !profile) {
        throw new Error('INVITE_REQUIRED: Your Google email is not on the Digo Sales CRM invite allowlist.');
      }
      if (profile.status !== 'active') {
        await supabase.auth.signOut();
        throw new Error('ACCOUNT_DEACTIVATED: Your CRM access has been deactivated.');
      }
      return profile as Profile;
    }

    const db = loadLocalDb();
    const nowIso = new Date().toISOString();

    // First user ever becomes active Admin
    if (db.profiles.length === 0) {
      const firstAdmin: Profile = {
        id: uid('usr'),
        email: normEmail,
        full_name: fullName?.trim() || normEmail.split('@')[0],
        avatar_url: avatarUrl || null,
        role: 'admin',
        status: 'active',
        created_at: nowIso,
        updated_at: nowIso,
      };
      db.profiles.push(firstAdmin);
      appendAudit(db, {
        table_name: 'profiles',
        record_id: firstAdmin.id,
        action: 'INSERT',
        actor_id: firstAdmin.id,
        new_data: firstAdmin as unknown as Record<string, unknown>,
      });
      saveLocalDb(db);
      return firstAdmin;
    }

    const existing = db.profiles.find((p) => normalizeEmail(p.email) === normEmail);
    if (existing) {
      if (existing.status !== 'active') {
        throw new Error('ACCOUNT_DEACTIVATED: Your CRM account has been deactivated by an Administrator.');
      }
      return existing;
    }

    const invite = db.invitations.find(
      (inv) =>
        normalizeEmail(inv.email) === normEmail &&
        inv.status === 'pending' &&
        new Date(inv.expires_at).getTime() > Date.now()
    );

    if (!invite) {
      throw new Error(
        `INVITE_REQUIRED: ${normEmail} has not been invited yet. Ask an Administrator to invite your email.`
      );
    }

    const createdProfile: Profile = {
      id: uid('usr'),
      email: normEmail,
      full_name: fullName?.trim() || normEmail.split('@')[0],
      avatar_url: avatarUrl || null,
      role: invite.role,
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    };

    invite.status = 'accepted';
    invite.accepted_at = nowIso;
    db.profiles.push(createdProfile);
    appendAudit(db, {
      table_name: 'profiles',
      record_id: createdProfile.id,
      action: 'INSERT',
      actor_id: createdProfile.id,
      new_data: createdProfile as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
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
        .update({ default_usd_to_npr: newRate, updated_by: actorId, updated_at: new Date().toISOString() })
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
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.from('profiles').select('*').order('full_name');
      if (error) throw error;
      return (data || []) as Profile[];
    }
    const db = loadLocalDb();
    requireActiveActor(db, actorId);
    return structuredClone(db.profiles);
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

  async createInvitation(actorId: string, email: string, role: UserRole): Promise<UserInvitation> {
    const normEmail = normalizeEmail(email);
    if (!normEmail || !normEmail.includes('@')) {
      throw new Error('Enter a valid email address to send an invitation.');
    }

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('user_invitations')
        .upsert(
          {
            email: normEmail,
            role,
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

    if (existing) {
      existing.role = role;
      existing.status = 'pending';
      existing.expires_at = expiresIso;
      saveLocalDb(db);
      return structuredClone(existing);
    }

    const invite: UserInvitation = {
      id: uid('inv'),
      email: normEmail,
      role,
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

  // 3. Duplicate Client Detection (Cross-Rep Safe Metadata Only)
  async checkDuplicateClient(
    actorId: string,
    params: { email?: string; phone?: string; excludeClientId?: string }
  ): Promise<DuplicateCheckResult> {
    const normEmail = normalizeEmail(params.email);
    const normPhone = normalizePhone(params.phone);

    if (!normEmail && !normPhone) {
      return { is_duplicate: false };
    }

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

    if (!matched) {
      return { is_duplicate: false };
    }

    const owner = db.profiles.find((p) => p.id === matched.owner_id);
    const isMineOrAdmin = matched.owner_id === actor.id || actor.role === 'admin';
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

  // 4. Clients CRUD (Individual / Department Scoping + Cross-Salesperson Privacy + Audit)
  async listClients(
    actorId: string,
    options?: { includeDeleted?: boolean; ownOnly?: boolean }
  ): Promise<Client[]> {
    if (isSupabaseConfigured && supabase) {
      let query = supabase.from('clients').select('*').order('updated_at', { ascending: false });
      if (!options?.includeDeleted) {
        query = query.eq('is_deleted', false);
      }
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as Client[];
    }

    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const isAdmin = actor.role === 'admin';
    const isFinance = actor.role === 'accounts' || actor.role === 'finance';

    return db.clients
      .filter((c) => {
        if (isAdmin && options?.includeDeleted) {
          return true;
        }
        if (c.is_deleted) return false;
        if (options?.ownOnly && !isAdmin) {
          if (isFinance) return true;
          if (actor.role === 'sales') return c.owner_id === actor.id;
          return false;
        }
        return true;
      })
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map((c) => {
        const copy = structuredClone(c);
        const canSeeContact = isAdmin || isFinance || copy.owner_id === actor.id;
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
        return {
          ...copy,
          is_contact_hidden: false,
        };
      });
  },

  async getClientById(actorId: string, clientId: string): Promise<Client | null> {
    const list = await this.listClients(actorId, { includeDeleted: false });
    return list.find((c) => c.id === clientId) || null;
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

    const dup = await this.checkDuplicateClient(actorId, {
      email: input.email,
      phone: input.phone,
    });
    if (dup.is_duplicate) {
      throw new Error(
        `DUPLICATE_CLIENT: Matching ${dup.match_field} is already registered and assigned to ${dup.owner_name}.`
      );
    }

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('clients')
        .insert({
          contact_name: input.contact_name.trim(),
          company_name: input.company_name?.trim() || '',
          phone: input.phone?.trim() || '',
          email: input.email?.trim() || '',
          address: input.address?.trim() || '',
          source: input.source,
          tags: input.tags || [],
          notes: input.notes?.trim() || '',
          owner_id: input.owner_id || actorId,
          created_by: actorId,
        })
        .select('*')
        .single();
      if (error) throw error;
      return data as Client;
    }

    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const nowIso = new Date().toISOString();
    const assignedOwner = actor.role === 'admin' && input.owner_id ? input.owner_id : actor.id;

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
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('clients')
        .update(patch)
        .eq('id', clientId)
        .select('*')
        .single();
      if (error) throw error;
      return data as Client;
    }

    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const client = db.clients.find((c) => c.id === clientId && !c.is_deleted);
    if (!client) {
      throw new Error('Client record not found.');
    }
    if (actor.role !== 'admin' && client.owner_id !== actor.id) {
      throw new Error('FORBIDDEN: You can only edit clients assigned to you.');
    }
    if (patch.owner_id && patch.owner_id !== client.owner_id && actor.role !== 'admin') {
      throw new Error('FORBIDDEN: Only an Administrator can reassign client ownership.');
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
    const isReassign = Boolean(patch.owner_id && patch.owner_id !== client.owner_id);

    Object.assign(client, {
      ...patch,
      phone_normalized: normPhone,
      email_normalized: normEmail,
      updated_at: new Date().toISOString(),
    });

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
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('clients')
        .update({ is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: actorId })
        .eq('id', clientId);
      if (error) throw error;
      return;
    }

    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const client = db.clients.find((c) => c.id === clientId && !c.is_deleted);
    if (!client) throw new Error('Client record not found.');
    if (actor.role !== 'admin' && client.owner_id !== actor.id) {
      throw new Error('FORBIDDEN: Cannot archive another salesperson client.');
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

  // 5. Deals & Monday.com Pipeline Operations
  async listDeals(
    actorId: string,
    options?: { includeDeleted?: boolean; clientId?: string }
  ): Promise<Deal[]> {
    if (isSupabaseConfigured && supabase) {
      let query = supabase.from('deals').select('*').order('position', { ascending: true });
      if (!options?.includeDeleted) query = query.eq('is_deleted', false);
      if (options?.clientId) query = query.eq('client_id', options.clientId);
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as Deal[];
    }

    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);

    return db.deals
      .filter((d) => {
        if (options?.clientId && d.client_id !== options.clientId) return false;
        if (actor.role === 'admin') {
          return options?.includeDeleted ? true : !d.is_deleted;
        }
        if (actor.role === 'sales') {
          return !d.is_deleted && d.owner_id === actor.id;
        }
        return false;
      })
      .sort((a, b) => a.position - b.position)
      .map((d) => structuredClone(d));
  },

  async createDeal(
    actorId: string,
    input: {
      client_id: string;
      title: string;
      stage?: DealStage;
      currency: CurrencyCode;
      deal_value: number;
      business_line?: 'Digo Solution' | 'Digo Academy' | 'HulakZen';
      deal_type?: 'one_time' | 'monthly_recurring' | 'per_seat';
      monthly_value_npr?: number | null;
      next_step?: string | null;
      next_step_date?: string | null;
      exchange_rate_to_npr?: number;
      expected_close_date?: string | null;
      next_followup_date?: string | null;
      lost_reason?: string | null;
      notes?: string;
      owner_id?: string;
    }
  ): Promise<Deal> {
    if (!input.title || input.title.trim().length < 2) {
      throw new Error('Deal title must be at least 2 characters.');
    }
    const stage = input.stage || 'new';
    if (stage === 'lost' && (!input.lost_reason || input.lost_reason.trim().length < 3)) {
      throw new Error('A lost reason is required when marking a deal as Lost.');
    }

    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const client = db.clients.find((c) => c.id === input.client_id && !c.is_deleted);
    if (!client) throw new Error('Linked client does not exist.');
    if (actor.role !== 'admin' && client.owner_id !== actor.id) {
      throw new Error('FORBIDDEN: Cannot create a deal under another salesperson client.');
    }

    const rate =
      input.currency === 'NPR'
        ? 1.0
        : input.exchange_rate_to_npr && input.exchange_rate_to_npr > 0
          ? input.exchange_rate_to_npr
          : db.settings.default_usd_to_npr;

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('deals')
        .insert({
          client_id: input.client_id,
          owner_id: actor.role === 'admin' && input.owner_id ? input.owner_id : actor.id,
          title: input.title.trim(),
          stage,
          currency: input.currency,
          deal_value: Number(input.deal_value) || 0,
          exchange_rate_to_npr: rate,
          expected_close_date: input.expected_close_date || null,
          next_followup_date: input.next_followup_date || null,
          lost_reason: stage === 'lost' ? input.lost_reason?.trim() : null,
          notes: input.notes?.trim() || '',
          created_by: actor.id,
        })
        .select('*')
        .single();
      if (error) throw error;
      return data as Deal;
    }

    const nowIso = new Date().toISOString();
    const stageDeals = db.deals.filter((d) => d.stage === stage && !d.is_deleted);
    const maxPos = stageDeals.reduce((m, d) => Math.max(m, d.position), 0);
    const val = Math.max(0, Number(input.deal_value) || 0);

    const newDeal: Deal = {
      id: uid('deal'),
      client_id: input.client_id,
      owner_id: actor.role === 'admin' && input.owner_id ? input.owner_id : client.owner_id,
      title: input.title.trim(),
      stage,
      position: maxPos + 1000,
      currency: input.currency,
      deal_value: val,
      exchange_rate_to_npr: rate,
      deal_value_npr: Math.round(val * rate * 100) / 100,
      business_line: input.business_line || 'Digo Solution',
      businessLine: input.business_line || 'Digo Solution',
      deal_type: input.deal_type || 'one_time',
      dealType: input.deal_type || 'one_time',
      monthly_value_npr: input.monthly_value_npr || null,
      monthlyValueNpr: input.monthly_value_npr || null,
      next_step: input.next_step || 'Follow up with client',
      nextStep: input.next_step || 'Follow up with client',
      next_step_date: input.next_step_date || input.next_followup_date || null,
      nextStepDate: input.next_step_date || input.next_followup_date || null,
      expected_close_date: input.expected_close_date || null,
      next_followup_date: input.next_step_date || input.next_followup_date || null,
      closed_at: stage === 'won' || stage === 'lost' ? nowIso : null,
      lost_reason: stage === 'lost' ? input.lost_reason?.trim() || null : null,
      notes: input.notes?.trim() || '',
      is_deleted: false,
      created_by: actor.id,
      created_at: nowIso,
      updated_at: nowIso,
    };

    db.deals.push(newDeal);
    db.stageHistory.unshift({
      id: uid('hist'),
      deal_id: newDeal.id,
      from_stage: null,
      to_stage: stage,
      changed_by: actor.id,
      duration_seconds: 0,
      note: 'Deal created',
      changed_at: nowIso,
    });

    appendAudit(db, {
      table_name: 'deals',
      record_id: newDeal.id,
      action: 'INSERT',
      actor_id: actor.id,
      new_data: newDeal as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return structuredClone(newDeal);
  },

  async updateDeal(
    actorId: string,
    dealId: string,
    patch: Partial<
      Pick<
        Deal,
        | 'title'
        | 'stage'
        | 'position'
        | 'currency'
        | 'deal_value'
        | 'exchange_rate_to_npr'
        | 'expected_close_date'
        | 'next_followup_date'
        | 'lost_reason'
        | 'notes'
        | 'owner_id'
      >
    >
  ): Promise<Deal> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('deals')
        .update(patch)
        .eq('id', dealId)
        .select('*')
        .single();
      if (error) throw error;
      return data as Deal;
    }

    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const deal = db.deals.find((d) => d.id === dealId && !d.is_deleted);
    if (!deal) throw new Error('Deal record not found.');
    if (actor.role !== 'admin' && deal.owner_id !== actor.id) {
      throw new Error('FORBIDDEN: You can only update your own deals.');
    }
    if (patch.owner_id && patch.owner_id !== deal.owner_id && actor.role !== 'admin') {
      throw new Error('FORBIDDEN: Only an Administrator can reassign deal ownership.');
    }

    const nextStage = patch.stage ?? deal.stage;
    const nextLostReason = patch.lost_reason !== undefined ? patch.lost_reason : deal.lost_reason;
    if (nextStage === 'lost' && (!nextLostReason || nextLostReason.trim().length < 3)) {
      throw new Error('Provide a brief lost reason when moving a deal to Lost.');
    }

    const oldData = structuredClone(deal);
    const prevStage = deal.stage;
    const nowIso = new Date().toISOString();

    const nextCurrency = patch.currency ?? deal.currency;
    const nextVal = patch.deal_value !== undefined ? Math.max(0, Number(patch.deal_value)) : deal.deal_value;
    const nextRate =
      nextCurrency === 'NPR'
        ? 1.0
        : patch.exchange_rate_to_npr ??
          (deal.currency === 'USD' ? deal.exchange_rate_to_npr : db.settings.default_usd_to_npr);

    Object.assign(deal, {
      ...patch,
      stage: nextStage,
      currency: nextCurrency,
      deal_value: nextVal,
      exchange_rate_to_npr: nextRate,
      deal_value_npr: Math.round(nextVal * nextRate * 100) / 100,
      lost_reason: nextStage === 'lost' ? nextLostReason?.trim() || null : null,
      closed_at:
        nextStage === 'won' || nextStage === 'lost'
          ? deal.closed_at || nowIso
          : null,
      updated_at: nowIso,
    });

    if (nextStage !== prevStage) {
      const lastTransition = db.stageHistory
        .filter((h) => h.deal_id === deal.id)
        .sort((a, b) => b.changed_at.localeCompare(a.changed_at))[0];

      const durationSeconds = lastTransition
        ? Math.max(1, Math.round((Date.now() - new Date(lastTransition.changed_at).getTime()) / 1000))
        : null;

      db.stageHistory.unshift({
        id: uid('hist'),
        deal_id: deal.id,
        from_stage: prevStage,
        to_stage: nextStage,
        changed_by: actor.id,
        duration_seconds: durationSeconds,
        note: nextStage === 'lost' ? deal.lost_reason : null,
        changed_at: nowIso,
      });
    }

    if (nextStage === 'won' && prevStage !== 'won') {
      ensureHandoffTasksForDeal(db, deal, actor.id);
    }

    appendAudit(db, {
      table_name: 'deals',
      record_id: deal.id,
      action: patch.owner_id && patch.owner_id !== oldData.owner_id ? 'REASSIGN' : 'UPDATE',
      actor_id: actor.id,
      old_data: oldData as unknown as Record<string, unknown>,
      new_data: deal as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
    return structuredClone(deal);
  },

  async softDeleteDeal(actorId: string, dealId: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('deals')
        .update({ is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: actorId })
        .eq('id', dealId);
      if (error) throw error;
      return;
    }
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const deal = db.deals.find((d) => d.id === dealId && !d.is_deleted);
    if (!deal) throw new Error('Deal not found.');
    if (actor.role !== 'admin' && deal.owner_id !== actor.id) {
      throw new Error('FORBIDDEN: Cannot archive another salesperson deal.');
    }
    const oldData = structuredClone(deal);
    const nowIso = new Date().toISOString();
    deal.is_deleted = true;
    deal.deleted_at = nowIso;
    deal.deleted_by = actor.id;
    deal.updated_at = nowIso;

    appendAudit(db, {
      table_name: 'deals',
      record_id: deal.id,
      action: 'SOFT_DELETE',
      actor_id: actor.id,
      old_data: oldData as unknown as Record<string, unknown>,
      new_data: deal as unknown as Record<string, unknown>,
    });
    saveLocalDb(db);
  },

  async listStageHistory(actorId: string, dealId?: string): Promise<DealStageHistory[]> {
    if (isSupabaseConfigured && supabase) {
      let query = supabase.from('deal_stage_history').select('*').order('changed_at', { ascending: false });
      if (dealId) query = query.eq('deal_id', dealId);
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as DealStageHistory[];
    }
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const allowedDealIds = new Set(
      db.deals
        .filter((d) => actor.role === 'admin' || (d.owner_id === actor.id && !d.is_deleted))
        .map((d) => d.id)
    );
    return db.stageHistory
      .filter((h) => allowedDealIds.has(h.deal_id) && (!dealId || h.deal_id === dealId))
      .sort((a, b) => b.changed_at.localeCompare(a.changed_at))
      .map((h) => structuredClone(h));
  },

  // 6. Activities & Follow-Up Tasks
  async listActivities(
    actorId: string,
    options?: { clientId?: string; dealId?: string; onlyOpenTasks?: boolean; includeDeleted?: boolean }
  ): Promise<Activity[]> {
    if (isSupabaseConfigured && supabase) {
      let query = supabase.from('activities').select('*').order('occurred_at', { ascending: false });
      if (!options?.includeDeleted) query = query.eq('is_deleted', false);
      if (options?.clientId) query = query.eq('client_id', options.clientId);
      if (options?.dealId) query = query.eq('deal_id', options.dealId);
      if (options?.onlyOpenTasks) query = query.eq('is_task', true).is('completed_at', null);
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as Activity[];
    }

    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);

    return db.activities
      .filter((a) => {
        if (!options?.includeDeleted && a.is_deleted) return false;
        if (options?.clientId && a.client_id !== options.clientId) return false;
        if (options?.dealId && a.deal_id !== options.dealId) return false;
        if (options?.onlyOpenTasks && (!a.is_task || Boolean(a.completed_at))) return false;
        if (actor.role === 'admin') return true;
        if (actor.role === 'sales') return a.user_id === actor.id;
        return false;
      })
      .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
      .map((a) => structuredClone(a));
  },

  async createActivity(
    actorId: string,
    input: {
      client_id: string;
      deal_id?: string | null;
      type: ActivityType;
      outcome?: string;
      summary: string;
      is_task?: boolean;
      due_at?: string | null;
    }
  ): Promise<Activity> {
    if (!input.summary || input.summary.trim().length < 2) {
      throw new Error('Activity summary must be at least 2 characters.');
    }

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('activities')
        .insert({
          client_id: input.client_id,
          deal_id: input.deal_id || null,
          user_id: actorId,
          type: input.type,
          outcome: input.outcome?.trim() || null,
          summary: input.summary.trim(),
          is_task: Boolean(input.is_task),
          due_at: input.due_at || null,
        })
        .select('*')
        .single();
      if (error) throw error;
      return data as Activity;
    }

    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const client = db.clients.find((c) => c.id === input.client_id && !c.is_deleted);
    if (!client) throw new Error('Client not found.');
    if (actor.role !== 'admin' && client.owner_id !== actor.id) {
      throw new Error('FORBIDDEN: Cannot log activity on another salesperson client.');
    }

    const nowIso = new Date().toISOString();
    const act: Activity = {
      id: uid('act'),
      client_id: input.client_id,
      deal_id: input.deal_id || null,
      user_id: actor.id,
      type: input.type,
      outcome: input.outcome?.trim() || null,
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
    if (!act.is_task) {
      client.last_contacted_at = nowIso;
      client.updated_at = nowIso;
    }

    if (act.is_task && act.due_at && act.deal_id) {
      const deal = db.deals.find((d) => d.id === act.deal_id);
      if (deal) {
        deal.next_followup_date = act.due_at.slice(0, 10);
      }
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

    if (isSupabaseConfigured && supabase) {
      const nowIso = new Date().toISOString();
      const { data: updated, error } = await supabase
        .from('activities')
        .update({ completed_at: nowIso, outcome: params.outcome.trim(), occurred_at: nowIso })
        .eq('id', taskId)
        .select('*')
        .single();
      if (error) throw error;
      if (params.nextFollowupDate && updated) {
        await this.createActivity(actorId, {
          client_id: updated.client_id,
          deal_id: updated.deal_id,
          type: 'follow_up',
          summary: params.nextSummary?.trim() || 'Scheduled follow up call',
          is_task: true,
          due_at: `${params.nextFollowupDate}T10:00:00.000Z`,
        });
      }
      return;
    }

    const task = db.activities.find((a) => a.id === taskId && !a.is_deleted);
    if (!task) throw new Error('Task not found.');
    if (actor.role !== 'admin' && task.user_id !== actor.id) {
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
        deal_id: task.deal_id,
        type: 'follow_up',
        summary: params.nextSummary?.trim() || 'Next scheduled follow up',
        is_task: true,
        due_at: `${params.nextFollowupDate}T10:00:00.000Z`,
      });
    }
  },

  // 7. Daily Progress Auto-Tally & Check-Ins
  async getDailyAutoRollup(
    actorId: string,
    targetUserId: string,
    dateStr: string = getKathmanduDateString()
  ): Promise<{ calls: number; meetings: number; followups: number; dealsUpdated: number }> {
    const acts = await this.listActivities(actorId);
    const deals = await this.listDeals(actorId);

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
    const dealsUpdated = deals.filter(
      (d) => d.owner_id === targetUserId && getKathmanduDateString(new Date(d.updated_at)) === dateStr
    ).length;

    return { calls, meetings, followups, dealsUpdated };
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
    return db.dailyLogs
      .filter((l) => actor.role === 'admin' || l.user_id === actor.id)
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
      deals_updated: number;
      summary_note: string;
      blockers?: string;
    }
  ): Promise<DailyProgressLog> {
    if (!input.summary_note || input.summary_note.trim().length < 5) {
      throw new Error('Write at least a short daily summary note.');
    }

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('daily_progress_logs')
        .upsert(
          {
            user_id: actorId,
            log_date: input.log_date,
            calls_count: input.calls_count,
            meetings_count: input.meetings_count,
            followups_completed: input.followups_completed,
            deals_updated: input.deals_updated,
            summary_note: input.summary_note.trim(),
            blockers: input.blockers?.trim() || null,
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
    const existing = db.dailyLogs.find((l) => l.user_id === actor.id && l.log_date === input.log_date);

    if (existing) {
      const oldData = structuredClone(existing);
      Object.assign(existing, {
        calls_count: Math.max(0, Number(input.calls_count) || 0),
        meetings_count: Math.max(0, Number(input.meetings_count) || 0),
        followups_completed: Math.max(0, Number(input.followups_completed) || 0),
        deals_updated: Math.max(0, Number(input.deals_updated) || 0),
        summary_note: input.summary_note.trim(),
        blockers: input.blockers?.trim() || null,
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
      calls_count: Math.max(0, Number(input.calls_count) || 0),
      meetings_count: Math.max(0, Number(input.meetings_count) || 0),
      followups_completed: Math.max(0, Number(input.followups_completed) || 0),
      deals_updated: Math.max(0, Number(input.deals_updated) || 0),
      summary_note: input.summary_note.trim(),
      blockers: input.blockers?.trim() || null,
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

  // 8. Monthly Revenue & Activity Targets
  async listTargets(actorId: string, periodMonth?: string): Promise<SalesTarget[]> {
    if (isSupabaseConfigured && supabase) {
      let query = supabase.from('sales_targets').select('*');
      if (periodMonth) query = query.like('period_month', `${periodMonth.slice(0, 7)}%`);
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as SalesTarget[];
    }
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const monthPrefix = periodMonth ? periodMonth.slice(0, 7) : undefined;
    return db.targets
      .filter((t) => {
        if (actor.role !== 'admin' && t.user_id !== actor.id) return false;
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
      deals_won_target: number;
      daily_calls_target: number;
      daily_meetings_target: number;
    }
  ): Promise<SalesTarget> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('sales_targets')
        .upsert({ ...input, set_by: actorId, updated_at: new Date().toISOString() }, { onConflict: 'user_id,period_month' })
        .select('*')
        .single();
      if (error) throw error;
      return data as SalesTarget;
    }

    const db = loadLocalDb();
    requireAdminActor(db, actorId);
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

  // 9. Offboarding Kill-Switch & Atomic Portfolio Transfer
  async transferUserPortfolio(
    actorId: string,
    params: {
      fromUserId: string;
      toUserId: string;
      clientIds?: string[];
      reason: string;
    }
  ): Promise<{ clients_moved: number; deals_moved: number; tasks_moved: number }> {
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
      return data as { clients_moved: number; deals_moved: number; tasks_moved: number };
    }

    const db = loadLocalDb();
    requireAdminActor(db, actorId);

    const targetProfile = db.profiles.find((p) => p.id === params.toUserId && p.status === 'active');
    if (!targetProfile) {
      throw new Error('Target assignee must be an active user.');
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
    const movedDealIds: string[] = [];
    for (const d of db.deals) {
      const matchesScope = filterSet ? movedClientSet.has(d.client_id) : d.owner_id === params.fromUserId;
      if (!d.is_deleted && d.stage !== 'won' && d.stage !== 'lost' && matchesScope) {
        const oldDeal = structuredClone(d);
        d.owner_id = params.toUserId;
        d.updated_at = nowIso;
        movedDealIds.push(d.id);
        appendAudit(db, {
          table_name: 'deals',
          record_id: d.id,
          action: 'REASSIGN',
          actor_id: actorId,
          old_data: oldDeal as unknown as Record<string, unknown>,
          new_data: d as unknown as Record<string, unknown>,
        });
      }
    }

    const movedTaskIds: string[] = [];
    for (const a of db.activities) {
      const matchesScope = filterSet ? movedClientSet.has(a.client_id) : a.user_id === params.fromUserId;
      if (!a.is_deleted && a.is_task && !a.completed_at && matchesScope) {
        a.user_id = params.toUserId;
        a.updated_at = nowIso;
        movedTaskIds.push(a.id);
      }
    }

    const transferRecord: OwnershipTransfer = {
      id: uid('trf'),
      from_user_id: params.fromUserId,
      to_user_id: params.toUserId,
      transferred_by: actorId,
      clients_count: movedClientIds.length,
      deals_count: movedDealIds.length,
      tasks_count: movedTaskIds.length,
      affected_record_ids: {
        clients: movedClientIds,
        deals: movedDealIds,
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
      deals_moved: movedDealIds.length,
      tasks_moved: movedTaskIds.length,
    };
  },

  async deactivateUserAndRevoke(
    actorId: string,
    params: { userId: string; transferToUserId?: string; reason: string }
  ): Promise<{ clients_moved: number; deals_moved: number; tasks_moved: number }> {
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
      return (data?.transfer || { clients_moved: 0, deals_moved: 0, tasks_moved: 0 }) as {
        clients_moved: number;
        deals_moved: number;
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

    return { clients_moved: 0, deals_moved: 0, tasks_moved: 0 };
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
    tableName: 'clients' | 'deals' | 'activities',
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
    } else if (tableName === 'deals') {
      const rec = db.deals.find((d) => d.id === recordId);
      if (!rec) throw new Error('Deal not found in Trash.');
      const oldData = structuredClone(rec);
      rec.is_deleted = false;
      rec.deleted_at = null;
      rec.deleted_by = null;
      rec.updated_at = nowIso;
      appendAudit(db, {
        table_name: 'deals',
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
  async listProducts(actorId?: string, businessLine?: BusinessLine): Promise<ProductItem[]> {
    const db = loadLocalDb();
    let prods = db.products.filter((p) => p.active);
    if (businessLine) {
      prods = prods.filter((p) => p.business_line === businessLine);
    }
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

  async getPriceSettings(actorId?: string): Promise<PriceSettings> {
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
    filters?: { dealId?: string; clientId?: string; status?: QuotationStatus; businessLine?: BusinessLine }
  ): Promise<Quotation[]> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const isAdmin = actor.role === 'admin';
    const isFinance = actor.role === 'accounts' || actor.role === 'finance';
    const isSales = actor.role === 'sales';

    if (!isAdmin && !isFinance && !isSales) {
      return [];
    }

    let quotes = db.quotations;
    if (filters?.dealId) quotes = quotes.filter((q) => q.deal_id === filters.dealId);
    if (filters?.clientId) quotes = quotes.filter((q) => q.client_id === filters.clientId);
    if (filters?.status) quotes = quotes.filter((q) => q.status === filters.status);
    if (filters?.businessLine) quotes = quotes.filter((q) => q.business_line === filters.businessLine);

    if (isSales) {
      const myClientIds = new Set(db.clients.filter((c) => c.owner_id === actorId).map((c) => c.id));
      const myDealIds = new Set(db.deals.filter((d) => d.owner_id === actorId).map((d) => d.id));
      quotes = quotes.filter(
        (q) => q.created_by === actorId || myClientIds.has(q.client_id) || (q.deal_id && myDealIds.has(q.deal_id))
      );
    }

    return quotes.map((q) => {
      const items = db.quotationItems.filter((qi) => qi.quotation_id === q.id);
      if (!isAdmin) {
        return {
          ...q,
          items,
          cost: 0,
          margin: 0,
          margin_pct: 0,
        };
      }
      return {
        ...q,
        items,
      };
    });
  },

  async getQuotationById(actorId: string, quotationId: string): Promise<Quotation | null> {
    const quotes = await this.listQuotations(actorId);
    return quotes.find((q) => q.id === quotationId) || null;
  },

  async getQuotationByToken(
    token: string
  ): Promise<{ quotation: Quotation; items: QuotationItem[]; settings: PriceSettings; events: QuoteEvent[] } | null> {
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

    return {
      quotation: quote,
      items,
      settings: db.priceSettings,
      events,
    };
  },

  async createQuotation(
    actorId: string,
    payload: {
      deal_id?: string;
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
    if (!client) throw new Error('Client record not found.');
    const deal = payload.deal_id ? db.deals.find((d) => d.id === payload.deal_id) : undefined;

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
    const quoteNumber = generateFiscalQuoteNumber(db);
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
      deal_id: deal?.id || null,
      deal_title: deal?.title || null,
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
    if (!quote) throw new Error('Quotation not found.');

    const oldStatus = quote.status;
    quote.status = status;
    quote.updated_at = new Date().toISOString();
    if (status === 'sent' && !quote.sent_at) {
      quote.sent_at = quote.updated_at;
    }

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

  async approveQuotation(actorId: string, quotationId: string, approvalNotes?: string): Promise<Quotation> {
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
    payload: {
      acceptedByName: string;
      signatoryTitle?: string;
      ipAddress?: string;
    }
  ): Promise<{ success: boolean; quotation: Quotation }> {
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

    // Automatically update linked Deal to 'won'
    if (quote.deal_id) {
      const deal = db.deals.find((d) => d.id === quote.deal_id);
      if (deal) {
        const oldStage = deal.stage;
        deal.stage = 'won';
        deal.deal_value = quote.total;
        deal.deal_value_npr = quote.total;
        deal.currency = quote.currency || 'NPR';
        deal.closed_at = nowIso;
        deal.updated_at = nowIso;

        db.stageHistory.push({
          id: uid('dsh'),
          deal_id: deal.id,
          from_stage: oldStage,
          to_stage: 'won',
          changed_by: 'Online Customer Acceptance',
          duration_seconds: 0,
          changed_at: nowIso,
          note: `Quotation ${quote.number} accepted online by ${payload.acceptedByName}`,
        });
      }
    }

    // Automatically create handoff tasks for Ops & Accounts
    const opsTaskId = uid('act');
    db.activities.push({
      id: opsTaskId,
      client_id: quote.client_id,
      deal_id: quote.deal_id || null,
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

    const accountsTaskId = uid('act');
    db.activities.push({
      id: accountsTaskId,
      client_id: quote.client_id,
      deal_id: quote.deal_id || null,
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
      new_data: { status: 'accepted', accepted_by_name: payload.acceptedByName, deal_moved_to_won: quote.deal_id },
    });

    saveLocalDb(db);
    return { success: true, quotation: quote };
  },

  async requestQuotationChangesByToken(
    token: string,
    reason: string
  ): Promise<{ success: boolean; quotation: Quotation }> {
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
      deal_id: quote.deal_id || null,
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
      origItems.some((i) => i.is_aws_line) ? db.priceSettings.validity_days_aws : db.priceSettings.validity_days_default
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
      const newItem: QuotationItem = {
        ...it,
        id: uid('qti'),
        quotation_id: newQuoteId,
      };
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
    requireActiveActor(db, actorId);
    const normPhone = normalizePhone(params.phone);
    const normEmail = normalizeEmail(params.email);
    const cleanPan = params.pan ? params.pan.replace(/\s+/g, '').toUpperCase() : null;

    if (!normPhone && !normEmail && !cleanPan) {
      return { is_duplicate: false, isDuplicate: false };
    }

    // Check leads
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

    // Check existing clients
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
          client_id: client.id,
          clientId: client.id,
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
          client_id: client.id,
          clientId: client.id,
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

    let list = (db.leads || []).filter((l) => !l.is_deleted);

    if (options?.ownOnly && actor.role !== 'admin') {
      if (actor.role === 'sales') {
        list = list.filter((l) => l.owner_id === actor.id);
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
        const canSeeContact = actor.role === 'admin' || l.owner_id === actor.id;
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
        const canSeeContact = actor.role === 'admin' || copy.owner_id === actor.id;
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
        return {
          ...copy,
          is_contact_hidden: false,
        };
      });
  },

  async getLeadById(actorId: string, leadId: string): Promise<Lead | null> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const lead = (db.leads || []).find((l) => l.id === leadId && !l.is_deleted);
    if (!lead) return null;
    const copy = structuredClone(lead);
    const canSeeContact = actor.role === 'admin' || copy.owner_id === actor.id;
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
    return {
      ...copy,
      is_contact_hidden: false,
    };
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
    const actor = requireActiveActor(db, actorId);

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
      owner_id: input.owner_id || (actor.role === 'sales' ? actor.id : DEMO_USERS.SALES_SITA),
      first_contacted_at: null,
      is_deleted: false,
      created_at: nowIso,
      updated_at: nowIso,
    };

    db.leads = db.leads || [];
    db.leads.unshift(newLead);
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
    }
  ): Promise<{
    importedCount: number;
    skippedCount: number;
    duplicateDetails: Array<{ row: number; reason: string; name: string }>;
    leads: Lead[];
  }> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);

    const { rows, columnMapping, skipDuplicates = true } = payload;
    let importedCount = 0;
    let skippedCount = 0;
    const duplicateDetails: Array<{ row: number; reason: string; name: string }> = [];
    const addedLeads: Lead[] = [];
    const nowIso = new Date().toISOString();

    db.leads = db.leads || [];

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

      const dup = await this.checkDuplicateLead(actorId, { phone, email, pan });
      if (dup.is_duplicate) {
        if (skipDuplicates) {
          skippedCount++;
          duplicateDetails.push({
            row: i + 1,
            reason: `Duplicate ${dup.match_field} (owned by ${dup.owner_name})`,
            name,
          });
          continue;
        }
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
      if (interests.length === 0) {
        interests.push('AWS resale/billing');
      }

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
        owner_id: actor.role === 'sales' ? actor.id : DEMO_USERS.SALES_SITA,
        first_contacted_at: null,
        is_deleted: false,
        created_at: nowIso,
        updated_at: nowIso,
      };

      db.leads.unshift(newLead);
      addedLeads.push(newLead);
      importedCount++;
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

  async convertLeadToClientDeal(
    actorId: string,
    leadId: string,
    options?: {
      dealTitle?: string;
      dealValueNpr?: number;
      currency?: CurrencyCode;
      expectedCloseDate?: string;
    }
  ): Promise<{ client: Client; deal: Deal; lead: Lead }> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);

    const lead = (db.leads || []).find((l) => l.id === leadId && !l.is_deleted);
    if (!lead) throw new Error('Lead not found.');
    if (lead.status === 'converted') throw new Error('Lead has already been converted.');

    const nowIso = new Date().toISOString();
    const dClose = new Date();
    dClose.setDate(dClose.getDate() + 30);
    const closeDate = options?.expectedCloseDate || getKathmanduDateString(dClose);

    // 1. Create or link Client
    const newClient: Client = {
      id: uid('cli'),
      owner_id: lead.owner_id || actor.id,
      contact_name: lead.name,
      company_name: lead.company_name,
      phone: lead.phone,
      phone_normalized: lead.phone_normalized,
      email: lead.email,
      email_normalized: lead.email_normalized,
      address: lead.city || 'Kathmandu',
      source: lead.source,
      tags: lead.interests || [],
      notes: `Converted from Lead (${lead.id}). ${lead.notes}`.trim(),
      last_contacted_at: lead.first_contacted_at || nowIso,
      is_deleted: false,
      created_by: actor.id,
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.clients.unshift(newClient);

    // 2. Create Deal
    const dealVal = options?.dealValueNpr ?? 250000;
    const currency = options?.currency || 'NPR';
    const rate = currency === 'USD' ? db.settings.default_usd_to_npr : 1.0;
    const dealTitle = options?.dealTitle || `${lead.company_name} - ${lead.interests[0] || 'Initial Requirement'}`;

    const newDeal: Deal = {
      id: uid('deal'),
      client_id: newClient.id,
      owner_id: lead.owner_id || actor.id,
      title: dealTitle,
      stage: 'contacted',
      position: 1000,
      currency,
      deal_value: dealVal,
      exchange_rate_to_npr: rate,
      deal_value_npr: currency === 'USD' ? Math.round(dealVal * rate * 100) / 100 : dealVal,
      expected_close_date: closeDate,
      next_followup_date: getKathmanduDateString(new Date(Date.now() + 24 * 60 * 60 * 1000)),
      notes: `Lead Notes: ${lead.notes}`,
      is_deleted: false,
      created_by: actor.id,
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.deals.unshift(newDeal);

    // Initial stage history
    db.stageHistory.unshift({
      id: uid('hist'),
      deal_id: newDeal.id,
      from_stage: null,
      to_stage: 'contacted',
      changed_by: actor.id,
      duration_seconds: 0,
      note: 'Converted from Lead capture',
      changed_at: nowIso,
    });

    // 3. Mark Lead as Converted
    lead.status = 'converted';
    lead.converted_client_id = newClient.id;
    lead.converted_deal_id = newDeal.id;
    lead.converted_at = nowIso;
    lead.updated_at = nowIso;

    appendAudit(db, {
      table_name: 'leads',
      record_id: lead.id,
      action: 'UPDATE',
      actor_id: actor.id,
      new_data: { status: 'converted', converted_client_id: newClient.id, converted_deal_id: newDeal.id },
    });

    saveLocalDb(db);
    return { client: structuredClone(newClient), deal: structuredClone(newDeal), lead: structuredClone(lead) };
  },

  async updateLead(actorId: string, leadId: string, patch: Partial<Lead>): Promise<Lead> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    const lead = (db.leads || []).find((l) => l.id === leadId && !l.is_deleted);
    if (!lead) throw new Error('Lead not found.');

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
    if (patch.status) {
      lead.status = patch.status;
      if (patch.status === 'contacted' && !lead.first_contacted_at) {
        lead.first_contacted_at = nowIso;
      }
    }
    if (patch.owner_id && (actor.role === 'admin' || lead.owner_id === actor.id)) {
      lead.owner_id = patch.owner_id;
    }
    lead.updated_at = nowIso;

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

  async softDeleteLead(actorId: string, leadId: string): Promise<void> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    if (actor.role === 'sales') {
      throw new Error('Sales representatives cannot delete lead records.');
    }
    const lead = (db.leads || []).find((l) => l.id === leadId && !l.is_deleted);
    if (!lead) throw new Error('Lead not found.');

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

  // --- HANDOFF TASKS (OPS/TECH & ACCOUNTS) ---
  async listHandoffTasks(
    actorId: string,
    options?: { department?: HandoffDepartment; status?: HandoffStatus; dealId?: string }
  ): Promise<HandoffTask[]> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);

    let list = db.handoffTasks || [];
    if (actor.role !== 'admin') {
      if (actor.role === 'ops' || actor.role === 'support') {
        list = list.filter(
          (t) => t.department === 'ops' && (!t.assigned_to || t.assigned_to === actor.id)
        );
      } else if (actor.role === 'accounts' || actor.role === 'finance') {
        list = list.filter(
          (t) => t.department === 'accounts' && (!t.assigned_to || t.assigned_to === actor.id)
        );
      } else if (actor.role === 'sales') {
        const myDealIds = new Set(
          db.deals.filter((d) => !d.is_deleted && d.owner_id === actor.id).map((d) => d.id)
        );
        list = list.filter((t) => myDealIds.has(t.deal_id));
      } else {
        return [];
      }
    }

    if (options?.department) {
      list = list.filter((t) => t.department === options.department);
    }
    if (options?.status) {
      list = list.filter((t) => t.status === options.status);
    }
    if (options?.dealId) {
      list = list.filter((t) => t.deal_id === options.dealId);
    }

    return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
  },

  async getHandoffTaskById(actorId: string, taskId: string): Promise<HandoffTask | null> {
    const db = loadLocalDb();
    requireActiveActor(db, actorId);
    const task = (db.handoffTasks || []).find((t) => t.id === taskId);
    return task ? structuredClone(task) : null;
  },

  async updateHandoffTask(
    actorId: string,
    taskId: string,
    patch: Partial<HandoffTask>
  ): Promise<HandoffTask> {
    const db = loadLocalDb();
    const actor = requireActiveActor(db, actorId);
    db.handoffTasks = db.handoffTasks || [];
    const task = db.handoffTasks.find((t) => t.id === taskId);
    if (!task) throw new Error('Handoff task not found.');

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
    if (patch.assigned_to) {
      task.assigned_to = patch.assigned_to;
      const assigned = db.profiles.find((p) => p.id === patch.assigned_to);
      task.assigned_name = assigned?.full_name || null;
    }
    if (patch.due_date) task.due_date = patch.due_date;

    // Ops fields
    if (patch.aws_account_id !== undefined) task.aws_account_id = patch.aws_account_id;
    if (patch.cohort_name !== undefined) task.cohort_name = patch.cohort_name;
    if (patch.seats_count !== undefined) task.seats_count = patch.seats_count;

    // Accounts fields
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
    const nowIso = new Date().toISOString();

    const newTask: HandoffTask = {
      ...payload,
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

function getCurrentActorId(): string {
  if (typeof window !== 'undefined' && window.localStorage) {
    const activeUser =
      window.localStorage.getItem('digo_sales_crm_active_user_v1') ||
      window.localStorage.getItem('digo_active_persona_id');
    if (activeUser) return activeUser;
  }
  const db = loadLocalDb();
  const admin = db.profiles.find((p) => p.role === 'admin' && p.status === 'active');
  if (admin) return admin.id;
  return db.profiles[0]?.id || '11111111-1111-4111-8111-111111111111';
}

export const crmStore = {
  ...crmService,
  resetToSeedData: async (emptyForBootstrapTest = false) => {
    return resetLocalDbToSeed(emptyForBootstrapTest);
  },
  loadLocalDb,
  saveLocalDb,
  getCurrentActorId,

  async getCrmSettings() {
    const actorId = getCurrentActorId();
    const settings = await crmService.getSettings(actorId);
    return {
      ...settings,
      usdToNprRate: settings.default_usd_to_npr,
    };
  },

  async getProfiles() {
    const actorId = getCurrentActorId();
    const list = await crmService.listProfiles(actorId);
    return list.map((p) => ({
      ...p,
      fullName: p.full_name,
    }));
  },

  async getClients(filters?: { ownerId?: string }) {
    const actorId = getCurrentActorId();
    const list = await crmService.listClients(actorId, { ownOnly: true });
    let filtered = list;
    if (filters?.ownerId) {
      filtered = filtered.filter((c) => c.owner_id === filters.ownerId);
    }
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
      tags: payload.tags || [],
    });

    if (payload.ownerId && payload.ownerId !== created.owner_id) {
      const db = loadLocalDb();
      const clientIdx = db.clients.findIndex((c) => c.id === created.id);
      if (clientIdx !== -1) {
        db.clients[clientIdx].owner_id = payload.ownerId;
        saveLocalDb(db);
        created.owner_id = payload.ownerId;
      }
    }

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

  async getDeals(filters?: { clientId?: string; ownerId?: string }) {
    const actorId = getCurrentActorId();
    const list = await crmService.listDeals(actorId, filters ? { clientId: filters.clientId } : undefined);
    let filtered = list;
    if (filters?.ownerId) {
      filtered = filtered.filter((d) => d.owner_id === filters.ownerId);
    }
    return filtered.map((d) => ({
      ...d,
      value: d.deal_value,
      clientId: d.client_id,
      ownerId: d.owner_id,
      expectedCloseDate: d.expected_close_date,
      stageEnteredAt: d.created_at,
      lostReason: d.lost_reason,
    }));
  },

  async getDealById(dealId: string) {
    const deals = await this.getDeals();
    return deals.find((d) => d.id === dealId) || null;
  },

  async createDeal(payload: {
    title: string;
    clientId?: string;
    client_id?: string;
    ownerId?: string;
    owner_id?: string;
    value?: number;
    deal_value?: number;
    currency: CurrencyCode;
    stage: DealStage;
    business_line?: 'Digo Solution' | 'Digo Academy' | 'HulakZen';
    deal_type?: 'one_time' | 'monthly_recurring' | 'per_seat';
    monthly_value_npr?: number;
    monthlyValueNpr?: number;
    next_step?: string;
    nextStep?: string;
    next_step_date?: string;
    nextStepDate?: string;
    expectedCloseDate?: string;
    expected_close_date?: string;
    notes?: string;
  }) {
    const actorId = getCurrentActorId();
    const created = await crmService.createDeal(actorId, {
      title: payload.title,
      client_id: payload.clientId || payload.client_id || '',
      deal_value: payload.value !== undefined ? payload.value : (payload.deal_value || 0),
      currency: payload.currency,
      stage: payload.stage,
      business_line: payload.business_line,
      deal_type: payload.deal_type,
      monthly_value_npr: payload.monthly_value_npr || payload.monthlyValueNpr,
      next_step: payload.next_step || payload.nextStep,
      next_step_date: payload.next_step_date || payload.nextStepDate,
      expected_close_date: payload.expectedCloseDate || payload.expected_close_date,
      notes: payload.notes,
    });
    return {
      ...created,
      value: created.deal_value,
      clientId: created.client_id,
      ownerId: created.owner_id,
      expectedCloseDate: created.expected_close_date,
      nextStep: created.next_step,
      nextStepDate: created.next_step_date,
      businessLine: created.business_line,
      dealType: created.deal_type,
      stageEnteredAt: created.created_at,
      lostReason: created.lost_reason,
    };
  },

  async updateDealStage(dealId: string, stage: DealStage, lostReason?: string) {
    const actorId = getCurrentActorId();
    const updated = await crmService.updateDeal(actorId, dealId, {
      stage,
      lost_reason: lostReason,
    });
    return {
      ...updated,
      value: updated.deal_value,
      clientId: updated.client_id,
      ownerId: updated.owner_id,
      expectedCloseDate: updated.expected_close_date,
      stageEnteredAt: updated.created_at,
      lostReason: updated.lost_reason,
    };
  },

  async deleteDeal(dealId: string) {
    const actorId = getCurrentActorId();
    await crmService.softDeleteDeal(actorId, dealId);
  },

  async getDealStageHistory(dealId: string) {
    const actorId = getCurrentActorId();
    const list = await crmService.listStageHistory(actorId, dealId);
    return list.map((h) => ({
      ...h,
      daysInStage: h.days_in_stage,
      enteredAt: h.entered_at,
    }));
  },

  async getActivities(filters?: { clientId?: string; dealId?: string }) {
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
      dealId: a.deal_id,
    }));
  },

  async createActivity(payload: {
    clientId?: string;
    client_id?: string;
    dealId?: string;
    deal_id?: string;
    performedBy?: string;
    user_id?: string;
    type: ActivityType;
    title?: string;
    summary?: string;
    description?: string;
    outcome?: string;
    activityDate?: string;
    occurred_at?: string;
    durationMinutes?: number;
    isCompleted?: boolean;
    notes?: string;
  }) {
    const actorId = getCurrentActorId();
    const isTask =
      payload.isCompleted === false ||
      (payload.type === 'follow_up' && payload.isCompleted !== true);
    const created = await crmService.createActivity(actorId, {
      client_id: payload.clientId || payload.client_id || '',
      deal_id: payload.dealId || payload.deal_id,
      type: payload.type,
      summary: payload.title || payload.summary || 'Activity',
      outcome: payload.description || payload.outcome,
      is_task: isTask,
      due_at: isTask ? (payload.activityDate || new Date().toISOString()) : undefined,
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('crm-data-updated'));
    }
    return {
      ...created,
      title: created.summary,
      description: created.outcome || created.summary,
      activityDate:
        created.is_task && created.due_at ? created.due_at : created.occurred_at || created.created_at,
      isCompleted: !created.is_task || !!created.completed_at,
      performedBy: created.user_id,
      clientId: created.client_id,
      dealId: created.deal_id,
    };
  },

  async completeActivity(activityId: string, outcomeNote?: string) {
    const actorId = getCurrentActorId();
    await crmService.completeTask(actorId, activityId, {
      outcome: outcomeNote || 'Completed',
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('crm-data-updated'));
    }
  },

  async rescheduleActivity(activityId: string, newDate: string) {
    const db = loadLocalDb();
    const act = db.activities.find((a) => a.id === activityId);
    if (act) {
      act.due_at = newDate;
      act.occurred_at = newDate;
      saveLocalDb(db);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('crm-data-updated'));
      }
    }
  },

  async getDailyProgressLogs(dateStr?: string) {
    const actorId = getCurrentActorId();
    const list = await crmService.listDailyLogs(actorId);
    let filtered = list;
    if (dateStr) {
      filtered = filtered.filter((l) => l.log_date === dateStr);
    }
    return filtered.map((l) => ({
      ...l,
      userId: l.user_id,
      logDate: l.log_date,
      callsCount: l.calls_count,
      meetingsCount: l.meetings_count,
      dealsMovedCount: l.deals_updated,
      highlights: l.summary_note,
      tomorrowPriorities: l.blockers || '',
    }));
  },

  async saveDailyProgressLog(payload: {
    userId: string;
    logDate: string;
    callsCount: number;
    meetingsCount: number;
    dealsMovedCount?: number;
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
      deals_updated: payload.dealsMovedCount || 0,
      summary_note: payload.highlights || 'Daily summary check-in completed.',
      blockers: payload.blockers,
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
      clientsTarget: t.clients_target ?? (t.deals_won_target || 3) + 2,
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
      deals_won_target: clientsTargetVal,
      daily_calls_target: 15,
      daily_meetings_target: 3,
    });
  },

  async getSalesPerformanceSummary(
    year: number = new Date().getFullYear(),
    month: number = new Date().getMonth() + 1
  ): Promise<SalesPersonPerformance[]> {
    const db = loadLocalDb();
    const actorId = getCurrentActorId();
    const actor = db.profiles.find((p) => p.id === actorId);
    const isAdmin = !actor || actor.role === 'admin';
    if (!isAdmin && actor.role !== 'sales') {
      return [];
    }

    const fx = db.settings?.default_usd_to_npr || 136.5;
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;

    const activeClients = (db.clients || []).filter((c) => !c.is_deleted);
    const activeDeals = (db.deals || []).filter((d) => !d.is_deleted);
    const activeLeads = (db.leads || []).filter((l) => !l.is_deleted);
    const monthTargets = (db.targets || []).filter((t) => t.period_month.startsWith(monthPrefix));

    const leadStatusWeights: Record<LeadStatus, number> = {
      new: 0.2,
      contacted: 0.35,
      qualified: 0.6,
      converted: 0,
      disqualified: 0,
    };

    const scopedProfiles = isAdmin
      ? db.profiles || []
      : (db.profiles || []).filter((p) => p.id === actor.id);

    return scopedProfiles.map((p) => {
      const target = monthTargets.find((t) => t.user_id === p.id);
      const clientTarget = target?.clients_target ?? (target?.deals_won_target ? target.deals_won_target + 2 : 5);
      const earningTargetNpr = target?.revenue_target_npr ?? (p.role === 'sales' ? 1000000 : 0);

      const userClients = activeClients.filter((c) => c.owner_id === p.id);
      const userDeals = activeDeals.filter((d) => d.owner_id === p.id);
      const userOpenLeads = activeLeads.filter(
        (l) => l.owner_id === p.id && l.status !== 'converted' && l.status !== 'disqualified'
      );

      let confirmedEarningNpr = 0;
      let openClientDealsSimulatedNpr = 0;

      for (const d of userDeals) {
        const rawVal = d.deal_value ?? d.value ?? 0;
        const valNpr = d.deal_value_npr || (d.currency === 'USD' ? rawVal * fx : rawVal);
        if (d.stage === 'won') {
          confirmedEarningNpr += Math.round(valNpr);
        } else if (d.stage !== 'lost') {
          const weight = STAGE_MAP[d.stage]?.weight ?? 0.3;
          openClientDealsSimulatedNpr += Math.round(valNpr * weight);
        }
      }

      let leadsSimulatedNpr = 0;
      for (const l of userOpenLeads) {
        const baseVal = l.estimated_value_npr ?? 150000;
        const weight = leadStatusWeights[l.status] ?? 0.2;
        leadsSimulatedNpr += Math.round(baseVal * weight);
      }

      const totalSimulatedEarningNpr =
        confirmedEarningNpr + openClientDealsSimulatedNpr + leadsSimulatedNpr;

      return {
        userId: p.id,
        fullName: p.full_name || p.fullName || 'Sales Person',
        email: p.email,
        role: p.role,
        status: p.status,
        clientTarget,
        earningTargetNpr,
        onboardedClientsCount: userClients.length,
        activeLeadsCount: userOpenLeads.length,
        confirmedEarningNpr,
        openClientDealsSimulatedNpr,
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
    const db = loadLocalDb();
    const actorId = getCurrentActorId();
    const actor = db.profiles.find((p) => p.id === actorId);
    const isAdmin = !actor || actor.role === 'admin';
    if (!isAdmin && actor.role !== 'sales') {
      return [];
    }

    const perf = await this.getSalesPerformanceSummary();
    const currentConfirmed = perf.reduce((s, p) => s + p.confirmedEarningNpr, 0);
    const currentSimulated = perf.reduce((s, p) => s + p.totalSimulatedEarningNpr, 0);
    const currentClients = perf.reduce((s, p) => s + p.onboardedClientsCount, 0);

    const baseMonths = isAdmin
      ? [
          { monthLabel: 'Shrawan 2083', confirmedNpr: 620000, simulatedNpr: 780000, clientsOnboarded: 3 },
          { monthLabel: 'Bhadra 2083', confirmedNpr: 740000, simulatedNpr: 910000, clientsOnboarded: 4 },
          { monthLabel: 'Ashwin 2083', confirmedNpr: 860000, simulatedNpr: 1080000, clientsOnboarded: 4 },
          { monthLabel: 'Kartik 2083', confirmedNpr: 980000, simulatedNpr: 1290000, clientsOnboarded: 5 },
          {
            monthLabel: 'Mangsir 2083',
            confirmedNpr: Math.max(currentConfirmed, 385000),
            simulatedNpr: Math.max(currentSimulated, 1520000),
            clientsOnboarded: Math.max(currentClients, 6),
          },
        ]
      : [
          {
            monthLabel: 'Shrawan 2083',
            confirmedNpr: Math.round(currentConfirmed * 0.45),
            simulatedNpr: Math.round(currentSimulated * 0.5),
            clientsOnboarded: Math.max(0, Math.floor(currentClients * 0.5)),
          },
          {
            monthLabel: 'Bhadra 2083',
            confirmedNpr: Math.round(currentConfirmed * 0.58),
            simulatedNpr: Math.round(currentSimulated * 0.64),
            clientsOnboarded: Math.max(0, Math.floor(currentClients * 0.6)),
          },
          {
            monthLabel: 'Ashwin 2083',
            confirmedNpr: Math.round(currentConfirmed * 0.72),
            simulatedNpr: Math.round(currentSimulated * 0.78),
            clientsOnboarded: Math.max(0, Math.floor(currentClients * 0.75)),
          },
          {
            monthLabel: 'Kartik 2083',
            confirmedNpr: Math.round(currentConfirmed * 0.86),
            simulatedNpr: Math.round(currentSimulated * 0.9),
            clientsOnboarded: Math.max(0, Math.floor(currentClients * 0.85)),
          },
          {
            monthLabel: 'Mangsir 2083',
            confirmedNpr: currentConfirmed,
            simulatedNpr: currentSimulated,
            clientsOnboarded: currentClients,
          },
        ];

    return baseMonths.map((item, idx) => {
      if (idx === 0) return { ...item, growthPct: null };
      const prev = baseMonths[idx - 1].simulatedNpr;
      const growthPct = prev > 0 ? Math.round(((item.simulatedNpr - prev) / prev) * 100) : 0;
      return { ...item, growthPct };
    });
  },

  async getCalendarEvents(): Promise<CalendarScheduleEvent[]> {
    const db = loadLocalDb();
    const actorId = getCurrentActorId();
    const actor = db.profiles.find((p) => p.id === actorId);
    const isAdmin = !actor || actor.role === 'admin';
    if (!isAdmin && actor.role !== 'sales') {
      return [];
    }

    const fx = db.settings?.default_usd_to_npr || 136.5;
    const profileMap = new Map((db.profiles || []).map((p) => [p.id, p]));
    const clientMap = new Map((db.clients || []).map((c) => [c.id, c]));

    const events: CalendarScheduleEvent[] = [];

    // 1. Scheduled Tasks & Follow-up Activities
    for (const act of db.activities || []) {
      if (act.is_deleted) continue;
      if (!act.is_task && !act.due_at) continue;
      const rawDate = act.due_at || act.occurred_at || act.created_at;
      if (!rawDate) continue;
      const dateStr = rawDate.slice(0, 10);
      const client = clientMap.get(act.client_id);
      const owner = profileMap.get(act.user_id);
      const status: CalendarEventStatus =
        act.calendar_status || (act.completed_at ? 'done' : 'scheduled');

      events.push({
        id: `task:${act.id}`,
        sourceType: act.type === 'follow_up' ? 'followup' : 'task',
        recordId: act.id,
        date: dateStr,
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

    // 2. Deals with Clients (Next Step Date / Follow-up Date / Expected Close Date)
    for (const deal of db.deals || []) {
      if (deal.is_deleted || deal.stage === 'lost') continue;
      const rawDate =
        deal.next_step_date || deal.next_followup_date || deal.expected_close_date;
      if (!rawDate) continue;
      const dateStr = rawDate.slice(0, 10);
      const client = clientMap.get(deal.client_id);
      const owner = profileMap.get(deal.created_by || deal.owner_id);
      const valNpr =
        deal.deal_value_npr ||
        (deal.currency === 'USD' ? (deal.deal_value || 0) * fx : deal.deal_value || 0);
      const status: CalendarEventStatus =
        deal.calendar_status || (deal.stage === 'won' ? 'done' : 'scheduled');

      events.push({
        id: `deal:${deal.id}`,
        sourceType: 'deal',
        recordId: deal.id,
        date: dateStr,
        title: deal.next_step ? `${deal.title} — ${deal.next_step}` : deal.title,
        clientOrCompany: client?.company_name || client?.contact_name || 'Client Deal',
        ownerId: deal.owner_id,
        ownerName: owner?.full_name || 'Sales Team',
        status,
        leadText: deal.calendar_lead_text || undefined,
        otherStatusLabel: deal.calendar_other_status || undefined,
        description: deal.calendar_description || deal.notes || 'Client deal milestone',
        dealValueNpr: Math.round(valNpr),
      });
    }

    // 3. Open Lead Follow-up Dates
    for (const lead of db.leads || []) {
      if (lead.is_deleted || lead.status === 'converted' || lead.status === 'disqualified') continue;
      const dateStr = (lead.followup_date || lead.created_at).slice(0, 10);
      const owner = profileMap.get(lead.owner_id);
      const status: CalendarEventStatus = lead.calendar_status || 'scheduled';

      events.push({
        id: `lead:${lead.id}`,
        sourceType: 'followup',
        recordId: lead.id,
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

    const visibleEvents = isAdmin
      ? events
      : events.filter((ev) => ev.ownerId === actor.id);

    return visibleEvents.sort((a, b) => a.date.localeCompare(b.date));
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
    if (!desc) {
      throw new Error('DESCRIPTION_REQUIRED: Description is required to update a scheduled event.');
    }
    if (payload.status === 'postponed' && !payload.postponedDate) {
      throw new Error('POSTPONED_DATE_REQUIRED: Please select a new date when postponing an event.');
    }
    if (payload.status === 'lead' && (!payload.leadText || !payload.leadText.trim())) {
      throw new Error('LEAD_TEXT_REQUIRED: Please enter lead details text.');
    }

    const db = loadLocalDb();
    const actorId = getCurrentActorId();
    const nowIso = new Date().toISOString();
    const [kind, recordId] = payload.eventId.split(':');

    if (kind === 'task') {
      const act = (db.activities || []).find((a) => a.id === recordId && !a.is_deleted);
      if (!act) throw new Error('Scheduled task not found.');
      act.calendar_status = payload.status;
      act.calendar_description = desc;
      act.outcome = desc;
      act.calendar_lead_text = payload.status === 'lead' ? payload.leadText?.trim() || '' : null;
      act.calendar_other_status =
        payload.status === 'other' ? payload.otherStatusLabel?.trim() || 'Other' : null;
      if (payload.status === 'done') {
        act.completed_at = nowIso;
      } else {
        act.completed_at = null;
      }
      if (payload.status === 'postponed' && payload.postponedDate) {
        act.due_at = `${payload.postponedDate}T10:00:00.000Z`;
        act.occurred_at = `${payload.postponedDate}T10:00:00.000Z`;
      }
      act.updated_at = nowIso;
    } else if (kind === 'deal') {
      const deal = (db.deals || []).find((d) => d.id === recordId && !d.is_deleted);
      if (!deal) throw new Error('Scheduled client deal not found.');
      deal.calendar_status = payload.status;
      deal.calendar_description = desc;
      deal.calendar_lead_text = payload.status === 'lead' ? payload.leadText?.trim() || '' : null;
      deal.calendar_other_status =
        payload.status === 'other' ? payload.otherStatusLabel?.trim() || 'Other' : null;
      if (payload.status === 'postponed' && payload.postponedDate) {
        deal.next_step_date = payload.postponedDate;
        deal.next_followup_date = payload.postponedDate;
      }
      deal.notes = `${deal.notes ? `${deal.notes}\n` : ''}[Calendar Update]: ${desc}`;
      deal.updated_at = nowIso;
    } else if (kind === 'lead') {
      const lead = (db.leads || []).find((l) => l.id === recordId && !l.is_deleted);
      if (!lead) throw new Error('Scheduled lead follow-up not found.');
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

    const nextId =
      db.auditLogs.reduce((max, item) => Math.max(max, Number(item.id) || 0), 1000) + 1;
    db.auditLogs.unshift({
      id: nextId,
      table_name: 'calendar_events',
      record_id: payload.eventId,
      action: 'UPDATE',
      actor_id: actorId,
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
    const actorId = payload.performedBy || getCurrentActorId();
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
      transferredDeals: res.deals_moved,
      transferredTasks: res.tasks_moved,
    };
  },

  async createInvitation(payload: { email: string; role: UserRole; invitedBy: string }) {
    const actorId = payload.invitedBy || getCurrentActorId();
    return crmService.createInvitation(actorId, payload.email, payload.role);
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
    const db = loadLocalDb();
    const actorId = getCurrentActorId();
    const actor = db.profiles.find((p) => p.id === actorId);
    if (actor && actor.role !== 'admin') {
      return { clients: [], deals: [], activities: [] };
    }
    return {
      clients: db.clients
        .filter((c) => c.is_deleted)
        .map((c) => ({
          ...c,
          name: c.contact_name,
          company: c.company_name,
          ownerId: c.owner_id,
        })),
      deals: db.deals
        .filter((d) => d.is_deleted)
        .map((d) => ({
          ...d,
          value: d.deal_value,
          clientId: d.client_id,
          ownerId: d.owner_id,
        })),
      activities: db.activities
        .filter((a) => a.is_deleted)
        .map((a) => ({
          ...a,
          title: a.summary,
        })),
    };
  },

  async restoreSoftDeletedRecord(tableName: 'clients' | 'deals' | 'activities', id: string) {
    const actorId = getCurrentActorId();
    await crmService.restoreSoftDeletedRecord(actorId, tableName, id);
  },

  async logAdminExport(filename: string, actorId?: string) {
    const actor = actorId || getCurrentActorId();
    await crmService.logAdminExport(actor, filename, 100);
  },

  // Quotation & Pricing Engine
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

  async getQuotations(filters?: { dealId?: string; clientId?: string; status?: QuotationStatus; businessLine?: BusinessLine }) {
    const actorId = getCurrentActorId();
    return crmService.listQuotations(actorId, filters);
  },

  async listQuotations(filters?: { dealId?: string; clientId?: string; status?: QuotationStatus; businessLine?: BusinessLine }) {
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

  async acceptQuotationByToken(token: string, payload: Parameters<typeof crmService.acceptQuotationByToken>[1]) {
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
    const actorId = getCurrentActorId();
    return crmService.listLeads(actorId, { ...options, ownOnly: true });
  },

  async getLeadById(id: string) {
    const actorId = getCurrentActorId();
    return crmService.getLeadById(actorId, id);
  },

  async createLead(payload: Parameters<typeof crmService.createLead>[1]) {
    const actorId = getCurrentActorId();
    return crmService.createLead(actorId, payload);
  },

  async importLeads(payload: Parameters<typeof crmService.importLeads>[1]) {
    const actorId = getCurrentActorId();
    return crmService.importLeads(actorId, payload);
  },

  async convertLead(leadId: string, options?: Parameters<typeof crmService.convertLeadToClientDeal>[2]) {
    const actorId = getCurrentActorId();
    return crmService.convertLeadToClientDeal(actorId, leadId, options);
  },

  async updateLead(leadId: string, patch: Partial<Lead>) {
    const actorId = getCurrentActorId();
    return crmService.updateLead(actorId, leadId, patch);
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
  async getHandoffTasks(options?: { department?: HandoffDepartment; status?: HandoffStatus; dealId?: string }) {
    const actorId = getCurrentActorId();
    return crmService.listHandoffTasks(actorId, options);
  },

  async getHandoffTaskById(id: string) {
    const actorId = getCurrentActorId();
    return crmService.getHandoffTaskById(actorId, id);
  },

  async createHandoffTask(payload: Parameters<typeof crmService.createHandoffTask>[1]) {
    const actorId = getCurrentActorId();
    return crmService.createHandoffTask(actorId, payload);
  },

  async updateHandoffTask(id: string, patch: Partial<HandoffTask>) {
    const actorId = getCurrentActorId();
    return crmService.updateHandoffTask(actorId, id, patch);
  },
};
