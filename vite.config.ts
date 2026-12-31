import react from '@vitejs/plugin-react';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import path from 'path';
import fs from 'node:fs';
import { pbkdf2, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import type { Connect } from 'vite';
import {
  shouldAdoptRemoteProfile,
} from './src/lib/profileAuthority';
import { preferHandoverAwareRows } from './src/lib/handover/staleOwnerGuard';
import {
  resolveActor,
  filterRowsForActor,
  applyOverlayToRows,
  assignmentTimeFor,
  isRowAssignedToActor,
  employeeCanWriteTable,
  verifyEmployeeOwnsRow,
  checkStorageAllowed,
  checkFunctionAllowed,
  CMS_READ_ONLY_TABLES,
  isSafeSelectString,
  isSafeStoragePath,
  isMissingColumnError,
  stripOverlayColumns,
  sanitizeDbStateForClient,
  issueDevSessionToken,
  verifyDevSessionToken,
  initDevSessionSecret,
  renewDevSessionTokenIfStale,
  DEV_TOKEN_RENEWED_HEADER,
  CRM_ONLY_BLOG_STATUSES,
  pickBlogRevisionFields,
  type BlogPendingRevision,
  ALLOWED_CMS_TABLES,
  OVERLAY_ONLY_COLUMNS,
  withLiveEmployeeIds,
  INQUIRY_TRANSFER_COLUMNS,
  validateTeamLeadInquiryAssignment,
  normalizeDeptLocal,
  resolveOrgRoleLocal,
  isDesignatedAdminLocal,
  type OrgRole,
  type CmsAssignmentOverlay,
  type DevDbRecord,
  type BridgeActorContext,
} from './server/cmsBridge';
import { marketingApiPlugin, resolveDmDbPath } from './server/marketingApi';
import { customFieldsDevPlugin } from './server/customFieldsDevPlugin';
import { partnerBillingDevPlugin } from './server/partnerBillingDevPlugin';
import { hrmsDevPlugin } from './server/hrmsDevPlugin';
import { blogAiDevPlugin } from './server/blogAiDevPlugin';
import { searchConsoleDevPlugin } from './server/searchConsoleDevPlugin';
import { readPublishConfig } from './supabase/functions/_shared/marketing/socialPublishing.ts';
import { readAiConfig } from './supabase/functions/_shared/marketing/socialAi.ts';
import { readBlogAiConfig } from './supabase/functions/_shared/marketing/blogAi.ts';
import { readSearchConsoleConfig } from './supabase/functions/_shared/marketing/searchConsole.ts';
import {
  createPortalPublisher,
  portalPublisherEnabled,
} from './supabase-crm/supabase/functions/_shared/billing/portalPublisher';

// ---------------------------------------------------------------------------
// DB helpers
// ---------------------------------------------------------------------------

const DB_PATH = path.resolve(__dirname, '.local-crm-db.json');
/** Dev store for partner custom fields (production uses the dedicated CRM Supabase project). */
const CUSTOM_FIELDS_STORE_PATH = path.resolve(__dirname, '.local-crm-custom-fields.json');
const PARTNER_BILLS_STORE_PATH = path.resolve(__dirname, '.local-crm-partner-bills.json');
/** Dev HRMS store and private files (production: the shared project via the `hrms` Edge Function). */
const HRMS_STORE_PATH = path.resolve(__dirname, '.local-crm-hrms.json');
const HRMS_FILES_DIR = path.resolve(__dirname, '.local-crm-hrms-files');

function readDevDb(): DevDbRecord {
  if (!fs.existsSync(DB_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(DB_PATH, 'utf8')) as DevDbRecord;
  } catch {
    return {};
  }
}

function writeDevDb(state: DevDbRecord): void {
  fs.writeFileSync(DB_PATH, JSON.stringify(state, null, 2), 'utf8');
}

// ---------------------------------------------------------------------------
// Merge helpers
// ---------------------------------------------------------------------------

function mergeAuditLogs(
  existingLogs: Array<Record<string, unknown>>,
  incomingLogs: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  const byKey = new Map<string, Record<string, unknown>>();
  const makeKey = (log: Record<string, unknown>): string => {
    const createdAt = String(log.created_at ?? '');
    if (createdAt) {
      return `${String(log.table_name ?? '')}:${String(log.record_id ?? '')}:${String(log.action ?? '')}:${String(log.actor_id ?? '')}:${createdAt}`;
    }
    return `id:${String(log.id ?? '')}:${String(log.table_name ?? '')}:${String(log.record_id ?? '')}`;
  };
  for (const log of existingLogs) byKey.set(makeKey(log), log);
  for (const log of incomingLogs) {
    const k = makeKey(log);
    if (!byKey.has(k)) byKey.set(k, log);
  }
  return Array.from(byKey.values()).sort((a, b) => {
    const ta = Date.parse(String(a.created_at ?? '')) || 0;
    const tb = Date.parse(String(b.created_at ?? '')) || 0;
    if (tb !== ta) return tb - ta;
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  });
}

function mergeByIdWithTimestamp(
  existingRows: Array<Record<string, unknown>>,
  incomingRows: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  const byId = new Map<string, Record<string, unknown>>();
  for (const row of existingRows) {
    const id = String(row.id ?? '');
    if (id) byId.set(id, row);
  }
  for (const row of incomingRows) {
    const id = String(row.id ?? '');
    if (!id) continue;
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, row);
      continue;
    }
    const existingTime =
      Date.parse(String(existing.updated_at ?? existing.created_at ?? '')) || 0;
    const incomingTime =
      Date.parse(String(row.updated_at ?? row.created_at ?? '')) || 0;
    if (incomingTime >= existingTime) byId.set(id, row);
  }
  return Array.from(byId.values());
}

/**
 * Merge leave requests: a decided (approved/rejected) leave MUST NOT revert
 * to pending regardless of which copy is newer.
 */
function mergeLeaveRequests(
  existingRows: Array<Record<string, unknown>>,
  incomingRows: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  const byId = new Map<string, Record<string, unknown>>();
  for (const row of existingRows) {
    const id = String(row.id ?? '');
    if (id) byId.set(id, row);
  }
  for (const row of incomingRows) {
    const id = String(row.id ?? '');
    if (!id) continue;
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, row);
      continue;
    }
    // Preferred timestamp: decidedAt > createdAt
    const ts = (r: Record<string, unknown>) =>
      Date.parse(String(r.decidedAt ?? r.createdAt ?? '')) || 0;
    const existingDecided =
      existing.status === 'approved' || existing.status === 'rejected';
    const incomingDecided = row.status === 'approved' || row.status === 'rejected';

    if (existingDecided && !incomingDecided) {
      // Keep existing decided record; never revert to pending
      continue;
    }
    if (!existingDecided && incomingDecided) {
      byId.set(id, row);
      continue;
    }
    // Both decided or both pending: pick the most recent
    if (ts(row) >= ts(existing)) byId.set(id, row);
  }
  return Array.from(byId.values());
}

/**
 * Merge internal requests: preserve any non-open status.
 */
function mergeInternalRequests(
  existingRows: Array<Record<string, unknown>>,
  incomingRows: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  const byId = new Map<string, Record<string, unknown>>();
  for (const row of existingRows) {
    const id = String(row.id ?? '');
    if (id) byId.set(id, row);
  }
  for (const row of incomingRows) {
    const id = String(row.id ?? '');
    if (!id) continue;
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, row);
      continue;
    }
    const ts = (r: Record<string, unknown>) =>
      Date.parse(String(r.updatedAt ?? r.created ?? '')) || 0;
    const existingOpen = existing.status === 'open';
    const incomingOpen = row.status === 'open';

    if (!existingOpen && incomingOpen) continue; // keep decided
    if (existingOpen && !incomingOpen) {
      byId.set(id, row);
      continue;
    }
    if (ts(row) >= ts(existing)) byId.set(id, row);
  }
  return Array.from(byId.values());
}

