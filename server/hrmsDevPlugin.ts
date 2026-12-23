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
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Connect, Plugin } from 'vite';
import { HrContext } from '../supabase/functions/_shared/hrms/context.ts';
import { createAwsAtsProvider, type AwsAtsConfig } from '../supabase/functions/_shared/hrms/cvScreening.ts';
import { createMailer, type SesConfig } from '../supabase/functions/_shared/hrms/mailer.ts';
import { emptyHrState, MemoryHrRepo, type HrState } from '../supabase/functions/_shared/hrms/memoryRepo.ts';
import { TABLES, type AtsProvider, type FileStore, type Mailer, type Row, type TableName } from '../supabase/functions/_shared/hrms/repo.ts';
import { hrErrorResponse, isMutation, isPublicPath, routeHr, routePublic, runScheduled } from '../supabase/functions/_shared/hrms/router.ts';
import { HrError, PUBLIC_ACTOR, SYSTEM_ACTOR, type Actor, type DirectoryProfile, type OrgRole } from '../supabase/functions/_shared/hrms/types.ts';
import { normalizeDept } from '../supabase/functions/_shared/hrms/policy.ts';
import { buildWelcomeEmail } from '../supabase/functions/_shared/welcomeEmail.ts';
import type { BridgeActorContext, DevDbRecord } from './cmsBridge';

export interface HrmsDevPluginConfig {
  storePath: string;
  filesDir: string;
  devPort: number;
  resolveActor: (authHeader: string, devTokenHeader: string) => Promise<BridgeActorContext>;
  readDevDb: () => DevDbRecord;
  /** Lets Admin see the company-account requests HR files (one table in Supabase). */
  writeDevDb?: (db: DevDbRecord) => void;
  /** Domains a company email may use. */
  allowedDomains?: string[];
  rejectCrossOrigin: (req: IncomingMessage, res: ServerResponse, devPort: number) => boolean;
  readJsonBody: (req: IncomingMessage, maxBytes?: number) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, status: number, data: unknown) => void;
  resendApiKey?: string;
  emailFrom?: string;
  emailReplyTo?: string;
  /** Amazon SES (same keys the Edge Function uses); used when Resend is not set. */
  ses?: SesConfig | null;
  emailWebhookUrl?: string;
  /** Sender for the employee welcome email (falls back to emailFrom). */
  welcomeEmailFrom?: string;
  /** Portal link in the welcome email (defaults to this dev server). */
  appLoginUrl?: string;
  supabaseUrl?: string;
  serviceRoleKey?: string;
  syncFromSupabase?: boolean;
  awsAts?: AwsAtsConfig | null;
  ats?: AtsProvider | null;
  /**
   * How often the dev server runs the scheduled HR job (intake acknowledgement,
   * AI CV screening, reminders...) that pg_cron runs in production. Without it,
   * applications the website inserts directly are never processed or scored.
   * 0 turns it off. Default 60 s.
   */
  scheduledIntervalMs?: number;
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
 * the six workspaces with stable ids.
 */
async function seedDevWorkspaces(repo: MemoryHrRepo): Promise<void> {
  const have = await repo.list<{ code: string }>('departments');
  const names: Record<string, string> = { admin: 'Administration', marketing: 'Marketing', hr: 'Human Resources', sales: 'Sales', finance: 'Finance', support: 'Support' };
  for (const [code, name] of Object.entries(names)) {
    if (!have.some((d) => d.code === code)) await repo.insert('departments', { id: `dev-dept-${code}`, code, name });
  }
}

type RequestRow = Record<string, unknown> & { id: string; status: string };

/** Admin's decision on a company-account request, from the CRM dev DB to the HR store. */
export async function pullEmailDecisions(repo: MemoryHrRepo, db: DevDbRecord): Promise<void> {
  const crm = new Map((db.emailProvisioningRequests ?? []).map((r) => [String(r.id), r]));
  for (const r of await repo.list<RequestRow>('email_provisioning_requests', { status: 'pending' })) {
    const decided = crm.get(r.id);
    if (!decided || !decided.status || decided.status === 'pending') continue;
    await repo.update('email_provisioning_requests', r.id, {
      status: decided.status,
      provisioned_email: decided.provisioned_email ?? null,
      provisioned_user_id: decided.provisioned_user_id ?? null,
      rejection_reason: decided.rejection_reason ?? null,
    });
  }
}

