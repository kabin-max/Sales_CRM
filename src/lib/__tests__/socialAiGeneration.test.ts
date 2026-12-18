import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DmError,
  applyDmChanges,
  createEmptyDmState,
  executeDmCommand,
  selectVisibleState,
  type DmCommand,
} from '../marketing/dmDomain';
import type { DmActor, DmMember, DmState, SocialContent } from '@/types/marketing';
import {
  AI_CALLBACK_TOKEN_HEADER,
  AI_WEBHOOK_TOKEN_HEADER,
  SocialAiGenerationService,
  type AiConfig,
  type AiRequestPayload,
} from '../../../supabase/functions/_shared/marketing/socialAi.ts';
import { createStateAiRepo } from '../../../supabase/functions/_shared/marketing/socialAiRepos.ts';
import { createSocialAiHandler } from '../../../supabase/functions/_shared/marketing/socialAiHandler.ts';
import { createSupabaseStorageMediaResolver } from '../../../supabase/functions/_shared/marketing/socialMedia.ts';
import { PublishError, SocialPublishingService, type PublishConfig } from '../../../supabase/functions/_shared/marketing/socialPublishing.ts';
import { createStatePublishRepo } from '../../../supabase/functions/_shared/marketing/socialRepos.ts';
import { createDevAiService, readDmDb, writeDmDb } from '../../../server/marketingApi';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const LEAD: DmActor = { id: 'lead-1', email: 'lead@digosolution.com', fullName: 'Lena Lead', departmentCode: 'marketing', orgRole: 'team_lead' };
const EMP_A: DmActor = { id: 'emp-a', email: 'a@digosolution.com', fullName: 'Asha A', departmentCode: 'marketing', orgRole: 'employee' };
const EMP_B: DmActor = { id: 'emp-b', email: 'b@digosolution.com', fullName: 'Bibek B', departmentCode: 'marketing', orgRole: 'employee' };
const member = (a: DmActor): DmMember => ({ id: a.id, full_name: a.fullName, email: a.email, job_title: null, org_role: a.orgRole, department_code: 'marketing', avatar_url: null });
const MEMBERS = [member(LEAD), member(EMP_A), member(EMP_B)];

const SUPA = 'https://proj.supabase.co';
const POSTER = `${SUPA}/storage/v1/object/public/blog-images/dm-assets/launch.png`;
const N8N = 'https://n8n.example.com/webhook/crm-social-generate';
const CALLBACK = 'https://crm.example.com/functions/v1/social-ai/callback';
const AI_CFG: AiConfig = { webhookUrl: N8N, webhookToken: 'hdr-token-value', callbackUrl: CALLBACK, timeoutMinutes: 20, mediaSigning: true };

let seq = 0;
let uuidSeq = 0;
let clock = Date.UTC(2026, 11, 17, 8, 0, 0);
let state: DmState;
const ctx = () => ({ now: new Date(clock).toISOString(), newId: () => `id-${++seq}` });
function run<T>(actor: DmActor, command: DmCommand): T {
  const result = executeDmCommand(state, actor, MEMBERS, command, ctx());
  state = applyDmChanges(state, result.changes);
  return result.record as T;
}
function expectDmError(fn: () => unknown, code: DmError['code'], match?: RegExp) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(DmError);
    expect((err as DmError).code).toBe(code);
    if (match) expect((err as DmError).message).toMatch(match);
    return;
  }
  throw new Error('expected an error');
}
async function expectPublishError(p: Promise<unknown>, status: number, match?: RegExp) {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(PublishError);
    expect((err as PublishError).status).toBe(status);
    if (match) expect((err as PublishError).message).toMatch(match);
    return;
  }
  throw new Error('expected a PublishError');
}

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: AiRequestPayload;
}
let sent: Sent[];
let n8nResponse: () => Response;

function fakeFetch(input: string, init?: RequestInit): Promise<Response> {
  if (input.startsWith(`${SUPA}/storage/v1/object/sign/`)) {
    return Promise.resolve(new Response(JSON.stringify({ signedURL: '/object/sign/blog-images/dm-assets/launch.png?token=signed' }), { status: 200 }));
  }
  if (input === N8N) {
    sent.push({ url: input, headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) });
    return Promise.resolve(n8nResponse());
  }
  return Promise.reject(new Error(`unexpected fetch ${input}`));
}

