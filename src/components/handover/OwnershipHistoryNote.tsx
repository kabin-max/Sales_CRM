import React, { useEffect, useState } from 'react';
import { ClockCounterClockwise } from '@phosphor-icons/react';
import { handoverService } from '../../lib/handover/handoverService';
import type { OwnershipHistoryEntry } from '../../types/crm';

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** "Owned by <previous owner> until <date>" lines for a record that changed hands in a handover. */
export const OwnershipHistoryNote: React.FC<{
  recordTable: OwnershipHistoryEntry['record_table'];
  recordId: string;
  className?: string;
}> = ({ recordTable, recordId, className = '' }) => {
  const [entries, setEntries] = useState<OwnershipHistoryEntry[]>([]);

  useEffect(() => {
    let cancelled = false;
    handoverService
      .ownershipHistory(recordTable, recordId)
      .then((list) => {
        if (!cancelled) setEntries(list);
      })
      .catch(() => {
        if (!cancelled) setEntries([]);
      });
    return () => {
      cancelled = true;
    };
  }, [recordTable, recordId]);

  if (entries.length === 0) return null;
  return (
    <ul className={`space-y-0.5 text-[11px] text-slate-500 ${className}`}>
      {entries.map((e) => (
        <li key={e.id} className="flex items-center gap-1">
          <ClockCounterClockwise aria-hidden="true" size={12} className="shrink-0 text-slate-400" />
          <span>
            Owned by <span className="font-medium text-slate-600">{e.from_user_name || 'a former employee'}</span> until{' '}
            {formatDate(e.owned_until)}
          </span>
        </li>
      ))}
    </ul>
  );
};
