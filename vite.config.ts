import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import path from 'path';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  shouldAdoptRemoteProfile,
} from './src/lib/profileAuthority';

type OrgRole = 'admin' | 'team_lead' | 'employee';

interface CmsAssignmentOverlay {
  assigned_to?: string | null;
  assigned_name?: string | null;
  assigned_email?: string | null;
  assigned_admin_email?: string | null;
  author_email?: string | null;
  author_id?: string | null;
}

interface DevDbRecord {
  profiles?: Array<Record<string, unknown>>;
  invitations?: Array<Record<string, unknown>>;
  emailProvisioningRequests?: Array<Record<string, unknown>>;
  departments?: Array<Record<string, unknown>>;
  auditLogs?: Array<Record<string, unknown>>;
  cmsAssignments?: Record<string, Record<string, CmsAssignmentOverlay>>;
  [key: string]: unknown;
}

interface BridgeActorContext {
  id: string;
  email: string;
  fullName: string;
  departmentCode: string;
  orgRole: OrgRole;
  status: string;
}

const DB_PATH = path.resolve(__dirname, '.local-crm-db.json');

const ALLOWED_CMS_TABLES = new Set([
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

const OVERLAY_ONLY_COLUMNS = [
  'assigned_to',
  'assigned_name',
  'assigned_email',
  'author_email',
  'author_id',
];

function isDesignatedAdminLocal(email: string): boolean {
  const norm = email.trim().toLowerCase();
  const localPart = norm.split('@')[0];
  return localPart === 'admin' || localPart === 'kabin';
}

function normalizeDeptLocal(role?: unknown): string {
  switch (String(role || '').trim().toLowerCase()) {
    case 'admin':
      return 'admin';
    case 'marketing':
      return 'marketing';
    case 'hr':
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

function resolveOrgRoleLocal(prof: Record<string, unknown>): OrgRole {
  const email = String(prof.email ?? '').trim().toLowerCase();
  const dept = normalizeDeptLocal(prof.department_code ?? prof.role);
  if (dept === 'admin' || isDesignatedAdminLocal(email)) return 'admin';
  const raw = String(prof.org_role ?? '').trim().toLowerCase();
  if (raw === 'admin' || raw === 'team_lead' || raw === 'employee') return raw;
  return 'employee';
}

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
  for (const log of existingLogs) {
    byKey.set(makeKey(log), log);
  }
  for (const log of incomingLogs) {
    const k = makeKey(log);
    if (!byKey.has(k)) {
      byKey.set(k, log);
    }
  }
  return Array.from(byKey.values()).sort((a, b) => {
    const ta = Date.parse(String(a.created_at ?? '')) || 0;
    const tb = Date.parse(String(b.created_at ?? '')) || 0;
    if (tb !== ta) return tb - ta;
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  });
}

function mergeDevDbStates(existing: DevDbRecord, incoming: DevDbRecord): DevDbRecord {
  const existingLogs = Array.isArray(existing.auditLogs) ? existing.auditLogs : [];
  const incomingLogs = Array.isArray(incoming.auditLogs) ? incoming.auditLogs : [];
  const mergedLogs = mergeAuditLogs(existingLogs, incomingLogs);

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

    // The shared dev DB is authoritative for Admin-managed directory fields.
    // This prevents a browser's stale self-bootstrap Sales profile from
    // overwriting an Admin's Support/HR/Finance assignment. The existing
    // (server-side) record is passed as the preferred candidate so ties keep
    // the authoritative shared copy.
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
    auditLogs: mergedLogs,
    cmsAssignments: mergedAssignments,
  };
}

function localCrmDevSyncPlugin(): Plugin {
  const register = (middlewares: Connect.Server) => {
    middlewares.use('/__local_crm_db', (req, res) => {
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET') {
        if (!fs.existsSync(DB_PATH)) {
          res.end(JSON.stringify({ exists: false }));
          return;
        }
        try {
          res.end(JSON.stringify({ exists: true, state: readDevDb() }));
        } catch {
          res.end(JSON.stringify({ exists: false }));
        }
        return;
      }
      if (req.method === 'POST') {
        let body = '';
        req.on('data', (chunk) => {
          body += String(chunk);
        });
        req.on('end', () => {
          try {
            const incoming = JSON.parse(body || '{}') as DevDbRecord;
            const isReset = String(req.url || '').includes('reset=1');
            const nextState = !isReset && fs.existsSync(DB_PATH)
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
    configurePreviewServer(server) {
      register(server.middlewares);
    },
  };
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += String(chunk);
      if (body.length > 15 * 1024 * 1024) {
        reject(new Error('Request body too large'));
      }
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

function applyOverlayToRows(
  table: string,
  rows: Array<Record<string, unknown>>,
  assignments?: Record<string, Record<string, CmsAssignmentOverlay>>
): Array<Record<string, unknown>> {
  const tableMap = assignments?.[table];
  if (!tableMap) return rows;
  return rows.map((row) => {
    const id = String(row.id ?? '');
    const overlay = tableMap[id];
    return overlay ? { ...row, ...overlay } : row;
  });
}

function isRowAssignedToActor(row: Record<string, unknown>, actor: BridgeActorContext): boolean {
  const assignedTo = String(row.assigned_to ?? '').trim();
  const assignedEmail = String(row.assigned_email ?? '').trim().toLowerCase();
  const assignedAdminEmail = String(row.assigned_admin_email ?? '').trim().toLowerCase();
  return (
    (Boolean(assignedTo) && assignedTo === actor.id) ||
    (Boolean(assignedEmail) && assignedEmail === actor.email) ||
    (Boolean(assignedAdminEmail) && assignedAdminEmail === actor.email)
  );
}

function filterRowsForActor(
  table: string,
  rows: Array<Record<string, unknown>>,
  actor: BridgeActorContext,
  assignedTicketIds?: Set<string>
): Array<Record<string, unknown>> {
  if (actor.orgRole === 'admin') return rows;
  if (actor.orgRole === 'team_lead') {
    // Team leads control all queues relevant to their department
    switch (table) {
      case 'blogs':
      case 'partners':
      case 'reviews':
        return actor.departmentCode === 'marketing' ? rows : [];
      case 'careers':
        return actor.departmentCode === 'marketing' || actor.departmentCode === 'hr' ? rows : [];
      case 'career_applications':
        return actor.departmentCode === 'hr' ? rows : [];
      case 'partner_onboarding':
      case 'partner_profiles':
      case 'partner_contracts':
      case 'partner_kyc':
      case 'partner_announcements':
        return actor.departmentCode === 'sales' || actor.departmentCode === 'finance' || actor.departmentCode === 'support'
          ? rows
          : [];
      case 'partner_billing':
      case 'admin_settings':
        return actor.departmentCode === 'finance' || actor.departmentCode === 'sales' ? rows : [];
      case 'support_tickets':
      case 'support_ticket_messages':
      case 'consultations':
      case 'product_queries':
        return actor.departmentCode === 'support' ? rows : [];
      case 'inquiries':
        return actor.departmentCode === 'support' || actor.departmentCode === 'sales' ? rows : [];
      default:
        return rows;
    }
  }

  // Strictly scoped Employee access
  switch (table) {
    case 'blogs':
      if (actor.departmentCode !== 'marketing') return [];
      return rows.filter((row) => {
        const authorId = String(row.author_id ?? '').trim();
        const authorEmail = String(row.author_email ?? '').trim().toLowerCase();
        const authorName = String(row.author_name ?? '').trim().toLowerCase();
        return (
          (Boolean(authorId) && authorId === actor.id) ||
          (Boolean(authorEmail) && authorEmail === actor.email) ||
          (Boolean(authorName) && authorName === actor.fullName.toLowerCase())
        );
      });
    case 'careers':
      return actor.departmentCode === 'marketing' || actor.departmentCode === 'hr' ? rows : [];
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
      return rows.filter((row) => assignedTicketIds?.has(String(row.ticket_id ?? '')) ?? false);
    case 'inquiries':
      if (actor.departmentCode !== 'support' && actor.departmentCode !== 'sales') return [];
      return rows.filter((row) => isRowAssignedToActor(row, actor));
    case 'consultations':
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

function isMissingColumnError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = String(error.message || '');
  return error.code === '42703' || error.code === 'PGRST204' || msg.includes('Could not find the');
}

function stripOverlayColumns(payload: Record<string, unknown>): Record<string, unknown> {
  const next = { ...payload };
  for (const col of OVERLAY_ONLY_COLUMNS) {
    delete next[col];
  }
  return next;
}

function digoCmsBridgePlugin(config: {
  supabaseUrl: string;
  serviceRoleKey: string;
  allowedDomains: string[];
}): Plugin {
  const tokenCache = new Map<string, { email: string; expiresAt: number }>();
  const adminClient: SupabaseClient | null =
    config.supabaseUrl && config.serviceRoleKey
      ? createClient(config.supabaseUrl, config.serviceRoleKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        })
      : null;

  async function verifyGoogleTokenCached(token: string): Promise<string | null> {
    const cached = tokenCache.get(token);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.email;
    }
    try {
      const resp = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) return null;
      const data = (await resp.json()) as { email?: string; email_verified?: boolean };
      if (!data.email || !data.email_verified) return null;
      const norm = data.email.trim().toLowerCase();
      tokenCache.set(token, { email: norm, expiresAt: Date.now() + 15 * 60 * 1000 });
      return norm;
    } catch {
      return null;
    }
  }

  async function resolveActor(req: IncomingMessage): Promise<BridgeActorContext> {
    const rawEmail = String(req.headers['x-digo-actor-email'] ?? '').trim().toLowerCase();
    const rawId = String(req.headers['x-digo-actor-id'] ?? '').trim();
    const rawRoleHeader = String(req.headers['x-digo-actor-org-role'] ?? '').trim().toLowerCase();
    const rawDeptHeader = String(req.headers['x-digo-actor-dept'] ?? '').trim().toLowerCase();
    const authHeader = String(req.headers['authorization'] ?? '').trim();

    if (!rawEmail || !rawEmail.includes('@')) {
      throw new Error('UNAUTHORIZED: Missing company actor email.');
    }
    const domain = rawEmail.split('@')[1] || '';
    if (config.allowedDomains.length > 0 && !config.allowedDomains.includes(domain)) {
      throw new Error(`DOMAIN_NOT_ALLOWED: Access denied for @${domain}.`);
    }

    if (authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7).trim();
      if (token) {
        const verifiedEmail = await verifyGoogleTokenCached(token);
        if (verifiedEmail && verifiedEmail !== rawEmail) {
          throw new Error('UNAUTHORIZED: Actor email does not match Google session.');
        }
      }
    }

    const db = readDevDb();
    const storedProfile = (db.profiles ?? []).find(
      (p) => String(p.email ?? '').trim().toLowerCase() === rawEmail
    );

    if (storedProfile) {
      const status = String(storedProfile.status ?? 'active');
      if (status !== 'active') {
        throw new Error('ACCOUNT_DEACTIVATED: Your CRM account is deactivated.');
      }
      return {
        id: String(storedProfile.id ?? (rawId || rawEmail)),
        email: rawEmail,
        fullName: String(storedProfile.full_name ?? rawEmail.split('@')[0]),
        departmentCode: normalizeDeptLocal(storedProfile.department_code ?? storedProfile.role),
        orgRole: resolveOrgRoleLocal(storedProfile),
        status,
      };
    }

    if (isDesignatedAdminLocal(rawEmail)) {
      return {
        id: rawId || rawEmail,
        email: rawEmail,
        fullName: rawEmail.split('@')[0],
        departmentCode: 'admin',
        orgRole: 'admin',
        status: 'active',
      };
    }

    throw new Error(
      'EMPLOYEE_NOT_REGISTERED: Access denied. Employee email is not registered in /admin/team.'
    );
  }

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
          sendJson(res, 503, { error: 'Digo-CMS Supabase credentials are not configured on server.' });
          return;
        }

        const actor = await resolveActor(req);

        if (action === 'query') {
          const table = String(body.table ?? '');
          if (!ALLOWED_CMS_TABLES.has(table)) {
            sendJson(res, 400, { error: `Table "${table}" is not allowed.` });
            return;
          }

          const select = typeof body.select === 'string' ? body.select : '*';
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
            if (ord.column) query = query.order(ord.column, { ascending: ord.ascending ?? false });
          }
          if (typeof body.limit === 'number' && body.limit > 0) {
            query = query.limit(body.limit);
          }

          let { data, error } = await query;
          if (error && select !== '*') {
            // Retry with simple select if relation select failed
            const fallback = await adminClient
              .from(table)
              .select<string, Record<string, unknown>>('*');
            data = fallback.data;
            error = fallback.error;
          }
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
            const { data: ticketRows } = await adminClient.from('support_tickets').select('id, assigned_admin_email');
            const overlaidTickets = applyOverlayToRows(
              'support_tickets',
              (ticketRows || []) as Array<Record<string, unknown>>,
              db.cmsAssignments
            );
            assignedTicketIds = new Set(
              overlaidTickets.filter((t) => isRowAssignedToActor(t, actor)).map((t) => String(t.id))
            );
          }

          const scoped = filterRowsForActor(table, overlaid, actor, assignedTicketIds);
          if (body.single) {
            if (scoped.length === 0) {
              sendJson(res, 403, { error: 'FORBIDDEN: Record not found or access restricted.' });
              return;
            }
            sendJson(res, 200, { data: scoped[0] });
            return;
          }
          sendJson(res, 200, { data: scoped });
          return;
        }

        if (action === 'mutate') {
          const table = String(body.table ?? '');
          const op = String(body.op ?? 'update') as 'insert' | 'update' | 'upsert' | 'delete';
          if (!ALLOWED_CMS_TABLES.has(table)) {
            sendJson(res, 400, { error: `Table "${table}" is not allowed.` });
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
                error: 'FORBIDDEN: Team Leads can only modify records belonging to their own department.',
              });
              return;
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

          const isAssignmentChange =
            'assigned_to' in payload ||
            'assigned_email' in payload ||
            'assigned_admin_email' in payload;
          const isEmployeeSelfTicketTakeover =
            table === 'support_tickets' &&
            'assigned_admin_email' in payload &&
            String(payload.assigned_admin_email ?? '').trim().toLowerCase() === actor.email &&
            !('assigned_to' in payload) &&
            !('assigned_email' in payload);
          if (
            isAssignmentChange &&
            actor.orgRole === 'employee' &&
            !isEmployeeSelfTicketTakeover
          ) {
            sendJson(res, 403, { error: 'FORBIDDEN: Only Team Leads or Admin can assign records.' });
            return;
          }

          if (table === 'blogs' && actor.orgRole === 'employee') {
            if (payload.status === 'published') {
              sendJson(res, 403, {
                error: 'PERMISSION_DENIED: Employees cannot publish blogs. Submit for Team Lead review instead.',
              });
              return;
            }
            if (op === 'insert' || !payload.id) {
              payload.author_email = actor.email;
              payload.author_id = actor.id;
            }
          }

          const runMutation = async (bodyPayload: Record<string, unknown>) => {
            if (op === 'insert') {
              return adminClient.from(table).insert([bodyPayload]).select('*');
            }
            if (op === 'upsert') {
              const onConflict = typeof body.onConflict === 'string' ? body.onConflict : undefined;
              return adminClient
                .from(table)
                .upsert(bodyPayload, onConflict ? { onConflict } : undefined)
                .select('*');
            }
            if (op === 'delete') {
              let q = adminClient.from(table).delete();
              for (const [k, v] of Object.entries(match)) {
                q = q.eq(k, v as string | number | boolean);
              }
              return q;
            }
            let q = adminClient.from(table).update(bodyPayload);
            for (const [k, v] of Object.entries(match)) {
              q = q.eq(k, v as string | number | boolean);
            }
            return q.select('*');
          };

          let result = await runMutation(payload);
          if (result.error && isMissingColumnError(result.error)) {
            result = await runMutation(stripOverlayColumns(payload));
          }
          if (result.error) {
            sendJson(res, 400, { error: result.error.message, code: result.error.code });
            return;
          }

          // Persist overlay assignment/author metadata locally so non-migrated live tables support assignment
          const rows = Array.isArray(result.data)
            ? (result.data as Array<Record<string, unknown>>)
            : result.data
              ? [result.data as Record<string, unknown>]
              : [];
          const recordId = String(match.id ?? payload.id ?? rows[0]?.id ?? '');
          const hasOverlayFields = OVERLAY_ONLY_COLUMNS.some((col) => col in payload) || 'assigned_admin_email' in payload;
          if (recordId && hasOverlayFields) {
            const db = readDevDb();
            db.cmsAssignments = db.cmsAssignments || {};
            db.cmsAssignments[table] = db.cmsAssignments[table] || {};
            const prevOverlay = db.cmsAssignments[table][recordId] || {};
            const nextOverlay: CmsAssignmentOverlay = { ...prevOverlay };
            if ('assigned_to' in payload) nextOverlay.assigned_to = (payload.assigned_to as string | null) ?? null;
            if ('assigned_name' in payload) nextOverlay.assigned_name = (payload.assigned_name as string | null) ?? null;
            if ('assigned_email' in payload) nextOverlay.assigned_email = (payload.assigned_email as string | null) ?? null;
            if ('assigned_admin_email' in payload) {
              nextOverlay.assigned_admin_email = (payload.assigned_admin_email as string | null) ?? null;
            }
            if ('author_email' in payload) nextOverlay.author_email = (payload.author_email as string | null) ?? null;
            if ('author_id' in payload) nextOverlay.author_id = (payload.author_id as string | null) ?? null;
            db.cmsAssignments[table][recordId] = nextOverlay;
            writeDevDb(db);
          }

          const dbAfter = readDevDb();
          const overlaid = applyOverlayToRows(table, rows, dbAfter.cmsAssignments);
          sendJson(res, 200, { data: body.single ? overlaid[0] ?? null : overlaid });
          return;
        }

        if (action === 'storageSignedUrl') {
          const bucket = String(body.bucket ?? '');
          const filePath = String(body.path ?? '');
          const expiresIn = typeof body.expiresIn === 'number' ? body.expiresIn : 3600;
          const { data, error } = await adminClient.storage.from(bucket).createSignedUrl(filePath, expiresIn);
          if (error) {
            sendJson(res, 400, { error: error.message });
            return;
          }
          sendJson(res, 200, { signedUrl: data?.signedUrl || '' });
          return;
        }

        if (action === 'storageUpload') {
          const bucket = String(body.bucket ?? '');
          const filePath = String(body.path ?? '');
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

        if (action === 'invokeFunction') {
          const functionName = String(body.functionName ?? '');
          const fnBody = (body.body ?? {}) as Record<string, unknown>;
          const { data, error } = await adminClient.functions.invoke(functionName, { body: fnBody });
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
        const statusCode = msg.startsWith('UNAUTHORIZED') || msg.startsWith('DOMAIN_NOT_ALLOWED')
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
    configurePreviewServer(server) {
      register(server.middlewares);
    },
  };
}

export default defineConfig(({ mode }) => {
  const cmsDir = path.resolve(__dirname, '../Digo-CMS');
  const cmsEnv = fs.existsSync(cmsDir) ? loadEnv(mode, cmsDir, '') : {};
  const localEnv = loadEnv(mode, __dirname, '');

  const publicSupabaseUrl = localEnv.VITE_SUPABASE_URL || cmsEnv.VITE_SUPABASE_URL || '';
  const publicSupabaseAnonKey = localEnv.VITE_SUPABASE_ANON_KEY || cmsEnv.VITE_SUPABASE_ANON_KEY || '';
  const serverServiceRoleKey =
    localEnv.SUPABASE_SERVICE_ROLE_KEY ||
    cmsEnv.VITE_SUPABASE_SERVICE_ROLE_KEY ||
    cmsEnv.NEXT_SUPABASE_SERVICE_ROLE_KEY ||
    '';

  const allowedDomainEnv =
    localEnv.VITE_ALLOWED_EMAIL_DOMAIN || cmsEnv.VITE_ALLOWED_EMAIL_DOMAIN || 'digosolution.com';
  const allowedDomains = allowedDomainEnv
    .split(',')
    .map((d) => d.trim().toLowerCase().replace(/^@+/, ''))
    .filter(Boolean);

  return {
    plugins: [
      react(),
      localCrmDevSyncPlugin(),
      digoCmsBridgePlugin({
        supabaseUrl: publicSupabaseUrl,
        serviceRoleKey: serverServiceRoleKey,
        allowedDomains,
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
      },
    },
    server: {
      host: true,
      port: 5173,
      allowedHosts: ['.nip.io', '.sslip.io', '.npi.io', 'localhost', '127.0.0.1'],
    },
    preview: {
      host: true,
      port: 4173,
      allowedHosts: ['.nip.io', '.sslip.io', '.npi.io', 'localhost', '127.0.0.1'],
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
