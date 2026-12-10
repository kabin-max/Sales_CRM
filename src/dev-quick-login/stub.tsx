import React from 'react';
import type { Profile } from '@/types/crm';

/**
 * Production alias target. This file contains no test users, passwords, or
 * quick-login UI; Vite points here for `vite build`.
 */
export const isDevQuickLoginAvailable = false;

export const DevQuickLoginPanel: React.FC = () => null;

/** Production no-op: never ship the test-user switcher to real users. */
export const DevUserSwitcher: React.FC<{
  open: boolean;
  onClose: () => void;
  currentEmail?: string;
}> = () => null;

export async function verifyDevTestCredentials(
  _email: string,
  _password: string,
): Promise<{ profile: Profile; devToken: string }> {
  throw new Error('Quick login is unavailable.');
}
