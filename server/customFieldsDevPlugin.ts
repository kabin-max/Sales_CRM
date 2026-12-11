/**
 * Dev-only Vite middleware for partner custom fields: /__crm_custom_fields/*
 *
 * Mirrors the production Edge Function: the same router, core, policy and FLS
 * from supabase-crm/supabase/functions/_shared, but with
 *   - identity from resolveActor (Google token or HMAC dev quick-login token),
 *   - storage in .local-crm-custom-fields.json (its own file, so full-state
 *     merges of .local-crm-db.json can never drop it),
 *   - partner existence read (SELECT only) through the dev bridge's client.
 * Never registered for `vite preview` or production builds.
 */
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Connect, Plugin } from 'vite';
import { CustomFieldCore } from '../supabase-crm/supabase/functions/_shared/core.ts';
import { MemoryCustomFieldRepo, emptyCustomFieldState, type CustomFieldState } from '../supabase-crm/supabase/functions/_shared/memoryRepo.ts';
import { routeCustomFields, errorResponse } from '../supabase-crm/supabase/functions/_shared/router.ts';
import { CustomFieldError, SYSTEM_ACTOR, type Actor } from '../supabase-crm/supabase/functions/_shared/types.ts';
import { normalizeDept, normalizeOrgRole } from '../supabase-crm/supabase/functions/_shared/policy.ts';
import type { BridgeActorContext } from './cmsBridge';

export interface CustomFieldsDevPluginConfig {
  storePath: string;
  devPort: number;
  resolveActor: (authHeader: string, devTokenHeader: string) => Promise<BridgeActorContext>;
  /** Read-only partner check; null when unknown. */
  partnerExists: (partnerId: string) => Promise<boolean | null>;
  rejectCrossOrigin: (req: IncomingMessage, res: ServerResponse, devPort: number) => boolean;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, status: number, data: unknown) => void;
  timeZone?: string;
}

export function readCustomFieldStore(storePath: string): CustomFieldState {
  if (!fs.existsSync(storePath)) return emptyCustomFieldState();
  try {
    return { ...emptyCustomFieldState(), ...(JSON.parse(fs.readFileSync(storePath, 'utf8')) as CustomFieldState) };
  } catch {
    return emptyCustomFieldState();
  }
}

function writeCustomFieldStore(storePath: string, state: CustomFieldState): void {
  const tmp = `${storePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, storePath);
}

export function bridgeActorToActor(a: BridgeActorContext): Actor {
  const dept = normalizeDept(a.departmentCode);
  return {
    profile_id: a.id ?? null,
    email: a.email,
    department_code: dept,
    org_role: normalizeOrgRole(dept, a.orgRole),
    status: a.status ?? 'active',
  };
}

export async function handleCustomFieldsDevRequest(
  cfg: CustomFieldsDevPluginConfig,
  req: { method: string; url: string; headers: Record<string, string | string[] | undefined> },
  body: unknown,
): Promise<{ status: number; body: unknown }> {
  const url = new URL(req.url || '/', `http://localhost:${cfg.devPort}`);
  const header = (k: string) => String(req.headers[k] ?? '').trim();
  const repo = new MemoryCustomFieldRepo(readCustomFieldStore(cfg.storePath), (s) => writeCustomFieldStore(cfg.storePath, s));

  let actor: Actor;
  try {
    const authHeader = header('authorization') || (header('x-google-access-token') ? `Bearer ${header('x-google-access-token')}` : '');
    actor = bridgeActorToActor(await cfg.resolveActor(authHeader, header('x-digo-dev-token')));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sign in again.';
    const code = message.split(':')[0] || 'UNAUTHORIZED';
    const status = code === 'UNAUTHORIZED' ? 401 : 403;
    return { status, body: { error: message.replace(/^[A-Z_]+:\s*/, ''), code } };
  }

  // Dev stand-in for the daily pg_cron purge.
  await new CustomFieldCore({ actor: SYSTEM_ACTOR, repo, timeZone: cfg.timeZone }).purgeExpired().catch(() => undefined);

  const core = new CustomFieldCore({ actor, repo, timeZone: cfg.timeZone, partnerExists: cfg.partnerExists });
  return routeCustomFields(core, { method: req.method || 'GET', path: url.pathname, query: url.searchParams, body });
}

export function customFieldsDevPlugin(cfg: CustomFieldsDevPluginConfig): Plugin {
  const register = (middlewares: Connect.Server) => {
    middlewares.use('/__crm_custom_fields', async (req, res) => {
      try {
        const method = (req.method || 'GET').toUpperCase();
        let body: unknown = null;
        if (method !== 'GET') {
          if (cfg.rejectCrossOrigin(req, res, cfg.devPort)) return;
          body = await cfg.readJsonBody(req);
        }
        // Connect strips the mount path, so req.url is already "/fields/…".
        const out = await handleCustomFieldsDevRequest(cfg, { method, url: req.url || '/', headers: req.headers }, body);
        cfg.sendJson(res, out.status, out.body);
      } catch (err) {
        const out = errorResponse(err instanceof CustomFieldError ? err : err);
        cfg.sendJson(res, out.status, out.body);
      }
    });
  };
  return {
    name: 'crm-custom-fields-dev',
    configureServer(server) {
      register(server.middlewares);
    },
    // NOT registered in configurePreviewServer.
  };
}
