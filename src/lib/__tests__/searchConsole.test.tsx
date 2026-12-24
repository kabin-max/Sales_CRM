import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSearchConsoleHandler,
  readSearchConsoleConfig,
  SearchConsoleService,
} from '../../../supabase/functions/_shared/marketing/searchConsole.ts';
import type { MarketingActor } from '../../../supabase/functions/_shared/marketing/identity.ts';
import { GoogleIndexing } from '@/components/marketing/GoogleIndexing';
import { ToastProvider } from '@/context/ToastContext';
import { cmsService } from '@/lib/cmsService';
import { BlogsPage } from '@/pages/marketing/BlogsPage';
import type { CmsBlogPost } from '@/types/cms';
import { publicPostPath, searchConsoleClient } from '@/lib/marketing/searchConsoleClient';

vi.mock('@/context/AuthContext', () => {
  const profile = { id: 'u1', role: 'marketing', org_role: 'team_lead' };
  return { useAuth: () => ({ user: profile, profile, loading: false }) };
});

const MARKETER: MarketingActor = { id: 'u1', email: 'm@digosolution.com', fullName: 'M', departmentCode: 'marketing', orgRole: 'employee' };
const LINK = 'https://search.google.com/search-console/inspect?resource_id=sc-domain:digosolution.com&id=abc';

async function makeKey() {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const der = Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64');
  const json = JSON.stringify({ client_email: 'crm@x.iam.gserviceaccount.com', private_key: `-----BEGIN PRIVATE KEY-----\n${der.match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n` });
  return { json, publicKey: pair.publicKey };
}

