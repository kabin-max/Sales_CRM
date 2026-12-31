/**
 * server/cmsBridge.ts
 *
 * Pure business-logic module for the /__digo_cms_bridge Vite middleware.
 * Extracted so individual functions can be unit-tested without starting a
 * dev server.  vite.config.ts imports and registers these.
 *
 * Security model (Phase 0):
 *  - Identity: REQUIRED Authorization: Bearer <google access token>.
 *    Verified via tokeninfo, checking aud/azp == VITE_GOOGLE_CLIENT_ID,
 *    email_verified == true, not expired.
 *    Actor email is ALWAYS taken from the verified token, never from request
 *    headers.
 *  - Dev quick-login users: accepted only via a short-lived HMAC-signed dev
 *    session token from /__dev_login (when VITE_DEV_QUICK_LOGIN == 'true').
 *    Tokens expire after 15 idle minutes; active sessions receive a renewed
 *    token in the DEV_TOKEN_RENEWED_HEADER response header.
 *  - This Google identity is NOT an SEO/Search Console integration: it only
 *    proves who is calling, because the bridge acts with the Supabase
 *    service-role key and must not accept anonymous requests.
 *  - select strings are validated against a plain column-list pattern.
 *  - Employee writes are gated by a per-table department allowlist.
 *  - Blog authorship stamped server-side; employees cannot change published status.
 *  - Ticket self-takeover only for support department employees.
 *  - Storage and function invocations use an explicit allowlist.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { IncomingMessage } from 'node:http';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

// ---------------------------------------------------------------------------
// Shared types
// ---------------------------------------------------------------------------

export type OrgRole = 'admin' | 'team_lead' | 'employee';

export interface CmsAssignmentOverlay {
  assigned_to?: string | null;
  assigned_name?: string | null;
  assigned_email?: string | null;
  assigned_admin_email?: string | null;
  /** Support tickets only: when someone else gave the ticket to its current agent. */
  assigned_at?: string | null;
  author_email?: string | null;
  author_id?: string | null;
  /**
   * Blogs only. The shared Digo-CMS `blogs` table has a CHECK constraint that
   * allows only 'draft' / 'published', so a CRM submission is stored there as
   * 'draft' and the CRM-only review state is kept in this overlay.
   */
  review_status?: 'awaiting_approval' | null;
  submitted_at?: string | null;
  /**
   * Blogs only: an author's edits to their own *live* post. The live row in
   * Digo-CMS stays untouched until the Marketing Lead approves the revision.
   */
  pending_revision?: BlogPendingRevision | null;
  /** Blogs only: when the Lead approved a submitted post (author notification). */
  approved_at?: string | null;
  /** Blogs only: when the Lead last approved a revision (author notification). */
  revision_approved_at?: string | null;
  transfer_reason?: string | null;
  transferred_by?: string | null;
  transferred_by_name?: string | null;
  transferred_from_department?: string | null;
  transferred_at?: string | null;
}

/** Inquiry hand-off metadata; kept in the overlay when the table lacks the columns. */
export const INQUIRY_TRANSFER_COLUMNS = [
  'transfer_reason',
  'transferred_by',
  'transferred_by_name',
  'transferred_from_department',
  'transferred_at',
] as const;

/** Departments whose team leads can receive inquiries (mirrors src/lib/inquiryAssignment.ts). */
export const INQUIRY_DEPARTMENTS = ['support', 'sales'];

/**
 * Team-lead inquiry reassignment rule. Returns an error message, or null when
 * allowed: own-department members are fine; another department's inquiry
 * Team Lead needs a transfer_reason; only Support Team Leads may unassign.
 */
