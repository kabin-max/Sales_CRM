import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  MAX_EMPLOYEE_FILE_SIZE_BYTES,
  employeeProfileService,
} from '../lib/employeeProfileService';
import { hrApi } from '../lib/hrms/api';
import { hrmsAvailable } from '../lib/hrms/availability';
import {
  formatShortDate,
  getInitials,
  getKathmanduDateString,
} from '../lib/formatters';
import {
  departmentDisplayName,
  resolveDepartmentCode,
  resolvePermissions,
} from '../lib/rbac';
import {
  EMPLOYEE_DOCUMENT_TYPE_LABELS,
  type AllowedEmployeeFileMime,
  type EmployeeContract,
  type EmployeeDocument,
  type EmployeeDocumentStatus,
  type EmployeeDocumentType,
  type EmployeeKpiStatus,
  type EmployeeWorkSummary,
  type LeaveRequestStatus,
} from '../types/crm';

export type ProfileTabKey = 'profile' | 'documents' | 'contract' | 'work-summary';

const TABS: ReadonlyArray<{ key: ProfileTabKey; label: string }> = [
  { key: 'profile', label: 'Profile' },
  { key: 'documents', label: 'Documents' },
  { key: 'contract', label: 'Contract' },
  { key: 'work-summary', label: 'Work Summary' },
];

const DOCUMENT_TYPE_OPTIONS = Object.entries(EMPLOYEE_DOCUMENT_TYPE_LABELS) as Array<
  [EmployeeDocumentType, string]
>;

const DOCUMENT_ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

function isValidTab(raw: string | null): raw is ProfileTabKey {
  return raw === 'profile' || raw === 'documents' || raw === 'contract' || raw === 'work-summary';
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatMonthHeading(monthStr: string): string {
  const [y, m] = monthStr.split('-').map(Number);
  if (!y || !m) return monthStr;
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, 15)));
}

function kpiStatusBadge(status: EmployeeKpiStatus | null): { label: string; className: string } | null {
  if (!status) return null;
  switch (status) {
    case 'achieved':
      return { label: 'Achieved', className: 'bg-emerald-50 text-emerald-700' };
    case 'in_progress':
      return { label: 'In Progress', className: 'bg-blue-50 text-blue-700' };
    case 'not_started':
    default:
      return { label: 'Not Started', className: 'bg-slate-100 text-slate-600' };
  }
}

/** The same leave figures as My Leave, so the two pages agree. */
async function hrLeaveSummary(earlier: EmployeeWorkSummary['leave']): Promise<EmployeeWorkSummary['leave']> {
  const { year } = earlier;
  const [balances, requests] = await Promise.all([
    hrApi.leaveBalances({ mine: true, year }),
    hrApi.leaveRequests({ mine: true, year }),
  ]);
  const counted = balances.filter((b) => b.requires_balance);
  return {
    year,
    leaveTakenDays: requests.filter((r) => r.status === 'approved').reduce((sum, r) => sum + r.effective_days, 0),
    leaveRemainingDays: counted.length ? counted.reduce((sum, b) => sum + b.remaining_days, 0) : null,
    hasBalanceAllocation: counted.length > 0,
    requests: requests.map((r) => ({
      id: r.id,
      leaveTypeName: r.leave_type_name,
      startDate: r.start_date,
      endDate: r.end_date,
      days: r.effective_days,
      status: r.status as LeaveRequestStatus,
      reason: r.reason ?? undefined,
    })),
  };
}

function leaveStatusBadge(status: LeaveRequestStatus): { label: string; className: string } {
  switch (status) {
    case 'approved':
      return { label: 'Approved', className: 'bg-emerald-50 text-emerald-700' };
    case 'rejected':
      return { label: 'Rejected', className: 'bg-rose-50 text-rose-700' };
    case 'cancelled':
      return { label: 'Cancelled', className: 'bg-slate-100 text-slate-600' };
    case 'pending':
    default:
      return { label: 'Pending', className: 'bg-amber-50 text-amber-700' };
  }
}

