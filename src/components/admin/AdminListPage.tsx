import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DownloadSimple } from '@phosphor-icons/react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { crmStore } from '@/lib/crmStore';
import { downloadCsv } from '@/lib/adminList/utils';
import { formatStatus, statusBadgeClass } from '@/lib/adminList/helpers';
import type { AdminListQuery, AdminListResult, AdminModuleConfig, AdminRowAction } from '@/lib/adminList/types';
import { AdminListFilters } from './AdminListFilters';
import { AdminListTable } from './AdminListTable';
import { AdminListPagination } from './AdminListPagination';
import { AdminDetailDrawer } from './AdminDetailDrawer';
import { usePageLoading, usePageState } from '@/lib/pageMemory';

export function AdminListPage<T>({
  config,
  renderDetail,
}: {
  config: AdminModuleConfig<T>;
  renderDetail?: (row: T) => React.ReactNode;
}) {
  const { profile } = useAuth();
  const { showToast } = useToast();
  const [query, setQuery] = useState<AdminListQuery>({
    page: 1,
    pageSize: 25,
    sortBy: 'date',
    sortDir: 'desc',
  });
  const listKey = `${config.route}:${JSON.stringify(query)}`;
  const [result, setResult] = usePageState<AdminListResult<T>>(`admin-list:result:${listKey}`, {
    rows: [],
    total: 0,
    page: 1,
    pageSize: 25,
    summary: [],
  });
  const [loading, setLoading] = usePageLoading(`admin-list:result:${listKey}`);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<T | null>(null);
  const [exporting, setExporting] = useState(false);
  const [ownerOptions, setOwnerOptions] = useState<Array<{ value: string; label: string }>>([]);

  useEffect(() => {
    let active = true;
    if (!config.loadOwnerOptions) return;
    config
      .loadOwnerOptions()
      .then((options) => {
        if (active) setOwnerOptions(options);
      })
      .catch(() => {
        if (active) setOwnerOptions([]);
      });
    return () => {
      active = false;
    };
  }, [config]);

  const effectiveConfig = useMemo(
    () => ({ ...config, ownerOptions: config.ownerOptions ?? ownerOptions }),
    [config, ownerOptions]
  );

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      setResult(await config.load(query));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load records';
      setError(message);
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  }, [config, query, showToast, setResult, setLoading]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const refresh = () => void load();
    window.addEventListener('crm-data-updated', refresh);
    window.addEventListener('cms-data-updated', refresh);
    window.addEventListener('storage', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('crm-data-updated', refresh);
      window.removeEventListener('cms-data-updated', refresh);
      window.removeEventListener('storage', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [load]);

  /** Finds a record by id whatever the current filters are. */
  const findRecord = useCallback(
    async (id: string): Promise<T | null> => {
      for (let page = 1; page <= 50; page += 1) {
        const res = await config.load({ page, pageSize: 100, sortBy: 'date', sortDir: 'desc' });
        const match = res.rows.find((row) => (row as { id?: string }).id === id);
        if (match) return match;
        if (page * res.pageSize >= res.total) break;
      }
      return null;
    },
    [config]
  );

  // Deep link: `?id=<recordId>` (or the legacy `?clientId=`) opens that
  // record's drawer, scanning pages since the record may not be on page 1.
  const [searchParams, setSearchParams] = useSearchParams();
  const deepLinkId = searchParams.get('id') ?? searchParams.get('clientId');

  useEffect(() => {
    if (!deepLinkId) return;
    let active = true;
    (async () => {
      const match = await findRecord(deepLinkId);
      if (!active) return;
      if (match) setSelected(match);
      else showToast('The linked record could not be found.', 'error');
    })().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [findRecord, deepLinkId, showToast]);

  const runAction = async (action: AdminRowAction<T>, row: T) => {
    try {
      await action.run(row);
      showToast(action.successMessage, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : `${action.label} failed. Try again.`, 'error');
    }
    // Refresh after a failure too: it can mean someone else changed the record.
    const id = (row as { id?: string }).id;
    const [fresh] = await Promise.all([id ? findRecord(id).catch(() => null) : null, load()]);
    // Without fresh data, close the record rather than leave old buttons active.
    setSelected((current) => (current && (current as { id?: string }).id === id ? fresh : current));
  };

  const closeDetail = () => {
    setSelected(null);
    if (deepLinkId) {
      const next = new URLSearchParams(searchParams);
      next.delete('id');
      next.delete('clientId');
      setSearchParams(next, { replace: true });
    }
  };

  const updateQuery = (patch: Partial<AdminListQuery>) => {
    setQuery((prev) => ({ ...prev, ...patch, page: patch.page ?? 1 }));
  };

  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));
  const startRow = result.total === 0 ? 0 : (result.page - 1) * result.pageSize + 1;
  const endRow = Math.min(result.total, result.page * result.pageSize);

  const handleSort = (key: string) => {
    setQuery((prev) => ({
      ...prev,
      sortBy: key,
      sortDir: prev.sortBy === key && prev.sortDir === 'asc' ? 'desc' : 'asc',
      page: 1,
    }));
  };

  const handleExport = async () => {
    try {
      setExporting(true);
      // Pages are capped at 100 rows, so walk every page to export the full,
      // filtered list rather than just the first 100.
      const allRows: T[] = [];
      for (let page = 1; ; page += 1) {
        const res = await effectiveConfig.load({ ...query, page, pageSize: 100 });
        allRows.push(...res.rows);
        if (page * res.pageSize >= res.total || res.rows.length === 0) break;
      }
      const rows = allRows.map((row) => {
        const record: Record<string, unknown> = {};
        for (const column of effectiveConfig.columns) {
          record[column.label] = column.csv ? column.csv(row) : String(column.render(row) ?? '');
        }
        return record;
      });
      const filename = `${effectiveConfig.id}-${new Date().toISOString().slice(0, 10)}.csv`;
      downloadCsv(filename, rows);
      await crmStore.logAdminExport(filename, profile?.id || '').catch(() => undefined);
      showToast('CSV exported', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Export failed', 'error');
    } finally {
      setExporting(false);
    }
  };

  const summaryCards = useMemo(() => result.summary, [result.summary]);
  const hasActiveFilters =
    Boolean(query.search) ||
    Boolean(query.status) ||
    Boolean(query.ownerId) ||
    Boolean(query.source) ||
    Boolean(query.dateFrom) ||
    Boolean(query.dateTo);

  return (
    <div className="crm-page">
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[13px] text-slate-500">{config.description}</p>
        <button
          type="button"
          onClick={() => void handleExport()}
          disabled={exporting || loading}
          className="crm-btn-secondary h-9 self-start sm:self-auto"
        >
          <DownloadSimple aria-hidden="true" weight="bold" size={14} />
          <span>{exporting ? 'Exporting…' : 'Export CSV'}</span>
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {summaryCards.map((card) => (
          <div key={card.label} className="crm-kpi-card">
            <span className="crm-kpi-label">{card.label}</span>
            <div
              className={`mt-2 crm-kpi-value ${
                card.tone === 'emerald'
                  ? 'text-emerald-700'
                  : card.tone === 'amber'
                    ? 'text-amber-700'
                    : card.tone === 'rose'
                      ? 'text-rose-600'
                      : 'text-slate-900'
              }`}
            >
              {loading ? '—' : card.value}
            </div>
          </div>
        ))}
      </div>

      <div className="crm-card overflow-hidden">
        <div className="crm-toolbar">
          <AdminListFilters
            config={effectiveConfig}
            query={query}
            updateQuery={updateQuery}
            hasActiveFilters={hasActiveFilters}
          />
        </div>
        <AdminListTable
          config={effectiveConfig}
          result={result}
          loading={loading}
          error={error}
          query={query}
          hasActiveFilters={hasActiveFilters}
          onRetry={() => void load()}
          onSort={handleSort}
          onReset={() =>
            setQuery({ page: 1, pageSize: query.pageSize, sortBy: query.sortBy, sortDir: query.sortDir })
          }
          onOpenDetail={setSelected}
        />
        <AdminListPagination
          result={result}
          totalPages={totalPages}
          startRow={startRow}
          endRow={endRow}
          onPage={(page) => updateQuery({ page })}
          onPageSize={(pageSize) => updateQuery({ pageSize })}
        />
      </div>

      {selected && (
        <AdminDetailDrawer
          config={effectiveConfig}
          row={selected}
          renderDetail={renderDetail}
          onClose={closeDetail}
          onAction={(action) => runAction(action, selected)}
        />
      )}
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={`crm-badge ${statusBadgeClass(status)}`}>{formatStatus(status)}</span>;
}