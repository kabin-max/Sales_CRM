import React from 'react';
import { ArrowDown, ArrowUp } from '@phosphor-icons/react';
import type { AdminListQuery, AdminListResult, AdminModuleConfig } from '@/lib/adminList/types';

export function AdminListTable<T>({
  config,
  result,
  loading,
  error,
  query,
  hasActiveFilters,
  onRetry,
  onSort,
  onReset,
  onOpenDetail,
}: {
  config: AdminModuleConfig<T>;
  result: AdminListResult<T>;
  loading: boolean;
  error: string | null;
  query: AdminListQuery;
  hasActiveFilters: boolean;
  onRetry: () => void;
  onSort: (key: string) => void;
  onReset: () => void;
  onOpenDetail: (row: T) => void;
}) {
  if (error) {
    return (
      <div className="crm-empty">
        <p className="text-sm font-semibold text-rose-700">Could not load records</p>
        <p className="mt-1 text-xs text-slate-500">{error}</p>
        <button type="button" onClick={onRetry} className="crm-btn-secondary mt-3">
          Retry
        </button>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="space-y-2.5 p-4">
        {Array.from({ length: 6 }).map((_, index) => (
          <div key={index} className="crm-skeleton h-11" />
        ))}
      </div>
    );
  }

  if (result.rows.length === 0) {
    return (
      <div className="crm-empty">
        <h3 className="text-sm font-semibold text-slate-900">
          {config.emptyTitle || 'No records found'}
        </h3>
        <p className="mt-1 max-w-md text-xs text-slate-500">
          {hasActiveFilters
            ? 'No records match the current filters.'
            : config.emptyDescription || 'Records will appear here once the team creates them.'}
        </p>
        {hasActiveFilters && (
          <button type="button" onClick={onReset} className="crm-btn-secondary mt-3">
            Clear filters
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="crm-table crm-table-actions">
        <thead>
          <tr>
            {config.columns.map((column) => (
              <th key={column.key} className={column.className}>
                {column.sortable ? (
                  <button
                    type="button"
                    onClick={() => onSort(column.key)}
                    className="inline-flex items-center gap-1 uppercase tracking-wider hover:text-slate-700"
                  >
                    {column.label}
                    {query.sortBy === column.key &&
                      (query.sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                  </button>
                ) : (
                  column.label
                )}
              </th>
            ))}
            <th className="text-right">Actions</th>
          </tr>
        </thead>
        <tbody>
          {result.rows.map((row, index) => (
            <tr key={String((row as { id?: string }).id ?? index)}>
              {config.columns.map((column) => (
                <td key={column.key} className={column.className}>
                  {column.render(row)}
                </td>
              ))}
              <td className="text-right">
                <button
                  type="button"
                  onClick={() => onOpenDetail(row)}
                  className="crm-btn-secondary h-7 px-2 text-xs"
                >
                  View
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}