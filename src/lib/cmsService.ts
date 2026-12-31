import { hrApplicationsPath } from '@/lib/hrms/availability';
import { supabase, isSupabaseConfigured, isCmsBridgeEnabled } from './supabase';
import { loadSavedGoogleSession } from './googleAuth';
import {
  departmentDisplayName,
  departmentHomePath,
  hasPermission,
  normalizeDepartmentCode,
  PERMISSIONS,
  resolveDepartmentCode,
  resolveOrgRole,
  resolvePermissions,
} from './rbac';
import type { DepartmentCode, Profile } from '@/types/crm';
import type {
  CmsApplicationStage,
  CmsBlogPost,
  CmsBlogStatus,
  CmsCareer,
  CmsCareerApplication,
  CmsConsultation,
  CmsConsultationStatus,
  CmsInquiry,
  CmsKycDocStatus,
  CmsNotificationItem,
  CmsPartnerAnnouncement,
  CmsPartnerBill,
  CmsPartnerContract,
  CmsPartnerKyc,
  CmsPartnerLogo,
  CmsPartnerOnboardingApp,
  CmsPartnerOnboardingStatus,
  CmsPartnerProfile,
  CmsPartnerReview,
  CmsProductQuery,
  CmsSupportMessage,
  CmsSupportTicket,
  CmsSupportTicketStatus,
} from '@/types/cms';
import { getKathmanduDateString } from './formatters';
import {
  INQUIRY_DEPARTMENTS,
  canAssignThisInquiry,
  evaluateInquiryAssignment,
  isInquiryTeamLead,
  teamLeadInquiryScopeIds,
} from './inquiryAssignment';

const CMS_STORAGE_KEY = 'digo_sales_crm_cms_v2';
const LEGACY_CMS_STORAGE_KEY = 'digo_sales_crm_cms_v1';
const ACTIVE_USER_STORAGE_KEY = 'digo_sales_crm_active_user_v1';
const CRM_DB_STORAGE_KEY = 'digo_sales_crm_db_v5';

export type CmsActorLike = Pick<
  Profile,
  'id' | 'email' | 'full_name' | 'role' | 'department_code' | 'org_role' | 'status'
>;

export interface CmsLocalDatabase {
  blogs: CmsBlogPost[];
  careers: CmsCareer[];
  careerApplications: CmsCareerApplication[];
  partnerLogos: CmsPartnerLogo[];
  partnerReviews: CmsPartnerReview[];
  partnerOnboarding: CmsPartnerOnboardingApp[];
  partnerProfiles: CmsPartnerProfile[];
  partnerAnnouncements: CmsPartnerAnnouncement[];
  supportTickets: CmsSupportTicket[];
  supportMessages: CmsSupportMessage[];
  inquiries: CmsInquiry[];
  consultations: CmsConsultation[];
  productQueries: CmsProductQuery[];
  adminSettings: Record<string, string>;
}

let memoryCmsFallback: CmsLocalDatabase | null = null;

function uid(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createEmptyCmsDatabase(): CmsLocalDatabase {
  return {
    blogs: [],
    careers: [],
    careerApplications: [],
    partnerLogos: [],
    partnerReviews: [],
    partnerOnboarding: [],
    partnerProfiles: [],
    partnerAnnouncements: [],
    supportTickets: [],
    supportMessages: [],
    inquiries: [],
    consultations: [],
    productQueries: [],
    adminSettings: {},
  };
}

export function loadCmsDb(): CmsLocalDatabase {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(LEGACY_CMS_STORAGE_KEY);
      const raw = window.localStorage.getItem(CMS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CmsLocalDatabase>;
        return {
          blogs: parsed.blogs ?? [],
          careers: parsed.careers ?? [],
          careerApplications: parsed.careerApplications ?? [],
          partnerLogos: parsed.partnerLogos ?? [],
          partnerReviews: parsed.partnerReviews ?? [],
          partnerOnboarding: parsed.partnerOnboarding ?? [],
          partnerProfiles: parsed.partnerProfiles ?? [],
          partnerAnnouncements: parsed.partnerAnnouncements ?? [],
          supportTickets: parsed.supportTickets ?? [],
          supportMessages: parsed.supportMessages ?? [],
          inquiries: parsed.inquiries ?? [],
          consultations: parsed.consultations ?? [],
          productQueries: parsed.productQueries ?? [],
          adminSettings: parsed.adminSettings ?? {},
        };
      }
      const empty = createEmptyCmsDatabase();
      window.localStorage.setItem(CMS_STORAGE_KEY, JSON.stringify(empty));
      return empty;
    }
  } catch {
    // fallback to memory
  }
  if (!memoryCmsFallback) {
    memoryCmsFallback = createEmptyCmsDatabase();
  }
  return structuredClone(memoryCmsFallback);
}

export function saveCmsDb(db: CmsLocalDatabase): void {
  memoryCmsFallback = structuredClone(db);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(CMS_STORAGE_KEY, JSON.stringify(db));
    }
  } catch {
    // ignore storage quota errors
  }
  emitCmsUpdated();
}

function emitCmsUpdated(): void {
  // Answers asked for before this change must not be given to anyone asking after it.
  queriesUnderWay.clear();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('cms-data-updated'));
  }
}

export function resetCmsLocalDb(): CmsLocalDatabase {
  const empty = createEmptyCmsDatabase();
  saveCmsDb(empty);
  return empty;
}

function resolveCurrentActor(explicit?: Partial<CmsActorLike> | null): Partial<CmsActorLike> | null {
  if (explicit && (explicit.id || explicit.email || explicit.role)) {
    return explicit;
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const activeId = window.localStorage.getItem(ACTIVE_USER_STORAGE_KEY);
      const rawDb = window.localStorage.getItem(CRM_DB_STORAGE_KEY);
      if (activeId && rawDb) {
        const parsed = JSON.parse(rawDb) as { profiles?: Profile[] };
        const found = (parsed.profiles || []).find((p) => p.id === activeId);
        if (found) return found;
      }
    }
  } catch {
    // ignore storage read errors
  }
  return null;
}

/**
 * True when neither the CMS bridge nor Supabase is enforcing access, i.e. the
 * offline/local store is the only guard. There a missing actor must fail closed.
 */
/** Local-mode read gate: an active actor holding `permission` (Admin holds all). */
function localActorHas(resolved: Partial<CmsActorLike> | null | undefined, permission: string): boolean {
  return Boolean(resolved && isActiveActor(resolved) && hasPermission(actorPermissions(resolved), permission as never));
}

function isOwnBlog(
  blog: { author_id?: string | null; author_email?: string | null },
  actor: Partial<CmsActorLike>,
): boolean {
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  return (
    (Boolean(blog.author_id) && blog.author_id === actor.id) ||
    (Boolean(actorEmail) && String(blog.author_email || '').trim().toLowerCase() === actorEmail)
  );
}

function isLocalCmsMode(): boolean {
  return !isCmsBridgeEnabled && !(isSupabaseConfigured && supabase);
}

/** Permission set of a resolved actor (a profile without status counts as active). */
function actorPermissions(resolved: Partial<CmsActorLike>): ReadonlySet<string> {
  const profile = { ...resolved, status: (resolved as Profile).status ?? 'active' } as Profile;
  return resolvePermissions(profile);
}

function isActiveActor(resolved: Partial<CmsActorLike>): boolean {
  const status = (resolved as Profile).status;
  return !status || status === 'active';
}

/** Resolves the actor and requires it to be active; null only outside local mode. */
function requireCmsActor(actor?: Partial<CmsActorLike> | null): Partial<CmsActorLike> | null {
  const resolved = resolveCurrentActor(actor);
  if (!resolved) {
    if (isLocalCmsMode()) throw new Error('UNAUTHORIZED: Please sign in again.');
    return null;
  }
  if (!isActiveActor(resolved)) throw new Error('ACCOUNT_DEACTIVATED: This account is not active.');
  return resolved;
}

/** Throws unless the (active) actor holds `permission`; Admin holds every code. */
function assertCmsPermission(actor: Partial<CmsActorLike> | null | undefined, permission: string): void {
  const resolved = requireCmsActor(actor);
  if (!resolved) return;
  if (!hasPermission(actorPermissions(resolved), permission as never)) {
    throw new Error('FORBIDDEN: You do not have permission for this action.');
  }
}

function assertNotEmployeeDelete(actor?: Partial<CmsActorLike> | null, permission?: string): void {
  const resolved = requireCmsActor(actor);
  if (!resolved) return;
  if (resolveOrgRole(resolved as Profile) === 'employee') {
    throw new Error('FORBIDDEN: Employees cannot delete records.');
  }
  // A Team Lead may only delete their own department's records.
  if (permission && !hasPermission(actorPermissions(resolved), permission as never)) {
    throw new Error('FORBIDDEN: Only the owning department can delete these records.');
  }
}

function assertCanAssign(actor?: Partial<CmsActorLike> | null, permission?: string): void {
  const resolved = requireCmsActor(actor);
  if (!resolved) return;
  const orgRole = resolveOrgRole(resolved as Profile);
  if (orgRole !== 'admin' && orgRole !== 'team_lead') {
    throw new Error('FORBIDDEN: Only Team Leads or Admin can assign items to team members.');
  }
  if (permission && !hasPermission(actorPermissions(resolved), permission as never)) {
    throw new Error('FORBIDDEN: Team Leads can only assign their own department\'s items.');
  }
}

/**
 * Assignment target for a Support record: an active member of Support (or an
 * Admin). Checked only where the local CRM directory is available.
 */
function assertSupportAssignee(
  assigneeId: string | null | undefined,
  departments: readonly DepartmentCode[] = ['support'],
): void {
  if (!assigneeId || !isLocalCmsMode()) return;
  try {
    const rawDb = typeof window !== 'undefined' ? window.localStorage.getItem(CRM_DB_STORAGE_KEY) : null;
    const profiles = rawDb ? ((JSON.parse(rawDb) as { profiles?: Profile[] }).profiles ?? []) : [];
    const target = profiles.find((p) => p.id === assigneeId);
    if (!target) return;
    const dept = normalizeDepartmentCode(target.department_code ?? target.role);
    if (target.status !== 'active' || (dept !== 'admin' && !departments.includes(dept))) {
      const names = departments.map(departmentDisplayName).join(' or ');
      throw new Error(`FORBIDDEN: These items can only be assigned to an active ${names} team member.`);
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('FORBIDDEN')) throw err;
  }
}

/**
 * A strict employee may only act on rows assigned to them. Team Leads and
 * Admin pass; so does anyone when no actor can be resolved outside local mode.
 */
function assertEmployeeOwnsSupportRow(
  actor: Partial<CmsActorLike> | null | undefined,
  record: { assigned_to?: string | null; assigned_email?: string | null; assigned_admin_email?: string | null } | null | undefined,
): void {
  const resolved = resolveCurrentActor(actor);
  if (!resolved || !record) return;
  if (isStrictEmployee(resolved) && !isAssignedToEmployee(record, resolved)) {
    throw new Error('FORBIDDEN: You can only work on items assigned to you.');
  }
}

function isAssignedToEmployee(
  record: {
    assigned_to?: string | null;
    assigned_email?: string | null;
    assigned_admin_email?: string | null;
  },
  actor: Partial<CmsActorLike>
): boolean {
  const actorId = String(actor.id || '').trim();
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  return (
    (Boolean(actorId) && record.assigned_to === actorId) ||
    (Boolean(actorEmail) && String(record.assigned_email || '').trim().toLowerCase() === actorEmail) ||
    (Boolean(actorEmail) &&
      String(record.assigned_admin_email || '').trim().toLowerCase() === actorEmail)
  );
}

function isStrictEmployee(actor?: Partial<CmsActorLike> | null): actor is Partial<CmsActorLike> {
  // resolveOrgRole, not the raw field: a legacy profile with no org_role is an
  // employee too (e.g. role 'ops' -> Support employee).
  return Boolean(
    actor &&
      resolveOrgRole(actor as Profile) === 'employee' &&
      resolveDepartmentCode(actor as Profile) !== 'admin'
  );
}

function getBridgeHeaders(explicitActor?: Partial<CmsActorLike> | null): Record<string, string> {
  const googleSession = loadSavedGoogleSession();
  const actor = resolveCurrentActor(explicitActor);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  // Phase 0: identity comes from the verified token only.
  // Send Google access token as Bearer; fall back to dev session token.
  if (googleSession?.accessToken) {
    headers.Authorization = `Bearer ${googleSession.accessToken}`;
  } else if (googleSession?.devToken) {
    // Dev quick-login: short-lived server-issued HMAC token
    headers['x-digo-dev-token'] = googleSession.devToken;
  }
  // Keep informational headers for debugging; server ignores them for identity
  const email = (actor?.email || googleSession?.email || '').trim().toLowerCase();
  if (email) headers['x-digo-actor-email'] = email;
  if (actor?.id) headers['x-digo-actor-id'] = actor.id;
  if (actor?.role || actor?.department_code) {
    headers['x-digo-actor-dept'] = normalizeDepartmentCode(actor.department_code ?? actor.role);
  }
  if (actor) {
    headers['x-digo-actor-org-role'] = resolveOrgRole(actor as Profile);
  }
  return headers;
}

