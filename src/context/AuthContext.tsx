import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  clearGoogleSession,
  GOOGLE_SESSION_STORAGE_KEY,
  loadSavedGoogleSession,
  preloadGoogleIdentityScript,
  signInWithGooglePopup,
  type VerifiedGoogleUser,
} from '@/lib/googleAuth';
import { crmService, crmStore, setAuthenticatedActorProfile } from '@/lib/crmStore';
import { resolveDepartmentCode } from '@/lib/rbac';
import { isDevQuickLoginAvailable, verifyDevTestCredentials } from '@dev-quick-login';
import { isTestLoginEnabled, verifyTestLogin } from '@/lib/testLogin';
import { endDatabaseSession, ensureDatabaseSession } from '@/lib/databaseSession';
import type { Profile } from '@/types/crm';

interface AuthContextValue {
  user: Profile | null;
  profile: Profile | null;
  isLoading: boolean;
  loading: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<Profile>;
  signInWithDevTestUser: (email: string, password: string) => Promise<Profile>;
  signInWithTestPassword: (email: string, password: string) => Promise<Profile>;
  signOut: () => Promise<void>;
  clearAuthError: () => void;
  refreshCurrentUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function formatAuthError(err: unknown): string {
  const raw = err instanceof Error ? err.message : 'Google authentication failed.';
  const prefixes = [
    'DOMAIN_NOT_ALLOWED:',
    'DOMAIN_CONFIG_MISSING:',
    'GOOGLE_CONFIG_MISSING:',
    'GOOGLE_EMAIL_UNVERIFIED:',
    'GOOGLE_AUTH_FAILED:',
    'ACCOUNT_DEACTIVATED:',
    'EMPLOYEE_NOT_REGISTERED:',
    'AUTH_DIRECTORY_UNAVAILABLE:',
  ];
  for (const prefix of prefixes) {
    if (raw.startsWith(prefix)) {
      return raw.replace(prefix, '').trim();
    }
  }
  return raw;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<Profile | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const activateVerifiedGoogleUser = useCallback(async (googleUser: VerifiedGoogleUser): Promise<Profile> => {
    await ensureDatabaseSession(googleUser);
    const prof = await crmService.authenticateGoogleUser(
      googleUser.email,
      googleUser.name,
      googleUser.picture,
      { devSeedSession: googleUser.sub?.startsWith('dev-seed:') === true }
    );
    const canonDept = resolveDepartmentCode(prof);
    const hydrated: Profile = {
      ...prof,
      role: canonDept,
      department_code: canonDept,
      department_id: canonDept,
      fullName: prof.full_name,
    };
    setAuthenticatedActorProfile(hydrated);
    // This also runs on focus and after every change. An unchanged profile stays
    // the same object, so the screens that depend on it do not all load again.
    setUser((current) => (JSON.stringify(current) === JSON.stringify(hydrated) ? current : hydrated));
    setAuthError(null);
    return hydrated;
  }, []);

  const refreshCurrentUser = useCallback(async () => {
    const saved = loadSavedGoogleSession();
    if (!saved) {
      void endDatabaseSession();
      setAuthenticatedActorProfile(null);
      setUser(null);
      return;
    }

    try {
      await activateVerifiedGoogleUser(saved);
    } catch (err) {
      clearGoogleSession();
      setAuthenticatedActorProfile(null);
      setUser(null);
      setAuthError(formatAuthError(err));
    }
  }, [activateVerifiedGoogleUser]);

  useEffect(() => {
    preloadGoogleIdentityScript();
    let active = true;

    const restoreSession = async () => {
      const saved = loadSavedGoogleSession();
      if (!saved) {
        void endDatabaseSession();
        if (!active) return;
        setAuthenticatedActorProfile(null);
        setUser(null);
        setIsLoading(false);
        return;
      }

      try {
        await activateVerifiedGoogleUser(saved);
      } catch (err) {
        if (!active) return;
        clearGoogleSession();
        setAuthenticatedActorProfile(null);
        setUser(null);
        setAuthError(formatAuthError(err));
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void restoreSession();
    return () => {
      active = false;
    };
  }, [activateVerifiedGoogleUser]);

  // The CMS bridge / marketing API dispatch this when the saved session is
  // rejected and cannot be renewed (e.g. an expired dev quick-login token).
  // Previously nothing listened, so the UI stayed "signed in" while every
  // server call failed with an UNAUTHORIZED error.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleExpired = () => {
      void endDatabaseSession();
      clearGoogleSession();
      setAuthenticatedActorProfile(null);
      setUser(null);
      setAuthError('Your session has expired. Please sign in again.');
      queryClient.clear();
    };
    window.addEventListener('digo-auth-expired', handleExpired);
    return () => window.removeEventListener('digo-auth-expired', handleExpired);
  }, [queryClient]);

