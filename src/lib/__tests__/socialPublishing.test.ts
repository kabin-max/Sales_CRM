import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DmError,
  applyDmChanges,
  createEmptyDmState,
  executeDmCommand,
  normalizeDmState,
  selectVisibleState,
  type DmCommand,
} from '../marketing/dmDomain';
import type { DmActor, DmMember, DmState, SocialContent, SocialPublishTarget } from '@/types/marketing';
import {
  aggregatePublishStatus,
  automatedTargetsFor,
  PublishError,
  signBody,
  SocialPublishingService,
  verifySignature,
  type PublishConfig,
  type PublishRequestPayload,
} from '../../../supabase/functions/_shared/marketing/socialPublishing.ts';
import { createMemoryPublishRepo } from '../../../supabase/functions/_shared/marketing/socialRepos.ts';
import { createPublicUrlMediaResolver, createSupabaseStorageMediaResolver } from '../../../supabase/functions/_shared/marketing/socialMedia.ts';
import { createSocialPublishHandler } from '../../../supabase/functions/_shared/marketing/socialHandler.ts';
import { createDevPublishingService, readDmDb, writeDmDb } from '../../../server/marketingApi';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const LEAD: DmActor = { id: 'lead-1', email: 'lead@digosolution.com', fullName: 'Lena Lead', departmentCode: 'marketing', orgRole: 'team_lead' };
const EMP_A: DmActor = { id: 'emp-a', email: 'a@digosolution.com', fullName: 'Asha A', departmentCode: 'marketing', orgRole: 'employee' };
const EMP_B: DmActor = { id: 'emp-b', email: 'b@digosolution.com', fullName: 'Bibek B', departmentCode: 'marketing', orgRole: 'employee' };
const member = (a: DmActor): DmMember => ({ id: a.id, full_name: a.fullName, email: a.email, job_title: null, org_role: a.orgRole, department_code: 'marketing', avatar_url: null });
const MEMBERS = [member(LEAD), member(EMP_A), member(EMP_B)];

let seq = 0;
let state: DmState;
const ctx = () => ({ now: new Date(Date.UTC(2026, 0, 1, 0, 0, seq)).toISOString(), newId: () => `id-${++seq}` });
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

const POSTER = 'https://cdn.example.com/posters/launch.png';

/** Creates content as EMP_A and takes it through review to Approved. */
function approvedContent(extra: Partial<Parameters<typeof run>[1] extends never ? never : Record<string, unknown>> = {}): SocialContent {
  const c = run<SocialContent>(EMP_A, {
    type: 'content.create',
    input: { title: 'Launch post', brand: 'HulakZen', brands: ['HulakZen', 'Digo Solution'], platform: 'facebook', platforms: ['facebook', 'linkedin'], caption: 'We launched!', hashtags: '#launch', asset_url: POSTER, asset_name: 'launch.png', ...extra },
  });
  run(EMP_A, { type: 'content.move', id: c.id, status: 'planned' });
  run(EMP_A, { type: 'content.move', id: c.id, status: 'content_creation' });
  run(EMP_A, { type: 'content.move', id: c.id, status: 'internal_review' });
  return run<SocialContent>(LEAD, { type: 'content.review', id: c.id, decision: 'approve' });
}

beforeEach(() => {
  seq = 0;
  state = createEmptyDmState();
});

// ---------------------------------------------------------------------------
// Domain: brands, platforms, statuses
// ---------------------------------------------------------------------------

