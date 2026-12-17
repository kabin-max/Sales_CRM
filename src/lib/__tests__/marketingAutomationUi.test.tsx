/**
 * UI flows for the two automation modules, rendered with the real pages:
 *   - Create Blog → Blog Automation → generate → edit → insert → Save Draft
 *     (through the existing cmsService.saveBlog).
 *   - Social Media Content → "Publishing Integration Not Configured" → create a
 *     multi-brand, multi-platform draft through the form.
 */
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '@/types/crm';

const authState: { profile: Profile | null } = { profile: null };
vi.mock('@/context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAuth: () => ({ user: authState.profile, profile: authState.profile, isLoading: false, loading: false }),
}));

const ai = vi.hoisted(() => ({
  status: vi.fn(),
  plan: vi.fn(),
  section: vi.fn(),
  seo: vi.fn(),
  image: vi.fn(),
}));
vi.mock('@/lib/marketing/blogAiClient', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/lib/marketing/blogAiClient')>();
  return { ...orig, blogAiClient: ai };
});

import { BlogEditorPage } from '@/pages/marketing/BlogEditorPage';
import { SocialContentPage } from '@/pages/marketing/SocialContentPage';
import { ToastProvider } from '@/context/ToastContext';
import { cmsService } from '@/lib/cmsService';
import { setAuthenticatedActorProfile } from '@/lib/crmStore';
import { resetLocalDmState } from '@/lib/marketing/dmService';
import { seedCmsTestState, seedCrmTestState, TEST_USERS } from './testFixtures';

const nowIso = new Date().toISOString();
const LEAD = {
  id: TEST_USERS.MARKETING_AAYUSHA,
  email: 'aayusha@digosolution.com',
  full_name: 'Aayusha',
  fullName: 'Aayusha',
  role: 'marketing',
  department_code: 'marketing',
  department_id: 'marketing',
  org_role: 'team_lead',
  status: 'active',
  created_at: nowIso,
  updated_at: nowIso,
} as unknown as Profile;

const SECTION_TEXT =
  'AWS cost optimization begins with visibility into spend. ' + 'Teams review usage and remove idle resources every week. '.repeat(5);

let container: HTMLDivElement;
let root: Root;

async function render(path: string, element: React.ReactElement, routePath: string) {
  container = document.createElement('div');
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <ToastProvider>
          <Routes>
            <Route path={routePath} element={element} />
            <Route path="/marketing/blogs" element={<div>Blog Library</div>} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    );
  });
  await flush();
}

async function flush(ms = 20) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

function button(text: string | RegExp): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll('button')).find((b) =>
    typeof text === 'string' ? b.textContent?.trim().includes(text) : text.test(b.textContent ?? '')
  );
  if (!found) throw new Error(`button "${text}" not found in: ${container.textContent?.slice(0, 400)}`);
  return found as HTMLButtonElement;
}

async function click(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
  await flush();
}

async function type(selector: string, value: string) {
  const el = container.querySelector(selector) as HTMLInputElement | HTMLTextAreaElement | null;
  if (!el) throw new Error(`${selector} not found`);
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
});