async function callCmsBridge<T>(
  payload: Record<string, unknown>,
  actor?: Partial<CmsActorLike> | null,
  _retried = false,
): Promise<T> {
  const resp = await fetch('/__digo_cms_bridge', {
    method: 'POST',
    headers: getBridgeHeaders(actor),
    body: JSON.stringify(payload),
  });
  const { applyRenewedDevToken } = await import('@/lib/googleAuth');
  applyRenewedDevToken(resp);
  const json = (await resp.json().catch(() => ({}))) as { error?: string } & T;

  // On 401 TOKEN_EXPIRED / SIGN_IN_REQUIRED: silently re-acquire a Google
  // access token and retry once; dev quick-login sessions cannot be renewed
  // after expiry, so they sign out with a clear message instead.
  if (
    resp.status === 401 &&
    !_retried &&
    typeof json.error === 'string' &&
    (json.error.includes('TOKEN_EXPIRED') ||
      json.error.includes('SIGN_IN_REQUIRED') ||
      json.error.includes('Invalid, expired'))
  ) {
    try {
      const { reacquireGoogleToken } = await import('@/lib/googleAuth');
      const refreshed = await reacquireGoogleToken();
      if (refreshed) {
        return callCmsBridge<T>(payload, actor, true);
      }
    } catch {
      // fall through to signout below
    }
    // Could not refresh — trigger sign-out via a custom event
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('digo-auth-expired', { detail: { reason: 'TOKEN_EXPIRED' } }));
    }
    throw new Error('Your session has expired. Please sign in again.');
  }

  if (!resp.ok || json.error) {
    throw new Error(json.error || `CMS Bridge request failed (${resp.status}).`);
  }
  return json;
}

/**
 * Queries that just started, so the header, sidebar and page asking the same
 * thing at once share one request. Only a query started within SHARE_MS is
 * shared: news of a change takes longer to arrive, so whoever asks because of
 * that news never gets an answer from before the change.
 */
const SHARE_MS = 100;
const queriesUnderWay = new Map<string, { startedAt: number; answer: Promise<unknown> }>();

async function bridgeQuery<T>(
  params: {
    table: string;
    select?: string;
    eq?: Record<string, unknown>;
    in?: Record<string, unknown[]>;
    order?: { column: string; ascending?: boolean };
    limit?: number;
    single?: boolean;
  },
  actor?: Partial<CmsActorLike> | null
): Promise<T> {
  // The headers carry the session, so two people never share an answer.
  const key = JSON.stringify([getBridgeHeaders(actor), params]);
  const shared = queriesUnderWay.get(key);
  // Every caller gets its own copy, so none can change another's rows.
  if (shared && Date.now() - shared.startedAt < SHARE_MS) return structuredClone((await shared.answer) as T);
  const answer = callCmsBridge<{ data: T }>({ action: 'query', ...params }, actor).then((res) => res.data);
  const entry = { startedAt: Date.now(), answer };
  queriesUnderWay.set(key, entry);
  try {
    return structuredClone(await answer);
  } finally {
    if (queriesUnderWay.get(key) === entry) queriesUnderWay.delete(key);
  }
}

/** Escalated tickets only, without their messages: for the sidebar count and the bell. */
function listEscalatedTickets(actor: Partial<CmsActorLike> | null): Promise<CmsSupportTicket[]> {
  return bridgeQuery<CmsSupportTicket[]>(
    { table: 'support_tickets', eq: { status: 'escalated' }, order: { column: 'last_message_at', ascending: false } },
    actor
  );
}

/** The blog columns a save writes, without the article text (`content`), which is most of a list's size. */
const BLOG_LIST_COLUMNS =
  'id, title, slug, category, status, featured_image_url, meta_title, meta_description, description, author_name, show_on_solution, show_on_academy, created_at';

/** The employee's own tickets (the bridge returns only those), without messages: for the bell. */
function listOwnTickets(actor: Partial<CmsActorLike> | null): Promise<CmsSupportTicket[]> {
  return bridgeQuery<CmsSupportTicket[]>(
    { table: 'support_tickets', order: { column: 'last_message_at', ascending: false } },
    actor
  );
}

async function bridgeMutate<T>(
  params: {
    op: 'insert' | 'update' | 'upsert' | 'delete';
    table: string;
    payload?: Record<string, unknown>;
    match?: Record<string, unknown>;
    onConflict?: string;
    single?: boolean;
    /** Blogs: this publish approves the author's pending revision. */
    approveRevision?: boolean;
  },
  actor?: Partial<CmsActorLike> | null
): Promise<T> {
  const res = await callCmsBridge<{ data: T }>({ action: 'mutate', ...params }, actor);
  emitCmsUpdated();
  return res.data;
}

async function bridgeSignedUrl(
  bucket: string,
  path: string,
  expiresIn = 3600,
  actor?: Partial<CmsActorLike> | null
): Promise<string> {
  const res = await callCmsBridge<{ signedUrl: string }>(
    { action: 'storageSignedUrl', bucket, path, expiresIn },
    actor
  );
  return res.signedUrl;
}

async function bridgeUploadBlob(
  bucket: string,
  path: string,
  blob: Blob,
  contentType: string,
  upsert = true,
  actor?: Partial<CmsActorLike> | null
): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  const base64Data = btoa(binary);
  const res = await callCmsBridge<{ publicUrl: string }>(
    { action: 'storageUpload', bucket, path, contentType, base64Data, upsert },
    actor
  );
  return res.publicUrl;
}

