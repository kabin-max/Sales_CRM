import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assembleArticleHtml,
  BlogAiError,
  BlogAiService,
  bedrockModelIdForRegion,
  checkArticleQuality,
  createBedrockTextModel,
  markdownToHtml,
  DEFAULT_INSTRUCTIONS,
  parseModelJson,
  parseSectionAnswer,
  readBlogAiConfig,
  validateBrief,
  validatePlan,
  validateSection,
  validateSeo,
  type BlogBrief,
  type BlogTextModel,
} from '../../../supabase/functions/_shared/marketing/blogAi.ts';
import { createBlogAiHandler } from '../../../supabase/functions/_shared/marketing/blogAiHandler.ts';
import {
  EMPTY_BRIEF,
  generateDraft,
  loadSavedDraft,
  regenerateSection,
  saveDraft,
  toEditorPayload,
  transferBlocker,
  type BlogDraft,
  type GenerationProgress,
} from '../marketing/blogAutomation';

const BRIEF: BlogBrief = {
  ...EMPTY_BRIEF,
  topic: 'Cutting AWS costs for startups',
  primary_keyword: 'aws cost optimization',
  secondary_keywords: ['cloud costs'],
  website: 'digo_solution',
  length: 'short',
};

const MARKETER = { id: 'u1', departmentCode: 'marketing', orgRole: 'employee' as const };
const SALES = { id: 'u2', departmentCode: 'sales', orgRole: 'employee' as const };

const PLAN_JSON = {
  titles: ['AWS Cost Optimization: A Startup Guide', 'Cut Your AWS Bill'],
  search_intent: 'Founders want practical ways to lower AWS spend.',
  outline: [
    { heading: 'Why AWS bills grow', subheadings: [], key_points: ['idle resources'] },
    { heading: 'Quick wins', subheadings: ['Rightsizing'], key_points: ['rightsizing'] },
    { heading: 'FAQ', subheadings: [], key_points: [] },
    { heading: 'Next steps', subheadings: [], key_points: ['talk to us'] },
  ],
};

const longText = (topic: string) =>
  `AWS cost optimization starts with knowing where money goes. ${'Teams review usage, remove idle resources and plan capacity with care. '.repeat(6)}\n\n### ${topic}\n\n- Turn off idle instances\n- Use **savings plans**\n\nSee [the docs](https://example.com/docs) for details.`;

function fakeModel(handler: (prompt: string) => string | Promise<string>): BlogTextModel & { calls: string[] } {
  const calls: string[] = [];
  return {
    label: 'fake',
    calls,
    async complete(_system, prompt) {
      calls.push(prompt);
      return handler(prompt);
    },
  };
}

function smartModel() {
  return fakeModel((prompt) => {
    if (prompt.includes('Create the plan')) return '```json\n' + JSON.stringify(PLAN_JSON) + '\n```';
    if (prompt.includes('Write section')) {
      const heading = /Write section \d+ of \d+: "([^"]+)"/.exec(prompt)?.[1] ?? 'Section';
      return JSON.stringify({ heading, body_markdown: longText(heading) });
    }
    return JSON.stringify({
      meta_title: 'AWS Cost Optimization for Startups: A Practical Guide to Lower Bills',
      meta_description: 'Learn AWS cost optimization for startups: remove idle resources, rightsize workloads and use savings plans to cut your cloud bill without slowing down.',
      slug: 'AWS Cost Optimization Guide!!',
      excerpt: 'Practical ways to lower AWS spend.',
      faqs: [{ question: 'What is AWS cost optimization?', answer: 'It is the practice of lowering spend. Read https://evil.example.com now.' }],
      cta: 'Talk to the Digo Solution team about your AWS bill.',
      image_prompt: 'A clean illustration of a cloud with a downward cost graph, blue palette, no text',
      image_alt: 'Illustration of falling cloud costs',
      featured_image_description: 'A cloud with a falling graph',
      internal_links: [{ anchor_text: 'DevOps services', target_topic: 'Digo DevOps services page' }],
      external_sources: [{ description: 'AWS Cost Explorer documentation https://aws.amazon.com', source_type: 'official docs' }],
    });
  });
}

