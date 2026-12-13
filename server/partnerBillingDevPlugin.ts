/**
 * Dev-only Vite middleware for partner billing: /__crm_partner_billing/*
 *
 * Mirrors the production `partner-billing` Edge Function: the same router, core
 * and permission rules from supabase-crm/supabase/functions/_shared/billing, but with
 *   - identity from resolveActor (Google token or HMAC dev quick-login token),
 *   - storage in .local-crm-partner-bills.json (its own file),
 *   - partner names read (SELECT only) through the dev bridge's client,
 *   - "Send to partner's portal" through the same PortalPublisher as production,
 *     only when PARTNER_PORTAL_SEND_ENABLED=true in .env (off by default, so
 *     local testing never reaches a partner).
 * Never registered for `vite preview` or production builds.
 */
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Connect, Plugin } from 'vite';
import { BillingCore, type PartnerSource } from '../supabase-crm/supabase/functions/_shared/billing/core.ts';
import { MemoryBillingRepo, emptyBillingState, type BillingState } from '../supabase-crm/supabase/functions/_shared/billing/memoryRepo.ts';
import { billingErrorResponse, routeBilling } from '../supabase-crm/supabase/functions/_shared/billing/router.ts';
import type { PortalPublisher } from '../supabase-crm/supabase/functions/_shared/billing/portalPublisher.ts';
import type { Actor } from '../supabase-crm/supabase/functions/_shared/types.ts';
import { bridgeActorToActor } from './customFieldsDevPlugin';
import type { BridgeActorContext } from './cmsBridge';

export interface PartnerBillingDevPluginConfig {
  storePath: string;
  devPort: number;
  resolveActor: (authHeader: string, devTokenHeader: string) => Promise<BridgeActorContext>;
  /** Read-only partner lookup: snapshot, null = not found, undefined = unknown. */
  getPartner: PartnerSource;
  /** null = sending to partner portals is turned off. */
  portal: PortalPublisher | null;
  rejectCrossOrigin: (req: IncomingMessage, res: ServerResponse, devPort: number) => boolean;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, status: number, data: unknown) => void;
  timeZone?: string;
}

export function readBillingStore(storePath: string): BillingState {
  if (!fs.existsSync(storePath)) return emptyBillingState();
  try {
    return { ...emptyBillingState(), ...(JSON.parse(fs.readFileSync(storePath, 'utf8')) as BillingState) };
  } catch {
    // A corrupt store must not be silently replaced: numbering would restart.
    throw new Error(`The dev billing store ${storePath} is not valid JSON. Fix or move it before creating bills.`);
  }
}

function writeBillingStore(storePath: string, state: BillingState): void {
  const tmp = `${storePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, storePath);
}

// One request at a time against the JSON file, so numbering stays gap-free in dev too.
let queue: Promise<unknown> = Promise.resolve();
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

export async function handlePartnerBillingDevRequest(
  cfg: PartnerBillingDevPluginConfig,
  req: { method: string; url: string; headers: Record<string, string | string[] | undefined> },
  body: unknown,
): Promise<{ status: number; body: unknown }> {
  const url = new URL(req.url || '/', `http://localhost:${cfg.devPort}`);
  const header = (k: string) => String(req.headers[k] ?? '').trim();

  let actor: Actor;
  try {
    const authHeader = header('authorization') || (header('x-google-access-token') ? `Bearer ${header('x-google-access-token')}` : '');
    actor = bridgeActorToActor(await cfg.resolveActor(authHeader, header('x-digo-dev-token')));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sign in again.';
    const code = message.split(':')[0] || 'UNAUTHORIZED';
    return { status: code === 'UNAUTHORIZED' ? 401 : 403, body: { error: message.replace(/^[A-Z_]+:\s*/, ''), code } };
  }

  return serialized(async () => {
    try {
      const repo = new MemoryBillingRepo(readBillingStore(cfg.storePath), (s) => writeBillingStore(cfg.storePath, s));
      const core = new BillingCore({ actor, repo, timeZone: cfg.timeZone, getPartner: cfg.getPartner, portal: cfg.portal });
      return await routeBilling(core, { method: req.method || 'GET', path: url.pathname, query: url.searchParams, body });
    } catch (err) {
      return billingErrorResponse(err);
    }
  });
}

export function partnerBillingDevPlugin(cfg: PartnerBillingDevPluginConfig): Plugin {
  const register = (middlewares: Connect.Server) => {
    middlewares.use('/__crm_partner_billing', async (req, res) => {
      try {
        const method = (req.method || 'GET').toUpperCase();
        let body: unknown = null;
        if (method !== 'GET') {
          if (cfg.rejectCrossOrigin(req, res, cfg.devPort)) return;
          body = await cfg.readJsonBody(req);
        }
        // Connect strips the mount path, so req.url is already "/bills/…".
        const out = await handlePartnerBillingDevRequest(cfg, { method, url: req.url || '/', headers: req.headers }, body);
        cfg.sendJson(res, out.status, out.body);
      } catch (err) {
        const out = billingErrorResponse(err);
        cfg.sendJson(res, out.status, out.body);
      }
    });
  };
  return {
    name: 'crm-partner-billing-dev',
    configureServer(server) {
      register(server.middlewares);
    },
    // NOT registered in configurePreviewServer.
  };
}
