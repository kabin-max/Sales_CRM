/**
 * Blog Automation — browser-side workflow: runs the generation steps with
 * progress, keeps the working draft (so edits survive closing the panel or a
 * reload), and converts the approved draft into the existing Blog Editor's
 * fields. Nothing here publishes: the editor's own Save Draft / Submit /
 * Publish buttons do that, with the existing approval rules.
 */
import {
  assembleArticleHtml,
  checkArticleQuality,
  DEFAULT_INSTRUCTIONS,
  slugify,
  type BlogBrief,
  type BlogFaq,
  type BlogPlan,
  type BlogSeo,
  type OutlineSection,
  type QualityReport,
} from '../../../supabase/functions/_shared/marketing/blogAi.ts';
import type { blogAiClient as Client } from './blogAiClient';

export type DraftSectionState = 'pending' | 'generating' | 'done' | 'error';

export interface DraftSection {
  heading: string;
  subheadings: string[];
  key_points: string[];
  markdown: string;
  state: DraftSectionState;
  error?: string;
}

export interface BlogDraft {
  version: 1;
  brief: BlogBrief;
  titles: string[];
  title: string;
  search_intent: string;
  topic_warning?: string;
  sections: DraftSection[];
  seo: BlogSeo | null;
  seo_error?: string;
  featured_image_url: string;
  updated_at: string;
}

export interface GenerationProgress {
  step: 'plan' | 'section' | 'seo' | 'done';
  label: string;
  done: number;
  total: number;
}

export const EMPTY_BRIEF: BlogBrief = {
  topic: '',
  website: 'digo_solution',
  primary_keyword: '',
  secondary_keywords: [],
  instructions: DEFAULT_INSTRUCTIONS,
  audience: '',
  language: 'English',
  outline_hint: '',
  length: 'medium',
};

type AiClient = Pick<typeof Client, 'plan' | 'section' | 'seo'>;

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Generation failed.';
}

export function outlineOf(draft: Pick<BlogDraft, 'sections'>): OutlineSection[] {
  return draft.sections.map((s) => ({ heading: s.heading, subheadings: s.subheadings, key_points: s.key_points }));
}

/** First paragraph-ish text used to ground the SEO step. */
export function introText(draft: Pick<BlogDraft, 'sections'>): string {
  return (draft.sections.find((s) => s.markdown.trim())?.markdown ?? '').slice(0, 1200);
}

/**
 * Generates titles + outline, every section in order, then the SEO package.
 * A failed section is kept as `error` (the user can regenerate it) instead of
 * discarding the work already done. `onUpdate` receives each intermediate draft.
 */
export async function generateDraft(
  client: AiClient,
  brief: BlogBrief,
  onUpdate: (draft: BlogDraft, progress: GenerationProgress) => void,
  shouldStop: () => boolean = () => false
): Promise<BlogDraft> {
  const now = () => new Date().toISOString();
  onUpdate(
    { version: 1, brief, titles: [], title: '', search_intent: '', sections: [], seo: null, featured_image_url: '', updated_at: now() },
    { step: 'plan', label: 'Suggesting titles and an outline…', done: 0, total: 1 }
  );
  const plan: BlogPlan = await client.plan(brief);
  let draft: BlogDraft = {
    version: 1,
    brief,
    titles: plan.titles,
    title: plan.titles[0],
    search_intent: plan.search_intent,
    topic_warning: plan.topic_warning,
    sections: plan.outline.map((o) => ({ ...o, markdown: '', state: 'pending' as const })),
    seo: null,
    featured_image_url: '',
    updated_at: now(),
  };
  const total = draft.sections.length + 2;
  onUpdate(draft, { step: 'section', label: 'Outline ready', done: 1, total });

  for (let i = 0; i < draft.sections.length; i++) {
    if (shouldStop()) return draft;
    draft = { ...draft, sections: draft.sections.map((s, j) => (j === i ? { ...s, state: 'generating', error: undefined } : s)) };
    onUpdate(draft, { step: 'section', label: `Writing section ${i + 1} of ${draft.sections.length}: ${draft.sections[i].heading}`, done: 1 + i, total });
    try {
      const sec = await client.section(brief, draft.title, outlineOf(draft), i);
      draft = { ...draft, sections: draft.sections.map((s, j) => (j === i ? { ...s, heading: sec.heading || s.heading, markdown: sec.markdown, state: 'done' } : s)), updated_at: now() };
    } catch (err) {
      draft = { ...draft, sections: draft.sections.map((s, j) => (j === i ? { ...s, state: 'error', error: errMessage(err) } : s)), updated_at: now() };
    }
    onUpdate(draft, { step: 'section', label: `Section ${i + 1} of ${draft.sections.length} finished`, done: 2 + i, total });
  }

  if (shouldStop()) return draft;
  onUpdate(draft, { step: 'seo', label: 'Writing SEO metadata, FAQs and image prompt…', done: total - 1, total });
  try {
    const seo = await client.seo(brief, draft.title, draft.sections.map((s) => s.heading), introText(draft));
    draft = { ...draft, seo, seo_error: undefined, updated_at: now() };
  } catch (err) {
    draft = { ...draft, seo_error: errMessage(err), updated_at: now() };
  }
  onUpdate(draft, { step: 'done', label: 'Draft ready for review', done: total, total });
  return draft;
}

