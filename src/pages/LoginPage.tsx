import React, { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { GoogleLogo, CircleNotch } from '@phosphor-icons/react';
import { useAuth } from '../context/AuthContext';
import { getPrimaryAllowedDomain } from '../lib/supabase';
import { departmentHomePath } from '../lib/rbac';
import type { Profile } from '../types/crm';
import { preloadGoogleIdentityScript } from '../lib/googleAuth';
import { TestLoginForm } from '../components/auth/TestLoginForm';
import { DevQuickLoginPanel, isDevQuickLoginAvailable } from '@dev-quick-login';

const showDevQuickLogin =
  isDevQuickLoginAvailable && import.meta.env.VITE_DEV_QUICK_LOGIN === 'true';

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, authError, signInWithGoogle } = useAuth();
  // Return to the page that sent the user here (set by ProtectedRoute), else
  // their department home. Route guards still apply on arrival.
  const state = location.state as {
    from?: { pathname?: string; search?: string; hash?: string };
    userId?: string | null;
  } | null;
  const from = state?.from;
  const returnTo =
    from?.pathname && from.pathname !== '/login' && from.pathname !== '/'
      ? `${from.pathname}${from.search ?? ''}${from.hash ?? ''}`
      : null;
  /** Someone else's page may not be open to the person signing in now. */
  const pageAfterSignIn = (person: { id: string; department_code?: Profile['department_code']; role: Profile['role'] }) =>
    returnTo && (!state?.userId || state.userId === person.id)
      ? returnTo
      : departmentHomePath(person.department_code ?? person.role);
  const [loading, setLoading] = useState(false);
  const allowedDomain = getPrimaryAllowedDomain();
  const nipIoUrl = React.useMemo(() => {
    if (typeof window === 'undefined') return null;
    const { protocol, hostname, port, pathname } = window.location;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) && hostname !== '127.0.0.1') {
      return `${protocol}//${hostname}.nip.io${port ? `:${port}` : ''}${pathname}`;
    }
    return null;
  }, []);

  useEffect(() => {
    preloadGoogleIdentityScript();
  }, []);

  useEffect(() => {
    if (user) {
      navigate(pageAfterSignIn(user), { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, navigate, returnTo]);

  const handleGoogleSignIn = async () => {
    try {
      setLoading(true);
      const profile = await signInWithGoogle();
      navigate(pageAfterSignIn(profile), {
        replace: true,
      });
    } catch {
      // authError in AuthContext surfaces any domain or directory denial
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col justify-center bg-slate-50 px-4 py-12 sm:px-6 font-sans antialiased">
      <div className="sm:mx-auto sm:w-full sm:max-w-sm">
        <div className="text-center mb-6">
          <img
            src="/logo.png"
            alt="Digo Solution"
            width={40}
            height={40}
            className="mx-auto h-10 w-10 object-contain mb-3"
          />
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Sign in to Digo</h1>
          <p className="mt-1 text-xs text-slate-500">
            {allowedDomain
              ? `Use your @${allowedDomain} Google account`
              : 'Sign in with your company Google account'}
          </p>
        </div>

        <div className="crm-card p-6 space-y-4">
          {nipIoUrl && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 space-y-1">
              <p className="font-medium">
                Google Sign-In requires a domain name rather than a raw LAN IP address.
              </p>
              <a
                href={nipIoUrl}
                className="inline-block font-semibold text-blue-700 underline break-all"
              >
                Open via {nipIoUrl}
              </a>
            </div>
          )}

          {authError && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
            >
              {authError}
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={loading}
            className="crm-btn-secondary w-full h-10 text-sm font-medium"
          >
            {loading ? (
              <CircleNotch aria-hidden="true" weight="bold" size={16} className="animate-spin text-slate-500" />
            ) : (
              <GoogleLogo aria-hidden="true" weight="bold" size={18} className="text-red-500" />
            )}
            <span>{loading ? 'Signing in with Google...' : 'Continue with Google'}</span>
          </button>

          {import.meta.env.VITE_ENABLE_TEST_LOGIN === 'true' && <TestLoginForm />}

          {showDevQuickLogin && (
            <>
              <div className="flex items-center gap-2">
                <div className="h-px flex-1 bg-slate-200" />
                <span className="text-[10px] uppercase tracking-wide text-slate-400">or</span>
                <div className="h-px flex-1 bg-slate-200" />
              </div>
              <DevQuickLoginPanel />
            </>
          )}

          {allowedDomain && (
            <p className="text-center text-[11px] text-slate-400">
              Restricted to active <span className="font-mono text-slate-600">@{allowedDomain}</span> employees registered in{' '}
              <span className="font-mono text-slate-600">/admin/team</span>.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