describe('social content domain — multi-brand, approval and server-only statuses', () => {
  it('stores several brands and platforms with the first as primary', () => {
    const c = run<SocialContent>(EMP_A, {
      type: 'content.create',
      input: { title: 'T', brand: '', brands: ['Digo Academy', 'HulakZen', 'digo academy'], platform: 'other', platforms: ['linkedin', 'facebook', 'linkedin'] },
    });
    expect(c.brands).toEqual(['Digo Academy', 'HulakZen']);
    expect(c.brand).toBe('Digo Academy');
    expect(c.platforms).toEqual(['linkedin', 'facebook']);
    expect(c.platform).toBe('linkedin');
    expect(automatedTargetsFor(c)).toHaveLength(4);

    run(EMP_A, { type: 'content.update', id: c.id, patch: { brands: ['Digo Solution'], platforms: ['facebook'] } });
    const updated = state.contents.find((x) => x.id === c.id)!;
    expect(updated.brands).toEqual(['Digo Solution']);
    expect(updated.platform).toBe('facebook');
  });

  it('keeps the single brand/platform API working and fills legacy rows', () => {
    const c = run<SocialContent>(EMP_A, { type: 'content.create', input: { title: 'T', brand: 'Acme', platform: 'instagram' } });
    expect(c.brands).toEqual(['Acme']);
    expect(c.platforms).toEqual(['instagram']);
    const legacy = { ...c, brands: undefined, platforms: undefined } as unknown as SocialContent;
    const normalized = normalizeDmState({ contents: [legacy] } as Partial<DmState>);
    expect(normalized.contents[0].brands).toEqual(['Acme']);
    expect(normalized.publish_targets).toEqual([]);
    expectDmError(() => run(EMP_A, { type: 'content.create', input: { title: 'T', brand: 'A', platform: 'facebook', platforms: ['myspace' as never] } }), 'VALIDATION');
  });

  it('lets the reviewer reject with a reason; rejected posts cannot be published', () => {
    const c = run<SocialContent>(EMP_A, { type: 'content.create', input: { title: 'T', brand: 'HulakZen', platform: 'facebook', caption: 'x' } });
    run(EMP_A, { type: 'content.move', id: c.id, status: 'planned' });
    run(EMP_A, { type: 'content.move', id: c.id, status: 'content_creation' });
    run(EMP_A, { type: 'content.move', id: c.id, status: 'internal_review' });
    expectDmError(() => run(LEAD, { type: 'content.review', id: c.id, decision: 'reject' }), 'VALIDATION');
    const rejected = run<SocialContent>(LEAD, { type: 'content.review', id: c.id, decision: 'reject', note: 'Off brand' });
    expect(rejected.status).toBe('rejected');
    expect(rejected.review_note).toBe('Off brand');
    expect(state.comments.some((m) => m.kind === 'review' && /Rejected/.test(m.body))).toBe(true);
  });

  it('never lets a client set queued/publishing/partially published/failed, not even the Lead', () => {
    const c = approvedContent();
    for (const status of ['queued', 'publishing', 'partially_published', 'failed'] as const) {
      expectDmError(() => run(LEAD, { type: 'content.move', id: c.id, status }), 'VALIDATION', /publishing service/);
    }
  });

  it('locks a post while the automation is publishing it', () => {
    const c = approvedContent();
    state = { ...state, contents: state.contents.map((x) => (x.id === c.id ? { ...x, status: 'publishing' } : x)) };
    expectDmError(() => run(LEAD, { type: 'content.move', id: c.id, status: 'approved' }), 'VALIDATION', /being published/);
    expectDmError(() => run(LEAD, { type: 'content.delete', id: c.id }), 'VALIDATION', /being published/);
  });

  it('deleting content also removes its publishing targets; visibility follows the content', () => {
    const c = approvedContent();
    const target = { id: 't1', content_id: c.id, brand: 'HulakZen', platform: 'facebook', status: 'failed' } as SocialPublishTarget;
    state = { ...state, publish_targets: [target] };
    expect(selectVisibleState(state, EMP_B).publish_targets).toEqual([]);
    expect(selectVisibleState(state, EMP_A).publish_targets).toHaveLength(1);
    run(LEAD, { type: 'content.delete', id: c.id });
    expect(state.publish_targets).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Publishing service
// ---------------------------------------------------------------------------

const CONFIG: PublishConfig = {
  webhookUrl: 'https://n8n.example.com/webhook/crm-social',
  webhookSecret: 'outgoing-secret',
  webhookToken: 'header-token',
  callbackUrl: 'https://crm.example.com/functions/v1/social-publish/callback',
  callbackSecret: 'callback-secret',
  maxAttempts: 3,
  resultTimeoutMinutes: 30,
  schedulerEnabled: true,
};

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: PublishRequestPayload;
  raw: string;
}

function setup(opts: { config?: Partial<PublishConfig>; respond?: (p: PublishRequestPayload) => Response | Promise<Response> } = {}) {
  const repo = createMemoryPublishRepo({ contents: state.contents, activities: [] });
  const sent: Sent[] = [];
  let clock = new Date('2026-03-01T10:00:00Z');
  let n = 0;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const raw = String(init?.body ?? '');
    const body = JSON.parse(raw) as PublishRequestPayload;
    sent.push({ url, headers: init?.headers as Record<string, string>, body, raw });
    return opts.respond ? opts.respond(body) : new Response(JSON.stringify({ accepted: true }), { status: 202 });
  });
  const service = new SocialPublishingService({
    repo,
    media: createPublicUrlMediaResolver(),
    config: { ...CONFIG, ...opts.config },
    fetch: fetchMock,
    now: () => clock,
    newId: () => `pid-${++n}`,
  });
  return {
    repo,
    service,
    sent,
    fetchMock,
    advance: (ms: number) => {
      clock = new Date(clock.getTime() + ms);
    },
    now: () => clock,
  };
}

async function expectPublishError(p: Promise<unknown>, code: PublishError['code'], match?: RegExp) {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(PublishError);
    expect((err as PublishError).code).toBe(code);
    if (match) expect((err as PublishError).message).toMatch(match);
    return err as PublishError;
  }
  throw new Error('expected a PublishError');
}

