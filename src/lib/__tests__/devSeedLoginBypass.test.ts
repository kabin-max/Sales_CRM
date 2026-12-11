/**
 * With a Supabase directory configured, production Google sign-in must use it,
 * but dev quick-login sessions (seeded users that exist only in the local dev
 * DB) must keep working in dev builds.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpcCalls: string[] = [];

vi.mock('@/lib/supabase', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/supabase')>();
  return {
    ...actual,
    // A directory that knows nobody.
    loginDirectoryClient: {
      rpc: async (_fn: string, args: { p_email: string }) => {
        rpcCalls.push(args.p_email);
        return { data: [], error: null };
      },
    },
  };
});

import { crmService } from '@/lib/crmStore';
import { seedCrmTestState } from './testFixtures';

const SEEDED_EMAIL = 'sita.sharma@digosolution.com';

beforeEach(async () => {
  rpcCalls.length = 0;
  await seedCrmTestState();
});

describe('dev quick-login vs. login directory', () => {
  it('rejects a normal sign-in the directory does not know', async () => {
    await expect(crmService.authenticateGoogleUser(SEEDED_EMAIL)).rejects.toThrow(
      /EMPLOYEE_NOT_REGISTERED/
    );
    expect(rpcCalls).toEqual([SEEDED_EMAIL]);
  });

  it('lets a dev-seed session use the local profile without the directory', async () => {
    const profile = await crmService.authenticateGoogleUser(SEEDED_EMAIL, undefined, undefined, {
      devSeedSession: true,
    });
    expect(profile.email).toBe(SEEDED_EMAIL);
    expect(rpcCalls).toEqual([]);
  });
});
