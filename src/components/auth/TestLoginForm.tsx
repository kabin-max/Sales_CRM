import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';

/** Test-site sign-in. Rendered only when VITE_ENABLE_TEST_LOGIN === 'true'. */
export const TestLoginForm: React.FC = () => {
  const { signInWithTestPassword } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await signInWithTestPassword(email, password);
      // LoginPage redirects once the user is set.
    } catch {
      // authError in AuthContext shows the reason.
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-2 border-t border-slate-200 pt-4">
      <p className="text-xs font-semibold text-slate-700">Test accounts</p>
      <input
        type="email"
        required
        aria-label="Test account email"
        placeholder="sales@digosolution.com"
        autoComplete="username"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        className="crm-input h-9 w-full text-sm"
      />
      <input
        type="password"
        required
        aria-label="Password"
        placeholder="Password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        className="crm-input h-9 w-full text-sm"
      />
      <button type="submit" disabled={busy} className="crm-btn-primary h-9 w-full text-sm">
        {busy ? 'Signing in...' : 'Sign in'}
      </button>
    </form>
  );
};
