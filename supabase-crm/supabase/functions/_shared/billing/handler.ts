/**
 * Partner billing — HTTP handler for the `partner-billing` Edge Function.
 * Web-standard Request/Response only, so it runs in Deno and in Vitest.
 *
 * Pipeline: CORS → kill switch → Google access token (x-google-access-token) →
 * employee profile (shared, read-only RPC lookup_login_profile) → BillingCore
 * permissions → repository (dedicated CRM project only).
 *
 * The function writes to the shared Digo project ONLY through PortalPublisher
 * ("Send to partner's portal": one partner_billing insert, one PDF upload and
 * the CMS billing email), and only when PARTNER_PORTAL_SEND_ENABLED=true and
 * SHARED_SUPABASE_PORTAL_WRITE_KEY are set.
 */
import { corsHeaders, functionSubPath, json, readBody } from '../handler.ts';
import { lookupActor, verifyGoogleAccessToken, type IdentityConfig } from '../identity.ts';
import { getPartnerSnapshot, type PartnerLookupConfig } from '../partnerLookup.ts';
import { BillingCore, type BillingRepo } from './core.ts';
import { createPortalPublisher, portalPublisherEnabled, type PortalPublisherConfig } from './portalPublisher.ts';
import { billingErrorResponse, routeBilling } from './router.ts';

export const BILLING_FUNCTION_NAME = 'partner-billing';

export interface BillingHandlerEnv {
  enabled: boolean;
  corsAllowedOrigins: string[];
  identity: IdentityConfig;
  partners: PartnerLookupConfig;
  portal: PortalPublisherConfig;
  timeZone?: string;
}

/** Room for an 8 MB PDF as base64 on the send-to-portal route; everything else keeps the small limit. */
const PORTAL_BODY_BYTES = 12 * 1024 * 1024;

export interface BillingHandlerDeps {
  repo: () => BillingRepo;
  /** Tests: replaces the HTTP publisher. */
  portal?: BillingCoreOptionsPortal;
  newRequestId?: () => string;
  now?: () => Date;
}

export function readBillingHandlerEnv(get: (k: string) => string | undefined): BillingHandlerEnv {
  const list = (v?: string) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    enabled: (get('PARTNER_BILLING_ENABLED') ?? 'false').toLowerCase() === 'true',
    corsAllowedOrigins: list(get('CORS_ALLOWED_ORIGINS')),
    identity: {
      googleClientId: get('GOOGLE_CLIENT_ID') ?? '',
      allowedDomains: list(get('ALLOWED_EMAIL_DOMAINS')).map((d) => d.replace(/^@/, '').toLowerCase()),
      sharedSupabaseUrl: get('SHARED_SUPABASE_URL') ?? '',
      sharedSupabaseAnonKey: get('SHARED_SUPABASE_ANON_KEY') ?? '',
    },
    partners: {
      sharedSupabaseUrl: get('SHARED_SUPABASE_URL') ?? '',
      partnerReadKey: get('SHARED_SUPABASE_PARTNER_READ_KEY') || null,
    },
    portal: {
      enabled: (get('PARTNER_PORTAL_SEND_ENABLED') ?? 'false').toLowerCase() === 'true',
      sharedSupabaseUrl: get('SHARED_SUPABASE_URL') ?? '',
      writeKey: get('SHARED_SUPABASE_PORTAL_WRITE_KEY') || null,
    },
    timeZone: get('APP_TIMEZONE') || undefined,
  };
}

type BillingCoreOptionsPortal = ConstructorParameters<typeof BillingCore>[0]['portal'];

export function createBillingHandler(env: BillingHandlerEnv, deps: BillingHandlerDeps): (req: Request) => Promise<Response> {
  const newRequestId = deps.newRequestId ?? (() => globalThis.crypto.randomUUID());
  const portal = deps.portal !== undefined ? deps.portal : portalPublisherEnabled(env.portal) ? createPortalPublisher(env.portal) : null;
  return async (req: Request) => {
    const origin = req.headers.get('origin');
    const cors = corsHeaders(env, origin);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (origin && !env.corsAllowedOrigins.includes(origin)) {
      return json(403, { error: 'Origin not allowed.', code: 'ORIGIN_NOT_ALLOWED' }, cors);
    }
    if (!env.enabled) return json(503, { error: 'Partner billing is turned off.', code: 'FEATURE_DISABLED' }, cors);

    const requestId = newRequestId();
    const url = new URL(req.url);
    const path = functionSubPath(url.pathname, BILLING_FUNCTION_NAME);
    try {
      const body = await readBody(req, path.endsWith('/send-to-portal') ? PORTAL_BODY_BYTES : undefined);
      const email = await verifyGoogleAccessToken(req.headers.get('x-google-access-token') ?? '', env.identity);
      const actor = await lookupActor(email, env.identity);
      const core = new BillingCore({
        actor,
        repo: deps.repo(),
        requestId,
        timeZone: env.timeZone,
        now: deps.now,
        getPartner: (id) => getPartnerSnapshot(env.partners, id),
        portal,
      });
      const res = await routeBilling(core, { method: req.method, path, query: url.searchParams, body });
      return json(res.status, res.body, { ...cors, 'x-request-id': requestId });
    } catch (err) {
      const res = billingErrorResponse(err);
      return json(res.status, res.body, { ...cors, 'x-request-id': requestId });
    }
  };
}
