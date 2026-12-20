/**
 * HRMS — browser client.
 *
 * Transport, chosen once per call:
 *  - production: the `hrms` Edge Function in the SHARED Digo project
 *    (VITE_SUPABASE_URL/functions/v1/hrms), Google access token in
 *    `x-google-access-token`; on when VITE_FEATURE_HRMS=true;
 *  - dev server: Vite middleware /__crm_hrms (same router/core, local data);
 *  - tests: the same core in-process over a memory repo.
 * All permission checks happen on the server; the UI only mirrors them.
 */
import { loadSavedGoogleSession } from '@/lib/googleAuth';
import { testLoginHeaders } from '@/lib/testLogin';
import type { Profile } from '@/types/crm';
// Type-only: the core itself is loaded lazily, and only by the in-process
// (test) transport, so production bundles never include it or pdf-lib.
import type { AtsProvider, MailMessage, FileStore, HrRepo, Mailer } from '../../../supabase/functions/_shared/hrms/repo.ts';
import type { Actor } from '../../../supabase/functions/_shared/hrms/types.ts';

import { defaultHrTransport, type HrTransport } from './availability';

export type { HrTransport };

export const HRMS_UPDATED_EVENT = 'crm-hrms-updated';

export class HrClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'HrClientError';
  }

  get fieldErrors(): Record<string, string> {
    return ((this.details?.fields as Record<string, string>) ?? {}) as Record<string, string>;
  }
}

// ---- test transport ----------------------------------------------------------

interface MemoryMailerLike extends Mailer {
  sent: MailMessage[];
}

interface MemoryWorld {
  repo: HrRepo & { transaction<T>(fn: () => Promise<T>): Promise<T> };
  mailer: MemoryMailerLike;
  files: FileStore & { data: Map<string, { bytes: Uint8Array; contentType: string }> };
  ats?: AtsProvider | null;
  now?: () => Date;
  randomHex?: (n: number) => string;
}

let transportOverride: HrTransport | null = null;
let world: MemoryWorld | null = null;

export function memoryFileStore(): MemoryWorld['files'] {
  const data = new Map<string, { bytes: Uint8Array; contentType: string }>();
  return {
    data,
    async put(path, bytes, contentType) {
      data.set(path, { bytes, contentType });
    },
    async get(path) {
      return data.get(path) ?? null;
    },
    async signedUrl(path, ttl) {
      if (!data.has(path)) throw new HrClientError(404, 'NOT_FOUND', 'File not found.');
      return `memory://${path}?ttl=${ttl}`;
    },
  };
}

/**
 * Tests only: run requests in-process against `w` (pass a MemoryHrRepo and
 * MemoryMailer from the core). Without one, an empty world is made on first use.
 */
export function __setHrTransportForTests(t: HrTransport | null, w?: Partial<MemoryWorld>): void {
  transportOverride = t;
  pendingWorld = t === 'memory' ? (w ?? {}) : null;
  world = null;
}

let pendingWorld: Partial<MemoryWorld> | null = null;

async function memoryWorld(): Promise<MemoryWorld> {
  if (world) return world;
  const [{ MemoryHrRepo }, { MemoryMailer }] = await Promise.all([
    import('../../../supabase/functions/_shared/hrms/memoryRepo.ts'),
    import('../../../supabase/functions/_shared/hrms/mailer.ts'),
  ]);
  const w = pendingWorld ?? {};
  world = { repo: w.repo ?? new MemoryHrRepo(), mailer: w.mailer ?? new MemoryMailer(), files: w.files ?? memoryFileStore(), ats: w.ats ?? null, now: w.now, randomHex: w.randomHex };
  return world;
}

const isPublicPath = (path: string) => path.startsWith('/public/');
const isMutation = (method: string) => !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());

export function hrTransport(): HrTransport {
  return transportOverride ?? defaultHrTransport();
}

type ProfileLike = Pick<Profile, 'id' | 'email' | 'full_name' | 'role' | 'department_code' | 'org_role' | 'status'>;

export function profileToHrActor(p: ProfileLike): Actor {
  // The server's policy normalizes department aliases.
  const dept = String(p.department_code ?? p.role ?? '').toLowerCase();
  return {
    profile_id: p.id ?? null,
    email: String(p.email || '').toLowerCase(),
    department_code: dept,
    org_role: dept === 'admin' || p.org_role === 'admin' ? 'admin' : p.org_role === 'team_lead' ? 'team_lead' : 'employee',
    status: p.status ?? 'active',
    full_name: p.full_name ?? null,
  };
}

function authHeaders(): Record<string, string> {
  const session = loadSavedGoogleSession();
  const headers: Record<string, string> = {};
  if (session?.accessToken) headers['x-google-access-token'] = session.accessToken;
  else if (session?.devToken) headers['x-digo-dev-token'] = session.devToken;
  return headers;
}