beforeEach(async () => {
  await seedCrmTestState();
  seedCmsTestState();
  resetLocalDmState();
  window.localStorage.removeItem(`digo_blog_automation_v1:${LEAD.id}`);
  authState.profile = LEAD;
  setAuthenticatedActorProfile(LEAD);
  ai.status.mockResolvedValue({ configured: true, provider: 'bedrock', model: 'fake model', image_generation: false, missing: [] });
  ai.plan.mockResolvedValue({
    titles: ['AWS Cost Optimization for Startups', 'Lower Your AWS Bill'],
    search_intent: 'Practical savings',
    outline: [
      { heading: 'Why bills grow', subheadings: [], key_points: [] },
      { heading: 'Quick wins', subheadings: [], key_points: [] },
      { heading: 'Next steps', subheadings: [], key_points: [] },
    ],
  });
  ai.section.mockImplementation(async (_b: unknown, _t: string, outline: Array<{ heading: string }>, index: number) => ({
    heading: outline[index].heading,
    markdown: SECTION_TEXT,
    html: `<p>${SECTION_TEXT}</p>`,
    word_count: 60,
  }));
  ai.seo.mockResolvedValue({
    meta_title: 'AWS Cost Optimization for Startups: Practical Guide',
    meta_description: 'Learn AWS cost optimization for startups with practical steps to remove idle resources and lower your monthly cloud bill without slowing teams down.',
    slug: 'aws-cost-optimization-startups',
    excerpt: 'Practical savings.',
    faqs: [{ question: 'Where do I start?', answer: 'Start with Cost Explorer.' }],
    cta: 'Talk to Digo Solution.',
    image_prompt: 'Cloud and falling graph, no text',
    image_alt: 'Falling cloud costs',
    featured_image_description: 'Cloud graph',
    internal_links: [],
    external_sources: [],
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  authState.profile = null;
  setAuthenticatedActorProfile(null);
  vi.restoreAllMocks();
});

describe('Create Blog → Blog Automation', () => {
  it('generates a draft, regenerates a section, inserts it into the editor and saves it as a draft', async () => {
    const save = vi.spyOn(cmsService, 'saveBlog').mockResolvedValue({} as never);
    await render('/marketing/blogs/new', <BlogEditorPage />, '/marketing/blogs/new');

    await click(button('Blog Automation'));
    expect(container.querySelector('[aria-label="Blog Automation"]')).not.toBeNull();
    expect(container.textContent).toContain('Model: fake model');

    // Validation before calling the AI.
    await click(button('Generate draft'));
    expect(container.textContent).toContain('Enter the blog topic.');
    expect(ai.plan).not.toHaveBeenCalled();

    await type('#ba-topic', 'AWS savings for startups');
    await type('#ba-kw', 'aws cost optimization');
    await type('#ba-kw2', 'cloud costs, finops');
    await click(button('Generate draft'));
    await flush(50);

    expect(ai.plan).toHaveBeenCalledWith(expect.objectContaining({ topic: 'AWS savings for startups', primary_keyword: 'aws cost optimization', secondary_keywords: ['cloud costs', 'finops'] }));
    expect(ai.section).toHaveBeenCalledTimes(3);
    expect(ai.seo).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Content quality check');
    expect((container.querySelector('[aria-label="Article title"]') as HTMLInputElement).value).toBe('AWS Cost Optimization for Startups');

    // Edit the title and one section, regenerate another.
    await type('[aria-label="Article title"]', 'AWS Cost Optimization: The Startup Playbook');
    await type('[aria-label="Section 1 text"]', SECTION_TEXT + ' Edited by the marketer.');
    await type('[aria-label="Instruction for section 2"]', 'add a checklist');
    const regen = Array.from(container.querySelectorAll('button')).filter((b) => b.textContent?.includes('Regenerate') && !b.textContent.includes('SEO'))[1] as HTMLButtonElement;
    await click(regen);
    expect(ai.section).toHaveBeenLastCalledWith(expect.anything(), 'AWS Cost Optimization: The Startup Playbook', expect.any(Array), 1, 'add a checklist');

    // Preview, then transfer.
    await click(button('Preview'));
    expect(container.querySelector('article h1')?.textContent).toBe('AWS Cost Optimization: The Startup Playbook');
    await click(button('Insert into Blog Editor'));
    expect(container.querySelector('[aria-label="Blog Automation"]')).toBeNull();
    expect((container.querySelector('[aria-label="Blog title"]') as HTMLInputElement).value).toBe('AWS Cost Optimization: The Startup Playbook');
    expect((container.querySelector('[aria-label="URL slug"]') as HTMLInputElement).value).toBe('aws-cost-optimization-startups');
    const editorHtml = (container.querySelector('[aria-label="Blog content"]') as HTMLElement).innerHTML;
    expect(editorHtml).toContain('<h2>Why bills grow</h2>');
    expect(editorHtml).toContain('Edited by the marketer.');
    expect(editorHtml).toContain('Frequently Asked Questions');

    // The existing Save Draft button stores it (nothing is published automatically).
    await click(button(/^Save Draft$/));
    expect(save).toHaveBeenCalledTimes(1);
    const [post] = save.mock.calls[0];
    expect(post).toMatchObject({
      title: 'AWS Cost Optimization: The Startup Playbook',
      slug: 'aws-cost-optimization-startups',
      status: 'draft',
      meta_title: 'AWS Cost Optimization for Startups: Practical Guide',
      show_on_solution: true,
      show_on_academy: false,
    });
    expect(String(post.content)).toContain('<h2>Quick wins</h2>');
    expect(container.textContent).toContain('Blog Library');
  });

  it('shows a clear state when the AI provider is not configured and keeps manual editing available', async () => {
    ai.status.mockResolvedValue({ configured: false, provider: null, model: null, image_generation: false, missing: ['AWS_ACCESS_KEY_ID'] });
    await render('/marketing/blogs/new', <BlogEditorPage />, '/marketing/blogs/new');
    await click(button('Blog Automation'));
    expect(container.textContent).toContain('AI provider not configured');
    expect(container.textContent).toContain('AWS_ACCESS_KEY_ID');
    expect(button('Generate draft').disabled).toBe(true);
  });

  it('reports a generation error and keeps the brief', async () => {
    ai.plan.mockRejectedValueOnce(new Error('The AI service is busy. Try again in a minute.'));
    await render('/marketing/blogs/new', <BlogEditorPage />, '/marketing/blogs/new');
    await click(button('Blog Automation'));
    await type('#ba-topic', 'Topic');
    await type('#ba-kw', 'keyword');
    await click(button('Generate draft'));
    expect(container.textContent).toContain('The AI service is busy');
    expect((container.querySelector('#ba-topic') as HTMLInputElement).value).toBe('Topic');
  });
});

describe('Social Media Content', () => {
  it('shows "Publishing Integration Not Configured" and creates a multi-brand, multi-platform draft', async () => {
    await render('/marketing/social', <SocialContentPage />, '/marketing/social');
    expect(container.textContent).toContain('Publishing Integration Not Configured');

    await click(button('New Content'));
    await type('#sc-title', 'Product launch');
    const brandBox = (name: string) =>
      Array.from(container.querySelectorAll('fieldset label')).find((l) => l.textContent?.trim().startsWith(name))!.querySelector('input') as HTMLInputElement;
    await click(brandBox('HulakZen'));
    await click(brandBox('Digo Academy'));
    await click(brandBox('LinkedIn'));
    await type('#sc-caption', 'Big news today');
    expect(container.textContent).toContain('can be published automatically after approval');
    expect(container.querySelectorAll('[aria-label$="preview for HulakZen"]').length).toBe(2);
    await click(button(/^Save Draft$/));

    // Detail drawer for the new content.
    const drawer = container.querySelector('[aria-label="Social content details"]');
    expect(drawer).not.toBeNull();
    expect(drawer!.textContent).toContain('Product launch');
    expect(drawer!.textContent).toContain('HulakZen');
    expect(drawer!.textContent).toContain('Digo Academy');
    expect(drawer!.textContent).toContain('Facebook');
    expect(drawer!.textContent).toContain('LinkedIn');
  });
});