async function signedCallback(service: SocialPublishingService, body: unknown, nowMs: number, secret = CONFIG.callbackSecret as string) {
  const raw = JSON.stringify(body);
  return service.handleCallback(raw, await signBody(secret, raw, nowMs));
}

describe('publishing service — not configured', () => {
  it('reports what is missing and refuses to send anything', async () => {
    const c = approvedContent();
    const { service, fetchMock, repo } = setup({ config: { webhookUrl: null, webhookSecret: null, callbackSecret: null, callbackUrl: null } });
    const status = service.status();
    expect(status.configured).toBe(false);
    expect(status.missing).toEqual(['N8N_SOCIAL_WEBHOOK_URL', 'N8N_SOCIAL_WEBHOOK_SECRET', 'SOCIAL_PUBLISH_CALLBACK_SECRET', 'SOCIAL_PUBLISH_CALLBACK_URL']);
    await expectPublishError(service.requestPublish(LEAD, { content_id: c.id, mode: 'now' }), 'PUBLISHING_NOT_CONFIGURED');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await repo.listTargets(c.id)).toEqual([]);
    expect((await service.runDue()).dispatched).toBe(0);
  });

  it('rejects a plain-http webhook URL', () => {
    const { service } = setup({ config: { webhookUrl: 'http://n8n.example.com/hook' } });
    expect(service.status().configured).toBe(false);
  });
});

describe('publishing service — permissions and validation', () => {
  it('only the Lead, an Admin or the assigned reviewer may publish; content must be approved', async () => {
    const c = approvedContent();
    const draft = run<SocialContent>(EMP_A, { type: 'content.create', input: { title: 'D', brand: 'HulakZen', platform: 'facebook', caption: 'x' } });
    const { service } = setup();
    await expectPublishError(service.requestPublish(EMP_A, { content_id: c.id, mode: 'now' }), 'FORBIDDEN');
    await expectPublishError(service.requestPublish(LEAD, { content_id: draft.id, mode: 'now' }), 'VALIDATION', /approved/);
    await expectPublishError(service.requestPublish(LEAD, { content_id: 'nope', mode: 'now' }), 'NOT_FOUND');
  });

  it('needs a supported brand × platform pair and an image poster on https', async () => {
    const other = approvedContent({ brand: 'Acme', brands: ['Acme'], platforms: ['instagram'], platform: 'instagram' });
    const local = approvedContent({ asset_url: 'data:image/png;base64,AAAA', asset_name: 'p.png' });
    const pdf = approvedContent({ asset_url: 'https://cdn.example.com/a.pdf', asset_name: 'a.pdf' });
    const long = approvedContent({ caption: 'x'.repeat(3100), asset_url: null, asset_name: null });
    const { service } = setup();
    await expectPublishError(service.requestPublish(LEAD, { content_id: other.id, mode: 'now' }), 'VALIDATION', /HulakZen/);
    await expectPublishError(service.requestPublish(LEAD, { content_id: local.id, mode: 'now' }), 'MEDIA_UNAVAILABLE');
    await expectPublishError(service.requestPublish(LEAD, { content_id: pdf.id, mode: 'now' }), 'VALIDATION', /image/);
    await expectPublishError(service.requestPublish(LEAD, { content_id: long.id, mode: 'now' }), 'VALIDATION', /LinkedIn limit/);
  });
});

