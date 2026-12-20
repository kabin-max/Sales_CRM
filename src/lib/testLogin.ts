/**
 * Email + password sign-in for the seeded test people on a deployed TEST site.
 *
 * Compiled in only when VITE_ENABLE_TEST_LOGIN === 'true' at build time; never
 * set it for production. Supabase Auth checks the password, which is not in the
 * bundle. Accounts come from scripts/supabaseTestUsers.mjs.
 */
import { loginDirectoryClient, supabase } from './supabase';
import { GOOGLE_SESSION_STORAGE_KEY, loadSavedGoogleSession, TEST_LOGIN_SUB_PREFIX, type VerifiedGoogleUser } from './googleAuth';

export const isTestLoginEnabled = import.meta.env.VITE_ENABLE_TEST_LOGIN === 'true';

/** Seeded non-admin people: leads use their department name, employees a letter. */
const TEST_EMAIL = /^(?:sales|marketing|hr|finance|support|[bcefhiklno])@digosolution\.com$/;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export function isTestLoginEmail(email: string): boolean {
  return TEST_EMAIL.test(email.trim().toLowerCase());
}

export async function verifyTestLogin(email: string, password: string): Promise<VerifiedGoogleUser> {
  const normEmail = email.trim().toLowerCase();
  if (!isTestLoginEmail(normEmail)) {
    throw new Error('Only the seeded test accounts can sign in with a password. Use Google instead.');
  }
  const client = supabase ?? loginDirectoryClient;
  if (!client) throw new Error('Supabase is not configured for this site.');

  const { data, error } = await client.auth.signInWithPassword({ email: normEmail, password });
  if (error || !data.user) throw new Error(error?.message ?? 'Sign-in failed.');
  // Without the Supabase backend the app only needed the password check.
  if (!supabase) await client.auth.signOut({ scope: 'local' });

  const now = Date.now();
  const session: VerifiedGoogleUser = {
    sub: `${TEST_LOGIN_SUB_PREFIX}${data.user.id}`,
    email: normEmail,
    name: String(data.user.user_metadata?.full_name ?? normEmail),
    issuedAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
  window.localStorage.setItem(GOOGLE_SESSION_STORAGE_KEY, JSON.stringify(session));
  return session;
}

/** Identity header for the Edge Functions: a test account's Supabase session (refreshed when needed). */
export async function testLoginHeaders(): Promise<Record<string, string>> {
  if (!supabase || !loadSavedGoogleSession()?.sub?.startsWith(TEST_LOGIN_SUB_PREFIX)) return {};
  const { data } = await supabase.auth.getSession();
  return data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {};
}

/** Drop the Supabase session a test sign-in left behind, if any. */
export async function endTestLogin(): Promise<void> {
  await supabase?.auth.signOut({ scope: 'local' });
}
