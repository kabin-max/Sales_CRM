import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowsLeftRight,
  EnvelopeSimple,
  MagnifyingGlass,
  PaperPlaneTilt,
  Trash,
  UserCheck,
  X,
} from '@phosphor-icons/react';
import { ConfirmModal } from '../../components/common/ConfirmModal';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { cmsService } from '../../lib/cmsService';
import { crmStore } from '../../lib/crmStore';
import { useRevealDetail } from '../../lib/useRevealDetail';
import {
  departmentDisplayName,
  normalizeDepartmentCode,
  resolveDepartmentCode,
} from '../../lib/rbac';
import {
  INQUIRY_TRANSFER_REASON_MAX,
  canAssignInquiries,
  canAssignThisInquiry,
  canManageAllInquiries,
  inquiryAssigneeOptions,
  isCrossDepartmentTransfer,
} from '../../lib/inquiryAssignment';
import type { Profile } from '../../types/crm';
import type { CmsInquiry } from '../../types/cms';
import { gmailComposeUrl } from '../../lib/emailCompose';
import { usePageLoading, usePageState } from '@/lib/pageMemory';

const STATUS_OPTIONS = [
  { value: 'new', label: 'New', badge: 'crm-badge-blue' },
  { value: 'assigned', label: 'Assigned', badge: 'crm-badge-neutral' },
  { value: 'in_progress', label: 'In Progress', badge: 'crm-badge-amber' },
  { value: 'resolved', label: 'Resolved', badge: 'crm-badge-emerald' },
];