function mergeDevDbStates(existing: DevDbRecord, incoming: DevDbRecord): DevDbRecord {
  const existingLogs = Array.isArray(existing.auditLogs) ? existing.auditLogs : [];
  const incomingLogs = Array.isArray(incoming.auditLogs) ? incoming.auditLogs : [];
  const mergedLogs = mergeAuditLogs(existingLogs, incomingLogs);

  const col = (key: string) =>
    mergeByIdWithTimestamp(
      Array.isArray(existing[key]) ? (existing[key] as Array<Record<string, unknown>>) : [],
      Array.isArray(incoming[key]) ? (incoming[key] as Array<Record<string, unknown>>) : [],
    );

  // A browser that has not seen a handover must not hand the record back to
  // its old owner (and a stale server copy must not win either).
  const handedOverCol = (key: 'clients' | 'leads' | 'activities') =>
    preferHandoverAwareRows(key, col(key), existing, incoming);

  const mergedLeaveRequests = mergeLeaveRequests(
    Array.isArray(existing.workspaceLeaveRequests)
      ? (existing.workspaceLeaveRequests as Array<Record<string, unknown>>)
      : [],
    Array.isArray(incoming.workspaceLeaveRequests)
      ? (incoming.workspaceLeaveRequests as Array<Record<string, unknown>>)
      : [],
  );

  const mergedInternalRequests = mergeInternalRequests(
    Array.isArray(existing.workspaceInternalRequests)
      ? (existing.workspaceInternalRequests as Array<Record<string, unknown>>)
      : [],
    Array.isArray(incoming.workspaceInternalRequests)
      ? (incoming.workspaceInternalRequests as Array<Record<string, unknown>>)
      : [],
  );

  const profileByEmail = new Map<string, Record<string, unknown>>();
  for (const prof of existing.profiles ?? []) {
    const email = String(prof.email ?? '').trim().toLowerCase();
    if (!email) continue;
    const canonDept = isDesignatedAdminLocal(email)
      ? 'admin'
      : normalizeDeptLocal(prof.department_code ?? prof.role);
    profileByEmail.set(email, {
      ...prof,
      role: canonDept,
      department_code: canonDept,
      department_id: canonDept,
      org_role: canonDept === 'admin' ? 'admin' : resolveOrgRoleLocal(prof),
    });
  }
  for (const prof of incoming.profiles ?? []) {
    const email = String(prof.email ?? '').trim().toLowerCase();
    if (!email) continue;
    const prev = profileByEmail.get(email);
    if (!prev) {
      const canonDept = isDesignatedAdminLocal(email)
        ? 'admin'
        : normalizeDeptLocal(prof.department_code ?? prof.role);
      profileByEmail.set(email, {
        ...prof,
        role: canonDept,
        department_code: canonDept,
        department_id: canonDept,
        org_role: canonDept === 'admin' ? 'admin' : resolveOrgRoleLocal(prof),
      });
      continue;
    }

    const keepExisting = shouldAdoptRemoteProfile(
      prev as { id: string; email?: string; updated_at?: string },
      existingLogs,
      prof as { id: string; email?: string; updated_at?: string },
      incomingLogs,
    );
    const selected = keepExisting ? prev : prof;

    if (isDesignatedAdminLocal(email)) {
      profileByEmail.set(email, {
        ...selected,
        role: 'admin',
        department_code: 'admin',
        department_id: 'admin',
        org_role: 'admin',
      });
    } else {
      const canonDept = normalizeDeptLocal(selected.department_code ?? selected.role);
      profileByEmail.set(email, {
        ...selected,
        role: canonDept,
        department_code: canonDept,
        department_id: canonDept,
        org_role: canonDept === 'admin' ? 'admin' : resolveOrgRoleLocal(selected),
        avatar_url: selected.avatar_url ?? (keepExisting ? prof : prev).avatar_url ?? null,
      });
    }
  }

  const inviteByEmail = new Map<string, Record<string, unknown>>();
  for (const inv of existing.invitations ?? []) {
    const email = String(inv.email ?? '').trim().toLowerCase();
    if (email) inviteByEmail.set(email, inv);
  }
  for (const inv of incoming.invitations ?? []) {
    const email = String(inv.email ?? '').trim().toLowerCase();
    if (email) inviteByEmail.set(email, inv);
  }

  const reqById = new Map<string, Record<string, unknown>>();
  for (const req of existing.emailProvisioningRequests ?? []) {
    const id = String(req.id ?? '');
    if (id) reqById.set(id, req);
  }
  for (const req of incoming.emailProvisioningRequests ?? []) {
    const id = String(req.id ?? '');
    if (id) reqById.set(id, req);
  }

  const mergedAssignments: Record<string, Record<string, CmsAssignmentOverlay>> = {
    ...(existing.cmsAssignments ?? {}),
  };
  for (const [tbl, mapObj] of Object.entries(incoming.cmsAssignments ?? {})) {
    mergedAssignments[tbl] = {
      ...(mergedAssignments[tbl] ?? {}),
      ...mapObj,
    };
  }

  return {
    ...existing,
    ...incoming,
    profiles: Array.from(profileByEmail.values()),
    invitations: Array.from(inviteByEmail.values()),
    emailProvisioningRequests: Array.from(reqById.values()),
    departmentTargets: col('departmentTargets'),
    employeeTargets: col('employeeTargets'),
    leads: handedOverCol('leads'),
    clients: handedOverCol('clients'),
    deals: col('deals'),
    activities: handedOverCol('activities'),
    stageHistory: col('stageHistory'),
    targets: col('targets'),
    handoffTasks: col('handoffTasks'),
    handovers: col('handovers'),
    ownershipHistory: col('ownershipHistory'),
    dailyLogs: col('dailyLogs'),
    leadNotes: col('leadNotes'),
    leadActivities: col('leadActivities'),
    quotations: col('quotations'),
    quotationItems: col('quotationItems'),
    quoteEvents: col('quoteEvents'),
    settings: col('settings'),
    workspaceLeaveRequests: mergedLeaveRequests,
    workspaceInternalRequests: mergedInternalRequests,
    auditLogs: mergedLogs,
    cmsAssignments: mergedAssignments,
  };
}

// ---------------------------------------------------------------------------
// CSRF / origin validation helpers
// ---------------------------------------------------------------------------

function isLocalhostRequest(req: IncomingMessage, devPort: number): boolean {
  const host = String(req.headers['host'] ?? '').split(':')[0].toLowerCase();
  return host === 'localhost' || host === '127.0.0.1';
}