export function validateTeamLeadInquiryAssignment(
  payload: Record<string, unknown>,
  actor: BridgeActorContext,
  profiles: Array<Record<string, unknown>>,
): string | null {
  if (!('assigned_to' in payload)) return null;
  const targetId = String(payload.assigned_to ?? '').trim();
  if (!targetId) {
    return actor.departmentCode === 'support'
      ? null
      : 'FORBIDDEN: Reassign the inquiry instead of unassigning it.';
  }
  const target = profiles.find((p) => String(p.id ?? '') === targetId);
  if (!target || String(target.status ?? 'active') !== 'active') {
    return 'FORBIDDEN: Inquiries can only be assigned to active users.';
  }
  const targetDept = normalizeDeptLocal(target.department_code ?? target.role);
  if (targetDept === actor.departmentCode) return null;
  if (resolveOrgRoleLocal(target) !== 'team_lead' || !INQUIRY_DEPARTMENTS.includes(targetDept)) {
    return 'FORBIDDEN: Outside your department, inquiries can only go to the Support or Sales Team Lead.';
  }
  if (!String(payload.transfer_reason ?? '').trim()) {
    return 'VALIDATION: A reason is required to transfer an inquiry to another department.';
  }
  return null;
}

export type BlogRevisionState = 'draft' | 'awaiting_approval' | 'changes_requested';

export interface BlogPendingRevision {
  state: BlogRevisionState;
  fields: Record<string, unknown>;
  author_email: string;
  author_name: string;
  updated_at: string;
  submitted_at: string | null;
  review_note?: string | null;
  reviewed_at?: string | null;
}

/** Blog columns an author may change through a revision (never status/ownership). */
export const BLOG_REVISION_FIELDS = [
  'title',
  'slug',
  'content',
  'category',
  'featured_image_url',
  'meta_title',
  'meta_description',
  'description',
  'author_name',
  'show_on_solution',
  'show_on_academy',
] as const;

export function pickBlogRevisionFields(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of BLOG_REVISION_FIELDS) if (key in payload) out[key] = payload[key];
  return out;
}

/** Status values the CRM uses for blogs that the Digo-CMS table cannot store. */
export const CRM_ONLY_BLOG_STATUSES = new Set(['awaiting_approval']);

export interface DevDbRecord {
  profiles?: Array<Record<string, unknown>>;
  invitations?: Array<Record<string, unknown>>;
  emailProvisioningRequests?: Array<Record<string, unknown>>;
  departments?: Array<Record<string, unknown>>;
  auditLogs?: Array<Record<string, unknown>>;
  cmsAssignments?: Record<string, Record<string, CmsAssignmentOverlay>>;
  [key: string]: unknown;
}

export interface BridgeActorContext {
  id: string;
  email: string;
  fullName: string;
  departmentCode: string;
  orgRole: OrgRole;
  status: string;
}

// ---------------------------------------------------------------------------
// Token / session cache
// ---------------------------------------------------------------------------

interface CachedToken {
  email: string;
  expiresAt: number; // Date.now() milliseconds
}

const tokenCache = new Map<string, CachedToken>();

/** Dev session tokens (HMAC-SHA256, 15 min TTL) */
export interface DevSessionToken {
  email: string;
  issuedAt: number;
  sig: string;
}

// HMAC secret for dev session tokens. Defaults to a per-process secret; when
// initDevSessionSecret() is called (dev server with quick-login enabled) it is
// persisted to a git-ignored, owner-only file so a dev-server restart (which
// Vite does on every config change) no longer silently invalidates every
// signed-in dev session.
let DEV_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const DEV_SESSION_TTL_MS = 15 * 60 * 1000;
/** Active sessions get a fresh token once the current one is this old. */
const DEV_SESSION_RENEW_AFTER_MS = 5 * 60 * 1000;
export const DEV_SESSION_SECRET_FILENAME = '.local-dev-session-secret';
/** Response header carrying a renewed dev session token (sliding expiry). */
export const DEV_TOKEN_RENEWED_HEADER = 'x-digo-dev-token-renewed';

