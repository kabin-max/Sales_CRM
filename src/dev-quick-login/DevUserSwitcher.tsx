import React, { useEffect, useMemo, useState } from 'react';
import { Check, CircleNotch, Flask, X } from '@phosphor-icons/react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { departmentHomePath } from '@/lib/rbac';
import { DEV_TEST_DEPARTMENTS, DEV_TEST_USERS } from '@/lib/devTestUsers';

export interface DevUserSwitcherProps {
  open: boolean;
  onClose: () => void;
  currentEmail?: string;
  /** Shared dev password, supplied by the dev-only entry module. */
  devPassword: string;
}

/**
 * DEV ONLY. Rendered through the `@dev-quick-login` alias, which Vite swaps
 * for a no-op stub in production builds. Lets developers switch between the
 * seeded test users from the Header actions menu without logging out.
 */
export const DevUserSwitcher: React.FC<DevUserSwitcherProps> = ({
  open,
  onClose,
  currentEmail,
  devPassword,
}) => {
  const navigate = useNavigate();
  const { signInWithDevTestUser } = useAuth();
  const [busyEmail, setBusyEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const groups = useMemo(
    () =>
      DEV_TEST_DEPARTMENTS.map((department) => ({
        ...department,
        users: DEV_TEST_USERS.filter((user) => user.departmentCode === department.code),
      })),
    []
  );

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyEmail) onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, busyEmail, onClose]);

  if (!open) return null;

  const switchTo = async (email: string) => {
    try {
      setBusyEmail(email);
      setError(null);
      const profile = await signInWithDevTestUser(email, devPassword);
      onClose();
      navigate(departmentHomePath(profile.department_code ?? profile.role), {
        replace: true,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to switch test user.');
    } finally {
      setBusyEmail(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-slate-900/40 p-4 pt-20"
      role="dialog"
      aria-modal="true"
      aria-label="Switch development test user"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busyEmail) onClose();
      }}
    >
      <div className="w-full max-w-md overflow-hidden rounded-xl border border-indigo-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-2 border-b border-indigo-100 bg-indigo-50/70 px-4 py-3">
          <div>
            <p className="flex items-center gap-1.5 text-sm font-semibold text-indigo-900">
              <Flask weight="duotone" size={15} />
              Switch test user (dev only)
            </p>
            <p className="mt-0.5 text-[11px] text-indigo-700">
              Shared password:{' '}
              <span className="font-mono font-semibold">{devPassword}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(busyEmail)}
            aria-label="Close test user switcher"
            className="rounded-lg p-1 text-slate-400 hover:bg-white hover:text-slate-700 disabled:opacity-50"
          >
            <X size={15} />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mx-4 mt-3 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-700"
          >
            {error}
          </div>
        )}

        <div className="max-h-[60vh] space-y-3 overflow-y-auto p-4">
          {groups.map((group) => (
            <div key={group.code}>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                {group.name}
              </p>
              <div className="space-y-1">
                {group.users.map((user) => {
                  const busy = busyEmail === user.email;
                  const active = currentEmail?.trim().toLowerCase() === user.email;
                  return (
                    <button
                      key={user.email}
                      type="button"
                      disabled={Boolean(busyEmail)}
                      onClick={() => void switchTo(user.email)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50 disabled:opacity-60"
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5">
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 font-mono text-[10px] font-bold text-slate-700">
                            {user.letter}
                          </span>
                          <span className="truncate text-[11px] font-medium text-slate-800">
                            {user.fullName}
                          </span>
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                              user.orgRole === 'admin'
                                ? 'bg-rose-100 text-rose-800'
                                : user.orgRole === 'team_lead'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {user.orgRole === 'admin' ? 'Admin' : user.orgRole === 'team_lead' ? 'Team Lead' : 'Employee'}
                          </span>
                        </span>
                        <span className="mt-0.5 block truncate pl-6 font-mono text-[10px] text-slate-500">
                          {user.email}
                        </span>
                      </span>
                      {busy ? (
                        <CircleNotch
                          aria-hidden="true"
                          size={14}
                          className="shrink-0 animate-spin text-indigo-600"
                        />
                      ) : active ? (
                        <Check
                          aria-hidden="true"
                          weight="bold"
                          size={14}
                          className="shrink-0 text-emerald-600"
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};