function rejectCrossOrigin(req: IncomingMessage, res: ServerResponse, devPort: number): boolean {
  const ct = String(req.headers['content-type'] ?? '').toLowerCase();
  if (!ct.startsWith('application/json')) {
    sendJson(res, 400, { error: 'Content-Type must be application/json' });
    return true;
  }

  const fetchSite = String(req.headers['sec-fetch-site'] ?? '').toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
    sendJson(res, 403, { error: 'CSRF: cross-site requests are not allowed' });
    return true;
  }

  const origin = String(req.headers['origin'] ?? '').toLowerCase();
  if (origin) {
    try {
      const url = new URL(origin);
      const h = url.hostname;
      if (h !== 'localhost' && h !== '127.0.0.1') {
        sendJson(res, 403, { error: 'CSRF: origin not allowed' });
        return true;
      }
    } catch {
      sendJson(res, 403, { error: 'CSRF: invalid origin header' });
      return true;
    }
  }

  if (!isLocalhostRequest(req, devPort)) {
    sendJson(res, 403, { error: 'Requests must come from localhost' });
    return true;
  }

  return false;
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += String(chunk);
      if (body.length > 15 * 1024 * 1024) reject(new Error('Request body too large'));
    });
    req.on('end', () => {
      try {
        resolve(body ? (JSON.parse(body) as Record<string, unknown>) : {});
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

// ---------------------------------------------------------------------------
// Plugin: local CRM dev-sync  (/__local_crm_db)
// ---------------------------------------------------------------------------

function localCrmDevSyncPlugin(devPort: number): Plugin {
  const register = (middlewares: Connect.Server) => {
    middlewares.use('/__local_crm_db', (req, res) => {
      res.setHeader('Content-Type', 'application/json');

      if (req.method === 'GET') {
        if (!fs.existsSync(DB_PATH)) {
          res.end(JSON.stringify({ exists: false }));
          return;
        }
        try {
          const state = readDevDb();
          // Strip dev_test_password_hash before sending to any browser
          const sanitized = sanitizeDbStateForClient(state);
          res.end(JSON.stringify({ exists: true, state: sanitized }));
        } catch {
          res.end(JSON.stringify({ exists: false }));
        }
        return;
      }

      if (req.method === 'POST') {
        // CSRF / origin protection
        if (rejectCrossOrigin(req, res, devPort)) return;

        const url = new URL(req.url || '/', `http://localhost:${devPort}`);
        const isReset = url.searchParams.get('reset') === '1';

        // Reset is only allowed when explicitly enabled in env
        if (isReset && process.env.DIGO_ALLOW_DEV_RESET !== 'true') {
          sendJson(res, 403, {
            error: 'FORBIDDEN: ?reset=1 is disabled. Set DIGO_ALLOW_DEV_RESET=true to enable.',
          });
          return;
        }

        let body = '';
        req.on('data', (chunk) => {
          body += String(chunk);
        });
        req.on('end', () => {
          try {
            const incoming = JSON.parse(body || '{}') as DevDbRecord;
            const nextState =
              !isReset && fs.existsSync(DB_PATH)
                ? mergeDevDbStates(readDevDb(), incoming)
                : incoming;
            writeDevDb(nextState);
            res.end(JSON.stringify({ ok: true }));
          } catch {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false }));
          }
        });
        return;
      }

      res.statusCode = 405;
      res.end(JSON.stringify({ error: 'Method not allowed' }));
    });
  };

  return {
    name: 'local-crm-dev-sync',
    configureServer(server) {
      register(server.middlewares);
    },
    // NOT registered in configurePreviewServer — preview should not expose dev DB
  };
}

// ---------------------------------------------------------------------------
// Plugin: dev login  (/__dev_login)
// ---------------------------------------------------------------------------

function devLoginPlugin(devPort: number, devQuickLoginEnabled: boolean): Plugin {
  const register = (middlewares: Connect.Server) => {
    middlewares.use('/__dev_login', async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      if (!devQuickLoginEnabled) {
        sendJson(res, 403, { error: 'Dev quick-login is disabled.' });
        return;
      }
      if (rejectCrossOrigin(req, res, devPort)) return;

      try {
        const body = await readJsonBody(req);
        const email = String(body.email ?? '').trim().toLowerCase();
        const password = String(body.password ?? '');

        if (!email || !password) {
          sendJson(res, 400, { error: 'email and password are required.' });
          return;
        }

        const db = readDevDb();
        const profile = (db.profiles ?? []).find(
          (p) =>
            String(p.email ?? '').trim().toLowerCase() === email &&
            p.status === 'active',
        );

        if (!profile?.dev_test_password_hash) {
          sendJson(res, 401, {
            error: 'Test users are not seeded. Run npm run dev:seed-users first.',
          });
          return;
        }

        // Verify PBKDF2 hash server-side
        const valid = await verifyPbkdf2Server(
          password,
          String(profile.dev_test_password_hash),
        );
        if (!valid) {
          sendJson(res, 401, { error: 'Invalid test user email or password.' });
          return;
        }

        const token = issueDevSessionToken(email);
        sendJson(res, 200, { token, email });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Dev login failed';
        sendJson(res, 500, { error: msg });
      }
    });
  };

  return {
    name: 'dev-login',
    configureServer(server) {
      register(server.middlewares);
    },
    // NOT registered in configurePreviewServer
  };
}

// Server-side PBKDF2 verification (mirrors client devTestAuth logic)
async function verifyPbkdf2Server(password: string, encodedHash: string): Promise<boolean> {
  const [algorithm, iterationsRaw, saltHex, expectedHex] = encodedHash.split('$');
  if (algorithm !== 'pbkdf2-sha256' || !iterationsRaw || !saltHex || !expectedHex)
    return false;
  const iterations = Number(iterationsRaw);
  if (!Number.isInteger(iterations) || iterations <= 0) return false;

  function hexToBytes(hex: string): Buffer | null {
    if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) return null;
    return Buffer.from(hex, 'hex');
  }

  const salt = hexToBytes(saltHex);
  const expected = hexToBytes(expectedHex);
  if (!salt || !expected) return false;

  return new Promise((resolve) => {
    // Use Node's built-in crypto.pbkdf2 for server-side verification
    pbkdf2(password, salt, iterations, expected.length, 'sha256', (err: Error | null, actual: Buffer) => {
      if (err) {
        resolve(false);
        return;
      }
      try {
        resolve(timingSafeEqual(actual, expected));
      } catch {
        resolve(false);
      }
    });
  });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

// ---------------------------------------------------------------------------
// Plugin: Digo CMS bridge  (/__digo_cms_bridge)
// ---------------------------------------------------------------------------

/**
 * Tell the public websites (digosolution.com, Digo Academy) to rebuild their
 * cached blog pages after a blog changes in Supabase. Their /blog pages are
 * statically cached by Next.js (s-maxage=1y), so without this a new post only
 * appears after the website is redeployed. Fire-and-forget: a failure never
 * blocks the CRM save. Requires the website route described in
 * server/website-blog-revalidation.md.
 */
function notifyWebsitesBlogChanged(
  urls: string[],
  secret: string,
  detail: { slug?: unknown; action: string },
): void {
  if (!urls.length || !secret) return;
  for (const url of urls) {
    void fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-revalidate-secret': secret },
      body: JSON.stringify({ type: 'blog', slug: typeof detail.slug === 'string' ? detail.slug : null, action: detail.action }),
      signal: AbortSignal.timeout(8000),
    })
      .then((r) => {
        if (!r.ok) console.warn(`[digo] Website revalidation failed (${r.status}) for ${url}`);
      })
      .catch((err) => console.warn(`[digo] Website revalidation error for ${url}: ${err instanceof Error ? err.message : err}`));
  }
}

