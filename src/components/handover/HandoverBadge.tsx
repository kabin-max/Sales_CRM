import React, { useEffect, useReducer } from 'react';
import { crmHandover, type HandoverMark } from '../../lib/handover/crmHandover';
import type { OwnershipHistoryEntry } from '../../types/crm';

type RecordTable = OwnershipHistoryEntry['record_table'];

/** How long loaded marks are reused before a newly mounted screen reloads them. */
const MAX_AGE_MS = 10_000;

// One shared cache per table, so a board with many cards makes one request.
const marksByTable = new Map<RecordTable, { marks: Map<string, HandoverMark>; loadedAt: number }>();
const inFlight = new Map<RecordTable, Promise<void>>();
const subscribers = new Set<() => void>();

function loadMarks(table: RecordTable): Promise<void> {
  const pending = inFlight.get(table);
  if (pending) return pending;
  const req = crmHandover
    .handoverMarks(table)
    .then((marks) => {
      marksByTable.set(table, { marks, loadedAt: Date.now() });
      subscribers.forEach((notify) => notify());
    })
    .catch(() => {
      // Without marks the screen simply shows no "H"; nothing else depends on them.
    })
    .finally(() => inFlight.delete(table));
  inFlight.set(table, req);
  return req;
}

if (typeof window !== 'undefined') {
  window.addEventListener('crm-data-updated', () => {
    for (const table of marksByTable.keys()) void loadMarks(table);
  });
}

/** Clears cached marks (tests, sign-out). */
export function resetHandoverMarks(): void {
  marksByTable.clear();
  inFlight.clear();
}

/**
 * The handover that gave this record to its current owner, or null.
 * A record that later moved again (or whose handover was undone) has no mark.
 */
export function useHandoverMark(
  table: RecordTable,
  recordId: string | null | undefined,
  currentOwnerId: string | null | undefined
): HandoverMark | null {
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    subscribers.add(rerender);
    const cached = marksByTable.get(table);
    if (!cached || Date.now() - cached.loadedAt > MAX_AGE_MS) void loadMarks(table);
    return () => {
      subscribers.delete(rerender);
    };
  }, [table]);

  if (!recordId || !currentOwnerId) return null;
  const mark = marksByTable.get(table)?.marks.get(recordId);
  return mark && mark.to_user_id === currentOwnerId ? mark : null;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Small "H" marker on a client, lead or task that came to its owner in a handover. */
export const HandoverBadge: React.FC<{
  table: RecordTable;
  recordId: string | null | undefined;
  ownerId: string | null | undefined;
  className?: string;
}> = ({ table, recordId, ownerId, className = '' }) => {
  const mark = useHandoverMark(table, recordId, ownerId);
  if (!mark) return null;
  const label = `Handed over from ${mark.from_user_name} on ${formatDate(mark.owned_until)}`;
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-testid={`handover-badge-${recordId}`}
      className={`inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded border border-violet-300 bg-violet-50 px-1 text-[10px] font-bold leading-none text-violet-700 ${className}`}
    >
      H
    </span>
  );
};