function google(inspect: () => Response) {
  return vi.fn(async (url: string, _init?: RequestInit) =>
    url.includes('oauth2') ? Response.json({ access_token: 'tok', expires_in: 3600 }) : inspect()
  );
}
const indexed = () =>
  Response.json({ inspectionResult: { inspectionResultLink: LINK, indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed', lastCrawlTime: '2026-12-20T00:00:00Z' } } });

describe('search console service', () => {
  it('signs in with the service account and reads the index status', async () => {
    const { json, publicKey } = await makeKey();
    const f = google(indexed);
    // base64 form, as stored in a one-line secret
    const service = new SearchConsoleService({ config: readSearchConsoleConfig((k) => (k === 'GSC_SERVICE_ACCOUNT_JSON' ? btoa(json) : undefined)), fetch: f });
    const result = await service.run(MARKETER, { action: 'inspect', path: '/blog/my-post' });
    expect(result).toEqual({ url: 'https://www.digosolution.com/blog/my-post', indexed: true, detail: 'Submitted and indexed', last_crawled_at: '2026-12-20T00:00:00Z', search_console_url: LINK });

    const jwt = new URLSearchParams(String(f.mock.calls[0][1]!.body)).get('assertion')!;
    const [h, p, sig] = jwt.split('.');
    expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, Buffer.from(sig, 'base64url'), new TextEncoder().encode(`${h}.${p}`))).toBe(true);
    expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toMatchObject({ iss: 'crm@x.iam.gserviceaccount.com', scope: 'https://www.googleapis.com/auth/webmasters.readonly' });
    expect(JSON.parse(String(f.mock.calls[1][1]!.body))).toEqual({ inspectionUrl: 'https://www.digosolution.com/blog/my-post', siteUrl: 'sc-domain:digosolution.com' });

    await service.run(MARKETER, { action: 'inspect', path: '/blog/other' });
    expect(f.mock.calls.filter(([u]) => u.includes('oauth2'))).toHaveLength(1);
  });

  it('reports a page Google does not have, and explains missing access', async () => {
    const { json } = await makeKey();
    const config = { ...readSearchConsoleConfig(() => undefined), serviceAccountJson: json };
    const unknown = new SearchConsoleService({ config, fetch: google(() => Response.json({ inspectionResult: { indexStatusResult: { verdict: 'NEUTRAL', coverageState: 'URL is unknown to Google' } } })) });
    expect(await unknown.run(MARKETER, { action: 'inspect', path: '/blog/new' })).toMatchObject({ indexed: false, detail: 'URL is unknown to Google', search_console_url: null });
    const denied = new SearchConsoleService({ config, fetch: google(() => new Response('{}', { status: 403 })) });
    await expect(denied.run(MARKETER, { action: 'inspect', path: '/blog/new' })).rejects.toThrow(/Add crm@x\.iam\.gserviceaccount\.com/);
  });

  it('refuses other departments, foreign addresses and use before setup, without calling Google', async () => {
    const f = google(indexed);
    const service = new SearchConsoleService({ config: readSearchConsoleConfig(() => undefined), fetch: f });
    expect(await service.run(MARKETER, { action: 'status' })).toMatchObject({ configured: false });
    await expect(service.run({ ...MARKETER, departmentCode: 'sales' }, { action: 'status' })).rejects.toThrow(/FORBIDDEN/);
    for (const path of ['https://evil.com/blog/x', '/blog/../admin', '/blog/a?b=c', undefined]) {
      await expect(service.run(MARKETER, { action: 'inspect', path })).rejects.toThrow(/VALIDATION/);
    }
    await expect(service.run(MARKETER, { action: 'inspect', path: '/blog/x' })).rejects.toThrow(/NOT_CONNECTED/);
    expect(f).not.toHaveBeenCalled();
  });

  it('serves the Edge Function contract and blocks unknown origins', async () => {
    const handler = createSearchConsoleHandler({ service: new SearchConsoleService({ config: readSearchConsoleConfig(() => undefined) }), resolveActor: async () => MARKETER, corsOrigins: ['https://crm.test'] });
    const call = (origin: string) => handler(new Request('https://x/search-console', { method: 'POST', headers: { origin }, body: '{"action":"status"}' }));
    expect((await call('https://evil.test')).status).toBe(403);
    const ok = await call('https://crm.test');
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe('https://crm.test');
    expect((await ok.json()).data.configured).toBe(false);
  });
});

describe('Google indexing buttons', () => {
  let container: HTMLDivElement;
  let root: Root;
  const open = vi.fn();
  const writeText = vi.fn(async () => undefined);
  const connection = { configured: true, property: 'sc-domain:digosolution.com', site_base_url: 'https://www.digosolution.com' };
  const show = (c: typeof connection | null) =>
    act(async () => root.render(<ToastProvider><GoogleIndexing title="Post" path="/blog/my-post" connection={c} /></ToastProvider>));
  const click = (label: string) => act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label^="${label}"]`)!.click());

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    vi.stubGlobal('open', open);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    open.mockClear();
    writeText.mockClear();
  });

  it('shows the status, then opens the page report in Search Console', async () => {
    vi.spyOn(searchConsoleClient, 'inspect').mockResolvedValue({ url: 'u', indexed: false, detail: 'URL is unknown to Google', last_crawled_at: null, search_console_url: LINK });
    await show(connection);
    await click('Check Google status');
    expect(container.textContent).toContain('Not on Google yet');
    await click('Request indexing');
    expect(open).toHaveBeenCalledWith(LINK, '_blank', 'noopener,noreferrer');
  });

  it('works before setup: copies the address and opens Search Console', async () => {
    await show({ ...connection, configured: false });
    expect(container.textContent).toContain('not connected');
    expect(container.querySelector('button[aria-label^="Check"]')).toBeNull();
    await click('Request indexing');
    expect(writeText).toHaveBeenCalledWith('https://www.digosolution.com/blog/my-post');
    expect(open).toHaveBeenCalledWith('https://search.google.com/search-console', '_blank', 'noopener,noreferrer');
    expect(document.body.textContent).toContain('Paste it in the top search bar');
  });

  it('appears in the blog list for public posts only', async () => {
    const post = (id: string, over: Partial<CmsBlogPost>) =>
      ({ id, slug: id, title: id, content: '', category: 'Company News', status: 'published', show_on_solution: true, show_on_academy: false, created_at: '2026-12-01T00:00:00Z', ...over }) as CmsBlogPost;
    vi.spyOn(cmsService, 'listBlogs').mockResolvedValue([post('live', {}), post('wip', { status: 'draft' }), post('academy', { show_on_solution: false })]);
    vi.spyOn(searchConsoleClient, 'status').mockResolvedValue(connection);
    await act(async () => root.render(<MemoryRouter><ToastProvider><BlogsPage /></ToastProvider></MemoryRouter>));
    const labels = [...container.querySelectorAll('button[aria-label*="Google status"], button[aria-label^="Request indexing"]')].map((b) => b.getAttribute('aria-label'));
    expect(labels).toEqual(['Check Google status of live', 'Request indexing of live']);
  });

  it('only covers posts that are public on digosolution.com', () => {
    const post = { id: '1', slug: 's', status: 'published', category: 'Company News', show_on_solution: true } as const;
    expect(publicPostPath(post)).toBe('/blog/s');
    expect(publicPostPath({ ...post, category: 'Case Studies' })).toBe('/case-studies/s');
    expect(publicPostPath({ ...post, status: 'draft' })).toBeNull();
    expect(publicPostPath({ ...post, show_on_solution: false })).toBeNull();
  });
});
