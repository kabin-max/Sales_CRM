/**
 * Partner custom fields — READ-ONLY lookup of partner_profiles in the shared
 * Digo project. Only HTTP GET requests are ever sent, so this module cannot
 * change the shared database (enforced by customFieldShadowGuard.test.ts).
 *
 * The read credential is an OPEN DECISION (plan question 1). Until it is
 * configured (`SHARED_SUPABASE_PARTNER_READ_KEY`), lookups return `null`
 * ("unknown"): creating fields still works from the CRM's partner picker, and
 * the orphan reconcile refuses to run.
 */
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface PartnerLookupConfig {
  sharedSupabaseUrl: string;
  /** Unset = lookups disabled. */
  partnerReadKey?: string | null;
  fetch?: FetchLike;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function getJson(cfg: PartnerLookupConfig, pathAndQuery: string, extraHeaders: Record<string, string> = {}): Promise<Response> {
  const f = cfg.fetch ?? fetch;
  return f(`${cfg.sharedSupabaseUrl.replace(/\/+$/, '')}/rest/v1/${pathAndQuery}`, {
    method: 'GET',
    headers: { apikey: cfg.partnerReadKey!, Authorization: `Bearer ${cfg.partnerReadKey}`, Accept: 'application/json', ...extraHeaders },
  });
}

export function partnerLookupEnabled(cfg: PartnerLookupConfig): boolean {
  return Boolean(cfg.sharedSupabaseUrl && cfg.partnerReadKey);
}

/** true / false, or null when unknown (lookup disabled or failed). */
export async function partnerExists(cfg: PartnerLookupConfig, partnerId: string): Promise<boolean | null> {
  if (!partnerLookupEnabled(cfg) || !UUID_RE.test(partnerId)) return UUID_RE.test(partnerId) ? null : false;
  try {
    const resp = await getJson(cfg, `partner_profiles?select=id&id=eq.${encodeURIComponent(partnerId)}&limit=1`);
    if (!resp.ok) return null;
    const rows = await resp.json();
    return Array.isArray(rows) && rows.length > 0;
  } catch {
    return null;
  }
}

/** Every partner id, or null if the list cannot be read completely. */
export async function listAllPartnerIds(cfg: PartnerLookupConfig): Promise<string[] | null> {
  if (!partnerLookupEnabled(cfg)) return null;
  const pageSize = 1000;
  const ids: string[] = [];
  try {
    for (let from = 0; from < 100_000; from += pageSize) {
      const resp = await getJson(cfg, 'partner_profiles?select=id&order=id', { Range: `${from}-${from + pageSize - 1}`, 'Range-Unit': 'items' });
      if (!resp.ok) return null;
      const rows = await resp.json();
      if (!Array.isArray(rows)) return null;
      for (const r of rows) if (r && typeof r.id === 'string') ids.push(r.id);
      if (rows.length < pageSize) return ids;
    }
    return null; // unexpectedly large: do not guess
  } catch {
    return null;
  }
}

/**
 * Name and email of one partner, for bill snapshots. GET only.
 * Returns the snapshot, null when the partner does not exist, or undefined when unknown.
 */
export async function getPartnerSnapshot(
  cfg: PartnerLookupConfig,
  partnerId: string,
): Promise<{ company_name: string; email: string } | null | undefined> {
  if (!partnerLookupEnabled(cfg) || !UUID_RE.test(partnerId)) return undefined;
  try {
    const resp = await getJson(cfg, `partner_profiles?select=id,company_name,email&id=eq.${encodeURIComponent(partnerId)}&limit=1`);
    if (!resp.ok) return undefined;
    const rows = await resp.json();
    if (!Array.isArray(rows)) return undefined;
    const row = rows[0] as { company_name?: unknown; email?: unknown } | undefined;
    if (!row) return null;
    return { company_name: String(row.company_name ?? ''), email: String(row.email ?? '') };
  } catch {
    return undefined;
  }
}
