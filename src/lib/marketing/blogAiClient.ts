/**
 * Browser client for Blog Automation (server: supabase/functions/_shared/marketing/blogAi.ts).
 * The AI provider and its credentials stay on the server; the browser only
 * sends the brief and receives validated, sanitized content.
 */
import type {
  BlogAiStatus,
  BlogBrief,
  BlogPlan,
  BlogSeo,
  GeneratedSection,
  OutlineSection,
} from '../../../supabase/functions/_shared/marketing/blogAi.ts';
import { marketingServerCall, MarketingServerError } from './serverCall';

export type { BlogAiStatus, BlogBrief, BlogPlan, BlogSeo, GeneratedSection, OutlineSection };

const TARGET = { fn: 'blog-ai', devPath: '/__blog_ai' };

export const BLOG_AI_UNAVAILABLE: BlogAiStatus = {
  configured: false,
  provider: null,
  model: null,
  image_generation: false,
  missing: [],
};

export const blogAiClient = {
  async status(): Promise<BlogAiStatus> {
    try {
      return await marketingServerCall<BlogAiStatus>(TARGET, { action: 'status' });
    } catch (err) {
      if (err instanceof MarketingServerError && (err.status === 0 || err.status === 503 || err.status === 404)) return BLOG_AI_UNAVAILABLE;
      throw err;
    }
  },
  plan(brief: BlogBrief): Promise<BlogPlan> {
    return marketingServerCall<BlogPlan>(TARGET, { action: 'plan', brief });
  },
  section(brief: BlogBrief, title: string, outline: OutlineSection[], index: number, instruction = ''): Promise<GeneratedSection> {
    return marketingServerCall<GeneratedSection>(TARGET, { action: 'section', brief, title, outline, index, instruction });
  },
  seo(brief: BlogBrief, title: string, headings: string[], intro: string): Promise<BlogSeo> {
    return marketingServerCall<BlogSeo>(TARGET, { action: 'seo', brief, title, headings, intro });
  },
  image(prompt: string): Promise<{ base64: string; content_type: string }> {
    return marketingServerCall<{ base64: string; content_type: string }>(TARGET, { action: 'image', prompt });
  },
};

/** Turns a generated base64 image into a File for the existing upload pipeline. */
export function base64ToFile(base64: string, contentType: string, name: string): File {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], name, { type: contentType });
}
