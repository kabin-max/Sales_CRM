/** Browser client for Google index status (server: supabase/functions/_shared/marketing/searchConsole.ts). */
import type { IndexStatus, SearchConsoleStatus } from '../../../supabase/functions/_shared/marketing/searchConsole.ts';
import type { CmsBlogPost } from '../../types/cms';
import { marketingServerCall } from './serverCall';

export type { IndexStatus, SearchConsoleStatus };

const TARGET = { fn: 'search-console', devPath: '/__search_console' };
const DEFAULT_SITE = 'https://www.digosolution.com';

export const searchConsoleClient = {
  status: () => marketingServerCall<SearchConsoleStatus>(TARGET, { action: 'status' }),
  inspect: (path: string) => marketingServerCall<IndexStatus>(TARGET, { action: 'inspect', path }),
};

/** Path of a post on digosolution.com, or null when it is not public there. */
export function publicPostPath(post: Pick<CmsBlogPost, 'id' | 'slug' | 'status' | 'category' | 'show_on_solution'>): string | null {
  if (post.status !== 'published' || post.show_on_solution === false) return null;
  return `/${post.category === 'Case Studies' ? 'case-studies' : 'blog'}/${post.slug || post.id}`;
}

export function publicPostUrl(path: string, connection: SearchConsoleStatus | null): string {
  return `${connection?.site_base_url ?? DEFAULT_SITE}${path}`;
}

/** The page's own report when known; otherwise the property (or Search Console home). */
export function searchConsoleUrl(connection: SearchConsoleStatus | null, result: IndexStatus | null): string {
  if (result?.search_console_url) return result.search_console_url;
  const home = 'https://search.google.com/search-console';
  return connection?.configured ? `${home}?resource_id=${encodeURIComponent(connection.property)}` : home;
}