async function bridgeInvokeFunction(
  functionName: string,
  body: Record<string, unknown>,
  actor?: Partial<CmsActorLike> | null
): Promise<unknown> {
  const res = await callCmsBridge<{ data: unknown }>(
    { action: 'invokeFunction', functionName, body },
    actor
  );
  return res.data;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      resolve(URL.createObjectURL(file));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

function canActorPublishBlog(
  actor?: Pick<Profile, 'role' | 'department_code' | 'org_role' | 'status'> | null
): boolean {
  if (!actor) return false;
  const granted = resolvePermissions(actor);
  return (
    resolveDepartmentCode(actor as Profile) === 'admin' ||
    hasPermission(granted, PERMISSIONS.BLOG_PUBLISH)
  );
}

function normalizeTicketRows(
  tickets: CmsSupportTicket[],
  messages: CmsSupportMessage[],
  profiles: Array<{ id: string; company_name?: string; email?: string | null }>
): CmsSupportTicket[] {
  const profileMap = new Map(profiles.map((p) => [p.id, p]));
  return tickets
    .map((t) => {
      const msgs = (t.support_ticket_messages || messages.filter((m) => m.ticket_id === t.id))
        .slice()
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      const partnerMsg = msgs.find((m) => m.sender_type === 'partner' && m.sender_name);
      const profile = t.partner_id ? profileMap.get(t.partner_id) || null : null;
      return {
        ...t,
        partner_profiles:
          t.partner_profiles ||
          profile ||
          (partnerMsg ? { company_name: partnerMsg.sender_name || 'Partner', email: null } : null),
        message_count: msgs.length,
        last_sender_type: msgs[0]?.sender_type || null,
        last_partner_sender_name: partnerMsg?.sender_name || null,
      };
    })
    .sort((a, b) => new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime());
}

export const cmsService = {
  resetLocalDb: resetCmsLocalDb,

  // -------------------------------------------------------------------------
  // BLOGS
  // -------------------------------------------------------------------------
  /** Lists leave out the article text (`content` is empty); `getBlog` reads it. */
  async listBlogs(actor?: Partial<CmsActorLike> | null): Promise<CmsBlogPost[]> {
    const resolvedActor = resolveCurrentActor(actor);
    if (isCmsBridgeEnabled) {
      const blogs = await bridgeQuery<CmsBlogPost[]>(
        { table: 'blogs', select: BLOG_LIST_COLUMNS, order: { column: 'created_at', ascending: false } },
        resolvedActor
      );
      return blogs.map((blog) => ({ ...blog, content: '' }));
    }
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('blogs')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as CmsBlogPost[];
    }
    const db = loadCmsDb();
    let list = [...db.blogs];
    if (isStrictEmployee(resolvedActor)) {
      const actorEmail = (resolvedActor.email || '').toLowerCase();
      const actorName = (resolvedActor.full_name || '').toLowerCase();
      list = list.filter(
        (b) =>
          b.status === 'published' ||
          (b.author_id && b.author_id === resolvedActor.id) ||
          (b.author_email && b.author_email.toLowerCase() === actorEmail) ||
          (b.author_name && actorName && b.author_name.toLowerCase() === actorName)
      );
    }
    return list.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  },

  async getBlog(id: string, actor?: Partial<CmsActorLike> | null): Promise<CmsBlogPost | null> {
    const resolvedActor = resolveCurrentActor(actor);
    if (isCmsBridgeEnabled) {
      return bridgeQuery<CmsBlogPost>(
        { table: 'blogs', eq: { id }, single: true },
        resolvedActor
      );
    }
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.from('blogs').select('*').eq('id', id).single();
      if (error) throw error;
      return data as CmsBlogPost;
    }
    const db = loadCmsDb();
    const blog = db.blogs.find((b) => b.id === id) || null;
    // Same scope as listBlogs: an employee sees published posts and their own.
    if (blog && isStrictEmployee(resolvedActor) && blog.status !== 'published' && !isOwnBlog(blog, resolvedActor)) {
      return null;
    }
    return blog;
  },

  async saveBlog(
    payload: Omit<CmsBlogPost, 'id' | 'created_at'> & { id?: string },
    actor?: Partial<CmsActorLike> | null,
    options?: { existingStatus?: CmsBlogStatus; approveRevision?: boolean }
  ): Promise<CmsBlogPost> {
    const resolvedActor = resolveCurrentActor(actor);
    const nextStatus: CmsBlogStatus = payload.status || 'draft';
    // An author re-saving their own already-live post keeps it published;
    // that is an edit, not a new publish (the server re-checks ownership).
    // The local store is its own server: read the stored status instead of
    // trusting the caller's existingStatus, and keep employees on their own posts.
    const storedBlog = isLocalCmsMode() && payload.id ? loadCmsDb().blogs.find((b) => b.id === payload.id) : undefined;
    if (storedBlog && isStrictEmployee(resolvedActor) && !isOwnBlog(storedBlog, resolvedActor)) {
      throw new Error('FORBIDDEN: You can only edit your own blog drafts.');
    }
    const keepsLivePost = isLocalCmsMode()
      ? storedBlog?.status === 'published'
      : Boolean(payload.id) && options?.existingStatus === 'published';
    if (
      nextStatus === 'published' &&
      !keepsLivePost &&
      resolvedActor &&
      !canActorPublishBlog(resolvedActor as Profile)
    ) {
      throw new Error('PERMISSION_DENIED: Only Marketing Team Lead or Admin (blog.publish) can publish blog posts.');
    }
    // Writing any blog (draft or review) needs blog.write from an active actor.
    assertCmsPermission(resolvedActor, PERMISSIONS.BLOG_WRITE);

    // Authorship is stamped only when creating a post; edits keep the
    // original author (the server enforces this for employees as well).
    const stampedPayload = {
      ...payload,
      ...(payload.id
        ? {}
        : {
            author_email: payload.author_email ?? resolvedActor?.email ?? null,
            author_id: payload.author_id ?? resolvedActor?.id ?? null,
          }),
      show_on_solution: payload.show_on_solution !== false,
      show_on_academy: Boolean(payload.show_on_academy),
    };

    if (isCmsBridgeEnabled) {
      return bridgeMutate<CmsBlogPost>(
        {
          op: payload.id ? 'upsert' : 'insert',
          table: 'blogs',
          payload: payload.id ? { ...stampedPayload, id: payload.id } : stampedPayload,
          single: true,
          approveRevision: options?.approveRevision === true,
        },
        resolvedActor
      );
    }

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('blogs')
        .upsert(payload.id ? { ...stampedPayload, id: payload.id } : stampedPayload)
        .select()
        .single();
      // Supabase errors are plain objects: wrap them so the editor shows the reason.
      if (error) throw new Error(error.message);
      return data as CmsBlogPost;
    }

    const db = loadCmsDb();
    const now = new Date().toISOString();
    if (payload.id) {
      const idx = db.blogs.findIndex((b) => b.id === payload.id);
      if (idx >= 0) {
        const existing = db.blogs[idx];
        if (isStrictEmployee(resolvedActor)) {
          const sameAuthor =
            (existing.author_id && existing.author_id === resolvedActor.id) ||
            (existing.author_email &&
              resolvedActor.email &&
              existing.author_email.toLowerCase() === resolvedActor.email.toLowerCase()) ||
            (existing.author_name &&
              resolvedActor.full_name &&
              existing.author_name.toLowerCase() === resolvedActor.full_name.toLowerCase());
          if (!sameAuthor) {
            throw new Error('FORBIDDEN: Employees can only edit their own blog drafts.');
          }
        }
        const updated: CmsBlogPost = {
          ...existing,
          ...stampedPayload,
          id: payload.id,
          updated_at: now,
        };
        db.blogs[idx] = updated;
        saveCmsDb(db);
        return updated;
      }
    }
    const created: CmsBlogPost = {
      ...stampedPayload,
      id: payload.id || uid('blog'),
      created_at: now,
      updated_at: now,
    };
    db.blogs.unshift(created);
    saveCmsDb(db);
    return created;
  },

  /**
   * Marketing Lead / Admin decision on an author's pending changes to a live
   * post: send them back with a note, or discard them. (Approving is a normal
   * publish via saveBlog with { approveRevision: true }.)
   */
  async reviewBlogRevision(
    id: string,
    decision: 'request_changes' | 'discard',
    note: string,
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    if (!isCmsBridgeEnabled) {
      throw new Error('Reviewing changes to live posts requires the CMS bridge (dev server).');
    }
    await callCmsBridge({ action: 'blogRevision', id, decision, note }, resolveCurrentActor(actor));
    emitCmsUpdated();
  },

  async deleteBlog(id: string, actor?: Partial<CmsActorLike> | null): Promise<void> {
    assertNotEmployeeDelete(actor, PERMISSIONS.BLOG_PUBLISH);
    if (isCmsBridgeEnabled) {
      await bridgeMutate({ op: 'delete', table: 'blogs', match: { id } }, actor);
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('blogs').delete().eq('id', id);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.blogs = db.blogs.filter((b) => b.id !== id);
    saveCmsDb(db);
  },

  async uploadBlogImage(
    file: File,
    folder: 'blog-posts' | 'partner-logos' | 'reviewer-images' | 'dm-assets' = 'blog-posts'
  ): Promise<string> {
    const ext = file.name.split('.').pop() || 'png';
    const filePath = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
    if (isCmsBridgeEnabled) {
      return bridgeUploadBlob('blog-images', filePath, file, file.type || 'image/png', true);
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.storage.from('blog-images').upload(filePath, file);
      if (error) throw error;
      const { data } = supabase.storage.from('blog-images').getPublicUrl(filePath);
      return data.publicUrl;
    }
    return fileToDataUrl(file);
  },

  // -------------------------------------------------------------------------
  // CAREERS & APPLICATIONS
  // -------------------------------------------------------------------------
  async listCareers(actor?: Partial<CmsActorLike> | null): Promise<CmsCareer[]> {
    if (isCmsBridgeEnabled) {
      return bridgeQuery<CmsCareer[]>(
        { table: 'careers', order: { column: 'created_at', ascending: false } },
        actor
      );
    }
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('careers')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as CmsCareer[];
    }
    const db = loadCmsDb();
    return [...db.careers].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  },

  async getCareer(id: string, actor?: Partial<CmsActorLike> | null): Promise<CmsCareer | null> {
    if (isCmsBridgeEnabled) {
      return bridgeQuery<CmsCareer>({ table: 'careers', eq: { id }, single: true }, actor);
    }
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.from('careers').select('*').eq('id', id).single();
      if (error) throw error;
      return data as CmsCareer;
    }
    const db = loadCmsDb();
    return db.careers.find((c) => c.id === id) || null;
  },

  async saveCareer(
    payload: Omit<CmsCareer, 'id' | 'created_at'> & { id?: string },
    actor?: Partial<CmsActorLike> | null
  ): Promise<CmsCareer> {
    assertCmsPermission(actor, PERMISSIONS.CAREER_MANAGE);
    if (isCmsBridgeEnabled) {
      return bridgeMutate<CmsCareer>(
        {
          op: payload.id ? 'upsert' : 'insert',
          table: 'careers',
          payload: payload.id ? { ...payload, id: payload.id } : payload,
          single: true,
        },
        actor
      );
    }
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('careers')
        .upsert(payload.id ? { ...payload, id: payload.id } : payload)
        .select()
        .single();
      if (error) throw error;
      return data as CmsCareer;
    }
    const db = loadCmsDb();
    const now = new Date().toISOString();
    if (payload.id) {
      const idx = db.careers.findIndex((c) => c.id === payload.id);
      if (idx >= 0) {
        const updated: CmsCareer = { ...db.careers[idx], ...payload, id: payload.id, updated_at: now };
        db.careers[idx] = updated;
        saveCmsDb(db);
        return updated;
      }
    }
    const created: CmsCareer = {
      ...payload,
      id: payload.id || uid('car'),
      created_at: now,
      updated_at: now,
    };
    db.careers.unshift(created);
    saveCmsDb(db);
    return created;
  },

  async toggleCareerActive(
    id: string,
    isActive: boolean,
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    assertCmsPermission(actor, PERMISSIONS.CAREER_MANAGE);
    if (isCmsBridgeEnabled) {
      await bridgeMutate(
        { op: 'update', table: 'careers', payload: { is_active: isActive }, match: { id } },
        actor
      );
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('careers').update({ is_active: isActive }).eq('id', id);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.careers = db.careers.map((c) => (c.id === id ? { ...c, is_active: isActive } : c));
    saveCmsDb(db);
  },

  async deleteCareer(id: string, actor?: Partial<CmsActorLike> | null): Promise<void> {
    assertNotEmployeeDelete(actor, PERMISSIONS.CAREER_MANAGE);
    if (isCmsBridgeEnabled) {
      await bridgeMutate({ op: 'delete', table: 'careers', match: { id } }, actor);
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('careers').delete().eq('id', id);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.careers = db.careers.filter((c) => c.id !== id);
    saveCmsDb(db);
  },

  async listCareerApplications(
    careerId?: string,
    actor?: Partial<CmsActorLike> | null
  ): Promise<CmsCareerApplication[]> {
    const resolvedActor = resolveCurrentActor(actor);
    if (isCmsBridgeEnabled) {
      const applications = await bridgeQuery<CmsCareerApplication[]>(
        {
          table: 'career_applications',
          eq: careerId ? { career_id: careerId } : undefined,
          order: { column: 'created_at', ascending: false },
        },
        resolvedActor
      );
      const careerIds = [...new Set(applications.map((a) => a.career_id).filter(Boolean))];
      if (!careerIds.length) return applications;
      // The bridge only accepts plain column lists, so job titles are a second query.
      const careers = await bridgeQuery<Array<{ id: string; title: string }>>(
        { table: 'careers', select: 'id, title', in: { id: careerIds } },
        resolvedActor
      );
      const titles = new Map(careers.map((c) => [c.id, c.title]));
      return applications.map((a) => ({ ...a, careers: { title: titles.get(a.career_id) || 'Unknown Role' } }));
    }
    if (isSupabaseConfigured && supabase) {
      let query = supabase
        .from('career_applications')
        .select('*, careers (title)')
        .order('created_at', { ascending: false });
      if (careerId) query = query.eq('career_id', careerId);
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as CmsCareerApplication[];
    }
    if (!localActorHas(resolvedActor, PERMISSIONS.JOB_APPLICATION_MANAGE)) return [];
    const db = loadCmsDb();
    const careerMap = new Map(db.careers.map((c) => [c.id, c.title]));
    return db.careerApplications
      .filter((a) => (!careerId ? true : a.career_id === careerId))
      .filter((a) => (isStrictEmployee(resolvedActor) ? isAssignedToEmployee(a, resolvedActor) : true))
      .map((a) => ({
        ...a,
        careers: a.careers || { title: careerMap.get(a.career_id) || 'Unknown Role' },
      }))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  },

  async updateCareerApplicationStage(
    id: string,
    stage: CmsApplicationStage,
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    if (isCmsBridgeEnabled) {
      await bridgeMutate(
        { op: 'update', table: 'career_applications', payload: { status: stage }, match: { id } },
        actor
      );
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('career_applications')
        .update({ status: stage })
        .eq('id', id);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.careerApplications = db.careerApplications.map((a) =>
      a.id === id ? { ...a, status: stage } : a
    );
    saveCmsDb(db);
  },

  async assignCareerApplication(
    id: string,
    params: { assignedTo: string | null; assignedName?: string | null; assignedEmail?: string | null },
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    assertCanAssign(actor, PERMISSIONS.JOB_APPLICATION_MANAGE);
    const payload = {
      assigned_to: params.assignedTo,
      assigned_name: params.assignedName ?? null,
      assigned_email: params.assignedEmail ?? null,
    };
    if (isCmsBridgeEnabled) {
      await bridgeMutate(
        { op: 'update', table: 'career_applications', payload, match: { id } },
        actor
      );
      return;
    }
    const db = loadCmsDb();
    db.careerApplications = db.careerApplications.map((a) =>
      a.id === id ? { ...a, ...payload } : a
    );
    saveCmsDb(db);
  },

  async deleteCareerApplication(id: string, actor?: Partial<CmsActorLike> | null): Promise<void> {
    assertNotEmployeeDelete(actor, PERMISSIONS.JOB_APPLICATION_MANAGE);
    if (isCmsBridgeEnabled) {
      await bridgeMutate({ op: 'delete', table: 'career_applications', match: { id } }, actor);
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('career_applications').delete().eq('id', id);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.careerApplications = db.careerApplications.filter((a) => a.id !== id);
    saveCmsDb(db);
  },

  // -------------------------------------------------------------------------
  // MARKETING PARTNERS & REVIEWS
  // -------------------------------------------------------------------------
  async listPartnerLogos(actor?: Partial<CmsActorLike> | null): Promise<CmsPartnerLogo[]> {
    if (isCmsBridgeEnabled) {
      return bridgeQuery<CmsPartnerLogo[]>(
        { table: 'partners', order: { column: 'created_at', ascending: false } },
        actor
      );
    }
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('partners')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as CmsPartnerLogo[];
    }
    const db = loadCmsDb();
    return [...db.partnerLogos].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  },

  async savePartnerLogo(
    payload: { id?: string | null; name: string; logo_url: string },
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    assertCmsPermission(actor, PERMISSIONS.PARTNER_LISTING_MANAGE);
    if (isCmsBridgeEnabled) {
      const body = { name: payload.name, logo_url: payload.logo_url };
      await bridgeMutate(
        {
          op: payload.id ? 'update' : 'insert',
          table: 'partners',
          payload: body,
          match: payload.id ? { id: payload.id } : undefined,
        },
        actor
      );
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const body = { name: payload.name, logo_url: payload.logo_url };
      const { error } = payload.id
        ? await supabase.from('partners').update(body).eq('id', payload.id)
        : await supabase.from('partners').insert([body]);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    if (payload.id) {
      db.partnerLogos = db.partnerLogos.map((p) =>
        p.id === payload.id ? { ...p, name: payload.name, logo_url: payload.logo_url } : p
      );
    } else {
      db.partnerLogos.unshift({
        id: uid('logo'),
        name: payload.name,
        logo_url: payload.logo_url,
        created_at: new Date().toISOString(),
      });
    }
    saveCmsDb(db);
  },

  async deletePartnerLogo(id: string, actor?: Partial<CmsActorLike> | null): Promise<void> {
    assertNotEmployeeDelete(actor, PERMISSIONS.PARTNER_LISTING_MANAGE);
    if (isCmsBridgeEnabled) {
      await bridgeMutate({ op: 'delete', table: 'partners', match: { id } }, actor);
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('partners').delete().eq('id', id);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.partnerLogos = db.partnerLogos.filter((p) => p.id !== id);
    saveCmsDb(db);
  },

  async listPartnerReviews(actor?: Partial<CmsActorLike> | null): Promise<CmsPartnerReview[]> {
    if (isCmsBridgeEnabled) {
      return bridgeQuery<CmsPartnerReview[]>(
        { table: 'reviews', order: { column: 'created_at', ascending: false } },
        actor
      );
    }
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('reviews')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as CmsPartnerReview[];
    }
    const db = loadCmsDb();
    return [...db.partnerReviews].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  },

  async savePartnerReview(
    payload: {
      id?: string | null;
      company_name: string;
      reviewer_name: string;
      image: string;
      content: string;
    },
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    assertCmsPermission(actor, PERMISSIONS.PARTNER_LISTING_MANAGE);
    const body = {
      company_name: payload.company_name,
      reviewer_name: payload.reviewer_name,
      image: payload.image,
      content: payload.content,
    };
    if (isCmsBridgeEnabled) {
      await bridgeMutate(
        {
          op: payload.id ? 'update' : 'insert',
          table: 'reviews',
          payload: body,
          match: payload.id ? { id: payload.id } : undefined,
        },
        actor
      );
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = payload.id
        ? await supabase.from('reviews').update(body).eq('id', payload.id)
        : await supabase.from('reviews').insert([body]);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    if (payload.id) {
      db.partnerReviews = db.partnerReviews.map((r) =>
        r.id === payload.id ? { ...r, ...body } : r
      );
    } else {
      db.partnerReviews.unshift({
        id: uid('rev'),
        ...body,
        created_at: new Date().toISOString(),
      });
    }
    saveCmsDb(db);
  },

  async deletePartnerReview(id: string, actor?: Partial<CmsActorLike> | null): Promise<void> {
    assertNotEmployeeDelete(actor, PERMISSIONS.PARTNER_LISTING_MANAGE);
    if (isCmsBridgeEnabled) {
      await bridgeMutate({ op: 'delete', table: 'reviews', match: { id } }, actor);
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('reviews').delete().eq('id', id);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.partnerReviews = db.partnerReviews.filter((r) => r.id !== id);
    saveCmsDb(db);
  },

  // -------------------------------------------------------------------------
  // PARTNER ONBOARDING, PORTAL, AGREEMENTS & ANNOUNCEMENTS
  // -------------------------------------------------------------------------
  async listPartnerOnboardingApps(actor?: Partial<CmsActorLike> | null): Promise<CmsPartnerOnboardingApp[]> {
    if (isCmsBridgeEnabled) {
      return bridgeQuery<CmsPartnerOnboardingApp[]>(
        { table: 'partner_onboarding', order: { column: 'created_at', ascending: false } },
        actor
      );
    }
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('partner_onboarding')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as CmsPartnerOnboardingApp[];
    }
    const db = loadCmsDb();
    return [...db.partnerOnboarding].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  },

  async updatePartnerOnboardingStatus(
    app: CmsPartnerOnboardingApp,
    newStatus: CmsPartnerOnboardingStatus,
    actor?: Partial<CmsActorLike> | null
  ): Promise<{ warning?: string }> {
    let warning: string | undefined;
    if (isCmsBridgeEnabled) {
      if (newStatus === 'approved') {
        const addressText = app.address || '';
        const nameMatch = addressText.match(/Name:\s*(.*)/);
        const designationMatch = addressText.match(/Designation:\s*(.*)/);
        const addressMatch = addressText.match(/Address:\s*([\s\S]*)/);
        await bridgeInvokeFunction(
          'approve-partner',
          {
            email: app.email,
            companyName: app.companyName,
            fullName: nameMatch ? nameMatch[1].trim() : '',
            designation: designationMatch ? designationMatch[1].trim() : '',
            phone: app.phone,
            companyAddress: addressMatch ? addressMatch[1].trim() : addressText,
          },
          actor
        );
      }
      await bridgeMutate(
        {
          op: 'update',
          table: 'partner_onboarding',
          payload: { status: newStatus },
          match: { id: app.id },
        },
        actor
      );
      return {};
    }

    if (isSupabaseConfigured && supabase) {
      if (newStatus === 'approved') {
        const addressText = app.address || '';
        const nameMatch = addressText.match(/Name:\s*(.*)/);
        const designationMatch = addressText.match(/Designation:\s*(.*)/);
        const addressMatch = addressText.match(/Address:\s*([\s\S]*)/);
        const { error: invokeError } = await supabase.functions.invoke('approve-partner', {
          body: {
            email: app.email,
            companyName: app.companyName,
            fullName: nameMatch ? nameMatch[1].trim() : '',
            designation: designationMatch ? designationMatch[1].trim() : '',
            phone: app.phone,
            companyAddress: addressMatch ? addressMatch[1].trim() : addressText,
          },
        });
        if (invokeError) {
          throw new Error(`Partner approval Edge Function failed: ${invokeError.message}`);
        }
      }
      const { error } = await supabase
        .from('partner_onboarding')
        .update({ status: newStatus })
        .eq('id', app.id);
      if (error) throw error;
      return {};
    }

    const db = loadCmsDb();
    db.partnerOnboarding = db.partnerOnboarding.map((item) =>
      item.id === app.id ? { ...item, status: newStatus } : item
    );
    if (
      newStatus === 'approved' &&
      !db.partnerProfiles.some((p) => p.email.toLowerCase() === app.email.toLowerCase())
    ) {
      db.partnerProfiles.unshift({
        id: uid('partner'),
        company_name: app.companyName,
        email: app.email,
        company_address: app.address || '',
        onboarding_status: 'in_progress',
        agreement_status: 'draft',
        partner_discount_rate: 0,
        created_at: new Date().toISOString(),
        partner_kyc: [],
        partner_contracts: [],
        partner_billing: [],
      });
      warning = 'Created partner portal profile locally (sending credential emails requires the Supabase Edge Function).';
    }
    saveCmsDb(db);
    return { warning };
  },

  async deletePartnerOnboardingApp(id: string, actor?: Partial<CmsActorLike> | null): Promise<void> {
    assertNotEmployeeDelete(actor, PERMISSIONS.PARTNER_ONBOARDING_MANAGE);
    if (isCmsBridgeEnabled) {
      await bridgeMutate({ op: 'delete', table: 'partner_onboarding', match: { id } }, actor);
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('partner_onboarding').delete().eq('id', id);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.partnerOnboarding = db.partnerOnboarding.filter((a) => a.id !== id);
    saveCmsDb(db);
  },

  async listPartnerProfiles(actor?: Partial<CmsActorLike> | null): Promise<CmsPartnerProfile[]> {
    if (isCmsBridgeEnabled) {
      // The bridge rejects PostgREST embeds ("(*)") in select strings, so load
      // the profiles flat and attach their child rows with separate queries.
      const profiles =
        (await bridgeQuery<CmsPartnerProfile[]>(
          {
            table: 'partner_profiles',
            select: '*',
            order: { column: 'created_at', ascending: false },
          },
          actor
        )) || [];
      if (profiles.length === 0) return profiles;
      const partnerIds = profiles.map((p) => p.id);
      const loadChildren = async <T extends { partner_id?: string }>(table: string): Promise<T[]> => {
        try {
          return (await bridgeQuery<T[]>({ table, select: '*', in: { partner_id: partnerIds } }, actor)) || [];
        } catch {
          // A child table the actor cannot read must not hide the partner list.
          return [];
        }
      };
      const [kyc, billing, contracts] = await Promise.all([
        loadChildren<CmsPartnerKyc>('partner_kyc'),
        loadChildren<CmsPartnerBill>('partner_billing'),
        loadChildren<CmsPartnerContract>('partner_contracts'),
      ]);
      const byPartner = <T extends { partner_id?: string }>(rows: T[], id: string) =>
        rows.filter((r) => r.partner_id === id);
      return profiles.map((p) => ({
        ...p,
        partner_kyc: byPartner(kyc, p.id),
        partner_billing: byPartner(billing, p.id),
        partner_contracts: byPartner(contracts, p.id),
      }));
    }
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('partner_profiles')
        .select('*, partner_kyc (*), partner_billing (*), partner_contracts (*)')
        .order('created_at', { ascending: false });
      if (error) {
        const { data: fallback, error: fbErr } = await supabase
          .from('partner_profiles')
          .select('*')
          .order('created_at', { ascending: false });
        if (fbErr) throw fbErr;
        return (fallback || []) as CmsPartnerProfile[];
      }
      return (data || []) as CmsPartnerProfile[];
    }
    {
      const localActor = resolveCurrentActor(actor);
      if (
        !localActorHas(localActor, PERMISSIONS.PARTNER_ONBOARDING_MANAGE) &&
        !localActorHas(localActor, PERMISSIONS.INVOICE_MANAGE)
      ) {
        return [];
      }
    }
    const db = loadCmsDb();
    return [...db.partnerProfiles].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  },

  async listPartnerContracts(
    partnerId: string,
    actor?: Partial<CmsActorLike> | null
  ): Promise<CmsPartnerContract[]> {
    if (isCmsBridgeEnabled) {
      return bridgeQuery<CmsPartnerContract[]>(
        {
          table: 'partner_contracts',
          eq: { partner_id: partnerId },
          order: { column: 'created_at', ascending: false },
        },
        actor
      );
    }
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('partner_contracts')
        .select('*')
        .eq('partner_id', partnerId)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as CmsPartnerContract[];
    }
    const db = loadCmsDb();
    return [...(db.partnerProfiles.find((p) => p.id === partnerId)?.partner_contracts || [])];
  },

  async updatePartnerKycDocStatus(
    partnerId: string,
    kycId: string,
    docType: 'company_logo' | 'digital_signature',
    status: CmsKycDocStatus,
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    if (isCmsBridgeEnabled) {
      await bridgeMutate(
        {
          op: 'update',
          table: 'partner_kyc',
          payload: { [`${docType}_status`]: status },
          match: { id: kycId },
        },
        actor
      );
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('partner_kyc')
        .update({ [`${docType}_status`]: status })
        .eq('id', kycId);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.partnerProfiles = db.partnerProfiles.map((p) => {
      if (p.id !== partnerId) return p;
      const list = Array.isArray(p.partner_kyc)
        ? p.partner_kyc
        : p.partner_kyc
          ? [p.partner_kyc]
          : [];
      const updated = list.map((k) =>
        k.id === kycId ? { ...k, [`${docType}_status`]: status } : k
      );
      return { ...p, partner_kyc: updated };
    });
    saveCmsDb(db);
  },

  async savePartnerDiscount(
    partnerId: string,
    discountRate: number,
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    if (isCmsBridgeEnabled) {
      await bridgeMutate(
        {
          op: 'update',
          table: 'partner_profiles',
          payload: { partner_discount_rate: discountRate },
          match: { id: partnerId },
        },
        actor
      );
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('partner_profiles')
        .update({ partner_discount_rate: discountRate })
        .eq('id', partnerId);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.partnerProfiles = db.partnerProfiles.map((p) =>
      p.id === partnerId ? { ...p, partner_discount_rate: discountRate } : p
    );
    saveCmsDb(db);
  },

  async approvePartnerAgreement(
    partner: Pick<CmsPartnerProfile, 'id' | 'email' | 'company_name' | 'partner_discount_rate'>,
    discountRate?: number,
    actor?: Partial<CmsActorLike> | null
  ): Promise<{ emailSent: boolean }> {
    const rate = discountRate ?? partner.partner_discount_rate ?? 0;
    const now = new Date().toISOString();

    if (isCmsBridgeEnabled) {
      await bridgeMutate(
        {
          op: 'update',
          table: 'partner_profiles',
          payload: {
            agreement_status: 'approved',
            onboarding_status: 'approved',
            onboarding_approved_at: now,
            partner_discount_rate: rate,
          },
          match: { id: partner.id },
        },
        actor
      );
      let emailSent = false;
      try {
        await bridgeInvokeFunction(
          'approve-partner',
          {
            action: 'send_welcome_partner',
            email: partner.email,
            companyName: partner.company_name,
            partnerDiscountRate: rate,
          },
          actor
        );
        emailSent = true;
      } catch {
        emailSent = false;
      }
      return { emailSent };
    }

    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('partner_profiles')
        .update({
          agreement_status: 'approved',
          onboarding_status: 'approved',
          onboarding_approved_at: now,
          partner_discount_rate: rate,
        })
        .eq('id', partner.id);
      if (error) throw error;

      let emailSent = false;
      try {
        const { error: fnErr } = await supabase.functions.invoke('approve-partner', {
          body: {
            action: 'send_welcome_partner',
            email: partner.email,
            companyName: partner.company_name,
            partnerDiscountRate: rate,
          },
        });
        emailSent = !fnErr;
      } catch {
        emailSent = false;
      }
      return { emailSent };
    }

    const db = loadCmsDb();
    db.partnerProfiles = db.partnerProfiles.map((p) =>
      p.id === partner.id
        ? {
            ...p,
            agreement_status: 'approved',
            onboarding_status: 'approved',
            onboarding_approved_at: now,
            partner_discount_rate: rate,
          }
        : p
    );
    saveCmsDb(db);
    return { emailSent: false };
  },

  async sendPartnerKycReview(params: {
    partnerId: string;
    email: string;
    companyName: string;
    incorrectItems: string[];
    notes: string;
  }): Promise<{ reasonText: string; emailSent: boolean }> {
    const reasonText =
      params.incorrectItems.length > 0
        ? `Incorrect items: ${params.incorrectItems.join(', ')}.${
            params.notes.trim() ? ` Note: ${params.notes.trim()}` : ''
          }`
        : params.notes.trim();

    if (isCmsBridgeEnabled) {
      await bridgeMutate({
        op: 'update',
        table: 'partner_profiles',
        payload: {
          agreement_status: 'rejected',
          onboarding_status: 'in_progress',
          onboarding_rejection_reason: reasonText,
        },
        match: { id: params.partnerId },
      });
      let emailSent = false;
      try {
        await bridgeInvokeFunction('approve-partner', {
          action: 'send_kyc_review',
          email: params.email,
          companyName: params.companyName,
          incorrectItems: params.incorrectItems,
          notes: params.notes.trim(),
        });
        emailSent = true;
      } catch {
        emailSent = false;
      }
      return { reasonText, emailSent };
    }

    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('partner_profiles')
        .update({
          agreement_status: 'rejected',
          onboarding_status: 'in_progress',
          onboarding_rejection_reason: reasonText,
        })
        .eq('id', params.partnerId);
      if (error) throw error;

      let emailSent = false;
      try {
        const { error: fnErr } = await supabase.functions.invoke('approve-partner', {
          body: {
            action: 'send_kyc_review',
            email: params.email,
            companyName: params.companyName,
            incorrectItems: params.incorrectItems,
            notes: params.notes.trim(),
          },
        });
        emailSent = !fnErr;
      } catch {
        emailSent = false;
      }
      return { reasonText, emailSent };
    }

    const db = loadCmsDb();
    db.partnerProfiles = db.partnerProfiles.map((p) =>
      p.id === params.partnerId
        ? {
            ...p,
            agreement_status: 'rejected',
            onboarding_status: 'in_progress',
            onboarding_rejection_reason: reasonText,
          }
        : p
    );
    saveCmsDb(db);
    return { reasonText, emailSent: false };
  },

  async hidePartnerMsa(partnerId: string, actor?: Partial<CmsActorLike> | null): Promise<void> {
    if (isCmsBridgeEnabled) {
      await bridgeMutate(
        {
          op: 'update',
          table: 'partner_profiles',
          payload: { agreement_status: 'hidden' },
          match: { id: partnerId },
        },
        actor
      );
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('partner_profiles')
        .update({ agreement_status: 'hidden' })
        .eq('id', partnerId);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.partnerProfiles = db.partnerProfiles.map((p) =>
      p.id === partnerId ? { ...p, agreement_status: 'hidden' } : p
    );
    saveCmsDb(db);
  },

  async uploadSignedPartnerAgreement(params: {
    partnerId: string;
    title: string;
    startDate: string;
    file: File;
  }): Promise<CmsPartnerContract> {
    const cleanFileName = params.file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
    const title = params.title.trim() || 'Signed Physical Agreement';
    const startDate = params.startDate || getKathmanduDateString();

    if (isCmsBridgeEnabled) {
      const filePath = `signed-agreements/${params.partnerId}/agreement_${Date.now()}_${cleanFileName}`;
      const publicUrl = await bridgeUploadBlob(
        'partner-documents',
        filePath,
        params.file,
        params.file.type || 'application/pdf',
        true
      );
      const newContract = await bridgeMutate<CmsPartnerContract>({
        op: 'insert',
        table: 'partner_contracts',
        payload: {
          partner_id: params.partnerId,
          template_type: 'signed_physical',
          title,
          status: 'active',
          start_date: startDate,
          document_url: publicUrl,
          contract_url: publicUrl,
          file_url: publicUrl,
          contract_data: {
            uploaded_by: 'admin',
            original_file_name: params.file.name,
            file_size: params.file.size,
            uploaded_at: new Date().toISOString(),
          },
        },
        single: true,
      });
      await bridgeMutate({
        op: 'update',
        table: 'partner_profiles',
        payload: { signed_agreement_url: publicUrl },
        match: { id: params.partnerId },
      });
      return newContract;
    }

    if (isSupabaseConfigured && supabase) {
      const filePath = `signed-agreements/${params.partnerId}/agreement_${Date.now()}_${cleanFileName}`;
      const { error: upErr } = await supabase.storage
        .from('partner-documents')
        .upload(filePath, params.file, { upsert: true, contentType: 'application/pdf' });
      if (upErr) throw upErr;

      const {
        data: { publicUrl },
      } = supabase.storage.from('partner-documents').getPublicUrl(filePath);

      const { data: newContract, error: insErr } = await supabase
        .from('partner_contracts')
        .insert([
          {
            partner_id: params.partnerId,
            template_type: 'signed_physical',
            title,
            status: 'active',
            start_date: startDate,
            document_url: publicUrl,
            contract_url: publicUrl,
            file_url: publicUrl,
            contract_data: {
              uploaded_by: 'admin',
              original_file_name: params.file.name,
              file_size: params.file.size,
              uploaded_at: new Date().toISOString(),
            },
          },
        ])
        .select()
        .single();
      if (insErr) throw insErr;

      await supabase
        .from('partner_profiles')
        .update({ signed_agreement_url: publicUrl })
        .eq('id', params.partnerId);

      return newContract as CmsPartnerContract;
    }

    const fileUrl = URL.createObjectURL(params.file);
    const created: CmsPartnerContract = {
      id: uid('cnt'),
      partner_id: params.partnerId,
      template_type: 'signed_physical',
      title,
      status: 'active',
      start_date: startDate,
      document_url: fileUrl,
      contract_url: fileUrl,
      file_url: fileUrl,
      contract_data: {
        uploaded_by: 'admin',
        original_file_name: params.file.name,
        file_size: params.file.size,
        uploaded_at: new Date().toISOString(),
      },
      created_at: new Date().toISOString(),
    };
    const db = loadCmsDb();
    db.partnerProfiles = db.partnerProfiles.map((p) =>
      p.id === params.partnerId
        ? {
            ...p,
            signed_agreement_url: fileUrl,
            partner_contracts: [created, ...(p.partner_contracts || [])],
          }
        : p
    );
    saveCmsDb(db);
    return created;
  },

  async deletePartnerContract(
    partnerId: string,
    contractId: string,
    actor?: Partial<CmsActorLike> | null
  ): Promise<string | null> {
    assertNotEmployeeDelete(actor);
    if (isCmsBridgeEnabled) {
      await bridgeMutate(
        { op: 'delete', table: 'partner_contracts', match: { id: contractId } },
        actor
      );
      const remaining = await this.listPartnerContracts(partnerId, actor);
      const next = remaining.find((c) => c.template_type === 'signed_physical' || c.document_url);
      const nextUrl = next?.document_url || null;
      await bridgeMutate(
        {
          op: 'update',
          table: 'partner_profiles',
          payload: { signed_agreement_url: nextUrl },
          match: { id: partnerId },
        },
        actor
      );
      return nextUrl;
    }

    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('partner_contracts').delete().eq('id', contractId);
      if (error) throw error;
      const remaining = await this.listPartnerContracts(partnerId);
      const next = remaining.find((c) => c.template_type === 'signed_physical' || c.document_url);
      const nextUrl = next?.document_url || null;
      await supabase
        .from('partner_profiles')
        .update({ signed_agreement_url: nextUrl })
        .eq('id', partnerId);
      return nextUrl;
    }

    const db = loadCmsDb();
    let nextUrl: string | null = null;
    db.partnerProfiles = db.partnerProfiles.map((p) => {
      if (p.id !== partnerId) return p;
      const remaining = (p.partner_contracts || []).filter((c) => c.id !== contractId);
      const next = remaining.find((c) => c.template_type === 'signed_physical' || c.document_url);
      nextUrl = next?.document_url || null;
      return { ...p, partner_contracts: remaining, signed_agreement_url: nextUrl };
    });
    saveCmsDb(db);
    return nextUrl;
  },

  async deletePartnerAccount(partnerId: string, actor?: Partial<CmsActorLike> | null): Promise<void> {
    assertNotEmployeeDelete(actor);
    if (isCmsBridgeEnabled) {
      await bridgeInvokeFunction('approve-partner', { action: 'delete_partner', userId: partnerId }, actor);
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.functions.invoke('approve-partner', {
        body: { action: 'delete_partner', userId: partnerId },
      });
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.partnerProfiles = db.partnerProfiles.filter((p) => p.id !== partnerId);
    saveCmsDb(db);
  },

  async openPartnerDocument(rawUrl: string): Promise<void> {
    if (!rawUrl) return;
    if (rawUrl.includes('partner-documents')) {
      const match = rawUrl.match(/partner-documents\/(.+)$/);
      if (match && match[1]) {
        const path = decodeURIComponent(match[1].split('?')[0]);
        if (isCmsBridgeEnabled) {
          try {
            const signedUrl = await bridgeSignedUrl('partner-documents', path, 3600);
            if (signedUrl) {
              window.open(signedUrl, '_blank', 'noopener,noreferrer');
              return;
            }
          } catch {
            // fallback to rawUrl
          }
        } else if (isSupabaseConfigured && supabase) {
          try {
            const { data, error } = await supabase.storage
              .from('partner-documents')
              .createSignedUrl(path, 3600);
            if (data?.signedUrl && !error) {
              window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
              return;
            }
          } catch {
            // fallback to rawUrl
          }
        }
      }
    }
    window.open(rawUrl, '_blank', 'noopener,noreferrer');
  },

  async listPartnerAnnouncements(actor?: Partial<CmsActorLike> | null): Promise<CmsPartnerAnnouncement[]> {
    if (isCmsBridgeEnabled) {
      return bridgeQuery<CmsPartnerAnnouncement[]>(
        { table: 'partner_announcements', order: { column: 'created_at', ascending: false } },
        actor
      );
    }
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('partner_announcements')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) {
        if (error.code === '42P01') return [];
        throw error;
      }
      return (data || []) as CmsPartnerAnnouncement[];
    }
    const db = loadCmsDb();
    return [...db.partnerAnnouncements].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  },

  async savePartnerAnnouncement(
    payload: {
      id?: string | null;
      title: string;
      content: string;
      type: string;
      status: 'active' | 'inactive';
    },
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    const body = {
      title: payload.title,
      content: payload.content,
      type: payload.type,
      status: payload.status,
    };
    if (isCmsBridgeEnabled) {
      await bridgeMutate(
        {
          op: payload.id ? 'update' : 'insert',
          table: 'partner_announcements',
          payload: body,
          match: payload.id ? { id: payload.id } : undefined,
        },
        actor
      );
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = payload.id
        ? await supabase.from('partner_announcements').update(body).eq('id', payload.id)
        : await supabase.from('partner_announcements').insert([body]);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    if (payload.id) {
      db.partnerAnnouncements = db.partnerAnnouncements.map((a) =>
        a.id === payload.id ? { ...a, ...body } : a
      );
    } else {
      db.partnerAnnouncements.unshift({
        id: uid('ann'),
        ...body,
        created_at: new Date().toISOString(),
      });
    }
    saveCmsDb(db);
  },

  async deletePartnerAnnouncement(id: string, actor?: Partial<CmsActorLike> | null): Promise<void> {
    assertNotEmployeeDelete(actor);
    if (isCmsBridgeEnabled) {
      await bridgeMutate({ op: 'delete', table: 'partner_announcements', match: { id } }, actor);
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('partner_announcements').delete().eq('id', id);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.partnerAnnouncements = db.partnerAnnouncements.filter((a) => a.id !== id);
    saveCmsDb(db);
  },

  // -------------------------------------------------------------------------
  // PARTNER BILLING & ADMIN SETTINGS
  // -------------------------------------------------------------------------
  async getUnpaidFollowupDays(): Promise<number> {
    if (isCmsBridgeEnabled) {
      try {
        const rows = await bridgeQuery<Array<{ setting_value?: string }>>({
          table: 'admin_settings',
          select: 'setting_value',
          eq: { setting_key: 'unpaid_followup_days' },
        });
        if (rows[0]?.setting_value) return parseInt(String(rows[0].setting_value), 10) || 7;
      } catch {
        // default 7
      }
      return 7;
    }
    if (isSupabaseConfigured && supabase) {
      try {
        const { data } = await supabase
          .from('admin_settings')
          .select('setting_value')
          .eq('setting_key', 'unpaid_followup_days')
          .single();
        if (data?.setting_value) return parseInt(String(data.setting_value), 10) || 7;
      } catch {
        // default 7
      }
      return 7;
    }
    const db = loadCmsDb();
    return parseInt(db.adminSettings.unpaid_followup_days || '7', 10) || 7;
  },

  async saveUnpaidFollowupDays(days: number): Promise<void> {
    // Disabled: the CRM never writes Digo CMS billing data or emails partners.
    // Bills are created through src/lib/partnerBilling (dedicated CRM project).
    throw new Error('Billing settings belong to Digo CMS and are read-only in the CRM.');
  },

  async listPartnerBills(partnerId: string): Promise<CmsPartnerBill[]> {
    if (isCmsBridgeEnabled) {
      return bridgeQuery<CmsPartnerBill[]>({
        table: 'partner_billing',
        eq: { partner_id: partnerId },
        order: { column: 'created_at', ascending: false },
      });
    }
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('partner_billing')
        .select('*')
        .eq('partner_id', partnerId)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as CmsPartnerBill[];
    }
    const db = loadCmsDb();
    const bills = db.partnerProfiles.find((p) => p.id === partnerId)?.partner_billing || [];
    return [...bills].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  },

  async savePartnerBill(
    partnerId: string,
    bill: Omit<CmsPartnerBill, 'id' | 'partner_id' | 'created_at'> & { id?: string | null }
  ): Promise<{ bill: CmsPartnerBill; emailSent: boolean }> {
    // Disabled: the CRM never writes Digo CMS billing data or emails partners.
    // Bills are created through src/lib/partnerBilling (dedicated CRM project).
    throw new Error('Partner bills from Digo CMS are read-only in the CRM, and the CRM does not email partners. Create and manage bills in Invoices & Billing.');
  },

  async updatePartnerBillStatus(
    partnerId: string,
    billId: string,
    paymentStatus: CmsPartnerBill['payment_status']
  ): Promise<{ emailSent: boolean }> {
    // Disabled: the CRM never writes Digo CMS billing data or emails partners.
    // Bills are created through src/lib/partnerBilling (dedicated CRM project).
    throw new Error('Partner bills from Digo CMS are read-only in the CRM, and the CRM does not email partners. Create and manage bills in Invoices & Billing.');
  },

  async attachPartnerBillFile(params: {
    partnerId: string;
    billId: string;
    uploadType: 'aws' | 'invoice' | 'final_invoice';
    fileOrBlob: Blob;
    filename: string;
  }): Promise<{ publicUrl: string; emailSent: boolean }> {
    // Disabled: the CRM never writes Digo CMS billing data or emails partners.
    // Bills are created through src/lib/partnerBilling (dedicated CRM project).
    throw new Error('Partner bills from Digo CMS are read-only in the CRM, and the CRM does not email partners. Create and manage bills in Invoices & Billing.');
  },

  async syncCleanedAwsInvoiceToPartner(params: {
    partnerId: string;
    invoiceNum: string;
    billingPeriod: string;
    subtotal: number;
    tax: number;
    grandTotal: number;
    creditsRemoved: number;
    discountsRemoved: number;
    pdfBlob: Blob;
  }): Promise<CmsPartnerBill> {
    // Disabled: the CRM never writes Digo CMS billing data or emails partners.
    // Bills are created through src/lib/partnerBilling (dedicated CRM project).
    throw new Error('Partner bills from Digo CMS are read-only in the CRM, and the CRM does not email partners. Create and manage bills in Invoices & Billing.');
  },

  async triggerBillingEmail(partnerId: string, action: string, documentUrl: string): Promise<boolean> {
    // Partner billing emails are never sent from the CRM (see server/cmsBridge.ts BLOCKED_CMS_FUNCTIONS).
    return false;
  },

  // -------------------------------------------------------------------------
  // SUPPORT TICKETS & CONVERSATION THREADS
  // -------------------------------------------------------------------------
  async getEscalatedTicketCount(actor?: Partial<CmsActorLike> | null): Promise<number> {
    if (isCmsBridgeEnabled) {
      try {
        return (await listEscalatedTickets(resolveCurrentActor(actor))).length;
      } catch {
        return 0;
      }
    }
    if (isSupabaseConfigured && supabase) {
      try {
        const { count, error } = await supabase
          .from('support_tickets')
          .select('*', { count: 'exact', head: true })
          .eq('status', 'escalated');
        if (!error && typeof count === 'number') return count;
      } catch {
        return 0;
      }
      return 0;
    }
    const list = await this.listSupportTickets(actor);
    return list.filter((t) => t.status === 'escalated').length;
  },

  async listSupportTickets(actor?: Partial<CmsActorLike> | null): Promise<CmsSupportTicket[]> {
    const resolvedActor = resolveCurrentActor(actor);
    if (isCmsBridgeEnabled) {
      const rawTickets = await bridgeQuery<CmsSupportTicket[]>(
        {
          table: 'support_tickets',
          order: { column: 'last_message_at', ascending: false },
        },
        resolvedActor
      );
      // The bridge only accepts plain column lists, so messages are a second query.
      const messages = rawTickets.length
        ? await bridgeQuery<CmsSupportMessage[]>(
            {
              table: 'support_ticket_messages',
              select: 'id, ticket_id, sender_type, sender_name, created_at',
              in: { ticket_id: rawTickets.map((t) => t.id) },
            },
            resolvedActor
          )
        : [];
      const partnerIds = [...new Set(rawTickets.map((t) => t.partner_id).filter(Boolean))] as string[];
      let profiles: Array<{ id: string; company_name?: string; email?: string | null }> = [];
      if (partnerIds.length > 0 && resolveOrgRole(resolvedActor as Profile) !== 'employee') {
        try {
          profiles = await bridgeQuery<Array<{ id: string; company_name?: string; email?: string | null }>>(
            {
              table: 'partner_profiles',
              select: 'id, company_name, email',
              in: { id: partnerIds },
            },
            resolvedActor
          );
        } catch {
          profiles = [];
        }
      }
      return normalizeTicketRows(rawTickets, messages, profiles);
    }

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('support_tickets')
        .select('*, support_ticket_messages (id, sender_type, sender_name, created_at)')
        .order('last_message_at', { ascending: false });
      if (error) {
        if (error.code === '42P01') return [];
        throw error;
      }
      const rawTickets = (data || []) as CmsSupportTicket[];
      const partnerIds = [...new Set(rawTickets.map((t) => t.partner_id).filter(Boolean))] as string[];
      let profiles: Array<{ id: string; company_name?: string; email?: string | null }> = [];
      if (partnerIds.length > 0) {
        const { data: profilesData } = await supabase
          .from('partner_profiles')
          .select('id, company_name, email')
          .in('id', partnerIds);
        profiles = (profilesData || []) as typeof profiles;
      }
      return normalizeTicketRows(rawTickets, [], profiles);
    }

    // Local store: only active ticket.manage holders (Support, Admin) read tickets.
    if (!localActorHas(resolvedActor, PERMISSIONS.TICKET_MANAGE)) return [];
    const db = loadCmsDb();
    const scoped = isStrictEmployee(resolvedActor)
      ? db.supportTickets.filter((t) => isAssignedToEmployee(t, resolvedActor))
      : db.supportTickets;
    return normalizeTicketRows(scoped, db.supportMessages, db.partnerProfiles);
  },

  async getSupportTicketDetail(
    id: string,
    actor?: Partial<CmsActorLike> | null
  ): Promise<{ ticket: CmsSupportTicket; messages: CmsSupportMessage[] }> {
    const resolvedActor = resolveCurrentActor(actor);
    if (isCmsBridgeEnabled) {
      const [t, msgs] = await Promise.all([
        bridgeQuery<CmsSupportTicket>(
          { table: 'support_tickets', eq: { id }, single: true },
          resolvedActor
        ),
        bridgeQuery<CmsSupportMessage[]>(
          {
            table: 'support_ticket_messages',
            eq: { ticket_id: id },
            order: { column: 'created_at', ascending: true },
          },
          resolvedActor
        ),
      ]);
      let partnerProfile: { id?: string; company_name?: string; email?: string | null } | null = null;
      if (t.partner_id && resolveOrgRole(resolvedActor as Profile) !== 'employee') {
        try {
          const profs = await bridgeQuery<Array<{ id?: string; company_name?: string; email?: string | null }>>(
            { table: 'partner_profiles', select: 'id, company_name, email', eq: { id: t.partner_id } },
            resolvedActor
          );
          partnerProfile = profs[0] || null;
        } catch {
          partnerProfile = null;
        }
      }
      return {
        ticket: { ...t, partner_profiles: partnerProfile },
        messages: msgs || [],
      };
    }

    if (isSupabaseConfigured && supabase) {
      const [ticketRes, msgsRes] = await Promise.all([
        supabase.from('support_tickets').select('*').eq('id', id).single(),
        supabase
          .from('support_ticket_messages')
          .select('*')
          .eq('ticket_id', id)
          .order('created_at', { ascending: true }),
      ]);
      if (ticketRes.error || !ticketRes.data) {
        throw ticketRes.error || new Error('Ticket not found');
      }
      if (msgsRes.error) throw msgsRes.error;
      const t = ticketRes.data as CmsSupportTicket;
      let partnerProfile: { id?: string; company_name?: string; email?: string | null } | null = null;
      if (t.partner_id) {
        const { data: prof } = await supabase
          .from('partner_profiles')
          .select('id, company_name, email')
          .eq('id', t.partner_id)
          .maybeSingle();
        partnerProfile = prof || null;
      }
      return {
        ticket: { ...t, partner_profiles: partnerProfile },
        messages: (msgsRes.data || []) as CmsSupportMessage[],
      };
    }

    if (!localActorHas(resolvedActor, PERMISSIONS.TICKET_MANAGE)) {
      throw new Error('FORBIDDEN: You do not have access to support tickets.');
    }
    const db = loadCmsDb();
    const ticket = db.supportTickets.find((t) => t.id === id);
    if (!ticket) {
      throw new Error('Ticket not found');
    }
    if (isStrictEmployee(resolvedActor) && !isAssignedToEmployee(ticket, resolvedActor)) {
      throw new Error('FORBIDDEN: You can only view support tickets assigned to you.');
    }
    const partner = ticket.partner_id
      ? db.partnerProfiles.find((p) => p.id === ticket.partner_id)
      : undefined;
    const messages = db.supportMessages
      .filter((m) => m.ticket_id === id)
      .slice()
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    return {
      ticket: {
        ...ticket,
        partner_profiles:
          ticket.partner_profiles ||
          (partner ? { id: partner.id, company_name: partner.company_name, email: partner.email } : null),
      },
      messages,
    };
  },

  async assignSupportTicket(
    ticketId: string,
    params: { assignedEmail: string | null; assignedTo?: string | null; assignedName?: string | null },
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    assertCanAssign(actor, PERMISSIONS.TICKET_MANAGE);
    assertSupportAssignee(params.assignedTo);
    const updates = {
      assigned_admin_email: params.assignedEmail,
      assigned_to: params.assignedTo ?? null,
      assigned_name: params.assignedName ?? null,
    };
    if (isCmsBridgeEnabled) {
      // The bridge records assigned_at itself (see assignmentTimeFor).
      await bridgeMutate(
        {
          op: 'update',
          table: 'support_tickets',
          payload: updates,
          match: { id: ticketId },
        },
        actor
      );
      return;
    }
    const db = loadCmsDb();
    const assignerId = resolveCurrentActor(actor)?.id;
    db.supportTickets = db.supportTickets.map((t) => {
      if (t.id !== ticketId) return t;
      if (updates.assigned_to === (t.assigned_to ?? null)) return { ...t, ...updates };
      const notify = updates.assigned_to && updates.assigned_to !== assignerId;
      return { ...t, ...updates, assigned_at: notify ? new Date().toISOString() : null };
    });
    saveCmsDb(db);
  },

  async updateSupportTicketStatus(
    ticket: CmsSupportTicket,
    newStatus: CmsSupportTicketStatus
  ): Promise<{ updates: Partial<CmsSupportTicket>; systemMessage: CmsSupportMessage | null }> {
    // Support (ticket.manage) only; employees only on tickets assigned to them.
    assertCmsPermission(null, PERMISSIONS.TICKET_MANAGE);
    assertEmployeeOwnsSupportRow(null, ticket);
    const nowIso = new Date().toISOString();
    // Never touches the assignment: the bridge rejects employees who send it.
    const updates: Partial<CmsSupportTicket> = {
      status: newStatus,
      handler_mode: 'human',
      resolved_at: newStatus === 'resolved' || newStatus === 'closed' ? nowIso : null,
      last_message_at: nowIso,
    };

    const labelMap: Partial<Record<CmsSupportTicketStatus, string>> = {
      in_progress: 'Ticket marked In Progress by Digo Support.',
      waiting_for_partner: 'Ticket marked Waiting for Partner by Digo Support.',
      resolved: 'Ticket marked as Resolved by Digo Support.',
      closed: 'Ticket Closed by Digo Support.',
      escalated: 'Ticket reopened as Escalated by Digo Support.',
    };
    const msgBody = labelMap[newStatus] || `Ticket status updated to ${newStatus.replace(/_/g, ' ')}.`;

    if (isCmsBridgeEnabled) {
      await bridgeMutate({
        op: 'update',
        table: 'support_tickets',
        payload: updates as Record<string, unknown>,
        match: { id: ticket.id },
      });
      const sysMsg = await bridgeMutate<CmsSupportMessage | null>({
        op: 'insert',
        table: 'support_ticket_messages',
        payload: {
          ticket_id: ticket.id,
          sender_type: 'system',
          sender_name: 'Ticket Status',
          message: msgBody,
        },
        single: true,
      });
      return { updates, systemMessage: sysMsg || null };
    }

    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('support_tickets').update(updates).eq('id', ticket.id);
      if (error) throw error;
      const { data: sysMsg } = await supabase
        .from('support_ticket_messages')
        .insert({
          ticket_id: ticket.id,
          sender_type: 'system',
          sender_name: 'Ticket Status',
          message: msgBody,
        })
        .select('*')
        .single();
      return { updates, systemMessage: (sysMsg as CmsSupportMessage) || null };
    }

    const db = loadCmsDb();
    db.supportTickets = db.supportTickets.map((t) =>
      t.id === ticket.id ? { ...t, ...updates } : t
    );
    const sysMsg: CmsSupportMessage = {
      id: uid('msg'),
      ticket_id: ticket.id,
      sender_type: 'system',
      sender_name: 'Ticket Status',
      message: msgBody,
      created_at: nowIso,
    };
    db.supportMessages.push(sysMsg);
    saveCmsDb(db);
    return { updates, systemMessage: sysMsg };
  },

  async takeOverSupportTicketFromAi(
    ticket: CmsSupportTicket,
    actor?: Partial<CmsActorLike> | null
  ): Promise<{ updates: Partial<CmsSupportTicket>; systemMessage: CmsSupportMessage | null }> {
    // Support only. An employee may take over an unassigned ticket or their own.
    assertCmsPermission(null, PERMISSIONS.TICKET_MANAGE);
    if (ticket.assigned_to || ticket.assigned_admin_email) {
      assertEmployeeOwnsSupportRow(null, ticket);
    }
    const nowIso = new Date().toISOString();
    const taker = resolveCurrentActor(actor);
    // Whoever takes over becomes the agent, in every assignment field at once.
    // Left alone when the ticket is already theirs (employees may not send it).
    const assignment: Partial<CmsSupportTicket> =
      taker && !isAssignedToEmployee(ticket, taker)
        ? {
            assigned_to: taker.id ?? null,
            assigned_name: (taker as Partial<Profile>).fullName || (taker as Partial<Profile>).full_name || taker.email || null,
            assigned_admin_email: taker.email ?? null,
          }
        : {};
    const updates: Partial<CmsSupportTicket> = {
      ...assignment,
      handler_mode: 'human',
      status: 'in_progress',
      escalated_at: ticket.escalated_at || nowIso,
      last_message_at: nowIso,
    };

    if (isCmsBridgeEnabled) {
      await bridgeMutate({
        op: 'update',
        table: 'support_tickets',
        payload: updates as Record<string, unknown>,
        match: { id: ticket.id },
      });
      const sysMsg = await bridgeMutate<CmsSupportMessage | null>({
        op: 'insert',
        table: 'support_ticket_messages',
        payload: {
          ticket_id: ticket.id,
          sender_type: 'system',
          sender_name: 'Support Routing',
          message: 'Digo Support Team joined this conversation.',
        },
        single: true,
      });
      return { updates, systemMessage: sysMsg || null };
    }

    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('support_tickets').update(updates).eq('id', ticket.id);
      if (error) throw error;
      const { data: sysMsg } = await supabase
        .from('support_ticket_messages')
        .insert({
          ticket_id: ticket.id,
          sender_type: 'system',
          sender_name: 'Support Routing',
          message: 'Digo Support Team joined this conversation.',
        })
        .select('*')
        .single();
      return { updates, systemMessage: (sysMsg as CmsSupportMessage) || null };
    }

    const db = loadCmsDb();
    db.supportTickets = db.supportTickets.map((t) =>
      t.id === ticket.id ? { ...t, ...updates } : t
    );
    const sysMsg: CmsSupportMessage = {
      id: uid('msg'),
      ticket_id: ticket.id,
      sender_type: 'system',
      sender_name: 'Support Routing',
      message: 'Digo Support Team joined this conversation.',
      created_at: nowIso,
    };
    db.supportMessages.push(sysMsg);
    saveCmsDb(db);
    return { updates, systemMessage: sysMsg };
  },

  async sendSupportReply(params: {
    ticket: CmsSupportTicket;
    message: string;
    actorId?: string | null;
  }): Promise<{ message: CmsSupportMessage; updates: Partial<CmsSupportTicket> }> {
    assertCmsPermission(null, PERMISSIONS.TICKET_MANAGE);
    assertEmployeeOwnsSupportRow(null, params.ticket);
    const nowIso = new Date().toISOString();
    // Replying does not reassign the ticket.
    const updates: Partial<CmsSupportTicket> = {
      handler_mode: 'human',
      status: 'waiting_for_partner',
      last_message_at: nowIso,
      resolved_at: null,
    };

    if (isCmsBridgeEnabled) {
      const insertedMsg = await bridgeMutate<CmsSupportMessage>({
        op: 'insert',
        table: 'support_ticket_messages',
        payload: {
          ticket_id: params.ticket.id,
          sender_type: 'admin',
          sender_id: params.actorId || null,
          sender_name: 'Digo Support',
          message: params.message.trim(),
        },
        single: true,
      });
      await bridgeMutate({
        op: 'update',
        table: 'support_tickets',
        payload: updates as Record<string, unknown>,
        match: { id: params.ticket.id },
      });
      return { message: insertedMsg, updates };
    }

    if (isSupabaseConfigured && supabase) {
      const { data: insertedMsg, error: msgError } = await supabase
        .from('support_ticket_messages')
        .insert({
          ticket_id: params.ticket.id,
          sender_type: 'admin',
          sender_id: params.actorId || null,
          sender_name: 'Digo Support',
          message: params.message.trim(),
        })
        .select('*')
        .single();
      if (msgError) throw msgError;

      const { error: ticketError } = await supabase
        .from('support_tickets')
        .update(updates)
        .eq('id', params.ticket.id);
      if (ticketError) throw ticketError;

      return { message: insertedMsg as CmsSupportMessage, updates };
    }

    const db = loadCmsDb();
    const msg: CmsSupportMessage = {
      id: uid('msg'),
      ticket_id: params.ticket.id,
      sender_type: 'admin',
      sender_id: params.actorId || null,
      sender_name: 'Digo Support',
      message: params.message.trim(),
      created_at: nowIso,
    };
    db.supportMessages.push(msg);
    db.supportTickets = db.supportTickets.map((t) =>
      t.id === params.ticket.id ? { ...t, ...updates } : t
    );
    saveCmsDb(db);
    return { message: msg, updates };
  },

  async openSupportAttachment(path: string): Promise<void> {
    if (isCmsBridgeEnabled) {
      const signedUrl = await bridgeSignedUrl('support-attachments', path, 3600);
      if (!signedUrl) {
        throw new Error('Could not open attachment');
      }
      window.open(signedUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.storage
        .from('support-attachments')
        .createSignedUrl(path, 3600);
      if (error || !data?.signedUrl) {
        throw new Error('Could not open attachment');
      }
      window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    window.open(path, '_blank', 'noopener,noreferrer');
  },

  // -------------------------------------------------------------------------
  // INQUIRIES, CONSULTATIONS & PRODUCT QUERIES
  // -------------------------------------------------------------------------
  /**
   * @param options.profiles Active directory, used to scope a non-manage Team
   *   Lead (e.g. Sales TL) to inquiries held by themselves or their own team.
   */
  async listInquiries(
    actor?: Partial<CmsActorLike> | null,
    options?: { profiles?: Profile[] }
  ): Promise<CmsInquiry[]> {
    const resolvedActor = resolveCurrentActor(actor);
    const granted = resolvePermissions(resolvedActor as Profile);
    const isAdmin = resolveDepartmentCode(resolvedActor as Profile) === 'admin';
    const canManageAll = isAdmin || hasPermission(granted, PERMISSIONS.INQUIRY_MANAGE);
    const canViewAssigned = hasPermission(granted, PERMISSIONS.INQUIRY_VIEW_ASSIGNED);

    if (!canManageAll && !canViewAssigned) return [];

    // Who a scoped viewer may see: just themselves, or (team lead) their team.
    // Employees stay on their own queue even when their department manages inquiries.
    const viewsAll = canManageAll && !isStrictEmployee(resolvedActor);
    // The Sales Team Lead hands out new website inquiries.
    const seesUnassigned = isInquiryTeamLead(resolvedActor as Profile);
    const scopeIds: string[] | null =
      viewsAll || !resolvedActor?.id
        ? null
        : seesUnassigned
          ? teamLeadInquiryScopeIds(resolvedActor as Profile, options?.profiles || [])
          : [resolvedActor.id];
    const inScope = (inq: CmsInquiry) =>
      !scopeIds ||
      (seesUnassigned && !inq.assigned_to) ||
      (Boolean(inq.assigned_to) && scopeIds.includes(String(inq.assigned_to))) ||
      (resolvedActor ? isAssignedToEmployee(inq, resolvedActor) : false);

    if (isCmsBridgeEnabled) {
      const rows = await bridgeQuery<CmsInquiry[]>(
        { table: 'inquiries', order: { column: 'created_at', ascending: false } },
        resolvedActor
      );
      return rows.filter(inScope);
    }

    if (isSupabaseConfigured && supabase) {
      let query = supabase.from('inquiries').select('*').order('created_at', { ascending: false });
      if (scopeIds) {
        query = seesUnassigned
          ? query.or(`assigned_to.is.null,assigned_to.in.(${scopeIds.join(',')})`)
          : query.in('assigned_to', scopeIds);
      }
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as CmsInquiry[];
    }

    const db = loadCmsDb();
    return db.inquiries
      .filter(inScope)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  },

  async updateInquiry(
    id: string,
    updates: {
      status?: string;
      assigned_to?: string | null;
      assigned_name?: string | null;
      assigned_email?: string | null;
      transfer_reason?: string | null;
      transferred_by?: string | null;
      transferred_by_name?: string | null;
      transferred_from_department?: string | null;
      transferred_at?: string | null;
    },
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    if ('assigned_to' in updates || 'assigned_email' in updates || 'transfer_reason' in updates) {
      assertCanAssign(actor);
    }
    if (isCmsBridgeEnabled) {
      await bridgeMutate(
        {
          op: 'update',
          table: 'inquiries',
          payload: updates as Record<string, unknown>,
          match: { id },
        },
        actor
      );
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { assigned_name: _ignored, ...dbUpdates } = updates;
      const { error } = await supabase.from('inquiries').update(dbUpdates).eq('id', id);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    assertEmployeeOwnsSupportRow(actor, db.inquiries.find((inq) => inq.id === id));
    db.inquiries = db.inquiries.map((inq) => (inq.id === id ? { ...inq, ...updates } : inq));
    saveCmsDb(db);
  },

  /**
   * Assigns an inquiry. Team Leads may pick anyone in their own department, or
   * hand it to another inquiry department's Team Lead with a reason (stored on
   * the inquiry). Returns the fields written so callers can update local state.
   */
  async assignInquiry(
    inquiry: Pick<CmsInquiry, 'id' | 'assigned_to'>,
    params: { target: Profile | null; reason?: string | null; profiles?: Profile[] },
    actor?: Partial<CmsActorLike> | null
  ): Promise<Partial<CmsInquiry>> {
    const resolvedActor = resolveCurrentActor(actor) as Profile | null;
    if (!resolvedActor) {
      throw new Error('FORBIDDEN: Sign in to assign inquiries.');
    }
    if (!canAssignThisInquiry(resolvedActor, inquiry, params.profiles || [])) {
      throw new Error('FORBIDDEN: You can only reassign inquiries held by you or your team.');
    }
    const decision = evaluateInquiryAssignment(resolvedActor, params.target, params.reason);
    const target = params.target;

    const updates: Partial<CmsInquiry> = {
      assigned_to: target ? target.id : null,
      assigned_name: target ? target.fullName || target.full_name || null : null,
      assigned_email: target ? target.email : null,
      status: target ? 'assigned' : 'new',
    };
    const reason = (params.reason || '').trim();
    if (decision.kind === 'transfer' || (decision.kind === 'admin' && reason)) {
      updates.transfer_reason = reason;
      updates.transferred_by = resolvedActor.id;
      updates.transferred_by_name =
        resolvedActor.fullName || resolvedActor.full_name || resolvedActor.email || null;
      updates.transferred_from_department =
        decision.fromDepartment ?? resolveDepartmentCode(resolvedActor);
      updates.transferred_at = new Date().toISOString();
    }

    await this.updateInquiry(inquiry.id, updates, resolvedActor);
    return updates;
  },

  async deleteInquiry(id: string, actor?: Partial<CmsActorLike> | null): Promise<void> {
    assertNotEmployeeDelete(actor, PERMISSIONS.INQUIRY_MANAGE);
    if (isCmsBridgeEnabled) {
      await bridgeMutate({ op: 'delete', table: 'inquiries', match: { id } }, actor);
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('inquiries').delete().eq('id', id);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.inquiries = db.inquiries.filter((i) => i.id !== id);
    saveCmsDb(db);
  },

  async listConsultations(actor?: Partial<CmsActorLike> | null): Promise<CmsConsultation[]> {
    const resolvedActor = resolveCurrentActor(actor);
    if (isSupabaseConfigured && !localActorHas(resolvedActor, PERMISSIONS.CONSULTATION_MANAGE)) return [];
    if (isCmsBridgeEnabled) {
      return bridgeQuery<CmsConsultation[]>(
        { table: 'consultations', order: { column: 'created_at', ascending: false } },
        resolvedActor
      );
    }
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('consultations')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      const rows = (data || []) as CmsConsultation[];
      return isStrictEmployee(resolvedActor) ? rows.filter((c) => isAssignedToEmployee(c, resolvedActor)) : rows;
    }
    if (!localActorHas(resolvedActor, PERMISSIONS.CONSULTATION_MANAGE)) return [];
    const db = loadCmsDb();
    const list = isStrictEmployee(resolvedActor)
      ? db.consultations.filter((c) => isAssignedToEmployee(c, resolvedActor))
      : [...db.consultations];
    return list.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  },

  async updateConsultationStatus(
    id: string,
    status: CmsConsultationStatus,
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    if (isCmsBridgeEnabled) {
      await bridgeMutate(
        { op: 'update', table: 'consultations', payload: { status }, match: { id } },
        actor
      );
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('consultations').update({ status }).eq('id', id);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    assertCmsPermission(actor, PERMISSIONS.CONSULTATION_MANAGE);
    assertEmployeeOwnsSupportRow(actor, db.consultations.find((c) => c.id === id));
    db.consultations = db.consultations.map((c) => (c.id === id ? { ...c, status } : c));
    saveCmsDb(db);
  },

  async assignConsultation(
    id: string,
    params: { assignedTo: string | null; assignedName?: string | null; assignedEmail?: string | null },
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    assertCanAssign(actor, PERMISSIONS.CONSULTATION_MANAGE);
    assertSupportAssignee(params.assignedTo, INQUIRY_DEPARTMENTS);
    const payload = {
      assigned_to: params.assignedTo,
      assigned_name: params.assignedName ?? null,
      assigned_email: params.assignedEmail ?? null,
    };
    if (isCmsBridgeEnabled) {
      await bridgeMutate(
        { op: 'update', table: 'consultations', payload, match: { id } },
        actor
      );
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('consultations').update(payload).eq('id', id).select('id').single();
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.consultations = db.consultations.map((c) => (c.id === id ? { ...c, ...payload } : c));
    saveCmsDb(db);
  },

  async deleteConsultation(id: string, actor?: Partial<CmsActorLike> | null): Promise<void> {
    assertNotEmployeeDelete(actor, PERMISSIONS.CONSULTATION_MANAGE);
    if (resolveDepartmentCode(resolveCurrentActor(actor) as Profile) === 'sales') {
      throw new Error('FORBIDDEN: Only the Support Team Lead or Admin can delete consultations.');
    }
    if (isCmsBridgeEnabled) {
      await bridgeMutate({ op: 'delete', table: 'consultations', match: { id } }, actor);
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('consultations').delete().eq('id', id);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.consultations = db.consultations.filter((c) => c.id !== id);
    saveCmsDb(db);
  },

  async listProductQueries(actor?: Partial<CmsActorLike> | null): Promise<CmsProductQuery[]> {
    const resolvedActor = resolveCurrentActor(actor);
    if (isCmsBridgeEnabled) {
      return bridgeQuery<CmsProductQuery[]>(
        { table: 'product_queries', order: { column: 'created_at', ascending: false } },
        resolvedActor
      );
    }
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('product_queries')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data || []) as CmsProductQuery[];
    }
    if (!localActorHas(resolvedActor, PERMISSIONS.PRODUCT_QUERY_MANAGE)) return [];
    const db = loadCmsDb();
    const list = isStrictEmployee(resolvedActor)
      ? db.productQueries.filter((q) => isAssignedToEmployee(q, resolvedActor))
      : [...db.productQueries];
    return list.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  },

  async updateProductQueryStatus(
    id: string,
    status: string,
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    if (isCmsBridgeEnabled) {
      await bridgeMutate(
        { op: 'update', table: 'product_queries', payload: { status }, match: { id } },
        actor
      );
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('product_queries').update({ status }).eq('id', id);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    assertCmsPermission(actor, PERMISSIONS.PRODUCT_QUERY_MANAGE);
    assertEmployeeOwnsSupportRow(actor, db.productQueries.find((q) => q.id === id));
    db.productQueries = db.productQueries.map((q) => (q.id === id ? { ...q, status } : q));
    saveCmsDb(db);
  },

  async assignProductQuery(
    id: string,
    params: { assignedTo: string | null; assignedName?: string | null; assignedEmail?: string | null },
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    assertCanAssign(actor, PERMISSIONS.PRODUCT_QUERY_MANAGE);
    assertSupportAssignee(params.assignedTo);
    const payload = {
      assigned_to: params.assignedTo,
      assigned_name: params.assignedName ?? null,
      assigned_email: params.assignedEmail ?? null,
    };
    if (isCmsBridgeEnabled) {
      await bridgeMutate(
        { op: 'update', table: 'product_queries', payload, match: { id } },
        actor
      );
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('product_queries').update(payload).eq('id', id).select('id').single();
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.productQueries = db.productQueries.map((q) => (q.id === id ? { ...q, ...payload } : q));
    saveCmsDb(db);
  },

  async deleteProductQuery(id: string, actor?: Partial<CmsActorLike> | null): Promise<void> {
    assertNotEmployeeDelete(actor, PERMISSIONS.PRODUCT_QUERY_MANAGE);
    if (isCmsBridgeEnabled) {
      await bridgeMutate({ op: 'delete', table: 'product_queries', match: { id } }, actor);
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.from('product_queries').delete().eq('id', id);
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.productQueries = db.productQueries.filter((q) => q.id !== id);
    saveCmsDb(db);
  },

  // -------------------------------------------------------------------------
  // NOTIFICATIONS (PERMISSION & ROLE SCOPED)
  // -------------------------------------------------------------------------
  async getNotifications(
    actor?: Partial<CmsActorLike> | null
  ): Promise<CmsNotificationItem[]> {
    const resolvedActor = resolveCurrentActor(actor);
    if (!resolvedActor) return [];
    const granted = resolvePermissions(resolvedActor as Profile);
    const isAdmin = resolveDepartmentCode(resolvedActor as Profile) === 'admin';
    const items: CmsNotificationItem[] = [];

    const canInquiries =
      isAdmin || hasPermission(granted, [PERMISSIONS.INQUIRY_MANAGE, PERMISSIONS.INQUIRY_VIEW_ASSIGNED], 'any');
    const canApps = isAdmin || hasPermission(granted, PERMISSIONS.JOB_APPLICATION_MANAGE);
    const canBlogs =
      isAdmin ||
      hasPermission(granted, [PERMISSIONS.BLOG_WRITE, PERMISSIONS.BLOG_PUBLISH], 'any');
    const canTickets = isAdmin || hasPermission(granted, PERMISSIONS.TICKET_MANAGE);

    // Asked for together. They are used in this order, and as before the first
    // one that fails ends the list with what was read until then.
    const consultationsRead =
      isAdmin || hasPermission(granted, PERMISSIONS.CONSULTATION_MANAGE) ? this.listConsultations(resolvedActor) : null;
    const inquiriesRead = canInquiries ? this.listInquiries(resolvedActor) : null;
    const applicationsRead = canApps ? this.listCareerApplications(undefined, resolvedActor) : null;
    const ticketsRead = canTickets
      ? isCmsBridgeEnabled
        ? isStrictEmployee(resolvedActor)
          ? listOwnTickets(resolvedActor)
          : listEscalatedTickets(resolvedActor)
        : this.listSupportTickets(resolvedActor)
      : null;
    const blogsRead = canBlogs ? this.listBlogs(resolvedActor) : null;
    for (const read of [inquiriesRead, consultationsRead, applicationsRead, ticketsRead, blogsRead]) read?.catch(() => undefined);

    try {
      if (inquiriesRead) {
        const inqs = await inquiriesRead;
        inqs
          .filter((i) => i.status === 'new' || i.status === 'assigned')
          .slice(0, 5)
          .forEach((i) =>
            items.push({
              id: `inq-${i.id}`,
              type: 'inquiry',
              title: 'New Inquiry',
              message: `Received from ${i.name}`,
              path: '/support/inquiries',
              time: i.created_at,
            })
          );
      }

      if (consultationsRead) {
        (await consultationsRead)
          .filter((c) => c.status === 'new')
          .slice(0, 5)
          .forEach((c) =>
            items.push({
              id: `con-${c.id}`,
              type: 'inquiry',
              title: 'New Consultation',
              message: `Requested by ${c.full_name}`,
              path: '/support/consultations',
              time: c.created_at,
            })
          );
      }

      if (applicationsRead) {
        const apps = await applicationsRead;
        apps
          .filter((a) => !a.status || a.status === 'New')
          .slice(0, 5)
          .forEach((a) =>
            items.push({
              id: `app-${a.id}`,
              type: 'application',
              title: 'New CV Uploaded',
              message: `${a.full_name} applied for ${a.careers?.title || 'a role'}`,
              path: hrApplicationsPath(),
              time: a.created_at,
            })
          );
      }

      if (ticketsRead) {
        const tcks = await ticketsRead;
        // Tickets given to this person in the last 7 days that are still open.
        const assignedSince = Date.now() - 7 * 24 * 60 * 60 * 1000;
        tcks
          .filter(
            (t) =>
              t.assigned_at &&
              t.assigned_to === resolvedActor.id &&
              t.status !== 'resolved' &&
              t.status !== 'closed' &&
              new Date(t.assigned_at).getTime() >= assignedSince
          )
          .slice(0, 5)
          .forEach((t) =>
            items.push({
              id: `tck-assigned-${t.id}-${t.assigned_at}`,
              type: 'ticket',
              title: `Ticket ${t.ticket_number} assigned to you`,
              message: t.subject,
              path: `/support/tickets/${t.id}`,
              time: t.assigned_at as string,
            })
          );
        tcks
          .filter((t) => t.status === 'escalated')
          .slice(0, 5)
          .forEach((t) =>
            items.push({
              id: `tck-${t.id}`,
              type: 'ticket',
              title: `Escalated ${t.ticket_number}`,
              message: t.subject,
              path: `/support/tickets/${t.id}`,
              time: t.last_message_at,
            })
          );
      }

      if (blogsRead) {
        const blogs = await blogsRead;
        const changedAt = (b: CmsBlogPost) => b.submitted_at || b.updated_at || b.created_at;
        if (canActorPublishBlog(resolvedActor as Profile)) {
          // Lead Marketer / Admin: edits to live posts waiting for approval.
          blogs
            .filter((b) => b.pending_revision?.state === 'awaiting_approval')
            .slice(0, 10)
            .forEach((b) =>
              items.push({
                id: `blog-revision-${b.id}-${b.pending_revision?.submitted_at}`,
                type: 'blog',
                title: 'Changes to a live blog need approval',
                message: `${b.pending_revision?.fields.title || b.title} — by ${b.pending_revision?.author_name || 'the author'}`,
                path: `/marketing/blogs/${b.id}`,
                time: b.pending_revision?.submitted_at || b.pending_revision?.updated_at || b.created_at,
              })
            );
          // Lead Marketer / Admin: every submission waiting for a decision.
          // The id includes the submission time, so a re-submitted post
          // notifies again even if the previous one was dismissed.
          blogs
            .filter((b) => b.status === 'awaiting_approval')
            .slice(0, 10)
            .forEach((b) =>
              items.push({
                id: `blog-review-${b.id}-${changedAt(b)}`,
                type: 'blog',
                title: 'Blog submitted for approval',
                message: `${b.title || 'Untitled post'} — by ${b.author_name || b.author_email || 'a team member'}`,
                path: `/marketing/blogs/${b.id}`,
                time: changedAt(b),
              })
            );
        } else {
          // Employees: outcome of their own submissions (last 7 days). The
          // Digo-CMS table has no updated_at, so the CRM overlay timestamps
          // (approved_at / revision_approved_at / reviewed_at) are used.
          const actorEmail = String(resolvedActor.email || '').toLowerCase();
          const since = Date.now() - 7 * 24 * 60 * 60 * 1000;
          const recent = (iso?: string | null) => Boolean(iso) && new Date(iso as string).getTime() >= since;
          const own = blogs.filter(
            (b) =>
              (b.author_id && b.author_id === resolvedActor.id) ||
              (b.author_email && b.author_email.toLowerCase() === actorEmail)
          );
          own
            .filter((b) => b.status === 'published' && recent(b.approved_at))
            .forEach((b) =>
              items.push({
                id: `blog-published-${b.id}-${b.approved_at}`,
                type: 'blog',
                title: 'Your blog was approved & published',
                message: b.title || 'Untitled post',
                path: `/marketing/blogs/${b.id}`,
                time: b.approved_at as string,
              })
            );
          own
            .filter((b) => b.status === 'published' && recent(b.revision_approved_at))
            .forEach((b) =>
              items.push({
                id: `blog-revision-approved-${b.id}-${b.revision_approved_at}`,
                type: 'blog',
                title: 'Your changes are now live',
                message: b.title || 'Untitled post',
                path: `/marketing/blogs/${b.id}`,
                time: b.revision_approved_at as string,
              })
            );
          own
            .filter((b) => b.pending_revision?.state === 'changes_requested')
            .forEach((b) =>
              items.push({
                id: `blog-revision-returned-${b.id}-${b.pending_revision?.reviewed_at}`,
                type: 'blog',
                title: 'Changes requested on your live post',
                message: b.pending_revision?.review_note || b.title,
                path: `/marketing/blogs/${b.id}`,
                time: b.pending_revision?.reviewed_at || b.pending_revision?.updated_at || b.created_at,
              })
            );
        }
      }
    } catch {
      // return whatever loaded cleanly
    }

    // Work handed over to this person in the last 7 days (employee handover).
    try {
      const { crmHandover } = await import('./handover/crmHandover');
      const since = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const actorId = String(resolvedActor.id || '');
      const handovers = await crmHandover.list(resolvedActor as Profile);
      handovers
        .filter(
          (h) =>
            h.status === 'completed' &&
            h.recipient_ids.includes(actorId) &&
            new Date(h.created_at).getTime() >= since
        )
        .forEach((h) => {
          const mine = h.items.filter((i) => i.to_user_id === actorId && i.kind !== 'intro_task').length;
          items.push({
            id: `handover-${h.id}`,
            type: 'handover',
            title: 'Work handed over to you',
            message: `${mine} item${mine === 1 ? '' : 's'} from ${h.from_user_name || 'a former colleague'} are now yours`,
            path: departmentHomePath(resolveDepartmentCode(resolvedActor as Profile)),
            time: h.created_at,
          });
        });
    } catch {
      // handover history is optional here
    }

    return items
      .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())
      .slice(0, 12);
  },
};