export function initDevSessionSecret(rootDir: string): void {
  const file = path.resolve(rootDir, DEV_SESSION_SECRET_FILENAME);
  try {
    const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
    if (/^[a-f0-9]{64}$/.test(existing)) {
      DEV_SESSION_SECRET = existing;
      return;
    }
    fs.writeFileSync(file, DEV_SESSION_SECRET, { encoding: 'utf8', mode: 0o600 });
  } catch {
    // Fall back to the per-process secret; sessions then end on restart.
  }
}

export function issueDevSessionToken(email: string): string {
  const payload = { email, issuedAt: Date.now() };
  const data = JSON.stringify(payload);
  const sig = crypto
    .createHmac('sha256', DEV_SESSION_SECRET)
    .update(data)
    .digest('hex');
  return Buffer.from(JSON.stringify({ ...payload, sig })).toString('base64url');
}

function decodeDevSessionToken(raw: string): DevSessionToken | null {
  try {
    const decoded = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as DevSessionToken;
    if (!decoded.email || !decoded.issuedAt || !decoded.sig) return null;
    return decoded;
  } catch {
    return null;
  }
}

/**
 * Sliding expiry: when `raw` is a valid dev token older than
 * DEV_SESSION_RENEW_AFTER_MS, return a freshly issued token for the same
 * email; otherwise null. Keeps an actively used dev session alive without
 * extending an idle one past the 15-minute TTL.
 */
export function renewDevSessionTokenIfStale(raw: string): string | null {
  if (!raw) return null;
  const email = verifyDevSessionToken(raw);
  const decoded = decodeDevSessionToken(raw);
  if (!email || !decoded) return null;
  if (Date.now() - decoded.issuedAt < DEV_SESSION_RENEW_AFTER_MS) return null;
  return issueDevSessionToken(email);
}

