import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createLoginDirectoryLookup,
  mapDirectoryProfileRow,
  mergeDirectoryProfile,
} from '@/lib/loginDirectory';
import type { Profile } from '@/types/crm';

function mockClient(result: { data: unknown; error: { message: string } | null }) {
  const calls: Array<{ fn: string; args: unknown }> = [];
  const client = {
    rpc: async (fn: string, args: unknown) => {
      calls.push({ fn, args });
      return result;
    },
  } as unknown as Pick<SupabaseClient, 'rpc'>;
  return { client, calls };
}

function localProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: 'usr-local',
    email: 'sushanaryal@digosolution.com',
    full_name: 'Stale Name',
    role: 'sales',
    department_code: 'sales',
    department_id: 'sales',
    org_role: 'employee',
    status: 'active',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('loginDirectory', () => {
  it('maps a directory row into the canonical profile shape', () => {
    const profile = mapDirectoryProfileRow(
      {
        id: 'a4a0f5de-a1ce-4f44-8516-15979bfe9c24',
        email: 'sushanaryal@digosolution.com',
        full_name: 'Sushan Aryal',
        role: 'support',
        department_code: 'support',
        department_id: 'dept-support-uuid',
        org_role: 'employee',
        status: 'active',
      },
      'sushanaryal@digosolution.com'
    );

    expect(profile.id).toBe('a4a0f5de-a1ce-4f44-8516-15979bfe9c24');
    expect(profile.role).toBe('support');
    expect(profile.department_code).toBe('support');
    expect(profile.department_id).toBe('dept-support-uuid');
    expect(profile.org_role).toBe('employee');
    expect(profile.fullName).toBe('Sushan Aryal');
  });

  it('calls the exact-email RPC and returns null for an unregistered email', async () => {
    const { client, calls } = mockClient({ data: [], error: null });
    const lookup = createLoginDirectoryLookup(client);

    await expect(lookup('nobody@digosolution.com')).resolves.toBeNull();
    expect(calls).toEqual([
      { fn: 'lookup_login_profile', args: { p_email: 'nobody@digosolution.com' } },
    ]);
  });

  it('returns a normalized profile from the RPC row', async () => {
    const { client } = mockClient({
      data: [
        {
          id: 'a4a0f5de-a1ce-4f44-8516-15979bfe9c24',
          email: 'sushanaryal@digosolution.com',
          full_name: 'Sushan Aryal',
          department_code: 'support',
          role: 'support',
          org_role: 'employee',
          status: 'active',
        },
      ],
      error: null,
    });
    const lookup = createLoginDirectoryLookup(client);

    const profile = await lookup('sushanaryal@digosolution.com');
    expect(profile?.email).toBe('sushanaryal@digosolution.com');
    expect(profile?.department_code).toBe('support');
  });

  it('surfaces directory infrastructure failures instead of pretending the user is unregistered', async () => {
    const { client } = mockClient({
      data: null,
      error: { message: 'function public.lookup_login_profile does not exist' },
    });
    const lookup = createLoginDirectoryLookup(client);

    await expect(lookup('sushanaryal@digosolution.com')).rejects.toThrow(
      /AUTH_DIRECTORY_UNAVAILABLE/
    );
  });

  it('returns null without a client (local dev/test mode)', async () => {
    const lookup = createLoginDirectoryLookup(null);
    await expect(lookup('sushanaryal@digosolution.com')).resolves.toBeNull();
  });

  it('lets the directory identity replace a stale local profile with the same email', () => {
    const remote = localProfile({
      id: 'a4a0f5de-a1ce-4f44-8516-15979bfe9c24',
      full_name: 'Sushan Aryal',
      role: 'support',
      department_code: 'support',
      department_id: 'support',
      org_role: 'employee',
      updated_at: '2026-12-06T11:37:54.817Z',
    });
    const stale = localProfile({
      id: 'usr-stale-friend-laptop',
      role: 'sales',
      department_code: 'sales',
      updated_at: '2099-01-01T00:00:00.000Z',
    });

    const merged = mergeDirectoryProfile([stale], remote, (profile) => ({
      ...profile,
      fullName: profile.full_name,
    }));

    expect(merged.profiles).toHaveLength(1);
    expect(merged.profile.id).toBe(remote.id);
    expect(merged.profile.full_name).toBe('Sushan Aryal');
    expect(merged.profile.department_code).toBe('support');
    expect(merged.profiles[0].id).toBe(remote.id);
    expect(merged.profiles[0].department_code).toBe('support');
  });

  it('keeps locally cached optional fields the login RPC does not return', () => {
    const remote = mapDirectoryProfileRow(
      {
        id: 'usr-local',
        email: 'sushanaryal@digosolution.com',
        full_name: 'Sushan Aryal',
        role: 'support',
        department_code: 'support',
        org_role: 'employee',
        status: 'active',
      },
      'sushanaryal@digosolution.com'
    );
    expect('phone' in remote).toBe(false);

    const cached = localProfile({ phone: '+9779800000000', job_title: 'Support Engineer' });
    const merged = mergeDirectoryProfile([cached], remote, (profile) => profile);

    expect(merged.profiles[0].phone).toBe('+9779800000000');
    expect(merged.profile.phone).toBe('+9779800000000');
    expect(merged.profile.job_title).toBe('Support Engineer');
    expect(merged.profile.department_code).toBe('support');
  });
});
