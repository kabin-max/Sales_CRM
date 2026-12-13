# Showing new blog posts on digosolution.com immediately

## Why posts don't appear
The website (Next.js App Router, behind CloudFront) serves `/blog` as a
statically cached page (`x-nextjs-cache: HIT`, `cache-control: s-maxage=31536000`).
It was rendered once and is reused for up to a year, so posts published later
(from Digo-CMS or this CRM) only show in the list after a redeploy. Individual
post pages (`/blog/<slug>`) are rendered on first visit, which is why the post
URL works while the list does not.

The fix belongs in the **website project**. The CRM side is already in place.

## 1. Website: add an on-demand revalidation route
Create `app/api/revalidate/route.ts` (adjust paths if the blog lives elsewhere):

```ts
import { revalidatePath } from 'next/cache';
import { NextResponse, type NextRequest } from 'next/server';

export async function POST(req: NextRequest) {
  const secret = req.headers.get('x-revalidate-secret');
  if (!process.env.REVALIDATE_SECRET || secret !== process.env.REVALIDATE_SECRET) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as { slug?: string | null };

  revalidatePath('/blog');                 // blog list
  revalidatePath('/blog/[slug]', 'page');  // every post page (covers renamed slugs)
  revalidatePath('/');                     // home page, if it shows recent posts
  if (body.slug) revalidatePath(`/blog/${body.slug}`);

  return NextResponse.json({ revalidated: true, at: Date.now() });
}
```

Set `REVALIDATE_SECRET` (a long random string) in the website's hosting
environment variables and redeploy the website once.

Optional safety net — in `app/blog/page.tsx` (and the home page if it lists
posts), refresh at most every 5 minutes even without the hook:

```ts
export const revalidate = 300;
```

### CloudFront
`revalidatePath` refreshes Next.js's cache. If CloudFront caches HTML using the
`s-maxage` header, CloudFront may keep serving the old page. Either:
- make the CloudFront cache policy for HTML routes respect a short TTL (or
  disable caching for `/blog*`, letting Next.js do the caching), or
- create a CloudFront invalidation for `/blog*` and `/` inside the route above.

Check with `curl -I https://www.digosolution.com/blog`: after publishing, the
`x-cache` header should not keep returning `Hit from cloudfront` for the stale page.

## 2. CRM: point it at the website
Add to `Sales_CRM/.env` (server-only — **no** `VITE_` prefix):

```
DIGO_SITE_REVALIDATE_URLS=https://www.digosolution.com/api/revalidate
DIGO_SITE_REVALIDATE_SECRET=<same value as the website's REVALIDATE_SECRET>
```

Add the Digo Academy site to `DIGO_SITE_REVALIDATE_URLS` (comma-separated)
if it renders blogs the same way. Restart `npm run dev`.

From then on, every blog change made through the CRM (publish, approve,
live-post update, unpublish, delete) calls the website in the background.
Failures are logged in the dev-server console and never block the save.
Posts published directly in Digo-CMS still need the `revalidate = 300`
safety net (or the same hook added to Digo-CMS).
