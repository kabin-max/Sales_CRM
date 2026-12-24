/**
 * Google Search Console — index status of published posts (server side).
 *
 * Runtime-neutral (Web Crypto + fetch): the same code runs in the
 * `search-console` Edge Function, the Vite dev API and Vitest.
 *
 * Read-only by design. Google has no API to request indexing of ordinary pages
 * (the Indexing API only accepts job postings and livestreams), so the CRM
 * reads the status here and links to Search Console, where a person presses
 * "Request indexing".
 */
import { corsHeaders, IdentityError, isMarketingParticipant, type FetchLike, type MarketingActor } from './identity.ts';

export class SearchConsoleError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(`${code}: ${message}`);
    this.status = status;
    this.code = code;
    this.name = 'SearchConsoleError';
  }
}

export interface SearchConsoleConfig {
  /** Google service account key file: the JSON itself, or that JSON in base64. */
  serviceAccountJson: string | null;
  /** Search Console property: "sc-domain:digosolution.com" or "https://www.digosolution.com/". */
  property: string;
  /** Public website address the posts are served from (no trailing slash). */
  siteBaseUrl: string;
}

export interface SearchConsoleStatus {
  configured: boolean;
  property: string;
  site_base_url: string;
}

export interface IndexStatus {
  url: string;
  indexed: boolean;
  /** Google's own explanation, e.g. "Submitted and indexed". */
  detail: string;
  last_crawled_at: string | null;
  /** Opens this page's inspection report in Search Console. */
  search_console_url: string | null;
}

