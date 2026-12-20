/**
 * HTTP handler for the `social-ai` Edge Function. Web-standard Request/Response
 * only, so it runs in Deno and in Vitest.
 *
 *   POST /callback   n8n → CRM AI result, X-Digo-Callback-Token (one-time, per request)
 *   POST /sweep      scheduler tick (pg_cron), x-cron-secret: fails expired requests
 *   POST /           CRM actions, x-google-access-token:
 *                    { action: 'status' | 'generate', content_id?, instruction? }
 *
 * Deliberately separate from social-publish/callback, which only takes
 * verified publishing outcomes.
 */
import { corsHeaders, IdentityError, isMarketingParticipant, type MarketingActor } from './identity.ts';
import { PublishError } from './socialPublishing.ts';
import { AI_CALLBACK_TOKEN_HEADER, type SocialAiGenerationService } from './socialAi.ts';

export interface SocialAiHandlerDeps {
  service: SocialAiGenerationService;
  resolveActor: (token: string, req: Request) => Promise<MarketingActor>;
  corsOrigins: string[];
  cronSecret: string | null;
  enabled?: boolean;
}

const MAX_BODY = 64 * 1024;

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function createSocialAiHandler(deps: SocialAiHandlerDeps): (req: Request) => Promise<Response> {
  return async (req) => {
    const origin = req.headers.get('origin');
    const cors = corsHeaders(origin, deps.corsOrigins);
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors } });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
    if (deps.enabled === false) return json(503, { error: 'AI content generation is turned off.' });

    const path = new URL(req.url).pathname.replace(/\/+$/, '');
    const raw = await req.text();
    if (raw.length > MAX_BODY) return json(413, { error: 'Request body is too large.' });

    try {
      if (path.endsWith('/callback')) {
        return json(200, { data: await deps.service.handleCallback(raw, req.headers.get(AI_CALLBACK_TOKEN_HEADER)) });
      }
      if (path.endsWith('/sweep')) {
        const secret = req.headers.get('x-cron-secret') ?? '';
        if (!deps.cronSecret || !timingSafeEqual(secret, deps.cronSecret)) return json(401, { error: 'UNAUTHORIZED' });
        return json(200, { data: await deps.service.expireStale() });
      }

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
      switch (body.action) {
        case 'status':
          return json(200, { data: deps.service.status() });
        case 'generate':
          return json(200, { data: await deps.service.requestGeneration(actor, { content_id: String(body.content_id ?? ''), instruction: body.instruction }) });
        default:
          return json(400, { error: 'VALIDATION: Unknown action.' });
      }
    } catch (err) {
      if (err instanceof PublishError || err instanceof IdentityError) return json(err.status, { error: err.message, code: err.code });
      console.error('[social-ai]', err instanceof Error ? err.message : 'error');
      return json(500, { error: 'AI generation request failed. Try again.' });
    }
  };
}