const CONFIGURED = readBlogAiConfig((k) => ({ AWS_ACCESS_KEY_ID: 'AK', AWS_SECRET_ACCESS_KEY: 'SK', AWS_REGION: 'ap-south-1' } as Record<string, string>)[k]);

// ---------------------------------------------------------------------------
// Validation and sanitizing
// ---------------------------------------------------------------------------

describe('blog AI — input validation and output sanitizing', () => {
  it('validates the brief', () => {
    expect(() => validateBrief({ primary_keyword: 'x' })).toThrow(/topic is required/);
    expect(() => validateBrief({ topic: 'x' })).toThrow(/Primary SEO keyword is required/);
    const b = validateBrief({ topic: ' T ', primary_keyword: 'k', secondary_keywords: 'a, b ,, c', website: 'nope', length: 'huge' });
    expect(b).toMatchObject({ topic: 'T', secondary_keywords: ['a', 'b', 'c'], website: 'digo_solution', length: 'medium', language: 'English' });
  });

  it('parses JSON from fenced or chatty model output and rejects junk', () => {
    expect(parseModelJson('Here you go:\n```json\n{"a":1}\n``` thanks')).toEqual({ a: 1 });
    expect(() => parseModelJson('no json here')).toThrow(BlogAiError);
    expect(() => parseModelJson('[1,2]')).toThrow(BlogAiError);
  });

  it('repairs raw line breaks inside JSON strings', () => {
    expect(parseModelJson('```json\n{\n "a": "one\n\n- two\t\\"x\\"",\n "b": 2\n}\n```')).toEqual({ a: 'one\n\n- two\t"x"', b: 2 });
  });

  it('repairs closing brackets in the wrong order, but not other damage', () => {
    expect(parseModelJson('{"outline":[{"heading":"A ]}","key_points":["x","y"}]]}')).toEqual({ outline: [{ heading: 'A ]}', key_points: ['x', 'y'] }] });
    expect(() => parseModelJson('{"a":[1,2,{"b" 3}]}')).toThrow(BlogAiError);
  });

  it('reads a section sent as Markdown, fenced Markdown or JSON', () => {
    const want = { heading: 'Intro', body_markdown: 'Text {with} braces.\n\n- one' };
    expect(parseSectionAnswer('Text {with} braces.\n\n- one', 'Intro')).toEqual(want);
    expect(parseSectionAnswer('```markdown\n## Intro\n\nText {with} braces.\n\n- one\n```', 'Intro')).toEqual(want);
    expect(parseSectionAnswer('{"heading":"Other","body_markdown":"Text {with} braces.\n\n- one"}', 'Intro')).toEqual(want);
  });

  it('uses the standard instructions and audience when they are left empty', () => {
    expect(EMPTY_BRIEF.instructions).toBe(DEFAULT_INSTRUCTIONS);
    expect(validateBrief({ topic: 't', primary_keyword: 'k', instructions: ' ' })).toMatchObject({ instructions: DEFAULT_INSTRUCTIONS, audience: expect.stringContaining('Business owners') });
    expect(validateBrief({ topic: 't', primary_keyword: 'k', instructions: 'Mine', audience: 'CTOs' })).toMatchObject({ instructions: 'Mine', audience: 'CTOs' });
  });

  it('flags invented customer stories', () => {
    const r = checkArticleQuality({ title: 't', meta_title: '', meta_description: '', slug: 's', primary_keyword: 'k', length: 'short', sections: [{ heading: 'A', markdown: 'For instance, a leading e-commerce company cut its processing time.' }] });
    expect(r.claims_to_verify).toHaveLength(1);
  });

  it('validates the plan and keeps FAQs out of the outline', () => {
    const plan = validatePlan(PLAN_JSON as unknown as Record<string, unknown>);
    expect(plan.titles).toHaveLength(2);
    expect(plan.outline.map((o) => o.heading)).toEqual(['Why AWS bills grow', 'Quick wins', 'Next steps']);
    expect(() => validatePlan({ titles: [], outline: [] })).toThrow(/usable/);
  });

  it('converts markdown to safe HTML: escapes tags, strips links, keeps H2 for sections', () => {
    const html = markdownToHtml('# Big\n\nHello <script>alert(1)</script> **bold** and *it*.\n\n- one\n- [two](https://x.com)\n\n1. a\n2. b\n\nVisit https://spam.example.com today');
    expect(html).toContain('<h3>Big</h3>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<em>it</em>');
    expect(html).toContain('<ul><li>one</li><li>two</li></ul>');
    expect(html).toContain('<ol><li>a</li><li>b</li></ol>');
    expect(html).not.toMatch(/https?:\/\//);
    const article = assembleArticleHtml({ sections: [{ heading: 'Intro & <why>', markdown: 'Text' }], faqs: [{ question: 'Q?', answer: 'A.' }], cta: 'Call us' });
    expect(article).toContain('<h2>Intro &amp; &lt;why&gt;</h2>');
    expect(article).toContain('<h2>Frequently Asked Questions</h2>\n<h3>Q?</h3>');
    expect(article).toContain('<p><strong>Call us</strong></p>');
    expect(article).not.toContain('<h1>');
  });

  it('rejects near-empty sections and validates SEO lengths, slug and URLs', () => {
    expect(() => validateSection({ heading: 'H', body_markdown: 'too short' }, 'H')).toThrow(/too little/);
    const seo = validateSeo(
      { meta_title: 'x'.repeat(30) + ' ' + 'y'.repeat(40), meta_description: 'word '.repeat(60), slug: 'Hello World!! Ünïcode', external_sources: [{ description: 'See https://a.b', source_type: 'docs' }], faqs: [{ question: 'Q', answer: 'A [link](https://x.y)' }] },
      'Title',
      'kw'
    );
    expect(seo.meta_title.length).toBeLessThanOrEqual(60);
    expect(seo.meta_description.length).toBeLessThanOrEqual(160);
    expect(seo.slug).toBe('hello-world-unicode');
    expect(seo.external_sources[0].description).toBe('See');
    expect(seo.faqs[0].answer).toBe('A link');
  });

  it('flags keyword stuffing, unsupported statistics and weak metadata', () => {
    const report = checkArticleQuality({
      title: 'Cloud',
      meta_title: 'Short',
      meta_description: 'Too short',
      slug: 'cloud',
      primary_keyword: 'aws cost optimization',
      length: 'short',
      sections: [
        { heading: 'Intro', markdown: 'aws cost optimization '.repeat(30) },
        { heading: 'Proof', markdown: 'According to a recent study, 73% of companies overspend on cloud.' },
      ],
    });
    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c.ok]));
    expect(byId['kw-density']).toBe(false);
    expect(byId['claims']).toBe(false);
    expect(byId['meta-title']).toBe(false);
    expect(byId['kw-title']).toBe(false);
    expect(report.claims_to_verify[0]).toMatch(/73%/);
    expect(report.score).toBeLessThan(60);
  });

  it('keeps headings, paragraphs and lists separate after a section is stripped of links', () => {
    const body = '### Initial setup\n\nTo begin, start with the setup and see [the docs](https://x.com/a) for the details your team needs.\n\n1. Create an account\n2. Set up roles\n\n### Best practices\n\nWork together on every change and review it as a team before it ships to production.\n\n- Version control\n- Documentation';
    const sec = validateSection({ heading: 'Setup', body_markdown: body }, 'Setup');
    expect(sec.markdown).toContain('### Initial setup\n\nTo begin');
    const html = assembleArticleHtml({ sections: [sec] });
    expect(html).toBe(`<h2>Setup</h2>\n${sec.html}`);
    expect(html).toContain('<h3>Initial setup</h3>\n<p>To begin');
    expect(html).toContain('<ol><li>Create an account</li><li>Set up roles</li></ol>\n<h3>Best practices</h3>');
    expect(html).toContain('<ul><li>Version control</li><li>Documentation</li></ul>');
    expect(html).not.toMatch(/#|https?:/);
  });
});

