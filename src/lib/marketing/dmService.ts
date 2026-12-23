/**
 * Digital Marketing workspace client service.
 *
 * Backend selection follows the existing CRM conventions (see cmsService):
 *   1. Supabase mode (VITE_USE_SUPABASE_BACKEND=true): tables from migration 026,
 *      protected by RLS + guard triggers; writes go through the transactional
 *      `dm_apply_changeset` RPC.
 *   2. Dev/preview server: POST /__dm_api (server/marketingApi.ts) — the server
 *      re-resolves identity from the verified token and enforces all rules.
 *   3. Offline fallback (tests, static builds without a server): localStorage,
 *      using the same domain rules.
 */
import { supabase, isSupabaseConfigured } from '../supabase';
import { loadSavedGoogleSession } from '../googleAuth';
import { cmsService } from '../cmsService';
import { loadLocalDb } from '../crmStore';
import { resolveDepartmentCode, resolveOrgRole } from '../rbac';
import type { Profile } from '@/types/crm';
import type { DmActor, DmMember, DmSnapshot, DmState } from '@/types/marketing';
import {
  applyDmChanges,
  executeDmCommand,
  getDmCapabilities,
  normalizeDmState,
  selectVisibleState,
  toDmMember,
  type DmChangeset,
  type DmCommand,
  type DmTable,
} from './dmDomain';
import { AI_GENERATION_PUBLIC_COLUMNS } from '../../../supabase/functions/_shared/marketing/socialTypes.ts';

const LOCAL_STORAGE_KEY = 'digo_dm_workspace_v1';
export const DM_DATA_EVENT = 'dm-data-updated';

const isVitest =
  import.meta.env.MODE === 'test' || (typeof process !== 'undefined' && Boolean(process.env?.VITEST));

/** Set once the dev API is known to be unavailable (e.g. static production build). */
let serverUnavailable = isVitest;

