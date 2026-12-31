/**
 * Database sign-in for a verified Google user.
 *
 * Google sign-in gives the app a Google token, which the database does not
 * know. The `crm-session` Edge Function checks that token and returns a
 * one-time code, which is exchanged here for a database session. Row security
 * then knows who is asking.
 */
import { supabase } from './supabase';
import type { VerifiedGoogleUser } from './googleAuth';

let pending: { email: string; promise: Promise<void> } | null = null;

export function ensureDatabaseSession(user: VerifiedGoogleUser): Promise<void> {
  if (!supabase) return Promise.resolve();
  const email = user.email.trim().toLowerCase();
  if (pending?.email === email) return pending.promise;
  const promise = openSession(user, email).finally(() => {
    if (pending?.promise === promise) pending = null;
  });
  pending = { email, promise };
  return promise;
}

async function openSession(user: VerifiedGoogleUser, email: string): Promise<void> {
  const auth = supabase!.auth;
  const { data } = await auth.getSession();
  if (data.session) {
    if (data.session.user.email?.toLowerCase() === email) return;
    await auth.signOut({ scope: 'local' });
  }
  if (!user.accessToken) {
    throw new Error('Your session has expired. Please sign in with Google again.');
  }
  const { data: code, error } = await supabase!.functions.invoke<{ tokenHash?: string }>('crm-session', {
    method: 'POST',
    headers: { 'x-google-access-token': user.accessToken },
  });
  if (error || !code?.tokenHash) throw new Error(await readFunctionError(error));
  const { data: verified, error: verifyError } = await auth.verifyOtp({ token_hash: code.tokenHash, type: 'magiclink' });
  if (verifyError || verified.user?.email?.toLowerCase() !== email) {
    await auth.signOut({ scope: 'local' }).catch(() => undefined);
    throw new Error('Could not sign in to the CRM database. Please try again.');
  }
}

async function readFunctionError(error: unknown): Promise<string> {
  const response = (error as { context?: unknown } | null)?.context;
  if (response instanceof Response) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    if (body?.error) return body.error;
  }
  return 'Could not sign in to the CRM database. Please try again.';
}

/** Forget the database session in this browser. */
export async function endDatabaseSession(): Promise<void> {
  await supabase?.auth.signOut({ scope: 'local' }).catch(() => undefined);
}
