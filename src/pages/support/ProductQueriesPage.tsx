import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Buildings,
  MagnifyingGlass,
  Package,
  PaperPlaneTilt,
  Phone,
  Trash,
  UserCheck,
} from '@phosphor-icons/react';
import { ConfirmModal } from '../../components/common/ConfirmModal';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { cmsService } from '../../lib/cmsService';
import { crmStore } from '../../lib/crmStore';
import { supportAssignees } from '../../lib/supportAssignment';
import { useRevealDetail } from '../../lib/useRevealDetail';
import {
  isAdminProfile,
  isEmployeeProfile,
  isTeamLeadProfile,
  normalizeDepartmentCode,
} from '../../lib/rbac';
import type { Profile } from '../../types/crm';
import type { CmsProductQuery } from '../../types/cms';
import { gmailComposeUrl } from '../../lib/emailCompose';
import { usePageLoading, usePageState } from '@/lib/pageMemory';

const STATUS_OPTIONS = [
  { value: 'new', label: 'New', badge: 'crm-badge-blue' },
  { value: 'in_progress', label: 'In Progress', badge: 'crm-badge-amber' },
  { value: 'answered', label: 'Answered', badge: 'crm-badge-emerald' },
  { value: 'closed', label: 'Closed', badge: 'crm-badge-neutral' },
];