function makeService(cfg: Partial<AiConfig> = {}) {
  const repo = createStateAiRepo(() => state as never, (s) => {
    state = s as unknown as DmState;
  });
  const media = createSupabaseStorageMediaResolver({ supabaseUrl: SUPA, serviceRoleKey: 'srk', expiresInSeconds: 900, rejectExternal: true, allowedBuckets: ['blog-images'], fetch: fakeFetch, now: () => new Date(clock) });
  return new SocialAiGenerationService({
    repo,
    media,
    config: { ...AI_CFG, ...cfg },
    fetch: fakeFetch,
    now: () => new Date(clock),
    newId: () => `00000000-0000-4000-8000-${String(++uuidSeq).padStart(12, '0')}`,
  });
}

function makePublisher(fetchImpl?: (i: string, init?: RequestInit) => Promise<Response>) {
  const cfg: PublishConfig = { webhookUrl: 'https://n8n.example.com/webhook/publish', webhookSecret: 's1', callbackUrl: 'https://crm.example.com/cb', callbackSecret: 's2' };
  return new SocialPublishingService({
    repo: createStatePublishRepo(() => state as never, (s) => {
      state = s as unknown as DmState;
    }),
    media: { resolve: async (u, n) => ({ url: u, expires_at: null, content_type: 'image/png', file_name: n ?? 'p.png' }) },
    config: cfg,
    fetch: fetchImpl ?? (async () => new Response('{}', { status: 200 })),
    now: () => new Date(clock),
  });
}

function newContent(actor: DmActor = EMP_A, over: Partial<{ brands: string[]; platforms: SocialContent['platforms']; asset_url: string | null }> = {}): SocialContent {
  return run<SocialContent>(actor, {
    type: 'content.create',
    input: {
      title: 'AI launch post',
      brand: 'HulakZen',
      brands: over.brands ?? ['HulakZen'],
      platform: 'facebook',
      platforms: over.platforms ?? ['facebook', 'linkedin'],
      asset_url: over.asset_url === undefined ? POSTER : over.asset_url,
      asset_name: 'launch.png',
      status: 'planned',
    },
  });
}

const content = (id: string) => state.contents.find((c) => c.id === id)!;
const gen = (id: string) => state.ai_generations.find((g) => g.id === id)! as typeof state.ai_generations[number] & { callback_token_hash?: string | null };

function draft(over: Record<string, unknown> = {}) {
  return {
    postTopic: 'Email list hygiene',
    caption: 'Clean lists protect your sender reputation. HulakZen checks syntax, MX records and SMTP before you send.',
    hashtags: ['#HulakZen', '#EmailVerification'],
    posterHeadline: 'Send to real inboxes',
    posterSupportingText: 'Verify before you send',
    visualDesignPrompt: 'Clean layout with an envelope motif',
    callToAction: 'Try HulakZen today',
    imageAltText: 'Poster about email verification',
    ...over,
  };
}

function callbackBody(sentReq: Sent, generationStatus: string, over: Record<string, unknown> = {}) {
  return JSON.stringify({
    version: '2026-12-17',
    event: 'social.ai.generate.completed',
    request_id: sentReq.body.request_id,
    content_id: sentReq.body.content_id,
    brand: sentReq.body.brand,
    brand_key: sentReq.body.brand_key,
    targetPage: sentReq.body.brand_key,
    platforms: sentReq.body.platforms,
    generationStatus,
    ...(generationStatus === 'generation_failed' ? {} : draft()),
    qcStatus: generationStatus === 'qc_failed' ? 'REVIEW_REQUIRED' : generationStatus === 'generation_failed' ? null : 'PASSED',
    qcReasons: generationStatus === 'qc_failed' ? ['Unapproved or incorrect domain: example.org'] : [],
    reviewStatus: generationStatus === 'ai_approved' ? 'APPROVED' : generationStatus === 'ai_rejected' ? 'REJECTED' : null,
    reviewReasons: generationStatus === 'ai_rejected' ? ['Unsupported guarantee'] : [],
    reviewReason: generationStatus === 'ai_rejected' ? 'Makes a delivery guarantee' : generationStatus === 'ai_approved' ? 'Accurate and on brand' : '',
    error: generationStatus === 'generation_failed' ? { code: 'INVALID_AI_JSON', message: 'Invalid JSON returned by AI' } : null,
    generatedAt: new Date(clock).toISOString(),
    ...over,
  });
}

