/**
 * Blog Automation — AI generation service (server side).
 *
 * Runtime-neutral (Web Crypto + fetch) so the same code runs in the `blog-ai`
 * Edge Function, the Vite dev API and Vitest. The model is behind the
 * BlogTextModel / BlogImageModel interfaces: the default provider is Amazon
 * Bedrock (Converse API — the AWS account the CRM already uses for Nova Lite CV
 * screening), and any Bedrock text model can be selected with BLOG_AI_MODEL_ID.
 * Credentials never leave the server.
 *
 * Steps (the browser drives them one by one so it can show progress and
 * regenerate any single part):
 *   plan    → title suggestions, search intent, outline (H2 + H3)
 *   section → one section of the article (markdown → sanitized HTML)
 *   seo     → meta title/description, slug, excerpt, FAQs, CTA, image prompt
 *             and alt text, internal-link and external-source suggestions
 *   image   → featured image (only when an image model is configured)
 *
 * Every model answer is parsed and validated; links are removed from generated
 * prose (no invented references) and a quality report flags keyword stuffing,
 * heading problems and claims that need a source.
 */
import { signedAwsFetch, type FetchLike } from './awsSigV4.ts';

// ---------------------------------------------------------------------------
// Errors & config
// ---------------------------------------------------------------------------

export class BlogAiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(`${code}: ${message}`);
    this.status = status;
    this.code = code;
    this.name = 'BlogAiError';
  }
}

export interface BlogAiConfig {
  provider: 'bedrock' | 'none';
  region: string | null;
  accessKeyId: string | null;
  secretAccessKey: string | null;
  sessionToken?: string | null;
  modelId: string;
  maxTokens: number;
  temperature: number;
  /** e.g. amazon.nova-canvas-v1:0 — image generation is off unless set. */
  imageModelId: string | null;
  imageRegion: string | null;
}

export function readBlogAiConfig(get: (k: string) => string | undefined): BlogAiConfig {
  const accessKeyId = get('BLOG_AI_AWS_ACCESS_KEY_ID') || get('AWS_ACCESS_KEY_ID') || null;
  const secretAccessKey = get('BLOG_AI_AWS_SECRET_ACCESS_KEY') || get('AWS_SECRET_ACCESS_KEY') || null;
  const region = get('BLOG_AI_REGION') || get('BEDROCK_REGION') || get('AWS_REGION') || null;
  const providerRaw = (get('BLOG_AI_PROVIDER') || 'bedrock').trim().toLowerCase();
  const n = (k: string, d: number) => {
    const v = Number(get(k));
    return Number.isFinite(v) && v > 0 ? v : d;
  };
  return {
    provider: providerRaw === 'none' || providerRaw === 'off' ? 'none' : 'bedrock',
    region,
    accessKeyId,
    secretAccessKey,
    sessionToken: get('AWS_SESSION_TOKEN') || null,
    modelId: get('BLOG_AI_MODEL_ID') || get('BEDROCK_NOVA_LITE_MODEL_ID') || 'amazon.nova-lite-v1:0',
    maxTokens: Math.min(n('BLOG_AI_MAX_TOKENS', 4000), 10000),
    temperature: Math.min(n('BLOG_AI_TEMPERATURE', 0.5), 1),
    imageModelId: get('BLOG_AI_IMAGE_MODEL_ID') || null,
    imageRegion: get('BLOG_AI_IMAGE_REGION') || null,
  };
}

/**
 * Amazon Nova models need a cross-region inference profile when invoked on
 * demand (us.amazon.nova-lite-v1:0, apac.…). Other IDs and ARNs are used as given.
 */
export function bedrockModelIdForRegion(modelId: string, region: string): string {
  const id = modelId.trim();
  if (!id.startsWith('amazon.nova-') || id.startsWith('amazon.nova-canvas')) return id;
  const geo = region.startsWith('us-gov-') ? 'us-gov' : region.startsWith('us-') ? 'us' : region.startsWith('eu-') ? 'eu' : region.startsWith('ap-') ? 'apac' : region.startsWith('ca-') ? 'ca' : region.startsWith('sa-') ? 'sa' : '';
  return geo ? `${geo}.${id}` : id;
}

// ---------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------

export interface BlogTextModel {
  readonly label: string;
  complete(system: string, prompt: string, opts: { maxTokens: number; temperature: number }): Promise<string>;
}

export interface BlogImageModel {
  readonly label: string;
  generate(prompt: string): Promise<{ base64: string; content_type: string }>;
}