/** Company-account requests Admin cannot see yet, in the CRM dev DB's shape. */
export async function missingEmailRequests(repo: MemoryHrRepo, db: DevDbRecord): Promise<Array<Record<string, unknown>>> {
  const known = new Set((db.emailProvisioningRequests ?? []).map((r) => String(r.id)));
  const names = new Map((db.profiles ?? []).map((p) => [String(p.id), p.full_name]));
  return (await repo.list<RequestRow>('email_provisioning_requests', { status: 'pending' }))
    .filter((r) => !known.has(r.id))
    .map((r) => ({
      ...r,
      department_id: r.department_code,
      org_role: 'employee',
      requested_by_name: names.get(String(r.requested_by)) ?? null,
      welcome_email_status: 'not_sent',
      updated_at: r.created_at,
    }));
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
      phone: (p.phone as string | null) ?? null,
      joined_on: (p.joined_on as string | null) ?? null,
    };
  });
}

// ---- local private file store ------------------------------------------------

const SIGNING_KEY = crypto.randomBytes(32);

function sign(rel: string, exp: number): string {
  return crypto.createHmac('sha256', SIGNING_KEY).update(`${rel}\n${exp}`).digest('hex');
}

export function createLocalFileStore(dir: string, devPort: number, adminClient: SupabaseClient | null = null): FileStore {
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
      if (fs.existsSync(full)) {
        const type = fs.existsSync(`${full}.type`) ? fs.readFileSync(`${full}.type`, 'utf8') : 'application/octet-stream';
        return { bytes: new Uint8Array(fs.readFileSync(full)), contentType: type };
      }
      if (adminClient) {
        const { data, error } = await adminClient.storage.from('hr-private').download(rel);
        if (!error && data) {
          return { bytes: new Uint8Array(await data.arrayBuffer()), contentType: data.type || 'application/octet-stream' };
        }
      }
      return null;
    },
    async signedUrl(rel, ttl) {
      const full = resolve(rel);
      if (!fs.existsSync(full) && adminClient) {
        const { data, error } = await adminClient.storage.from('hr-private').createSignedUrl(rel, ttl);
        if (!error && data?.signedUrl) return data.signedUrl;
      }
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
  if (cfg.resendApiKey || cfg.ses || cfg.emailWebhookUrl) {
    const real = createMailer({
      resendApiKey: cfg.resendApiKey || null,
      ses: cfg.ses ?? null,
      webhookUrl: cfg.emailWebhookUrl || null,
      from: cfg.emailFrom || 'Digo Solution Careers <careers@digosolution.com>',
      replyTo: cfg.emailReplyTo || null,
    });
    return {
      async send(msg) {
        const out = await real.send(msg);
        const tag = `[hrms dev email] ${out.status} via ${out.provider} to=${msg.to} subject="${msg.subject}"`;
        if (out.status === 'sent') console.info(tag);
        else console.warn(`${tag}${out.error ? ` — ${out.error}` : ''}`);
        return out;
      },
    };
  }
  return {
    async send(msg) {
      console.info(`[hrms dev email] to=${msg.to} subject="${msg.subject}"${msg.attachments?.length ? ` +${msg.attachments.length} attachment(s)` : ''}`);
      return { status: 'not_configured', provider: 'dev-console', error: 'Email is not configured in development (set RESEND_API_KEY, SES_FROM_EMAIL or EMAIL_WEBHOOK_URL in .env to send).' };
    },
  };
}