export function toDmActor(profile: Profile | null | undefined): DmActor {
  if (!profile) throw new Error('UNAUTHORIZED: Please sign in again.');
  if (profile.status && profile.status !== 'active') {
    throw new Error('ACCOUNT_DEACTIVATED: This account is not active.');
  }
  return {
    id: profile.id,
    email: (profile.email || '').toLowerCase(),
    fullName: profile.full_name || profile.fullName || profile.email,
    departmentCode: resolveDepartmentCode(profile),
    orgRole: resolveOrgRole(profile),
  };
}

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `dm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function emitUpdated(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(DM_DATA_EVENT));
}

// ---------------------------------------------------------------------------
// Local fallback
// ---------------------------------------------------------------------------

let memoryState: DmState | null = null;

function loadLocalState(): DmState {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
      return normalizeDmState(raw ? (JSON.parse(raw) as Partial<DmState>) : null);
    }
  } catch {
    // fall through to memory
  }
  return normalizeDmState(memoryState);
}

function saveLocalState(state: DmState): void {
  memoryState = state;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    throw new Error('Storage is full. Use smaller files or enable the server backend.');
  }
}

function localDirectory(): DmMember[] {
  return loadLocalDb()
    .profiles.map((p) => toDmMember(p as unknown as Record<string, unknown>))
    .filter((m): m is DmMember => Boolean(m))
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
}

/** Test/maintenance helper: wipe the local fallback store. */
export function resetLocalDmState(): void {
  memoryState = null;
  try {
    window.localStorage?.removeItem(LOCAL_STORAGE_KEY);
  } catch {
    // ignore
  }
}

// ---------------------------------------------------------------------------
// Dev-server API
// ---------------------------------------------------------------------------

function apiHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const session = loadSavedGoogleSession();
  if (session?.accessToken) headers.Authorization = `Bearer ${session.accessToken}`;
  else if (session?.devToken) headers['x-digo-dev-token'] = session.devToken;
  return headers;
}

class ServerUnavailableError extends Error {}

async function callServer<T>(payload: Record<string, unknown>, retried = false): Promise<T> {
  let resp: Response;
  try {
    resp = await fetch('/__dm_api', { method: 'POST', headers: apiHeaders(), body: JSON.stringify(payload) });
  } catch {
    throw new ServerUnavailableError('network');
  }
  const contentType = resp.headers.get('content-type') || '';
  if (!contentType.includes('application/json') || resp.status === 404 || resp.status === 405) {
    throw new ServerUnavailableError(`status ${resp.status}`);
  }
  const { applyRenewedDevToken, AUTH_EXPIRED_EVENT, reacquireGoogleToken } = await import('../googleAuth');
  applyRenewedDevToken(resp);
  const json = (await resp.json().catch(() => ({}))) as { data?: T; error?: string };
  if (resp.status === 401 && !retried && /TOKEN_EXPIRED|SIGN_IN_REQUIRED|expired|Invalid/i.test(json.error || '')) {
    try {
      if (await reacquireGoogleToken()) return callServer<T>(payload, true);
    } catch {
      // fall through
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(AUTH_EXPIRED_EVENT, { detail: { reason: 'TOKEN_EXPIRED' } }));
    }
    throw new Error('Your session has expired. Please sign in again.');
  }
  if (!resp.ok || json.error) throw new Error(json.error || `Request failed (${resp.status}).`);
  return json.data as T;
}

// ---------------------------------------------------------------------------
// Supabase backend
// ---------------------------------------------------------------------------

const SUPABASE_TABLES: Record<DmTable, string> = {
  projects: 'dm_projects',
  tasks: 'dm_tasks',
  comments: 'dm_comments',
  activities: 'dm_activities',
  contents: 'social_contents',
  publish_targets: 'social_publish_targets',
  ai_generations: 'social_ai_generations',
};

async function loadSupabaseState(): Promise<{ state: DmState; members: DmMember[] }> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const [projects, tasks, comments, activities, contents, targets, aiGenerations, members] = await Promise.all([
    supabase.from(SUPABASE_TABLES.projects).select('*').order('created_at', { ascending: false }),
    supabase.from(SUPABASE_TABLES.tasks).select('*').order('created_at', { ascending: false }),
    supabase.from(SUPABASE_TABLES.comments).select('*').order('created_at', { ascending: true }),
    supabase.from(SUPABASE_TABLES.activities).select('*').order('created_at', { ascending: false }).limit(2000),
    supabase.from(SUPABASE_TABLES.contents).select('*').order('created_at', { ascending: false }),
    supabase.from(SUPABASE_TABLES.publish_targets).select('*').order('created_at', { ascending: true }),
    // Explicit columns: the callback token hash is not readable (migration 032 column grants).
    supabase.from(SUPABASE_TABLES.ai_generations).select(AI_GENERATION_PUBLIC_COLUMNS).order('created_at', { ascending: true }),
    supabase.rpc('dm_list_members'),
  ]);
  for (const res of [projects, tasks, comments, activities, contents, targets, aiGenerations, members]) {
    if (res.error) throw res.error;
  }
  return {
    state: normalizeDmState({
      projects: projects.data as DmState['projects'],
      tasks: tasks.data as DmState['tasks'],
      comments: comments.data as DmState['comments'],
      activities: activities.data as DmState['activities'],
      contents: contents.data as DmState['contents'],
      publish_targets: targets.data as DmState['publish_targets'],
      ai_generations: (aiGenerations.data ?? []) as unknown as DmState['ai_generations'],
    }),
    members: (members.data || []) as DmMember[],
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

function sortState(state: DmState): DmState {
  const byCreatedDesc = <T extends { created_at: string }>(rows: T[]) =>
    [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return {
    projects: byCreatedDesc(state.projects),
    tasks: byCreatedDesc(state.tasks),
    contents: byCreatedDesc(state.contents),
    activities: byCreatedDesc(state.activities),
    comments: [...state.comments].sort((a, b) => a.created_at.localeCompare(b.created_at)),
    publish_targets: [...state.publish_targets].sort((a, b) => a.created_at.localeCompare(b.created_at)),
    ai_generations: [...state.ai_generations].sort((a, b) => a.created_at.localeCompare(b.created_at)),
  };
}

export const dmService = {
  async getSnapshot(profile: Profile | null | undefined): Promise<DmSnapshot> {
    const actor = toDmActor(profile);
    if (isSupabaseConfigured && supabase) {
      const { state, members } = await loadSupabaseState();
      return { ...sortState(state), members, capabilities: getDmCapabilities(actor), backend: 'supabase' };
    }
    if (!serverUnavailable) {
      try {
        const data = await callServer<Omit<DmSnapshot, 'backend'>>({ action: 'snapshot' });
        return { ...data, ...sortState(normalizeDmState(data)), backend: 'server' };
      } catch (err) {
        if (!(err instanceof ServerUnavailableError)) throw err;
        serverUnavailable = true;
      }
    }
    const visible = selectVisibleState(loadLocalState(), actor);
    return { ...sortState(visible), members: localDirectory(), capabilities: getDmCapabilities(actor), backend: 'local' };
  },

  async execute<T = unknown>(profile: Profile | null | undefined, command: DmCommand): Promise<T> {
    const actor = toDmActor(profile);
    const ctx = { now: new Date().toISOString(), newId };

    if (isSupabaseConfigured && supabase) {
      const { state, members } = await loadSupabaseState();
      const result = executeDmCommand(state, actor, members, command, ctx);
      const { error } = await supabase.rpc('dm_apply_changeset', { p_changes: result.changes as DmChangeset });
      if (error) throw new Error(error.message);
      emitUpdated();
      return result.record as T;
    }

    if (!serverUnavailable) {
      try {
        const record = await callServer<T>({ action: 'execute', command });
        emitUpdated();
        return record;
      } catch (err) {
        if (!(err instanceof ServerUnavailableError)) throw err;
        serverUnavailable = true;
      }
    }

    const state = loadLocalState();
    const result = executeDmCommand(state, actor, localDirectory(), command, ctx);
    saveLocalState(applyDmChanges(state, result.changes));
    emitUpdated();
    return result.record as T;
  },

  /** Uploads a creative/attachment using the CRM's existing storage pipeline (blog-images bucket). */
  async uploadAsset(file: File): Promise<{ url: string; name: string; contentType: string }> {
    const MAX_BYTES = 10 * 1024 * 1024;
    if (file.size > MAX_BYTES) throw new Error('File is too large (max 10 MB).');
    const url = await cmsService.uploadBlogImage(file, 'dm-assets');
    return { url, name: file.name, contentType: file.type || 'application/octet-stream' };
  },
};

/** Test hook: force a backend for unit tests. */
export function __setDmServerUnavailableForTests(value: boolean): void {
  serverUnavailable = value;
}
