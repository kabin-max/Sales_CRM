/**
 * Exchange a verified Google sign-in for a one-time database sign-in code.
 * Uses the same Google and employee checks as the HRMS function. The code is
 * only ever returned to the browser that holds the person's own Google token.
 */
import { HrError, type Actor } from './hrms/types.ts';

export interface CrmSessionDeps {
  allowedOrigins: string[];
  /** Verified email for the Google token, or an HrError. */
  verifyEmail: (googleToken: string) => Promise<string>;
  /** Active employee for the email, or an HrError. */
  lookup: (email: string) => Promise<Actor>;
  /** A one-time code for the email, with the auth user it signs in. */
  createCode: (email: string) => Promise<{ userId: string; tokenHash: string }>;
}

export function createCrmSessionHandler(deps: CrmSessionDeps): (req: Request) => Promise<Response> {
  return async (req) => {
    const origin = req.headers.get('origin') ?? '';
    const allowed = deps.allowedOrigins.includes(origin);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      Vary: 'Origin',
      'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-google-access-token',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      ...(allowed ? { 'Access-Control-Allow-Origin': origin } : {}),
    };
    const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });
    if (origin && !allowed) return reply(403, { error: 'This site is not allowed to sign in to the CRM.' });
    try {
      const actor = await deps.lookup(await deps.verifyEmail(req.headers.get('x-google-access-token') ?? ''));
      const code = await deps.createCode(actor.email);
      // The code must sign in exactly the employee that was checked.
      if (!actor.profile_id || code.userId !== actor.profile_id) {
        return reply(409, { error: 'Your login is not linked to your employee profile. Ask an Administrator to fix it.' });
      }
      return reply(200, { tokenHash: code.tokenHash });
    } catch (err) {
      if (err instanceof HrError) return reply(err.status, { error: err.message, code: err.code });
      console.error('crm-session failed', err instanceof Error ? err.message : 'unknown error');
      return reply(500, { error: 'Could not sign in to the CRM database. Please try again.' });
    }
  };
}