function digoCmsBridgePlugin(config: {
  revalidateUrls: string[];
  revalidateSecret: string;
  supabaseUrl: string;
  serviceRoleKey: string;
  allowedDomains: string[];
  googleClientId: string;
  devQuickLoginEnabled: boolean;
  devPort: number;
}): Plugin {
  const adminClient: SupabaseClient | null =
    config.supabaseUrl && config.serviceRoleKey
      ? createClient(config.supabaseUrl, config.serviceRoleKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        })
      : null;

  const register = (middlewares: Connect.Server) => {
    middlewares.use('/__digo_cms_bridge', async (req, res) => {
      if (req.method === 'GET') {
        sendJson(res, 200, { ok: true, configured: Boolean(adminClient) });
        return;
      }
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }

      try {
        const body = await readJsonBody(req);
        const action = String(body.action ?? '');

        if (action === 'health') {
          sendJson(res, 200, { ok: true, configured: Boolean(adminClient) });
          return;
        }

        if (!adminClient) {
          sendJson(res, 503, {
            error: !config.supabaseUrl
              ? 'Digo-CMS Supabase credentials are not configured on server: VITE_SUPABASE_URL is missing. Add it to Sales_CRM/.env and restart the dev server.'
              : 'Digo-CMS Supabase credentials are not configured on server: SUPABASE_SERVICE_ROLE_KEY is missing. The anon key cannot be used here — add the service-role key (server-only, no VITE_ prefix) to Sales_CRM/.env and restart the dev server.',
          });
          return;
        }

        // --- Identity: token-first, x-digo-actor-email is ignored for identity ---
        const authHeader = String(req.headers['authorization'] ?? '').trim();
        const devTokenHeader = String(req.headers['x-digo-dev-token'] ?? '').trim();

        const actor = await resolveActor(
          authHeader,
          devTokenHeader,
          config.allowedDomains,
          config.devQuickLoginEnabled,
          config.googleClientId,
          readDevDb,
        );
        // Sliding expiry for dev quick-login sessions (Google sessions are unaffected)
        if (!authHeader.startsWith('Bearer ')) {
          const renewed = renewDevSessionTokenIfStale(devTokenHeader);
          if (renewed) res.setHeader(DEV_TOKEN_RENEWED_HEADER, renewed);
        }

        // ------------------------------------------------------------------
        if (action === 'query') {
          const table = String(body.table ?? '');
          if (!ALLOWED_CMS_TABLES.has(table)) {
            sendJson(res, 400, { error: `Table "${table}" is not allowed.` });
            return;
          }

          // Validate select: plain column list only, no PostgREST embedding
          const selectRaw = typeof body.select === 'string' ? body.select : '*';
          if (!isSafeSelectString(selectRaw)) {
            sendJson(res, 400, {
              error:
                'INVALID_SELECT: select must be a plain comma-separated column list (no parentheses).',
            });
            return;
          }
          const select = selectRaw;

          let query = adminClient.from(table).select<string, Record<string, unknown>>(select);
          if (body.eq && typeof body.eq === 'object') {
            for (const [k, v] of Object.entries(body.eq as Record<string, unknown>)) {
              query = query.eq(k, v as string | number | boolean);
            }
          }
          if (body.in && typeof body.in === 'object') {
            for (const [k, v] of Object.entries(body.in as Record<string, unknown[]>)) {
              if (Array.isArray(v) && v.length > 0) query = query.in(k, v);
            }
          }
          if (body.order && typeof body.order === 'object') {
            const ord = body.order as { column?: string; ascending?: boolean };
            if (ord.column)
              query = query.order(ord.column, { ascending: ord.ascending ?? false });
          }
          if (typeof body.limit === 'number' && body.limit > 0) {
            query = query.limit(body.limit);
          }

          const { data, error } = await query;
          // No filter-dropping fallback — if the select fails, fail cleanly
          if (error) {
            sendJson(res, 400, { error: error.message, code: error.code });
            return;
          }

          const db = readDevDb();
          const rawRows: Array<Record<string, unknown>> = Array.isArray(data)
            ? data
            : data
              ? [data as Record<string, unknown>]
              : [];
          const overlaid = applyOverlayToRows(table, rawRows, db.cmsAssignments);

          let assignedTicketIds: Set<string> | undefined;
          if (table === 'support_ticket_messages' && actor.orgRole === 'employee') {
            const { data: ticketRows } = await adminClient
              .from('support_tickets')
              .select('id, assigned_admin_email');
            const overlaidTickets = applyOverlayToRows(
              'support_tickets',
              (ticketRows || []) as Array<Record<string, unknown>>,
              db.cmsAssignments,
            );
            assignedTicketIds = new Set(
              overlaidTickets
                .filter((t) => isRowAssignedToActor(t, actor))
                .map((t) => String(t.id)),
            );
          }

          const scoped = filterRowsForActor(table, overlaid, actor, assignedTicketIds);
          if (body.single) {
            if (scoped.length === 0) {
              sendJson(res, 403, {
                error: 'FORBIDDEN: Record not found or access restricted.',
              });
              return;
            }
            sendJson(res, 200, { data: scoped[0] });
            return;
          }
          sendJson(res, 200, { data: scoped });
          return;
        }

        // ------------------------------------------------------------------
        if (action === 'mutate') {
          const table = String(body.table ?? '');
          const op = String(body.op ?? 'update') as 'insert' | 'update' | 'upsert' | 'delete';

          if (!ALLOWED_CMS_TABLES.has(table)) {
            sendJson(res, 400, { error: `Table "${table}" is not allowed.` });
            return;
          }

          if (CMS_READ_ONLY_TABLES.has(table)) {
            sendJson(res, 403, {
              error: `FORBIDDEN: "${table}" belongs to Digo CMS and is read-only in the CRM. Create bills in Invoices & Billing.`,
            });
            return;
          }

          if (op === 'delete' && actor.orgRole === 'employee') {
            sendJson(res, 403, { error: 'FORBIDDEN: Employees cannot delete records.' });
            return;
          }

          if (actor.orgRole === 'team_lead') {
            const teamLeadAllowedTables: Record<string, Set<string>> = {
              marketing: new Set(['blogs', 'careers', 'partners', 'reviews']),
              hr: new Set(['careers', 'career_applications']),
              sales: new Set([
                'partner_onboarding',
                'partner_profiles',
                'partner_contracts',
                'partner_kyc',
                'partner_announcements',
                'inquiries',
                'consultations',
              ]),
              finance: new Set([
                'partner_profiles',
                'partner_billing',
                'partner_contracts',
                'admin_settings',
              ]),
              support: new Set([
                'support_tickets',
                'support_ticket_messages',
                'inquiries',
                'consultations',
                'product_queries',
              ]),
            };
            const allowedForDept = teamLeadAllowedTables[actor.departmentCode];
            if (!allowedForDept || !allowedForDept.has(table)) {
              sendJson(res, 403, {
                error:
                  'FORBIDDEN: Team Leads can only modify records belonging to their own department.',
              });
              return;
            }

            // Sales Team Leads hand these on; deleting them is Support's call
            // (RLS inquiries_staff_delete / consultations_support_delete).
            if (op === 'delete' && (table === 'inquiries' || table === 'consultations') && actor.departmentCode === 'sales') {
              sendJson(res, 403, { error: 'FORBIDDEN: Only Support Team Leads or Admin can delete these records.' });
              return;
            }

            if (table === 'inquiries' && body.payload && typeof body.payload === 'object') {
              const assignmentError = validateTeamLeadInquiryAssignment(
                body.payload as Record<string, unknown>,
                actor,
                readDevDb().profiles ?? [],
              );
              if (assignmentError) {
                sendJson(res, 403, { error: assignmentError });
                return;
              }
            }
          }

          // Employee: check department + ownership
          if (actor.orgRole === 'employee') {
            if (!employeeCanWriteTable(table, actor)) {
              sendJson(res, 403, {
                error: `FORBIDDEN: Your department (${actor.departmentCode}) cannot write to ${table}.`,
              });
              return;
            }

            const payload =
              body.payload && typeof body.payload === 'object'
                ? (body.payload as Record<string, unknown>)
                : {};
            const match =
              body.match && typeof body.match === 'object'
                ? (body.match as Record<string, unknown>)
                : {};

            // Employees cannot change assignment fields (except support self-takeover)
            const isAssignmentChange =
              'assigned_to' in payload ||
              'assigned_email' in payload ||
              'assigned_admin_email' in payload;

            const isEmployeeSelfTicketTakeover =
              table === 'support_tickets' &&
              actor.departmentCode === 'support' && // support dept only
              'assigned_admin_email' in payload &&
              String(payload.assigned_admin_email ?? '').trim().toLowerCase() ===
                actor.email &&
              !('assigned_to' in payload) &&
              !('assigned_email' in payload);

            if (isAssignmentChange && !isEmployeeSelfTicketTakeover) {
              sendJson(res, 403, {
                error: 'FORBIDDEN: Only Team Leads or Admin can assign records.',
              });
              return;
            }

            // Employees cannot change author_* fields. Blogs are handled below:
            // the editor always sends author_id/author_email (and the Author
            // byline), so for blogs those ownership fields are overwritten with
            // the verified actor instead of rejecting every employee save.
            if (
              table !== 'blogs' &&
              ('author_id' in payload ||
                'author_email' in payload ||
                'author_name' in payload)
            ) {
              sendJson(res, 403, {
                error: 'FORBIDDEN: Employees cannot change authorship fields.',
              });
              return;
            }

            // A reply is an insert into support_ticket_messages: the employee must be
            // assigned the parent ticket, or they could post into anyone's ticket.
            if (op === 'insert' && table === 'support_ticket_messages') {
              const rows = Array.isArray(body.payload) ? (body.payload as Record<string, unknown>[]) : [payload];
              for (const row of rows) {
                const ticketId = row?.ticket_id;
                const ownsTicket =
                  typeof ticketId === 'string' &&
                  (await verifyEmployeeOwnsRow(adminClient, 'support_tickets', { id: ticketId }, actor, readDevDb().cmsAssignments));
                if (!ownsTicket) {
                  sendJson(res, 403, { error: 'FORBIDDEN: You can only reply to tickets assigned to you.' });
                  return;
                }
              }
            }

            // For update/upsert: verify the employee owns or is assigned the row.
            // Blog saves send the id inside the payload (upsert, no `match`), so
            // use it as the target — otherwise the ownership check was skipped.
            const targetId =
              match.id ?? (table === 'blogs' ? payload.id : undefined);
            if ((op === 'update' || op === 'upsert') && targetId) {
              const db = readDevDb();
              const { data: existingRow } =
                table === 'blogs' && !match.id
                  ? await adminClient.from('blogs').select('id').eq('id', targetId as string).limit(1).maybeSingle()
                  : { data: { id: targetId } };
              const owns = !existingRow
                ? true // upsert creating a new post: authorship is stamped below
                : await verifyEmployeeOwnsRow(
                    adminClient,
                    table,
                    { id: targetId },
                    actor,
                    db.cmsAssignments,
                  );
              if (!owns) {
                sendJson(res, 403, {
                  error: 'FORBIDDEN: You can only modify records assigned to or owned by you.',
                });
                return;
              }
            }
          }

          const payload =
            body.payload && typeof body.payload === 'object'
              ? { ...(body.payload as Record<string, unknown>) }
              : {};
          const match =
            body.match && typeof body.match === 'object'
              ? (body.match as Record<string, unknown>)
              : {};

          // blogs.author_id is a uuid column in the shared Digo-CMS database.
          // CRM profile ids are not always UUIDs (e.g. dev quick-login users
          // "dev-seed-f"), so never send a non-UUID there; ownership is then
          // tracked by author_email (which every ownership check also uses).
          if (table === 'blogs' && 'author_id' in payload && !isUuid(payload.author_id)) {
            payload.author_id = null;
          }

          // Blog-specific rules for employees
          if (table === 'blogs' && actor.orgRole === 'employee') {
            // Current status of the target post (null for a new post).
            // Ownership of an existing post was already verified above.
            let existingStatus: string | null = null;
            if ((op === 'update' || op === 'upsert') && (match.id ?? payload.id)) {
              const { data: existing } = await adminClient
                .from('blogs')
                .select('status')
                .eq('id', (match.id ?? payload.id) as string)
                .limit(1)
                .maybeSingle();
              existingStatus = existing
                ? String((existing as Record<string, unknown>).status ?? '')
                : null;
            }
            if (existingStatus === 'published') {
              // An author editing their own live post: keep the live version
              // untouched and store the edits as a pending revision that the
              // Marketing Lead approves (or sends back). 'awaiting_approval'
              // submits it; any other status just saves the revision.
              const postId = String(match.id ?? payload.id);
              const now = new Date().toISOString();
              const db = readDevDb();
              db.cmsAssignments = db.cmsAssignments || {};
              db.cmsAssignments.blogs = db.cmsAssignments.blogs || {};
              const prevOverlay = db.cmsAssignments.blogs[postId] || {};
              const prevRevision = prevOverlay.pending_revision || null;
              const submit = payload.status === 'awaiting_approval';
              const revision: BlogPendingRevision = {
                state: submit ? 'awaiting_approval' : prevRevision?.state === 'changes_requested' ? 'changes_requested' : 'draft',
                fields: { ...(prevRevision?.fields || {}), ...pickBlogRevisionFields(payload) },
                author_email: actor.email,
                author_name: actor.fullName,
                updated_at: now,
                submitted_at: submit ? now : prevRevision?.submitted_at ?? null,
                review_note: submit ? null : prevRevision?.review_note ?? null,
                reviewed_at: prevRevision?.reviewed_at ?? null,
              };
              db.cmsAssignments.blogs[postId] = { ...prevOverlay, pending_revision: revision };
              writeDevDb(db);
              const { data: liveRow } = await adminClient
                .from('blogs')
                .select('*')
                .eq('id', postId)
                .limit(1)
                .maybeSingle();
              const overlaid = applyOverlayToRows(
                'blogs',
                liveRow ? [liveRow as Record<string, unknown>] : [],
                db.cmsAssignments,
              );
              sendJson(res, 200, { data: body.single ? overlaid[0] ?? null : overlaid });
              return;
            } else if (payload.status === 'published') {
              sendJson(res, 403, {
                error:
                  'PERMISSION_DENIED: Employees cannot publish blogs. Submit for Team Lead review instead.',
              });
              return;
            }
            // Ownership fields are always server-controlled for employees:
            // stamp the verified actor on new posts, and never let an update
            // move a post to (or away from) another author. The Author byline
            // (author_name) stays editable, as in Digo-CMS; ownership checks
            // use author_id / author_email only.
            delete payload.author_id;
            delete payload.author_email;
            const isNewPost =
              op === 'insert' ||
              (op === 'upsert' &&
                !(
                  await adminClient
                    .from('blogs')
                    .select('id')
                    .eq('id', (match.id ?? payload.id) as string)
                    .limit(1)
                    .maybeSingle()
                ).data);
            if (isNewPost) {
              payload.author_email = actor.email;
              payload.author_id = isUuid(actor.id) ? actor.id : null;
              if (!payload.author_name) payload.author_name = actor.fullName || actor.email;
            }
          }

          const runMutation = async (bodyPayload: Record<string, unknown>) => {
            if (op === 'insert') {
              return adminClient!.from(table).insert([bodyPayload]).select('*');
            }
            if (op === 'upsert') {
              const onConflict =
                typeof body.onConflict === 'string' ? body.onConflict : undefined;
              return adminClient!
                .from(table)
                .upsert(bodyPayload, onConflict ? { onConflict } : undefined)
                .select('*');
            }
            if (op === 'delete') {
              let q = adminClient!.from(table).delete();
              for (const [k, v] of Object.entries(match)) {
                q = q.eq(k, v as string | number | boolean);
              }
              return q;
            }
            let q = adminClient!.from(table).update(bodyPayload);
            for (const [k, v] of Object.entries(match)) {
              q = q.eq(k, v as string | number | boolean);
            }
            return q.select('*');
          };

          // CRM-only blog review state: the Digo-CMS `blogs_status_check`
          // constraint accepts only 'draft' / 'published', so an
          // 'awaiting_approval' submission is written as 'draft' and the
          // review state is kept in the CRM overlay (see applyOverlayToRows).
          let blogReviewStatus: 'awaiting_approval' | null | undefined;
          if (table === 'blogs' && op !== 'delete' && 'status' in payload) {
            if (CRM_ONLY_BLOG_STATUSES.has(String(payload.status))) {
              blogReviewStatus = 'awaiting_approval';
              payload.status = 'draft';
            } else {
              blogReviewStatus = null; // published / returned to draft clears it
            }
          }

          const livePayload = await withLiveEmployeeIds(payload, readDevDb().profiles ?? [], async (email) => {
            const { data, error } = await adminClient!.from('profiles').select('id').eq('email', email).limit(1).maybeSingle();
            if (error) throw new Error(`Could not look up the employee in the live database: ${error.message}`);
            return data ? String(data.id) : null;
          });
          let result = await runMutation(livePayload);
          if (result.error && isMissingColumnError(result.error)) {
            result = await runMutation(stripOverlayColumns(livePayload));
          }
          if (result.error) {
            sendJson(res, 400, { error: result.error.message, code: result.error.code });
            return;
          }

          // Persist overlay assignment/author metadata locally
          const rows = Array.isArray(result.data)
            ? (result.data as Array<Record<string, unknown>>)
            : result.data
              ? [result.data as Record<string, unknown>]
              : [];
          const recordId = String(match.id ?? payload.id ?? rows[0]?.id ?? '');
          const approvesRevision =
            table === 'blogs' && body.approveRevision === true && actor.orgRole !== 'employee';
          const hasOverlayFields =
            OVERLAY_ONLY_COLUMNS.some((col) => col in payload) ||
            'assigned_admin_email' in payload ||
            blogReviewStatus !== undefined ||
            approvesRevision;
          if (recordId && hasOverlayFields) {
            const db = readDevDb();
            db.cmsAssignments = db.cmsAssignments || {};
            db.cmsAssignments[table] = db.cmsAssignments[table] || {};
            const prevOverlay = db.cmsAssignments[table][recordId] || {};
            const nextOverlay: CmsAssignmentOverlay = { ...prevOverlay };
            if ('assigned_to' in payload)
              nextOverlay.assigned_to = (payload.assigned_to as string | null) ?? null;
            if (table === 'support_tickets' && 'assigned_to' in payload)
              nextOverlay.assigned_at = assignmentTimeFor(
                prevOverlay,
                nextOverlay.assigned_to ?? null,
                actor.id,
                new Date().toISOString(),
              );
            if ('assigned_name' in payload)
              nextOverlay.assigned_name = (payload.assigned_name as string | null) ?? null;
            if ('assigned_email' in payload)
              nextOverlay.assigned_email = (payload.assigned_email as string | null) ?? null;
            if ('assigned_admin_email' in payload)
              nextOverlay.assigned_admin_email =
                (payload.assigned_admin_email as string | null) ?? null;
            if ('author_email' in payload)
              nextOverlay.author_email = (payload.author_email as string | null) ?? null;
            if ('author_id' in payload)
              nextOverlay.author_id = (payload.author_id as string | null) ?? null;
            if (
              blogReviewStatus === null &&
              prevOverlay.review_status === 'awaiting_approval' &&
              payload.status === 'published'
            ) {
              nextOverlay.approved_at = new Date().toISOString();
            }
            if (blogReviewStatus !== undefined) {
              nextOverlay.review_status = blogReviewStatus;
              nextOverlay.submitted_at = blogReviewStatus ? new Date().toISOString() : null;
            }
            if (approvesRevision) {
              nextOverlay.pending_revision = null;
              nextOverlay.revision_approved_at = new Date().toISOString();
            }
            for (const col of INQUIRY_TRANSFER_COLUMNS) {
              if (col in payload) nextOverlay[col] = (payload[col] as string | null) ?? null;
            }
            db.cmsAssignments[table][recordId] = nextOverlay;
            writeDevDb(db);
          }

          const dbAfter = readDevDb();
          const overlaid = applyOverlayToRows(table, rows, dbAfter.cmsAssignments);
          if (table === 'blogs') {
            notifyWebsitesBlogChanged(config.revalidateUrls, config.revalidateSecret, {
              slug: rows[0]?.slug ?? payload.slug,
              action: op,
            });
          }
          sendJson(res, 200, { data: body.single ? overlaid[0] ?? null : overlaid });
          return;
        }

        // ------------------------------------------------------------------
        // Marketing Lead / Admin decision on an author's pending revision of a
        // live blog post (approval itself is a normal publish with
        // approveRevision: true, so the live row is written in one place).
        if (action === 'blogRevision') {
          const isLead =
            actor.orgRole === 'admin' ||
            (actor.orgRole === 'team_lead' && actor.departmentCode === 'marketing');
          if (!isLead) {
            sendJson(res, 403, {
              error: 'FORBIDDEN: Only the Marketing Lead or Admin can review blog changes.',
            });
            return;
          }
          const postId = String(body.id ?? '');
          const decision = String(body.decision ?? '');
          const note = String(body.note ?? '').trim().slice(0, 1000);
          const db = readDevDb();
          const overlay = db.cmsAssignments?.blogs?.[postId];
          if (!postId || !overlay?.pending_revision) {
            sendJson(res, 404, { error: 'NOT_FOUND: This post has no pending changes.' });
            return;
          }
          if (decision === 'request_changes') {
            if (!note) {
              sendJson(res, 400, { error: 'VALIDATION: Tell the author what to change.' });
              return;
            }
            overlay.pending_revision = {
              ...overlay.pending_revision,
              state: 'changes_requested',
              review_note: note,
              reviewed_at: new Date().toISOString(),
            };
          } else if (decision === 'discard') {
            overlay.pending_revision = null;
          } else {
            sendJson(res, 400, { error: 'VALIDATION: decision must be request_changes or discard.' });
            return;
          }
          writeDevDb(db);
          sendJson(res, 200, { data: { ok: true } });
          return;
        }

        // ------------------------------------------------------------------
        if (action === 'storageSignedUrl') {
          const bucket = String(body.bucket ?? '');
          const filePath = String(body.path ?? '');

          if (!isSafeStoragePath(filePath)) {
            sendJson(res, 400, { error: 'INVALID_PATH: Path must not contain traversal sequences.' });
            return;
          }
          if (!checkStorageAllowed('signedUrl', bucket, actor)) {
            sendJson(res, 403, {
              error: `FORBIDDEN: Your role/department cannot access bucket "${bucket}".`,
            });
            return;
          }

          const expiresIn = typeof body.expiresIn === 'number' ? body.expiresIn : 3600;
          const { data, error } = await adminClient
            .storage
            .from(bucket)
            .createSignedUrl(filePath, expiresIn);
          if (error) {
            sendJson(res, 400, { error: error.message });
            return;
          }
          sendJson(res, 200, { signedUrl: data?.signedUrl || '' });
          return;
        }

        // ------------------------------------------------------------------
        if (action === 'storageUpload') {
          const bucket = String(body.bucket ?? '');
          const filePath = String(body.path ?? '');

          if (!isSafeStoragePath(filePath)) {
            sendJson(res, 400, { error: 'INVALID_PATH: Path must not contain traversal sequences.' });
            return;
          }
          if (!checkStorageAllowed('upload', bucket, actor)) {
            sendJson(res, 403, {
              error: `FORBIDDEN: Your role/department cannot upload to bucket "${bucket}".`,
            });
            return;
          }

          const contentType = String(body.contentType ?? 'application/octet-stream');
          const base64Data = String(body.base64Data ?? '');
          const upsert = Boolean(body.upsert ?? true);
          const buffer = Buffer.from(base64Data, 'base64');
          const { error } = await adminClient.storage.from(bucket).upload(filePath, buffer, {
            contentType,
            upsert,
          });
          if (error) {
            sendJson(res, 400, { error: error.message });
            return;
          }
          const { data } = adminClient.storage.from(bucket).getPublicUrl(filePath);
          sendJson(res, 200, { publicUrl: data.publicUrl });
          return;
        }

        // ------------------------------------------------------------------
        if (action === 'invokeFunction') {
          const functionName = String(body.functionName ?? '');
          if (!checkFunctionAllowed(functionName, actor)) {
            sendJson(res, 403, {
              error: `FORBIDDEN: Your role/department cannot invoke function "${functionName}".`,
            });
            return;
          }

          const fnBody = (body.body ?? {}) as Record<string, unknown>;
          const { data, error } = await adminClient.functions.invoke(functionName, {
            body: fnBody,
          });
          if (error) {
            sendJson(res, 400, { error: error.message });
            return;
          }
          sendJson(res, 200, { data });
          return;
        }

        sendJson(res, 400, { error: `Unknown action "${action}".` });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Bridge request failed';
        const statusCode =
          msg.startsWith('UNAUTHORIZED') || msg.startsWith('DOMAIN_NOT_ALLOWED')
            ? 401
            : msg.startsWith('ACCOUNT_DEACTIVATED') ||
                msg.startsWith('EMPLOYEE_NOT_REGISTERED') ||
                msg.startsWith('FORBIDDEN') ||
                msg.startsWith('PERMISSION_DENIED')
              ? 403
              : 500;
        sendJson(res, statusCode, { error: msg });
      }
    });
  };

  return {
    name: 'digo-cms-live-bridge',
    configureServer(server) {
      register(server.middlewares);
    },
    // NOT registered in configurePreviewServer — preview must not expose service role
  };
}

