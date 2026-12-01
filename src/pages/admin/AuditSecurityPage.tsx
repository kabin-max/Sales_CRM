import React, { useState, useEffect, useMemo } from 'react';
import * as XLSX from 'xlsx';
import {
  ArrowClockwise,
  DownloadSimple,
  MagnifyingGlass,
  X,
} from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { AuditLog, Client, Deal, Activity } from '../../types/crm';

function summarizeLogDetails(log: AuditLog): string {
  const raw = log.details ?? log.new_data;
  if (!raw) return '—';
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'object') {
    const entries = Object.entries(raw as Record<string, unknown>)
      .filter(([, v]) => v !== null && v !== undefined && v !== '')
      .slice(0, 3)
      .map(([k, v]) => `${k}: ${typeof v === 'object' ? '[...]' : String(v)}`);
    return entries.length > 0 ? entries.join(' · ') : 'Record updated';
  }
  return String(raw);
}

export const AuditSecurityPage: React.FC = () => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const isAdmin = profile?.role === 'admin';

  const [activeTab, setActiveTab] = useState<'audit' | 'trash'>('audit');
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [deletedRecords, setDeletedRecords] = useState<{
    clients: Client[];
    deals: Deal[];
    activities: Activity[];
  }>({ clients: [], deals: [], activities: [] });

  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [actionFilter, setActionFilter] = useState<string>('all');
  const [exporting, setExporting] = useState(false);

  const loadData = async () => {
    try {
      setLoading(true);
      const [logs, deleted] = await Promise.all([
        crmStore.getAuditLogs(),
        crmStore.getDeletedRecords(),
      ]);
      setAuditLogs(logs);
      setDeletedRecords(deleted);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load activity history';
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    const handleUpdate = () => loadData();
    window.addEventListener('crm-data-updated', handleUpdate);
    return () => window.removeEventListener('crm-data-updated', handleUpdate);
  }, []);

  const filteredLogs = useMemo(() => {
    return auditLogs.filter((log) => {
      if (actionFilter !== 'all' && log.action !== actionFilter) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesEntity = (log.entityType || log.table_name || '').toLowerCase().includes(q);
        const matchesAction = log.action.toLowerCase().includes(q);
        const matchesUser = (log.userName || log.actor_name || log.actor_id || '').toLowerCase().includes(q);
        if (!matchesEntity && !matchesAction && !matchesUser) {
          return false;
        }
      }
      return true;
    });
  }, [auditLogs, actionFilter, searchQuery]);

  const handleRestore = async (tableName: 'clients' | 'deals' | 'activities', id: string) => {
    try {
      await crmStore.restoreSoftDeletedRecord(tableName, id);
      showToast('Record restored', 'success');
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Restore failed';
      showToast(message, 'error');
    }
  };

  const handleExportDatabase = async () => {
    try {
      setExporting(true);
      const [clients, deals, activities, logs] = await Promise.all([
        crmStore.getClients(),
        crmStore.getDeals(),
        crmStore.getActivities(),
        crmStore.getAuditLogs(),
      ]);

      const wb = XLSX.utils.book_new();

      const safeClientSummary = clients.map((c) => ({
        id: c.id,
        company: c.company || c.company_name,
        contact_person: c.name || c.contact_name,
        source: c.leadSource || c.source,
        owner_id: c.ownerId || c.owner_id,
        created_at: c.created_at,
      }));
      const clientsSheet = XLSX.utils.json_to_sheet(safeClientSummary);
      XLSX.utils.book_append_sheet(wb, clientsSheet, 'Clients Summary');

      const dealsSheet = XLSX.utils.json_to_sheet(deals);
      XLSX.utils.book_append_sheet(wb, dealsSheet, 'Deals');

      const activitiesSheet = XLSX.utils.json_to_sheet(activities);
      XLSX.utils.book_append_sheet(wb, activitiesSheet, 'Activities');

      const logsSheet = XLSX.utils.json_to_sheet(logs);
      XLSX.utils.book_append_sheet(wb, logsSheet, 'Change History');

      const dateStr = new Date().toISOString().split('T')[0];
      const filename = `Digo_Sales_CRM_Backup_${dateStr}.xlsx`;

      XLSX.writeFile(wb, filename);
      await crmStore.logAdminExport(filename, user?.id || '');

      showToast('Backup downloaded', 'success');
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Export failed';
      showToast(message, 'error');
    } finally {
      setExporting(false);
    }
  };

  const totalDeletedCount =
    deletedRecords.clients.length +
    deletedRecords.deals.length +
    deletedRecords.activities.length;

  return (
    <div className="crm-page">
      <div className="crm-card overflow-hidden">
        {/* Single Unified Header & Filter Toolbar */}
        <div className="crm-toolbar">
          <div className="flex flex-wrap items-center gap-2.5">
            <div role="tablist" aria-label="Security views" className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'audit'}
                onClick={() => setActiveTab('audit')}
                className={`h-8 rounded-md px-3 text-xs font-medium transition-colors ${
                  activeTab === 'audit'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                Change History <span className="ml-1 tabular-nums text-slate-400">{auditLogs.length}</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'trash'}
                onClick={() => setActiveTab('trash')}
                className={`h-8 rounded-md px-3 text-xs font-medium transition-colors ${
                  activeTab === 'trash'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                Deleted Items <span className="ml-1 tabular-nums text-slate-400">{totalDeletedCount}</span>
              </button>
            </div>

            {activeTab === 'audit' && (
              <>
                <div className="relative w-full sm:w-56">
                  <MagnifyingGlass
                    aria-hidden="true"
                    weight="bold"
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    aria-label="Search change history"
                    placeholder="Search user, table, or action..."
                    className="crm-input w-full pl-8 pr-8"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      <X weight="bold" className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <select
                  value={actionFilter}
                  onChange={(e) => setActionFilter(e.target.value)}
                  aria-label="Filter by action"
                  className="crm-select"
                >
                  <option value="all">All Actions</option>
                  <option value="INSERT">Added</option>
                  <option value="UPDATE">Updated</option>
                  <option value="DELETE">Deleted</option>
                  <option value="TRANSFER">Reassigned</option>
                  <option value="RESTORE">Restored</option>
                  <option value="EXPORT">Exported</option>
                </select>
              </>
            )}
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={handleExportDatabase}
              disabled={exporting}
              className="crm-btn-primary"
            >
              <DownloadSimple aria-hidden="true" weight="bold" size={14} />
              <span>{exporting ? 'Preparing...' : 'Download Backup'}</span>
            </button>
          )}
        </div>

        {/* Content */}
        {loading ? (
          <div className="p-4 space-y-2.5">
            <div className="h-9 crm-skeleton" />
            <div className="h-9 crm-skeleton" />
            <div className="h-9 crm-skeleton" />
          </div>
        ) : activeTab === 'audit' ? (
          filteredLogs.length === 0 ? (
            <div className="crm-empty">
              <h3 className="text-sm font-semibold text-slate-900">No history records found</h3>
              <p className="mt-1 text-xs text-slate-500">
                {searchQuery || actionFilter !== 'all'
                  ? 'No records match your current filters.'
                  : 'Changes across records will appear here automatically.'}
              </p>
              {(searchQuery || actionFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setActionFilter('all');
                  }}
                  className="crm-btn-secondary mt-3"
                >
                  Reset filters
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Action</th>
                    <th>Record Type</th>
                    <th>User</th>
                    <th>Time</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLogs.map((log) => {
                    let badgeVariant = 'crm-badge-neutral';
                    if (log.action === 'INSERT' || log.action === 'RESTORE') badgeVariant = 'crm-badge-emerald';
                    if (log.action === 'UPDATE' || log.action === 'TRANSFER') badgeVariant = 'crm-badge-blue';
                    if (log.action === 'DELETE') badgeVariant = 'crm-badge-rose';
                    if (log.action === 'EXPORT') badgeVariant = 'crm-badge-amber';

                    const summary = summarizeLogDetails(log);

                    return (
                      <tr key={log.id}>
                        <td>
                          <span className={`crm-badge ${badgeVariant}`}>{log.action}</span>
                        </td>
                        <td className="font-mono text-[11px] font-medium text-slate-800 uppercase">
                          {log.entityType || log.table_name}
                        </td>
                        <td className="font-medium text-slate-800">
                          {log.userName || log.actor_name || log.actor_id || 'System'}
                        </td>
                        <td className="font-mono text-[11px] tabular-nums text-slate-500 whitespace-nowrap">
                          {new Date(log.createdAt || log.created_at).toLocaleString()}
                        </td>
                        <td className="max-w-md truncate text-slate-600" title={summary}>
                          {summary}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : totalDeletedCount === 0 ? (
          <div className="crm-empty">
            <h3 className="text-sm font-semibold text-slate-900">No deleted items</h3>
            <p className="mt-1 text-xs text-slate-500">
              Deleted clients, deals, and tasks will appear here for recovery.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Item</th>
                  <th>Info</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {deletedRecords.clients.map((c) => (
                  <tr key={`client-${c.id}`}>
                    <td><span className="crm-badge crm-badge-rose">Client</span></td>
                    <td className="font-semibold text-slate-900">{c.name || c.contact_name}</td>
                    <td className="font-mono tabular-nums text-slate-500">{c.phone || c.company || '—'}</td>
                    <td className="text-right">
                      <button
                        type="button"
                        onClick={() => handleRestore('clients', c.id)}
                        className="crm-btn-secondary h-7 px-2.5"
                      >
                        <ArrowClockwise aria-hidden="true" weight="bold" size={12} />
                        <span>Restore</span>
                      </button>
                    </td>
                  </tr>
                ))}

                {deletedRecords.deals.map((d) => (
                  <tr key={`deal-${d.id}`}>
                    <td><span className="crm-badge crm-badge-rose">Deal</span></td>
                    <td className="font-semibold text-slate-900">{d.title}</td>
                    <td className="font-mono tabular-nums text-slate-500">
                      {d.currency} {d.value ?? d.deal_value ?? 0}
                    </td>
                    <td className="text-right">
                      <button
                        type="button"
                        onClick={() => handleRestore('deals', d.id)}
                        className="crm-btn-secondary h-7 px-2.5"
                      >
                        <ArrowClockwise aria-hidden="true" weight="bold" size={12} />
                        <span>Restore</span>
                      </button>
                    </td>
                  </tr>
                ))}

                {deletedRecords.activities.map((a) => (
                  <tr key={`act-${a.id}`}>
                    <td><span className="crm-badge crm-badge-rose">Activity</span></td>
                    <td className="font-semibold text-slate-900">{a.title || a.summary}</td>
                    <td className="text-slate-500 capitalize">{a.type}</td>
                    <td className="text-right">
                      <button
                        type="button"
                        onClick={() => handleRestore('activities', a.id)}
                        className="crm-btn-secondary h-7 px-2.5"
                      >
                        <ArrowClockwise aria-hidden="true" weight="bold" size={12} />
                        <span>Restore</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