export function createBedrockTextModel(cfg: BlogAiConfig, f?: FetchLike): BlogTextModel | null {
  if (cfg.provider !== 'bedrock' || !cfg.accessKeyId || !cfg.secretAccessKey || !cfg.region) return null;
  const region = cfg.region;
  const modelId = bedrockModelIdForRegion(cfg.modelId, region);
  return {
    label: `Amazon Bedrock · ${modelId}`,
    async complete(system, prompt, opts) {
      const res = await signedAwsFetch({
        url: `https://bedrock-runtime.${region}.amazonaws.com/model/${encodeURIComponent(modelId)}/converse`,
        service: 'bedrock',
        region,
        credentials: { accessKeyId: cfg.accessKeyId!, secretAccessKey: cfg.secretAccessKey!, sessionToken: cfg.sessionToken },
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          system: [{ text: system }],
          messages: [{ role: 'user', content: [{ text: prompt }] }],
          inferenceConfig: { maxTokens: opts.maxTokens, temperature: opts.temperature },
        }),
        fetch: f,
      });
      const text = await res.text();
      if (res.status === 429 || res.status === 503) throw new BlogAiError(503, 'AI_BUSY', 'The AI service is busy. Try again in a minute.');
      if (!res.ok) throw new BlogAiError(502, 'AI_PROVIDER_ERROR', `The AI service returned an error (HTTP ${res.status}).`);
      const json = JSON.parse(text) as { output?: { message?: { content?: Array<{ text?: string }> } }; stopReason?: string };
      const out = (json.output?.message?.content ?? []).map((c) => c.text ?? '').join('\n').trim();
      if (!out) throw new BlogAiError(502, 'AI_EMPTY', 'The AI service returned an empty answer. Try again.');
      return out;
    },
  };
}

export function createBedrockImageModel(cfg: BlogAiConfig, f?: FetchLike): BlogImageModel | null {
  if (cfg.provider !== 'bedrock' || !cfg.imageModelId || !cfg.accessKeyId || !cfg.secretAccessKey) return null;
  const region = cfg.imageRegion || cfg.region;
  if (!region) return null;
  const modelId = cfg.imageModelId;
  return {
    label: `Amazon Bedrock · ${modelId}`,
    async generate(prompt) {
      const res = await signedAwsFetch({
        url: `https://bedrock-runtime.${region}.amazonaws.com/model/${encodeURIComponent(modelId)}/invoke`,
        service: 'bedrock',
        region,
        credentials: { accessKeyId: cfg.accessKeyId!, secretAccessKey: cfg.secretAccessKey!, sessionToken: cfg.sessionToken },
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          taskType: 'TEXT_IMAGE',
          textToImageParams: { text: prompt.slice(0, 1000), negativeText: 'text, letters, watermark, logo, words' },
          imageGenerationConfig: { numberOfImages: 1, width: 1280, height: 720, quality: 'standard', cfgScale: 7 },
        }),
        fetch: f,
      });
      const text = await res.text();
      if (!res.ok) throw new BlogAiError(502, 'AI_PROVIDER_ERROR', `The image service returned an error (HTTP ${res.status}).`);
      const json = JSON.parse(text) as { images?: string[]; error?: string };
      const img = json.images?.[0];
      if (!img) throw new BlogAiError(502, 'AI_EMPTY', json.error || 'The image service returned no image.');
      return { base64: img, content_type: 'image/png' };
    },
  };
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export const BLOG_WEBSITES = ['digo_solution', 'digo_academy', 'both'] as const;
export type BlogWebsite = (typeof BLOG_WEBSITES)[number];
export const BLOG_LENGTHS = ['short', 'medium', 'long'] as const;
export type BlogLength = (typeof BLOG_LENGTHS)[number];

export const LENGTH_TARGETS: Record<BlogLength, { min: number; max: number; sections: [number, number] }> = {
  short: { min: 600, max: 900, sections: [3, 4] },
  medium: { min: 1000, max: 1500, sections: [4, 6] },
  long: { min: 1800, max: 2600, sections: [6, 8] },
};

export interface BlogBrief {
  topic: string;
  website: BlogWebsite;
  primary_keyword: string;
  secondary_keywords: string[];
  instructions: string;
  audience: string;
  language: string;
  outline_hint: string;
  length: BlogLength;
}

export interface OutlineSection {
  heading: string;
  subheadings: string[];
  key_points: string[];
}

export interface BlogPlan {
  titles: string[];
  /** Set when the AI does not recognise a product in the topic (typo or made-up name). */
  topic_warning?: string;
  search_intent: string;
  outline: OutlineSection[];
}

export interface GeneratedSection {
  heading: string;
  markdown: string;
  html: string;
  word_count: number;
}

export interface BlogFaq {
  question: string;
  answer: string;
}

export interface BlogSeo {
  meta_title: string;
  meta_description: string;
  slug: string;
  excerpt: string;
  faqs: BlogFaq[];
  cta: string;
  image_prompt: string;
  image_alt: string;
  featured_image_description: string;
  internal_links: Array<{ anchor_text: string; target_topic: string }>;
  external_sources: Array<{ description: string; source_type: string }>;
}

const str = (v: unknown, label: string, max: number, required = false): string => {
  const s = typeof v === 'string' ? v.replace(/\u0000/g, '').trim() : '';
  if (required && !s) throw new BlogAiError(400, 'VALIDATION', `${label} is required.`);
  if (s.length > max) throw new BlogAiError(400, 'VALIDATION', `${label} must be at most ${max} characters.`);
  return s;
};

/** Used (and shown in the form) when the editor does not write their own instructions. */
export const DEFAULT_INSTRUCTIONS = [
  'Tone: friendly, clear and professional. Explain technical terms in simple words.',
  'Start with a real problem the reader has, then explain how to solve it.',
  'Give practical steps, simple examples and common mistakes to avoid.',
  'Make every section cover something new; do not repeat the same benefits.',
  'Be honest about limits and about when this is not the right choice.',
  'Avoid hype and filler such as "in today\'s fast-paced world" or "unlock the full potential".',
  'Mention our brand only in the conclusion.',
].join('\n');