export async function regenerateSection(client: AiClient, draft: BlogDraft, index: number, instruction: string): Promise<BlogDraft> {
  const sec = await client.section(draft.brief, draft.title, outlineOf(draft), index, instruction);
  return {
    ...draft,
    sections: draft.sections.map((s, j) => (j === index ? { ...s, heading: sec.heading || s.heading, markdown: sec.markdown, state: 'done', error: undefined } : s)),
    updated_at: new Date().toISOString(),
  };
}

export async function regenerateSeo(client: AiClient, draft: BlogDraft): Promise<BlogDraft> {
  const seo = await client.seo(draft.brief, draft.title, draft.sections.map((s) => s.heading), introText(draft));
  return { ...draft, seo, seo_error: undefined, updated_at: new Date().toISOString() };
}

export function draftQuality(draft: BlogDraft): QualityReport {
  return checkArticleQuality({
    title: draft.title,
    meta_title: draft.seo?.meta_title ?? '',
    meta_description: draft.seo?.meta_description ?? '',
    slug: draft.seo?.slug ?? '',
    primary_keyword: draft.brief.primary_keyword,
    length: draft.brief.length,
    sections: draft.sections.filter((s) => s.markdown.trim()),
    faqs: draft.seo?.faqs ?? [],
  });
}

export function draftHtml(draft: BlogDraft): string {
  return assembleArticleHtml({
    sections: draft.sections.filter((s) => s.markdown.trim()),
    faqs: draft.seo?.faqs as BlogFaq[] | undefined,
    cta: draft.seo?.cta,
  });
}

/** Why the draft cannot be transferred yet (null when it can). */
export function transferBlocker(draft: BlogDraft): string | null {
  if (!draft.title.trim()) return 'Choose or write a title.';
  if (draft.sections.some((s) => s.state === 'generating')) return 'Wait for generation to finish.';
  if (!draft.sections.some((s) => s.markdown.trim())) return 'The article has no content yet.';
  if (draft.sections.some((s) => s.state === 'error' && !s.markdown.trim())) return 'Regenerate or remove the sections that failed.';
  return null;
}

export interface EditorPayload {
  title: string;
  slug: string;
  content: string;
  meta_title: string;
  meta_description: string;
  focus_keyword: string;
  featured_image_url: string | null;
  featured_image_alt: string;
  show_on_solution: boolean;
  show_on_academy: boolean;
}

/** Maps the approved draft onto the existing Blog Editor fields. */
export function toEditorPayload(draft: BlogDraft): EditorPayload {
  const blocker = transferBlocker(draft);
  if (blocker) throw new Error(blocker);
  return {
    title: draft.title.trim(),
    slug: slugify(draft.seo?.slug || draft.title),
    content: draftHtml(draft),
    meta_title: draft.seo?.meta_title ?? '',
    meta_description: draft.seo?.meta_description ?? '',
    focus_keyword: draft.brief.primary_keyword,
    featured_image_url: draft.featured_image_url || null,
    featured_image_alt: draft.seo?.image_alt ?? '',
    show_on_solution: draft.brief.website !== 'digo_academy',
    show_on_academy: draft.brief.website !== 'digo_solution',
  };
}

// ---------------------------------------------------------------------------
// Draft persistence (browser only; one working draft per user)
// ---------------------------------------------------------------------------

const KEY = (userId: string) => `digo_blog_automation_v1:${userId}`;

export function loadSavedDraft(userId: string): BlogDraft | null {
  try {
    const raw = window.localStorage.getItem(KEY(userId));
    if (!raw) return null;
    const d = JSON.parse(raw) as BlogDraft;
    if (d?.version !== 1 || !d.brief || !Array.isArray(d.sections)) return null;
    // A generation interrupted by a reload is shown as failed, not stuck.
    return { ...d, sections: d.sections.map((s) => (s.state === 'generating' ? { ...s, state: s.markdown ? 'done' : 'error', error: s.markdown ? undefined : 'Interrupted' } : s)) };
  } catch {
    return null;
  }
}

export function saveDraft(userId: string, draft: BlogDraft | null): void {
  try {
    if (draft) window.localStorage.setItem(KEY(userId), JSON.stringify(draft));
    else window.localStorage.removeItem(KEY(userId));
  } catch {
    // storage full or unavailable — the draft stays in memory
  }
}
