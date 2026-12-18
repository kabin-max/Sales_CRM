/**
 * PublishRepo implementations.
 *
 * - createStatePublishRepo: over a JSON state object ({ contents, publish_targets,
 *   activities }) — the dev API's .local-dm-db.json and unit tests. Every method
 *   reads, changes and writes synchronously, so calls cannot interleave.
 * - createPostgrestPublishRepo: Supabase PostgREST with the service role
 *   (Edge Function only). transitionTargets is a single conditional UPDATE
 *   (status=in.(...)), which is the database-level duplicate guard.
 */
import type { PublishableContent, PublishTargetStatus, SocialPublishTarget } from './socialTypes.ts';
import type { ContentPublishPatch, FetchLike, PublishActivity, PublishRepo, TargetPatch } from './socialPublishing.ts';

export interface PublishStateShape {
  contents: PublishableContent[];
  publish_targets?: SocialPublishTarget[];
  activities: unknown[];
}

export function createStatePublishRepo<S extends PublishStateShape>(read: () => S, write: (state: S) => void): PublishRepo {
  const targetsOf = (s: S) => (s.publish_targets ??= []);
  return {
    async getContent(id) {
      return read().contents.find((c) => c.id === id) ?? null;
    },
    async listTargets(contentId) {
      return targetsOf(read()).filter((t) => t.content_id === contentId);
    },
    async getTarget(id) {
      return targetsOf(read()).find((t) => t.id === id) ?? null;
    },
    async insertTargets(rows) {
      const s = read();
      const list = targetsOf(s);
      for (const r of rows) {
        if (list.some((t) => t.id === r.id || (t.content_id === r.content_id && t.brand === r.brand && t.platform === r.platform))) {
          throw new Error('CONFLICT: publish target already exists');
        }
      }
      list.push(...rows);
      write(s);
    },
    async transitionTargets(ids, fromStatuses, patch) {
      const s = read();
      const changed: SocialPublishTarget[] = [];
      s.publish_targets = targetsOf(s).map((t) => {
        if (!ids.includes(t.id) || !fromStatuses.includes(t.status)) return t;
        const next = { ...t, ...patch } as SocialPublishTarget;
        changed.push(next);
        return next;
      });
      if (changed.length) write(s);
      return changed;
    },
    async updateContent(id, patch) {
      const s = read();
      s.contents = s.contents.map((c) => (c.id === id ? { ...c, ...patch } : c));
      write(s);
    },
    async addActivity(row) {
      const s = read();
      s.activities = [row, ...s.activities];
      write(s);
    },
    async listDueTargets(nowIso, limit) {
      return targetsOf(read())
        .filter((t) => t.status === 'scheduled' && t.scheduled_for && t.scheduled_for <= nowIso)
        .sort((a, b) => String(a.scheduled_for).localeCompare(String(b.scheduled_for)))
        .slice(0, limit);
    },
    async listStaleTargets(beforeIso, limit) {
      return targetsOf(read())
        .filter((t) => (t.status === 'queued' || t.status === 'publishing') && (t.last_attempt_at ?? t.updated_at) < beforeIso)
        .slice(0, limit);
    },
  };
}

/** In-memory repo for tests. */
export function createMemoryPublishRepo(initial?: Partial<PublishStateShape>): PublishRepo & { state: PublishStateShape } {
  const state: PublishStateShape = { contents: [], publish_targets: [], activities: [], ...initial };
  const repo = createStatePublishRepo(() => state, () => undefined);
  return Object.assign(repo, { state });
}

// ---------------------------------------------------------------------------
// PostgREST (Supabase) — Edge Function only
// ---------------------------------------------------------------------------

export interface PostgrestRepoConfig {
  supabaseUrl: string;
  serviceRoleKey: string;
  fetch?: FetchLike;
}

const CONTENT_COLUMNS =
  'id,title,brand,brands,platform,platforms,caption,hashtags,asset_url,asset_name,status,approved_at,approved_by,reviewer_id,creator_id,created_by,project_id,planned_publish_at,published_at,published_url,ai_status,updated_at';

export function createPostgrestPublishRepo(cfg: PostgrestRepoConfig): PublishRepo {
  const base = `${cfg.supabaseUrl.replace(/\/+$/, '')}/rest/v1`;
  const f = cfg.fetch ?? ((i: string, init?: RequestInit) => fetch(i, init));
  const headers = (extra: Record<string, string> = {}) => ({
    apikey: cfg.serviceRoleKey,
    Authorization: `Bearer ${cfg.serviceRoleKey}`,
    'Content-Type': 'application/json',
    ...extra,
  });
  const q = encodeURIComponent;
  const call = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const res = await f(`${base}${path}`, init);
    const text = await res.text();
    if (!res.ok) throw new Error(`Database request failed (${res.status}): ${text.slice(0, 200)}`);
    return (text ? JSON.parse(text) : null) as T;
  };
  const inList = (values: string[]) => `(${values.map((v) => `"${v.replace(/"/g, '')}"`).join(',')})`;

  return {
    async getContent(id) {
      const rows = await call<PublishableContent[]>(`/social_contents?id=eq.${q(id)}&select=${CONTENT_COLUMNS}`, { headers: headers() });
      return rows[0] ?? null;
    },
    async listTargets(contentId) {
      return call<SocialPublishTarget[]>(`/social_publish_targets?content_id=eq.${q(contentId)}&order=created_at.asc`, { headers: headers() });
    },
    async getTarget(id) {
      const rows = await call<SocialPublishTarget[]>(`/social_publish_targets?id=eq.${q(id)}`, { headers: headers() });
      return rows[0] ?? null;
    },
    async insertTargets(rows) {
      await call(`/social_publish_targets`, { method: 'POST', headers: headers({ Prefer: 'return=minimal' }), body: JSON.stringify(rows) });
    },
    async transitionTargets(ids, fromStatuses: PublishTargetStatus[], patch: TargetPatch) {
      if (!ids.length) return [];
      return call<SocialPublishTarget[]>(
        `/social_publish_targets?id=in.${q(inList(ids))}&status=in.${q(inList(fromStatuses))}`,
        { method: 'PATCH', headers: headers({ Prefer: 'return=representation' }), body: JSON.stringify(patch) }
      );
    },
    async updateContent(id, patch: ContentPublishPatch) {
      await call(`/social_contents?id=eq.${q(id)}`, { method: 'PATCH', headers: headers({ Prefer: 'return=minimal' }), body: JSON.stringify(patch) });
    },
    async addActivity(row: PublishActivity) {
      await call(`/dm_activities`, { method: 'POST', headers: headers({ Prefer: 'return=minimal' }), body: JSON.stringify(row) });
    },
    async listDueTargets(nowIso, limit) {
      return call<SocialPublishTarget[]>(
        `/social_publish_targets?status=eq.scheduled&scheduled_for=lte.${q(nowIso)}&order=scheduled_for.asc&limit=${limit}`,
        { headers: headers() }
      );
    },
    async listStaleTargets(beforeIso, limit) {
      return call<SocialPublishTarget[]>(
        `/social_publish_targets?status=in.(queued,publishing)&last_attempt_at=lt.${q(beforeIso)}&limit=${limit}`,
        { headers: headers() }
      );
    },
  };
}