// ---------------------------------------------------------------------------
// Service and provider
// ---------------------------------------------------------------------------

describe('blog AI service', () => {
  it('reports not configured without credentials and refuses to generate', async () => {
    const svc = new BlogAiService({ config: readBlogAiConfig(() => undefined) });
    expect(svc.status()).toMatchObject({ configured: false, image_generation: false });
    expect(svc.status().missing).toEqual(['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'BLOG_AI_REGION / AWS_REGION']);
    await expect(svc.run(MARKETER, { action: 'plan', brief: BRIEF })).rejects.toMatchObject({ code: 'AI_NOT_CONFIGURED' });
    await expect(svc.run(MARKETER, { action: 'image', prompt: 'x' })).rejects.toMatchObject({ code: 'IMAGE_NOT_CONFIGURED' });
  });

  it('is limited to Marketing and Admins', async () => {
    const svc = new BlogAiService({ config: CONFIGURED, text: smartModel() });
    await expect(svc.run(SALES, { action: 'status' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(svc.run({ id: 'a', departmentCode: 'admin', orgRole: 'admin' }, { action: 'status' })).resolves.toMatchObject({ configured: true });
  });

  it('generates plan, sections and SEO with validated output', async () => {
    const model = smartModel();
    const svc = new BlogAiService({ config: CONFIGURED, text: model });
    const plan = (await svc.run(MARKETER, { action: 'plan', brief: BRIEF })) as { outline: unknown[] };
    expect(plan.outline).toHaveLength(3);
    expect(model.calls[0]).toContain('Primary keyword: aws cost optimization');
    const sec = (await svc.run(MARKETER, { action: 'section', brief: BRIEF, title: 'T', outline: plan.outline, index: 1 })) as { html: string; markdown: string };
    expect(sec.html).toContain('<h3>Quick wins</h3>');
    expect(sec.markdown).not.toContain('https://');
    await expect(svc.run(MARKETER, { action: 'section', brief: BRIEF, title: 'T', outline: plan.outline, index: 9 })).rejects.toMatchObject({ code: 'VALIDATION' });
    const seo = (await svc.run(MARKETER, { action: 'seo', brief: BRIEF, title: 'T', headings: ['a'], intro: 'x' })) as { slug: string; faqs: Array<{ answer: string }> };
    expect(seo.slug).toBe('aws-cost-optimization-guide');
    expect(seo.faqs[0].answer).not.toContain('http');
  });

  it('retries once on malformed output, then reports a clear error', async () => {
    let n = 0;
    const flaky = fakeModel(() => (++n === 1 ? 'sorry, no json' : JSON.stringify(PLAN_JSON)));
    const svc = new BlogAiService({ config: CONFIGURED, text: flaky });
    await expect(svc.run(MARKETER, { action: 'plan', brief: BRIEF })).resolves.toBeTruthy();
    expect(flaky.calls[1]).toContain('Return valid JSON only.');
    const broken = new BlogAiService({ config: CONFIGURED, text: fakeModel(() => 'nope') });
    await expect(broken.run(MARKETER, { action: 'plan', brief: BRIEF })).rejects.toMatchObject({ code: 'AI_INVALID_OUTPUT' });
  });

  it('warns when the AI does not recognise the product, and ignores a failed check', async () => {
    const run = (answer: string) =>
      new BlogAiService({ config: CONFIGURED, text: fakeModel((p) => (p.includes('Create the plan') ? JSON.stringify(PLAN_JSON) : answer)) }).run(MARKETER, { action: 'plan', brief: { ...BRIEF, topic: 'AWS Egro for startups' } }) as Promise<{ topic_warning?: string }>;
    expect((await run('{"names":[{"name":"AWS Egro","what_it_is":"UNKNOWN","real":false}]}')).topic_warning).toContain('"AWS Egro"');
    expect((await run('{"names":[{"name":"Amazon EKS","what_it_is":"Managed Kubernetes","real":true}]}')).topic_warning).toBeUndefined();
    expect((await run('{"names":[{"name":"Not In Topic","what_it_is":"UNKNOWN","real":false}]}')).topic_warning).toBeUndefined();
    expect((await run('not json')).topic_warning).toBeUndefined();
  });

  it('asks once for a longer meta description when it is too short', async () => {
    const longer = 'x'.repeat(140);
    const model = fakeModel((p) => JSON.stringify({ meta_description: p.includes('is too short') ? longer : 'Short one.' }));
    const svc = new BlogAiService({ config: CONFIGURED, text: model });
    await expect(svc.run(MARKETER, { action: 'seo', brief: BRIEF, title: 'T', headings: [], intro: '' })).resolves.toMatchObject({ meta_description: longer });
    expect(model.calls).toHaveLength(2);
  });

  it('rate-limits each user', async () => {
    const svc = new BlogAiService({ config: CONFIGURED, text: smartModel(), rateLimit: 2 });
    await svc.run(MARKETER, { action: 'plan', brief: BRIEF });
    await svc.run(MARKETER, { action: 'plan', brief: BRIEF });
    await expect(svc.run(MARKETER, { action: 'plan', brief: BRIEF })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('calls Bedrock Converse with a signed request and the regional inference profile', async () => {
    expect(bedrockModelIdForRegion('amazon.nova-lite-v1:0', 'ap-south-1')).toBe('apac.amazon.nova-lite-v1:0');
    expect(bedrockModelIdForRegion('anthropic.claude-x', 'us-east-1')).toBe('anthropic.claude-x');
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ output: { message: { content: [{ text: '{"ok":true}' }] } } }), { status: 200 }));
    const model = createBedrockTextModel(CONFIGURED, fetchMock)!;
    expect(await model.complete('SYS', 'PROMPT', { maxTokens: 100, temperature: 0.2 })).toBe('{"ok":true}');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://bedrock-runtime.ap-south-1.amazonaws.com/model/apac.amazon.nova-lite-v1%3A0/converse');
    expect((init.headers as Record<string, string>).Authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AK\//);
    const body = JSON.parse(String(init.body));
    expect(body.system[0].text).toBe('SYS');
    expect(body.inferenceConfig).toEqual({ maxTokens: 100, temperature: 0.2 });
    const busy = createBedrockTextModel(CONFIGURED, async () => new Response('x', { status: 429 }))!;
    await expect(busy.complete('s', 'p', { maxTokens: 1, temperature: 0 })).rejects.toMatchObject({ code: 'AI_BUSY' });
  });

  it('serves the Edge Function handler with identity and CORS checks', async () => {
    const handler = createBlogAiHandler({
      service: new BlogAiService({ config: CONFIGURED, text: smartModel() }),
      corsOrigins: ['https://crm.example.com'],
      resolveActor: async (t) => {
        if (t !== 'tok') throw new BlogAiError(401, 'UNAUTHORIZED', 'Sign in');
        return { id: 'u1', email: 'u@d.com', fullName: 'U', departmentCode: 'marketing', orgRole: 'employee' };
      },
    });
    const call = (headers: Record<string, string>) => handler(new Request('https://x/functions/v1/blog-ai', { method: 'POST', headers, body: JSON.stringify({ action: 'status' }) }));
    expect((await call({})).status).toBe(401);
    expect((await call({ 'x-google-access-token': 'tok', origin: 'https://evil.com' })).status).toBe(403);
    const ok = await call({ 'x-google-access-token': 'tok', origin: 'https://crm.example.com' });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://crm.example.com');
  });
});

// ---------------------------------------------------------------------------
// Browser workflow
// ---------------------------------------------------------------------------

function fakeClient() {
  const svc = new BlogAiService({ config: CONFIGURED, text: smartModel(), rateLimit: 1000 });
  return {
    plan: vi.fn((b: BlogBrief) => svc.run(MARKETER, { action: 'plan', brief: b }) as never),
    section: vi.fn((b: BlogBrief, title: string, outline: unknown, index: number, instruction = '') =>
      svc.run(MARKETER, { action: 'section', brief: b, title, outline, index, instruction }) as never),
    seo: vi.fn((b: BlogBrief, title: string, headings: string[], intro: string) => svc.run(MARKETER, { action: 'seo', brief: b, title, headings, intro }) as never),
  };
}

describe('blog automation workflow (browser side)', () => {
  beforeEach(() => window.localStorage.clear());

  it('generates the whole draft with progress, then maps it onto the editor fields', async () => {
    const client = fakeClient();
    const progress: GenerationProgress[] = [];
    const draft = await generateDraft(client, BRIEF, (_d, p) => progress.push(p));
    expect(client.section).toHaveBeenCalledTimes(3);
    expect(progress[0].step).toBe('plan');
    expect(progress.at(-1)).toMatchObject({ step: 'done', done: 5, total: 5 });
    expect(draft.sections.every((s) => s.state === 'done')).toBe(true);
    expect(transferBlocker(draft)).toBeNull();

    const payload = toEditorPayload({ ...draft, featured_image_url: 'https://cdn/x.png' });
    expect(payload.title).toBe('AWS Cost Optimization: A Startup Guide');
    expect(payload.slug).toBe('aws-cost-optimization-guide');
    expect(payload.content.startsWith('<h2>Why AWS bills grow</h2>')).toBe(true);
    expect(payload.content).toContain('Frequently Asked Questions');
    expect(payload.content).not.toMatch(/https?:\/\//);
    expect(payload).toMatchObject({ focus_keyword: 'aws cost optimization', show_on_solution: true, show_on_academy: false, featured_image_url: 'https://cdn/x.png', featured_image_alt: 'Illustration of falling cloud costs' });
    expect(toEditorPayload({ ...draft, brief: { ...BRIEF, website: 'both' } })).toMatchObject({ show_on_solution: true, show_on_academy: true });
  });

  it('keeps finished work when one section fails and lets the user regenerate it', async () => {
    const client = fakeClient();
    client.section.mockImplementationOnce(() => Promise.reject(new Error('AI busy')) as never);
    const draft = await generateDraft(client, BRIEF, () => undefined);
    expect(draft.sections[0]).toMatchObject({ state: 'error', error: 'AI busy' });
    expect(draft.sections[1].state).toBe('done');
    expect(transferBlocker(draft)).toMatch(/failed/);
    const fixed = await regenerateSection(client, draft, 0, 'add an example');
    expect(fixed.sections[0].state).toBe('done');
    expect(client.section).toHaveBeenLastCalledWith(BRIEF, draft.title, expect.any(Array), 0, 'add an example');
    expect(transferBlocker(fixed)).toBeNull();
  });

  it('surfaces a planning failure', async () => {
    const client = fakeClient();
    client.plan.mockImplementationOnce(() => Promise.reject(new Error('AI provider not configured')) as never);
    await expect(generateDraft(client, BRIEF, () => undefined)).rejects.toThrow(/not configured/);
  });

  it('can stop after the current step', async () => {
    const client = fakeClient();
    let stop = false;
    const draft = await generateDraft(client, BRIEF, (_d, p) => {
      if (p.step === 'section' && p.done === 2) stop = true;
    }, () => stop);
    expect(client.section).toHaveBeenCalledTimes(1);
    expect(draft.sections.filter((s) => s.state === 'pending')).toHaveLength(2);
  });

  it('persists the working draft per user and recovers an interrupted one', async () => {
    const draft = await generateDraft(fakeClient(), BRIEF, () => undefined);
    const interrupted: BlogDraft = { ...draft, sections: draft.sections.map((s, i) => (i === 2 ? { ...s, state: 'generating', markdown: '' } : s)) };
    saveDraft('u1', interrupted);
    expect(loadSavedDraft('u2')).toBeNull();
    const loaded = loadSavedDraft('u1')!;
    expect(loaded.title).toBe(draft.title);
    expect(loaded.sections[2]).toMatchObject({ state: 'error', error: 'Interrupted' });
    saveDraft('u1', null);
    expect(loadSavedDraft('u1')).toBeNull();
  });
});
