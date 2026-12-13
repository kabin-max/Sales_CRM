import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHandler, functionSubPath, type HandlerEnv } from '../../../supabase-crm/supabase/functions/_shared/handler.ts';
import { clearIdentityCaches } from '../../../supabase-crm/supabase/functions/_shared/identity.ts';
import { MemoryCustomFieldRepo } from '../../../supabase-crm/supabase/functions/_shared/memoryRepo.ts';
import { handleCustomFieldsDevRequest } from '../../../server/customFieldsDevPlugin';

const P1 = '11111111-1111-4111-8111-111111111111';
const CLIENT_ID = 'crm-client.apps.googleusercontent.com';
const ORIGIN = 'https://crm.example.com';

type Profile = { email: string; department_code: string; org_role: string; status: string };
const PROFILES: Record<string, Profile> = {
  'fin@digosolution.com': { email: 'fin@digosolution.com', department_code: 'finance', org_role: 'employee', status: 'active' },
  'sales@digosolution.com': { email: 'sales@digosolution.com', department_code: 'sales', org_role: 'team_lead', status: 'active' },
  'old@digosolution.com': { email: 'old@digosolution.com', department_code: 'finance', org_role: 'employee', status: 'inactive' },
};
const TOKENS: Record<string, { email: string; aud: string; verified?: boolean }> = {
  'tok-fin': { email: 'fin@digosolution.com', aud: CLIENT_ID },
  'tok-sales': { email: 'sales@digosolution.com', aud: CLIENT_ID },
  'tok-old': { email: 'old@digosolution.com', aud: CLIENT_ID },
  'tok-other-app': { email: 'fin@digosolution.com', aud: 'someone-else' },
  'tok-gmail': { email: 'x@gmail.com', aud: CLIENT_ID },
  'tok-unverified': { email: 'fin@digosolution.com', aud: CLIENT_ID, verified: false },
  'tok-unknown-emp': { email: 'nobody@digosolution.com', aud: CLIENT_ID },
};

const calls: { url: string; method: string }[] = [];

function fakeFetch(partners: string[] | 'fail' = [P1]) {
  return vi.fn(async (input: string, init?: RequestInit) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({ url: input, method });
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (input.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
      const tok = new URL(input).searchParams.get('access_token') ?? '';
      const t = TOKENS[tok];
      if (!t) return json(400, { error: 'invalid_token' });
      return json(200, { email: t.email, email_verified: t.verified === false ? 'false' : 'true', aud: t.aud, azp: t.aud, exp: String(Math.floor(Date.now() / 1000) + 3600) });
    }
    if (input.endsWith('/rest/v1/rpc/lookup_login_profile')) {
      const { p_email } = JSON.parse(String(init?.body ?? '{}'));
      const p = PROFILES[p_email];
      return json(200, p ? [{ id: crypto.randomUUID(), ...p }] : []);
    }
    if (input.includes('/rest/v1/partner_profiles')) {
      if (partners === 'fail') return json(500, {});
      const id = new URL(input).searchParams.get('id')?.replace('eq.', '');
      return json(200, id ? partners.filter((p) => p === id).map((p) => ({ id: p })) : partners.map((p) => ({ id: p })));
    }
    return json(404, {});
  });
}

function env(over: Partial<HandlerEnv> = {}, f = fakeFetch()): HandlerEnv {
  return {
    enabled: true,
    corsAllowedOrigins: [ORIGIN],
    cronSecret: 'cron-secret-123',
    identity: {
      googleClientId: CLIENT_ID,
      allowedDomains: ['digosolution.com'],
      sharedSupabaseUrl: 'https://shared.supabase.co',
      sharedSupabaseAnonKey: 'anon',
      fetch: f,
    },
    partners: { sharedSupabaseUrl: 'https://shared.supabase.co', partnerReadKey: 'read-key', fetch: f },
    ...over,
  };
}

