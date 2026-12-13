/**
 * HRMS — private file storage on Supabase Storage (bucket `hr-private`).
 * Uses the service role inside the function only; callers receive 5-minute
 * signed URLs after the core has checked their access. Nothing is public.
 */
import type { FileStore } from '../_shared/hrms/repo.ts';
import { HrError } from '../_shared/hrms/types.ts';

export const HR_BUCKET = 'hr-private';

function encodePath(path: string): string {
  if (!/^[A-Za-z0-9._/-]{1,300}$/.test(path) || path.includes('..') || path.startsWith('/')) {
    throw new HrError(400, 'BAD_PATH', 'Invalid file path.');
  }
  return path.split('/').map(encodeURIComponent).join('/');
}

export function createSupabaseFileStore(supabaseUrl: string, serviceRoleKey: string): FileStore {
  const base = `${supabaseUrl.replace(/\/+$/, '')}/storage/v1`;
  const auth = { Authorization: `Bearer ${serviceRoleKey}`, apikey: serviceRoleKey };
  return {
    async put(path, bytes, contentType) {
      const res = await fetch(`${base}/object/${HR_BUCKET}/${encodePath(path)}`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': contentType, 'x-upsert': 'false' },
        body: bytes,
      });
      if (!res.ok) throw new HrError(502, 'STORAGE_ERROR', 'The file could not be stored. Try again.');
    },
    async get(path) {
      const res = await fetch(`${base}/object/${HR_BUCKET}/${encodePath(path)}`, { headers: auth });
      if (res.status === 404 || res.status === 400) return null;
      if (!res.ok) throw new HrError(502, 'STORAGE_ERROR', 'The file could not be read.');
      return { bytes: new Uint8Array(await res.arrayBuffer()), contentType: res.headers.get('content-type') ?? 'application/octet-stream' };
    },
    async signedUrl(path, ttlSeconds) {
      const res = await fetch(`${base}/object/sign/${HR_BUCKET}/${encodePath(path)}`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresIn: ttlSeconds }),
      });
      if (!res.ok) throw new HrError(502, 'STORAGE_ERROR', 'The file link could not be created.');
      const out = (await res.json()) as { signedURL?: string; signedUrl?: string };
      const rel = out.signedURL ?? out.signedUrl;
      if (!rel) throw new HrError(502, 'STORAGE_ERROR', 'The file link could not be created.');
      return rel.startsWith('http') ? rel : `${base}${rel.startsWith('/') ? '' : '/'}${rel}`;
    },
  };
}
