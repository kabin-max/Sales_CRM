import React, { useEffect, useState, useCallback } from 'react';
import { Plus, PencilSimple, Trash, Megaphone, X } from '@phosphor-icons/react';
import { cmsService } from '../../lib/cmsService';
import { useToast } from '../../context/ToastContext';
import { ConfirmModal } from '../common/ConfirmModal';
import type { CmsPartnerAnnouncement } from '../../types/cms';

export const PartnerAnnouncementsTab: React.FC = () => {
  const { showToast } = useToast();
  const [announcements, setAnnouncements] = useState<CmsPartnerAnnouncement[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CmsPartnerAnnouncement | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [formData, setFormData] = useState<{
    id: string | null;
    title: string;
    content: string;
    type: string;
    status: 'active' | 'inactive';
  }>({
    id: null,
    title: '',
    content: '',
    type: 'announcement',
    status: 'active',
  });

  const fetchAnnouncements = useCallback(async () => {
    try {
      setLoading(true);
      const data = await cmsService.listPartnerAnnouncements();
      setAnnouncements(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error loading announcements';
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    fetchAnnouncements();
    const handleRefresh = () => fetchAnnouncements();
    window.addEventListener('cms-data-updated', handleRefresh);
    return () => window.removeEventListener('cms-data-updated', handleRefresh);
  }, [fetchAnnouncements]);

  const handleOpenModal = (item?: CmsPartnerAnnouncement) => {
    if (item) {
      setFormData({
        id: item.id,
        title: item.title,
        content: item.content,
        type: item.type,
        status: item.status,
      });
    } else {
      setFormData({
        id: null,
        title: '',
        content: '',
        type: 'announcement',
        status: 'active',
      });
    }
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim() || !formData.content.trim()) return;
    try {
      setSaving(true);
      await cmsService.savePartnerAnnouncement({
        id: formData.id,
        title: formData.title.trim(),
        content: formData.content.trim(),
        type: formData.type,
        status: formData.status,
      });
      showToast(formData.id ? 'Announcement updated!' : 'Announcement created!', 'success');
      setShowModal(false);
      fetchAnnouncements();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error saving announcement';
      showToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setDeleting(true);
      await cmsService.deletePartnerAnnouncement(deleteTarget.id);
      setAnnouncements((prev) => prev.filter((a) => a.id !== deleteTarget.id));
      showToast('Announcement deleted', 'success');
      setDeleteTarget(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error deleting announcement';
      showToast(msg, 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="crm-card overflow-hidden">
      <div className="crm-section-header">
        <div>
          <h3 className="crm-section-title">Partner Announcements ({announcements.length})</h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Dynamic notices and offers displayed on the Partner Portal dashboard.
          </p>
        </div>
        <button type="button" onClick={() => handleOpenModal()} className="crm-btn-primary h-8">
          <Plus weight="bold" size={14} />
          <span>New Announcement</span>
        </button>
      </div>

      {loading ? (
        <div className="p-4 space-y-2.5">
          <div className="h-10 crm-skeleton" />
          <div className="h-10 crm-skeleton" />
        </div>
      ) : announcements.length === 0 ? (
        <div className="crm-empty">
          <Megaphone size={32} className="text-slate-300 mb-2" />
          <p className="text-xs text-slate-500">No announcements published yet.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="crm-table">
            <thead>
              <tr>
                <th>Title &amp; Message</th>
                <th>Type</th>
                <th>Status</th>
                <th>Date</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {announcements.map((item) => (
                <tr key={item.id}>
                  <td>
                    <div className="font-semibold text-slate-900">{item.title}</div>
                    <div className="text-[11px] text-slate-500 max-w-md truncate">
                      {item.content}
                    </div>
                  </td>
                  <td>
                    <span className="crm-badge crm-badge-blue capitalize">{item.type}</span>
                  </td>
                  <td>
                    <span
                      className={`crm-badge capitalize ${
                        item.status === 'active' ? 'crm-badge-emerald' : 'crm-badge-neutral'
                      }`}
                    >
                      {item.status}
                    </span>
                  </td>
                  <td className="font-mono text-[11px] tabular-nums text-slate-500">
                    {new Date(item.created_at).toLocaleDateString()}
                  </td>
                  <td className="text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleOpenModal(item)}
                        title="Edit Announcement"
                        className="crm-icon-btn"
                      >
                        <PencilSimple weight="bold" size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(item)}
                        title="Delete Announcement"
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

      {showModal && (
        <div className="crm-modal-backdrop" role="dialog" aria-modal="true" aria-label="Announcement form">
          <div className="crm-modal max-w-lg">
            <div className="crm-modal-header">
              <h3 className="text-sm font-semibold text-slate-900">
                {formData.id ? 'Edit Announcement' : 'New Announcement'}
              </h3>
              <button type="button" onClick={() => setShowModal(false)} className="crm-icon-btn" aria-label="Close">
                <X weight="bold" size={15} />
              </button>
            </div>
            <form onSubmit={handleSave}>
              <div className="crm-modal-body space-y-3">
                <div>
                  <label className="crm-label" htmlFor="ann-title">Title *</label>
                  <input
                    id="ann-title"
                    type="text"
                    required
                    value={formData.title}
                    onChange={(e) => setFormData((prev) => ({ ...prev, title: e.target.value }))}
                    placeholder="e.g. Server Maintenance Notice"
                    className="crm-input w-full"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="crm-label" htmlFor="ann-type">Type</label>
                    <select
                      id="ann-type"
                      value={formData.type}
                      onChange={(e) => setFormData((prev) => ({ ...prev, type: e.target.value }))}
                      className="crm-select w-full"
                    >
                      <option value="announcement">Announcement</option>
                      <option value="offer">Promotional Offer</option>
                      <option value="maintenance">Maintenance</option>
                      <option value="update">System Update</option>
                    </select>
                  </div>
                  <div>
                    <label className="crm-label" htmlFor="ann-status">Status</label>
                    <select
                      id="ann-status"
                      value={formData.status}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          status: e.target.value as 'active' | 'inactive',
                        }))
                      }
                      className="crm-select w-full"
                    >
                      <option value="active">Active (Visible)</option>
                      <option value="inactive">Inactive (Hidden)</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="crm-label" htmlFor="ann-content">Content *</label>
                  <textarea
                    id="ann-content"
                    rows={4}
                    required
                    value={formData.content}
                    onChange={(e) => setFormData((prev) => ({ ...prev, content: e.target.value }))}
                    placeholder="Enter announcement details..."
                    className="crm-textarea"
                  />
                </div>
              </div>
              <div className="crm-modal-footer">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="crm-btn-secondary"
                >
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="crm-btn-primary">
                  {saving ? 'Saving...' : 'Save Announcement'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="Delete Announcement"
        message={`Delete announcement "${deleteTarget?.title ?? ''}"?`}
        confirmLabel="Delete"
        busy={deleting}
      />
    </div>
  );
};