export const DEFAULT_AUDIENCE: Record<BlogWebsite, string> = {
  digo_solution: 'Business owners and IT managers at small and growing companies',
  digo_academy: 'Students and early-career professionals who want to work in cloud and IT',
  both: 'Business owners, IT managers and people learning cloud skills',
};

export function validateBrief(raw: unknown): BlogBrief {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const website = BLOG_WEBSITES.includes(b.website as BlogWebsite) ? (b.website as BlogWebsite) : 'digo_solution';
  const length = BLOG_LENGTHS.includes(b.length as BlogLength) ? (b.length as BlogLength) : 'medium';
  const secondaryRaw = Array.isArray(b.secondary_keywords)
    ? b.secondary_keywords
    : typeof b.secondary_keywords === 'string'
      ? b.secondary_keywords.split(',')
      : [];
  const secondary = secondaryRaw.map((k) => String(k).trim()).filter(Boolean).slice(0, 10);
  if (secondary.some((k) => k.length > 80)) throw new BlogAiError(400, 'VALIDATION', 'Each secondary keyword must be at most 80 characters.');
  return {
    topic: str(b.topic, 'Blog topic', 300, true),
    website,
    primary_keyword: str(b.primary_keyword, 'Primary SEO keyword', 80, true),
    secondary_keywords: secondary,
    instructions: str(b.instructions, 'Content instructions', 2000) || DEFAULT_INSTRUCTIONS,
    audience: str(b.audience, 'Target audience', 300) || DEFAULT_AUDIENCE[website],
    language: str(b.language, 'Article language', 40) || 'English',
    outline_hint: str(b.outline_hint, 'Article outline', 3000),
    length,
  };
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

const WEBSITE_CONTEXT: Record<BlogWebsite, string> = {
  digo_solution: 'Digo Solution — a cloud, DevOps and software services company (website: digosolution.com).',
  digo_academy: 'Digo Academy — a technology training academy offering cloud, DevOps and IT courses.',
  both: 'Digo Solution (cloud and software services) and Digo Academy (technology training) — the article appears on both websites.',
};

const WRITING_RULES = [
  'You are a senior B2B content writer and SEO editor for the Digo group.',
  'Write accurate, helpful, original content for people, aligned with the search intent.',
  'Strict rules:',
  '- Never invent statistics, percentages, survey or study results, prices, dates, customer names or quotes.',
  '- Never invent sources, references or URLs, and do not include links in the article text.',
  '- Never invent case studies, customer stories or user feedback, including anonymous ones ("a leading e-commerce company…"). Use a clearly hypothetical example instead ("Imagine a shop that…").',
  '- Never invent products, services or features. Only describe what you are sure about.',
  '- If a point would normally need data, describe it qualitatively instead.',
  '- Use the primary keyword naturally and rarely; never stuff keywords. Prefer "it", "the service" or a synonym.',
  '- Short paragraphs (2–4 sentences), clear headings, plain language.',
].join('\n');

/** Plan and SEO steps: structured answer. */
export const SYSTEM_PROMPT = `${WRITING_RULES}\n- Answer ONLY with the JSON object requested, without code fences or commentary.`;

/** Section step: plain Markdown. Long text inside JSON often came back with raw line breaks (invalid JSON). */
export const SECTION_SYSTEM_PROMPT = `${WRITING_RULES}\n- Answer ONLY with the Markdown text of the section: no JSON, no code fence around it, no commentary.`;

function briefText(b: BlogBrief): string {
  return [
    `Topic: ${b.topic}`,
    `Website / brand: ${WEBSITE_CONTEXT[b.website]}`,
    `Primary keyword: ${b.primary_keyword}`,
    b.secondary_keywords.length ? `Secondary keywords: ${b.secondary_keywords.join(', ')}` : '',
    b.audience ? `Target audience: ${b.audience}` : '',
    `Language: ${b.language}`,
    `Length: ${b.length} (${LENGTH_TARGETS[b.length].min}–${LENGTH_TARGETS[b.length].max} words in total)`,
    b.instructions ? `Editor instructions: ${b.instructions}` : '',
    b.outline_hint ? `Outline requested by the editor (follow it):\n${b.outline_hint}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function planPrompt(b: BlogBrief): string {
  const [lo, hi] = LENGTH_TARGETS[b.length].sections;
  return `${briefText(b)}

Create the plan for this blog article. Return JSON:
{"titles": [5 distinct title options, each 40-65 characters, the best first, primary keyword near the start],
 "search_intent": "one sentence: what the reader wants and what the article must deliver",
 "outline": [${lo}-${hi} sections in reading order, each {"heading": "H2 text", "subheadings": [0-3 H3 texts], "key_points": [2-4 short notes]}]}
The first section is the introduction and the last is the conclusion with a next step. Do not plan a case-study or customer-story section. Do not put the primary keyword in more than two section headings. Do not include an FAQ section (it is generated separately).`;
}

const NAME_CHECK_SYSTEM = 'You check product names for an editor. You are strict: a name that merely looks plausible but that you cannot place is unknown.';

function nameCheckPrompt(b: BlogBrief): string {
  return `Blog topic: "${b.topic}". Keyword: "${b.primary_keyword}".
List each product, service or tool name in it. For each: is it spelled exactly like a real product you know, and what does it do?
Return JSON only: {"names":[{"name":"as written","what_it_is":"short description, or UNKNOWN","real":true|false}]}. General words (cloud, DevOps, costs) are not products.`;
}

/** Warning text when the AI cannot place a product named in the topic; undefined otherwise. */
export function topicWarning(raw: Record<string, unknown>, b: Pick<BlogBrief, 'topic' | 'primary_keyword'>): string | undefined {
  const typed = `${b.topic}\n${b.primary_keyword}`.toLowerCase();
  const unknown = (Array.isArray(raw.names) ? raw.names : [])
    .map((n) => (n && typeof n === 'object' ? n : {}) as Record<string, unknown>)
    .filter((n) => n.real === false && /^unknown\b/i.test(clip(n.what_it_is, 100)))
    .map((n) => clip(n.name, 80))
    // The AI sometimes lists names the editor never typed.
    .filter((n) => n && typed.includes(n.toLowerCase()));
  if (!unknown.length) return undefined;
  return `the AI does not recognise ${Array.from(new Set(unknown)).map((n) => `"${n}"`).join(', ')}. It may be misspelled or very new, so what the article says about it may be made up.`;
}

export function sectionPrompt(b: BlogBrief, title: string, outline: OutlineSection[], index: number, instruction: string): string {
  const s = outline[index];
  const words = Math.round(((LENGTH_TARGETS[b.length].min + LENGTH_TARGETS[b.length].max) / 2) / Math.max(outline.length, 1));
  const edge = index === 0 || index === outline.length - 1;
  return `${briefText(b)}

Article title (H1): ${title}
Full outline: ${outline.map((o, i) => `${i + 1}. ${o.heading}`).join(' | ')}

Write section ${index + 1} of ${outline.length}: "${s.heading}".
Planned subheadings (H3): ${s.subheadings.length ? s.subheadings.join(' | ') : 'none'}
Key points: ${s.key_points.join(' | ') || 'use judgment'}
Length: at least ${words} words, at most ${Math.round(words * 1.3)}. Develop each point with explanation, steps or an example.
Use the exact phrase "${b.primary_keyword}" ${edge ? 'once or twice' : 'at most once'} in this section.
${index === 0 ? 'Open with the reader\'s problem and use the primary keyword in the first two sentences.' : ''}${index === outline.length - 1 ? 'End with a clear, relevant next step for the reader.' : ''}
${instruction ? `Editor instruction for this section: ${instruction}` : ''}
Format the body as Markdown: paragraphs separated by blank lines, "### " for each subheading, "- " bullet or "1. " numbered lists, **bold** for key terms. Do not repeat the section heading, do not use "#" or "##", no links, no images.
Return only the Markdown body.`;
}

export function seoPrompt(b: BlogBrief, title: string, headings: string[], intro: string): string {
  return `${briefText(b)}

Article title: ${title}
Section headings: ${headings.join(' | ')}
Introduction: ${intro.slice(0, 1200)}

Return JSON with the publishing metadata:
{"meta_title": "50-60 characters, includes the primary keyword",
 "meta_description": "three short sentences, 26-30 words in total (130-155 characters), includes the primary keyword, invites the click",
 "slug": "lowercase-hyphenated, 3-7 words, includes the primary keyword",
 "excerpt": "1-2 sentence summary",
 "faqs": [3-5 {"question": "...", "answer": "2-3 factual sentences"}] relevant to the search intent (empty array if not useful),
 "cta": "one-sentence call to action suited to ${b.website === 'digo_academy' ? 'Digo Academy (enrol / explore courses)' : 'Digo Solution (talk to the team / request a consultation)'}",
 "image_prompt": "a detailed prompt for a featured image: scene, style, colours; no text or logos in the image",
 "image_alt": "concise alt text (max 125 characters) describing that image and relevant to the topic",
 "featured_image_description": "one sentence describing the ideal featured image",
 "internal_links": [2-4 {"anchor_text": "...", "target_topic": "a related Digo page or article topic to link to"}],
 "external_sources": [0-3 {"description": "the kind of authoritative source to cite, e.g. official AWS documentation on X", "source_type": "official docs | standard | research | government"}]}
Do not write any URL.`;
}

// ---------------------------------------------------------------------------
// Parsing & validation of model output
// ---------------------------------------------------------------------------

/**
 * Repairs two common model mistakes: raw line breaks or tabs inside strings, and
 * closing brackets in the wrong order (`"}]]}` for `"]}]}`), which are rewritten
 * to match the brackets that were opened. Valid JSON is unchanged.
 */
function repairJson(json: string): string {
  const closers: string[] = [];
  let out = '';
  let inString = false;
  for (let i = 0; i < json.length; i++) {
    const c = json[i];
    if (inString && c === '\\') {
      out += c + (json[++i] ?? '');
      continue;
    }
    if (c === '"') inString = !inString;
    if (!inString && (c === '{' || c === '[')) closers.push(c === '{' ? '}' : ']');
    if (!inString && (c === '}' || c === ']')) {
      out += closers.pop() ?? c;
      continue;
    }
    out += inString && c < ' ' ? (c === '\n' ? '\\n' : c === '\t' ? '\\t' : c === '\r' ? '' : ' ') : c;
  }
  return out;
}

/** Section answer → validateSection input. Accepts plain Markdown, or JSON if the model still sends it. */
export function parseSectionAnswer(text: string, heading: string): Record<string, unknown> {
  const t = text.trim().replace(/^```(?:json|markdown|md)?[^\S\n]*\n/i, '').replace(/\n```$/, '').trim();
  if (t.startsWith('{')) return { ...parseModelJson(t), heading };
  const [first, ...rest] = t.split('\n');
  const norm = (s: string) => s.replace(/[#*:]/g, '').trim().toLowerCase();
  return { heading, body_markdown: norm(first) === norm(heading) ? rest.join('\n').trim() : t };
}

export function parseModelJson(text: string): Record<string, unknown> {
  let t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start < 0 || end <= start) throw new BlogAiError(502, 'AI_INVALID_OUTPUT', 'The AI answer was not in the expected format. Try again.');
  t = t.slice(start, end + 1);
  try {
    const parsed = JSON.parse(repairJson(t));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return parsed as Record<string, unknown>;
  } catch {
    throw new BlogAiError(502, 'AI_INVALID_OUTPUT', 'The AI answer was not in the expected format. Try again.');
  }
}

const clip = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const textList = (v: unknown, max: number, len: number): string[] =>
  (Array.isArray(v) ? v : []).map((x) => clip(x, len)).filter(Boolean).slice(0, max);

export function validatePlan(raw: Record<string, unknown>): BlogPlan {
  const titles = textList(raw.titles, 6, 120);
  const outline = (Array.isArray(raw.outline) ? raw.outline : [])
    .map((o) => {
      const r = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>;
      return { heading: clip(r.heading, 120), subheadings: textList(r.subheadings, 4, 120), key_points: textList(r.key_points, 5, 200) };
    })
    .filter((o) => o.heading && !/^(faq|frequently asked)/i.test(o.heading))
    .slice(0, 10);
  if (!titles.length || outline.length < 2) {
    throw new BlogAiError(502, 'AI_INVALID_OUTPUT', 'The AI did not return a usable title list and outline. Try again.');
  }
  return { titles, search_intent: clip(raw.search_intent, 300), outline };
}

export function slugify(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/[\s-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
}

function trimTo(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1);
  const at = cut.lastIndexOf(' ');
  return (at > max * 0.6 ? cut.slice(0, at) : s.slice(0, max)).replace(/[\s,;:–-]+$/, '');
}

export function validateSeo(raw: Record<string, unknown>, title: string, keyword: string): BlogSeo {
  const faqs = (Array.isArray(raw.faqs) ? raw.faqs : [])
    .map((f) => {
      const r = (f && typeof f === 'object' ? f : {}) as Record<string, unknown>;
      return { question: clip(r.question, 200), answer: stripLinks(clip(r.answer, 800)) };
    })
    .filter((f) => f.question && f.answer)
    .slice(0, 6);
  const objList = <K extends string>(v: unknown, keys: [K, K], max: number) =>
    (Array.isArray(v) ? v : [])
      .map((x) => {
        const r = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
        return { [keys[0]]: stripUrls(clip(r[keys[0]], 200)), [keys[1]]: stripUrls(clip(r[keys[1]], 200)) } as Record<K, string>;
      })
      .filter((x) => x[keys[0]] && x[keys[1]])
      .slice(0, max);
  const slug = slugify(clip(raw.slug, 120) || title) || slugify(keyword);
  return {
    meta_title: trimTo(clip(raw.meta_title, 120) || title, 60),
    meta_description: trimTo(clip(raw.meta_description, 400), 160),
    slug,
    excerpt: clip(raw.excerpt, 400),
    faqs,
    cta: stripLinks(clip(raw.cta, 300)),
    image_prompt: clip(raw.image_prompt, 1000),
    image_alt: trimTo(clip(raw.image_alt, 300), 125),
    featured_image_description: clip(raw.featured_image_description, 300),
    internal_links: objList(raw.internal_links, ['anchor_text', 'target_topic'], 5),
    external_sources: objList(raw.external_sources, ['description', 'source_type'], 4),
  };
}

// ---------------------------------------------------------------------------
// Markdown → HTML (sanitized, compatible with the Blog Editor / public site)
// ---------------------------------------------------------------------------

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Replaces markdown links with their text and removes bare URLs (no invented references). */
export function stripLinks(s: string): string {
  return stripUrls(s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'));
}

/** Keeps line breaks: section markdown needs its blank lines for headings, paragraphs and lists. */
function stripUrls(s: string): string {
  return s.replace(/\bhttps?:\/\/[^\s)]+/gi, '').replace(/\bwww\.[^\s)]+/gi, '').replace(/[^\S\n]{2,}/g, ' ').trim();
}

function inline(s: string): string {
  return escapeHtml(stripLinks(s))
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__(.+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

/**
 * Converts the limited markdown the model is asked for. Any HTML in the input
 * is escaped; "#"/"##" headings are demoted to H3 so the article keeps a single
 * H1 (the title) and H2 section headings.
 */
export function markdownToHtml(md: string): string {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let para: string[] = [];
  let list: { type: 'ul' | 'ol'; items: string[] } | null = null;
  const flushPara = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.type}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.type}>`);
    list = null;
  };
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushPara();
      flushList();
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      flushPara();
      flushList();
      const level = h[1].length <= 3 ? 3 : 4;
      out.push(`<h${level}>${inline(h[2].replace(/#+$/, '').trim())}</h${level}>`);
      continue;
    }
    const ul = /^[-*+]\s+(.*)$/.exec(line);
    const ol = /^\d+[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      flushPara();
      const type = ul ? 'ul' : 'ol';
      if (!list || list.type !== type) {
        flushList();
        list = { type, items: [] };
      }
      list.items.push((ul ?? ol)![1]);
      continue;
    }
    flushList();
    para.push(line.replace(/^>\s?/, ''));
  }
  flushPara();
  flushList();
  return out.join('\n');
}

