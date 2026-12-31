import { describe, expect, it, vi } from 'vitest';
import { createCrmSessionHandler, type CrmSessionDeps } from '../../../supabase/functions/_shared/crmSession';
import { HrError, type Actor } from '../../../supabase/functions/_shared/hrms/types';

const ORIGIN = 'https://crm.digosolution.com';
const actor = { profile_id: 'p1', email: 'rep@digosolution.com', status: 'active' } as Actor;
const setup = (over: Partial<CrmSessionDeps> = {}) => {
  const deps = {
    allowedOrigins: [ORIGIN],
    verifyEmail: vi.fn(async () => actor.email),
    lookup: vi.fn(async () => actor),
    createCode: vi.fn(async () => ({ userId: 'p1', tokenHash: 'code' })),
    ...over,
  };
  const call = (origin = ORIGIN, method = 'POST') =>
    createCrmSessionHandler(deps)(new Request('https://x/crm-session', { method, headers: { origin, 'x-google-access-token': 't' } }));
  return { deps, call };
};

describe('crm-session', () => {
  it('returns a one-time code for a verified active employee', async () => {
    const res = await setup().call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ tokenHash: 'code' });
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('creates no code when Google or the directory refuses the person', async () => {
    const refuse = async () => {
      throw new HrError(403, 'ACCOUNT_DEACTIVATED', 'Your CRM account is deactivated.');
    };
    for (const over of [{ verifyEmail: refuse }, { lookup: refuse }]) {
      const { deps, call } = setup(over);
      expect((await call()).status).toBe(403);
      expect(deps.createCode).not.toHaveBeenCalled();
    }
  });

  it('refuses a code that would sign in someone other than the checked employee', async () => {
    const res = await setup({ createCode: async () => ({ userId: 'someone-else', tokenHash: 'code' }) }).call();
    expect(res.status).toBe(409);
    expect(await res.text()).not.toContain('"code"');
  });

  it('refuses other sites and does not leak internal errors', async () => {
    const { deps, call } = setup();
    expect((await call('https://evil.example')).status).toBe(403);
    expect(deps.verifyEmail).not.toHaveBeenCalled();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await setup({ createCode: async () => { throw new Error('service key xyz'); } }).call();
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('xyz');
    log.mockRestore();
  });
});
