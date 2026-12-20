/**
 * HTTP handler for the `social-publish` Edge Function. Web-standard
 * Request/Response only, so it runs in Deno and in Vitest.
 *
 *   POST /callback   n8n → CRM results, HMAC-signed (X-Digo-Signature)
 *   POST /run-due    scheduler tick (pg_cron), x-cron-secret
 *   POST /           CRM actions, x-google-access-token:
 *                    { action: 'status' | 'request' | 'retry' | 'cancel', ... }
 */
import { corsHeaders, IdentityError, isMarketingParticipant, type MarketingActor } from './identity.ts';
import { PublishError, SIGNATURE_HEADER, type SocialPublishingService } from './socialPublishing.ts';

export interface SocialHandlerDeps {
  service: SocialPublishingService;
  resolveActor: (token: string, req: Request) => Promise<MarketingActor>;
  corsOrigins: string[];
  cronSecret: string | null;
  enabled?: boolean;
}

const MAX_BODY = 256 * 1024;

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function createSocialPublishHandler(deps: SocialHandlerDeps): (req: Request) => Promise<Response> {
  return async (req) => {
    const origin = req.headers.get('origin');
    const cors = corsHeaders(origin, deps.corsOrigins);
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors } });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
    if (deps.enabled === false) return json(503, { error: 'Social publishing is turned off.' });

    const path = new URL(req.url).pathname.replace(/\/+$/, '');
    const raw = await req.text();
    if (raw.length > MAX_BODY) return json(413, { error: 'Request body is too large.' });

    try {
      if (path.endsWith('/callback')) {
        return json(200, { data: await deps.service.handleCallback(raw, req.headers.get(SIGNATURE_HEADER)) });
      }

      if (path.endsWith('/run-due')) {
        const secret = req.headers.get('x-cron-secret') ?? '';
        if (!deps.cronSecret || !timingSafeEqual(secret, deps.cronSecret)) return json(401, { error: 'UNAUTHORIZED' });
        return json(200, { data: await deps.service.runDue() });
      }

      // Browser calls: only from the CRM origins.
      if (origin && !Object.keys(cors).length) return json(403, { error: 'FORBIDDEN: Origin not allowed.' });
      const actor = await deps.resolveActor(req.headers.get('x-google-access-token') ?? '', req);
      if (!isMarketingParticipant(actor)) {
        return json(403, { error: 'FORBIDDEN: The Digital Marketing workspace is only available to the Marketing department and Admins.' });
      }
      let body: Record<string, unknown>;
      try {
        body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      } catch {
        return json(400, { error: 'VALIDATION: Body must be JSON.' });
      }
      const contentId = String(body.content_id ?? '');
      switch (body.action) {
        case 'status':
          return json(200, { data: deps.service.status() });
        case 'request':
          return json(200, {
            data: await deps.service.requestPublish(actor, {
              content_id: contentId,
              mode: body.mode === 'schedule' ? 'schedule' : 'now',
              scheduled_for: typeof body.scheduled_for === 'string' ? body.scheduled_for : null,
            }),
          });
        case 'retry':
          return json(200, {
            data: await deps.service.retry(actor, {
              content_id: contentId,
              target_ids: Array.isArray(body.target_ids) ? body.target_ids.map(String) : undefined,
            }),
          });
        case 'cancel':
          return json(200, { data: await deps.service.cancelSchedule(actor, { content_id: contentId }) });
        default:
          return json(400, { error: 'VALIDATION: Unknown action.' });
      }
    } catch (err) {
      if (err instanceof PublishError || err instanceof IdentityError) return json(err.status, { error: err.message, code: err.code });
      console.error('[social-publish]', err);
      return json(500, { error: 'Publishing request failed. Try again.' });
    }
  };
}
