import React from 'react';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import type { AdminListResult } from '@/lib/adminList/types';

const PAGE_SIZES = [25, 50, 100] as const;

export function AdminListPagination<T>({
  result,
  totalPages,
  startRow,
  endRow,
  onPage,
  onPageSize,
}: {
  result: AdminListResult<T>;
  totalPages: number;
  startRow: number;
  endRow: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-2.5 text-[11px] text-slate-500">
      <span>
        Showing {startRow}–{endRow} of {result.total}
      </span>
      <div className="flex items-center gap-2">
        <select
          value={result.pageSize}
          onChange={(event) => onPageSize(Number(event.target.value))}
          aria-label="Rows per page"
          className="crm-select h-8 text-xs"
        >
          {PAGE_SIZES.map((size) => (
            <option key={size} value={size}>
              {size} / page
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => onPage(Math.max(1, result.page - 1))}
          disabled={result.page <= 1}
          className="crm-icon-btn h-8 w-8 disabled:opacity-40"
          aria-label="Previous page"
        >
          <CaretLeft weight="bold" size={13} />
        </button>
        <span className="tabular-nums">
          Page {result.page} / {totalPages}
        </span>
        <button
          type="button"
          onClick={() => onPage(Math.min(totalPages, result.page + 1))}
          disabled={result.page >= totalPages}
          className="crm-icon-btn h-8 w-8 disabled:opacity-40"
          aria-label="Next page"
        >
          <CaretRight weight="bold" size={13} />
        </button>
      </div>
    </div>
  );
}