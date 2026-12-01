import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { GoogleLogo, ArrowRight } from '@phosphor-icons/react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { departmentDisplayName } from '../lib/rbac';

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const { signInWithGoogle, impersonatePersona, personaList } = useAuth();
  const { showToast } = useToast();
  const [loading, setLoading] = useState(false);

  React.useEffect(() => {
    navigate('/', { replace: true });
  }, [navigate]);

  const handleGoogleSignIn = async () => {
    try {
      setLoading(true);
      await signInWithGoogle();
      navigate('/');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Google authentication failed';
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleSelectDemoPersona = (personaId: string) => {
    impersonatePersona(personaId);
    showToast('Workspace updated.', 'info');
    navigate('/');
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
          <p className="mt-1 text-xs text-slate-500">Use your invited Google account</p>
        </div>

        <div className="crm-card p-6 space-y-5">
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={loading}
            className="crm-btn-secondary w-full h-10 text-sm font-medium"
          >
            <GoogleLogo aria-hidden="true" weight="bold" size={18} className="text-red-500" />
            <span>Continue with Google</span>
          </button>

          <div className="relative flex items-center justify-center">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-slate-200" />
            </div>
            <span className="relative bg-white px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              View As
            </span>
          </div>

          <div className="space-y-1.5">
            {personaList.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleSelectDemoPersona(p.id)}
                className="flex w-full items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-left hover:border-blue-400 hover:bg-slate-50 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 truncate">{p.name}</div>
                  <div className="text-[11px] text-slate-500">{departmentDisplayName(p.role)}</div>
                </div>
                <ArrowRight aria-hidden="true" weight="bold" size={12} className="text-slate-400 shrink-0" />
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