function docStatusBadge(status?: EmployeeDocumentStatus | null): { label: string; className: string } | null {
  if (!status) return null;
  switch (status) {
    case 'verified':
      return { label: 'Verified', className: 'bg-emerald-50 text-emerald-700' };
    case 'rejected':
      return { label: 'Rejected', className: 'bg-rose-50 text-rose-700' };
    case 'pending':
    default:
      return { label: 'Pending', className: 'bg-amber-50 text-amber-700' };
  }
}

interface PreviewModalState {
  title: string;
  fileName: string;
  url: string;
  mimeType: AllowedEmployeeFileMime;
  revoke: () => void;
  onDownload: () => void;
}

export const MyProfilePage: React.FC = () => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get('tab');
  const activeTab: ProfileTabKey = isValidTab(rawTab) ? rawTab : 'profile';

  const setActiveTab = (tab: ProfileTabKey) => {
    if (tab === 'profile') {
      setSearchParams({});
    } else {
      setSearchParams({ tab });
    }
  };

  const deptCode = resolveDepartmentCode(profile);
  const displayName = profile?.fullName || profile?.full_name || 'Employee';
  const grantedPermissions = useMemo(() => Array.from(resolvePermissions(profile)), [profile]);

  // Documents state
  const [documents, setDocuments] = useState<EmployeeDocument[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [selectedDocType, setSelectedDocType] = useState<EmployeeDocumentType>('pan_card');
  const [selectedUploadFile, setSelectedUploadFile] = useState<File | null>(null);
  const [uploadingState, setUploadingState] = useState<{
    fileName: string;
    progress: number;
    mode: 'upload' | 'replace';
  } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const replacingDocIdRef = useRef<string | null>(null);

  // Contract state
  const [contract, setContract] = useState<EmployeeContract | null>(null);
  const [contractLoading, setContractLoading] = useState(false);
  const [contractError, setContractError] = useState<string | null>(null);

  // Work Summary state
  const [selectedMonth, setSelectedMonth] = useState<string>(() =>
    getKathmanduDateString().slice(0, 7),
  );
  const [workSummary, setWorkSummary] = useState<EmployeeWorkSummary | null>(null);
  const [workLoading, setWorkLoading] = useState(false);
  const [workError, setWorkError] = useState<string | null>(null);

  // Shared preview modal state
  const [preview, setPreview] = useState<PreviewModalState | null>(null);
  const previewRef = useRef<PreviewModalState | null>(null);

  const closePreview = useCallback(() => {
    if (previewRef.current) {
      previewRef.current.revoke();
      previewRef.current = null;
    }
    setPreview(null);
  }, []);

  useEffect(() => {
    return () => {
      if (previewRef.current) {
        previewRef.current.revoke();
        previewRef.current = null;
      }
    };
  }, []);

  // Close preview and clear transient upload errors when switching active user
  useEffect(() => {
    closePreview();
    setUploadError(null);
    setSelectedUploadFile(null);
    if (uploadInputRef.current) uploadInputRef.current.value = '';
  }, [user?.id, closePreview]);

  useEffect(() => {
    if (!preview) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePreview();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [preview, closePreview]);

  const loadDocuments = useCallback(async () => {
    if (!user?.id) return;
    try {
      setDocsLoading(true);
      setDocsError(null);
      const list = await employeeProfileService.listDocuments({ actorId: user.id });
      setDocuments(list);
    } catch (err) {
      setDocsError(err instanceof Error ? err.message : 'Unable to load documents.');
    } finally {
      setDocsLoading(false);
    }
  }, [user?.id]);

  const loadContract = useCallback(async () => {
    if (!user?.id) return;
    try {
      setContractLoading(true);
      setContractError(null);
      const item = await employeeProfileService.getContract({ actorId: user.id });
      setContract(item);
    } catch (err) {
      setContractError(err instanceof Error ? err.message : 'Unable to load employment contract.');
    } finally {
      setContractLoading(false);
    }
  }, [user?.id]);

  const loadWorkSummary = useCallback(async () => {
    if (!user?.id) return;
    try {
      setWorkLoading(true);
      setWorkError(null);
      const summary = await employeeProfileService.getWorkSummary({
        actorId: user.id,
        month: selectedMonth,
      });
      // Leave balances and requests are kept by the HR module when it is on.
      setWorkSummary(hrmsAvailable() ? { ...summary, leave: await hrLeaveSummary(summary.leave) } : summary);
    } catch (err) {
      setWorkError(err instanceof Error ? err.message : 'Unable to load work summary.');
    } finally {
      setWorkLoading(false);
    }
  }, [user?.id, selectedMonth]);

  useEffect(() => {
    if (activeTab === 'documents') {
      void loadDocuments();
    } else if (activeTab === 'contract') {
      void loadContract();
    } else if (activeTab === 'work-summary') {
      void loadWorkSummary();
    }
  }, [activeTab, loadDocuments, loadContract, loadWorkSummary]);

  useEffect(() => {
    const onDataUpdated = () => {
      if (activeTab === 'documents') void loadDocuments();
      if (activeTab === 'contract') void loadContract();
      if (activeTab === 'work-summary') void loadWorkSummary();
    };
    window.addEventListener('crm-data-updated', onDataUpdated);
    return () => window.removeEventListener('crm-data-updated', onDataUpdated);
  }, [activeTab, loadDocuments, loadContract, loadWorkSummary]);

  const triggerBrowserDownload = (url: string, fileName: string, revoke: () => void) => {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = 'noopener noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(() => revoke(), 1000);
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id) return;
    setUploadError(null);

    if (!selectedUploadFile) {
      setUploadError('Select a PDF, JPG or PNG file to upload.');
      return;
    }

    if (selectedUploadFile.size > MAX_EMPLOYEE_FILE_SIZE_BYTES) {
      setUploadError('File exceeds the 5 MB size limit.');
      return;
    }

    try {
      setUploadingState({
        fileName: selectedUploadFile.name,
        progress: 5,
        mode: 'upload',
      });
      await employeeProfileService.uploadDocument({
        actorId: user.id,
        documentType: selectedDocType,
        file: selectedUploadFile,
        onProgress: (pct) =>
          setUploadingState((prev) =>
            prev ? { ...prev, progress: pct } : { fileName: selectedUploadFile.name, progress: pct, mode: 'upload' },
          ),
      });
      setSelectedUploadFile(null);
      if (uploadInputRef.current) uploadInputRef.current.value = '';
      await loadDocuments();
      showToast('Document uploaded.', 'success');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to upload document.');
    } finally {
      setUploadingState(null);
    }
  };

  const handleStartReplace = (documentId: string) => {
    setUploadError(null);
    replacingDocIdRef.current = documentId;
    if (replaceInputRef.current) {
      replaceInputRef.current.value = '';
      replaceInputRef.current.click();
    }
  };

  const handleReplaceFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    const targetDocId = replacingDocIdRef.current;
    replacingDocIdRef.current = null;
    if (!file || !targetDocId || !user?.id) return;

    setUploadError(null);
    if (file.size > MAX_EMPLOYEE_FILE_SIZE_BYTES) {
      setUploadError('File exceeds the 5 MB size limit.');
      return;
    }

    try {
      setUploadingState({
        fileName: file.name,
        progress: 5,
        mode: 'replace',
      });
      await employeeProfileService.replaceDocument({
        actorId: user.id,
        documentId: targetDocId,
        file,
        onProgress: (pct) =>
          setUploadingState((prev) =>
            prev ? { ...prev, progress: pct } : { fileName: file.name, progress: pct, mode: 'replace' },
          ),
      });
      await loadDocuments();
      showToast('Document replaced.', 'success');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to replace document.');
    } finally {
      setUploadingState(null);
    }
  };

  const handlePreviewDocument = async (doc: EmployeeDocument) => {
    if (!user?.id) return;
    setUploadError(null);
    try {
      closePreview();
      const handle = await employeeProfileService.getDocumentAccessUrl({
        actorId: user.id,
        documentId: doc.id,
        mode: 'preview',
      });
      const nextPreview: PreviewModalState = {
        title: EMPLOYEE_DOCUMENT_TYPE_LABELS[doc.document_type] || 'Document',
        fileName: handle.fileName,
        url: handle.url,
        mimeType: handle.mimeType,
        revoke: handle.revoke,
        onDownload: () => void handleDownloadDocument(doc),
      };
      previewRef.current = nextPreview;
      setPreview(nextPreview);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to preview document.');
    }
  };

  const handleDownloadDocument = async (doc: EmployeeDocument) => {
    if (!user?.id) return;
    setUploadError(null);
    try {
      const handle = await employeeProfileService.getDocumentAccessUrl({
        actorId: user.id,
        documentId: doc.id,
        mode: 'download',
      });
      triggerBrowserDownload(handle.url, handle.fileName, handle.revoke);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to download document.');
    }
  };

  const handlePreviewContract = async (item: EmployeeContract) => {
    if (!user?.id) return;
    setContractError(null);
    try {
      closePreview();
      const handle = await employeeProfileService.getContractAccessUrl({
        actorId: user.id,
        contractId: item.id,
        mode: 'preview',
      });
      const nextPreview: PreviewModalState = {
        title: item.title,
        fileName: handle.fileName,
        url: handle.url,
        mimeType: handle.mimeType,
        revoke: handle.revoke,
        onDownload: () => void handleDownloadContract(item),
      };
      previewRef.current = nextPreview;
      setPreview(nextPreview);
    } catch (err) {
      setContractError(err instanceof Error ? err.message : 'Unable to view contract.');
    }
  };

  const handleDownloadContract = async (item: EmployeeContract) => {
    if (!user?.id) return;
    setContractError(null);
    try {
      const handle = await employeeProfileService.getContractAccessUrl({
        actorId: user.id,
        contractId: item.id,
        mode: 'download',
      });
      triggerBrowserDownload(handle.url, handle.fileName, handle.revoke);
    } catch (err) {
      setContractError(err instanceof Error ? err.message : 'Unable to download contract.');
    }
  };

  const hasAnyDocStatus = useMemo(
    () => documents.some((doc) => Boolean(doc.status)),
    [documents],
  );

  if (!profile) {
    return (
      <div className="crm-page">
        <div className="crm-card p-6 text-xs text-slate-500">Loading profile...</div>
      </div>
    );
  }

  return (
    <div className="crm-page space-y-5">
      {/* Navigation Tabs */}
      <div className="border-b border-slate-200 overflow-x-auto">
        <div role="tablist" aria-label="Employee profile sections" className="flex items-center gap-6 min-w-max">
          {TABS.map((tab) => {
            const isSelected = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                id={`tab-${tab.key}`}
                role="tab"
                type="button"
                aria-selected={isSelected}
                aria-controls={`panel-${tab.key}`}
                onClick={() => setActiveTab(tab.key)}
                className={`border-b-2 py-2.5 text-xs transition-colors whitespace-nowrap ${
                  isSelected
                    ? 'border-blue-600 font-semibold text-blue-600'
                    : 'border-transparent font-medium text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 1. PROFILE TAB */}
      {activeTab === 'profile' && (
        <section
          id="panel-profile"
          role="tabpanel"
          aria-labelledby="tab-profile"
          className="crm-card p-6 space-y-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-100">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-xs font-bold text-white">
                {getInitials(displayName)}
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900 truncate">{displayName}</h2>
                <p className="text-xs text-slate-500 truncate">{profile.email}</p>
              </div>
            </div>
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 capitalize">
              {profile.status}
            </span>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <div>
              <dt className="text-[11px] font-medium text-slate-500">Department</dt>
              <dd className="mt-1 font-semibold text-slate-900">{departmentDisplayName(deptCode)}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-slate-500">Job Title</dt>
              <dd className="mt-1 font-semibold text-slate-900">{profile.job_title || '—'}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-slate-500">Phone</dt>
              <dd className="mt-1 font-semibold text-slate-900">{profile.phone || '—'}</dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium text-slate-500">Joined</dt>
              <dd className="mt-1 font-semibold text-slate-900">
                {profile.joined_on ? formatShortDate(profile.joined_on) : '—'}
              </dd>
            </div>
          </dl>

          <div className="pt-5 border-t border-slate-100">
            <div className="text-xs font-semibold text-slate-700 mb-2">
              Granted Permissions ({grantedPermissions.length})
            </div>
            <div className="flex flex-wrap gap-1.5">
              {grantedPermissions.map((code) => (
                <span
                  key={code}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700"
                >
                  {code}
                </span>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* 2. DOCUMENTS TAB */}
      {activeTab === 'documents' && (
        <section
          id="panel-documents"
          role="tabpanel"
          aria-labelledby="tab-documents"
          className="space-y-4"
        >
          <div className="crm-card p-5 space-y-4">
            <form
              onSubmit={handleUploadSubmit}
              className="flex flex-col sm:flex-row sm:items-end gap-3"
            >
              <div className="sm:w-52">
                <label
                  htmlFor="employee-doc-type"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  Document Type
                </label>
                <select
                  id="employee-doc-type"
                  value={selectedDocType}
                  onChange={(e) => setSelectedDocType(e.target.value as EmployeeDocumentType)}
                  disabled={Boolean(uploadingState)}
                  className="crm-select w-full"
                >
                  {DOCUMENT_TYPE_OPTIONS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex-1 min-w-0">
                <label
                  htmlFor="employee-doc-file"
                  className="block text-[11px] font-medium text-slate-600 mb-1"
                >
                  File (PDF, JPG or PNG · max 5 MB)
                </label>
                <input
                  ref={uploadInputRef}
                  id="employee-doc-file"
                  type="file"
                  accept={DOCUMENT_ACCEPT}
                  disabled={Boolean(uploadingState)}
                  onChange={(e) => {
                    setUploadError(null);
                    setSelectedUploadFile(e.target.files?.[0] || null);
                  }}
                  className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border file:border-slate-200 file:bg-slate-50 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-100"
                />
              </div>

              <button
                type="submit"
                disabled={Boolean(uploadingState)}
                className="crm-btn-primary sm:self-end"
              >
                {uploadingState?.mode === 'upload' ? 'Uploading...' : 'Upload'}
              </button>
            </form>

            {/* Hidden input for replacing an existing document */}
            <input
              ref={replaceInputRef}
              type="file"
              accept={DOCUMENT_ACCEPT}
              onChange={handleReplaceFileChange}
              className="sr-only"
              aria-label="Replace document file"
              data-testid="replace-document-input"
            />

            {uploadingState && (
              <div className="space-y-1.5" aria-live="polite">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span className="truncate pr-2">
                    {uploadingState.mode === 'replace' ? 'Replacing' : 'Uploading'}{' '}
                    {uploadingState.fileName}
                  </span>
                  <span className="tabular-nums font-medium">{uploadingState.progress}%</span>
                </div>
                <div
                  role="progressbar"
                  aria-label="Document upload progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={uploadingState.progress}
                  className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
                >
                  <div
                    className="h-full rounded-full bg-blue-600 transition-all duration-150"
                    style={{ width: `${uploadingState.progress}%` }}
                  />
                </div>
              </div>
            )}

            {uploadError && (
              <div
                role="alert"
                className="flex items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
              >
                <span>{uploadError}</span>
                <button
                  type="button"
                  onClick={() => setUploadError(null)}
                  className="font-semibold text-rose-700 hover:underline shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}
          </div>

          <div className="crm-card overflow-hidden">
            {docsLoading ? (
              <div className="p-6 text-xs text-slate-500">Loading documents...</div>
            ) : docsError ? (
              <div className="p-6 flex items-center justify-between gap-4 text-xs text-rose-700">
                <span>{docsError}</span>
                <button type="button" onClick={() => void loadDocuments()} className="crm-btn-secondary">
                  Retry
                </button>
              </div>
            ) : documents.length === 0 ? (
              <div className="p-6 text-xs text-slate-500">No documents uploaded yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                      <th className="px-5 py-3">Type</th>
                      <th className="px-4 py-3">File Name</th>
                      <th className="px-4 py-3">Uploaded</th>
                      {hasAnyDocStatus && <th className="px-4 py-3">Status</th>}
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {documents.map((doc) => {
                      const badge = docStatusBadge(doc.status);
                      return (
                        <tr key={doc.id}>
                          <td className="px-5 py-3 font-semibold text-slate-900 whitespace-nowrap">
                            {EMPLOYEE_DOCUMENT_TYPE_LABELS[doc.document_type] || doc.document_type}
                          </td>
                          <td className="px-4 py-3 text-slate-700">
                            <span className="font-medium text-slate-900">{doc.file_name}</span>
                            <span className="ml-2 text-[11px] text-slate-400 tabular-nums">
                              {formatFileSize(doc.file_size_bytes)}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-600 tabular-nums whitespace-nowrap">
                            {formatShortDate(doc.uploaded_at)}
                          </td>
                          {hasAnyDocStatus && (
                            <td className="px-4 py-3 whitespace-nowrap">
                              {badge ? (
                                <span
                                  className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}
                                >
                                  {badge.label}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          )}
                          <td className="px-5 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handlePreviewDocument(doc)}
                                className="crm-btn-secondary h-7 px-2.5 text-[11px]"
                              >
                                Preview
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDownloadDocument(doc)}
                                className="crm-btn-secondary h-7 px-2.5 text-[11px]"
                              >
                                Download
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(uploadingState)}
                                onClick={() => handleStartReplace(doc.id)}
                                className="crm-btn-secondary h-7 px-2.5 text-[11px]"
                              >
                                Replace
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {/* 3. CONTRACT TAB (READ-ONLY FOR EMPLOYEES) */}
      {activeTab === 'contract' && (
        <section
          id="panel-contract"
          role="tabpanel"
          aria-labelledby="tab-contract"
          className="crm-card p-6"
        >
          {contractLoading ? (
            <div className="text-xs text-slate-500">Loading contract...</div>
          ) : contractError ? (
            <div className="flex items-center justify-between gap-4 text-xs text-rose-700">
              <span>{contractError}</span>
              <button type="button" onClick={() => void loadContract()} className="crm-btn-secondary">
                Retry
              </button>
            </div>
          ) : !contract ? (
            <div className="text-xs text-slate-500">No employment contract is available yet.</div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 truncate">{contract.title}</h3>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                    Read-only
                  </span>
                </div>
                <p className="text-xs text-slate-600 truncate">
                  {contract.file_name} · {formatFileSize(contract.file_size_bytes)} · Added{' '}
                  {formatShortDate(contract.created_at)}
                  {contract.effective_from ? ` · Effective ${formatShortDate(contract.effective_from)}` : ''}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handlePreviewContract(contract)}
                  className="crm-btn-secondary"
                >
                  View
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadContract(contract)}
                  className="crm-btn-primary"
                >
                  Download
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* 4. WORK SUMMARY TAB */}
      {activeTab === 'work-summary' && (
        <section
          id="panel-work-summary"
          role="tabpanel"
          aria-labelledby="tab-work-summary"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900">
              {formatMonthHeading(selectedMonth)}
            </h2>
            <div className="flex items-center gap-2">
              <label htmlFor="work-summary-month" className="text-xs font-medium text-slate-600">
                Month
              </label>
              <input
                id="work-summary-month"
                type="month"
                value={selectedMonth}
                onChange={(e) => {
                  if (e.target.value) setSelectedMonth(e.target.value);
                }}
                className="crm-input"
              />
            </div>
          </div>

          {workLoading ? (
            <div className="crm-card p-6 text-xs text-slate-500">Loading work summary...</div>
          ) : workError ? (
            <div className="crm-card p-6 flex items-center justify-between gap-4 text-xs text-rose-700">
              <span>{workError}</span>
              <button
                type="button"
                onClick={() => void loadWorkSummary()}
                className="crm-btn-secondary"
              >
                Retry
              </button>
            </div>
          ) : workSummary ? (
            <>
              {/* Working Days & Leave Overview */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="crm-card p-4">
                  <div className="crm-kpi-label">Days Worked</div>
                  <div className="mt-2 crm-kpi-value">{workSummary.workingDays.daysWorked}</div>
                  <div className="mt-1 text-xs text-slate-500">
                    {workSummary.workingDays.daysWorked === 0
                      ? 'No daily work logs recorded for this month'
                      : `Out of ${workSummary.workingDays.scheduledWorkingDays} scheduled working days`}
                  </div>
                </div>

                <div className="crm-card p-4">
                  <div className="crm-kpi-label">Leave Taken ({workSummary.leave.year})</div>
                  <div className="mt-2 crm-kpi-value">{workSummary.leave.leaveTakenDays}</div>
                  <div className="mt-1 text-xs text-slate-500">
                    {workSummary.leave.leaveTakenDays === 1 ? 'Day approved' : 'Days approved'}
                  </div>
                </div>

                <div className="crm-card p-4">
                  <div className="crm-kpi-label">Leave Remaining ({workSummary.leave.year})</div>
                  <div className="mt-2 crm-kpi-value">
                    {workSummary.leave.leaveRemainingDays !== null
                      ? workSummary.leave.leaveRemainingDays
                      : '—'}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {workSummary.leave.hasBalanceAllocation
                      ? 'Days available across allotted balances'
                      : 'No leave balance allotted yet'}
                  </div>
                </div>
              </div>

              {/* Assigned KPIs */}
              <div className="crm-card overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-100">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                    KPIs
                  </h3>
                </div>
                {workSummary.kpis.length === 0 ? (
                  <div className="p-5 text-xs text-slate-500">
                    No KPIs assigned for this month.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                          <th className="px-5 py-2.5">KPI</th>
                          <th className="px-4 py-2.5">Target</th>
                          <th className="px-4 py-2.5">Current Progress</th>
                          <th className="px-5 py-2.5">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {workSummary.kpis.map((kpi) => {
                          const badge = kpiStatusBadge(kpi.status);
                          return (
                            <tr key={kpi.id}>
                              <td className="px-5 py-3 font-semibold text-slate-900">{kpi.label}</td>
                              <td className="px-4 py-3 tabular-nums text-slate-700">
                                {kpi.formattedTarget}
                              </td>
                              <td className="px-4 py-3 tabular-nums text-slate-700">
                                {kpi.formattedProgress ?? '—'}
                              </td>
                              <td className="px-5 py-3">
                                {badge ? (
                                  <span
                                    className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}
                                  >
                                    {badge.label}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Leave Dates */}
              <div className="crm-card overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-100">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                    Leave Dates
                  </h3>
                </div>
                {workSummary.leave.requests.length === 0 ? (
                  <div className="p-5 text-xs text-slate-500">No leave dates recorded.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                          <th className="px-5 py-2.5">Dates</th>
                          <th className="px-4 py-2.5">Type</th>
                          <th className="px-4 py-2.5">Days</th>
                          <th className="px-5 py-2.5">Approval Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {workSummary.leave.requests.map((item) => {
                          const badge = leaveStatusBadge(item.status);
                          const dateLabel =
                            item.startDate === item.endDate
                              ? formatShortDate(item.startDate)
                              : `${formatShortDate(item.startDate)} – ${formatShortDate(item.endDate)}`;
                          return (
                            <tr key={item.id}>
                              <td className="px-5 py-3 font-medium text-slate-900 tabular-nums whitespace-nowrap">
                                {dateLabel}
                              </td>
                              <td className="px-4 py-3 text-slate-700">{item.leaveTypeName}</td>
                              <td className="px-4 py-3 tabular-nums text-slate-600">{item.days}</td>
                              <td className="px-5 py-3 whitespace-nowrap">
                                <span
                                  className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.className}`}
                                >
                                  {badge.label}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          ) : null}
        </section>
      )}

      {/* Private File Preview Dialog */}
      {preview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${preview.fileName}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={closePreview}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 truncate">{preview.title}</div>
                <div className="text-[11px] text-slate-500 truncate">{preview.fileName}</div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button type="button" onClick={preview.onDownload} className="crm-btn-secondary h-8">
                  Download
                </button>
                <button type="button" onClick={closePreview} className="crm-btn-secondary h-8">
                  Close
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-slate-50 p-4">
              {preview.mimeType === 'application/pdf' ? (
                <iframe
                  src={preview.url}
                  title={preview.fileName}
                  className="h-[68vh] w-full rounded-lg border border-slate-200 bg-white"
                />
              ) : (
                <img
                  src={preview.url}
                  alt={preview.fileName}
                  className="mx-auto max-h-[68vh] rounded-lg object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default MyProfilePage;
