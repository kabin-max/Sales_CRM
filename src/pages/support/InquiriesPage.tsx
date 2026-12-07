import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EnvelopeSimple,
  MagnifyingGlass,
  PaperPlaneTilt,
  Trash,
  UserCheck,
} from '@phosphor-icons/react';
import { ConfirmModal } from '../../components/common/ConfirmModal';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { cmsService } from '../../lib/cmsService';
import { crmStore } from '../../lib/crmStore';
import {
  isAdminProfile,
  isEmployeeProfile,
  isTeamLeadProfile,
  normalizeDepartmentCode,
} from '../../lib/rbac';
import type { Profile } from '../../types/crm';
import type { CmsInquiry } from '../../types/cms';

const STATUS_OPTIONS = [
  { value: 'new', label: 'New', badge: 'crm-badge-blue' },
  { value: 'in_progress', label: 'In Progress', badge: 'crm-badge-amber' },
  { value: 'resolved', label: 'Resolved', badge: 'crm-badge-emerald' },
];

const InquiriesPage: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();

  const canManageAll =
    !isEmployeeProfile(profile) &&
    (isAdminProfile(profile) ||
      (isTeamLeadProfile(profile) && normalizeDepartmentCode(profile?.role) === 'support'));

  const [inquiries, setInquiries] = useState<CmsInquiry[]>([]);
  const [teamMembers, setTeamMembers] = useState<Profile[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [deleteTarget, setDeleteTarget] = useState<CmsInquiry | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [inqList, profiles] = await Promise.all([
        cmsService.listInquiries(profile),
        crmStore.getProfiles(),
      ]);
      setInquiries(inqList);
      setTeamMembers(profiles.filter((p) => p.status === 'active'));
      setSelectedId((prev) => {
        if (prev && inqList.some((i) => i.id === prev)) return prev;
        return inqList[0]?.id ?? null;
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load inquiries', 'error');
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

  const filteredInquiries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return inquiries.filter((item) => {
      if (statusFilter !== 'all' && (item.status || 'new') !== statusFilter) return false;
      if (q) {
        const hay = [
          item.name,
          item.email,
          item.subject || '',
          item.company || '',
          item.message,
          item.assigned_name || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [inquiries, searchQuery, statusFilter]);

  const selectedInquiry = useMemo(
    () =>
      filteredInquiries.find((i) => i.id === selectedId) ||
      filteredInquiries[0] ||
      null,
    [filteredInquiries, selectedId]
  );

  const handleStatusChange = async (id: string, nextStatus: string) => {
    try {
      await cmsService.updateInquiry(id, { status: nextStatus }, profile);
      setInquiries((prev) =>
        prev.map((item) => (item.id === id ? { ...item, status: nextStatus } : item))
      );
      showToast('Inquiry status updated', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update status', 'error');
    }
  };

  const handleAssigneeChange = async (id: string, assigneeId: string) => {
    const rep = teamMembers.find((m) => m.id === assigneeId) || null;
    try {
      await cmsService.assignInquiry(
        id,
        {
          assignedTo: rep ? rep.id : null,
          assignedName: rep ? rep.fullName || rep.full_name : null,
          assignedEmail: rep ? rep.email : null,
        },
        profile
      );
      setInquiries((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                assigned_to: rep ? rep.id : null,
                assigned_name: rep ? rep.fullName || rep.full_name : null,
                assigned_email: rep ? rep.email : null,
              }
            : item
        )
      );
      showToast(
        rep ? `Assigned inquiry to ${rep.fullName || rep.full_name}` : 'Unassigned inquiry',
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to assign inquiry', 'error');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await cmsService.deleteInquiry(deleteTarget.id, profile);
      setInquiries((prev) => prev.filter((item) => item.id !== deleteTarget.id));
      if (selectedId === deleteTarget.id) setSelectedId(null);
      showToast('Inquiry deleted', 'success');
      setDeleteTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete inquiry', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const statusMeta = (status?: string) =>
    STATUS_OPTIONS.find((s) => s.value === (status || 'new')) || STATUS_OPTIONS[0];

  return (
    <div className="crm-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900">Website Inquiries</h1>
          <p className="text-xs text-slate-500">
            {canManageAll
              ? 'Triage inbound website inquiries, assign sales reps, and track response progress.'
              : 'Viewing inbound inquiries specifically assigned to you.'}
          </p>
        </div>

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
              placeholder="Search name, email, topic..."
              className="crm-input h-9 w-56 pl-8 text-xs"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="crm-select h-9 text-xs"
            aria-label="Filter inquiries by status"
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
      ) : filteredInquiries.length === 0 ? (
        <div className="crm-card crm-empty py-16">
          <EnvelopeSimple aria-hidden="true" weight="duotone" size={34} className="text-slate-400" />
          <p className="mt-2 text-sm font-semibold text-slate-700">No inquiries match your view</p>
          <p className="mt-0.5 text-xs text-slate-500">
            {canManageAll
              ? 'New contact form submissions will appear here.'
              : 'You currently have no assigned inquiries.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Pane: Inbox List */}
          <div className="crm-card overflow-hidden lg:col-span-5">
            <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-2.5 text-xs font-semibold text-slate-600">
              Inbox ({filteredInquiries.length})
            </div>
            <div className="max-h-[580px] divide-y divide-slate-100 overflow-y-auto">
              {filteredInquiries.map((item) => {
                const active = selectedInquiry?.id === item.id;
                const badge = statusMeta(item.status);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={`block w-full px-4 py-3 text-left transition-colors ${
                      active ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {(item.status || 'new') === 'new' && (
                          <span className="h-2 w-2 shrink-0 rounded-full bg-blue-600" />
                        )}
                        <span className="truncate text-sm font-semibold text-slate-900">
                          {item.name}
                        </span>
                      </div>
                      <span className={`crm-badge shrink-0 ${badge.badge}`}>{badge.label}</span>
                    </div>
                    <div className="mt-0.5 truncate text-xs text-slate-500">{item.email}</div>
                    <p className="mt-1.5 line-clamp-2 text-xs text-slate-700">{item.message}</p>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="truncate">
                        {item.subject || 'General Inquiry'}
                      </span>
                      <span className="font-mono tabular-nums">
                        {new Date(item.created_at).toLocaleDateString()}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Pane: Detail */}
          <div className="crm-card p-5 lg:col-span-7">
            {selectedInquiry && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-slate-900">
                        {selectedInquiry.name}
                      </h2>
                      <span className={`crm-badge ${statusMeta(selectedInquiry.status).badge}`}>
                        {statusMeta(selectedInquiry.status).label}
                      </span>
                    </div>
                    <a
                      href={`mailto:${selectedInquiry.email}`}
                      className="mt-0.5 inline-block text-xs font-medium text-blue-600 hover:underline"
                    >
                      {selectedInquiry.email}
                    </a>
                    <div className="mt-1 text-[11px] text-slate-500">
                      Received {new Date(selectedInquiry.created_at).toLocaleString()}
                      {selectedInquiry.subject
                        ? ` · Subject: ${selectedInquiry.subject}`
                        : ''}
                      {selectedInquiry.company
                        ? ` · Company: ${selectedInquiry.company}`
                        : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={`mailto:${selectedInquiry.email}?subject=${encodeURIComponent(
                        `Re: ${selectedInquiry.subject || 'Your Inquiry with Digo'}`
                      )}`}
                      className="crm-btn-primary h-8"
                    >
                      <PaperPlaneTilt aria-hidden="true" weight="bold" size={13} />
                      <span>Reply via Email</span>
                    </a>
                    {canManageAll && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(selectedInquiry)}
                        className="crm-btn-danger h-8"
                        title="Delete inquiry"
                      >
                        <Trash aria-hidden="true" weight="bold" size={13} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Controls Row */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="crm-label">Triage Status</label>
                    <select
                      value={selectedInquiry.status || 'new'}
                      onChange={(e) => void handleStatusChange(selectedInquiry.id, e.target.value)}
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
                    <label className="crm-label">Assigned Team Member</label>
                    {canManageAll ? (
                      <select
                        value={selectedInquiry.assigned_to || ''}
                        onChange={(e) =>
                          void handleAssigneeChange(selectedInquiry.id, e.target.value)
                        }
                        className="crm-select w-full"
                      >
                        <option value="">Unassigned</option>
                        {teamMembers.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.full_name} ({normalizeDepartmentCode(m.role)})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700">
                        <UserCheck aria-hidden="true" size={14} className="text-slate-500" />
                        <span>{selectedInquiry.assigned_name || profile?.full_name || 'Assigned to you'}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Message Body */}
                <div>
                  <div className="crm-label mb-1.5">Inquiry Message</div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-sm leading-relaxed text-slate-800 whitespace-pre-wrap">
                    {selectedInquiry.message}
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
        title="Delete Inquiry"
        message={
          deleteTarget
            ? `Permanently delete the inquiry from ${deleteTarget.name}?`
            : ''
        }
        confirmLabel="Delete Inquiry"
        tone="danger"
        busy={deleting}
      />
    </div>
  );
};

export default InquiriesPage;
