/**
 * HTTP handler for the `blog-ai` Edge Function (Web-standard Request/Response).
 *   POST /  { action: 'status' | 'plan' | 'section' | 'seo' | 'image', ... }
 * Caller identity: Google access token in `x-google-access-token`.
 */
import { BlogAiError, type BlogAiService } from './blogAi.ts';
import { corsHeaders, IdentityError, type MarketingActor } from './identity.ts';

export interface BlogAiHandlerDeps {
  service: BlogAiService;
  resolveActor: (token: string, req: Request) => Promise<MarketingActor>;
  corsOrigins: string[];
}

const MAX_BODY = 64 * 1024;

export function createBlogAiHandler(deps: BlogAiHandlerDeps): (req: Request) => Promise<Response> {
  return async (req) => {
    const origin = req.headers.get('origin');
    const cors = corsHeaders(origin, deps.corsOrigins);
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors } });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
    if (origin && !Object.keys(cors).length) return json(403, { error: 'FORBIDDEN: Origin not allowed.' });
    const raw = await req.text();
    if (raw.length > MAX_BODY) return json(413, { error: 'Request body is too large.' });
    try {
      const actor = await deps.resolveActor(req.headers.get('x-google-access-token') ?? '', req);
      let body: Record<string, unknown>;
      try {
        body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      } catch {
        return json(400, { error: 'VALIDATION: Body must be JSON.' });
      }
      return json(200, { data: await deps.service.run(actor, body) });
    } catch (err) {
      if (err instanceof BlogAiError || err instanceof IdentityError) return json(err.status, { error: err.message, code: err.code });
      console.error('[blog-ai]', err);
      return json(500, { error: 'Blog generation failed. Try again.' });
    }
  };
}
