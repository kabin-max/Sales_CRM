/**
 * Media resolvers for social publishing.
 *
 * The publishing service only depends on the MediaResolver interface: it asks
 * for "a URL the automation can download for this stored asset". Supabase
 * Storage is one implementation; moving posters to MinIO or Amazon S3 means
 * adding a resolver that returns a presigned GET URL — the service, payload and
 * n8n workflow do not change.
 */
import { guessContentType, PublishError, type FetchLike, type MediaResolver, type PublishMedia } from './socialPublishing.ts';

function fileNameOf(url: string, name: string | null): string {
  if (name && name.trim()) return name.trim().slice(0, 200);
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop();
    return last ? decodeURIComponent(last).slice(0, 200) : 'poster';
  } catch {
    return 'poster';
  }
}

function assertHttpsUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new PublishError(400, 'MEDIA_UNAVAILABLE', 'The poster URL is invalid.');
  }
  if (parsed.protocol !== 'https:') {
    throw new PublishError(400, 'MEDIA_UNAVAILABLE', 'The poster must be stored on an https URL the automation can reach.');
  }
  return parsed;
}

/** Passes public https URLs through unchanged (CDN, public bucket, website). */
export function createPublicUrlMediaResolver(): MediaResolver {
  return {
    async resolve(assetUrl, assetName): Promise<PublishMedia> {
      assertHttpsUrl(assetUrl);
      return { url: assetUrl, expires_at: null, content_type: guessContentType(assetName || assetUrl), file_name: fileNameOf(assetUrl, assetName) };
    },
  };
}

export interface SupabaseMediaConfig {
  supabaseUrl: string;
  /** Service-role key: used server-side only to sign download URLs. */
  serviceRoleKey: string;
  /** Lifetime of the signed URL handed to the automation. Default 1 hour. */
  expiresInSeconds?: number;
  fetch?: FetchLike;
  now?: () => Date;
  /**
   * Refuse URLs outside this project's Storage instead of passing them through
   * (AI generation: the automation must never be sent an arbitrary URL).
   */
  rejectExternal?: boolean;
  /** When set, only objects in these buckets are signed. */
  allowedBuckets?: string[];
}

/**
 * Supabase Storage: objects of this project (public, authenticated or already
 * signed URLs) are re-signed with a short-lived URL so private buckets work too.
 * Any other https URL is passed through.
 */
export function createSupabaseStorageMediaResolver(cfg: SupabaseMediaConfig): MediaResolver {
  const base = cfg.supabaseUrl.replace(/\/+$/, '');
  const f = cfg.fetch ?? ((i: string, init?: RequestInit) => fetch(i, init));
  const now = cfg.now ?? (() => new Date());
  const ttl = cfg.expiresInSeconds && cfg.expiresInSeconds > 0 ? Math.min(cfg.expiresInSeconds, 7 * 86400) : 3600;
  const passthrough = createPublicUrlMediaResolver();
  const re = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/storage/v1/object/(?:public|sign|authenticated)/([^/]+)/([^?#]+)`);

  return {
    async resolve(assetUrl, assetName) {
      const m = re.exec(assetUrl);
      if (!m) {
        if (cfg.rejectExternal) throw new PublishError(400, 'MEDIA_UNAVAILABLE', 'The poster must be uploaded to the CRM media storage.');
        return passthrough.resolve(assetUrl, assetName);
      }
      const bucket = decodeURIComponent(m[1]);
      if (cfg.allowedBuckets && !cfg.allowedBuckets.includes(bucket)) {
        throw new PublishError(400, 'MEDIA_UNAVAILABLE', 'The poster is stored in a location the automation may not read. Re-upload it.');
      }
      const path = m[2].split('/').map((s) => decodeURIComponent(s));
      if (path.some((s) => s === '..' || s === '')) throw new PublishError(400, 'MEDIA_UNAVAILABLE', 'The poster path is invalid.');
      const encodedPath = path.map(encodeURIComponent).join('/');
      const res = await f(`${base}/storage/v1/object/sign/${encodeURIComponent(bucket)}/${encodedPath}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${cfg.serviceRoleKey}`, apikey: cfg.serviceRoleKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresIn: ttl }),
      });
      if (!res.ok) throw new PublishError(502, 'MEDIA_UNAVAILABLE', `The poster could not be signed for download (storage HTTP ${res.status}).`);
      const json = (await res.json().catch(() => ({}))) as { signedURL?: string; signedUrl?: string };
      const signed = json.signedURL ?? json.signedUrl;
      if (!signed) throw new PublishError(502, 'MEDIA_UNAVAILABLE', 'Storage did not return a signed URL.');
      const url = /^https?:\/\//.test(signed) ? signed : `${base}/storage/v1${signed.startsWith('/') ? '' : '/'}${signed}`;
      return {
        url,
        expires_at: new Date(now().getTime() + ttl * 1000).toISOString(),
        content_type: guessContentType(assetName || assetUrl),
        file_name: fileNameOf(assetUrl, assetName),
      };
    },
  };
}