let cachedAdminKey = '';
let cachedAdminClient: SupabaseClient | null = null;
function getAdminClient(cfg: HrmsDevPluginConfig): SupabaseClient | null {
  if (!cfg.supabaseUrl || !cfg.serviceRoleKey) return null;
  const key = `${cfg.supabaseUrl}|${cfg.serviceRoleKey}`;
  if (key !== cachedAdminKey) {
    cachedAdminKey = key;
    cachedAdminClient = createClient(cfg.supabaseUrl, cfg.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return cachedAdminClient;
}

function pickTableColumns(table: TableName, src: Record<string, unknown>): Row {
  const row: Row = {};
  for (const col of TABLES[table].columns) {
    if (src[col] !== undefined) row[col] = src[col];
  }
  return row;
}

let lastSupabaseSyncAt = 0;
const SUPABASE_SYNC_TTL_MS = 15_000;

async function syncSupabaseRecruitment(repo: MemoryHrRepo, admin: SupabaseClient): Promise<number> {
  const existingCareers = await repo.list<Row>('careers');
  if (Date.now() - lastSupabaseSyncAt < SUPABASE_SYNC_TTL_MS && existingCareers.length > 0) return 0;
  let newApplications = 0;

  try {
    const [careersRes, privRes, candsRes, appsRes] = await Promise.all([
      admin.from('careers').select('*'),
      admin.from('hr_job_private').select('*'),
      admin.from('hr_candidates').select('*'),
      admin.from('career_applications').select('*'),
    ]);
    if (careersRes.error && appsRes.error) return 0;

    const careersById = new Map(existingCareers.map((r) => [String(r.id), r]));
    for (const raw of (careersRes.data ?? []) as Record<string, unknown>[]) {
      const picked = pickTableColumns('careers', raw);
      const row: Row = {
        ...picked,
        description: typeof picked.description === 'string' ? picked.description : '',
        skills: Array.isArray(picked.skills) ? picked.skills : [],
        questions: Array.isArray(picked.questions) ? picked.questions : [],
        positions: typeof picked.positions === 'number' ? picked.positions : 1,
        job_status: typeof picked.job_status === 'string' ? picked.job_status : (picked.is_active === false ? 'closed' : 'published'),
        is_active: typeof picked.is_active === 'boolean' ? picked.is_active : true,
        salary_currency: typeof picked.salary_currency === 'string' ? picked.salary_currency : 'NPR',
        salary_visible: typeof picked.salary_visible === 'boolean' ? picked.salary_visible : false,
      };
      const cur = careersById.get(String(row.id));
      if (!cur) {
        await repo.insert('careers', row);
        careersById.set(String(row.id), row);
      } else if (row.updated_at && String(row.updated_at) > String(cur.updated_at ?? '')) {
        const { version: _v, ...patch } = row;
        await repo.update('careers', String(row.id), patch);
      }
    }

    const existingPriv = new Set((await repo.list<Row>('hr_job_private')).map((r) => String(r.id)));
    for (const raw of (privRes.data ?? []) as Record<string, unknown>[]) {
      const row = pickTableColumns('hr_job_private', raw);
      if (row.id && careersById.has(String(row.id)) && !existingPriv.has(String(row.id))) {
        await repo.insert('hr_job_private', row);
      }
    }

    const existingCands = await repo.list<Row>('hr_candidates');
    const candById = new Map(existingCands.map((r) => [String(r.id), r]));
    const candByEmail = new Map(existingCands.map((r) => [String(r.email ?? '').toLowerCase(), r]));
    for (const raw of (candsRes.data ?? []) as Record<string, unknown>[]) {
      const row = pickTableColumns('hr_candidates', raw);
      const email = String(row.email ?? '').toLowerCase();
      if (row.id && !candById.has(String(row.id)) && (!email || !candByEmail.has(email))) {
        await repo.insert('hr_candidates', row);
        candById.set(String(row.id), row);
        if (email) candByEmail.set(email, row);
      }
    }

    const existingApps = await repo.list<Row>('career_applications');
    const appsById = new Map(existingApps.map((r) => [String(r.id), r]));
    for (const raw of (appsRes.data ?? []) as Record<string, unknown>[]) {
      const picked = pickTableColumns('career_applications', raw);
      const email = String(picked.email ?? '').toLowerCase();
      const matchedCand = (picked.candidate_id ? candById.get(String(picked.candidate_id)) : undefined) ?? (email ? candByEmail.get(email) : undefined);
      const row: Row = {
        ...picked,
        candidate_id: matchedCand ? String(matchedCand.id) : (picked.candidate_id ?? null),
        skills: Array.isArray(picked.skills) ? picked.skills : [],
        answers: picked.answers && typeof picked.answers === 'object' ? picked.answers : {},
        source: typeof picked.source === 'string' ? picked.source : 'legacy',
        pipeline_status: typeof picked.pipeline_status === 'string' ? picked.pipeline_status : 'applied',
        status: typeof picked.status === 'string' ? picked.status : 'New',
      };
      const cur = appsById.get(String(row.id));
      if (!cur) {
        await repo.insert('career_applications', row);
        appsById.set(String(row.id), row);
        newApplications += 1;
      } else if (row.updated_at && String(row.updated_at) > String(cur.updated_at ?? '')) {
        const { version: _v, ...patch } = row;
        await repo.update('career_applications', String(row.id), patch);
      }
    }
  } catch (err) {
    console.warn('[hrms dev sync] Could not sync from Supabase:', err instanceof Error ? err.message : err);
  } finally {
    lastSupabaseSyncAt = Date.now();
  }
  return newApplications;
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

  // Admin provisioned an employee in local mode: send the welcome email the
  // provision-employee-email Edge Function sends in production.
  if (p === '/admin/welcome-email') {
    if ((req.method || 'GET').toUpperCase() !== 'POST') return { status: 405, body: { error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' } };
    if (actor.org_role !== 'admin') return { status: 403, body: { error: 'Only admins can send welcome emails.', code: 'FORBIDDEN' } };
    const b = (body ?? {}) as Record<string, unknown>;
    const str = (k: string) => (typeof b[k] === 'string' ? (b[k] as string).trim() : '');
    const personalEmail = str('personalEmail').toLowerCase();
    const companyEmail = str('companyEmail').toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(personalEmail) || !companyEmail.includes('@') || !str('fullName') || !str('password')) {
      return { status: 400, body: { error: 'personalEmail, companyEmail, fullName and password are required.', code: 'INVALID_INPUT' } };
    }
    const out = await devMailer({ ...cfg, emailFrom: cfg.welcomeEmailFrom || cfg.emailFrom }).send(
      buildWelcomeEmail({
        personalEmail,
        companyEmail,
        fullName: str('fullName'),
        password: str('password'),
        departmentName: str('departmentName') || 'Digo Solution',
        loginUrl: cfg.appLoginUrl || `http://localhost:${cfg.devPort}`,
      }),
    );
    return {
      status: 200,
      body: {
        welcomeEmailStatus: out.status === 'sent' ? 'sent' : out.status === 'failed' ? 'failed' : 'not_sent',
        welcomeEmailError: out.error ?? null,
      },
    };
  }

  return serialized(async () => {
    try {
      const adminClient = cfg.syncFromSupabase ? getAdminClient(cfg) : null;
      const repo = new MemoryHrRepo(readHrStore(cfg.storePath), (s) => writeHrStore(cfg.storePath, s));
      repo.setDirectory(directory);
      await seedDevWorkspaces(repo);
      await pullEmailDecisions(repo, cfg.readDevDb());
      const shareRequests = async () => {
        if (!cfg.writeDevDb) return;
        const db = cfg.readDevDb();
        const missing = await missingEmailRequests(repo, db);
        if (missing.length) cfg.writeDevDb({ ...db, emailProvisioningRequests: [...missing, ...(db.emailProvisioningRequests ?? [])] });
      };
      const arrived = adminClient ? await syncSupabaseRecruitment(repo, adminClient) : 0;
      // New website applications: acknowledge and scan them now, not at the next tick.
      if (arrived > 0 && p !== '/internal/run-scheduled') kickDevScheduler();
      const make = (r: typeof repo) =>
        new HrContext({
          actor,
          repo: r,
          files: createLocalFileStore(cfg.filesDir, cfg.devPort, adminClient),
          mailer: devMailer(cfg),
          ats: cfg.ats ?? createAwsAtsProvider(cfg.awsAts ?? null),
          companyDomains: cfg.allowedDomains,
        });
      const route = { method: req.method || 'GET', path: p, query: url.searchParams, body };
      if (p === '/internal/run-scheduled') {
        const done = await repo.transaction(() => runScheduled(make(repo)));
        await shareRequests();
        return { status: 200, body: done };
      }
      const run = () => (isPublicPath(p) ? routePublic(make(repo), route) : routeHr(make(repo), route));
      if (!isMutation(route.method)) return await run();
      const result = await repo.transaction(run);
      await shareRequests();
      return result;
    } catch (err) {
      return hrErrorResponse(err);
    }
  });
}

// ---- dev scheduler ----------------------------------------------------------
// Does locally what pg_cron does in production: intake acknowledgements, AI CV
// screening, reminders... One timer per process, kept on globalThis because
// Vite restarts the server in-process whenever vite.config or a file it loads
// changes; a timer tied to one server instance could be lost on restart.

interface DevScheduler {
  cfg: HrmsDevPluginConfig;
  timer: ReturnType<typeof setInterval> | null;
  runningSince: number | null;
  again: boolean;
  startedAt: string;
  lastRunAt: string | null;
  lastResult: unknown;
  lastError: string | null;
}
const SCHEDULER_KEY = '__crmHrmsDevScheduler';
const STUCK_AFTER_MS = 5 * 60_000;

function scheduler(): DevScheduler | undefined {
  return (globalThis as Record<string, unknown>)[SCHEDULER_KEY] as DevScheduler | undefined;
}

async function runDevSchedulerTick(): Promise<void> {
  const st = scheduler();
  if (!st) return;
  if (st.runningSince && Date.now() - st.runningSince < STUCK_AFTER_MS) {
    st.again = true; // run once more when the current run ends
    return;
  }
  st.runningSince = Date.now();
  st.again = false;
  try {
    const out = await handleHrmsDevRequest(st.cfg, { method: 'POST', url: '/internal/run-scheduled', headers: {} }, {});
    const counts = (out.body ?? {}) as Record<string, number>;
    const did = Object.entries(counts).filter(([, n]) => typeof n === 'number' && n > 0);
    st.lastResult = out.body;
    st.lastError = out.status >= 400 ? JSON.stringify(out.body).slice(0, 500) : null;
    if (out.status >= 400) console.warn('[hrms dev scheduler] failed:', out.body);
    else if (did.length) console.info(`[hrms dev scheduler] ${did.map(([k, n]) => `${k}=${n}`).join(' ')}`);
  } catch (err) {
    st.lastError = err instanceof Error ? err.message : String(err);
    console.warn('[hrms dev scheduler] failed:', st.lastError);
  } finally {
    st.lastRunAt = new Date().toISOString();
    st.runningSince = null;
    if (st.again) setTimeout(() => void runDevSchedulerTick(), 1_000);
  }
}

/** Run the scheduled job soon (e.g. a new application just arrived). */
export function kickDevScheduler(): void {
  if (scheduler()?.timer) setTimeout(() => void runDevSchedulerTick(), 500);
}

function startDevScheduler(cfg: HrmsDevPluginConfig): void {
  const every = cfg.scheduledIntervalMs ?? 60_000;
  const prev = scheduler();
  if (prev?.timer) clearInterval(prev.timer);
  if (every <= 0) {
    (globalThis as Record<string, unknown>)[SCHEDULER_KEY] = undefined;
    return;
  }
  const st: DevScheduler = {
    cfg,
    timer: null,
    runningSince: prev?.runningSince ?? null,
    again: false,
    startedAt: new Date().toISOString(),
    lastRunAt: prev?.lastRunAt ?? null,
    lastResult: prev?.lastResult ?? null,
    lastError: prev?.lastError ?? null,
  };
  st.timer = setInterval(() => void runDevSchedulerTick(), every);
  st.timer.unref?.();
  (globalThis as Record<string, unknown>)[SCHEDULER_KEY] = st;
  setTimeout(() => void runDevSchedulerTick(), 5_000).unref?.();
  console.info(`[hrms dev scheduler] running every ${Math.round(every / 1000)} s (CV screening, intake emails, reminders)`);
}

export function hrmsDevPlugin(cfg: HrmsDevPluginConfig): Plugin {
  const register = (middlewares: Connect.Server) => {
    middlewares.use('/__crm_hrms', async (req, res) => {
      try {
        const method = (req.method || 'GET').toUpperCase();
        const url = new URL(req.url || '/', `http://localhost:${cfg.devPort}`);
        if (method === 'GET' && url.pathname === '/scheduler') {
          const st = scheduler();
          cfg.sendJson(res, 200, st
            ? { enabled: Boolean(st.timer), every_seconds: Math.round((st.cfg.scheduledIntervalMs ?? 60_000) / 1000), started_at: st.startedAt, running_since: st.runningSince ? new Date(st.runningSince).toISOString() : null, last_run_at: st.lastRunAt, last_result: st.lastResult, last_error: st.lastError }
            : { enabled: false });
          return;
        }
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
      startDevScheduler(cfg);
    },
  };
}
