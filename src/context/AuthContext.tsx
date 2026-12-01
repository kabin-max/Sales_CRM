import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { crmService, loadLocalDb, resetLocalDbToSeed } from '@/lib/crmStore';
import type { Profile, UserRole } from '@/types/crm';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';
const LEGACY_PERSONA_KEY = 'digo_active_persona_id';

function persistActivePersona(userId: string | null): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  if (userId) {
    window.localStorage.setItem(SESSION_KEY, userId);
    window.localStorage.setItem(LEGACY_PERSONA_KEY, userId);
  } else {
    window.localStorage.removeItem(SESSION_KEY);
    window.localStorage.removeItem(LEGACY_PERSONA_KEY);
  }
}

interface AuthContextValue {
  user: Profile | null;
  profile: Profile | null;
  isLoading: boolean;
  loading: boolean;
  authError: string | null;
  isDemoMode: boolean;
  signInWithGoogle: () => Promise<void>;
  signInDemoWithEmail: (email: string, fullName?: string) => Promise<boolean>;
  switchDemoPersona: (userId: string) => void;
  impersonatePersona: (userId: string) => void;
  personaList: Array<{ id: string; name: string; role: UserRole; email: string }>;
  resetDemoData: () => void;
  signOut: () => Promise<void>;
  clearAuthError: () => void;
  refreshCurrentUser: () => void;
}

const DEMO_PERSONAS = [
  { id: '11111111-1111-4111-8111-111111111111', name: 'Dipak Gautam (MD)', role: 'admin' as const, email: 'aarav@digosolution.com' },
  { id: '22222222-2222-4222-8222-222222222222', name: 'Sita Sharma', role: 'sales' as const, email: 'sita.sharma@digosolution.com' },
  { id: '33333333-3333-4333-8333-333333333333', name: 'Bikash Thapa', role: 'sales' as const, email: 'bikash.thapa@digosolution.com' },
  { id: '44444444-4444-4444-8444-444444444444', name: 'Ramesh KC', role: 'sales' as const, email: 'ramesh.kc@gmail.com' },
  { id: '77777777-7777-4777-8777-777777777777', name: 'Aayusha Koirala', role: 'marketing' as const, email: 'aayusha@digosolution.com' },
  { id: '88888888-8888-4888-8888-888888888888', name: 'Prakash Joshi', role: 'hr' as const, email: 'prakash@digosolution.com' },
  { id: '66666666-6666-4666-8666-666666666666', name: 'Sarita Aryal (CA)', role: 'accounts' as const, email: 'sarita@digosolution.com' },
  { id: '55555555-5555-4555-8555-555555555555', name: 'Er. Nitesh Regmi', role: 'ops' as const, email: 'nitesh@digosolution.com' },
];

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<Profile | null>(() => {
    try {
      const savedId = (typeof window !== 'undefined' && window.localStorage?.getItem(SESSION_KEY)) || DEMO_PERSONAS[0].id;
      const db = loadLocalDb();
      const profile = db.profiles.find((p) => p.id === savedId) || db.profiles[0];
      if (profile) {
        return { ...profile, fullName: profile.full_name };
      }
    } catch {
      // fallback
    }
    return {
      id: DEMO_PERSONAS[0].id,
      email: DEMO_PERSONAS[0].email,
      full_name: DEMO_PERSONAS[0].name,
      fullName: DEMO_PERSONAS[0].name,
      role: DEMO_PERSONAS[0].role,
      status: 'active',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  });
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const refreshCurrentUser = useCallback(() => {
    const savedId = (typeof window !== 'undefined' && window.localStorage?.getItem(SESSION_KEY)) || DEMO_PERSONAS[0].id;
    const db = loadLocalDb();
    const profile = db.profiles.find((p) => p.id === savedId) || db.profiles[0];
    if (profile) {
      setUser({ ...profile, fullName: profile.full_name });
    } else {
      setUser({
        id: DEMO_PERSONAS[0].id,
        email: DEMO_PERSONAS[0].email,
        full_name: DEMO_PERSONAS[0].name,
        fullName: DEMO_PERSONAS[0].name,
        role: DEMO_PERSONAS[0].role,
        status: 'active',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    }
  }, []);

  useEffect(() => {
    if (isSupabaseConfigured && supabase) {
      supabase.auth.getSession().then(async ({ data }) => {
        if (data.session?.user?.email) {
          try {
            const prof = await crmService.authenticateGoogleUser(data.session.user.email);
            setUser(prof);
          } catch {
            refreshCurrentUser();
          }
        } else {
          refreshCurrentUser();
        }
        setIsLoading(false);
      });

      const { data: listener } = supabase.auth.onAuthStateChange(async (_event, session) => {
        if (session?.user?.email) {
          try {
            const prof = await crmService.authenticateGoogleUser(session.user.email);
            setUser(prof);
            setAuthError(null);
          } catch {
            refreshCurrentUser();
          }
        } else {
          refreshCurrentUser();
        }
      });

      return () => {
        listener.subscription.unsubscribe();
      };
    }

    refreshCurrentUser();
    setIsLoading(false);
  }, [refreshCurrentUser]);

  const signInWithGoogle = async () => {
    setAuthError(null);
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/dashboard`,
        },
      });
      if (error) {
        setAuthError(error.message);
      }
      return;
    }

    // In local interactive workspace mode, default Google Sign-In logs in as Admin Aarav
    await signInDemoWithEmail('aarav@digosolution.com', 'Aarav Adhikari');
  };

  const signInDemoWithEmail = async (email: string, fullName?: string): Promise<boolean> => {
    setAuthError(null);
    try {
      const profile = await crmService.authenticateGoogleUser(email, fullName);
      persistActivePersona(profile.id);
      setUser(profile);
      queryClient.clear();
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign In failed.';
      setAuthError(msg);
      return false;
    }
  };

  const switchDemoPersona = (userId: string) => {
    if (isSupabaseConfigured) return;
    const db = loadLocalDb();
    const target = db.profiles.find((p) => p.id === userId);
    if (!target) return;
    if (target.status !== 'active') {
      persistActivePersona(null);
      setUser(null);
      setAuthError(`${target.full_name} (${target.email}) is deactivated and blocked from viewing CRM records.`);
      queryClient.clear();
      return;
    }
    persistActivePersona(target.id);
    setUser(target);
    setAuthError(null);
    queryClient.clear();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('crm-data-updated'));
    }
  };

  const resetDemoData = () => {
    if (isSupabaseConfigured) return;
    const fresh = resetLocalDbToSeed(false);
    const admin = fresh.profiles[0];
    persistActivePersona(admin.id);
    setUser(admin);
    setAuthError(null);
    queryClient.clear();
  };

  const signOut = async () => {
    if (isSupabaseConfigured && supabase) {
      await supabase.auth.signOut();
    } else {
      persistActivePersona(null);
    }
    setUser(null);
    queryClient.clear();
  };

  const userWithFullName = user ? { ...user, fullName: user.full_name } : null;

  return (
    <AuthContext.Provider
      value={{
        user: userWithFullName,
        profile: userWithFullName,
        isLoading,
        loading: isLoading,
        authError,
        isDemoMode: !isSupabaseConfigured,
        signInWithGoogle,
        signInDemoWithEmail,
        switchDemoPersona,
        impersonatePersona: switchDemoPersona,
        personaList: DEMO_PERSONAS,
        resetDemoData,
        signOut,
        clearAuthError: () => setAuthError(null),
        refreshCurrentUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