export function countWords(text: string): number {
  const plain = text.replace(/<[^>]*>/g, ' ').replace(/[#*_`>-]/g, ' ').trim();
  return plain ? plain.split(/\s+/).filter(Boolean).length : 0;
}

export function validateSection(raw: Record<string, unknown>, fallbackHeading: string): GeneratedSection {
  const heading = clip(raw.heading, 120) || fallbackHeading;
  const markdown = typeof raw.body_markdown === 'string' ? raw.body_markdown.replace(/\u0000/g, '').trim().slice(0, 20000) : '';
  const html = markdownToHtml(markdown);
  const words = countWords(markdown);
  if (words < 30) throw new BlogAiError(502, 'AI_INVALID_OUTPUT', `The AI returned too little text for "${heading}". Regenerate the section.`);
  return { heading, markdown: stripLinks(markdown), html, word_count: words };
}

/** Builds the final article HTML for the existing Blog Editor (title is the H1, so the body starts at H2). */
export function assembleArticleHtml(input: { sections: Array<{ heading: string; markdown: string }>; faqs?: BlogFaq[]; cta?: string }): string {
  const parts: string[] = [];
  for (const s of input.sections) {
    parts.push(`<h2>${escapeHtml(s.heading)}</h2>`);
    parts.push(markdownToHtml(s.markdown));
  }
  const faqs = (input.faqs ?? []).filter((f) => f.question.trim() && f.answer.trim());
  if (faqs.length) {
    parts.push('<h2>Frequently Asked Questions</h2>');
    for (const f of faqs) parts.push(`<h3>${escapeHtml(f.question)}</h3>\n<p>${inline(f.answer)}</p>`);
  }
  if (input.cta?.trim()) parts.push(`<p><strong>${inline(input.cta.trim())}</strong></p>`);
  return parts.filter(Boolean).join('\n');
}

// ---------------------------------------------------------------------------
// Quality checks (pure; also used by the browser after the editor edits text)
// ---------------------------------------------------------------------------

export interface QualityCheck {
  id: string;
  ok: boolean;
  severity: 'error' | 'warning' | 'info';
  label: string;
}

export interface QualityReport {
  score: number;
  word_count: number;
  keyword_density: number;
  checks: QualityCheck[];
  claims_to_verify: string[];
}

const CLAIM_RE = /(\d+(?:\.\d+)?\s?%|\b\d{2,}(?:,\d{3})*\s+(?:companies|businesses|users|people|customers|organizations|percent)\b|\b(?:according to|a (?:recent )?(?:study|survey|report)|research (?:shows|finds|found)|case stud(?:y|ies)|(?:a|an|one) (?:leading|major|large|multinational|global|well-known) (?:[\w-]+ ){0,3}(?:company|corporation|provider|institution|bank|retailer|firm)|statistics show|studies show)\b)/i;

export function checkArticleQuality(a: {
  title: string;
  meta_title: string;
  meta_description: string;
  slug: string;
  primary_keyword: string;
  length: BlogLength;
  sections: Array<{ heading: string; markdown: string }>;
  faqs?: BlogFaq[];
}): QualityReport {
  const kw = a.primary_keyword.trim().toLowerCase();
  const bodyText = a.sections.map((s) => `${s.heading}\n${s.markdown}`).join('\n\n');
  const plain = bodyText.replace(/[#*_`>]/g, ' ');
  const words = countWords(bodyText);
  const occurrences = kw ? (plain.toLowerCase().match(new RegExp(kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) ?? []).length : 0;
  const kwWords = kw ? kw.split(/\s+/).length : 1;
  const density = words ? Math.round(((occurrences * kwWords) / words) * 1000) / 10 : 0;
  const target = LENGTH_TARGETS[a.length];
  const firstSection = (a.sections[0]?.markdown ?? '').toLowerCase().slice(0, 600);
  const kwSlug = slugify(kw);
  const longParagraphs = a.sections.flatMap((s) => s.markdown.split(/\n\s*\n/)).filter((p) => !/^\s*([-*+]|\d+[.)]|#)/.test(p) && countWords(p) > 120).length;
  const badHeadings = a.sections.filter((s) => /^#{1,2}\s/m.test(s.markdown)).length;
  const sentences = plain.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean);
  const claims = Array.from(new Set(sentences.filter((s) => CLAIM_RE.test(s)).map((s) => s.trim().slice(0, 220)))).slice(0, 10);

  const checks: QualityCheck[] = [
    { id: 'meta-title', ok: a.meta_title.length >= 30 && a.meta_title.length <= 60, severity: 'warning', label: `Meta title ${a.meta_title.length} characters (aim for 50–60).` },
    { id: 'meta-desc', ok: a.meta_description.length >= 120 && a.meta_description.length <= 160, severity: 'warning', label: `Meta description ${a.meta_description.length} characters (aim for 120–160).` },
    { id: 'slug', ok: /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(a.slug) && a.slug.length <= 80, severity: 'error', label: a.slug ? `URL slug "/${a.slug}".` : 'URL slug is missing.' },
    { id: 'kw-title', ok: Boolean(kw) && a.title.toLowerCase().includes(kw), severity: 'warning', label: 'Primary keyword in the title.' },
    { id: 'kw-meta', ok: Boolean(kw) && (a.meta_title + ' ' + a.meta_description).toLowerCase().includes(kw), severity: 'warning', label: 'Primary keyword in the meta title or description.' },
    { id: 'kw-slug', ok: Boolean(kwSlug) && a.slug.includes(kwSlug), severity: 'info', label: 'Primary keyword in the URL slug.' },
    { id: 'kw-intro', ok: Boolean(kw) && firstSection.includes(kw), severity: 'warning', label: 'Primary keyword in the introduction.' },
    { id: 'kw-density', ok: density <= 2.5, severity: 'warning', label: density > 2.5 ? `Keyword density ${density}% — reduce repetition (keyword stuffing).` : `Keyword density ${density}% (natural).` },
    { id: 'length', ok: words >= target.min * 0.85, severity: 'info', label: `${words} words (target ${target.min}–${target.max}).` },
    { id: 'structure', ok: a.sections.length >= 3 && badHeadings === 0, severity: 'warning', label: badHeadings ? 'Some sections contain H1/H2 headings inside the body.' : `${a.sections.length} H2 sections under one H1 title.` },
    { id: 'paragraphs', ok: longParagraphs === 0, severity: 'info', label: longParagraphs ? `${longParagraphs} paragraph(s) over 120 words — split them for readability.` : 'Paragraphs are a readable length.' },
    { id: 'claims', ok: claims.length === 0, severity: 'warning', label: claims.length ? `${claims.length} statement(s) look like statistics, studies or customer stories — verify and cite a real source, or remove them.` : 'No unsupported statistics, studies or customer stories detected.' },
    { id: 'faqs', ok: (a.faqs ?? []).length > 0, severity: 'info', label: (a.faqs ?? []).length ? `${(a.faqs ?? []).length} FAQs included.` : 'No FAQ section.' },
  ];
  const weight = { error: 3, warning: 2, info: 1 } as const;
  const total = checks.reduce((n, c) => n + weight[c.severity], 0);
  const passed = checks.filter((c) => c.ok).reduce((n, c) => n + weight[c.severity], 0);
  return { score: Math.round((passed / total) * 100), word_count: words, keyword_density: density, checks, claims_to_verify: claims };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export interface BlogAiStatus {
  configured: boolean;
  provider: string | null;
  model: string | null;
  image_generation: boolean;
  missing: string[];
}

export interface BlogAiActor {
  id: string;
  departmentCode: string;
  orgRole: 'admin' | 'team_lead' | 'employee';
}

const JSON_RETRY = 'Return valid JSON only.';

export class BlogAiService {
  private readonly text: BlogTextModel | null;
  private readonly image: BlogImageModel | null;
  private readonly cfg: BlogAiConfig;
  private readonly now: () => number;
  private readonly usage = new Map<string, number[]>();
  /** Max AI calls per user per 10 minutes (a full article is ~10 calls). */
  readonly rateLimit: number;

  constructor(opts: { config: BlogAiConfig; text?: BlogTextModel | null; image?: BlogImageModel | null; fetch?: FetchLike; now?: () => number; rateLimit?: number }) {
    this.cfg = opts.config;
    this.text = opts.text !== undefined ? opts.text : createBedrockTextModel(opts.config, opts.fetch);
    this.image = opts.image !== undefined ? opts.image : createBedrockImageModel(opts.config, opts.fetch);
    this.now = opts.now ?? Date.now;
    this.rateLimit = opts.rateLimit ?? 60;
  }

  status(): BlogAiStatus {
    const missing: string[] = [];
    if (this.cfg.provider === 'none') missing.push('BLOG_AI_PROVIDER (set to "bedrock")');
    else if (!this.text) {
      if (!this.cfg.accessKeyId) missing.push('AWS_ACCESS_KEY_ID');
      if (!this.cfg.secretAccessKey) missing.push('AWS_SECRET_ACCESS_KEY');
      if (!this.cfg.region) missing.push('BLOG_AI_REGION / AWS_REGION');
    }
    return { configured: Boolean(this.text), provider: this.text ? 'bedrock' : null, model: this.text?.label ?? null, image_generation: Boolean(this.image), missing };
  }

  private assertAllowed(actor: BlogAiActor): void {
    if (actor.orgRole !== 'admin' && actor.departmentCode !== 'marketing') {
      throw new BlogAiError(403, 'FORBIDDEN', 'Blog Automation is available to the Marketing department and Admins.');
    }
  }

  private consume(actor: BlogAiActor): void {
    const now = this.now();
    const recent = (this.usage.get(actor.id) ?? []).filter((t) => now - t < 10 * 60_000);
    if (recent.length >= this.rateLimit) throw new BlogAiError(429, 'RATE_LIMITED', 'Too many AI requests. Wait a few minutes and try again.');
    recent.push(now);
    this.usage.set(actor.id, recent);
  }

  private async ask<T>(system: string, prompt: string, maxTokens: number, parse: (text: string) => T, retryHint: string): Promise<T> {
    if (!this.text) throw new BlogAiError(503, 'AI_NOT_CONFIGURED', 'No AI provider is configured on the server.');
    const opts = { maxTokens: Math.min(maxTokens, this.cfg.maxTokens), temperature: this.cfg.temperature };
    let lastErr: unknown;
    // One automatic retry for malformed output or a transient provider error.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return parse(await this.text.complete(system, attempt ? `${prompt}\n\n${retryHint}` : prompt, opts));
      } catch (err) {
        lastErr = err;
        if (err instanceof BlogAiError && !['AI_INVALID_OUTPUT', 'AI_BUSY', 'AI_EMPTY'].includes(err.code)) throw err;
        if (!(err instanceof BlogAiError)) lastErr = new BlogAiError(502, 'AI_PROVIDER_ERROR', 'The AI service could not be reached. Try again.');
      }
    }
    throw lastErr;
  }

  /** One extra call that improves the result; a failure never fails the step. */
  private async optional<T>(system: string, prompt: string, maxTokens: number, parse: (text: string) => T): Promise<T | undefined> {
    try {
      return parse(await this.text!.complete(system, prompt, { maxTokens, temperature: 0 }));
    } catch {
      return undefined;
    }
  }

  async run(actor: BlogAiActor, body: Record<string, unknown>): Promise<unknown> {
    this.assertAllowed(actor);
    const action = String(body.action ?? '');
    if (action === 'status') return this.status();

    if (!['plan', 'section', 'seo', 'image'].includes(action)) throw new BlogAiError(400, 'VALIDATION', 'Unknown action.');
    if (action === 'image') {
      if (!this.image) throw new BlogAiError(503, 'IMAGE_NOT_CONFIGURED', 'Image generation is not configured. Upload a featured image instead.');
      const prompt = str(body.prompt, 'Image prompt', 1000, true);
      this.consume(actor);
      return this.image.generate(prompt);
    }
    if (!this.text) throw new BlogAiError(503, 'AI_NOT_CONFIGURED', 'No AI provider is configured on the server.');

    const brief = validateBrief(body.brief);
    this.consume(actor);

    if (action === 'plan') {
      const plan = await this.ask(SYSTEM_PROMPT, planPrompt(brief), 2500, (t) => validatePlan(parseModelJson(t)), JSON_RETRY);
      const warning = await this.optional(NAME_CHECK_SYSTEM, nameCheckPrompt(brief), 600, (t) => topicWarning(parseModelJson(t), brief));
      return warning ? { ...plan, topic_warning: warning } : plan;
    }

    const title = str(body.title, 'Title', 200, true);
    if (action === 'section') {
      const outline = validatePlan({ titles: [title], outline: body.outline }).outline;
      const index = Number(body.index);
      if (!Number.isInteger(index) || index < 0 || index >= outline.length) throw new BlogAiError(400, 'VALIDATION', 'Section index is out of range.');
      const instruction = str(body.instruction, 'Section instruction', 500);
      const heading = outline[index].heading;
      return this.ask(
        SECTION_SYSTEM_PROMPT,
        sectionPrompt(brief, title, outline, index, instruction),
        3000,
        (t) => validateSection(parseSectionAnswer(t, heading), heading),
        'Write the full section as Markdown text only.'
      );
    }

    // seo
    const headings = textList(body.headings, 12, 120);
    const intro = str(body.intro, 'Introduction', 4000);
    const seo = await this.ask(SYSTEM_PROMPT, seoPrompt(brief, title, headings, intro), 2500, (t) => validateSeo(parseModelJson(t), title, brief.primary_keyword), JSON_RETRY);
    if (seo.meta_description.length >= 120) return seo;
    // Models often write it too short: ask once for a longer version, keep the original if that fails.
    const longer = await this.optional(
      SYSTEM_PROMPT,
      `${briefText(brief)}

This meta description is too short (${seo.meta_description.length} characters): "${seo.meta_description}"
Keep it and add one short sentence with a concrete detail, so the total is 130-155 characters.
Return JSON: {"meta_description": "..."}`,
      300,
      (t) => clip(parseModelJson(t).meta_description, 400)
    );
    return longer && longer.length >= 120 && longer.length <= 160 ? { ...seo, meta_description: longer } : seo;
  }
}