export function readSearchConsoleConfig(get: (k: string) => string | undefined): SearchConsoleConfig {
  return {
    serviceAccountJson: get('GSC_SERVICE_ACCOUNT_JSON')?.trim() || null,
    property: get('GSC_PROPERTY')?.trim() || 'sc-domain:digosolution.com',
    siteBaseUrl: (get('GSC_SITE_BASE_URL')?.trim() || 'https://www.digosolution.com').replace(/\/+$/, ''),
  };
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const INSPECT_URL = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const TIMEOUT_MS = 30_000;

function parseServiceAccount(raw: string): { client_email: string; private_key: string } | null {
  try {
    const key = JSON.parse(raw.startsWith('{') ? raw : atob(raw)) as Record<string, unknown>;
    if (typeof key.client_email !== 'string' || typeof key.private_key !== 'string') return null;
    return { client_email: key.client_email, private_key: key.private_key };
  } catch {
    return null;
  }
}

function base64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export class SearchConsoleService {
  private readonly cfg: SearchConsoleConfig;
  private readonly account: { client_email: string; private_key: string } | null;
  private readonly f: FetchLike;
  private readonly now: () => number;
  private token: { value: string; expiresAt: number } | null = null;

  constructor(opts: { config: SearchConsoleConfig; fetch?: FetchLike; now?: () => number }) {
    this.cfg = opts.config;
    this.account = opts.config.serviceAccountJson ? parseServiceAccount(opts.config.serviceAccountJson) : null;
    this.f = opts.fetch ?? ((i, init) => fetch(i, init));
    this.now = opts.now ?? Date.now;
  }

  async run(actor: Pick<MarketingActor, 'departmentCode' | 'orgRole'>, body: Record<string, unknown>): Promise<SearchConsoleStatus | IndexStatus> {
    if (!isMarketingParticipant(actor as MarketingActor)) {
      throw new SearchConsoleError(403, 'FORBIDDEN', 'Google indexing is available to the Marketing department and Admins.');
    }
    if (body.action === 'status') {
      return { configured: Boolean(this.account), property: this.cfg.property, site_base_url: this.cfg.siteBaseUrl };
    }
    if (body.action === 'inspect') return this.inspect(body.path);
    throw new SearchConsoleError(400, 'VALIDATION', 'Unknown action.');
  }

  private async inspect(path: unknown): Promise<IndexStatus> {
    if (typeof path !== 'string' || !/^\/(blog|case-studies)\/[A-Za-z0-9_-]{1,200}$/.test(path)) {
      throw new SearchConsoleError(400, 'VALIDATION', 'This post has no valid public address.');
    }
    const token = await this.accessToken();
    const url = `${this.cfg.siteBaseUrl}${path}`;
    const res = await this.request(INSPECT_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ inspectionUrl: url, siteUrl: this.cfg.property }),
    });
    if (res.status === 403) {
      throw new SearchConsoleError(502, 'NO_ACCESS', `Google refused access. Add ${this.account!.client_email} as a user of ${this.cfg.property} in Search Console, and make sure the Search Console API is enabled.`);
    }
    if (res.status === 429) throw new SearchConsoleError(429, 'RATE_LIMITED', 'Google’s limit for status checks was reached. Try again later.');
    if (!res.ok) throw new SearchConsoleError(502, 'GOOGLE_ERROR', `Google could not check this page (HTTP ${res.status}). Try again later.`);
    const data = (await res.json()) as {
      inspectionResult?: { inspectionResultLink?: string; indexStatusResult?: { verdict?: string; coverageState?: string; lastCrawlTime?: string } };
    };
    const index = data.inspectionResult?.indexStatusResult;
    if (!index?.verdict) throw new SearchConsoleError(502, 'GOOGLE_ERROR', 'Google returned no status for this page. Try again later.');
    const link = data.inspectionResult?.inspectionResultLink;
    return {
      url,
      indexed: index.verdict === 'PASS',
      detail: index.coverageState ?? '',
      last_crawled_at: index.lastCrawlTime ?? null,
      search_console_url: link?.startsWith('https://search.google.com/') ? link : null,
    };
  }

  private async request(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.f(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new SearchConsoleError(502, 'GOOGLE_UNAVAILABLE', 'Google could not be reached. Try again in a moment.');
    }
  }

  /** Service-account sign-in (signed JWT → access token), reused until shortly before it expires. */
  private async accessToken(): Promise<string> {
    if (!this.account) throw new SearchConsoleError(503, 'NOT_CONNECTED', 'Google Search Console is not connected yet.');
    if (this.token && this.token.expiresAt > this.now()) return this.token.value;
    const enc = new TextEncoder();
    const iat = Math.floor(this.now() / 1000);
    const part = (o: unknown) => base64Url(enc.encode(JSON.stringify(o)));
    const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: this.account.client_email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 })}`;
    let signature: ArrayBuffer;
    try {
      const der = Uint8Array.from(atob(this.account.private_key.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0));
      const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
      signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(unsigned));
    } catch {
      throw new SearchConsoleError(500, 'MISCONFIGURED', 'The Google service account key on the server is not valid.');
    }
    const res = await this.request(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${base64Url(new Uint8Array(signature))}`,
      }).toString(),
    });
    const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
    if (!res.ok || !data.access_token) throw new SearchConsoleError(502, 'GOOGLE_SIGN_IN', 'Google did not accept the service account key.');
    this.token = { value: data.access_token, expiresAt: this.now() + ((data.expires_in ?? 3600) - 60) * 1000 };
    return this.token.value;
  }
}

/** HTTP handler for the `search-console` Edge Function: POST { action: 'status' | 'inspect', path? }. */
export function createSearchConsoleHandler(deps: {
  service: SearchConsoleService;
  resolveActor: (req: Request) => Promise<MarketingActor>;
  corsOrigins: string[];
}): (req: Request) => Promise<Response> {
  return async (req) => {
    const origin = req.headers.get('origin');
    const cors = corsHeaders(origin, deps.corsOrigins);
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors } });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
    if (origin && !Object.keys(cors).length) return json(403, { error: 'FORBIDDEN: Origin not allowed.' });
    try {
      const actor = await deps.resolveActor(req);
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') return json(400, { error: 'VALIDATION: Body must be JSON.' });
      return json(200, { data: await deps.service.run(actor, body) });
    } catch (err) {
      if (err instanceof SearchConsoleError || err instanceof IdentityError) return json(err.status, { error: err.message, code: err.code });
      console.error('[search-console]', err instanceof Error ? err.message : 'error');
      return json(500, { error: 'The Google status check failed. Try again.' });
    }
  };
}