const ProductQueriesPage: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();

  const isEmployee = isEmployeeProfile(profile);
  const canManageAll =
    !isEmployee &&
    (isAdminProfile(profile) ||
      (isTeamLeadProfile(profile) && normalizeDepartmentCode(profile?.role) === 'support'));

  const [queries, setQueries] = usePageState<CmsProductQuery[]>('product-queries:queries', []);
  const [teamMembers, setTeamMembers] = usePageState<Profile[]>('product-queries:teamMembers', []);
  const [selectedId, setSelectedId] = useState<string | null>(() => queries[0]?.id ?? null);
  const { detailRef, revealDetail } = useRevealDetail<HTMLDivElement>();
  const [loading, setLoading] = usePageLoading('product-queries:queries');

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [deleteTarget, setDeleteTarget] = useState<CmsProductQuery | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [list, profiles] = await Promise.all([
        cmsService.listProductQueries(profile),
        crmStore.getProfiles().catch(() => []),
      ]);
      setQueries(list);
      setTeamMembers(profiles.filter((p) => p.status === 'active'));
      setSelectedId((prev) => {
        if (prev && list.some((q) => q.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load product queries', 'error');
    } finally {
      setLoading(false);
    }
  }, [profile, showToast]);

  useEffect(() => {
    void loadData();
    const onUpdate = () => void loadData();
    window.addEventListener('cms-data-updated', onUpdate);
    return () => window.removeEventListener('cms-data-updated', onUpdate);
  }, [loadData]);

  const filteredList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return queries.filter((item) => {
      if (statusFilter !== 'all' && (item.status || 'new') !== statusFilter) return false;
      if (q) {
        const hay = [
          item.full_name,
          item.company_name || '',
          item.email,
          item.selected_plan,
          item.description || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [queries, searchQuery, statusFilter]);

  const selectedItem = useMemo(
    () =>
      filteredList.find((q) => q.id === selectedId) || filteredList[0] || null,
    [filteredList, selectedId]
  );

  const handleStatusChange = async (id: string, nextStatus: string) => {
    try {
      await cmsService.updateProductQueryStatus(id, nextStatus, profile);
      setQueries((prev) =>
        prev.map((item) => (item.id === id ? { ...item, status: nextStatus } : item))
      );
      showToast('Product query status updated', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update status', 'error');
    }
  };

  const handleAssigneeChange = async (id: string, memberId: string) => {
    const member = teamMembers.find((m) => m.id === memberId) || null;
    try {
      await cmsService.assignProductQuery(
        id,
        {
          assignedTo: member?.id || null,
          assignedName: member?.fullName || member?.full_name || null,
          assignedEmail: member?.email || null,
        },
        profile
      );
      setQueries((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                assigned_to: member?.id || null,
                assigned_name: member?.fullName || member?.full_name || null,
                assigned_email: member?.email || null,
              }
            : item
        )
      );
      showToast(
        member ? `Assigned to ${member.fullName || member.full_name}` : 'Query unassigned',
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to assign query', 'error');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await cmsService.deleteProductQuery(deleteTarget.id);
      setQueries((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      if (selectedId === deleteTarget.id) setSelectedId(null);
      showToast('Product query deleted', 'success');
      setDeleteTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete query', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const statusMeta = (status?: string) =>
    STATUS_OPTIONS.find((s) => s.value === (status || 'new')) || STATUS_OPTIONS[0];

  return (
    <div className="crm-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          Pricing, SLA, and plan inquiries submitted from Digo product pages.
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <MagnifyingGlass
              aria-hidden="true"
              size={14}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search plan, company, sender..."
              className="crm-input h-9 w-56 pl-8 text-xs"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="crm-select h-9 text-xs"
            aria-label="Filter product queries by status"
          >
            <option value="all">All Statuses</option>
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="crm-skeleton h-96 lg:col-span-5" />
          <div className="crm-skeleton h-96 lg:col-span-7" />
        </div>
      ) : filteredList.length === 0 ? (
        <div className="crm-card crm-empty py-16">
          <Package aria-hidden="true" weight="duotone" size={34} className="text-slate-400" />
          <p className="mt-2 text-sm font-semibold text-slate-700">No product queries found</p>
          <p className="mt-0.5 text-xs text-slate-500">
            Product plan inquiries from the website will appear here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* List */}
          <div className="crm-card overflow-hidden lg:col-span-5">
            <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-2.5 text-xs font-semibold text-slate-600">
              Queries ({filteredList.length})
            </div>
            <div className="max-h-[580px] divide-y divide-slate-100 overflow-y-auto">
              {filteredList.map((item) => {
                const active = selectedItem?.id === item.id;
                const badge = statusMeta(item.status);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(item.id);
                      revealDetail();
                    }}
                    className={`block w-full px-4 py-3 text-left transition-colors ${
                      active ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-slate-900">
                        {item.full_name}
                      </span>
                      <span className={`crm-badge shrink-0 ${badge.badge}`}>{badge.label}</span>
                    </div>
                    <div className="mt-0.5 text-xs font-medium text-indigo-700">
                      {item.selected_plan}
                    </div>
                    {item.company_name && (
                      <div className="mt-0.5 text-[11px] text-slate-500">{item.company_name}</div>
                    )}
                    <p className="mt-1.5 line-clamp-2 text-xs text-slate-600">
                      {item.description || 'No additional description provided.'}
                    </p>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                      <span className="truncate">{item.email}</span>
                      <span className="font-mono tabular-nums">
                        {new Date(item.created_at).toLocaleDateString()}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Detail */}
          <div ref={detailRef} className="crm-card min-w-0 scroll-mt-3 p-5 lg:col-span-7">
            {selectedItem && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="min-w-0 text-base font-bold text-slate-900 [overflow-wrap:anywhere]">
                        {selectedItem.full_name}
                      </h2>
                      <span className={`crm-badge ${statusMeta(selectedItem.status).badge}`}>
                        {statusMeta(selectedItem.status).label}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-xs">
                      <a
                        href={gmailComposeUrl(selectedItem.email)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-w-0 font-medium text-blue-600 hover:underline [overflow-wrap:anywhere]"
                      >
                        {selectedItem.email}
                      </a>
                      {selectedItem.contact_number && (
                        <a
                          href={`tel:${selectedItem.country_code || ''}${selectedItem.contact_number}`}
                          className="inline-flex items-center gap-1 font-mono text-slate-700 hover:text-blue-600"
                        >
                          <Phone aria-hidden="true" size={12} />
                          <span>
                            {selectedItem.country_code ? `${selectedItem.country_code} ` : ''}
                            {selectedItem.contact_number}
                          </span>
                        </a>
                      )}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-500">
                      Submitted {new Date(selectedItem.created_at).toLocaleString()}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <a
                      href={gmailComposeUrl(selectedItem.email, `Re: ${selectedItem.selected_plan}`)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="crm-btn-primary h-8"
                    >
                      <PaperPlaneTilt aria-hidden="true" weight="bold" size={13} />
                      <span>Reply via Email</span>
                    </a>
                    {canManageAll && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(selectedItem)}
                        className="crm-btn-danger h-8"
                        title="Delete query"
                      >
                        <Trash aria-hidden="true" weight="bold" size={13} />
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <label className="crm-label">Query Status</label>
                    <select
                      value={selectedItem.status || 'new'}
                      onChange={(e) => void handleStatusChange(selectedItem.id, e.target.value)}
                      className="crm-select w-full"
                    >
                      {STATUS_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="crm-label">Selected Plan</label>
                    <div className="flex min-h-9 py-1.5 [overflow-wrap:anywhere] items-center rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-indigo-700">
                      {selectedItem.selected_plan}
                    </div>
                  </div>

                  <div>
                    <label className="crm-label">Company</label>
                    <div className="flex min-h-9 py-1.5 [overflow-wrap:anywhere] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700">
                      <Buildings aria-hidden="true" size={13} className="text-slate-400" />
                      <span className="min-w-0">{selectedItem.company_name || 'Individual'}</span>
                    </div>
                  </div>

                  <div>
                    <label className="crm-label">Assigned Team Member</label>
                    {canManageAll ? (
                      <select
                        value={selectedItem.assigned_to || ''}
                        onChange={(e) => void handleAssigneeChange(selectedItem.id, e.target.value)}
                        className="crm-select w-full"
                      >
                        <option value="">Unassigned</option>
                        {supportAssignees(teamMembers, selectedItem.assigned_to).map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.fullName || m.full_name || m.email} ({normalizeDepartmentCode(m.role)})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="flex min-h-9 py-1.5 [overflow-wrap:anywhere] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700">
                        <UserCheck aria-hidden="true" size={14} className="text-slate-500" />
                        <span className="min-w-0">
                          {selectedItem.assigned_name ||
                            selectedItem.assigned_email ||
                            profile?.fullName ||
                            'Assigned to you'}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <div className="crm-label mb-1.5">Query Details</div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-sm leading-relaxed text-slate-800 whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {selectedItem.description || 'No additional notes were provided.'}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        onConfirm={confirmDelete}
        title="Delete Product Query"
        message={
          deleteTarget
            ? `Permanently delete the product query from ${deleteTarget.full_name}?`
            : ''
        }
        confirmLabel="Delete Query"
        tone="danger"
        busy={deleting}
      />
    </div>
  );
};

export default ProductQueriesPage;
