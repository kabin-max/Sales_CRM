import React, { useMemo, useState } from 'react';
import { ArrowRight, CircleNotch, Flask } from '@phosphor-icons/react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { departmentHomePath } from '../../lib/rbac';
import { DEV_TEST_DEPARTMENTS, DEV_TEST_USERS } from '../../lib/devTestUsers';

export interface DevQuickLoginPanelProps {
  /** Shared dev password, supplied by the dev-only module (never production). */
  devPassword: string;
}

export const DevQuickLoginPanel: React.FC<DevQuickLoginPanelProps> = ({ devPassword }) => {
  const navigate = useNavigate();
  const { signInWithDevTestUser, authError } = useAuth();
  const [email, setEmail] = useState('a@digosolution.com');
  const [password, setPassword] = useState(devPassword);
  const [busyEmail, setBusyEmail] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const groups = useMemo(
    () =>
      DEV_TEST_DEPARTMENTS.map((department) => ({
        ...department,
        users: DEV_TEST_USERS.filter((user) => user.departmentCode === department.code),
      })),
    []
  );

  const signIn = async (targetEmail: string, targetPassword: string) => {
    try {
      setBusyEmail(targetEmail);
      setLocalError(null);
      const profile = await signInWithDevTestUser(targetEmail, targetPassword);
      navigate(departmentHomePath(profile.department_code ?? profile.role), { replace: true });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Quick login failed.');
    } finally {
      setBusyEmail(null);
    }
  };

  return (
    <section className="space-y-3 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/60 p-3.5">
      <div>
        <p className="flex items-center gap-1.5 text-xs font-semibold text-indigo-900">
          <Flask weight="duotone" size={14} />
          Development quick login
        </p>
        <p className="mt-0.5 text-[10px] text-indigo-700">
          Click a seeded test user, or use email + password. Password:{' '}
          <span className="font-mono font-semibold">{devPassword}</span>
        </p>
      </div>

      {(localError || authError) && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] text-rose-700">
          {localError || authError}
        </div>
      )}

      <div className="max-h-56 space-y-2.5 overflow-y-auto pr-1">
        {groups.map((group) => (
          <div key={group.code}>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              {group.name}
            </p>
            <div className="space-y-1">
              {group.users.map((user) => {
                const busy = busyEmail === user.email;
                return (
                  <button
                    key={user.email}
                    type="button"
                    disabled={Boolean(busyEmail)}
                    onClick={() => void signIn(user.email, devPassword)}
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
                      <CircleNotch aria-hidden="true" size={14} className="shrink-0 animate-spin text-indigo-600" />
                    ) : (
                      <ArrowRight aria-hidden="true" size={13} className="shrink-0 text-slate-400" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void signIn(email.trim().toLowerCase(), password);
        }}
        className="space-y-2 rounded-lg border border-indigo-100 bg-white p-2.5"
      >
        <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
          Email + password
        </p>
        <input
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="a@digosolution.com"
          className="crm-input h-8 w-full font-mono text-[11px]"
          autoComplete="off"
        />
        <div className="flex gap-1.5">
          <input
            type="text"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Password"
            className="crm-input h-8 min-w-0 flex-1 font-mono text-[11px]"
            autoComplete="off"
          />
          <button
            type="submit"
            disabled={Boolean(busyEmail)}
            className="crm-btn-primary h-8 shrink-0 px-3 text-[11px]"
          >
            Sign in
          </button>
        </div>
      </form>
    </section>
  );
};
