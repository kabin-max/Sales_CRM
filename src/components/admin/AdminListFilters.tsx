import React from 'react';
import { MagnifyingGlass, X } from '@phosphor-icons/react';
import type { AdminListQuery, AdminModuleConfig } from '@/lib/adminList/types';

export function AdminListFilters<T>({
  config,
  query,
  updateQuery,
  hasActiveFilters,
}: {
  config: AdminModuleConfig<T>;
  query: AdminListQuery;
  updateQuery: (patch: Partial<AdminListQuery>) => void;
  hasActiveFilters: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
      <div className="relative w-full sm:w-64">
        <MagnifyingGlass
          aria-hidden="true"
          weight="bold"
          className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
        />
        <input
          type="text"
          value={query.search ?? ''}
          onChange={(event) => updateQuery({ search: event.target.value })}
          placeholder={config.searchPlaceholder || 'Search records…'}
          aria-label={`Search ${config.title}`}
          className="crm-input w-full pl-8 pr-8"
        />
        {query.search && (
          <button
            type="button"
            onClick={() => updateQuery({ search: '' })}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            aria-label="Clear search"
          >
            <X weight="bold" size={13} />
          </button>
        )}
      </div>

      {config.ownerOptions && config.ownerOptions.length > 1 && (
        <select
          value={query.ownerId ?? 'all'}
          onChange={(event) =>
            updateQuery({ ownerId: event.target.value === 'all' ? undefined : event.target.value })
          }
          aria-label={`Filter ${config.title} by employee`}
          className="crm-select sm:max-w-64"
        >
          {config.ownerOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}

      {config.statusOptions && config.statusOptions.length > 1 && (
        <select
          value={query.status ?? 'all'}
          onChange={(event) =>
            updateQuery({ status: event.target.value === 'all' ? undefined : event.target.value })
          }
          aria-label={`Filter ${config.title} by status`}
          className="crm-select sm:max-w-64"
        >
          {config.statusOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}

      {config.sourceOptions && config.sourceOptions.length > 1 && (
        <select
          value={query.source ?? 'all'}
          onChange={(event) =>
            updateQuery({ source: event.target.value === 'all' ? undefined : event.target.value })
          }
          aria-label={`Filter ${config.title}: ${config.sourceOptions?.[0]?.label ?? 'source'}`}
          className="crm-select sm:max-w-64"
        >
          {config.sourceOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}

      <input
        type="date"
        value={query.dateFrom ?? ''}
        onChange={(event) => updateQuery({ dateFrom: event.target.value || undefined })}
        aria-label={`${config.title} from date`}
        className="crm-input h-9 text-xs"
      />
      <input
        type="date"
        value={query.dateTo ?? ''}
        onChange={(event) => updateQuery({ dateTo: event.target.value || undefined })}
        aria-label={`${config.title} to date`}
        className="crm-input h-9 text-xs"
      />

      {hasActiveFilters && (
        <button
          type="button"
          onClick={() =>
            updateQuery({
              search: undefined,
              status: undefined,
              ownerId: undefined,
              source: undefined,
              dateFrom: undefined,
              dateTo: undefined,
            })
          }
          className="crm-btn-ghost"
        >
          Reset
        </button>
      )}
    </div>
  );
}