describe('publishing service — publish now, callbacks and statuses', () => {
  it('sends one signed request with a target per brand × platform and waits for verified results', async () => {
    const c = approvedContent();
    const { service, sent, repo, now } = setup();
    const r = await service.requestPublish(LEAD, { content_id: c.id, mode: 'now' });
    expect(r.status).toBe('publishing');
    expect(sent).toHaveLength(1);
    const { body, headers, raw, url } = sent[0];
    expect(url).toBe(CONFIG.webhookUrl);
    expect(headers['X-Digo-Webhook-Token']).toBe('header-token');
    expect(await verifySignature('outgoing-secret', headers['X-Digo-Signature'], raw, now().getTime())).toBe(true);
    expect(await verifySignature('wrong', headers['X-Digo-Signature'], raw, now().getTime())).toBe(false);
    expect(body.event).toBe('social.publish.requested');
    expect(body.content.text).toBe('We launched!\n\n#launch');
    expect(body.content.media).toMatchObject({ url: POSTER, content_type: 'image/png' });
    expect(body.callback?.url).toBe(CONFIG.callbackUrl);
    expect(body.targets.map((t) => `${t.brand_key}/${t.platform}`).sort()).toEqual([
      'digo_solution/facebook', 'digo_solution/linkedin', 'hulakzen/facebook', 'hulakzen/linkedin',
    ]);
    expect(new Set(body.targets.map((t) => t.idempotency_key)).size).toBe(4);
    // Accepted by the webhook is NOT published.
    const targets = await repo.listTargets(c.id);
    expect(targets.every((t) => t.status === 'publishing' && t.attempts === 1)).toBe(true);
    expect(repo.state.contents.find((x) => x.id === c.id)!.status).toBe('publishing');
    expect(repo.state.contents.find((x) => x.id === c.id)!.published_at).toBeNull();
  });

  it('Facebook succeeds and LinkedIn fails → Partially Published, tracked per platform', async () => {
    const c = approvedContent({ brands: ['HulakZen'], brand: 'HulakZen' });
    const { service, sent, repo, now } = setup();
    await service.requestPublish(LEAD, { content_id: c.id, mode: 'now' });
    const req = sent[0].body;
    const fb = req.targets.find((t) => t.platform === 'facebook')!;
    const li = req.targets.find((t) => t.platform === 'linkedin')!;
    const summary = await signedCallback(service, {
      request_id: req.request_id,
      content_id: c.id,
      results: [
        { target_id: fb.target_id, status: 'published', external_post_id: '123_456', external_url: 'https://facebook.com/123_456' },
        { target_id: li.target_id, status: 'failed', error: 'LinkedIn token expired' },
      ],
    }, now().getTime());
    expect(summary.applied).toBe(2);
    expect(summary.status).toBe('partially_published');
    const targets = await repo.listTargets(c.id);
    expect(targets.find((t) => t.platform === 'facebook')).toMatchObject({ status: 'published', external_post_id: '123_456' });
    expect(targets.find((t) => t.platform === 'linkedin')).toMatchObject({ status: 'failed', error_message: 'LinkedIn token expired' });
    const content = repo.state.contents.find((x) => x.id === c.id)!;
    expect(content.status).toBe('partially_published');
    expect(content.published_url).toBe('https://facebook.com/123_456');
  });

  it('never marks Published without a platform post id', async () => {
    const c = approvedContent({ brands: ['HulakZen'], brand: 'HulakZen', platforms: ['facebook'] });
    const { service, sent, repo, now } = setup();
    await service.requestPublish(LEAD, { content_id: c.id, mode: 'now' });
    const req = sent[0].body;
    await signedCallback(service, { request_id: req.request_id, content_id: c.id, results: [{ target_id: req.targets[0].target_id, status: 'published' }] }, now().getTime());
    const [t] = await repo.listTargets(c.id);
    expect(t.status).toBe('failed');
    expect(t.error_message).toMatch(/without a platform post id/);
    expect(repo.state.contents.find((x) => x.id === c.id)!.status).toBe('failed');
  });

  it('applies synchronous results returned by the webhook', async () => {
    const c = approvedContent({ brands: ['Digo Academy'], brand: 'Digo Academy', platforms: ['facebook'] });
    const { service, repo } = setup({
      respond: (p) => new Response(JSON.stringify({ results: p.targets.map((t) => ({ target_id: t.target_id, status: 'published', external_post_id: `fb-${t.brand_key}` })) }), { status: 200 }),
    });
    const r = await service.requestPublish(LEAD, { content_id: c.id, mode: 'now' });
    expect(r.status).toBe('published');
    expect((await repo.listTargets(c.id))[0]).toMatchObject({ status: 'published', external_post_id: 'fb-digo_academy' });
  });

  it('rejects unsigned, tampered and expired callbacks', async () => {
    const c = approvedContent();
    const { service, now } = setup();
    const raw = JSON.stringify({ content_id: c.id, results: [] });
    await expectPublishError(service.handleCallback(raw, null), 'UNAUTHORIZED');
    await expectPublishError(service.handleCallback(raw, await signBody('wrong-secret', raw, now().getTime())), 'UNAUTHORIZED');
    await expectPublishError(service.handleCallback(raw + ' ', await signBody('callback-secret', raw, now().getTime())), 'UNAUTHORIZED');
    await expectPublishError(service.handleCallback(raw, await signBody('callback-secret', raw, now().getTime() - 10 * 60_000)), 'UNAUTHORIZED');
  });
});