export function verifyDevSessionToken(raw: string): string | null {
  try {
    const decoded = JSON.parse(
      Buffer.from(raw, 'base64url').toString('utf8')
    ) as DevSessionToken;
    if (!decoded.email || !decoded.issuedAt || !decoded.sig) return null;
    if (Date.now() - decoded.issuedAt > DEV_SESSION_TTL_MS) return null;
    const { sig, ...payload } = decoded;
    const expected = crypto
      .createHmac('sha256', DEV_SESSION_SECRET)
      .update(JSON.stringify(payload))
      .digest('hex');
    // constant-time compare
    const a = Buffer.from(sig, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length) return null;
    if (!crypto.timingSafeEqual(a, b)) return null;
    return decoded.email;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export const ALLOWED_CMS_TABLES = new Set([
  'blogs',
  'careers',
  'career_applications',
  'partners',
  'reviews',
  'partner_onboarding',
  'partner_profiles',
  'partner_contracts',
  'partner_kyc',
  'partner_billing',
  'partner_announcements',
  'support_tickets',
  'support_ticket_messages',
  'inquiries',
  'consultations',
  'product_queries',
  'admin_settings',
]);

export const OVERLAY_ONLY_COLUMNS = [
  'assigned_to',
  'assigned_name',
  'assigned_email',
  'author_email',
  'author_id',
  ...INQUIRY_TRANSFER_COLUMNS,
];

/** Safe column-list pattern: letters, digits, underscores, commas, spaces, * */
const SAFE_SELECT_RE = /^[a-z_*][a-z0-9_,\s*]*$/i;

export function isSafeSelectString(select: unknown): boolean {
  if (typeof select !== 'string') return false;
  // Reject anything with parentheses (PostgREST embedding / functions)
  if (select.includes('(') || select.includes(')')) return false;
  return SAFE_SELECT_RE.test(select);
}

export function isDesignatedAdminLocal(email: string): boolean {
  const norm = email.trim().toLowerCase();
  const localPart = norm.split('@')[0];
  return localPart === 'admin' || localPart === 'kabin';
}

export function normalizeDeptLocal(role?: unknown): string {
  switch (String(role || '').trim().toLowerCase()) {
    case 'admin':
      return 'admin';
    case 'marketing':
      return 'marketing';
    case 'hr':
    case 'human resources':
      return 'hr';
    case 'accounts':
    case 'finance':
      return 'finance';
    case 'ops':
    case 'support':
      return 'support';
    case 'sales':
    default:
      return 'sales';
  }
}

export function resolveOrgRoleLocal(prof: Record<string, unknown>): OrgRole {
  const email = String(prof.email ?? '').trim().toLowerCase();
  const dept = normalizeDeptLocal(prof.department_code ?? prof.role);
  if (dept === 'admin' || isDesignatedAdminLocal(email)) return 'admin';
  const raw = String(prof.org_role ?? '').trim().toLowerCase();
  if (raw === 'admin' || raw === 'team_lead' || raw === 'employee') return raw;
  return 'employee';
}

/** Validate that a storage path is safe (no '..' traversal, no leading '/'). */
export function isSafeStoragePath(p: string): boolean {
  if (!p || p.startsWith('/')) return false;
  const parts = p.split('/');
  return !parts.some((seg) => seg === '..' || seg === '.');
}

export function isMissingColumnError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  const msg = String(error.message || '');
  return (
    error.code === '42703' || error.code === 'PGRST204' || msg.includes('Could not find the')
  );
}

/** Columns holding an employee id; in the live database these are `profiles.id`. */
const EMPLOYEE_ID_COLUMNS = ['assigned_to', 'transferred_by', 'sender_id'];

/**
 * Local CRM profile ids ("dev-seed-n", or a UUID created on this machine) do not
 * exist in the live database, so each one is replaced by the live id of the
 * employee with the same email, or null when there is none. The caller keeps
 * the original payload for the CRM overlay, which is matched on local ids.
 */
export async function withLiveEmployeeIds(
  payload: Record<string, unknown>,
  localProfiles: Array<Record<string, unknown>>,
  findLiveId: (email: string) => Promise<string | null>,
): Promise<Record<string, unknown>> {
  const next = { ...payload };
  for (const col of EMPLOYEE_ID_COLUMNS) {
    const id = String(next[col] ?? '').trim();
    if (!id) continue;
    const local = localProfiles.find((p) => String(p.id ?? '') === id);
    if (local) {
      const email = String(local.email ?? '').trim().toLowerCase();
      next[col] = email ? await findLiveId(email) : null;
    } else if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
      next[col] = null;
    }
  }
  return next;
}

export function stripOverlayColumns(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...payload };
  for (const col of OVERLAY_ONLY_COLUMNS) delete next[col];
  return next;
}

// ---------------------------------------------------------------------------
// Storage / function allowlists
// ---------------------------------------------------------------------------

interface StorageRule {
  buckets: string[];
  actions: Array<'upload' | 'signedUrl' | 'publicUrl'>;
  departments?: string[]; // undefined = all roles including admin
  orgRoles?: OrgRole[];
}

const STORAGE_ALLOWLIST: StorageRule[] = [
  // Blog images: marketing employees/TL/admin
  {
    buckets: ['blog-images'],
    actions: ['upload', 'signedUrl', 'publicUrl'],
    departments: ['marketing', 'admin'],
  },
  // Partner documents: finance and sales TL/admin
  {
    buckets: ['partner-documents'],
    actions: ['upload', 'signedUrl', 'publicUrl'],
    departments: ['finance', 'sales', 'admin'],
    orgRoles: ['team_lead', 'admin'],
  },
  // Support attachments: support dept
  {
    buckets: ['support-attachments'],
    actions: ['signedUrl', 'publicUrl'],
    departments: ['support', 'admin'],
  },
  // Employee documents: any active user (own files)
  {
    buckets: ['employee-documents'],
    actions: ['upload', 'signedUrl', 'publicUrl'],
  },
  // Profile avatars
  {
    buckets: ['profile-avatars', 'avatars'],
    actions: ['upload', 'signedUrl', 'publicUrl'],
  },
];

