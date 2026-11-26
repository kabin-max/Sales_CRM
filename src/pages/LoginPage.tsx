import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  GoogleLogo,
  ShieldCheck,
  BuildingOffice,
  UserSwitch,
  CheckCircle,
  Warning,
  ArrowRight,
  LockKey,
} from '@phosphor-icons/react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { UserRole } from '../types/crm';

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const { signInWithGoogle, impersonatePersona, personaList } = useAuth();
  const { showToast } = useToast();
  const [loading, setLoading] = useState(false);

  React.useEffect(() => {
    // Auto-enter workspace directly — login requirement removed
    navigate('/pipeline', { replace: true });
  }, [navigate]);

  const handleGoogleSignIn = async () => {
    try {
      setLoading(true);
      await signInWithGoogle();
      navigate('/pipeline');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Google authentication failed';
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleSelectDemoPersona = (personaId: string) => {
    impersonatePersona(personaId);
    showToast('Switched persona. Entering CRM workspace...', 'info');
    navigate('/pipeline');
  };

  return (
    <div className="flex min-h-screen flex-col justify-center bg-slate-50 px-4 py-12 sm:px-6 lg:px-8 font-sans antialiased selection:bg-blue-600 selection:text-white">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-lg shadow-blue-500/20 mb-4">
          <BuildingOffice weight="bold" className="h-7 w-7" />
        </div>
        <h2 className="heading-2 text-slate-900">Sign in to Digo CRM</h2>
        <p className="mt-2 text-xs text-slate-600">
          Company-owned sales pipeline, client de-duplication, and portfolio safeguards.
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-xl space-y-6">
          {/* Primary Action: Google Workspace Sign-In */}
          <div>
            <button
              onClick={handleGoogleSignIn}
              disabled={loading}
              className="w-full flex items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-700 shadow-xs hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 transition-all disabled:opacity-50"
            >
              <GoogleLogo weight="bold" size={20} className="text-red-500" />
              <span>Continue with Google Workspace</span>
            </button>
            <p className="mt-2 text-center text-[11px] text-slate-700">
              Only authorized <span className="font-medium text-slate-700">@digosolution.com</span> accounts or invited addresses can authenticate.
            </p>
          </div>

          <div className="relative flex items-center justify-center">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-slate-200" />
            </div>
            <div className="relative bg-white px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-700">
              Or Explore Demo Personas
            </div>
          </div>

          {/* Instant Persona Switcher for Evaluation */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 mb-2">
              <UserSwitch weight="bold" className="text-blue-600" />
              <span>Instant Persona Login (Role Testing):</span>
            </div>
            {personaList.map((p) => (
              <button
                key={p.id}
                onClick={() => handleSelectDemoPersona(p.id)}
                className="w-full flex items-center justify-between rounded-xl border border-slate-200 p-3 text-left hover:border-blue-500 hover:bg-blue-50/50 transition-all group"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-xs font-bold text-white group-hover:bg-blue-600 transition-colors">
                    {p.name.slice(0, 1)}
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900">{p.name}</div>
                    <div className="text-[11px] text-slate-700">
                      {p.role === UserRole.ADMIN
                        ? 'Company Administrator (MD)'
                        : p.role === UserRole.OPS
                        ? 'Ops & Technical Delivery'
                        : p.role === UserRole.ACCOUNTS
                        ? 'Finance & Accounting (CA)'
                        : 'Sales Representative'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 text-xs font-semibold text-blue-600">
                  <span>Enter</span>
                  <ArrowRight weight="bold" size={12} />
                </div>
              </button>
            ))}
          </div>

          {/* Security Notice */}
          <div className="rounded-xl border border-blue-100 bg-blue-50/50 p-3 text-xs text-blue-900 flex items-start gap-2.5">
            <ShieldCheck weight="fill" className="h-5 w-5 text-blue-600 shrink-0 mt-0.5" />
            <div className="text-[11px] leading-relaxed">
              <strong>Enterprise Data Guard:</strong> All deal updates, client calls, and target metrics are logged to an immutable audit ledger. Offboarding automatically transfers records to active team members.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