function qs(query?: Record<string, string | undefined>): string {
  if (!query) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

let memoryActor: ProfileLike | null = null;
/** Tests: who is calling in memory mode. */
export function __setHrActorForTests(p: ProfileLike | null): void {
  memoryActor = p;
}

export async function hrRequest<T>(method: string, path: string, body?: unknown, query?: Record<string, string | undefined>, retried = false): Promise<T> {
  const transport = hrTransport();
  if (transport === 'unavailable') {
    throw new HrClientError(503, 'FEATURE_DISABLED', 'The HR system is not set up for this environment yet.');
  }
  if (transport === 'memory') {
    const w = await memoryWorld();
    const [{ HrContext }, { routeHr, routePublic }, { PUBLIC_ACTOR }] = await Promise.all([
      import('../../../supabase/functions/_shared/hrms/context.ts'),
      import('../../../supabase/functions/_shared/hrms/router.ts'),
      import('../../../supabase/functions/_shared/hrms/types.ts'),
    ]);
    const pub = isPublicPath(path);
    if (!pub && !memoryActor) throw new HrClientError(401, 'UNAUTHORIZED', 'Sign in again to continue.');
    const actor = pub ? PUBLIC_ACTOR : profileToHrActor(memoryActor!);
    const route = { method, path, query: new URLSearchParams(qs(query).slice(1)), body: body ?? null };
    try {
      const run = async () => {
        const ctx = new HrContext({ actor, repo: w.repo, files: w.files, mailer: w.mailer, ats: w.ats ?? null, now: w.now, randomHex: w.randomHex });
        return pub ? routePublic(ctx, route) : routeHr(ctx, route);
      };
      const res = isMutation(method) ? await w.repo.transaction(run) : await run();
      if (res.status >= 400) {
        const b = res.body as { error?: string; code?: string };
        throw new HrClientError(res.status, b.code ?? 'ERROR', b.error ?? 'Request failed.');
      }
      if (isMutation(method)) changed();
      return JSON.parse(JSON.stringify(res.body)) as T;
    } catch (err) {
      if (err instanceof HrClientError) throw err;
      const e = err as { status?: number; code?: string; message?: string; details?: Record<string, unknown> };
      throw new HrClientError(e.status ?? 500, e.code ?? 'ERROR', e.message ?? 'Request failed.', e.details);
    }
  }

  const base = transport === 'function' ? `${String(import.meta.env.VITE_SUPABASE_URL).replace(/\/+$/, '')}/functions/v1/hrms` : '/__crm_hrms';
  const session = isPublicPath(path) ? null : loadSavedGoogleSession();
  if (transport === 'function' && !isPublicPath(path) && session && !session.accessToken && session.devToken) {
    throw new HrClientError(
      401,
      'GOOGLE_SIGNIN_REQUIRED',
      'Live Supabase HRMS requires Google Sign-In (Dev Quick Login works only with local dev data). Sign out and sign in with your @digosolution.com Google account.',
    );
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(isPublicPath(path) ? {} : authHeaders()) };
  if (transport === 'function') {
    headers.apikey = String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? '');
    if (session && !session.accessToken) Object.assign(headers, await testLoginHeaders());
  }
  let resp: Response;
  try {
    resp = await fetch(`${base}${path}${qs(query)}`, {
      method,
      headers,
      body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new HrClientError(0, 'NETWORK', 'Could not reach the server. Check your connection and try again.');
  }
  const json = (await resp.json().catch(() => ({}))) as { error?: string; code?: string; details?: Record<string, unknown> };
  if (resp.status === 401 && !retried && !isPublicPath(path)) {
    try {
      const { reacquireGoogleToken } = await import('@/lib/googleAuth');
      if (await reacquireGoogleToken()) return hrRequest<T>(method, path, body, query, true);
    } catch {
      /* fall through */
    }
  }
  if (resp.status === 401 && !isPublicPath(path)) {
    throw new HrClientError(401, 'SESSION_EXPIRED', 'Your sign-in has expired. Sign out, then sign in again.');
  }
  if (!resp.ok) throw new HrClientError(resp.status, json.code ?? 'ERROR', json.error ?? `Request failed (${resp.status}).`, json.details);
  if (isMutation(method)) changed();
  return json as T;
}

function changed(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(HRMS_UPDATED_EVENT));
}

/** Reads a File as base64 for upload (the server re-checks type and size). */
export function fileToUpload(file: File): Promise<{ name: string; type: string; data: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve({ name: file.name, type: file.type, data: result.slice(result.indexOf(',') + 1) });
    };
    reader.onerror = () => reject(new HrClientError(0, 'FILE_READ', 'The file could not be read.'));
    reader.readAsDataURL(file);
  });
}

export function base64ToBlobUrl(data: string, type = 'application/pdf'): string {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type }));
}