interface FunctionRule {
  functionName: string;
  actions?: string[]; // action field inside the body, if relevant
  orgRoles?: OrgRole[];
  departments?: string[];
}

const FUNCTION_ALLOWLIST: FunctionRule[] = [
  // approve-partner delete_partner: admin only
  { functionName: 'approve-partner', orgRoles: ['admin'] },
  // send-billing-email: finance TL or admin
  {
    functionName: 'send-billing-email',
    departments: ['finance', 'admin'],
    orgRoles: ['team_lead', 'admin'],
  },
  // provision-employee-email: admin only
  { functionName: 'provision-employee-email', orgRoles: ['admin'] },
];

export function checkStorageAllowed(
  action: 'upload' | 'signedUrl' | 'publicUrl',
  bucket: string,
  actor: BridgeActorContext,
): boolean {
  if (actor.orgRole === 'admin') return true;
  for (const rule of STORAGE_ALLOWLIST) {
    if (!rule.buckets.includes(bucket)) continue;
    if (!rule.actions.includes(action)) continue;
    if (rule.departments && !rule.departments.includes(actor.departmentCode)) continue;
    if (rule.orgRoles && !rule.orgRoles.includes(actor.orgRole)) continue;
    return true;
  }
  return false;
}

/**
 * Partner billing: bills made in the CRM live in the dedicated CRM project
 * (crm_billing). The CMS-owned billing table is read-only for the CRM, and the
 * CRM never asks the CMS to email partners about bills. Applies to every role.
 */
export const CMS_READ_ONLY_TABLES: ReadonlySet<string> = new Set(['partner_billing']);
export const BLOCKED_CMS_FUNCTIONS: ReadonlySet<string> = new Set(['send-billing-email']);

