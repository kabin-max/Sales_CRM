import { supabase, isSupabaseConfigured, isCmsBridgeEnabled } from './supabase';
import { loadSavedGoogleSession } from './googleAuth';
import {
  hasPermission,
  normalizeDepartmentCode,
  PERMISSIONS,
  resolveDepartmentCode,
  resolveOrgRole,
  resolvePermissions,
} from './rbac';
import type { Profile } from '@/types/crm';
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

function assertNotEmployeeDelete(actor?: Partial<CmsActorLike> | null): void {
  const resolved = resolveCurrentActor(actor);
  if (!resolved) return;
  if (resolved.org_role === 'employee') {
    throw new Error('FORBIDDEN: Employees cannot delete records.');
  }
}

function assertCanAssign(actor?: Partial<CmsActorLike> | null): void {
  const resolved = resolveCurrentActor(actor);
  if (!resolved) return;
  const orgRole = resolveOrgRole(resolved as Profile);
  if (orgRole !== 'admin' && orgRole !== 'team_lead') {
    throw new Error('FORBIDDEN: Only Team Leads or Admin can assign items to team members.');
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
  return Boolean(actor && actor.org_role === 'employee' && resolveDepartmentCode(actor as Profile) !== 'admin');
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
  const res = await callCmsBridge<{ data: T }>({ action: 'query', ...params }, actor);
  return res.data;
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
  async listBlogs(actor?: Partial<CmsActorLike> | null): Promise<CmsBlogPost[]> {
    const resolvedActor = resolveCurrentActor(actor);
    if (isCmsBridgeEnabled) {
      return bridgeQuery<CmsBlogPost[]>(
        { table: 'blogs', order: { column: 'created_at', ascending: false } },
        resolvedActor
      );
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
    return db.blogs.find((b) => b.id === id) || null;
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
    const keepsLivePost = Boolean(payload.id) && options?.existingStatus === 'published';
    if (
      nextStatus === 'published' &&
      !keepsLivePost &&
      resolvedActor &&
      !canActorPublishBlog(resolvedActor as Profile)
    ) {
      throw new Error('PERMISSION_DENIED: Only Marketing Team Lead or Admin (blog.publish) can publish blog posts.');
    }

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
      if (error) throw error;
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
    assertNotEmployeeDelete(actor);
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
    assertNotEmployeeDelete(actor);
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
      return bridgeQuery<CmsCareerApplication[]>(
        {
          table: 'career_applications',
          select: '*, careers (title)',
          eq: careerId ? { career_id: careerId } : undefined,
          order: { column: 'created_at', ascending: false },
        },
        resolvedActor
      );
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
    assertCanAssign(actor);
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
    assertNotEmployeeDelete(actor);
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
    assertNotEmployeeDelete(actor);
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
    assertNotEmployeeDelete(actor);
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
    assertNotEmployeeDelete(actor);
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
      return bridgeQuery<CmsPartnerProfile[]>(
        {
          table: 'partner_profiles',
          select: '*, partner_kyc (*), partner_billing (*), partner_contracts (*)',
          order: { column: 'created_at', ascending: false },
        },
        actor
      );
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
    const startDate = params.startDate || new Date().toISOString().split('T')[0];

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
    if (isCmsBridgeEnabled) {
      await bridgeMutate({
        op: 'upsert',
        table: 'admin_settings',
        payload: { setting_key: 'unpaid_followup_days', setting_value: String(days) },
        onConflict: 'setting_key',
      });
      return;
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('admin_settings')
        .upsert({ setting_key: 'unpaid_followup_days', setting_value: String(days) });
      if (error) throw error;
      return;
    }
    const db = loadCmsDb();
    db.adminSettings.unpaid_followup_days = String(days);
    saveCmsDb(db);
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
    const { id, ...rest } = bill;
    if (isCmsBridgeEnabled) {
      const record = { ...rest, partner_id: partnerId };
      const saved = await bridgeMutate<CmsPartnerBill>({
        op: id ? 'update' : 'insert',
        table: 'partner_billing',
        payload: record,
        match: id ? { id } : undefined,
        single: true,
      });
      const emailSent = await this.triggerBillingEmail(
        partnerId,
        'invoice_generated',
        bill.external_bill_url || bill.invoice_pdf_url || ''
      );
      return { bill: saved, emailSent };
    }
    if (isSupabaseConfigured && supabase) {
      const record = { ...rest, partner_id: partnerId };
      const { data, error } = id
        ? await supabase.from('partner_billing').update(record).eq('id', id).select().single()
        : await supabase.from('partner_billing').insert([record]).select().single();
      if (error) throw error;
      const emailSent = await this.triggerBillingEmail(
        partnerId,
        'invoice_generated',
        bill.external_bill_url || bill.invoice_pdf_url || ''
      );
      return { bill: data as CmsPartnerBill, emailSent };
    }

    const db = loadCmsDb();
    const now = new Date().toISOString();
    let saved: CmsPartnerBill | null = null;
    db.partnerProfiles = db.partnerProfiles.map((p) => {
      if (p.id !== partnerId) return p;
      const existing = p.partner_billing || [];
      if (id) {
        const next = existing.map((b) => {
          if (b.id !== id) return b;
          saved = { ...b, ...rest, id, partner_id: partnerId };
          return saved;
        });
        return { ...p, partner_billing: next };
      }
      saved = { ...rest, id: uid('bill'), partner_id: partnerId, created_at: now };
      return { ...p, partner_billing: [saved, ...existing] };
    });
    saveCmsDb(db);
    return { bill: saved!, emailSent: false };
  },

  async updatePartnerBillStatus(
    partnerId: string,
    billId: string,
    paymentStatus: CmsPartnerBill['payment_status']
  ): Promise<{ emailSent: boolean }> {
    if (isCmsBridgeEnabled) {
      await bridgeMutate({
        op: 'update',
        table: 'partner_billing',
        payload: { payment_status: paymentStatus },
        match: { id: billId },
      });
      const emailSent = await this.triggerBillingEmail(
        partnerId,
        `status_changed_${paymentStatus}`,
        ''
      );
      return { emailSent };
    }
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase
        .from('partner_billing')
        .update({ payment_status: paymentStatus })
        .eq('id', billId);
      if (error) throw error;
      const emailSent = await this.triggerBillingEmail(
        partnerId,
        `status_changed_${paymentStatus}`,
        ''
      );
      return { emailSent };
    }

    const db = loadCmsDb();
    db.partnerProfiles = db.partnerProfiles.map((p) =>
      p.id === partnerId
        ? {
            ...p,
            partner_billing: (p.partner_billing || []).map((b) =>
              b.id === billId ? { ...b, payment_status: paymentStatus } : b
            ),
          }
        : p
    );
    saveCmsDb(db);
    return { emailSent: false };
  },

  async attachPartnerBillFile(params: {
    partnerId: string;
    billId: string;
    uploadType: 'aws' | 'invoice' | 'final_invoice';
    fileOrBlob: Blob;
    filename: string;
  }): Promise<{ publicUrl: string; emailSent: boolean }> {
    const targetColumn =
      params.uploadType === 'aws'
        ? 'external_bill_url'
        : params.uploadType === 'final_invoice'
          ? 'final_invoice_url'
          : 'invoice_pdf_url';

    if (isCmsBridgeEnabled) {
      const storagePath = `invoices/${params.partnerId}_${params.uploadType}_${Date.now()}_${params.filename}`;
      const publicUrl = await bridgeUploadBlob(
        'partner-documents',
        storagePath,
        params.fileOrBlob,
        params.fileOrBlob.type || 'application/pdf',
        true
      );
      await bridgeMutate({
        op: 'update',
        table: 'partner_billing',
        payload: { [targetColumn]: publicUrl },
        match: { id: params.billId },
      });
      const emailSent = await this.triggerBillingEmail(
        params.partnerId,
        params.uploadType === 'aws' ? 'aws_bill_uploaded' : 'invoice_generated',
        publicUrl
      );
      return { publicUrl, emailSent };
    }

    if (isSupabaseConfigured && supabase) {
      const storagePath = `invoices/${params.partnerId}_${params.uploadType}_${Date.now()}_${params.filename}`;
      const { error: upErr } = await supabase.storage
        .from('partner-documents')
        .upload(storagePath, params.fileOrBlob, {
          upsert: true,
          contentType: params.fileOrBlob.type || 'application/pdf',
        });
      if (upErr) throw upErr;

      const {
        data: { publicUrl },
      } = supabase.storage.from('partner-documents').getPublicUrl(storagePath);

      const { error: dbErr } = await supabase
        .from('partner_billing')
        .update({ [targetColumn]: publicUrl })
        .eq('id', params.billId);
      if (dbErr) throw dbErr;

      const emailSent = await this.triggerBillingEmail(
        params.partnerId,
        params.uploadType === 'aws' ? 'aws_bill_uploaded' : 'invoice_generated',
        publicUrl
      );
      return { publicUrl, emailSent };
    }

    const url = URL.createObjectURL(params.fileOrBlob);
    const db = loadCmsDb();
    db.partnerProfiles = db.partnerProfiles.map((p) =>
      p.id === params.partnerId
        ? {
            ...p,
            partner_billing: (p.partner_billing || []).map((b) =>
              b.id === params.billId ? { ...b, [targetColumn]: url, document_url: url } : b
            ),
          }
        : p
    );
    saveCmsDb(db);
    return { publicUrl: url, emailSent: false };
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
    let publicPdfUrl: string | null = null;
    const filename = `invoices/aws_cleaned_${params.invoiceNum}_${Date.now()}.pdf`;
    if (isCmsBridgeEnabled) {
      try {
        publicPdfUrl = await bridgeUploadBlob(
          'partner-documents',
          filename,
          params.pdfBlob,
          'application/pdf',
          true
        );
      } catch {
        publicPdfUrl = null;
      }
    } else if (isSupabaseConfigured && supabase) {
      const { error: uploadError } = await supabase.storage
        .from('partner-documents')
        .upload(filename, params.pdfBlob, { contentType: 'application/pdf', upsert: true });
      if (!uploadError) {
        const { data } = supabase.storage.from('partner-documents').getPublicUrl(filename);
        publicPdfUrl = data.publicUrl;
      }
    } else {
      publicPdfUrl = URL.createObjectURL(params.pdfBlob);
    }

    const record: Omit<CmsPartnerBill, 'id' | 'partner_id' | 'created_at'> = {
      billing_type: 'monthly',
      service_description: `AWS Usage (${params.billingPeriod}) - Inv #${params.invoiceNum} (Cleaned AWS Invoice)`,
      quantity: 1,
      unit_price: params.subtotal,
      subtotal: params.subtotal,
      vat_amount: params.tax,
      discount: 0,
      discount_type: 'flat',
      discount_rate: 0,
      total: params.grandTotal,
      billing_frequency: 'monthly',
      billing_start_date: new Date().toISOString().split('T')[0],
      billing_due_date: new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0],
      payment_status: 'pending',
      invoice_pdf_url: publicPdfUrl,
      document_url: publicPdfUrl,
      notes: `Processed with awsInvoiceCleanerEngine. Credits excluded: -USD ${params.creditsRemoved.toFixed(
        2
      )}, Discounts excluded: -USD ${params.discountsRemoved.toFixed(2)}.`,
    };

    if (isCmsBridgeEnabled) {
      return bridgeMutate<CmsPartnerBill>({
        op: 'insert',
        table: 'partner_billing',
        payload: { ...record, partner_id: params.partnerId },
        single: true,
      });
    }

    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('partner_billing')
        .insert([{ ...record, partner_id: params.partnerId }])
        .select()
        .single();
      if (error) throw error;
      return data as CmsPartnerBill;
    }

    const db = loadCmsDb();
    const created: CmsPartnerBill = {
      ...record,
      id: uid('bill'),
      partner_id: params.partnerId,
      created_at: new Date().toISOString(),
    };
    db.partnerProfiles = db.partnerProfiles.map((p) =>
      p.id === params.partnerId
        ? { ...p, partner_billing: [created, ...(p.partner_billing || [])] }
        : p
    );
    saveCmsDb(db);
    return created;
  },

  async triggerBillingEmail(partnerId: string, action: string, documentUrl: string): Promise<boolean> {
    if (isCmsBridgeEnabled) {
      try {
        await bridgeInvokeFunction('send-billing-email', {
          partner_id: partnerId,
          action,
          document_url: documentUrl,
        });
        return true;
      } catch {
        return false;
      }
    }
    if (!isSupabaseConfigured || !supabase) return false;
    try {
      const { error } = await supabase.functions.invoke('send-billing-email', {
        body: { partner_id: partnerId, action, document_url: documentUrl },
      });
      return !error;
    } catch {
      return false;
    }
  },

  // -------------------------------------------------------------------------
  // SUPPORT TICKETS & CONVERSATION THREADS
  // -------------------------------------------------------------------------
  async getEscalatedTicketCount(actor?: Partial<CmsActorLike> | null): Promise<number> {
    if (isCmsBridgeEnabled) {
      try {
        const list = await this.listSupportTickets(actor);
        return list.filter((t) => t.status === 'escalated').length;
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
          select: '*, support_ticket_messages (id, sender_type, sender_name, created_at)',
          order: { column: 'last_message_at', ascending: false },
        },
        resolvedActor
      );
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
      return normalizeTicketRows(rawTickets, [], profiles);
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
    assertCanAssign(actor);
    const updates = {
      assigned_admin_email: params.assignedEmail,
      assigned_to: params.assignedTo ?? null,
      assigned_name: params.assignedName ?? null,
    };
    if (isCmsBridgeEnabled) {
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
    db.supportTickets = db.supportTickets.map((t) =>
      t.id === ticketId ? { ...t, ...updates } : t
    );
    saveCmsDb(db);
  },

  async updateSupportTicketStatus(
    ticket: CmsSupportTicket,
    newStatus: CmsSupportTicketStatus,
    actorEmail?: string | null
  ): Promise<{ updates: Partial<CmsSupportTicket>; systemMessage: CmsSupportMessage | null }> {
    const nowIso = new Date().toISOString();
    const updates: Partial<CmsSupportTicket> = {
      status: newStatus,
      handler_mode: 'human',
      assigned_admin_email: ticket.assigned_admin_email || actorEmail || null,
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
    actorEmail?: string | null
  ): Promise<{ updates: Partial<CmsSupportTicket>; systemMessage: CmsSupportMessage | null }> {
    const nowIso = new Date().toISOString();
    const updates: Partial<CmsSupportTicket> = {
      handler_mode: 'human',
      status: 'in_progress',
      assigned_admin_email: actorEmail || ticket.assigned_admin_email || null,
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
    actorEmail?: string | null;
  }): Promise<{ message: CmsSupportMessage; updates: Partial<CmsSupportTicket> }> {
    const nowIso = new Date().toISOString();
    const updates: Partial<CmsSupportTicket> = {
      handler_mode: 'human',
      status: 'waiting_for_partner',
      assigned_admin_email: params.actorEmail || params.ticket.assigned_admin_email || null,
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
  async listInquiries(actor?: Partial<CmsActorLike> | null): Promise<CmsInquiry[]> {
    const resolvedActor = resolveCurrentActor(actor);
    const granted = resolvePermissions(resolvedActor as Profile);
    const isAdmin = resolveDepartmentCode(resolvedActor as Profile) === 'admin';
    const canManageAll = isAdmin || hasPermission(granted, PERMISSIONS.INQUIRY_MANAGE);
    const canViewAssigned = hasPermission(granted, PERMISSIONS.INQUIRY_VIEW_ASSIGNED);

    if (!canManageAll && !canViewAssigned) return [];

    if (isCmsBridgeEnabled) {
      return bridgeQuery<CmsInquiry[]>(
        { table: 'inquiries', order: { column: 'created_at', ascending: false } },
        resolvedActor
      );
    }

    if (isSupabaseConfigured && supabase) {
      let query = supabase.from('inquiries').select('*').order('created_at', { ascending: false });
      if (!canManageAll && resolvedActor?.id) {
        query = query.eq('assigned_to', resolvedActor.id);
      }
      const { data, error } = await query;
      if (error) throw error;
      return (data || []) as CmsInquiry[];
    }

    const db = loadCmsDb();
    const scopedToAssigned = isStrictEmployee(resolvedActor) || !canManageAll;
    return db.inquiries
      .filter((inq) =>
        scopedToAssigned && resolvedActor ? isAssignedToEmployee(inq, resolvedActor) : true
      )
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  },

  async updateInquiry(
    id: string,
    updates: {
      status?: string;
      assigned_to?: string | null;
      assigned_name?: string | null;
      assigned_email?: string | null;
    },
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    if ('assigned_to' in updates || 'assigned_email' in updates) {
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
    db.inquiries = db.inquiries.map((inq) => (inq.id === id ? { ...inq, ...updates } : inq));
    saveCmsDb(db);
  },

  async assignInquiry(
    id: string,
    params: { assignedTo: string | null; assignedName?: string | null; assignedEmail?: string | null },
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    return this.updateInquiry(
      id,
      {
        assigned_to: params.assignedTo,
        assigned_name: params.assignedName ?? null,
        assigned_email: params.assignedEmail ?? null,
        status: params.assignedTo ? 'assigned' : 'new',
      },
      actor
    );
  },

  async deleteInquiry(id: string, actor?: Partial<CmsActorLike> | null): Promise<void> {
    assertNotEmployeeDelete(actor);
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
      return (data || []) as CmsConsultation[];
    }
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
    db.consultations = db.consultations.map((c) => (c.id === id ? { ...c, status } : c));
    saveCmsDb(db);
  },

  async assignConsultation(
    id: string,
    params: { assignedTo: string | null; assignedName?: string | null; assignedEmail?: string | null },
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    assertCanAssign(actor);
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
    const db = loadCmsDb();
    db.consultations = db.consultations.map((c) => (c.id === id ? { ...c, ...payload } : c));
    saveCmsDb(db);
  },

  async deleteConsultation(id: string, actor?: Partial<CmsActorLike> | null): Promise<void> {
    assertNotEmployeeDelete(actor);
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
    db.productQueries = db.productQueries.map((q) => (q.id === id ? { ...q, status } : q));
    saveCmsDb(db);
  },

  async assignProductQuery(
    id: string,
    params: { assignedTo: string | null; assignedName?: string | null; assignedEmail?: string | null },
    actor?: Partial<CmsActorLike> | null
  ): Promise<void> {
    assertCanAssign(actor);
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
    const db = loadCmsDb();
    db.productQueries = db.productQueries.map((q) => (q.id === id ? { ...q, ...payload } : q));
    saveCmsDb(db);
  },

  async deleteProductQuery(id: string, actor?: Partial<CmsActorLike> | null): Promise<void> {
    assertNotEmployeeDelete(actor);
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

    try {
      if (canInquiries) {
        const inqs = await this.listInquiries(resolvedActor);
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

      if (canApps) {
        const apps = await this.listCareerApplications(undefined, resolvedActor);
        apps
          .filter((a) => !a.status || a.status === 'New')
          .slice(0, 5)
          .forEach((a) =>
            items.push({
              id: `app-${a.id}`,
              type: 'application',
              title: 'New CV Uploaded',
              message: `${a.full_name} applied for ${a.careers?.title || 'a role'}`,
              path: '/hr/applications',
              time: a.created_at,
            })
          );
      }

      if (canTickets) {
        const tcks = await this.listSupportTickets(resolvedActor);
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

      if (canBlogs) {
        const blogs = await this.listBlogs(resolvedActor);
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

    return items
      .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime())
      .slice(0, 12);
  },
};
