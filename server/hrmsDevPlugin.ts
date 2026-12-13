/**
 * Dev-only Vite middleware for the HRMS: /__crm_hrms/*
 *
 * Mirrors the production `hrms` Edge Function — the same router, core and
 * permission rules from supabase/functions/_shared/hrms — but with
 *   - identity from resolveActor (Google token or HMAC dev quick-login token),
 *   - storage in .local-crm-hrms.json and private files in .local-crm-hrms-files/,
 *   - the employee directory read from the local CRM dev DB,
 *   - email through Resend only when RESEND_API_KEY is in .env (otherwise each
 *     message is recorded as "not configured" and printed to the dev console).
 * It never reads or writes the shared production database: test candidates stay local.
 * Never registered for `vite preview` or production builds.
 */
import * as crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Connect, Plugin } from 'vite';
import { HrContext } from '../supabase/functions/_shared/hrms/context.ts';
import { createMailer } from '../supabase/functions/_shared/hrms/mailer.ts';
import { emptyHrState, MemoryHrRepo, type HrState } from '../supabase/functions/_shared/hrms/memoryRepo.ts';
import type { FileStore, Mailer } from '../supabase/functions/_shared/hrms/repo.ts';
import { hrErrorResponse, isMutation, isPublicPath, routeHr, routePublic, runScheduled } from '../supabase/functions/_shared/hrms/router.ts';
import { HrError, PUBLIC_ACTOR, SYSTEM_ACTOR, type Actor, type DirectoryProfile, type OrgRole } from '../supabase/functions/_shared/hrms/types.ts';
import { normalizeDept } from '../supabase/functions/_shared/hrms/policy.ts';
import type { BridgeActorContext, DevDbRecord } from './cmsBridge';

export interface HrmsDevPluginConfig {
  storePath: string;
  filesDir: string;
  devPort: number;
  resolveActor: (authHeader: string, devTokenHeader: string) => Promise<BridgeActorContext>;
  readDevDb: () => DevDbRecord;
  rejectCrossOrigin: (req: IncomingMessage, res: ServerResponse, devPort: number) => boolean;
  readJsonBody: (req: IncomingMessage, maxBytes?: number) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, status: number, data: unknown) => void;
  resendApiKey?: string;
  emailFrom?: string;
}

export function readHrStore(storePath: string): HrState {
  if (!fs.existsSync(storePath)) return emptyHrState();
  try {
    return { ...emptyHrState(), ...(JSON.parse(fs.readFileSync(storePath, 'utf8')) as HrState) };
  } catch {
    throw new Error(`The dev HR store ${storePath} is not valid JSON. Fix or move it first.`);
  }
}

function writeHrStore(storePath: string, state: HrState): void {
  const tmp = `${storePath}.tmp`;
  const { directory: _d, ...persisted } = state;
  fs.writeFileSync(tmp, JSON.stringify(persisted, null, 2), 'utf8');
  fs.renameSync(tmp, storePath);
}

/**
 * The dev CRM DB has no departments table (it uses codes), so give the HR store
 * the six workspaces with stable ids. Company-account requests filed by
 * onboarding stay in the HR store in dev: create the employee in the CRM dev
 * Team page with the requested company email and the scheduled run links it.
 */
async function seedDevWorkspaces(repo: MemoryHrRepo): Promise<void> {
  const have = await repo.list<{ code: string }>('departments');
  const names: Record<string, string> = { admin: 'Administration', marketing: 'Marketing', hr: 'Human Resources', sales: 'Sales', finance: 'Finance', support: 'Support' };
  for (const [code, name] of Object.entries(names)) {
    if (!have.some((d) => d.code === code)) await repo.insert('departments', { id: `dev-dept-${code}`, code, name });
  }
}