// ---------------------------------------------------------------------------
// Vite config
// ---------------------------------------------------------------------------

export default defineConfig(({ mode, command }) => {
  const cmsDir = path.resolve(__dirname, '../Digo-CMS');
  const cmsEnv = fs.existsSync(cmsDir) ? loadEnv(mode, cmsDir, '') : {};
  const localEnv = loadEnv(mode, __dirname, '');

  const publicSupabaseUrl = localEnv.VITE_SUPABASE_URL || cmsEnv.VITE_SUPABASE_URL || '';
  const publicSupabaseAnonKey =
    localEnv.VITE_SUPABASE_ANON_KEY || cmsEnv.VITE_SUPABASE_ANON_KEY || '';
  const serverServiceRoleKey =
    localEnv.SUPABASE_SERVICE_ROLE_KEY ||
    cmsEnv.SUPABASE_SERVICE_ROLE_KEY ||
    cmsEnv.VITE_SUPABASE_SERVICE_ROLE_KEY ||
    cmsEnv.NEXT_SUPABASE_SERVICE_ROLE_KEY ||
    '';

  if (command === 'serve') {
    // Never expose the service-role key to the browser: every VITE_* variable
    // in Sales_CRM/.env is bundled into client code by Vite.
    if (localEnv.VITE_SUPABASE_SERVICE_ROLE_KEY) {
      console.warn(
        '\n[digo] WARNING: VITE_SUPABASE_SERVICE_ROLE_KEY is set in Sales_CRM/.env. VITE_ variables are sent to the browser. ' +
          'Rename it to SUPABASE_SERVICE_ROLE_KEY (server-only).\n',
      );
    }
    if (!publicSupabaseUrl || !serverServiceRoleKey) {
      console.warn(
        '\n[digo] CMS bridge disabled: ' +
          (!publicSupabaseUrl ? 'VITE_SUPABASE_URL' : 'SUPABASE_SERVICE_ROLE_KEY') +
          ' is not set in Sales_CRM/.env (or ../Digo-CMS/.env). Blog/Careers/Partner pages will show ' +
          '"Digo-CMS Supabase credentials are not configured on server" until it is added and the dev server is restarted.\n',
      );
    }
  }

  const allowedDomainEnv =
    localEnv.VITE_ALLOWED_EMAIL_DOMAIN ||
    cmsEnv.VITE_ALLOWED_EMAIL_DOMAIN ||
    'digosolution.com';
  const allowedDomains = allowedDomainEnv
    .split(',')
    .map((d: string) => d.trim().toLowerCase().replace(/^@+/, ''))
    .filter(Boolean);

  const googleClientId = localEnv.VITE_GOOGLE_CLIENT_ID || 'unconfigured';

  // Quick-login is opt-in: only when VITE_DEV_QUICK_LOGIN === 'true'
  const devQuickLoginEnabled = localEnv.VITE_DEV_QUICK_LOGIN === 'true';
  // Keep dev quick-login sessions valid across dev-server restarts.
  if (command === 'serve' && devQuickLoginEnabled) initDevSessionSecret(__dirname);

  const devPort = 5173;

  return {
    plugins: [
      react(),
      localCrmDevSyncPlugin(devPort),
      devLoginPlugin(devPort, devQuickLoginEnabled),
      marketingApiPlugin({
        dbPath: resolveDmDbPath(__dirname),
        allowedDomains,
        devQuickLoginEnabled,
        googleClientId,
        readDevDb,
        readJsonBody,
        sendJson,
        rejectCrossOrigin: (req, res) => rejectCrossOrigin(req, res, devPort),
        // Social publishing through n8n — server-only names (no VITE_ prefix).
        // Until N8N_SOCIAL_WEBHOOK_URL and the secrets are set, the CRM shows
        // "Publishing Integration Not Configured" and sends nothing.
        publish: readPublishConfig((k) => localEnv[k]),
        mediaSupabaseUrl: publicSupabaseUrl || undefined,
        mediaServiceRoleKey: serverServiceRoleKey || undefined,
        publishSchedulerIntervalMs: localEnv.SOCIAL_PUBLISH_DEV_SCHEDULER === 'false' ? 0 : 30_000,
        // AI content generation through n8n (CRM Social AI Generate) — server-only names.
        ai: readAiConfig((k) => localEnv[k]),
        aiMediaBuckets: (localEnv.SOCIAL_AI_MEDIA_BUCKETS || 'blog-images').split(',').map((b) => b.trim()).filter(Boolean),
      }),
      blogAiDevPlugin({
        devPort,
        resolveActor: (authHeader, devTokenHeader) =>
          resolveActor(authHeader, devTokenHeader, allowedDomains, devQuickLoginEnabled, googleClientId, readDevDb),
        rejectCrossOrigin,
        readJsonBody,
        sendJson,
        ai: readBlogAiConfig((k) => localEnv[k]),
      }),
      searchConsoleDevPlugin({
        devPort,
        resolveActor: (authHeader, devTokenHeader) =>
          resolveActor(authHeader, devTokenHeader, allowedDomains, devQuickLoginEnabled, googleClientId, readDevDb),
        rejectCrossOrigin,
        readJsonBody,
        sendJson,
        searchConsole: readSearchConsoleConfig((k) => localEnv[k]),
      }),
      digoCmsBridgePlugin({
        // Server-only (no VITE_ prefix): comma-separated website revalidate URLs + shared secret.
        revalidateUrls: (localEnv.DIGO_SITE_REVALIDATE_URLS || '')
          .split(',')
          .map((u: string) => u.trim())
          .filter((u: string) => /^https?:\/\//.test(u)),
        revalidateSecret: localEnv.DIGO_SITE_REVALIDATE_SECRET || '',
        supabaseUrl: publicSupabaseUrl,
        serviceRoleKey: serverServiceRoleKey,
        allowedDomains,
        googleClientId,
        devQuickLoginEnabled,
        devPort,
      }),
      customFieldsDevPlugin({
        storePath: CUSTOM_FIELDS_STORE_PATH,
        devPort,
        timeZone: localEnv.VITE_APP_TIMEZONE || 'Asia/Kathmandu',
        resolveActor: (authHeader, devTokenHeader) =>
          resolveActor(authHeader, devTokenHeader, allowedDomains, devQuickLoginEnabled, googleClientId, readDevDb),
        // READ-ONLY existence check against partner_profiles (SELECT only).
        partnerExists: async (partnerId) => {
          if (!publicSupabaseUrl || !serverServiceRoleKey) return null;
          try {
            const client = createClient(publicSupabaseUrl, serverServiceRoleKey, {
              auth: { persistSession: false, autoRefreshToken: false },
            });
            const { data, error } = await client.from('partner_profiles').select('id').eq('id', partnerId).limit(1);
            if (error) return null;
            return (data ?? []).length > 0;
          } catch {
            return null;
          }
        },
        rejectCrossOrigin,
        readJsonBody,
        sendJson,
      }),
      partnerBillingDevPlugin({
        storePath: PARTNER_BILLS_STORE_PATH,
        devPort,
        timeZone: localEnv.VITE_APP_TIMEZONE || 'Asia/Kathmandu',
        resolveActor: (authHeader, devTokenHeader) =>
          resolveActor(authHeader, devTokenHeader, allowedDomains, devQuickLoginEnabled, googleClientId, readDevDb),
        // READ-ONLY partner name/email for the bill snapshot (SELECT only).
        getPartner: async (partnerId) => {
          if (!publicSupabaseUrl || !serverServiceRoleKey) return undefined;
          try {
            const client = createClient(publicSupabaseUrl, serverServiceRoleKey, {
              auth: { persistSession: false, autoRefreshToken: false },
            });
            const { data, error } = await client
              .from('partner_profiles')
              .select('id, company_name, email')
              .eq('id', partnerId)
              .limit(1);
            if (error) return undefined;
            const row = (data ?? [])[0] as { company_name?: string | null; email?: string | null } | undefined;
            return row ? { company_name: row.company_name ?? '', email: row.email ?? '' } : null;
          } catch {
            return undefined;
          }
        },
        // "Send to partner's portal": the ONLY write to the shared project (approved exception).
        // Off unless PARTNER_PORTAL_SEND_ENABLED=true is set in .env.
        portal: portalPublisherEnabled({
          enabled: String(localEnv.PARTNER_PORTAL_SEND_ENABLED || '').toLowerCase() === 'true',
          sharedSupabaseUrl: publicSupabaseUrl,
          writeKey: serverServiceRoleKey || null,
        })
          ? createPortalPublisher({ enabled: true, sharedSupabaseUrl: publicSupabaseUrl, writeKey: serverServiceRoleKey })
          : null,
        rejectCrossOrigin,
        readJsonBody,
        sendJson,
      }),
      hrmsDevPlugin({
        storePath: HRMS_STORE_PATH,
        filesDir: HRMS_FILES_DIR,
        devPort,
        resolveActor: (authHeader, devTokenHeader) =>
          resolveActor(authHeader, devTokenHeader, allowedDomains, devQuickLoginEnabled, googleClientId, readDevDb),
        readDevDb,
        writeDevDb,
        allowedDomains,
        rejectCrossOrigin,
        readJsonBody,
        sendJson,
        resendApiKey: localEnv.RESEND_API_KEY || undefined,
        emailFrom: localEnv.HR_EMAIL_FROM || localEnv.SES_FROM_EMAIL || undefined,
        emailReplyTo: localEnv.HR_EMAIL_REPLY_TO || undefined,
        // Dev sends real email through SES only when a sender is named on
        // purpose (SES_FROM_EMAIL), so the AWS keys used for CV screening do
        // not by themselves start emailing candidates from a laptop.
        ses:
          localEnv.SES_FROM_EMAIL && localEnv.AWS_ACCESS_KEY_ID && localEnv.AWS_SECRET_ACCESS_KEY && (localEnv.SES_REGION || localEnv.AWS_REGION)
            ? {
                accessKeyId: localEnv.AWS_ACCESS_KEY_ID,
                secretAccessKey: localEnv.AWS_SECRET_ACCESS_KEY,
                region: localEnv.SES_REGION || localEnv.AWS_REGION,
                configurationSet: localEnv.SES_CONFIGURATION_SET || null,
              }
            : null,
        emailWebhookUrl: localEnv.EMAIL_WEBHOOK_URL || undefined,
        welcomeEmailFrom: localEnv.WELCOME_EMAIL_FROM || undefined,
        appLoginUrl: localEnv.APP_LOGIN_URL || undefined,
        supabaseUrl: publicSupabaseUrl || undefined,
        serviceRoleKey: serverServiceRoleKey || undefined,
        syncFromSupabase: String(localEnv.VITE_HRMS_USE_LIVE || '').toLowerCase() === 'true',
        scheduledIntervalMs: localEnv.HRMS_DEV_SCHEDULER === 'false' ? 0 : 20_000,
        awsAts:
          localEnv.AWS_ACCESS_KEY_ID && localEnv.AWS_SECRET_ACCESS_KEY && localEnv.AWS_REGION
            ? {
                accessKeyId: localEnv.AWS_ACCESS_KEY_ID,
                secretAccessKey: localEnv.AWS_SECRET_ACCESS_KEY,
                region: localEnv.AWS_REGION,
                bedrockRegion: localEnv.BEDROCK_REGION || localEnv.AWS_REGION,
                bedrockModelId: localEnv.BEDROCK_NOVA_LITE_MODEL_ID || 'amazon.nova-lite-v1:0',
                textractBucket: localEnv.TEXTRACT_S3_BUCKET || null,
                textractPrefix: localEnv.TEXTRACT_S3_PREFIX || null,
              }
            : null,
      }),
    ],
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(publicSupabaseUrl),
      'import.meta.env.VITE_SUPABASE_ANON_KEY': JSON.stringify(publicSupabaseAnonKey),
      'import.meta.env.VITE_ALLOWED_EMAIL_DOMAIN': JSON.stringify(allowedDomainEnv),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        '@dev-quick-login': path.resolve(
          __dirname,
          command === 'serve'
            ? './src/dev-quick-login/index.tsx'
            : './src/dev-quick-login/stub.tsx',
        ),
      },
    },
    server: {
      host: 'localhost', // localhost only — no LAN/nip.io exposure
      port: devPort,
      // No allowedHosts wildcards for nip.io/sslip.io
    },
    preview: {
      host: 'localhost',
      port: 4173,
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            vendor: ['react', 'react-dom', 'react-router-dom'],
            dnd: ['@dnd-kit/core', '@dnd-kit/sortable', '@dnd-kit/utilities'],
            supabase: ['@supabase/supabase-js', '@tanstack/react-query'],
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      globals: true,
    },
  };
});
