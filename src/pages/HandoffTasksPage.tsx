import React, { useState, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ClipboardText,
  Gear,
  Receipt,
  CheckCircle,
  Clock,
  WarningCircle,
  FileArrowDown,
  BuildingOffice,
  CloudArrowUp,
  GraduationCap,
  X,
  CircleNotch,
  Money,
  ArrowsClockwise,
  ShieldCheck,
  User,
  ArrowUpRight,
} from '@phosphor-icons/react';
import * as XLSX from 'xlsx';
import { crmStore } from '../lib/crmStore';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { isAdminProfile, isTeamLeadProfile } from '../lib/rbac';
import {
  HandoffTask,
  HandoffDepartment,
  HandoffStatus,
  HandoffTaskType,
  UserRole,
  Profile,
} from '../types/crm';
import { formatNpr } from '../lib/formatters';
import { usePageLoading, usePageState } from '@/lib/pageMemory';

export const HandoffTasksPage: React.FC = () => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [tasks, setTasks] = usePageState<HandoffTask[]>('handoffs:tasks', []);
  const [profiles, setProfiles] = usePageState<Profile[]>('handoffs:profiles', []);
  const [loading, setLoading] = usePageLoading('handoffs:tasks');

  const userRole = profile?.role || UserRole.SALES;
  const isOpsRole = userRole === UserRole.OPS || userRole === UserRole.SUPPORT;
  const isAccountsRole = userRole === UserRole.ACCOUNTS || userRole === UserRole.FINANCE;
  const isAdminRole = isAdminProfile(profile);
  const canAssignTasks = isAdminRole || isTeamLeadProfile(profile);
  const isSalesRole = userRole === UserRole.SALES;

  // Active Department Tab & URL-synced filters
  const defaultTab: 'all' | HandoffDepartment = isOpsRole
    ? 'ops'
    : isAccountsRole
      ? 'accounts'
      : 'all';
  const [activeTab, setActiveTab] = useState<'all' | HandoffDepartment>(() => {
    const t = searchParams.get('tab');
    return t === 'all' || t === 'ops' || t === 'accounts' ? t : defaultTab;
  });
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | HandoffStatus>(() => {
    const s = searchParams.get('status');
    return s === 'open' || s === 'pending' || s === 'in_progress' || s === 'completed' || s === 'blocked'
      ? s
      : 'all';
  });
  const [unpaidOnly, setUnpaidOnly] = useState<boolean>(() => searchParams.get('payment') === 'unpaid');
  const [searchQuery, setSearchQuery] = useState('');

  // Editing Task Modal
  const [selectedTask, setSelectedTask] = useState<HandoffTask | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);

  // Task Edit Form Fields
  const [editStatus, setEditStatus] = useState<HandoffStatus>('pending');
  const [editNotes, setEditNotes] = useState('');
  const [editAwsAccountId, setEditAwsAccountId] = useState('');
  const [editCohortName, setEditCohortName] = useState('');
  const [editSeatsCount, setEditSeatsCount] = useState<number | undefined>();
  const [editInvoiceNumber, setEditInvoiceNumber] = useState('');
  const [editTdsAmount, setEditTdsAmount] = useState<number | undefined>();
  const [editPaymentStatus, setEditPaymentStatus] = useState<
    'unbilled' | 'invoiced' | 'partially_paid' | 'paid' | 'overdue'
  >('unbilled');
  const [editAssignedTo, setEditAssignedTo] = useState<string>('');

  const loadData = async () => {
    try {
      setLoading(true);
      const [tasksData, profilesData] = await Promise.all([
        crmStore.getHandoffTasks(),
        crmStore.getProfiles(),
      ]);
      setTasks(tasksData);
      setProfiles(profilesData);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to load handoff tasks';
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();

    const handleUpdate = () => loadData();
    window.addEventListener('crm-data-updated', handleUpdate);
    return () => window.removeEventListener('crm-data-updated', handleUpdate);
  }, [user?.id]);

  // Sync URL query params (from dashboard KPI links & in-page KPI clicks)
  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'all' || t === 'ops' || t === 'accounts') {
      setActiveTab(t);
    } else if (isOpsRole) {
      setActiveTab('ops');
    } else if (isAccountsRole) {
      setActiveTab('accounts');
    }

    const s = searchParams.get('status');
    if (s === 'open' || s === 'pending' || s === 'in_progress' || s === 'completed' || s === 'blocked') {
      setStatusFilter(s);
    } else {
      setStatusFilter('all');
    }

    setUnpaidOnly(searchParams.get('payment') === 'unpaid');
  }, [searchParams, userRole, isOpsRole, isAccountsRole]);

  // KPIs
  const kpis = useMemo(() => {
    const opsTasks = tasks.filter((t) => t.department === 'ops');
    const accountsTasks = tasks.filter((t) => t.department === 'accounts');

    const opsPending = opsTasks.filter((t) => t.status === 'pending' || t.status === 'in_progress').length;
    const opsCompleted = opsTasks.filter((t) => t.status === 'completed').length;

    const accountsPending = accountsTasks.filter((t) => t.payment_status !== 'paid').length;
    const totalTdsTracked = accountsTasks.reduce((acc, t) => acc + (t.tds_amount_npr || 0), 0);

    return { opsPending, opsCompleted, accountsPending, totalTdsTracked };
  }, [tasks]);

  // Filtered Tasks
  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (activeTab !== 'all' && t.department !== activeTab) return false;
      if (statusFilter === 'open') {
        if (t.status !== 'pending' && t.status !== 'in_progress') return false;
      } else if (statusFilter !== 'all' && t.status !== statusFilter) {
        return false;
      }
      if (unpaidOnly && t.payment_status === 'paid') return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesTitle = t.title.toLowerCase().includes(q);
        const matchesCompany = t.company_name.toLowerCase().includes(q);
        const matchesClient = t.client_name.toLowerCase().includes(q);
        const matchesInvoice = t.invoice_number?.toLowerCase().includes(q) || false;
        const matchesAws = t.aws_account_id?.toLowerCase().includes(q) || false;
        return matchesTitle || matchesCompany || matchesClient || matchesInvoice || matchesAws;
      }
      return true;
    });
  }, [tasks, activeTab, statusFilter, unpaidOnly, searchQuery]);

  useEffect(() => {
    if (!selectedTask) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && !isUpdating && setSelectedTask(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedTask, isUpdating]);

  const handleOpenEdit = (task: HandoffTask) => {
    setSelectedTask(task);
    setEditStatus(task.status);
    setEditNotes(task.notes || '');
    setEditAwsAccountId(task.aws_account_id || '');
    setEditCohortName(task.cohort_name || '');
    setEditSeatsCount(task.seats_count || undefined);
    setEditInvoiceNumber(task.invoice_number || '');
    setEditTdsAmount(task.tds_amount_npr || undefined);
    setEditPaymentStatus(task.payment_status || 'unbilled');
    setEditAssignedTo(task.assigned_to || '');
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTask) return;

    setIsUpdating(true);
    try {
      await crmStore.updateHandoffTask(selectedTask.id, {
        status: editStatus,
        notes: editNotes.trim(),
        aws_account_id: editAwsAccountId.trim() || null,
        cohort_name: editCohortName.trim() || null,
        seats_count: editSeatsCount !== undefined ? Number(editSeatsCount) : null,
        invoice_number: editInvoiceNumber.trim() || null,
        tds_amount_npr: editTdsAmount !== undefined ? Number(editTdsAmount) : null,
        payment_status: editPaymentStatus,
      });

      if (canAssignTasks && editAssignedTo !== (selectedTask.assigned_to || '')) {
        await crmStore.assignHandoffTask(selectedTask.id, editAssignedTo || null);
      }

      showToast('Handoff task updated successfully!', 'success');
      setSelectedTask(null);
      window.dispatchEvent(new CustomEvent('crm-data-updated'));
      loadData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update task';
      showToast(msg, 'error');
    } finally {
      setIsUpdating(false);
    }
  };

  // Export for CA / Accounting (Admin only)
  const handleExportAccountingPack = () => {
    if (!isAdminRole) return;
    try {
      const accountsRows = tasks
        .filter((t) => t.department === 'accounts')
        .map((t) => ({
          'Task ID': t.id,
          'Company': t.company_name,
          'Task': t.title,
          'Business Line': t.business_line,
          'Invoice Number': t.invoice_number || 'Unbilled',
          'Taxable Value (NPR)': t.value_npr,
          '13% VAT Amount (NPR)': Math.round(t.value_npr * 0.13),
          'Total Gross Invoice (NPR)': t.invoice_amount_npr || Math.round(t.value_npr * 1.13),
          '1.5% TDS Deducted (NPR)': t.tds_amount_npr || Math.round(t.value_npr * 0.015),
          'Payment Status': t.payment_status?.toUpperCase() || 'UNBILLED',
          'Due Date': t.due_date,
          'Filing Status': t.status.toUpperCase(),
        }));

      const ws = XLSX.utils.json_to_sheet(accountsRows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'CA Accounting Pack');
      XLSX.writeFile(wb, `Digo_CA_Accounting_Pack_FY2083.xlsx`);

      showToast('CA Accounting Pack exported successfully!', 'success');
    } catch (err) {
      console.error(err);
      showToast('Failed to export accounting pack.', 'error');
    }
  };

  return (
    <div className="crm-page">
      {/* 1. Summary KPI Overview */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => {
            if (activeTab === 'ops' && statusFilter === 'open' && !unpaidOnly) {
              setSearchParams({});
            } else {
              setSearchParams({ tab: 'ops', status: 'open' });
            }
          }}
          className={`crm-kpi-card group ${activeTab === 'ops' && statusFilter === 'open' && !unpaidOnly ? 'crm-kpi-card-active' : ''}`}
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="crm-kpi-label">Delivery Pending</span>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
              <CloudArrowUp weight="duotone" size={18} />
            </div>
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2 w-full">
            <span className="crm-kpi-value">{kpis.opsPending}</span>
            <span className="inline-flex items-center gap-0.5 text-xs font-medium text-blue-600">
              {activeTab === 'ops' && statusFilter === 'open' ? 'Showing' : 'Filter'} <ArrowUpRight weight="bold" size={12} />
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            if (activeTab === 'ops' && statusFilter === 'completed' && !unpaidOnly) {
              setSearchParams({});
            } else {
              setSearchParams({ tab: 'ops', status: 'completed' });
            }
          }}
          className={`crm-kpi-card group ${activeTab === 'ops' && statusFilter === 'completed' && !unpaidOnly ? 'crm-kpi-card-active' : ''}`}
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="crm-kpi-label">Delivery Completed</span>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
              <CheckCircle weight="duotone" size={18} />
            </div>
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2 w-full">
            <span className="crm-kpi-value">{kpis.opsCompleted}</span>
            <span className="inline-flex items-center gap-0.5 text-xs font-medium text-blue-600">
              {activeTab === 'ops' && statusFilter === 'completed' ? 'Showing' : 'Filter'} <ArrowUpRight weight="bold" size={12} />
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            if (activeTab === 'accounts' && unpaidOnly) {
              setSearchParams({});
            } else {
              setSearchParams({ tab: 'accounts', payment: 'unpaid' });
            }
          }}
          className={`crm-kpi-card group ${activeTab === 'accounts' && unpaidOnly ? 'crm-kpi-card-active' : ''}`}
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="crm-kpi-label">Unpaid Bills</span>
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
              <Receipt weight="duotone" size={18} />
            </div>
          </div>
          <div className="mt-3 flex items-baseline justify-between gap-2 w-full">
            <span className="crm-kpi-value">{kpis.accountsPending}</span>
            <span className="inline-flex items-center gap-0.5 text-xs font-medium text-blue-600">
              {activeTab === 'accounts' && unpaidOnly ? 'Showing' : 'Filter'} <ArrowUpRight weight="bold" size={12} />
            </span>
          </div>
        </button>

        {isAdminRole || isAccountsRole ? (
          <Link to="/finance/billing" className="crm-kpi-card group">
            <div className="flex items-center justify-between gap-2 w-full">
              <span className="crm-kpi-label">Tax Withheld (1.5% TDS)</span>
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                <Money weight="duotone" size={18} />
              </div>
            </div>
            <div className="mt-3 flex items-baseline justify-between gap-2 w-full">
              <span className="crm-kpi-value">{formatNpr(kpis.totalTdsTracked)}</span>
              <span className="inline-flex items-center gap-0.5 text-xs font-medium text-blue-600">
                Billing <ArrowUpRight weight="bold" size={12} />
              </span>
            </div>
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => setSearchParams({ tab: 'accounts' })}
            className={`crm-kpi-card group ${activeTab === 'accounts' && !unpaidOnly ? 'crm-kpi-card-active' : ''}`}
          >
            <div className="flex items-center justify-between gap-2 w-full">
              <span className="crm-kpi-label">Tax Withheld (1.5% TDS)</span>
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                <Money weight="duotone" size={18} />
              </div>
            </div>
            <div className="mt-3 flex items-baseline justify-between gap-2 w-full">
              <span className="crm-kpi-value">{formatNpr(kpis.totalTdsTracked)}</span>
              <span className="inline-flex items-center gap-0.5 text-xs font-medium text-blue-600">
                Accounts <ArrowUpRight weight="bold" size={12} />
              </span>
            </div>
          </button>
        )}
      </div>

      {/* 2. Unified Tabs, Search & Export Toolbar */}
      <div className="crm-card p-4 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5 w-fit">
          <button
            type="button"
            onClick={() => setActiveTab('all')}
            className={`h-8 px-3 text-xs font-medium rounded-md transition-colors ${activeTab === 'all'
              ? 'bg-white text-slate-900 shadow-2xs'
              : 'text-slate-500 hover:text-slate-900'
              }`}
          >
            All ({tasks.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('ops')}
            className={`flex h-8 items-center gap-1.5 px-3 text-xs font-medium rounded-md transition-colors ${activeTab === 'ops'
              ? 'bg-white text-blue-700 shadow-2xs'
              : 'text-slate-500 hover:text-slate-900'
              }`}
          >
            <Gear weight="bold" className="h-3.5 w-3.5" />
            <span>Delivery Team</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('accounts')}
            className={`flex h-8 items-center gap-1.5 px-3 text-xs font-medium rounded-md transition-colors ${activeTab === 'accounts'
              ? 'bg-white text-emerald-700 shadow-2xs'
              : 'text-slate-500 hover:text-slate-900'
              }`}
          >
            <Receipt weight="bold" className="h-3.5 w-3.5" />
            <span>Accounts &amp; Billing</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="text"
            placeholder="Search tasks, company, or client..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="crm-input w-full sm:w-56"
          />
          <select
            value={statusFilter}
            onChange={(e) => {
              const next = e.target.value as 'all' | 'open' | HandoffStatus;
              setStatusFilter(next);
              setUnpaidOnly(false);
            }}
            aria-label="Filter by status"
            className="crm-select"
          >
            <option value="all">All Statuses</option>
            <option value="open">Pending &amp; In Progress</option>
            <option value="pending">Pending</option>
            <option value="in_progress">In Progress</option>
            <option value="completed">Completed</option>
            <option value="blocked">Blocked</option>
          </select>

          {isAdminRole && (
            <button
              type="button"
              onClick={handleExportAccountingPack}
              className="crm-btn-secondary"
            >
              <FileArrowDown weight="bold" className="h-4 w-4 text-emerald-600" />
              <span>Billing Summary</span>
            </button>
          )}
        </div>
      </div>

      {/* Task List / Table */}
      {loading ? (
        <div className="flex h-64 items-center justify-center rounded-xl border border-slate-200 bg-white">
          <CircleNotch weight="bold" className="h-6 w-6 animate-spin text-blue-600" />
        </div>
      ) : filteredTasks.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <ClipboardText weight="duotone" className="h-10 w-10 text-slate-400 mb-2" />
          <h3 className="text-sm font-bold text-slate-900">No handoff tasks found</h3>
          <p className="mt-1 text-xs text-slate-500">
            Handoff tasks are created automatically when a lead is converted to a client.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredTasks.map((task) => {
            const isOps = task.department === 'ops';
            return (
              <div
                key={task.id}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs hover:shadow-xs transition-all flex flex-col justify-between"
              >
                <div>
                  {/* Department & Status Badges */}
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${isOps
                        ? 'bg-blue-50 text-blue-700 border border-blue-200'
                        : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        }`}
                    >
                      {isOps ? <Gear weight="bold" className="h-3 w-3" /> : <Receipt weight="bold" className="h-3 w-3" />}
                      <span>{isOps ? 'Ops Delivery' : 'Accounts & Finance'}</span>
                    </span>

                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${task.status === 'completed'
                        ? 'bg-emerald-100 text-emerald-800'
                        : task.status === 'in_progress'
                          ? 'bg-blue-100 text-blue-800'
                          : task.status === 'blocked'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                    >
                      {task.status === 'completed' && <CheckCircle weight="fill" className="h-3 w-3" />}
                      {task.status === 'in_progress' && <ArrowsClockwise weight="bold" className="h-3 w-3" />}
                      <span className="capitalize">{task.status.replace('_', ' ')}</span>
                    </span>
                  </div>

                  {/* Title & client */}
                  <h3 className="text-sm font-bold text-slate-900 leading-snug">{task.title}</h3>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                    <BuildingOffice className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                    <span className="font-semibold text-slate-700">{task.company_name}</span>
                    <span className="text-slate-300">•</span>
                    <span className="truncate">{task.client_name}</span>
                  </div>

                  <p className="mt-2 text-xs text-slate-600 line-clamp-2 leading-relaxed">
                    {task.description}
                  </p>

                  {/* Role Specific Metadata Boxes */}
                  {isOps && (
                    <div className="mt-3 rounded-lg bg-slate-50 p-2.5 border border-slate-100 text-[11px] space-y-1">
                      {task.aws_account_id && (
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">AWS Account ID:</span>
                          <span className="font-mono font-semibold text-slate-800">{task.aws_account_id}</span>
                        </div>
                      )}
                      {task.cohort_name && (
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">Academy Cohort:</span>
                          <span className="font-semibold text-blue-700">{task.cohort_name} ({task.seats_count || 0} seats)</span>
                        </div>
                      )}
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">Business Line:</span>
                        <span className="font-medium text-slate-800">{task.business_line}</span>
                      </div>
                    </div>
                  )}

                  {!isOps && (
                    <div className="mt-3 rounded-lg bg-emerald-50/50 p-2.5 border border-emerald-100 text-[11px] space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">Tax Invoice:</span>
                        <span className="font-mono font-semibold text-slate-900">
                          {task.invoice_number || 'Pending Generation'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">13% VAT Gross:</span>
                        <span className="font-mono font-bold text-slate-900">
                          {formatNpr(task.invoice_amount_npr || Math.round(task.value_npr * 1.13))}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">1.5% TDS Withholding:</span>
                        <span className="font-mono font-semibold text-emerald-800">
                          {formatNpr(task.tds_amount_npr || Math.round(task.value_npr * 0.015))}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">Payment Status:</span>
                        <span
                          className={`font-semibold capitalize ${task.payment_status === 'paid' ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                        >
                          {task.payment_status || 'unbilled'}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Footer with Assignee & Action */}
                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1.5 text-slate-500 text-[11px]">
                    <User className="h-3.5 w-3.5 text-slate-400" />
                    <span>{task.assigned_name || 'Assigned Staff'}</span>
                    <span className="text-slate-300">•</span>
                    <span>Due {task.due_date}</span>
                  </div>

                  <button
                    onClick={() => handleOpenEdit(task)}
                    className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
                  >
                    Update Task
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Task Update Modal */}
      {selectedTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs transition-opacity animate-in fade-in duration-200">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="handoff-modal-title"
            className="relative w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                  <ClipboardText weight="bold" className="h-5 w-5" />
                </div>
                <div>
                  <h3 id="handoff-modal-title" className="text-base font-bold text-slate-900">Update Handoff Task</h3>
                  <p className="text-xs text-slate-500">{selectedTask.company_name} — {selectedTask.title}</p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setSelectedTask(null)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <X weight="bold" className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTask} className="space-y-3.5">
              {/* Status Selector */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Task Execution Status
                </label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as HandoffStatus)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-500 outline-hidden bg-white"
                >
                  <option value="pending">Pending</option>
                  <option value="in_progress">In Progress</option>
                  <option value="completed">Completed</option>
                  <option value="blocked">Blocked</option>
                </select>
              </div>

              {canAssignTasks && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Assign To Employee
                  </label>
                  <select
                    value={editAssignedTo}
                    onChange={(e) => setEditAssignedTo(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-500 outline-hidden bg-white"
                  >
                    <option value="">Unassigned</option>
                    {profiles
                      .filter((p) => p.status === 'active')
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.fullName || p.full_name || p.email} ({p.role})
                        </option>
                      ))}
                  </select>
                </div>
              )}

              {/* Ops Specific Fields */}
              {selectedTask.department === 'ops' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      AWS Root / Member Account ID
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. 9284-1829-4019"
                      value={editAwsAccountId}
                      onChange={(e) => setEditAwsAccountId(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono text-slate-800 focus:border-blue-500 outline-hidden"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Digo Academy Cohort
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. AWS-SAA-2083-B1"
                        value={editCohortName}
                        onChange={(e) => setEditCohortName(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-500 outline-hidden"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Seats Enrolled
                      </label>
                      <input
                        type="number"
                        placeholder="e.g. 25"
                        value={editSeatsCount || ''}
                        onChange={(e) => setEditSeatsCount(e.target.value ? Number(e.target.value) : undefined)}
                        className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-500 outline-hidden"
                      />
                    </div>
                  </div>
                </>
              )}

              {/* Accounts Specific Fields */}
              {selectedTask.department === 'accounts' && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Tax Invoice Number
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. DS-INV-2083-045"
                        value={editInvoiceNumber}
                        onChange={(e) => setEditInvoiceNumber(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono text-slate-800 focus:border-blue-500 outline-hidden"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        1.5% TDS Amount (NPR)
                      </label>
                      <input
                        type="number"
                        placeholder="e.g. 5775"
                        value={editTdsAmount || ''}
                        onChange={(e) => setEditTdsAmount(e.target.value ? Number(e.target.value) : undefined)}
                        className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono text-slate-800 focus:border-blue-500 outline-hidden"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Payment Collection Status
                    </label>
                    <select
                      value={editPaymentStatus}
                      onChange={(e) =>
                        setEditPaymentStatus(
                          e.target.value as 'unbilled' | 'invoiced' | 'partially_paid' | 'paid' | 'overdue'
                        )
                      }
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-500 outline-hidden bg-white"
                    >
                      <option value="unbilled">Unbilled</option>
                      <option value="invoiced">Invoiced (Payment Pending)</option>
                      <option value="partially_paid">Partially Paid</option>
                      <option value="paid">Paid &amp; Reconciled</option>
                      <option value="overdue">Overdue (&gt; 30 days)</option>
                    </select>
                  </div>
                </>
              )}

              {/* Notes */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Department Progress Notes
                </label>
                <textarea
                  rows={3}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="e.g. AWS invitation accepted by customer. Bank wire received in Nabil Bank corporate account."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-500 outline-hidden"
                />
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setSelectedTask(null)}
                  disabled={isUpdating}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUpdating}
                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 transition-colors"
                >
                  {isUpdating ? (
                    <>
                      <CircleNotch weight="bold" className="h-4 w-4 animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle weight="bold" className="h-4 w-4" />
                      <span>Save Changes</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
