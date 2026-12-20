import { describe, expect, it, vi } from 'vitest';
import { resolveMarketingRequest } from '../../../supabase/functions/_shared/marketing/identity.ts';
import { resolveHrRequest } from '../../../supabase/functions/_shared/hrms/identity.ts';

const LIST = 'sales@digosolution.com, marketing@digosolution.com';

function server(email: string, dept: string, tokenOk = true) {
  return vi.fn(async (url: string) => {
    if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ email }), { status: tokenOk ? 200 : 401 });
    if (url.endsWith('/lookup_login_profile')) {
      return new Response(JSON.stringify([{ id: `id-${email}`, email, status: 'active', department_code: dept, org_role: 'team_lead' }]));
    }
    throw new Error(`unexpected ${url}`);
  });
}
const req = (headers: Record<string, string> = { authorization: 'Bearer jwt' }) => new Request('https://x.test/', { headers });
const cfg = (fetch: ReturnType<typeof server>, testLoginEmails?: string) => ({
  googleClientId: 'cid', allowedDomains: ['digosolution.com'], fetch, testLoginEmails,
  supabaseUrl: 'https://p.test', supabaseAnonKey: 'anon', sharedSupabaseUrl: 'https://p.test', sharedSupabaseAnonKey: 'anon',
});

describe('test accounts on the Edge Functions', () => {
  it('accepts a listed account with its own department and role', async () => {
    expect(await resolveMarketingRequest(req(), cfg(server('marketing@digosolution.com', 'marketing'), LIST))).toMatchObject({ departmentCode: 'marketing', orgRole: 'team_lead' });
    expect(await resolveHrRequest(req(), cfg(server('sales@digosolution.com', 'sales'), LIST))).toMatchObject({ department_code: 'sales', org_role: 'team_lead' });
  });

  it.each([
    ['the secret is not set', 'marketing@digosolution.com', true, undefined],
    ['the account is not listed', 'kabin@digosolution.com', true, LIST],
    ['Supabase rejects the session', 'marketing@digosolution.com', false, LIST],
  ])('refuses when %s', async (_why, email, ok, list) => {
    await expect(resolveMarketingRequest(req(), cfg(server(email, 'marketing', ok), list))).rejects.toMatchObject({ status: 401 });
    await expect(resolveHrRequest(req(), cfg(server(email, 'hr', ok), list))).rejects.toMatchObject({ status: 401 });
  });

  it('refuses a request without any sign-in', async () => {
    await expect(resolveMarketingRequest(req({}), cfg(server('marketing@digosolution.com', 'marketing'), LIST))).rejects.toMatchObject({ status: 401 });
  });
});
