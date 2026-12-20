import {
  assertAllowedCompanyEmail,
  getPrimaryAllowedDomain,
  isAllowedCompanyEmail,
  parseAllowedEmailDomains,
} from './supabase';

export const GOOGLE_SESSION_STORAGE_KEY = 'digo_google_auth_session_v1';
/** Marks sessions from the test-site password login (no Google token behind them). */
export const TEST_LOGIN_SUB_PREFIX = 'test-login:';
const GOOGLE_GSI_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface VerifiedGoogleUser {
  sub: string;
  email: string;
  name: string;
  picture?: string;
  hd?: string;
  accessToken?: string;
  issuedAt: number;
  expiresAt: number;
  /** Dev-only: signed server session token from /__dev_login */
  devToken?: string;
}

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleTokenError {
  type?: string;
  message?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GoogleUserInfoPayload {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  hd?: string;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            hosted_domain?: string;
            hint?: string;
            prompt?: string;
            callback: (response: GoogleTokenResponse) => void;
            error_callback?: (error: GoogleTokenError) => void;
          }) => GoogleTokenClient;
          revoke?: (token: string, done?: () => void) => void;
        };
        id?: {
          disableAutoSelect?: () => void;
        };
      };
    };
  }
}

let scriptLoadPromise: Promise<void> | null = null;

export function getGoogleClientId(override?: string): string {
  return (override ?? import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
}

export function isGoogleClientConfigured(override?: string): boolean {
  const clientId = getGoogleClientId(override);
  if (!clientId) return false;
  if (clientId === 'your-google-client-id.apps.googleusercontent.com') return false;
  return clientId.endsWith('.apps.googleusercontent.com');
}

function revokeGoogleToken(accessToken: string): void {
  try {
    window.google?.accounts?.oauth2?.revoke?.(accessToken);
  } catch {
    // Ignore revoke errors if GIS client is unavailable
  }
}

export function ensureGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Google sign-in requires a browser environment.'));
  }

  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }

  if (scriptLoadPromise) {
    return scriptLoadPromise;
  }

  scriptLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GOOGLE_GSI_SCRIPT_SRC}"]`
    );

    const onLoaded = () => {
      if (window.google?.accounts?.oauth2) {
        resolve();
      } else {
        scriptLoadPromise = null;
        reject(new Error('Google Identity Services did not initialize properly.'));
      }
    };

    const onError = () => {
      scriptLoadPromise = null;
      reject(
        new Error(
          'Unable to load Google Sign-In script. Check your internet connection or ad blocker.'
        )
      );
    };

    if (existing) {
      if (window.google?.accounts?.oauth2) {
        resolve();
        return;
      }
      existing.addEventListener('load', onLoaded, { once: true });
      existing.addEventListener('error', onError, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = GOOGLE_GSI_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener('load', onLoaded, { once: true });
    script.addEventListener('error', onError, { once: true });
    document.head.appendChild(script);
  });

  return scriptLoadPromise;
}

export function preloadGoogleIdentityScript(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.google?.accounts?.oauth2) return;
  void ensureGoogleIdentityScript().catch(() => {
    // Preload failure is surfaced only when user explicitly clicks Sign In
  });
}

export async function verifyGoogleAccessToken(
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
  rawAllowedDomains?: string
): Promise<VerifiedGoogleUser> {
  if (!accessToken.trim()) {
    throw new Error('GOOGLE_AUTH_FAILED: Missing Google access token.');
  }

  const resp = await fetchImpl(GOOGLE_USERINFO_URL, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!resp.ok) {
    revokeGoogleToken(accessToken);
    throw new Error('GOOGLE_AUTH_FAILED: Could not verify your Google account profile.');
  }

  const payload = (await resp.json()) as GoogleUserInfoPayload;
  if (!payload.email_verified) {
    revokeGoogleToken(accessToken);
    throw new Error('GOOGLE_EMAIL_UNVERIFIED: Your Google account email address is not verified.');
  }

  let normEmail: string;
  try {
    normEmail = assertAllowedCompanyEmail(payload.email, rawAllowedDomains);
    if (payload.hd) {
      const allowedDomains = parseAllowedEmailDomains(rawAllowedDomains);
      const normHd = payload.hd.trim().toLowerCase();
      if (!allowedDomains.includes(normHd)) {
        throw new Error(
          `DOMAIN_NOT_ALLOWED: Access denied for @${normHd}. Only @${allowedDomains.join(', @')} Google accounts are allowed.`
        );
      }
    }
  } catch (err) {
    revokeGoogleToken(accessToken);
    throw err;
  }

  const now = Date.now();
  const verifiedUser: VerifiedGoogleUser = {
    sub: payload.sub || normEmail,
    email: normEmail,
    name: payload.name?.trim() || normEmail.split('@')[0],
    picture: payload.picture || undefined,
    hd: payload.hd?.trim().toLowerCase() || undefined,
    accessToken,
    issuedAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(GOOGLE_SESSION_STORAGE_KEY, JSON.stringify(verifiedUser));
    }
  } catch {
    // Ignore storage quota errors
  }

  return verifiedUser;
}

