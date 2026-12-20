/**
 * Calls a Digital Marketing server feature (social publishing, blog AI).
 *
 * Transport follows the CRM conventions:
 *   - Supabase backend (VITE_USE_SUPABASE_BACKEND=true): the Edge Function
 *     `${VITE_SUPABASE_URL}/functions/v1/<fn>` with the Google access token in
 *     `x-google-access-token` (verified server-side).
 *   - Otherwise the Vite dev API route (Google token or dev quick-login token).
 * Secrets (n8n, AI keys, service role) only ever live on that server side.
 */
import { isSupabaseConfigured } from '../supabase';
import { loadSavedGoogleSession } from '../googleAuth';
import { testLoginHeaders } from '../testLogin';

export class MarketingServerError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.name = 'MarketingServerError';
  }
}

const isVitest =
  import.meta.env.MODE === 'test' || (typeof process !== 'undefined' && Boolean(process.env?.VITEST));

/** Strips the "CODE: " prefix servers put on messages. */
function cleanMessage(raw: string): { code: string | null; message: string } {
  const m = /^([A-Z][A-Z_]+):\s*(.*)$/s.exec(raw);
  return m ? { code: m[1], message: m[2] } : { code: null, message: raw };
}

export async function marketingServerCall<T>(
  target: { fn: string; devPath: string },
  body: Record<string, unknown>,
  retried = false
): Promise<T> {
  if (isVitest) throw new MarketingServerError(503, 'SERVER_UNAVAILABLE', 'The CRM server is not available in this environment.');
  const session = loadSavedGoogleSession();
  const useFunction = isSupabaseConfigured;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  let url: string;
  if (useFunction) {
    url = `${String(import.meta.env.VITE_SUPABASE_URL).replace(/\/+$/, '')}/functions/v1/${target.fn}`;
    headers.apikey = String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? '');
    if (session?.accessToken) headers['x-google-access-token'] = session.accessToken;
    else Object.assign(headers, await testLoginHeaders());
  } else {
    url = target.devPath;
    if (session?.accessToken) headers.Authorization = `Bearer ${session.accessToken}`;
    else if (session?.devToken) headers['x-digo-dev-token'] = session.devToken;
  }

  let resp: Response;
  try {
    resp = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  } catch {
    throw new MarketingServerError(0, 'NETWORK', 'Could not reach the CRM server. Check your connection and try again.');
  }
  const type = resp.headers.get('content-type') || '';
  if (!type.includes('application/json')) {
    throw new MarketingServerError(503, 'SERVER_UNAVAILABLE', 'The CRM server for this feature is not running in this environment.');
  }
  if (!useFunction) {
    const { applyRenewedDevToken } = await import('../googleAuth');
    applyRenewedDevToken(resp);
  }
  const json = (await resp.json().catch(() => ({}))) as { data?: T; error?: string; code?: string };
  if (resp.status === 401 && !retried) {
    try {
      const { reacquireGoogleToken } = await import('../googleAuth');
      if (await reacquireGoogleToken()) return marketingServerCall<T>(target, body, true);
    } catch {
      /* fall through */
    }
  }
  if (!resp.ok || json.error) {
    const { code, message } = cleanMessage(json.error || `Request failed (${resp.status}).`);
    throw new MarketingServerError(resp.status, json.code || code || 'ERROR', message);
  }
  return json.data as T;
}