export function checkFunctionAllowed(functionName: string, actor: BridgeActorContext): boolean {
  if (BLOCKED_CMS_FUNCTIONS.has(functionName)) return false;
  if (actor.orgRole === 'admin') return true;
  for (const rule of FUNCTION_ALLOWLIST) {
    if (rule.functionName !== functionName) continue;
    if (rule.departments && !rule.departments.includes(actor.departmentCode)) continue;
    if (rule.orgRoles && !rule.orgRoles.includes(actor.orgRole)) continue;
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Row-level filtering
// ---------------------------------------------------------------------------

export function isRowAssignedToActor(
  row: Record<string, unknown>,
  actor: BridgeActorContext,
): boolean {
  const assignedTo = String(row.assigned_to ?? '').trim();
  const assignedEmail = String(row.assigned_email ?? '').trim().toLowerCase();
  const assignedAdminEmail = String(row.assigned_admin_email ?? '').trim().toLowerCase();
  return (
    (Boolean(assignedTo) && assignedTo === actor.id) ||
    (Boolean(assignedEmail) && assignedEmail === actor.email) ||
    (Boolean(assignedAdminEmail) && assignedAdminEmail === actor.email)
  );
}

/**
 * The assigned_at to keep after a ticket write: now for a new agent, unchanged
 * for the same one, and null when unassigned or taken by the actor themselves
 * (nobody needs to be told about their own action).
 */
export function assignmentTimeFor(
  previous: Pick<CmsAssignmentOverlay, 'assigned_to' | 'assigned_at'>,
  assignedTo: string | null,
  actorId: string,
  now: string,
): string | null {
  if (!assignedTo || assignedTo === actorId) return null;
  return assignedTo === previous.assigned_to ? previous.assigned_at ?? null : now;
}

export function applyOverlayToRows(
  table: string,
  rows: Array<Record<string, unknown>>,
  assignments?: Record<string, Record<string, CmsAssignmentOverlay>>,
): Array<Record<string, unknown>> {
  const tableMap = assignments?.[table];
  if (!tableMap) return rows;
  return rows.map((row) => {
    const id = String(row.id ?? '');
    const overlay = tableMap[id];
    if (!overlay) return row;
    const { review_status, ...rest } = overlay;
    const merged: Record<string, unknown> = { ...row, ...rest };
    // A submitted blog is stored as 'draft' in Digo-CMS; show it as awaiting
    // approval in the CRM until it is published or returned. If the post was
    // published (or otherwise changed) directly in Digo-CMS, that wins.
    if (table === 'blogs' && review_status === 'awaiting_approval' && row.status === 'draft') {
      merged.status = 'awaiting_approval';
    } else if (table === 'blogs') {
      delete merged.submitted_at;
    }
    return merged;
  });
}

function isOwnBlogRow(row: Record<string, unknown>, actor: BridgeActorContext): boolean {
  const authorId = String(row.author_id ?? '').trim();
  const authorEmail = String(row.author_email ?? '').trim().toLowerCase();
  // author_name matching removed (B10/M14)
  return (
    (Boolean(authorId) && authorId === actor.id) ||
    (Boolean(authorEmail) && authorEmail === actor.email)
  );
}

export function filterRowsForActor(
  table: string,
  rows: Array<Record<string, unknown>>,
  actor: BridgeActorContext,
  assignedTicketIds?: Set<string>,
): Array<Record<string, unknown>> {
  if (actor.orgRole === 'admin') return rows;

  if (actor.orgRole === 'team_lead') {
    switch (table) {
      case 'blogs':
      case 'partners':
      case 'reviews':
        return actor.departmentCode === 'marketing' ? rows : [];
      case 'careers':
        return actor.departmentCode === 'marketing' || actor.departmentCode === 'hr'
          ? rows
          : [];
      case 'career_applications':
        return actor.departmentCode === 'hr' ? rows : [];
      case 'partner_onboarding':
      case 'partner_profiles':
      case 'partner_contracts':
      case 'partner_kyc':
      case 'partner_announcements':
        return actor.departmentCode === 'sales' ||
          actor.departmentCode === 'finance' ||
          actor.departmentCode === 'support'
          ? rows
          : [];
      case 'partner_billing':
      case 'admin_settings':
        return actor.departmentCode === 'finance' || actor.departmentCode === 'sales'
          ? rows
          : [];
      case 'support_tickets':
      case 'support_ticket_messages':
      case 'product_queries':
        return actor.departmentCode === 'support' ? rows : [];
      case 'consultations':
      case 'inquiries':
        return actor.departmentCode === 'support' || actor.departmentCode === 'sales'
          ? rows
          : [];
      default:
        return rows;
    }
  }

  // Strictly scoped Employee access
  switch (table) {
    case 'blogs':
      if (actor.departmentCode !== 'marketing') return [];
      // Marketing employees see every published post (read-only) plus their
      // own drafts/submissions — the same rule as the CRM's local backend.
      // Previously only own posts were returned, so the existing Digo-CMS
      // posts were invisible to employees.
      return rows
        .filter((row) => row.status === 'published' || isOwnBlogRow(row, actor))
        .map((row) => {
          // Another author's unapproved edits are private to them and the Lead.
          if (!('pending_revision' in row) || isOwnBlogRow(row, actor)) return row;
          const { pending_revision: _hidden, revision_approved_at: _ra, ...rest } = row;
          return rest;
        });
    case 'careers':
      return actor.departmentCode === 'marketing' || actor.departmentCode === 'hr'
        ? rows
        : [];
    case 'partners':
    case 'reviews':
      return actor.departmentCode === 'marketing' ? rows : [];
    case 'career_applications':
      if (actor.departmentCode !== 'hr') return [];
      return rows.filter((row) => isRowAssignedToActor(row, actor));
    case 'support_tickets':
      if (actor.departmentCode !== 'support') return [];
      return rows.filter((row) => isRowAssignedToActor(row, actor));
    case 'support_ticket_messages':
      if (actor.departmentCode !== 'support') return [];
      return rows.filter(
        (row) => assignedTicketIds?.has(String(row.ticket_id ?? '')) ?? false,
      );
    case 'inquiries':
    case 'consultations':
      if (actor.departmentCode !== 'support' && actor.departmentCode !== 'sales') return [];
      return rows.filter((row) => isRowAssignedToActor(row, actor));
    case 'product_queries':
      if (actor.departmentCode !== 'support') return [];
      return rows.filter((row) => isRowAssignedToActor(row, actor));
    case 'partner_profiles':
    case 'partner_billing':
    case 'partner_contracts':
    case 'partner_kyc':
    case 'partner_onboarding':
    case 'partner_announcements':
    case 'admin_settings':
      return actor.departmentCode === 'finance' ? rows : [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Employee department write allowlist (Phase 0 fix for B3)
// ---------------------------------------------------------------------------

/** Returns true if an employee in actor.departmentCode may write to table. */
export function employeeCanWriteTable(
  table: string,
  actor: BridgeActorContext,
): boolean {
  const dept = actor.departmentCode;
  switch (table) {
    case 'blogs':
    case 'careers':
    case 'partners':
    case 'reviews':
      return dept === 'marketing';
    case 'career_applications':
      return dept === 'hr';
    case 'support_tickets':
    case 'support_ticket_messages':
    case 'product_queries':
      return dept === 'support';
    case 'consultations':
    case 'inquiries':
      return dept === 'support' || dept === 'sales';
    case 'partner_onboarding':
    case 'partner_profiles':
    case 'partner_contracts':
    case 'partner_kyc':
    case 'partner_announcements':
      // Sales employees lack partner_onboarding.manage (Team Lead only) and the
      // read filter already hides these tables from them.
      return dept === 'finance';
    case 'partner_billing':
    case 'admin_settings':
      return dept === 'finance';
    default:
      return false;
  }
}

/** For update/upsert, fetch the current row and verify the employee may touch it. */
export async function verifyEmployeeOwnsRow(
  adminClient: SupabaseClient,
  table: string,
  match: Record<string, unknown>,
  actor: BridgeActorContext,
  assignments: Record<string, Record<string, CmsAssignmentOverlay>> | undefined,
): Promise<boolean> {
  if (!match.id) return false;
  const { data } = await adminClient
    .from(table)
    .select('*')
    .eq('id', match.id as string)
    .limit(1)
    .single();
  if (!data) return false;

  const row = data as Record<string, unknown>;
  const id = String(match.id);
  const overlay = assignments?.[table]?.[id];
  const hydrated: Record<string, unknown> = overlay ? { ...row, ...overlay } : row;

  // Check standard assignment fields
  if (isRowAssignedToActor(hydrated, actor)) return true;

  // For blogs: author_id or author_email match
  if (table === 'blogs') {
    const authorId = String(hydrated.author_id ?? '').trim();
    const authorEmail = String(hydrated.author_email ?? '').trim().toLowerCase();
    return (
      (Boolean(authorId) && authorId === actor.id) ||
      (Boolean(authorEmail) && authorEmail === actor.email)
    );
  }

  return false;
}

// ---------------------------------------------------------------------------
// Token verification
// ---------------------------------------------------------------------------

export async function verifyGoogleTokenInfo(
  token: string,
  googleClientId: string,
): Promise<{ email: string; expiresAt: number } | null> {
  const cached = tokenCache.get(token);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  try {
    const resp = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`,
    );
    if (!resp.ok) return null;
    const info = (await resp.json()) as {
      email?: string;
      email_verified?: string | boolean;
      aud?: string;
      azp?: string;
      exp?: string;
      error?: string;
    };
    if (info.error) return null;
    if (!info.email) return null;
    if (String(info.email_verified).toLowerCase() !== 'true' && info.email_verified !== true)
      return null;

    // audience / authorised party check
    if (googleClientId) {
      const aud = info.aud ?? '';
      const azp = info.azp ?? '';
      if (aud !== googleClientId && azp !== googleClientId) {
        // If no client id configured we can't check — skip to allow dev
        if (googleClientId !== 'unconfigured') return null;
      }
    }

    const expiresAt = info.exp
      ? Number(info.exp) * 1000
      : Date.now() + 50 * 60 * 1000;
    const result = { email: info.email.trim().toLowerCase(), expiresAt };
    tokenCache.set(token, result);
    return result;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Actor resolution (Phase 0: identity from token only)
// ---------------------------------------------------------------------------

export async function resolveActor(
  authHeader: string,
  devTokenHeader: string,
  allowedDomains: string[],
  devQuickLoginEnabled: boolean,
  googleClientId: string,
  readDevDb: () => DevDbRecord,
): Promise<BridgeActorContext> {
  let email: string | null = null;

  // 1. Try Google Bearer token
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      const info = await verifyGoogleTokenInfo(token, googleClientId);
      if (!info) {
        throw new Error('UNAUTHORIZED: Invalid, expired, or wrong-audience Google token.');
      }
      email = info.email;
    }
  }

  // 2. Try dev session token (only when quick-login is enabled)
  if (!email && devTokenHeader) {
    if (!devQuickLoginEnabled) {
      throw new Error(
        'UNAUTHORIZED: SIGN_IN_REQUIRED: Dev quick-login is disabled on this server. Please sign in with Google.',
      );
    }
    const devEmail = verifyDevSessionToken(devTokenHeader);
    if (!devEmail) {
      // Previously reported as "Bearer <google_token> is required", which hid
      // the real cause: the 15-minute dev session token had expired.
      throw new Error(
        'UNAUTHORIZED: TOKEN_EXPIRED: Your dev login session has expired. Please sign in again.',
      );
    }
    email = devEmail;
  }

  if (!email) {
    throw new Error(
      'UNAUTHORIZED: SIGN_IN_REQUIRED: No sign-in token was sent with this request. Please sign in again.',
    );
  }

  // Domain check
  const domain = email.split('@')[1] ?? '';
  if (allowedDomains.length > 0 && !allowedDomains.includes(domain)) {
    throw new Error(`DOMAIN_NOT_ALLOWED: Access denied for @${domain}.`);
  }

  const db = readDevDb();
  const storedProfile = (db.profiles ?? []).find(
    (p) => String(p.email ?? '').trim().toLowerCase() === email,
  );

  if (storedProfile) {
    const status = String(storedProfile.status ?? 'active');
    if (status !== 'active') {
      throw new Error('ACCOUNT_DEACTIVATED: Your CRM account is deactivated.');
    }
    return {
      id: String(storedProfile.id ?? email),
      email: email!,
      fullName: String(storedProfile.full_name ?? email!.split('@')[0]),
      departmentCode: normalizeDeptLocal(storedProfile.department_code ?? storedProfile.role),
      orgRole: resolveOrgRoleLocal(storedProfile),
      status,
    };
  }

  if (isDesignatedAdminLocal(email!)) {
    return {
      id: email!,
      email: email!,
      fullName: email!.split('@')[0],
      departmentCode: 'admin',
      orgRole: 'admin',
      status: 'active',
    };
  }

  throw new Error(
    'EMPLOYEE_NOT_REGISTERED: Access denied. Employee email is not registered in /admin/team.',
  );
}

// ---------------------------------------------------------------------------
// GET /__local_crm_db — strip dev_test_password_hash before sending
// ---------------------------------------------------------------------------

export function sanitizeDbStateForClient(state: DevDbRecord): DevDbRecord {
  const profiles = Array.isArray(state.profiles)
    ? state.profiles.map((p) => {
        const { dev_test_password_hash, ...rest } = p as Record<string, unknown>;
        void dev_test_password_hash; // explicitly dropped
        return rest;
      })
    : state.profiles;
  return { ...state, profiles };
}
