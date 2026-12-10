/**
 * src/dev-quick-login/index.tsx
 *
 * Dev quick-login module. Available only when VITE_DEV_QUICK_LOGIN === 'true'.
 * Authentication is done server-side via POST /__dev_login; this module
 * surfaces the result (a signed dev session token) to AuthContext.
 */

import React from 'react';
import type { Profile } from '@/types/crm';
import { DevQuickLoginPanel as DevQuickLoginPanelBase } from '@/components/auth/DevQuickLoginPanel';
import { DevUserSwitcher as DevUserSwitcherBase } from './DevUserSwitcher';

export const isDevQuickLoginAvailable = import.meta.env.VITE_DEV_QUICK_LOGIN === 'true';

/**
 * Shared development password. Lives only in this dev-only module, which Vite
 * replaces with `stub.tsx` in production builds. It must never be re-exported
 * from `src/lib/devTestUsers.ts` (the server verifies PBKDF2 hashes via
 * POST /__dev_login; the client never needs to ship this constant in shared
 * modules).
 */
export const DEV_TEST_PASSWORD = 'DevTest!2026';

export const DevQuickLoginPanel: React.FC = () => (
  <DevQuickLoginPanelBase devPassword={DEV_TEST_PASSWORD} />
);

/** Header actions-menu entry: switch seeded test users without logging out. */
export const DevUserSwitcher: React.FC<{
  open: boolean;
  onClose: () => void;
  currentEmail?: string;
}> = (props) => <DevUserSwitcherBase {...props} devPassword={DEV_TEST_PASSWORD} />;

/**
 * Verify dev credentials server-side and return a profile.
 * AuthContext calls this during signInWithDevTestUser.
 * Returns a tuple of [profile, devSessionToken].
 */
export async function verifyDevTestCredentials(
  email: string,
  password: string,
): Promise<{ profile: Profile; devToken: string }> {
  if (!isDevQuickLoginAvailable) {
    throw new Error('Quick login is unavailable.');
  }
  const { requestDevSessionToken, findDevProfile } = await import('@/lib/devTestAuth');
  const { token } = await requestDevSessionToken(email, password);
  const profile = findDevProfile(email);
  return { profile, devToken: token };
}
