import React, { useState, useEffect, useMemo } from 'react';
import * as XLSX from 'xlsx';
import {
  LockKey,
  Trash,
  ArrowClockwise,
  DownloadSimple,
  MagnifyingGlass,
  ShieldCheck,
  Warning,
  CheckCircle,
  FileText,
  Clock,
} from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { AuditLog, Client, Deal, Activity } from '../../types/crm';

export const AuditSecurityPage: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<'audit' | 'trash' | 'backup'>('audit');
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
      const message = err instanceof Error ? err.message : 'Failed to load security logs';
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
      showToast('Record restored from trash bin successfully', 'success');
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

      // Create multi-sheet workbook (strictly omit client phone/email contact list per privacy policy)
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
      XLSX.utils.book_append_sheet(wb, logsSheet, 'Audit Trail');

      const dateStr = new Date().toISOString().split('T')[0];
      const filename = `Digo_Sales_CRM_Backup_${dateStr}.xlsx`;

      XLSX.writeFile(wb, filename);

      // Log export action in audit trail
      await crmStore.logAdminExport(filename, user?.id || '');

      showToast('Database exported to Excel and logged in immutable audit trail', 'success');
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
    <div className="flex flex-col h-full bg-slate-50 overflow-y-auto">
      {/* Top Banner */}
      <div className="border-b border-slate-200 bg-white px-6 py-4 shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <p className="caption-5 text-slate-600">
            View full change history, restore deleted items, and download system backups (contact numbers &amp; emails excluded)
          </p>

          <div className="flex items-center gap-2">
            <button
              onClick={handleExportDatabase}
              disabled={exporting}
              className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              <DownloadSimple weight="bold" size={14} />
              <span>{exporting ? 'Generating XLSX...' : 'Export Full Backup (.xlsx)'}</span>
            </button>
          </div>
        </div>

        {/* Tab Controls */}
        <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-3">
          <button
            onClick={() => setActiveTab('audit')}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all ${
              activeTab === 'audit'
                ? 'bg-blue-50 text-blue-700 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileText weight="bold" size={14} />
            <span>Audit Trail ({auditLogs.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('trash')}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all ${
              activeTab === 'trash'
                ? 'bg-rose-50 text-rose-700 shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Trash weight="bold" size={14} />
            <span>Trash Bin ({totalDeletedCount})</span>
          </button>
        </div>
      </div>

      <div className="p-6 max-w-6xl mx-auto w-full space-y-6">
        {activeTab === 'audit' ? (
          /* Audit Trail Tab */
          <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
            {/* Filter bar */}
            <div className="p-4 border-b border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-1 max-w-md">
                <div className="relative flex-1">
                  <MagnifyingGlass weight="bold" className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search by entity, user, or action..."
                    className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <select
                  value={actionFilter}
                  onChange={(e) => setActionFilter(e.target.value)}
                  className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
                >
                  <option value="all">All Actions</option>
                  <option value="INSERT">INSERT</option>
                  <option value="UPDATE">UPDATE</option>
                  <option value="DELETE">DELETE</option>
                  <option value="TRANSFER">TRANSFER</option>
                  <option value="RESTORE">RESTORE</option>
                  <option value="EXPORT">EXPORT</option>
                </select>
              </div>

              <span className="caption-5 text-slate-700 font-mono">Immutable Ledger (Revoke Delete Enforced)</span>
            </div>

            {loading ? (
              <div className="p-12 text-center text-xs text-slate-500">Loading audit trail...</div>
            ) : filteredLogs.length === 0 ? (
              <div className="p-12 text-center text-xs text-slate-700">No audit records match the criteria.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50/50 text-[11px] font-semibold uppercase text-slate-700">
                    <tr>
                      <th className="px-4 py-2.5">Action</th>
                      <th className="px-4 py-2.5">Entity</th>
                      <th className="px-4 py-2.5">User</th>
                      <th className="px-4 py-2.5">Timestamp (Kathmandu)</th>
                      <th className="px-4 py-2.5">Event Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {filteredLogs.map((log) => {
                      let badgeColor = 'bg-slate-100 text-slate-700';
                      if (log.action === 'INSERT') badgeColor = 'bg-emerald-50 text-emerald-700';
                      if (log.action === 'UPDATE') badgeColor = 'bg-blue-50 text-blue-700';
                      if (log.action === 'DELETE') badgeColor = 'bg-rose-50 text-rose-700';
                      if (log.action === 'TRANSFER') badgeColor = 'bg-purple-50 text-purple-700';
                      if (log.action === 'EXPORT') badgeColor = 'bg-amber-50 text-amber-700';

                      return (
                        <tr key={log.id} className="hover:bg-slate-50/50">
                          <td className="px-4 py-3">
                            <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${badgeColor}`}>
                              {log.action}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-800 uppercase font-semibold">
                            {log.entityType || log.table_name}
                          </td>
                          <td className="px-4 py-3 text-slate-600 font-sans">
                            {log.userName || log.actor_name || log.actor_id || 'System'}
                          </td>
                          <td className="px-4 py-3 text-slate-500 text-[11px]">
                            {new Date(log.createdAt || log.created_at).toLocaleString()}
                          </td>
                          <td className="px-4 py-3 text-slate-700 font-sans text-xs">
                            {log.details || log.new_data ? JSON.stringify(log.details || log.new_data) : '--'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          /* Trash Bin Tab */
          <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
            <div className="p-4 border-b border-slate-100 bg-slate-50/70">
              <h3 className="text-sm font-bold text-slate-900">Soft-Deleted Records (Recovery Bin)</h3>
              <p className="caption-5 text-slate-700">
                Records deleted by mistake are preserved here with full metadata for 1-click restoration
              </p>
            </div>

            {totalDeletedCount === 0 ? (
              <div className="p-12 text-center text-xs text-slate-700">
                The trash bin is empty. No soft-deleted records.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {/* Deleted Clients */}
                {deletedRecords.clients.map((c) => (
                  <div key={c.id} className="flex items-center justify-between p-4 hover:bg-slate-50">
                    <div>
                      <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-rose-700 mr-2">
                        Client
                      </span>
                      <span className="font-bold text-slate-900 text-xs">{c.name}</span>
                      <span className="text-slate-500 text-xs ml-2">({c.phone})</span>
                    </div>
                    <button
                      onClick={() => handleRestore('clients', c.id)}
                      className="flex items-center gap-1 rounded-xl bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
                    >
                      <ArrowClockwise weight="bold" size={12} />
                      <span>Restore Record</span>
                    </button>
                  </div>
                ))}

                {/* Deleted Deals */}
                {deletedRecords.deals.map((d) => (
                  <div key={d.id} className="flex items-center justify-between p-4 hover:bg-slate-50">
                    <div>
                      <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-rose-700 mr-2">
                        Deal
                      </span>
                      <span className="font-bold text-slate-900 text-xs">{d.title}</span>
                      <span className="text-slate-500 font-mono text-xs ml-2">({d.currency} {d.value})</span>
                    </div>
                    <button
                      onClick={() => handleRestore('deals', d.id)}
                      className="flex items-center gap-1 rounded-xl bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
                    >
                      <ArrowClockwise weight="bold" size={12} />
                      <span>Restore Record</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
