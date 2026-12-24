import React, { useEffect, useState, useCallback } from 'react';
import { Eye, Trash, X } from '@phosphor-icons/react';
import { cmsService } from '../../lib/cmsService';
import { useToast } from '../../context/ToastContext';
import { ConfirmModal } from '../common/ConfirmModal';
import type { CmsPartnerOnboardingApp, CmsPartnerOnboardingStatus } from '../../types/cms';

function parseStructuredAddress(addressText = '') {
  const nameMatch = addressText.match(/Name:\s*(.*)/);
  const designationMatch = addressText.match(/Designation:\s*(.*)/);
  const serviceMatch = addressText.match(/Service:\s*(.*)/);
  const addressMatch = addressText.match(/Address:\s*([\s\S]*)/);
  return {
    hasStructured: Boolean(nameMatch || designationMatch || serviceMatch),
    contactName: nameMatch ? nameMatch[1].trim() : null,
    designation: designationMatch ? designationMatch[1].trim() : null,
    service: serviceMatch ? serviceMatch[1].trim() : null,
    address: addressMatch ? addressMatch[1].trim() : addressText,
  };
}

export const PartnerInquiriesTab: React.FC = () => {
  const { showToast } = useToast();

  const [applications, setApplications] = useState<CmsPartnerOnboardingApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedApp, setSelectedApp] = useState<CmsPartnerOnboardingApp | null>(null);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CmsPartnerOnboardingApp | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchApplications = useCallback(async () => {
    try {
      setLoading(true);
      const data = await cmsService.listPartnerOnboardingApps();
      setApplications(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error loading partner inquiries';
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    fetchApplications();
    const handleRefresh = () => fetchApplications();
    window.addEventListener('cms-data-updated', handleRefresh);
    return () => window.removeEventListener('cms-data-updated', handleRefresh);
  }, [fetchApplications]);

  const handleUpdateStatus = async (
    app: CmsPartnerOnboardingApp,
    newStatus: CmsPartnerOnboardingStatus
  ) => {
    try {
      setUpdatingStatus(true);
      const res = await cmsService.updatePartnerOnboardingStatus(app, newStatus);
      setApplications((prev) =>
        prev.map((item) => (item.id === app.id ? { ...item, status: newStatus } : item))
      );
      if (selectedApp?.id === app.id) {
        setSelectedApp({ ...selectedApp, status: newStatus });
      }
      showToast(
        newStatus === 'approved'
          ? 'Partner approved and onboarding provisioned!'
          : `Status updated to ${newStatus}`,
        'success'
      );
      if (res.warning) showToast(res.warning, 'info');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error updating status';
      showToast(msg, 'error');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setDeleting(true);
      await cmsService.deletePartnerOnboardingApp(deleteTarget.id);
      setApplications((prev) => prev.filter((a) => a.id !== deleteTarget.id));
      if (selectedApp?.id === deleteTarget.id) setSelectedApp(null);
      showToast('Partner inquiry deleted', 'success');
      setDeleteTarget(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error deleting application';
      showToast(msg, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const getStatusClass = (status?: string) => {
    if (status === 'approved') return 'crm-badge-emerald';
    if (status === 'contacted') return 'crm-badge-blue';
    return 'crm-badge-neutral';
  };

  return (
    <div className="crm-card overflow-hidden">
      <div className="crm-section-header">
        <h3 className="crm-section-title">Partner Applications ({applications.length})</h3>
      </div>

      {loading ? (
        <div className="p-4 space-y-2.5">
          <div className="h-10 crm-skeleton" />
          <div className="h-10 crm-skeleton" />
        </div>
      ) : applications.length === 0 ? (
        <div className="crm-empty">
          <p className="text-xs text-slate-500">No partner applications yet.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="crm-table">
            <thead>
              <tr>
                <th>Company Name</th>
                <th>Email</th>
                <th>Submitted</th>
                <th>Status</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {applications.map((app) => (
                <tr key={app.id}>
                  <td className="font-semibold text-slate-900">{app.companyName}</td>
                  <td>{app.email}</td>
                  <td className="font-mono text-[11px] tabular-nums text-slate-500">
                    {new Date(app.created_at).toLocaleDateString()}
                  </td>
                  <td>
                    <span className={`crm-badge capitalize ${getStatusClass(app.status)}`}>
                      {app.status || 'drafted'}
                    </span>
                  </td>
                  <td className="text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setSelectedApp(app)}
                        title="View Details"
                        className="crm-icon-btn"
                      >
                        <Eye weight="bold" size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(app)}
                        title="Delete Application"
                        className="crm-icon-btn hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash weight="bold" size={16} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selectedApp && (
        <div className="crm-modal-backdrop" role="dialog" aria-modal="true" aria-label="Application Details">
          <div className="crm-modal max-w-2xl">
            <div className="crm-modal-header">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Application Details</h3>
                <p className="text-[11px] text-slate-500">{selectedApp.companyName}</p>
              </div>
              <button type="button" onClick={() => setSelectedApp(null)} className="crm-icon-btn" aria-label="Close">
                <X weight="bold" size={15} />
              </button>
            </div>

            <div className="crm-modal-body space-y-4">
              {(() => {
                const parsed = parseStructuredAddress(selectedApp.address || '');
                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div>
                      <span className="crm-label">Company Name</span>
                      <p className="font-semibold text-slate-900">{selectedApp.companyName}</p>
                    </div>
                    <div>
                      <span className="crm-label">Status</span>
                      <span className={`crm-badge capitalize ${getStatusClass(selectedApp.status)}`}>
                        {selectedApp.status || 'drafted'}
                      </span>
                    </div>
                    <div>
                      <span className="crm-label">Email</span>
                      <p className="text-slate-800">{selectedApp.email}</p>
                    </div>
                    <div>
                      <span className="crm-label">Phone</span>
                      <p className="text-slate-800">{selectedApp.phone || 'N/A'}</p>
                    </div>
                    <div>
                      <span className="crm-label">Website</span>
                      {selectedApp.website ? (
                        <a
                          href={selectedApp.website}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-blue-600 hover:underline"
                        >
                          {selectedApp.website}
                        </a>
                      ) : (
                        <span className="text-slate-500">N/A</span>
                      )}
                    </div>
                    <div>
                      <span className="crm-label">Submitted</span>
                      <p className="text-slate-800">
                        {new Date(selectedApp.created_at).toLocaleString()}
                      </p>
                    </div>

                    {parsed.hasStructured ? (
                      <>
                        {parsed.contactName && (
                          <div>
                            <span className="crm-label">Contact Name</span>
                            <p className="text-slate-800">{parsed.contactName}</p>
                          </div>
                        )}
                        {parsed.designation && (
                          <div>
                            <span className="crm-label">Designation</span>
                            <p className="text-slate-800">{parsed.designation}</p>
                          </div>
                        )}
                        {parsed.service && (
                          <div className="sm:col-span-2">
                            <span className="crm-label">Service Interested In</span>
                            <p className="text-slate-800">{parsed.service}</p>
                          </div>
                        )}
                        <div className="sm:col-span-2">
                          <span className="crm-label">Address</span>
                          <p className="text-slate-800 whitespace-pre-wrap">{parsed.address}</p>
                        </div>
                      </>
                    ) : (
                      <div className="sm:col-span-2">
                        <span className="crm-label">Address / Details</span>
                        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 whitespace-pre-wrap text-slate-700">
                          {selectedApp.address || 'N/A'}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            <div className="crm-modal-footer justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-slate-600">Change Status:</span>
                <select
                  value={selectedApp.status || 'drafted'}
                  disabled={updatingStatus}
                  onChange={(e) =>
                    handleUpdateStatus(
                      selectedApp,
                      e.target.value as CmsPartnerOnboardingStatus
                    )
                  }
                  className="crm-select"
                >
                  <option value="drafted">Drafted</option>
                  <option value="contacted">Contacted</option>
                  <option value="approved">Approved (Provision Portal)</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => setSelectedApp(null)}
                className="crm-btn-secondary"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="Delete Partner Inquiry"
        message={`This will permanently remove the partner application for "${deleteTarget?.companyName ?? ''}".`}
        confirmLabel="Delete"
        busy={deleting}
      />
    </div>
  );
};