export async function signInWithGooglePopup(): Promise<VerifiedGoogleUser> {
  const primaryDomain = getPrimaryAllowedDomain();
  if (!primaryDomain) {
    throw new Error('DOMAIN_CONFIG_MISSING: VITE_ALLOWED_EMAIL_DOMAIN is not configured.');
  }

  if (!isGoogleClientConfigured()) {
    throw new Error(
      'GOOGLE_CONFIG_MISSING: Add your Google OAuth Client ID as VITE_GOOGLE_CLIENT_ID in .env.'
    );
  }

  if (!window.google?.accounts?.oauth2) {
    await ensureGoogleIdentityScript();
  }

  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google Identity Services is unavailable in this browser.');
  }

  const clientId = getGoogleClientId();

  return new Promise<VerifiedGoogleUser>((resolve, reject) => {
    const tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope: 'openid email profile',
      hosted_domain: primaryDomain,
      prompt: 'select_account',
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(
            new Error(
              response.error_description || response.error || 'Google authentication failed.'
            )
          );
          return;
        }
        void verifyGoogleAccessToken(response.access_token).then(resolve).catch(reject);
      },
      error_callback: (error) => {
        if (error?.type === 'popup_closed') {
          reject(new Error('GOOGLE_POPUP_CLOSED'));
          return;
        }
        if (error?.type === 'popup_failed_to_open') {
          reject(
            new Error('Popup blocked by browser. Please allow popups for this site and try again.')
          );
          return;
        }
        reject(new Error(error?.message || 'Google sign-in was cancelled.'));
      },
    });

    tokenClient.requestAccessToken();
  });
}

/**
 * Silently re-acquire a Google access token using GIS requestAccessToken.
 * Returns true if the saved session was updated, false otherwise.
 * Used by callCmsBridge to handle TOKEN_EXPIRED without a full sign-out.
 */
export async function reacquireGoogleToken(): Promise<boolean> {
  const saved = loadSavedGoogleSession();
  if (!saved || saved.devToken) return false; // dev sessions can't re-acquire
  if (saved.sub?.startsWith(TEST_LOGIN_SUB_PREFIX)) return false;

  if (!window.google?.accounts?.oauth2) return false;
  const oauth2 = window.google.accounts.oauth2;
  const clientId = getGoogleClientId();
  if (!clientId) return false;

  return new Promise<boolean>((resolve) => {
    const tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope: 'openid email profile',
      hint: saved.email,
      prompt: '',
      hosted_domain: getPrimaryAllowedDomain() || '',
      callback: async (tokenResponse: { access_token?: string; error?: string }) => {
        if (!tokenResponse.access_token) {
          resolve(false);
          return;
        }
        try {
          const updated = await verifyGoogleAccessToken(tokenResponse.access_token);
          if (updated.email.toLowerCase() === saved.email.toLowerCase()) {
            if (typeof window !== 'undefined' && window.localStorage) {
              window.localStorage.setItem(
                GOOGLE_SESSION_STORAGE_KEY,
                JSON.stringify(updated),
              );
            }
            resolve(true);
          } else {
            resolve(false);
          }
        } catch {
          resolve(false);
        }
      },
      error_callback: () => resolve(false),
    });
    tokenClient.requestAccessToken({ prompt: '' });
  });
}

export function loadSavedGoogleSession(rawAllowedDomains?: string): VerifiedGoogleUser | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(GOOGLE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<VerifiedGoogleUser>;
    if (!parsed || typeof parsed.email !== 'string' || typeof parsed.expiresAt !== 'number') {
      clearGoogleSession();
      return null;
    }
    if (parsed.expiresAt <= Date.now()) {
      clearGoogleSession();
      return null;
    }
    if (!isAllowedCompanyEmail(parsed.email, rawAllowedDomains)) {
      clearGoogleSession();
      return null;
    }
    return parsed as VerifiedGoogleUser;
  } catch {
    clearGoogleSession();
    return null;
  }
}

/** Response header used by the dev server to hand back a renewed dev token. */
export const DEV_TOKEN_RENEWED_HEADER = 'x-digo-dev-token-renewed';

/**
 * Store a renewed dev quick-login token (sliding expiry) returned by the dev
 * server. No-op for Google sessions or when no session is saved.
 */
export function applyRenewedDevToken(resp: Pick<Response, 'headers'>): void {
  try {
    const renewed = resp.headers?.get?.(DEV_TOKEN_RENEWED_HEADER);
    if (!renewed || typeof window === 'undefined' || !window.localStorage) return;
    const raw = window.localStorage.getItem(GOOGLE_SESSION_STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw) as Partial<VerifiedGoogleUser>;
    if (!saved?.devToken) return;
    window.localStorage.setItem(GOOGLE_SESSION_STORAGE_KEY, JSON.stringify({ ...saved, devToken: renewed }));
  } catch {
    // Ignore storage errors; the next request simply uses the previous token.
  }
}

/** Event fired when the server rejects the saved session and it cannot be renewed. */
export const AUTH_EXPIRED_EVENT = 'digo-auth-expired';

export function clearGoogleSession(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(GOOGLE_SESSION_STORAGE_KEY);
    }
    window.google?.accounts?.id?.disableAutoSelect?.();
  } catch {
    // Ignore cleanup errors
  }
}