const BASE = 'https://crm.supabase.co/functions/v1/partner-custom-fields';
function req(path: string, init: { method?: string; token?: string; body?: unknown; origin?: string | null; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(init.headers ?? {}) };
  if (init.token) headers['x-google-access-token'] = init.token;
  if (init.origin !== null) headers.origin = init.origin ?? ORIGIN;
  return new Request(`${BASE}${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

describe('edge function handler', () => {
  let repo: MemoryCustomFieldRepo;
  beforeEach(() => {
    repo = new MemoryCustomFieldRepo();
    clearIdentityCaches();
    calls.length = 0;
  });
  afterEach(() => vi.restoreAllMocks());

  const handler = (e = env()) => createHandler(e, { repo: () => repo });

  it('extracts the function sub-path', () => {
    expect(functionSubPath('/functions/v1/partner-custom-fields/fields/abc')).toBe('/fields/abc');
    expect(functionSubPath('/partner-custom-fields')).toBe('/');
  });

  it('kill switch returns 503 for everything', async () => {
    const res = await handler(env({ enabled: false }))(req('/me', { token: 'tok-fin' }));
    expect(res.status).toBe(503);
  });

  it('answers CORS preflight only for allowed origins and refuses other browser origins', async () => {
    const pre = await handler()(req('/me', { method: 'OPTIONS' }));
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    const evil = await handler()(req('/me', { token: 'tok-fin', origin: 'https://evil.example' }));
    expect(evil.status).toBe(403);
    expect(evil.headers.get('access-control-allow-origin')).toBeNull();
  });

  it.each([
    ['missing token', undefined, 401],
    ['invalid token', 'tok-nope', 401],
    ['token for another app', 'tok-other-app', 401],
    ['unverified email', 'tok-unverified', 401],
    ['wrong domain', 'tok-gmail', 403],
    ['not an employee', 'tok-unknown-emp', 403],
    ['deactivated employee', 'tok-old', 403],
  ])('rejects %s', async (_name, token, status) => {
    const res = await handler()(req('/me', { token }));
    expect(res.status).toBe(status);
  });

  it('lets Finance create and read, and hides everything from Sales', async () => {
    const h = handler();
    const created = await h(req('/fields', { method: 'POST', token: 'tok-fin', body: { partner_id: P1, label: 'VAT number', field_type: 'text', value: '601' } }));
    expect(created.status).toBe(201);
    const list = await h(req(`/fields?partner_id=${P1}`, { token: 'tok-fin' }));
    expect(await list.json()).toHaveLength(1);
    const salesList = await h(req(`/fields?partner_id=${P1}`, { token: 'tok-sales' }));
    expect(await salesList.json()).toEqual([]);
    const salesCreate = await h(req('/fields', { method: 'POST', token: 'tok-sales', body: { partner_id: P1, label: 'X', field_type: 'text' } }));
    expect(salesCreate.status).toBe(403);
  });

  it('ignores spoofed actor headers', async () => {
    const res = await handler()(
      req('/fields', {
        method: 'POST',
        token: 'tok-sales',
        headers: { 'x-digo-actor-email': 'fin@digosolution.com', 'x-digo-actor-department': 'finance' },
        body: { partner_id: P1, label: 'X', field_type: 'text' },
      }),
    );
    expect(res.status).toBe(403);
  });

  it('rejects partners that do not exist in the CMS', async () => {
    const res = await handler()(
      req('/fields', { method: 'POST', token: 'tok-fin', body: { partner_id: '33333333-3333-4333-8333-333333333333', label: 'X', field_type: 'text' } }),
    );
    expect(res.status).toBe(404);
  });

  it('only ever reads the shared project (GET partner_profiles + the existing login RPC)', async () => {
    const h = handler();
    await h(req('/fields', { method: 'POST', token: 'tok-fin', body: { partner_id: P1, label: 'VAT', field_type: 'text' } }));
    await h(req('/internal/reconcile-orphans', { method: 'POST', origin: null, headers: { 'x-cron-secret': 'cron-secret-123' } }));
    const shared = calls.filter((c) => c.url.startsWith('https://shared.supabase.co'));
    expect(shared.length).toBeGreaterThan(0);
    for (const c of shared) {
      const isLoginRpc = c.url.endsWith('/rest/v1/rpc/lookup_login_profile') && c.method === 'POST';
      expect(isLoginRpc || (c.method === 'GET' && c.url.includes('/rest/v1/partner_profiles'))).toBe(true);
    }
  });

  it('protects internal jobs with the cron secret and aborts reconcile when partners cannot be read', async () => {
    const noSecret = await handler()(req('/internal/purge', { method: 'POST', origin: null }));
    expect(noSecret.status).toBe(401);
    const wrong = await handler()(req('/internal/purge', { method: 'POST', origin: null, headers: { 'x-cron-secret': 'nope' } }));
    expect(wrong.status).toBe(401);
    const ok = await handler()(req('/internal/purge', { method: 'POST', origin: null, headers: { 'x-cron-secret': 'cron-secret-123' } }));
    expect(await ok.json()).toEqual({ purged: 0 });
    const f = fakeFetch('fail');
    const failing = await handler(env({}, f))(req('/internal/reconcile-orphans', { method: 'POST', origin: null, headers: { 'x-cron-secret': 'cron-secret-123' } }));
    expect((await failing.json()).aborted).toBe(true);
    const unconfigured = await handler(env({ partners: { sharedSupabaseUrl: 'https://shared.supabase.co', partnerReadKey: null } }))(
      req('/internal/reconcile-orphans', { method: 'POST', origin: null, headers: { 'x-cron-secret': 'cron-secret-123' } }),
    );
    expect((await unconfigured.json()).aborted).toBe(true);
  });

  it('never leaks internal errors', async () => {
    const broken = createHandler(env(), {
      repo: () => ({
        loadBundles: async () => {
          throw new Error('connection string postgres://secret');
        },
        listAudit: async () => [],
        countRecentAudit: async () => 0,
        commit: async () => undefined,
      }),
    });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await broken(req(`/fields?partner_id=${P1}`, { token: 'tok-fin' }));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('secret');
    spy.mockRestore();
  });
});

describe('dev middleware', () => {
  it('uses the dev actor resolver and rejects unauthenticated callers', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-'));
    const cfg = {
      storePath: path.join(dir, 'store.json'),
      devPort: 5173,
      partnerExists: async () => true,
      rejectCrossOrigin: () => false,
      readJsonBody: async () => ({}),
      sendJson: () => undefined,
      resolveActor: async (auth: string, dev: string) => {
        if (dev === 'dev-fin') return { id: 'f1', email: 'fin@digosolution.com', fullName: 'Fin', departmentCode: 'finance', orgRole: 'employee' as const, status: 'active' };
        throw new Error('UNAUTHORIZED: Authorization: Bearer <google_token> is required.');
      },
    };
    const anon = await handleCustomFieldsDevRequest(cfg, { method: 'GET', url: '/me', headers: {} }, null);
    expect(anon.status).toBe(401);
    const created = await handleCustomFieldsDevRequest(
      cfg,
      { method: 'POST', url: '/fields', headers: { 'x-digo-dev-token': 'dev-fin' } },
      { partner_id: P1, label: 'VAT', field_type: 'text', value: '1' },
    );
    expect(created.status).toBe(201);
    expect(JSON.parse(fs.readFileSync(cfg.storePath, 'utf8')).fields).toHaveLength(1);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