const InquiriesPage: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();

  // Admin / Support Team Lead: every inquiry. Sales Team Lead: their team's.
  const canManageAll = canManageAllInquiries(profile);

  const [inquiries, setInquiries] = usePageState<CmsInquiry[]>('inquiries:inquiries', []);
  const [teamMembers, setTeamMembers] = usePageState<Profile[]>('inquiries:teamMembers', []);
  const [selectedId, setSelectedId] = useState<string | null>(() => inquiries[0]?.id ?? null);
  const { detailRef, revealDetail } = useRevealDetail<HTMLDivElement>();
  const [loading, setLoading] = usePageLoading('inquiries:inquiries');

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const [deleteTarget, setDeleteTarget] = useState<CmsInquiry | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Cross-department transfer awaiting a reason.
  const [transferDraft, setTransferDraft] = useState<{ inquiry: CmsInquiry; target: Profile } | null>(
    null
  );
  const [transferReason, setTransferReason] = useState('');
  const [transferError, setTransferError] = useState('');
  const [assigning, setAssigning] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const profiles = (await crmStore.getProfiles()).filter((p) => p.status === 'active');
      // The directory scopes a Sales Team Lead to inquiries held by their own team.
      const inqList = await cmsService.listInquiries(profile, { profiles });
      setInquiries(inqList);
      setTeamMembers(profiles);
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

  const assigneeOptions = useMemo(
    () => inquiryAssigneeOptions(profile, teamMembers),
    [profile, teamMembers]
  );

  const memberLabel = (m: Profile) =>
    `${m.fullName || m.full_name || m.email} (${departmentDisplayName(resolveDepartmentCode(m))}${
      m.org_role === 'team_lead' ? ' Team Lead' : ''
    })`;

  /** Persists an assignment; `reason` is required for cross-department transfers. */
  const submitAssignment = async (
    inquiry: CmsInquiry,
    target: Profile | null,
    reason?: string
  ): Promise<boolean> => {
    setAssigning(true);
    try {
      const written = await cmsService.assignInquiry(
        inquiry,
        { target, reason, profiles: teamMembers },
        profile
      );
      const stillVisible =
        canManageAll ||
        !target ||
        resolveDepartmentCode(target) === resolveDepartmentCode(profile);
      setInquiries((prev) =>
        stillVisible
          ? prev.map((item) => (item.id === inquiry.id ? { ...item, ...written } : item))
          : prev.filter((item) => item.id !== inquiry.id)
      );
      const name = target ? target.fullName || target.full_name || target.email : '';
      showToast(
        !target
          ? 'Unassigned inquiry'
          : written.transfer_reason && isCrossDepartmentTransfer(profile, target)
            ? `Transferred inquiry to ${name} (${departmentDisplayName(resolveDepartmentCode(target))})`
            : `Assigned inquiry to ${name}`,
        'success'
      );
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to assign inquiry';
      if (target && isCrossDepartmentTransfer(profile, target)) setTransferError(message);
      else showToast(message, 'error');
      return false;
    } finally {
      setAssigning(false);
    }
  };

  const handleAssigneeChange = (inquiry: CmsInquiry, assigneeId: string) => {
    const target = teamMembers.find((m) => m.id === assigneeId) || null;
    if (target && isCrossDepartmentTransfer(profile, target)) {
      // Handing it to another department: ask why before saving.
      setTransferDraft({ inquiry, target });
      setTransferReason('');
      setTransferError('');
      return;
    }
    void submitAssignment(inquiry, target);
  };

  const closeTransferModal = () => {
    if (assigning) return;
    setTransferDraft(null);
    setTransferReason('');
    setTransferError('');
  };

  const confirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferDraft) return;
    const reason = transferReason.trim();
    if (!reason) {
      setTransferError('Please give a reason for transferring this inquiry.');
      return;
    }
    const ok = await submitAssignment(transferDraft.inquiry, transferDraft.target, reason);
    if (ok) {
      setTransferDraft(null);
      setTransferReason('');
      setTransferError('');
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
        <p className="text-xs text-slate-500">
          {canManageAll
            ? 'Triage inbound website inquiries, assign team members, and track response progress.'
            : canAssignInquiries(profile)
              ? 'New website inquiries, and those held by your team. Assign them within your team or transfer to another department’s Team Lead.'
              : 'Viewing inbound inquiries specifically assigned to you.'}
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
            {canAssignInquiries(profile)
              ? 'New contact form submissions will appear here.'
              : 'None are assigned to you. New website inquiries go to the Sales team lead, who assigns them.'}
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
                    onClick={() => {
                      setSelectedId(item.id);
                      revealDetail();
                    }}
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
                        {item.assigned_name ? ` · ${item.assigned_name}` : ''}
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
          <div ref={detailRef} className="crm-card min-w-0 scroll-mt-3 p-5 lg:col-span-7">
            {selectedInquiry && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="min-w-0 text-base font-bold text-slate-900 [overflow-wrap:anywhere]">
                        {selectedInquiry.name}
                      </h2>
                      <span className={`crm-badge ${statusMeta(selectedInquiry.status).badge}`}>
                        {statusMeta(selectedInquiry.status).label}
                      </span>
                    </div>
                    <a
                      href={gmailComposeUrl(selectedInquiry.email)}
                      target="_blank"
                      rel="noopener noreferrer"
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
                      href={gmailComposeUrl(selectedInquiry.email, `Re: ${selectedInquiry.subject || 'Your Inquiry with Digo'}`)}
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
                    <label htmlFor="inquiry-assignee" className="crm-label">
                      Assigned Team Member
                    </label>
                    {canAssignThisInquiry(profile, selectedInquiry, teamMembers) ? (
                      <select
                        id="inquiry-assignee"
                        value={selectedInquiry.assigned_to || ''}
                        disabled={assigning}
                        onChange={(e) => handleAssigneeChange(selectedInquiry, e.target.value)}
                        className="crm-select w-full"
                      >
                        {(canManageAll || !selectedInquiry.assigned_to) && (
                          <option value="" disabled={!canManageAll}>
                            Unassigned
                          </option>
                        )}
                        {/* Keep the current holder selectable-looking even if outside the lists. */}
                        {selectedInquiry.assigned_to &&
                          !teamMembers.some((m) => m.id === selectedInquiry.assigned_to) && (
                            <option value={selectedInquiry.assigned_to} disabled>
                              {selectedInquiry.assigned_name || 'Current assignee'}
                            </option>
                          )}
                        {assigneeOptions.everyone.length > 0 &&
                          assigneeOptions.everyone.map((m) => (
                            <option key={m.id} value={m.id}>
                              {memberLabel(m)}
                            </option>
                          ))}
                        {assigneeOptions.ownDepartment.length > 0 && (
                          <optgroup
                            label={`My department (${departmentDisplayName(resolveDepartmentCode(profile))})`}
                          >
                            {assigneeOptions.ownDepartment.map((m) => (
                              <option key={m.id} value={m.id}>
                                {memberLabel(m)}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {assigneeOptions.otherTeamLeads.length > 0 && (
                          <optgroup label="Transfer to another department's Team Lead (reason required)">
                            {assigneeOptions.otherTeamLeads.map((m) => (
                              <option key={m.id} value={m.id}>
                                {memberLabel(m)}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    ) : (
                      <div className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700">
                        <UserCheck aria-hidden="true" size={14} className="text-slate-500" />
                        <span>{selectedInquiry.assigned_name || profile?.full_name || 'Assigned to you'}</span>
                      </div>
                    )}
                  </div>
                </div>

                {selectedInquiry.transfer_reason && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-amber-900">
                      <ArrowsLeftRight aria-hidden="true" weight="bold" size={13} />
                      <span>
                        Transferred
                        {selectedInquiry.transferred_from_department
                          ? ` from ${departmentDisplayName(
                              normalizeDepartmentCode(selectedInquiry.transferred_from_department)
                            )}`
                          : ''}
                        {selectedInquiry.transferred_by_name
                          ? ` by ${selectedInquiry.transferred_by_name}`
                          : ''}
                      </span>
                      {selectedInquiry.transferred_at && (
                        <span className="font-normal text-amber-700">
                          · {new Date(selectedInquiry.transferred_at).toLocaleString()}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 whitespace-pre-wrap break-words text-xs text-amber-950">
                      {selectedInquiry.transfer_reason}
                    </p>
                  </div>
                )}

                {/* Message Body */}
                <div>
                  <div className="crm-label mb-1.5">Inquiry Message</div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-sm leading-relaxed text-slate-800 whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {selectedInquiry.message}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {transferDraft && (
        <div className="crm-modal-backdrop" onClick={closeTransferModal}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="inquiry-transfer-title"
            className="crm-modal max-w-md"
            onClick={(e) => e.stopPropagation()}
          >
            <form onSubmit={confirmTransfer}>
              <div className="crm-modal-header">
                <h3 id="inquiry-transfer-title" className="text-sm font-semibold text-slate-900">
                  Transfer inquiry to another department
                </h3>
                <button
                  type="button"
                  onClick={closeTransferModal}
                  className="crm-icon-btn"
                  aria-label="Cancel transfer"
                >
                  <X weight="bold" size={16} />
                </button>
              </div>
              <div className="crm-modal-body space-y-3">
                <p className="text-xs text-slate-600">
                  You are handing the inquiry from{' '}
                  <span className="font-semibold text-slate-900">{transferDraft.inquiry.name}</span>{' '}
                  to{' '}
                  <span className="font-semibold text-slate-900">
                    {transferDraft.target.fullName ||
                      transferDraft.target.full_name ||
                      transferDraft.target.email}
                  </span>
                  , {departmentDisplayName(resolveDepartmentCode(transferDraft.target))} Team Lead.
                  It will leave your team’s queue.
                </p>
                <div>
                  <label htmlFor="inquiry-transfer-reason" className="crm-label">
                    Reason for transfer <span className="text-rose-500">*</span>
                  </label>
                  <textarea
                    id="inquiry-transfer-reason"
                    rows={3}
                    autoFocus
                    required
                    maxLength={INQUIRY_TRANSFER_REASON_MAX}
                    value={transferReason}
                    onChange={(e) => {
                      setTransferReason(e.target.value);
                      if (transferError) setTransferError('');
                    }}
                    placeholder="e.g. Customer is asking for a pricing quote, which Sales handles."
                    className="crm-textarea"
                  />
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                    <span>Shown to the receiving Team Lead on the inquiry.</span>
                    <span className="tabular-nums">
                      {transferReason.length}/{INQUIRY_TRANSFER_REASON_MAX}
                    </span>
                  </div>
                </div>
                {transferError && (
                  <div role="alert" className="text-xs font-medium text-rose-600">
                    {transferError}
                  </div>
                )}
              </div>
              <div className="crm-modal-footer flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={closeTransferModal}
                  disabled={assigning}
                  className="crm-btn-secondary h-8"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={assigning || !transferReason.trim()}
                  className="crm-btn-primary h-8"
                >
                  {assigning ? 'Transferring…' : 'Transfer inquiry'}
                </button>
              </div>
            </form>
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