  useEffect(() => {
    if (!user || typeof window === 'undefined') return;
    let lastCheck = 0;
    const handleSync = () => {
      const now = Date.now();
      if (now - lastCheck < 1500) return;
      lastCheck = now;
      if (loadSavedGoogleSession()) {
        void refreshCurrentUser();
      }
    };
    window.addEventListener('crm-data-updated', handleSync);
    window.addEventListener('focus', handleSync);
    return () => {
      window.removeEventListener('crm-data-updated', handleSync);
      window.removeEventListener('focus', handleSync);
    };
  }, [user?.id, refreshCurrentUser]);

  // The session is shared by every tab. If another tab signs out or signs in as
  // someone else, this tab must follow, or it would show one person while
  // sending requests as another.
  const currentEmail = user?.email?.toLowerCase();
  useEffect(() => {
    if (!currentEmail || typeof window === 'undefined') return;
    const handleOtherTab = (event: StorageEvent) => {
      if (event.key !== GOOGLE_SESSION_STORAGE_KEY && event.key !== null) return;
      const saved = loadSavedGoogleSession();
      if (saved?.email.toLowerCase() === currentEmail) return;
      queryClient.clear();
      // A different person: start again at their own home page, so nothing
      // already loaded for the previous person stays on screen.
      if (saved) window.location.assign('/');
      else void refreshCurrentUser();
    };
    window.addEventListener('storage', handleOtherTab);
    return () => window.removeEventListener('storage', handleOtherTab);
  }, [currentEmail, queryClient, refreshCurrentUser]);

  const signInWithGoogle = async (): Promise<Profile> => {
    setAuthError(null);
    try {
      const googleUser = await signInWithGooglePopup();
      const prof = await activateVerifiedGoogleUser(googleUser);
      queryClient.clear();
      return prof;
    } catch (err) {
      if (err instanceof Error && err.message === 'GOOGLE_POPUP_CLOSED') {
        throw err;
      }
      clearGoogleSession();
      setAuthenticatedActorProfile(null);
      setUser(null);
      queryClient.clear();
      setAuthError(formatAuthError(err));
      throw err;
    }
  };

  const signInWithDevTestUser = async (email: string, password: string): Promise<Profile> => {
    // Quick-login is opt-in: only enabled when VITE_DEV_QUICK_LOGIN === 'true'
    if (!isDevQuickLoginAvailable) {
      throw new Error('Quick login is unavailable.');
    }
    setAuthError(null);
    try {
      // A fresh browser may not have pulled the shared local dev DB yet.
      await crmStore.syncFromDevServerDb();
      // Credentials verified server-side; get back the signed dev session token
      const { profile: seeded, devToken } = await verifyDevTestCredentials(email, password);
      const now = Date.now();
      const devUser: VerifiedGoogleUser = {
        sub: `dev-seed:${seeded.id}`,
        email: seeded.email,
        name: seeded.full_name,
        issuedAt: now,
        expiresAt: now + 7 * 24 * 60 * 60 * 1000,
        // Carry the dev session token so the bridge can verify identity
        devToken,
      };
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(GOOGLE_SESSION_STORAGE_KEY, JSON.stringify(devUser));
      }
      const prof = await activateVerifiedGoogleUser(devUser);
      queryClient.clear();
      return prof;
    } catch (err) {
      clearGoogleSession();
      setAuthenticatedActorProfile(null);
      setUser(null);
      queryClient.clear();
      setAuthError(formatAuthError(err));
      throw err;
    }
  };

  const signInWithTestPassword = async (email: string, password: string): Promise<Profile> => {
    if (!isTestLoginEnabled) throw new Error('Test login is unavailable.');
    setAuthError(null);
    try {
      const prof = await activateVerifiedGoogleUser(await verifyTestLogin(email, password));
      queryClient.clear();
      return prof;
    } catch (err) {
      await endDatabaseSession();
      clearGoogleSession();
      setAuthenticatedActorProfile(null);
      setUser(null);
      queryClient.clear();
      setAuthError(formatAuthError(err));
      throw err;
    }
  };

  const signOut = async () => {
    await endDatabaseSession();
    clearGoogleSession();
    setAuthenticatedActorProfile(null);
    setUser(null);
    setAuthError(null);
    queryClient.clear();
  };

  const userWithFullName = useMemo(() => {
    if (!user) return null;
    const canonDept = resolveDepartmentCode(user);
    return {
      ...user,
      role: canonDept,
      department_code: canonDept,
      department_id: canonDept,
      fullName: user.full_name,
    };
  }, [user]);

  return (
    <AuthContext.Provider
      value={{
        user: userWithFullName,
        profile: userWithFullName,
        isLoading,
        loading: isLoading,
        authError,
        signInWithGoogle,
        signInWithDevTestUser,
        signInWithTestPassword,
        signOut,
        clearAuthError: () => setAuthError(null),
        refreshCurrentUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useOptionalAuth(): AuthContextValue | undefined {
  return useContext(AuthContext);
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
