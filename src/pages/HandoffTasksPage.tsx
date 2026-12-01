import React, { useState, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  FileArrowDown,
  MagnifyingGlass,
  X,
  CircleNotch,
  ArrowUpRight,
} from '@phosphor-icons/react';
import * as XLSX from 'xlsx';
import { crmStore } from '../lib/crmStore';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  HandoffTask,
  HandoffDepartment,
  HandoffStatus,
  UserRole,
} from '../types/crm';
import { formatNpr } from '../lib/formatters';

export const HandoffTasksPage: React.FC = () => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [tasks, setTasks] = useState<HandoffTask[]>([]);
  const [loading, setLoading] = useState(true);

  const userRole = profile?.role || UserRole.SALES;
  const isOpsRole = userRole === UserRole.OPS || userRole === UserRole.SUPPORT;
  const isAccountsRole = userRole === UserRole.ACCOUNTS || userRole === UserRole.FINANCE;
  const isAdminRole = userRole === UserRole.ADMIN;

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

  const [selectedTask, setSelectedTask] = useState<HandoffTask | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);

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

  const loadData = async () => {
    try {
      setLoading(true);
      const tasksData = await crmStore.getHandoffTasks();
      setTasks(tasksData);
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

  useEffect(() => {
    if (!selectedTask) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isUpdating) setSelectedTask(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedTask, isUpdating]);

  const kpis = useMemo(() => {
    const opsTasks = tasks.filter((t) => t.department === 'ops');
    const accountsTasks = tasks.filter((t) => t.department === 'accounts');

    const opsPending = opsTasks.filter((t) => t.status === 'pending' || t.status === 'in_progress').length;
    const opsCompleted = opsTasks.filter((t) => t.status === 'completed').length;

    const accountsPending = accountsTasks.filter((t) => t.payment_status !== 'paid').length;
    const totalTdsTracked = accountsTasks.reduce((acc, t) => acc + (t.tds_amount_npr || 0), 0);

    return { opsPending, opsCompleted, accountsPending, totalTdsTracked };
  }, [tasks]);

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
        return (
          t.title.toLowerCase().includes(q) ||
          t.company_name.toLowerCase().includes(q) ||
          t.deal_title.toLowerCase().includes(q) ||
          (t.invoice_number?.toLowerCase().includes(q) || false) ||
          (t.aws_account_id?.toLowerCase().includes(q) || false)
        );
      }
      return true;
    });
  }, [tasks, activeTab, statusFilter, unpaidOnly, searchQuery]);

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

      showToast('Handoff task updated', 'success');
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

  const handleExportAccountingPack = () => {
    if (!isAdminRole) return;
    try {
      const accountsRows = tasks
        .filter((t) => t.department === 'accounts')
        .map((t) => ({
          'Task ID': t.id,
          'Company': t.company_name,
          'Deal Title': t.deal_title,
          'Business Line': t.business_line,
          'Invoice Number': t.invoice_number || 'Unbilled',
          'Taxable Value (NPR)': t.deal_value_npr,
          '13% VAT Amount (NPR)': Math.round(t.deal_value_npr * 0.13),
          'Total Gross Invoice (NPR)': t.invoice_amount_npr || Math.round(t.deal_value_npr * 1.13),
          '1.5% TDS Deducted (NPR)': t.tds_amount_npr || Math.round(t.deal_value_npr * 0.015),
          'Payment Status': t.payment_status?.toUpperCase() || 'UNBILLED',
          'Due Date': t.due_date,
          'Filing Status': t.status.toUpperCase(),
        }));

      const ws = XLSX.utils.json_to_sheet(accountsRows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Billing Summary');
      XLSX.writeFile(wb, 'Digo_CA_Accounting_Pack_FY2083.xlsx');

      showToast('Billing summary exported', 'success');
    } catch (err) {
      console.error(err);
      showToast('Failed to export summary', 'error');
    }
  };

  const hasFilters = activeTab !== 'all' || statusFilter !== 'all' || unpaidOnly || searchQuery.trim().length > 0;

  return (
    <div className="crm-page">
      {/* 1. KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <button
          type="button"
          onClick={() => {
            if (activeTab === 'ops' && statusFilter === 'open' && !unpaidOnly) {
              setSearchParams({});
            } else {
              setSearchParams({ tab: 'ops', status: 'open' });
            }
          }}
          className={`crm-kpi-card ${activeTab === 'ops' && statusFilter === 'open' && !unpaidOnly ? 'crm-kpi-card-active' : ''}`}
        >
          <span className="crm-kpi-label">Delivery Pending</span>
          <div className="mt-2 flex items-baseline justify-between gap-2 w-full">
            <span className="crm-kpi-value">{kpis.opsPending}</span>
            <span className="text-xs font-medium text-slate-500">
              {activeTab === 'ops' && statusFilter === 'open' ? 'Filtered' : 'Filter'}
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
          className={`crm-kpi-card ${activeTab === 'ops' && statusFilter === 'completed' && !unpaidOnly ? 'crm-kpi-card-active' : ''}`}
        >
          <span className="crm-kpi-label">Delivery Completed</span>
          <div className="mt-2 flex items-baseline justify-between gap-2 w-full">
            <span className="crm-kpi-value">{kpis.opsCompleted}</span>
            <span className="text-xs font-medium text-slate-500">
              {activeTab === 'ops' && statusFilter === 'completed' ? 'Filtered' : 'Filter'}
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
          className={`crm-kpi-card ${activeTab === 'accounts' && unpaidOnly ? 'crm-kpi-card-active' : ''}`}
        >
          <span className="crm-kpi-label">Unpaid Bills</span>
          <div className="mt-2 flex items-baseline justify-between gap-2 w-full">
            <span className="crm-kpi-value">{kpis.accountsPending}</span>
            <span className="text-xs font-medium text-slate-500">
              {activeTab === 'accounts' && unpaidOnly ? 'Filtered' : 'Filter'}
            </span>
          </div>
        </button>

        {isAdminRole || isAccountsRole ? (
          <Link to="/finance/billing" className="crm-kpi-card group">
            <span className="crm-kpi-label">Tax Withheld (1.5% TDS)</span>
            <div className="mt-2 flex items-baseline justify-between gap-2 w-full">
              <span className="crm-kpi-value">{formatNpr(kpis.totalTdsTracked)}</span>
              <span className="inline-flex items-center gap-0.5 text-xs font-medium text-blue-600">
                Billing <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => setSearchParams({ tab: 'accounts' })}
            className={`crm-kpi-card ${activeTab === 'accounts' && !unpaidOnly ? 'crm-kpi-card-active' : ''}`}
          >
            <span className="crm-kpi-label">Tax Withheld (1.5% TDS)</span>
            <div className="mt-2 flex items-baseline justify-between gap-2 w-full">
              <span className="crm-kpi-value">{formatNpr(kpis.totalTdsTracked)}</span>
              <span className="text-xs font-medium text-slate-500">Accounts</span>
            </div>
          </button>
        )}
      </div>

      {/* 2. Unified Toolbar & Compact Handoff Table */}
      <div className="crm-card overflow-hidden">
        <div className="crm-toolbar">
          <div className="flex flex-wrap items-center gap-2">
            <div role="tablist" aria-label="Handoff queues" className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'all'}
                onClick={() => setActiveTab('all')}
                className={`h-8 px-3 text-xs font-medium rounded-md transition-colors ${
                  activeTab === 'all'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                All <span className="ml-0.5 tabular-nums text-slate-400">{tasks.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'ops'}
                onClick={() => setActiveTab('ops')}
                className={`h-8 px-3 text-xs font-medium rounded-md transition-colors ${
                  activeTab === 'ops'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                Delivery
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'accounts'}
                onClick={() => setActiveTab('accounts')}
                className={`h-8 px-3 text-xs font-medium rounded-md transition-colors ${
                  activeTab === 'accounts'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                Billing
              </button>
            </div>

            <div className="relative w-full sm:w-56">
              <MagnifyingGlass
                aria-hidden="true"
                weight="bold"
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
              />
              <input
                type="text"
                aria-label="Search handoff tasks"
                placeholder="Search company, task, or invoice..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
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
              <option value="open">Open</option>
              <option value="pending">Pending</option>
              <option value="in_progress">In Progress</option>
              <option value="completed">Completed</option>
              <option value="blocked">Blocked</option>
            </select>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('all');
                  setUnpaidOnly(false);
                  setActiveTab('all');
                  setSearchParams({});
                }}
                className="crm-btn-ghost"
              >
                Reset
              </button>
            )}
          </div>

          {isAdminRole && (
            <button
              type="button"
              onClick={handleExportAccountingPack}
              className="crm-btn-secondary shrink-0"
            >
              <FileArrowDown aria-hidden="true" weight="bold" className="h-3.5 w-3.5 text-slate-500" />
              <span>Export Summary</span>
            </button>
          )}
        </div>

        {loading ? (
          <div className="p-4 space-y-2.5">
            <div className="h-10 crm-skeleton" />
            <div className="h-10 crm-skeleton" />
            <div className="h-10 crm-skeleton" />
          </div>
        ) : filteredTasks.length === 0 ? (
          <div className="crm-empty">
            <h3 className="text-sm font-semibold text-slate-900">No handoff tasks found</h3>
            <p className="mt-1 max-w-xs text-xs text-slate-500">
              {hasFilters
                ? 'No handoff tasks match your current filters.'
                : 'Handoff tasks are created automatically when deals are won.'}
            </p>
            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('all');
                  setUnpaidOnly(false);
                  setActiveTab('all');
                  setSearchParams({});
                }}
                className="crm-btn-secondary mt-3"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Company &amp; Task</th>
                  <th>Queue</th>
                  <th>Details</th>
                  <th>Status</th>
                  <th>Assignee &amp; Due</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredTasks.map((task) => {
                  const isOps = task.department === 'ops';
                  const statusBadge =
                    task.status === 'completed'
                      ? 'crm-badge-emerald'
                      : task.status === 'in_progress'
                        ? 'crm-badge-blue'
                        : task.status === 'blocked'
                          ? 'crm-badge-rose'
                          : 'crm-badge-amber';

                  return (
                    <tr key={task.id}>
                      <td>
                        <div className="font-semibold text-slate-900">{task.title}</div>
                        <div className="mt-0.5 text-xs text-slate-500 truncate max-w-[240px]">
                          {task.company_name} · {task.deal_title}
                        </div>
                      </td>

                      <td>
                        <span className={`crm-badge ${isOps ? 'crm-badge-blue' : 'crm-badge-emerald'}`}>
                          {isOps ? 'Delivery' : 'Billing'}
                        </span>
                      </td>

                      <td>
                        {isOps ? (
                          <div className="text-xs text-slate-600 space-y-0.5">
                            <div>{task.business_line}</div>
                            {task.aws_account_id && (
                              <div className="font-mono text-[11px] tabular-nums text-slate-500">
                                AWS {task.aws_account_id}
                              </div>
                            )}
                            {task.cohort_name && (
                              <div className="text-[11px] text-slate-500">
                                {task.cohort_name} ({task.seats_count || 0} seats)
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-0.5">
                            <div className="font-mono text-xs font-semibold tabular-nums text-slate-900">
                              {formatNpr(task.invoice_amount_npr || Math.round(task.deal_value_npr * 1.13))}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                              {task.invoice_number || 'Unbilled'} ·{' '}
                              <span className="capitalize font-sans">
                                {(task.payment_status || 'unbilled').replace('_', ' ')}
                              </span>
                            </div>
                          </div>
                        )}
                      </td>

                      <td>
                        <span className={`crm-badge ${statusBadge} capitalize`}>
                          {task.status.replace('_', ' ')}
                        </span>
                      </td>

                      <td>
                        <div className="font-medium text-slate-800 whitespace-nowrap">
                          {task.assigned_name || 'Assigned'}
                        </div>
                        <div className="text-[11px] tabular-nums text-slate-400">
                          Due {task.due_date}
                        </div>
                      </td>

                      <td className="text-right">
                        <button
                          type="button"
                          onClick={() => handleOpenEdit(task)}
                          className="crm-btn-secondary h-7 px-2.5"
                        >
                          Update
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Task Update Modal */}
      {selectedTask && (
        <div className="crm-modal-backdrop" onClick={() => !isUpdating && setSelectedTask(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="update-handoff-title"
            className="crm-modal max-w-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="crm-modal-header">
              <div className="min-w-0">
                <h3 id="update-handoff-title" className="text-sm font-semibold text-slate-900">
                  Update Handoff Task
                </h3>
                <p className="text-xs text-slate-500 truncate">
                  {selectedTask.company_name} · {selectedTask.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTask(null)}
                disabled={isUpdating}
                aria-label="Close modal"
                className="crm-icon-btn"
              >
                <X weight="bold" className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTask} className="flex flex-col flex-1 min-h-0">
              <div className="crm-modal-body space-y-3.5">
                <div>
                  <label htmlFor="handoff-status" className="crm-label">Status</label>
                  <select
                    id="handoff-status"
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as HandoffStatus)}
                    className="crm-select w-full"
                  >
                    <option value="pending">Pending</option>
                    <option value="in_progress">In Progress</option>
                    <option value="completed">Completed</option>
                    <option value="blocked">Blocked</option>
                  </select>
                </div>

                {selectedTask.department === 'ops' && (
                  <>
                    <div>
                      <label htmlFor="handoff-aws" className="crm-label">AWS Account ID</label>
                      <input
                        id="handoff-aws"
                        type="text"
                        placeholder="9284-1829-4019"
                        value={editAwsAccountId}
                        onChange={(e) => setEditAwsAccountId(e.target.value)}
                        className="crm-input w-full font-mono tabular-nums"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="handoff-cohort" className="crm-label">Academy Cohort</label>
                        <input
                          id="handoff-cohort"
                          type="text"
                          placeholder="AWS-SAA-2083-B1"
                          value={editCohortName}
                          onChange={(e) => setEditCohortName(e.target.value)}
                          className="crm-input w-full"
                        />
                      </div>
                      <div>
                        <label htmlFor="handoff-seats" className="crm-label">Seats</label>
                        <input
                          id="handoff-seats"
                          type="number"
                          placeholder="25"
                          value={editSeatsCount || ''}
                          onChange={(e) =>
                            setEditSeatsCount(e.target.value ? Number(e.target.value) : undefined)
                          }
                          className="crm-input w-full font-mono tabular-nums"
                        />
                      </div>
                    </div>
                  </>
                )}

                {selectedTask.department === 'accounts' && (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="handoff-invoice" className="crm-label">Invoice Number</label>
                        <input
                          id="handoff-invoice"
                          type="text"
                          placeholder="DS-INV-2083-045"
                          value={editInvoiceNumber}
                          onChange={(e) => setEditInvoiceNumber(e.target.value)}
                          className="crm-input w-full font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="handoff-tds" className="crm-label">1.5% TDS (NPR)</label>
                        <input
                          id="handoff-tds"
                          type="number"
                          placeholder="5775"
                          value={editTdsAmount || ''}
                          onChange={(e) =>
                            setEditTdsAmount(e.target.value ? Number(e.target.value) : undefined)
                          }
                          className="crm-input w-full font-mono tabular-nums"
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="handoff-payment" className="crm-label">Payment Status</label>
                      <select
                        id="handoff-payment"
                        value={editPaymentStatus}
                        onChange={(e) =>
                          setEditPaymentStatus(
                            e.target.value as
                              | 'unbilled'
                              | 'invoiced'
                              | 'partially_paid'
                              | 'paid'
                              | 'overdue'
                          )
                        }
                        className="crm-select w-full"
                      >
                        <option value="unbilled">Unbilled</option>
                        <option value="invoiced">Invoiced</option>
                        <option value="partially_paid">Partially Paid</option>
                        <option value="paid">Paid</option>
                        <option value="overdue">Overdue (&gt; 30 days)</option>
                      </select>
                    </div>
                  </>
                )}

                <div>
                  <label htmlFor="handoff-notes" className="crm-label">Progress Notes</label>
                  <textarea
                    id="handoff-notes"
                    rows={3}
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    placeholder="Add status details..."
                    className="crm-textarea"
                  />
                </div>
              </div>

              <div className="crm-modal-footer">
                <button
                  type="button"
                  onClick={() => setSelectedTask(null)}
                  disabled={isUpdating}
                  className="crm-btn-secondary"
                >
                  Cancel
                </button>
                <button type="submit" disabled={isUpdating} className="crm-btn-primary">
                  {isUpdating && (
                    <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />
                  )}
                  <span>{isUpdating ? 'Saving...' : 'Save Changes'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
