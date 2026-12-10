/**
 * src/lib/devTestAuth.ts
 *
 * Dev test user authentication — credentials are verified server-side by
 * POST /__dev_login.  The PBKDF2 hash never leaves the server; this module
 * only holds the fetch call and the returned dev session token.
 *
 * Quick-login only works when VITE_DEV_QUICK_LOGIN === 'true'.
 */

import type { Profile } from '@/types/crm';
import { DEV_TEST_USERS } from './devTestUsers';
import { loadLocalDb } from './crmStore';

export interface DevLoginResult {
  /** Short-lived HMAC-signed session token from the dev server. */
  token: string;
  email: string;
}

/**
 * Ask the dev server to verify the PBKDF2 hash server-side.
 * Returns a signed dev session token on success.
 * Throws on bad credentials or when quick-login is unavailable.
 */
export async function requestDevSessionToken(
  email: string,
  password: string,
): Promise<DevLoginResult> {
  const resp = await fetch('/__dev_login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const json = (await resp.json()) as { token?: string; email?: string; error?: string };
  if (!resp.ok || !json.token) {
    throw new Error(json.error ?? 'Dev login failed.');
  }
  return { token: json.token, email: json.email ?? email };
}

/**
 * Find the local profile for a seeded dev user (after credentials verified
 * server-side).  Used by AuthContext after a successful /__dev_login call.
 */
export function findDevProfile(email: string): Profile {
  const norm = email.trim().toLowerCase();
  const fixture = DEV_TEST_USERS.find((u) => u.email === norm);
  if (!fixture) {
    throw new Error('Use a seeded test user from the quick-login panel.');
  }
  const profile = loadLocalDb().profiles.find(
    (candidate) =>
      candidate.email.trim().toLowerCase() === norm &&
      candidate.dev_seed_id === `digo-dev-seed:${fixture.letter}` &&
      candidate.status === 'active',
  );
  if (!profile) {
    throw new Error('Test users are not seeded. Run npm run dev:seed-users first.');
  }
  return profile;
}
