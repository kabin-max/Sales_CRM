/**
 * Local dev DB sync guard for handed-over records. Pure and dependency-free:
 * used by both the browser sync (crmStore) and the dev server merge
 * (vite.config.ts).
 *
 * Each browser keeps its own copy of the local CRM DB. A browser that has not
 * yet received a handover (typically the departing employee's) still holds the
 * record under its old owner; if it writes that copy back, the handover would
 * be silently undone. A copy is stale for a record exactly when it lacks a
 * live (not undone) ownership-history entry for that record that the other
 * side has. In that case the record from the side that knows the handover wins,
 * whatever the timestamps say. An undo is not affected: the undoing browser
 * has the entry, marked undone.
 */

interface HistoryRow {
  id?: unknown;
  record_table?: unknown;
  record_id?: unknown;
  undone_at?: unknown;
}

/** Collections that a handover moves, keyed by ownership-history record_table. */
export const HANDED_OVER_COLLECTIONS = {
  clients: 'clients',
  leads: 'leads',
  activities: 'activities',
} as const;

type Collection = (typeof HANDED_OVER_COLLECTIONS)[keyof typeof HANDED_OVER_COLLECTIONS];

/**
 * Record ids, per collection, whose handover `knowing` has and `unaware` has
 * not seen. For these records `unaware`'s copy must not win.
 */
export function recordsUnawareOfHandover(
  knowingHistory: unknown,
  unawareHistory: unknown
): Record<Collection, Set<string>> {
  const result: Record<Collection, Set<string>> = {
    clients: new Set(),
    leads: new Set(),
    activities: new Set(),
  };
  if (!Array.isArray(knowingHistory)) return result;
  const seen = new Set(
    (Array.isArray(unawareHistory) ? (unawareHistory as HistoryRow[]) : []).map((e) => String(e?.id ?? ''))
  );
  for (const e of knowingHistory as HistoryRow[]) {
    if (!e || e.undone_at) continue;
    const collection = HANDED_OVER_COLLECTIONS[String(e.record_table) as keyof typeof HANDED_OVER_COLLECTIONS];
    if (!collection || seen.has(String(e.id ?? ''))) continue;
    result[collection].add(String(e.record_id ?? ''));
  }
  return result;
}

type Row = Record<string, unknown>;
type State = Record<string, unknown>;

/**
 * Dev server merge: after the usual newest-wins merge of a handed-over
 * collection, puts back the copy from whichever side knows about a handover
 * when the other side does not.
 */
export function preferHandoverAwareRows(
  key: Collection,
  mergedRows: Row[],
  existing: State,
  incoming: State
): Row[] {
  const incomingIsStale = recordsUnawareOfHandover(existing.ownershipHistory, incoming.ownershipHistory)[key];
  const existingIsStale = recordsUnawareOfHandover(incoming.ownershipHistory, existing.ownershipHistory)[key];
  if (incomingIsStale.size === 0 && existingIsStale.size === 0) return mergedRows;
  const pick = (side: State, id: string) =>
    (Array.isArray(side[key]) ? (side[key] as Row[]) : []).find((r) => String(r.id ?? '') === id);
  return mergedRows.map((row) => {
    const id = String(row.id ?? '');
    if (incomingIsStale.has(id)) return pick(existing, id) ?? row;
    if (existingIsStale.has(id)) return pick(incoming, id) ?? row;
    return row;
  });
}
