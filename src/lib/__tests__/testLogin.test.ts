import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ signInWithPassword: vi.fn(), signOut: vi.fn() }));
vi.mock('@/lib/supabase', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/supabase')>()),
  loginDirectoryClient: { auth },
}));

import { isTestLoginEmail, isTestLoginEnabled, verifyTestLogin } from '@/lib/testLogin';
import { loadSavedGoogleSession } from '@/lib/googleAuth';

beforeEach(() => {
  vi.resetAllMocks();
  window.localStorage.clear();
});

describe('test-site password login', () => {
  it('is off unless the build enables it', () => {
    expect(isTestLoginEnabled).toBe(false);
  });

  it('accepts only the seeded non-admin addresses', () => {
    expect(isTestLoginEmail(' Sales@digosolution.com ')).toBe(true);
    for (const email of ['p@digosolution.com', 'a@digosolution.com', 'admin@digosolution.com', 'a@example.com', 'aa@digosolution.com']) {
      expect(isTestLoginEmail(email)).toBe(false);
    }
  });

  it('refuses real staff without contacting Supabase', async () => {
    await expect(verifyTestLogin('admin@digosolution.com', 'x')).rejects.toThrow(/Only the seeded/);
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it('saves no session when the password is wrong', async () => {
    auth.signInWithPassword.mockResolvedValue({ data: { user: null }, error: { message: 'Invalid login credentials' } });
    await expect(verifyTestLogin('sales@digosolution.com', 'bad')).rejects.toThrow(/Invalid login/);
    expect(loadSavedGoogleSession('digosolution.com')).toBeNull();
  });

  it('saves a session when the password is right', async () => {
    auth.signInWithPassword.mockResolvedValue({ data: { user: { id: 'u1', user_metadata: {} } }, error: null });
    await verifyTestLogin('sales@digosolution.com', 'good');
    expect(loadSavedGoogleSession('digosolution.com')).toMatchObject({ email: 'sales@digosolution.com', sub: 'test-login:u1' });
  });
});
