import React from 'react';
import { formatCurrency } from '@/lib/formatters';
import { CurrencyCode } from '@/types/crm';

/** Table cell: earned amount against the monthly earning target. */
export const EarningTargetCell: React.FC<{ earnedNpr: number; targetNpr: number; pct: number }> = ({ earnedNpr, targetNpr, pct }) => (
  <div className="w-44 text-[11px]">
    <div className="flex items-start justify-between gap-2">
      <span className="min-w-0 font-mono tabular-nums text-slate-700">
        {formatCurrency(earnedNpr, CurrencyCode.NPR)}
        {targetNpr > 0 && <> / {formatCurrency(targetNpr, CurrencyCode.NPR)}</>}
      </span>
      {targetNpr > 0 && <span className="font-semibold tabular-nums text-slate-800">{pct}%</span>}
    </div>
    {targetNpr > 0 ? (
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div className="h-full rounded-full bg-blue-600" style={{ width: `${pct}%` }} />
      </div>
    ) : (
      <span className="text-slate-500">No target set</span>
    )}
  </div>
);
