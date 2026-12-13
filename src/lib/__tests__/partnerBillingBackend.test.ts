/**
 * Partner billing — backend enforcement at the HTTP edge (production Edge
 * Function handler and the dev middleware), plus guards proving the CRM cannot
 * write Digo CMS billing data or email partners. Synthetic data only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBillingHandler, type BillingHandlerEnv } from '../../../supabase-crm/supabase/functions/_shared/billing/handler.ts';
import { MemoryBillingRepo } from '../../../supabase-crm/supabase/functions/_shared/billing/memoryRepo.ts';
import { clearIdentityCaches } from '../../../supabase-crm/supabase/functions/_shared/identity.ts';
import { handlePartnerBillingDevRequest, type PartnerBillingDevPluginConfig } from '../../../server/partnerBillingDevPlugin';
import { BLOCKED_CMS_FUNCTIONS, CMS_READ_ONLY_TABLES, checkFunctionAllowed, filterRowsForActor, type BridgeActorContext } from '../../../server/cmsBridge';
import { cmsService } from '@/lib/cmsService';

const P1 = '11111111-1111-4111-8111-111111111111';
const CLIENT_ID = 'crm-client.apps.googleusercontent.com';
const ORIGIN = 'https://crm.example.com';

type Profile = { email: string; department_code: string; org_role: string; status: string };
const PROFILES: Record<string, Profile> = {
  'fin@digosolution.com': { email: 'fin@digosolution.com', department_code: 'finance', org_role: 'employee', status: 'active' },
  'lead@digosolution.com': { email: 'lead@digosolution.com', department_code: 'finance', org_role: 'team_lead', status: 'active' },
  'sales@digosolution.com': { email: 'sales@digosolution.com', department_code: 'sales', org_role: 'team_lead', status: 'active' },
  'old@digosolution.com': { email: 'old@digosolution.com', department_code: 'finance', org_role: 'employee', status: 'inactive' },
};
const TOKEN_EMAIL: Record<string, string> = {
  'tok-fin': 'fin@digosolution.com',
  'tok-lead': 'lead@digosolution.com',
  'tok-sales': 'sales@digosolution.com',
  'tok-old': 'old@digosolution.com',
};

const calls: { url: string; method: string }[] = [];

function fakeFetch() {
  return vi.fn(async (input: string, init?: RequestInit) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({ url: input, method });
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (input.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
      const email = TOKEN_EMAIL[new URL(input).searchParams.get('access_token') ?? ''];
      if (!email) return json(400, { error: 'invalid_token' });
      return json(200, { email, email_verified: 'true', aud: CLIENT_ID, azp: CLIENT_ID, exp: String(Math.floor(Date.now() / 1000) + 3600) });
    }
    if (input.endsWith('/rest/v1/rpc/lookup_login_profile')) {
      const { p_email } = JSON.parse(String(init?.body ?? '{}'));
      const p = PROFILES[p_email];
      return json(200, p ? [{ id: crypto.randomUUID(), ...p }] : []);
    }
    if (input.includes('/rest/v1/partner_profiles')) {
      const id = new URL(input).searchParams.get('id')?.replace('eq.', '');
      return json(200, id === P1 ? [{ id: P1, company_name: 'Test Partner Pvt Ltd', email: 'billing@test-partner.invalid' }] : []);
    }
    return json(404, {});
  });
}

function env(over: Partial<BillingHandlerEnv> = {}): BillingHandlerEnv {
  const f = fakeFetch();
  return {
    enabled: true,
    corsAllowedOrigins: [ORIGIN],
    identity: {
      googleClientId: CLIENT_ID,
      allowedDomains: ['digosolution.com'],
      sharedSupabaseUrl: 'https://shared.supabase.co',
      sharedSupabaseAnonKey: 'anon',
      fetch: f,
    },
    partners: { sharedSupabaseUrl: 'https://shared.supabase.co', partnerReadKey: 'read-key', fetch: f },
    portal: { enabled: false, sharedSupabaseUrl: 'https://shared.supabase.co', writeKey: null },
    ...over,
  };
}

const BASE = 'https://crm-project.supabase.co/functions/v1/partner-billing';
let keyN = 0;

function req(method: string, sub: string, token: string | null, body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`${BASE}${sub}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { 'x-google-access-token': token } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const newBill = (over: Record<string, unknown> = {}) => ({
  source: 'manual',
  partner_id: P1,
  partner: { company_name: 'Spoofed Name', email: 'spoof@x.invalid' },
  idempotency_key: `handler-key-${++keyN}`,
  service_description: 'Managed cloud hosting',
  billing_type: 'monthly',
  quantity: 2,
  unit_price: 1000,
  discount_type: 'percentage',
  discount_rate: 10,
  ...over,
});

describe('partner-billing Edge Function handler', () => {
  let repo: MemoryBillingRepo;
  let handler: (r: Request) => Promise<Response>;

  beforeEach(() => {
    clearIdentityCaches();
    calls.length = 0;
    repo = new MemoryBillingRepo();
    handler = createBillingHandler(env(), { repo: () => repo, now: () => new Date('2026-12-11T06:00:00Z') });
  });

  it('requires a valid Google sign-in', async () => {
    expect((await handler(req('GET', '/bills', null))).status).toBe(401);
    expect((await handler(req('GET', '/bills', 'tok-forged'))).status).toBe(401);
  });

  it('refuses other departments and deactivated accounts', async () => {
    expect((await handler(req('POST', '/bills', 'tok-sales', newBill()))).status).toBe(403);
    expect((await handler(req('GET', '/bills', 'tok-sales'))).status).toBe(403);
    expect((await handler(req('GET', '/bills', 'tok-old'))).status).toBe(403);
    expect(repo.snapshot().bills).toHaveLength(0);
  });

  it('ignores identity headers a browser could forge', async () => {
    const res = await handler(req('POST', '/bills', 'tok-sales', newBill(), { 'x-digo-dev-token': 'admin', 'x-user-role': 'admin', 'x-department': 'finance' }));
    expect(res.status).toBe(403);
  });

  it('lets a finance employee create a bill, using the partner name read from the shared project', async () => {
    const res = await handler(req('POST', '/bills', 'tok-fin', newBill()));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ bill_number: 'DPB-2083-84-0001', total: 2034, partner_snapshot: { company_name: 'Test Partner Pvt Ltd' } });
    // The partner check is a GET; nothing is written to the shared project.
    const shared = calls.filter((c) => c.url.startsWith('https://shared.supabase.co') && !c.url.endsWith('/rpc/lookup_login_profile'));
    expect(shared.length).toBeGreaterThan(0);
    expect(shared.every((c) => c.method === 'GET')).toBe(true);
  });

  it('does not let a finance employee change a status, but lets a team lead', async () => {
    const created = await (await handler(req('POST', '/bills', 'tok-fin', newBill()))).json();
    expect((await handler(req('POST', `/bills/${created.id}/status`, 'tok-fin', { payment_status: 'paid', expected_version: 1 }))).status).toBe(403);
    const res = await handler(req('POST', `/bills/${created.id}/status`, 'tok-lead', { payment_status: 'paid', expected_version: 1 }));
    expect(res.status).toBe(200);
    expect((await res.json()).payment_status).toBe('paid');
  });

  it('refuses unknown browser origins and can be switched off', async () => {
    expect((await handler(req('GET', '/bills', 'tok-fin', undefined, { origin: 'https://evil.example' }))).status).toBe(403);
    const off = createBillingHandler(env({ enabled: false }), { repo: () => repo });
    expect((await off(req('GET', '/bills', 'tok-fin'))).status).toBe(503);
  });
});

describe('partner billing dev middleware', () => {
  const store = path.join(process.cwd(), 'node_modules', '.tmp-test-partner-bills.json');
  const actors: Record<string, BridgeActorContext> = {
    fin: { id: 'u1', email: 'fin@digosolution.com', fullName: 'Fin', departmentCode: 'finance', orgRole: 'employee', status: 'active' },
    sales: { id: 'u2', email: 'sales@digosolution.com', fullName: 'Sales', departmentCode: 'sales', orgRole: 'team_lead', status: 'active' },
  };
  const cfg: PartnerBillingDevPluginConfig = {
    storePath: store,
    devPort: 5173,
    timeZone: 'Asia/Kathmandu',
    resolveActor: async (_auth, devToken) => {
      const a = actors[devToken];
      if (!a) throw new Error('UNAUTHORIZED: Sign in again.');
      return a;
    },
    getPartner: async () => undefined,
    portal: null,
    rejectCrossOrigin: () => false,
    readJsonBody: async () => ({}),
    sendJson: () => undefined,
  };
  const call = (method: string, url: string, devToken: string, body?: unknown, extra: Record<string, string> = {}) =>
    handlePartnerBillingDevRequest(cfg, { method, url, headers: { 'x-digo-dev-token': devToken, ...extra } }, body ?? null);

  beforeEach(() => fs.rmSync(store, { force: true }));
  afterEach(() => fs.rmSync(store, { force: true }));

  it('applies the same rules as production and stores bills in its own file', async () => {
    expect((await call('POST', '/bills', 'sales', newBill(), { 'x-user-role': 'admin' })).status).toBe(403);
    const created = await call('POST', '/bills', 'fin', newBill());
    expect(created.status).toBe(201);
    expect(JSON.parse(fs.readFileSync(store, 'utf8')).bills).toHaveLength(1);
    expect((await call('GET', '/bills', 'nobody')).status).toBe(401);
  });

  it('keeps numbers gap-free when requests arrive at the same time', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => call('POST', '/bills', 'fin', newBill({ service_description: `Item ${i}` }))));
    expect(results.every((r) => r.status === 201)).toBe(true);
    const numbers = results.map((r) => (r.body as { bill_number: string }).bill_number).sort();
    expect(numbers).toEqual(Array.from({ length: 10 }, (_, i) => `DPB-2083-84-${String(i + 1).padStart(4, '0')}`));
  });

  it('refuses to overwrite a corrupt store (numbering would restart)', async () => {
    fs.writeFileSync(store, '{not json', 'utf8');
    const res = await call('POST', '/bills', 'fin', newBill());
    expect(res.status).toBe(500);
    expect(fs.readFileSync(store, 'utf8')).toBe('{not json');
  });
});

describe('the CRM cannot write Digo CMS billing data or email partners', () => {
  const admin: BridgeActorContext = { id: 'a', email: 'admin@digosolution.com', fullName: 'A', departmentCode: 'admin', orgRole: 'admin', status: 'active' };
  const lead: BridgeActorContext = { ...admin, departmentCode: 'finance', orgRole: 'team_lead' };

  it('the dev bridge treats partner_billing as read-only and blocks send-billing-email for every role', () => {
    expect(CMS_READ_ONLY_TABLES.has('partner_billing')).toBe(true);
    expect(BLOCKED_CMS_FUNCTIONS.has('send-billing-email')).toBe(true);
    expect(checkFunctionAllowed('send-billing-email', admin)).toBe(false);
    expect(checkFunctionAllowed('send-billing-email', lead)).toBe(false);
  });

  it('the bridge mutate handler checks the read-only list before any write', () => {
    const src = fs.readFileSync(path.join(process.cwd(), 'vite.config.ts'), 'utf8');
    const mutate = src.slice(src.indexOf("if (action === 'mutate')"));
    const guard = mutate.indexOf('CMS_READ_ONLY_TABLES.has(table)');
    const firstWrite = mutate.search(/adminClient\s*\.from\(/);
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeLessThan(firstWrite);
  });

  it('the old cmsService billing writers refuse to run', async () => {
    await expect(cmsService.savePartnerBill('p', {} as never)).rejects.toThrow(/read-only/);
    await expect(cmsService.updatePartnerBillStatus('p', 'b', 'paid')).rejects.toThrow(/read-only/);
    await expect(cmsService.attachPartnerBillFile({ partnerId: 'p', billId: 'b', uploadType: 'invoice', fileOrBlob: new Blob(), filename: 'x.pdf' })).rejects.toThrow(/read-only/);
    await expect(cmsService.syncCleanedAwsInvoiceToPartner({} as never)).rejects.toThrow(/read-only/);
    await expect(cmsService.saveUnpaidFollowupDays(9)).rejects.toThrow(/read-only/);
    expect(await cmsService.triggerBillingEmail('p', 'invoice_generated', '')).toBe(false);
  });

  it('no CRM code outside the disabled methods writes partner_billing or calls send-billing-email', () => {
    const root = process.cwd();
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (!['node_modules', '__tests__', 'dist'].includes(e.name)) walk(p);
        } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(e.name)) files.push(p);
      }
    };
    walk(path.join(root, 'src'));
    walk(path.join(root, 'server'));
    walk(path.join(root, 'supabase-crm'));
    const offenders: string[] = [];
    for (const f of files) {
      const rel = path.relative(root, f).replace(/\\/g, '/');
      const src = fs.readFileSync(f, 'utf8');
      const writesTable =
        /from\(\s*['"]partner_billing['"]\s*\)\s*\.(insert|update|upsert|delete)/.test(src) ||
        /table:\s*['"]partner_billing['"][\s\S]{0,200}?op:\s*['"](insert|update|upsert|delete)/.test(src) ||
        /op:\s*[^,]+,\s*table:\s*['"]partner_billing['"]/.test(src);
      const emails = /invoke(Function)?\(\s*['"]send-billing-email['"]/.test(src) || /bridgeInvokeFunction\(\s*['"]send-billing-email['"]/.test(src);
      if (writesTable || emails) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });

  it('the shared billing backend never names a Digo CMS table other than reading partner_profiles', () => {
    const dir = path.join(process.cwd(), 'supabase-crm', 'supabase', 'functions');
    const files = ['_shared/billing', 'partner-billing'].flatMap((d) =>
      fs.readdirSync(path.join(dir, d)).map((f) => path.join(dir, d, f)),
    );
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/public\.partner_billing|['"]partner_billing['"]/);
      expect(src, f).not.toMatch(/send-billing-email/);
    }
  });
});

describe('partner data is read from the shared (old) Supabase project', () => {
  const finEmployee: BridgeActorContext = { id: 'k', email: 'kriti@digosolution.com', fullName: 'K', departmentCode: 'finance', orgRole: 'employee', status: 'active' };
  const salesEmployee: BridgeActorContext = { ...finEmployee, departmentCode: 'sales' };
  const rows = [{ id: 'p1', company_name: 'A' }, { id: 'p2', company_name: 'B' }];

  it('gives finance employees every partner and every Digo CMS bill through the dev bridge', () => {
    expect(filterRowsForActor('partner_profiles', rows, finEmployee)).toHaveLength(2);
    expect(filterRowsForActor('partner_billing', rows, finEmployee)).toHaveLength(2);
    expect(filterRowsForActor('partner_profiles', rows, salesEmployee)).toHaveLength(0);
  });
});