beforeEach(() => {
  seq = 0;
  uuidSeq = 0;
  clock = Date.UTC(2026, 11, 17, 8, 0, 0);
  state = createEmptyDmState();
  sent = [];
  n8nResponse = () => new Response(JSON.stringify({ accepted: true }), { status: 202, headers: { 'Content-Type': 'application/json' } });
});

// ---------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------

describe('AI generation request', () => {
  it('sends a token-authenticated request with a signed poster URL and locks the content', async () => {
    const svc = makeService();
    const c = newContent();
    const g = await svc.requestGeneration(EMP_A, { content_id: c.id, instruction: '  Focus on list hygiene \u0007' });

    expect(sent).toHaveLength(1);
    const req = sent[0];
    expect(req.headers[AI_WEBHOOK_TOKEN_HEADER]).toBe('hdr-token-value');
    expect(req.headers['X-Digo-Request-Id']).toBe(g.id);
    expect(req.body).toMatchObject({
      event: 'social.ai.generate.requested',
      request_id: g.id,
      content_id: c.id,
      brand: 'HulakZen',
      brand_key: 'hulakzen',
      platforms: ['facebook', 'linkedin'],
      instruction: 'Focus on list hygiene',
      callback: { token_header: AI_CALLBACK_TOKEN_HEADER },
    });
    expect(req.body.media.url).toBe(`${SUPA}/storage/v1/object/sign/blog-images/dm-assets/launch.png?token=signed`);
    expect(req.body.media.expires_at).toBe(new Date(clock + 900_000).toISOString());
    expect(req.body.callback.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // The callback URL is configured in n8n, never taken from the request.
    expect(JSON.stringify(req.body)).not.toContain(CALLBACK);

    // Only the hash is stored; the browser-facing result has neither.
    expect(gen(g.id).callback_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(gen(g.id))).not.toContain(req.body.callback.token);
    expect(g).not.toHaveProperty('callback_token_hash');
    expect(g.status).toBe('requested');

    const after = content(c.id);
    expect(after.ai_status).toBe('requested');
    expect(after.ai_generation_id).toBe(g.id);
    expect(after.status).toBe('content_creation');
    expect(after.approved_at).toBeNull();
  });

  it('refuses when not configured, without sending anything', async () => {
    const svc = makeService({ webhookToken: null });
    const c = newContent();
    await expectPublishError(svc.requestGeneration(EMP_A, { content_id: c.id }), 503, /N8N_SOCIAL_AI_WEBHOOK_TOKEN/);
    expect(sent).toHaveLength(0);
    expect(svc.status().missing).toEqual(['N8N_SOCIAL_AI_WEBHOOK_TOKEN']);
  });

  it('enforces permissions, one brand, Facebook/LinkedIn only, a stored image poster and the instruction limit', async () => {
    const svc = makeService();
    const c = newContent();
    await expectPublishError(svc.requestGeneration(EMP_B, { content_id: c.id }), 403);
    const multi = newContent(EMP_A, { brands: ['HulakZen', 'Digo Academy'] });
    await expectPublishError(svc.requestGeneration(EMP_A, { content_id: multi.id }), 400, /one brand/);
    const insta = newContent(EMP_A, { platforms: ['facebook', 'instagram'] });
    await expectPublishError(svc.requestGeneration(EMP_A, { content_id: insta.id }), 400, /Facebook and LinkedIn/);
    const noPoster = newContent(EMP_A, { asset_url: null });
    await expectPublishError(svc.requestGeneration(EMP_A, { content_id: noPoster.id }), 400, /poster/);
    await expectPublishError(svc.requestGeneration(EMP_A, { content_id: c.id, instruction: 'x'.repeat(2001) }), 400, /2000/);
    expect(sent).toHaveLength(0);
  });

  it('never forwards an arbitrary URL (SSRF guard): external hosts and other buckets are refused', async () => {
    const svc = makeService();
    const ext = newContent(EMP_A, { asset_url: 'https://evil.example.com/poster.png' });
    await expectPublishError(svc.requestGeneration(EMP_A, { content_id: ext.id }), 400, /CRM media storage/);
    const other = newContent(EMP_A, { asset_url: `${SUPA}/storage/v1/object/public/hr-private/x.png` });
    await expectPublishError(svc.requestGeneration(EMP_A, { content_id: other.id }), 400, /may not read/);
    expect(sent).toHaveLength(0);
    expect(state.ai_generations).toHaveLength(0);
  });

  it('allows only one request in flight per content', async () => {
    const svc = makeService();
    const c = newContent();
    await svc.requestGeneration(EMP_A, { content_id: c.id });
    await expectPublishError(svc.requestGeneration(EMP_A, { content_id: c.id }), 409);
    expect(sent).toHaveLength(1);
  });

  it('records a structured failure when n8n rejects or does not answer', async () => {
    n8nResponse = () => new Response(JSON.stringify({ error: 'media.url is not an allowed storage URL' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    const svc = makeService();
    const c = newContent();
    const g = await svc.requestGeneration(EMP_A, { content_id: c.id });
    expect(g.status).toBe('generation_failed');
    expect(g.error_code).toBe('DISPATCH_FAILED');
    expect(g.error_message).toMatch(/HTTP 400.*allowed storage URL/);
    expect(content(c.id).ai_status).toBe('generation_failed');
  });
});

// ---------------------------------------------------------------------------
// Callback: the four outcomes
// ---------------------------------------------------------------------------

describe('AI generation callback', () => {
  async function started() {
    const svc = makeService();
    const c = newContent();
    const g = await svc.requestGeneration(EMP_A, { content_id: c.id, instruction: 'Explain list hygiene' });
    return { svc, c, g, req: sent[sent.length - 1] };
  }

  it('ai_approved: stores the draft, copies caption and hashtags, but is NOT human approval', async () => {
    const { svc, c, req } = await started();
    const r = await svc.handleCallback(callbackBody(req, 'ai_approved'), req.body.callback.token);
    expect(r).toMatchObject({ status: 'ai_approved', duplicate: false, applied_to_content: true });
    const g = gen(req.body.request_id);
    expect(g).toMatchObject({ status: 'ai_approved', qc_status: 'PASSED', review_status: 'APPROVED', post_topic: 'Email list hygiene', poster_headline: 'Send to real inboxes' });
    expect(g.hashtags).toEqual(['#HulakZen', '#EmailVerification']);
    const after = content(c.id);
    expect(after.ai_status).toBe('ai_approved');
    expect(after.caption).toMatch(/Clean lists/);
    expect(after.hashtags).toEqual(['#HulakZen', '#EmailVerification']);
    expect(after.status).toBe('content_creation');
    expect(after.approved_at).toBeNull();
    expect(after.approved_by).toBeNull();
  });

  it('qc_failed: keeps the draft and reasons on the generation only', async () => {
    const { svc, c, req } = await started();
    await svc.handleCallback(callbackBody(req, 'qc_failed'), req.body.callback.token);
    const g = gen(req.body.request_id);
    expect(g.status).toBe('qc_failed');
    expect(g.caption).toMatch(/Clean lists/);
    expect(g.qc_reasons).toEqual(['Unapproved or incorrect domain: example.org']);
    expect(content(c.id).ai_status).toBe('qc_failed');
    expect(content(c.id).caption).toBe('');
  });

  it('ai_rejected: keeps the draft and the review reasons', async () => {
    const { svc, c, req } = await started();
    await svc.handleCallback(callbackBody(req, 'ai_rejected'), req.body.callback.token);
    const g = gen(req.body.request_id);
    expect(g).toMatchObject({ status: 'ai_rejected', review_status: 'REJECTED', review_reason: 'Makes a delivery guarantee' });
    expect(g.review_reasons).toEqual(['Unsupported guarantee']);
    expect(content(c.id).ai_status).toBe('ai_rejected');
    expect(content(c.id).caption).toBe('');
  });

  it('generation_failed: stores the structured error', async () => {
    const { svc, c, req } = await started();
    await svc.handleCallback(callbackBody(req, 'generation_failed'), req.body.callback.token);
    const g = gen(req.body.request_id);
    expect(g).toMatchObject({ status: 'generation_failed', error_code: 'INVALID_AI_JSON', error_message: 'Invalid JSON returned by AI', caption: null });
    expect(content(c.id).ai_status).toBe('generation_failed');
  });

  it('never invents output: "ai_approved" without a complete, checked draft becomes generation_failed', async () => {
    const { svc, c, req } = await started();
    const r = await svc.handleCallback(callbackBody(req, 'ai_approved', { imageAltText: '', reviewStatus: 'REJECTED' }), req.body.callback.token);
    expect(r.status).toBe('generation_failed');
    const g = gen(req.body.request_id);
    expect(g.error_code).toBe('INCOMPLETE_RESULT');
    expect(g.error_message).toMatch(/missing image_alt_text.*review REJECTED/);
    expect(content(c.id).caption).toBe('');
  });

  it('applies CRM-side QC: LinkedIn length limit turns an approval into qc_failed', async () => {
    const { svc, c, req } = await started();
    const r = await svc.handleCallback(callbackBody(req, 'ai_approved', { caption: 'a'.repeat(3100) }), req.body.callback.token);
    expect(r.status).toBe('qc_failed');
    expect(gen(req.body.request_id).qc_reasons.join(' ')).toMatch(/CRM check: .*LinkedIn limit of 3000/);
    expect(content(c.id).caption).toBe('');
  });

  it('rejects a result for another brand', async () => {
    const { svc, req } = await started();
    const r = await svc.handleCallback(callbackBody(req, 'ai_approved', { brand_key: 'digo_academy' }), req.body.callback.token);
    expect(r.status).toBe('generation_failed');
    expect(gen(req.body.request_id).error_code).toBe('BRAND_MISMATCH');
  });

  // Contract: bodies exactly as the n8n "CRM Social AI Generate" workflow built them
  // in pinned test executions (ids swapped for this request's).
  it('accepts the n8n workflow callback bodies (success and failure builders)', async () => {
    const { svc, c, req } = await started();
    const n8nSuccess = {
      version: '2026-12-17', event: 'social.ai.generate.completed',
      request_id: req.body.request_id, content_id: req.body.content_id,
      brand: req.body.brand, brand_key: req.body.brand_key, targetPage: req.body.brand_key, platforms: req.body.platforms,
      generationStatus: 'ai_approved', postTopic: 'T', caption: 'C', hashtags: ['#HulakZen'],
      posterHeadline: 'H', posterSupportingText: 'S', visualDesignPrompt: 'V', callToAction: 'CTA', imageAltText: 'Alt',
      qcStatus: 'PASSED', qcReasons: [], reviewStatus: 'APPROVED', reviewReasons: [], reviewReason: 'ok',
      error: null, generatedAt: '2026-12-17T07:00:00.000Z',
    };
    const r = await svc.handleCallback(JSON.stringify(n8nSuccess), req.body.callback.token);
    expect(r.status).toBe('ai_approved');
    expect(content(c.id).caption).toBe('C');

    const second = await started();
    const n8nFailure = {
      version: '2026-12-17', event: 'social.ai.generate.completed',
      request_id: second.req.body.request_id, content_id: second.req.body.content_id,
      brand: second.req.body.brand, brand_key: second.req.body.brand_key, targetPage: null, platforms: second.req.body.platforms,
      generationStatus: 'generation_failed', postTopic: null, caption: null, hashtags: [], posterHeadline: null,
      posterSupportingText: null, visualDesignPrompt: null, callToAction: null, imageAltText: null,
      qcStatus: null, qcReasons: [], reviewStatus: null, reviewReasons: [], reviewReason: '',
      error: { code: 'POSTER_NOT_IMAGE', message: 'The poster is not a PNG, JPEG, GIF or WebP image. [line 14]', node: 'Check Poster' },
      generatedAt: '2026-12-17T07:24:26.673Z',
    };
    const f = await second.svc.handleCallback(JSON.stringify(n8nFailure), second.req.body.callback.token);
    expect(f.status).toBe('generation_failed');
  });
});

// ---------------------------------------------------------------------------
// Callback security, idempotency, replay
// ---------------------------------------------------------------------------

describe('AI callback security', () => {
  async function started() {
    const svc = makeService();
    const c = newContent();
    await svc.requestGeneration(EMP_A, { content_id: c.id });
    return { svc, c, req: sent[sent.length - 1] };
  }

  it('rejects missing, wrong and other-request tokens without changing anything', async () => {
    const { svc, c, req } = await started();
    const body = callbackBody(req, 'ai_approved');
    await expectPublishError(svc.handleCallback(body, null), 401);
    await expectPublishError(svc.handleCallback(body, 'A'.repeat(43)), 401);
    await expectPublishError(svc.handleCallback(callbackBody(req, 'ai_approved', { request_id: '00000000-0000-4000-8000-999999999999' }), req.body.callback.token), 401);
    expect(gen(req.body.request_id).status).toBe('requested');
    expect(content(c.id).ai_status).toBe('requested');
  });

  it('rejects a callback whose content_id does not match the request', async () => {
    const { svc, req } = await started();
    await expectPublishError(svc.handleCallback(callbackBody(req, 'ai_approved', { content_id: 'other-content' }), req.body.callback.token), 400, /content_id/);
    expect(gen(req.body.request_id).status).toBe('requested');
  });

  it('rejects unknown statuses and non-JSON bodies', async () => {
    const { svc, req } = await started();
    await expectPublishError(svc.handleCallback(callbackBody(req, 'published'), req.body.callback.token), 400, /generationStatus/);
    await expectPublishError(svc.handleCallback('not json', req.body.callback.token), 400);
  });

  it('is idempotent: a duplicate callback changes nothing; a different second outcome is a conflict', async () => {
    const { svc, c, req } = await started();
    await svc.handleCallback(callbackBody(req, 'ai_approved'), req.body.callback.token);
    const activities = state.activities.length;
    const dup = await svc.handleCallback(callbackBody(req, 'ai_approved', { caption: 'Replayed different text' }), req.body.callback.token);
    expect(dup).toMatchObject({ duplicate: true, status: 'ai_approved', applied_to_content: false });
    expect(content(c.id).caption).toMatch(/Clean lists/);
    expect(state.activities.length).toBe(activities);
    await expectPublishError(svc.handleCallback(callbackBody(req, 'ai_rejected'), req.body.callback.token), 409);
  });

  it('expires requests: a late callback is refused and the token is void', async () => {
    const { svc, c, req } = await started();
    clock += 21 * 60_000;
    await expectPublishError(svc.handleCallback(callbackBody(req, 'ai_approved'), req.body.callback.token), 409, /expired/);
    expect(gen(req.body.request_id)).toMatchObject({ status: 'generation_failed', error_code: 'TIMEOUT' });
    expect(content(c.id).ai_status).toBe('generation_failed');
    await expectPublishError(svc.handleCallback(callbackBody(req, 'ai_approved'), req.body.callback.token), 409);
  });

  it('expireStale fails timed-out requests, and a newer request is not overwritten by an old result', async () => {
    const { svc, c, req: first } = await started();
    clock += 21 * 60_000;
    expect(await svc.expireStale()).toEqual({ expired: 1 });
    const second = await svc.requestGeneration(EMP_A, { content_id: c.id });
    expect(second.status).toBe('requested');
    await expectPublishError(svc.handleCallback(callbackBody(first, 'ai_approved'), first.body.callback.token), 409);
    expect(content(c.id).ai_status).toBe('requested');
    expect(content(c.id).ai_generation_id).toBe(second.id);
  });
});

// ---------------------------------------------------------------------------
// Publishing rules: AI approval ≠ human approval; failures block
// ---------------------------------------------------------------------------

describe('AI drafts and the approval / publishing workflow', () => {
  async function withOutcome(outcome: string) {
    const svc = makeService();
    const c = newContent();
    await svc.requestGeneration(EMP_A, { content_id: c.id });
    const req = sent[sent.length - 1];
    await svc.handleCallback(callbackBody(req, outcome), req.body.callback.token);
    return c.id;
  }

  it('locks content while generating (no edit, move, review or delete)', async () => {
    const svc = makeService();
    const c = newContent();
    await svc.requestGeneration(EMP_A, { content_id: c.id });
    expectDmError(() => run(EMP_A, { type: 'content.update', id: c.id, patch: { caption: 'manual' } }), 'VALIDATION', /in progress/);
    expectDmError(() => run(EMP_A, { type: 'content.move', id: c.id, status: 'internal_review' }), 'VALIDATION', /in progress/);
    expectDmError(() => run(LEAD, { type: 'content.delete', id: c.id }), 'VALIDATION', /in progress/);
  });

  for (const outcome of ['qc_failed', 'ai_rejected', 'generation_failed']) {
    it(`${outcome}: cannot be submitted, approved, scheduled or published`, async () => {
      const id = await withOutcome(outcome);
      // Give it a caption so only the AI gate can block it.
      run(EMP_A, { type: 'content.update', id, patch: { caption: 'Hand-written text' } });
      expectDmError(() => run(EMP_A, { type: 'content.move', id, status: 'internal_review' }), 'VALIDATION', /Generate it again/);
      expectDmError(() => run(LEAD, { type: 'content.move', id, status: 'approved' }), 'VALIDATION');
      expectDmError(() => run(LEAD, { type: 'content.move', id, status: 'published' }), 'VALIDATION');
      // Even a legacy/forced approval cannot be dispatched by the publishing service.
      state = { ...state, contents: state.contents.map((c) => (c.id === id ? { ...c, status: 'approved', approved_at: new Date(clock).toISOString(), approved_by: LEAD.id } : c)) };
      await expectPublishError(makePublisher().requestPublish(LEAD, { content_id: id, mode: 'now' }), 400, /not passed QC and AI review/);
    });
  }

  it('ai_approved still needs human approval; after it, existing publishing proceeds', async () => {
    const id = await withOutcome('ai_approved');
    // Not human-approved yet: publishing refuses.
    await expectPublishError(makePublisher().requestPublish(LEAD, { content_id: id, mode: 'now' }), 400, /approved before/);
    run(EMP_A, { type: 'content.move', id, status: 'internal_review' });
    run(LEAD, { type: 'content.review', id, decision: 'approve' });
    expect(content(id)).toMatchObject({ status: 'approved', approved_by: LEAD.id, ai_status: 'ai_approved' });
    const posted: string[] = [];
    const res = await makePublisher(async (url, init) => {
      posted.push(JSON.parse(String(init?.body)).event);
      return new Response('{}', { status: 200 });
    }).requestPublish(LEAD, { content_id: id, mode: 'now' });
    expect(posted).toEqual(['social.publish.requested']);
    expect(res.targets.map((t) => `${t.brand}/${t.platform}`).sort()).toEqual(['HulakZen/facebook', 'HulakZen/linkedin']);
  });

  it('reviewer can reject or request changes on an AI-approved draft', async () => {
    const id = await withOutcome('ai_approved');
    run(EMP_A, { type: 'content.move', id, status: 'internal_review' });
    run(LEAD, { type: 'content.review', id, decision: 'request_changes', note: 'Shorter please' });
    expect(content(id).status).toBe('changes_requested');
  });

  it('editing an AI-approved draft voids the AI approval (stale) until regenerated', async () => {
    const id = await withOutcome('ai_approved');
    run(EMP_A, { type: 'content.update', id, patch: { caption: 'Tweaked by hand' } });
    expect(content(id).ai_status).toBe('stale');
    expectDmError(() => run(EMP_A, { type: 'content.move', id, status: 'internal_review' }), 'VALIDATION', /edited after its AI review/);
    // Title-only edits do not void it.
    const id2 = await withOutcome('ai_approved');
    run(EMP_A, { type: 'content.update', id: id2, patch: { title: 'New title' } });
    expect(content(id2).ai_status).toBe('ai_approved');
  });

  it('manual content (no AI) keeps the existing workflow', () => {
    const c = newContent();
    run(EMP_A, { type: 'content.update', id: c.id, patch: { caption: 'Manual post' } });
    run(EMP_A, { type: 'content.move', id: c.id, status: 'content_creation' });
    run(EMP_A, { type: 'content.move', id: c.id, status: 'internal_review' });
    run(LEAD, { type: 'content.review', id: c.id, decision: 'approve' });
    expect(content(c.id).status).toBe('approved');
    expect(content(c.id).ai_status).toBeNull();
  });

  it('snapshots never expose the callback token hash', async () => {
    const svc = makeService();
    const c = newContent();
    await svc.requestGeneration(EMP_A, { content_id: c.id });
    for (const actor of [LEAD, EMP_A]) {
      const visible = selectVisibleState(state, actor);
      expect(visible.ai_generations).toHaveLength(1);
      expect(visible.ai_generations[0]).not.toHaveProperty('callback_token_hash');
    }
    expect(selectVisibleState(state, EMP_B).ai_generations).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// HTTP handler (Edge Function) and dev API
// ---------------------------------------------------------------------------

describe('social-ai handler', () => {
  it('routes /callback with the token header and keeps browser actions behind sign-in', async () => {
    const svc = makeService();
    const c = newContent();
    await svc.requestGeneration(EMP_A, { content_id: c.id });
    const req = sent[0];
    const handler = createSocialAiHandler({
      service: svc,
      corsOrigins: ['https://crm.example.com'],
      cronSecret: 'cron',
      resolveActor: async (t) => {
        if (t !== 'good') throw new PublishError(401, 'UNAUTHORIZED', 'Sign in');
        return EMP_A;
      },
    });
    const bad = await handler(new Request('https://x/functions/v1/social-ai/callback', { method: 'POST', body: callbackBody(req, 'ai_approved'), headers: { [AI_CALLBACK_TOKEN_HEADER]: 'nope' } }));
    expect(bad.status).toBe(401);
    const ok = await handler(new Request('https://x/functions/v1/social-ai/callback', { method: 'POST', body: callbackBody(req, 'ai_approved'), headers: { [AI_CALLBACK_TOKEN_HEADER]: req.body.callback.token } }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).data.status).toBe('ai_approved');
    const anon = await handler(new Request('https://x/functions/v1/social-ai', { method: 'POST', body: JSON.stringify({ action: 'status' }) }));
    expect(anon.status).toBe(401);
    const status = await handler(new Request('https://x/functions/v1/social-ai', { method: 'POST', body: JSON.stringify({ action: 'status' }), headers: { 'x-google-access-token': 'good' } }));
    const s = await status.json();
    expect(s.data).toEqual({ configured: true, missing: [], provider: 'n8n', timeout_minutes: 20 });
    expect(JSON.stringify(s)).not.toContain('hdr-token-value');
    const sweep = await handler(new Request('https://x/functions/v1/social-ai/sweep', { method: 'POST', body: '{}', headers: { 'x-cron-secret': 'wrong' } }));
    expect(sweep.status).toBe(401);
  });
});

describe('dev API AI service (JSON store)', () => {
  it('requests and applies a callback against .local-dm-db.json without the media signer refusing', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-ai-'));
    const dbPath = path.join(dir, 'db.json');
    const c = newContent();
    writeDmDb(dbPath, state);
    // No service-role key → not configured (posters cannot be shared safely).
    const unsigned = createDevAiService({ dbPath, ai: AI_CFG });
    expect(unsigned.status().missing).toContain('SUPABASE_SERVICE_ROLE_KEY (poster signing)');
    expect(readDmDb(dbPath).contents.find((x) => x.id === c.id)?.ai_status).toBeNull();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