/** The CRM dev DB profiles as the HR directory (department code + org role resolved like the app). */
export function directoryFromDevDb(db: DevDbRecord): DirectoryProfile[] {
  const depts = new Map((db.departments ?? []).map((d) => [String(d.id), String(d.code ?? '')]));
  return (db.profiles ?? []).map((p) => {
    const dept = normalizeDept(String(p.department_code ?? depts.get(String(p.department_id)) ?? p.role ?? ''));
    const raw = String(p.org_role ?? '');
    const org: OrgRole = dept === 'admin' || raw === 'admin' ? 'admin' : raw === 'team_lead' ? 'team_lead' : 'employee';
    return {
      id: String(p.id),
      email: String(p.email ?? '').toLowerCase(),
      full_name: String(p.full_name ?? p.email ?? ''),
      department_code: dept,
      org_role: org,
      status: String(p.status ?? 'active'),
      job_title: (p.job_title as string | null) ?? null,
      manager_id: (p.manager_id as string | null) ?? null,
    };
  });
}

// ---- local private file store ------------------------------------------------

const SIGNING_KEY = crypto.randomBytes(32);

function sign(rel: string, exp: number): string {
  return crypto.createHmac('sha256', SIGNING_KEY).update(`${rel}\n${exp}`).digest('hex');
}

export function createLocalFileStore(dir: string, devPort: number): FileStore {
  const resolve = (rel: string) => {
    if (!/^[A-Za-z0-9._/-]{1,300}$/.test(rel) || rel.includes('..') || rel.startsWith('/')) throw new HrError(400, 'BAD_PATH', 'Invalid file path.');
    const full = path.resolve(dir, rel);
    if (!full.startsWith(path.resolve(dir) + path.sep)) throw new HrError(400, 'BAD_PATH', 'Invalid file path.');
    return full;
  };
  return {
    async put(rel, bytes, contentType) {
      const full = resolve(rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, bytes);
      fs.writeFileSync(`${full}.type`, contentType);
    },
    async get(rel) {
      const full = resolve(rel);
      if (!fs.existsSync(full)) return null;
      const type = fs.existsSync(`${full}.type`) ? fs.readFileSync(`${full}.type`, 'utf8') : 'application/octet-stream';
      return { bytes: new Uint8Array(fs.readFileSync(full)), contentType: type };
    },
    async signedUrl(rel, ttl) {
      resolve(rel);
      const exp = Date.now() + ttl * 1000;
      return `http://localhost:${devPort}/__crm_hrms/files?p=${encodeURIComponent(rel)}&e=${exp}&s=${sign(rel, exp)}`;
    },
  };
}

function serveSignedFile(cfg: HrmsDevPluginConfig, url: URL, res: ServerResponse): void {
  const rel = url.searchParams.get('p') ?? '';
  const exp = Number(url.searchParams.get('e') ?? 0);
  const sig = url.searchParams.get('s') ?? '';
  const expected = sign(rel, exp);
  if (!rel || exp < Date.now() || sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    res.statusCode = 403;
    res.end('Link expired.');
    return;
  }
  const full = path.resolve(cfg.filesDir, rel);
  if (!full.startsWith(path.resolve(cfg.filesDir) + path.sep) || !fs.existsSync(full)) {
    res.statusCode = 404;
    res.end('Not found.');
    return;
  }
  const type = fs.existsSync(`${full}.type`) ? fs.readFileSync(`${full}.type`, 'utf8') : 'application/octet-stream';
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', `inline; filename="${path.basename(full).replace(/"/g, '')}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(fs.readFileSync(full));
}

function devMailer(cfg: HrmsDevPluginConfig): Mailer {
  if (cfg.resendApiKey) return createMailer({ resendApiKey: cfg.resendApiKey, from: cfg.emailFrom || 'Digo Solution Careers <careers@digosolution.com>' });
  return {
    async send(msg) {
      console.info(`[hrms dev email] to=${msg.to} subject="${msg.subject}"${msg.attachments?.length ? ` +${msg.attachments.length} attachment(s)` : ''}`);
      return { status: 'not_configured', provider: 'dev-console', error: 'Email is not configured in development (set RESEND_API_KEY in .env to send).' };
    },
  };
}

