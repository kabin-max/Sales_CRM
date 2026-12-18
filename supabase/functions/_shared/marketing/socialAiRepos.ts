/**
 * AiRepo implementations (see socialAi.ts).
 *
 * - createStateAiRepo: over a JSON state object ({ contents, ai_generations,
 *   activities }) — the dev API's .local-dm-db.json and unit tests. Each method
 *   reads, changes and writes synchronously, so calls cannot interleave.
 * - createPostgrestAiRepo: Supabase PostgREST with the service role (Edge
 *   Function only). transitionGeneration / updateContent are single conditional
 *   PATCHes (compare-and-set) and the partial unique index of migration 032 is
 *   the "one request in flight per content" guard.
 */
import type { SocialAiGenerationRow } from './socialTypes.ts';
import type { FetchLike, PublishActivity } from './socialPublishing.ts';
import type { AiContent, AiContentPatch, AiGenerationPatch, AiRepo } from './socialAi.ts';

export interface AiStateShape {
  contents: AiContent[];
  ai_generations?: SocialAiGenerationRow[];
  activities: unknown[];
}

export function createStateAiRepo<S extends AiStateShape>(read: () => S, write: (state: S) => void): AiRepo {
  const gens = (s: S) => (s.ai_generations ??= []);
  return {
    async getContent(id) {
      return read().contents.find((c) => c.id === id) ?? null;
    },
    async getGeneration(id) {
      return gens(read()).find((g) => g.id === id) ?? null;
    },
    async insertGeneration(row) {
      const s = read();
      const list = gens(s);
      if (list.some((g) => g.id === row.id || (g.content_id === row.content_id && g.status === 'requested'))) {
        throw new Error('CONFLICT: a generation is already in flight for this content');
      }
      list.push(row);
      write(s);
    },
    async transitionGeneration(id, fromStatuses, patch: AiGenerationPatch) {
      const s = read();
      const changed: SocialAiGenerationRow[] = [];
      s.ai_generations = gens(s).map((g) => {
        if (g.id !== id || !fromStatuses.includes(g.status)) return g;
        const next = { ...g, ...patch } as SocialAiGenerationRow;
        changed.push(next);
        return next;
      });
      if (changed.length) write(s);
      return changed;
    },
    async updateContent(id, patch: AiContentPatch, onlyIfGenerationId) {
      const s = read();
      let changed = false;
      s.contents = s.contents.map((c) => {
        if (c.id !== id) return c;
        if (onlyIfGenerationId && c.ai_generation_id !== onlyIfGenerationId) return c;
        changed = true;
        return { ...c, ...patch };
      });
      if (changed) write(s);
      return changed;
    },
    async addActivity(row: PublishActivity) {
      const s = read();
      s.activities = [row, ...s.activities];
      write(s);
    },
    async listExpired(nowIso, limit) {
      return gens(read())
        .filter((g) => g.status === 'requested' && g.expires_at < nowIso)
        .slice(0, limit);
    },
  };
}

/** In-memory repo for tests. */
export function createMemoryAiRepo(initial?: Partial<AiStateShape>): AiRepo & { state: AiStateShape } {
  const state: AiStateShape = { contents: [], ai_generations: [], activities: [], ...initial };
  return Object.assign(createStateAiRepo(() => state, () => undefined), { state });
}

// ---------------------------------------------------------------------------
// PostgREST (Supabase) — Edge Function only
// ---------------------------------------------------------------------------

export interface PostgrestAiRepoConfig {
  supabaseUrl: string;
  serviceRoleKey: string;
  fetch?: FetchLike;
}

const CONTENT_COLUMNS =
  'id,title,brand,brands,platform,platforms,caption,hashtags,asset_url,asset_name,status,creator_id,created_by,reviewer_id,project_id,ai_status,ai_generation_id,updated_at';

export function createPostgrestAiRepo(cfg: PostgrestAiRepoConfig): AiRepo {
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
      const rows = await call<AiContent[]>(`/social_contents?id=eq.${q(id)}&select=${CONTENT_COLUMNS}`, { headers: headers() });
      return rows[0] ?? null;
    },
    async getGeneration(id) {
      const rows = await call<SocialAiGenerationRow[]>(`/social_ai_generations?id=eq.${q(id)}`, { headers: headers() });
      return rows[0] ?? null;
    },
    async insertGeneration(row) {
      await call(`/social_ai_generations`, { method: 'POST', headers: headers({ Prefer: 'return=minimal' }), body: JSON.stringify(row) });
    },
    async transitionGeneration(id, fromStatuses, patch) {
      return call<SocialAiGenerationRow[]>(
        `/social_ai_generations?id=eq.${q(id)}&status=in.${q(inList(fromStatuses))}`,
        { method: 'PATCH', headers: headers({ Prefer: 'return=representation' }), body: JSON.stringify(patch) }
      );
    },
    async updateContent(id, patch, onlyIfGenerationId) {
      const cond = onlyIfGenerationId ? `&ai_generation_id=eq.${q(onlyIfGenerationId)}` : '';
      const rows = await call<Array<{ id: string }>>(`/social_contents?id=eq.${q(id)}${cond}&select=id`, {
        method: 'PATCH',
        headers: headers({ Prefer: 'return=representation' }),
        body: JSON.stringify(patch),
      });
      return Array.isArray(rows) && rows.length > 0;
    },
    async addActivity(row) {
      await call(`/dm_activities`, { method: 'POST', headers: headers({ Prefer: 'return=minimal' }), body: JSON.stringify(row) });
    },
    async listExpired(nowIso, limit) {
      return call<SocialAiGenerationRow[]>(
        `/social_ai_generations?status=eq.requested&expires_at=lt.${q(nowIso)}&order=expires_at.asc&limit=${limit}`,
        { headers: headers() }
      );
    },
  };
}