describe('publishing service — duplicates and safe retries', () => {
  it('refuses a second publish while the first is in flight, and skips published targets', async () => {
    const c = approvedContent({ brands: ['HulakZen'], brand: 'HulakZen' });
    const { service, sent, now } = setup();
    await service.requestPublish(LEAD, { content_id: c.id, mode: 'now' });
    await expectPublishError(service.requestPublish(LEAD, { content_id: c.id, mode: 'now' }), 'CONFLICT', /already publishing/);
    const req = sent[0].body;
    await signedCallback(service, {
      request_id: req.request_id,
      content_id: c.id,
      results: req.targets.map((t) => ({ target_id: t.target_id, status: 'published', external_post_id: `x-${t.platform}` })),
    }, now().getTime());
    await expectPublishError(service.requestPublish(LEAD, { content_id: c.id, mode: 'now' }), 'CONFLICT', /already published/);
    // Replayed callback is idempotent.
    const replay = await signedCallback(service, { request_id: req.request_id, content_id: c.id, results: [{ target_id: req.targets[0].target_id, status: 'failed', error: 'late' }] }, now().getTime());
    expect(replay.applied).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it('concurrent publish requests dispatch each target once', async () => {
    const c = approvedContent({ brands: ['HulakZen'], brand: 'HulakZen', platforms: ['facebook'] });
    const { service, sent } = setup();
    const results = await Promise.allSettled([
      service.requestPublish(LEAD, { content_id: c.id, mode: 'now' }),
      service.requestPublish(LEAD, { content_id: c.id, mode: 'now' }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(sent.flatMap((s) => s.body.targets)).toHaveLength(1);
  });

  it('a webhook error marks targets failed; retry re-sends the same idempotency keys up to the limit', async () => {
    const c = approvedContent({ brands: ['HulakZen'], brand: 'HulakZen', platforms: ['facebook'] });
    let fail = true;
    const { service, sent, repo } = setup({ respond: () => new Response('boom', { status: fail ? 500 : 202 }) });
    const first = await service.requestPublish(LEAD, { content_id: c.id, mode: 'now' });
    expect(first.status).toBe('failed');
    expect((await repo.listTargets(c.id))[0].error_message).toMatch(/HTTP 500/);
    await service.retry(LEAD, { content_id: c.id });
    expect(sent[1].body.targets[0].idempotency_key).toBe(sent[0].body.targets[0].idempotency_key);
    expect(sent[1].body.request_id).not.toBe(sent[0].body.request_id);
    expect(sent[1].body.trigger).toBe('retry');
    await service.retry(LEAD, { content_id: c.id });
    expect((await repo.listTargets(c.id))[0].attempts).toBe(3);
    await expectPublishError(service.retry(LEAD, { content_id: c.id }), 'CONFLICT', /retry limit/);
    fail = false;
    expect(sent).toHaveLength(3);
  });

  it('a network failure is recorded as failed (nothing is assumed published)', async () => {
    const c = approvedContent({ brands: ['HulakZen'], brand: 'HulakZen', platforms: ['linkedin'] });
    const { service, repo } = setup({ respond: () => { throw new TypeError('fetch failed'); } });
    const r = await service.requestPublish(LEAD, { content_id: c.id, mode: 'now' });
    expect(r.status).toBe('failed');
    expect((await repo.listTargets(c.id))[0].error_message).toMatch(/did not respond/);
  });

  it('ignores a failure for an older attempt but records a late success', async () => {
    const c = approvedContent({ brands: ['HulakZen'], brand: 'HulakZen', platforms: ['facebook'] });
    let status = 500;
    const { service, sent, repo, now } = setup({ respond: () => new Response('{}', { status }) });
    await service.requestPublish(LEAD, { content_id: c.id, mode: 'now' });
    status = 202;
    await service.retry(LEAD, { content_id: c.id });
    const [oldReq, newReq] = sent.map((s) => s.body);
    const ignored = await signedCallback(service, { request_id: oldReq.request_id, content_id: c.id, results: [{ target_id: oldReq.targets[0].target_id, status: 'failed', error: 'old' }] }, now().getTime());
    expect(ignored.ignored[0].reason).toMatch(/older attempt/);
    const late = await signedCallback(service, { request_id: oldReq.request_id, content_id: c.id, results: [{ target_id: oldReq.targets[0].target_id, status: 'published', external_post_id: 'p-1' }] }, now().getTime());
    expect(late.status).toBe('published');
    expect((await repo.listTargets(c.id))[0].external_post_id).toBe('p-1');
    expect(newReq.request_id).not.toBe(oldReq.request_id);
  });
});

describe('publishing service — scheduling', () => {
  it('schedules, dispatches when due, and can be cancelled before that', async () => {
    const c = approvedContent({ brands: ['Digo Solution'], brand: 'Digo Solution' });
    const { service, sent, repo, advance } = setup();
    await expectPublishError(service.requestPublish(LEAD, { content_id: c.id, mode: 'schedule', scheduled_for: '2026-03-01T09:00:00Z' }), 'VALIDATION', /future/);
    const r = await service.requestPublish(LEAD, { content_id: c.id, mode: 'schedule', scheduled_for: '2026-03-01T12:00:00Z' });
    expect(r.status).toBe('scheduled');
    expect(repo.state.contents.find((x) => x.id === c.id)!.planned_publish_at).toBe('2026-03-01T12:00:00.000Z');
    expect(await service.runDue()).toEqual({ dispatched: 0, timed_out: 0 });

    await service.cancelSchedule(LEAD, { content_id: c.id });
    expect((await repo.listTargets(c.id)).every((t) => t.status === 'cancelled')).toBe(true);
    expect(repo.state.contents.find((x) => x.id === c.id)!.status).toBe('approved');

    await service.requestPublish(LEAD, { content_id: c.id, mode: 'schedule', scheduled_for: '2026-03-01T12:00:00Z' });
    advance(2.5 * 3600_000);
    expect((await service.runDue()).dispatched).toBe(2);
    expect(sent[0].body.trigger).toBe('scheduled');
    expect(sent[0].body.requested_by).toMatchObject({ id: 'system' });
    expect(await service.runDue()).toEqual({ dispatched: 0, timed_out: 0 });
  });

  it('times out requests that never report back', async () => {
    const c = approvedContent({ brands: ['HulakZen'], brand: 'HulakZen', platforms: ['facebook'] });
    const { service, repo, advance } = setup();
    await service.requestPublish(LEAD, { content_id: c.id, mode: 'now' });
    advance(31 * 60_000);
    expect((await service.runDue()).timed_out).toBe(1);
    const [t] = await repo.listTargets(c.id);
    expect(t.status).toBe('failed');
    expect(t.error_message).toMatch(/No publishing result/);
  });
});

describe('aggregate status', () => {
  const t = (...s: SocialPublishTarget['status'][]) => s.map((status) => ({ status }));
  it('derives the content status from its targets', () => {
    expect(aggregatePublishStatus(t('published', 'published'))).toBe('published');
    expect(aggregatePublishStatus(t('published', 'failed'))).toBe('partially_published');
    expect(aggregatePublishStatus(t('failed', 'failed'))).toBe('failed');
    expect(aggregatePublishStatus(t('queued', 'queued'))).toBe('queued');
    expect(aggregatePublishStatus(t('publishing', 'published'))).toBe('publishing');
    expect(aggregatePublishStatus(t('scheduled', 'cancelled'))).toBe('scheduled');
    expect(aggregatePublishStatus(t('cancelled'))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Media and HTTP handler
// ---------------------------------------------------------------------------

describe('media resolvers', () => {
  it('re-signs Supabase Storage objects with the service role and passes other https URLs through', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ signedURL: '/object/sign/blog-images/dm-assets/a%20b.png?token=t' }), { status: 200, headers: { 'content-type': 'application/json' } }));
    const resolver = createSupabaseStorageMediaResolver({ supabaseUrl: 'https://proj.supabase.co', serviceRoleKey: 'srk', fetch: fetchMock, now: () => new Date('2026-03-01T00:00:00Z') });
    const media = await resolver.resolve('https://proj.supabase.co/storage/v1/object/public/blog-images/dm-assets/a%20b.png', 'a b.png');
    expect(media.url).toBe('https://proj.supabase.co/storage/v1/object/sign/blog-images/dm-assets/a%20b.png?token=t');
    expect(media.expires_at).toBe('2026-03-01T01:00:00.000Z');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://proj.supabase.co/storage/v1/object/sign/blog-images/dm-assets/a%20b.png');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer srk');
    expect((await resolver.resolve('https://cdn.example.com/x.jpg', null)).url).toBe('https://cdn.example.com/x.jpg');
    await expect(resolver.resolve('http://cdn.example.com/x.jpg', null)).rejects.toThrow(/https/);
  });
});

describe('social-publish HTTP handler', () => {
  it('routes callbacks by signature, the scheduler by cron secret, and CRM actions by identity', async () => {
    const c = approvedContent();
    const { service } = setup();
    const handler = createSocialPublishHandler({
      service,
      corsOrigins: ['https://crm.example.com'],
      cronSecret: 'cron-secret',
      resolveActor: async (token) => {
        if (token === 'lead-token') return LEAD;
        if (token === 'sales-token') return { ...EMP_A, id: 's', departmentCode: 'sales' };
        throw new PublishError(401, 'UNAUTHORIZED', 'Sign in again.');
      },
    });
    const post = (pathName: string, body: unknown, headers: Record<string, string> = {}) =>
      handler(new Request(`https://x.supabase.co/functions/v1/social-publish${pathName}`, { method: 'POST', headers, body: JSON.stringify(body) }));

    expect((await post('/callback', { content_id: c.id, results: [] })).status).toBe(401);
    expect((await post('/run-due', {}, { 'x-cron-secret': 'nope' })).status).toBe(401);
    expect((await post('/run-due', {}, { 'x-cron-secret': 'cron-secret' })).status).toBe(200);
    expect((await post('', { action: 'status' })).status).toBe(401);
    expect((await post('', { action: 'status' }, { 'x-google-access-token': 'sales-token' })).status).toBe(403);
    expect((await post('', { action: 'status' }, { 'x-google-access-token': 'lead-token', origin: 'https://evil.example.com' })).status).toBe(403);
    const ok = await post('', { action: 'status' }, { 'x-google-access-token': 'lead-token', origin: 'https://crm.example.com' });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://crm.example.com');
    expect(((await ok.json()) as { data: { configured: boolean } }).data.configured).toBe(true);
    const pub = await post('', { action: 'request', content_id: c.id, mode: 'now' }, { 'x-google-access-token': 'lead-token' });
    expect(pub.status).toBe(200);
  });
});

describe('dev API publishing service (JSON store)', () => {
  it('persists targets and statuses in .local-dm-db.json and reports not configured by default', async () => {
    const c = approvedContent();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-pub-'));
    const dbPath = path.join(dir, 'db.json');
    writeDmDb(dbPath, state);
    const unconfigured = createDevPublishingService({ dbPath });
    expect(unconfigured.status().configured).toBe(false);

    const service = createDevPublishingService({ dbPath, publish: CONFIG });
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response('{}', { status: 202 })) as typeof fetch;
    try {
      await service.requestPublish(LEAD, { content_id: c.id, mode: 'now' });
    } finally {
      globalThis.fetch = realFetch;
    }
    const saved = readDmDb(dbPath);
    expect(saved.publish_targets).toHaveLength(4);
    expect(saved.contents.find((x) => x.id === c.id)!.status).toBe('publishing');
    expect(saved.activities.some((a) => a.action === 'content.publish_requested')).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