// One request at a time against the JSON file.
let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

export async function handleHrmsDevRequest(
  cfg: HrmsDevPluginConfig,
  req: { method: string; url: string; headers: Record<string, string | string[] | undefined> },
  body: unknown,
): Promise<{ status: number; body: unknown }> {
  const url = new URL(req.url || '/', `http://localhost:${cfg.devPort}`);
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const header = (k: string) => String(req.headers[k] ?? '').trim();
  const directory = directoryFromDevDb(cfg.readDevDb());

  let actor: Actor = PUBLIC_ACTOR;
  if (!isPublicPath(p) && p !== '/internal/run-scheduled') {
    try {
      const authHeader = header('authorization') || (header('x-google-access-token') ? `Bearer ${header('x-google-access-token')}` : '');
      const a = await cfg.resolveActor(authHeader, header('x-digo-dev-token'));
      const dept = normalizeDept(a.departmentCode);
      actor = {
        profile_id: a.id ?? null,
        email: a.email,
        department_code: dept,
        org_role: dept === 'admin' || a.orgRole === 'admin' ? 'admin' : a.orgRole === 'team_lead' ? 'team_lead' : 'employee',
        status: a.status ?? 'active',
        full_name: a.fullName || null,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sign in again.';
      const code = message.split(':')[0] || 'UNAUTHORIZED';
      return { status: code === 'UNAUTHORIZED' ? 401 : 403, body: { error: message.replace(/^[A-Z_]+:\s*/, ''), code } };
    }
  } else if (p === '/internal/run-scheduled') {
    actor = SYSTEM_ACTOR; // dev convenience: same-origin only (checked by the caller)
  }

  return serialized(async () => {
    try {
      const repo = new MemoryHrRepo(readHrStore(cfg.storePath), (s) => writeHrStore(cfg.storePath, s));
      repo.setDirectory(directory);
      await seedDevWorkspaces(repo);
      const make = (r: typeof repo) =>
        new HrContext({ actor, repo: r, files: createLocalFileStore(cfg.filesDir, cfg.devPort), mailer: devMailer(cfg) });
      const route = { method: req.method || 'GET', path: p, query: url.searchParams, body };
      if (p === '/internal/run-scheduled') {
        return { status: 200, body: await repo.transaction(() => runScheduled(make(repo))) };
      }
      const run = () => (isPublicPath(p) ? routePublic(make(repo), route) : routeHr(make(repo), route));
      return isMutation(route.method) ? await repo.transaction(run) : await run();
    } catch (err) {
      return hrErrorResponse(err);
    }
  });
}

export function hrmsDevPlugin(cfg: HrmsDevPluginConfig): Plugin {
  const register = (middlewares: Connect.Server) => {
    middlewares.use('/__crm_hrms', async (req, res) => {
      try {
        const method = (req.method || 'GET').toUpperCase();
        const url = new URL(req.url || '/', `http://localhost:${cfg.devPort}`);
        if (method === 'GET' && url.pathname === '/files') {
          serveSignedFile(cfg, url, res);
          return;
        }
        let body: unknown = null;
        if (method !== 'GET') {
          if (cfg.rejectCrossOrigin(req, res, cfg.devPort)) return;
          body = await cfg.readJsonBody(req, 16 * 1024 * 1024);
        }
        const out = await handleHrmsDevRequest(cfg, { method, url: req.url || '/', headers: req.headers }, body);
        cfg.sendJson(res, out.status, out.body);
      } catch (err) {
        const out = hrErrorResponse(err);
        cfg.sendJson(res, out.status, out.body);
      }
    });
  };
  return {
    name: 'crm-hrms-dev',
    configureServer(server) {
      register(server.middlewares);
    },
  };
}
