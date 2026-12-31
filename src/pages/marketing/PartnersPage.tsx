import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  Handshake,
  ChatCircleDots,
  Plus,
  PencilSimple,
  Trash,
  UploadSimple,
  Buildings,
  User,
  X,
} from '@phosphor-icons/react';
import { cmsService } from '../../lib/cmsService';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { isEmployeeProfile } from '../../lib/rbac';
import { ConfirmModal } from '../../components/common/ConfirmModal';
import type { CmsPartnerLogo, CmsPartnerReview } from '../../types/cms';
import { usePageLoading, usePageState } from '@/lib/pageMemory';

export const PartnersPage: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();
  const isEmployee = isEmployeeProfile(profile);

  const [partners, setPartners] = usePageState<CmsPartnerLogo[]>('partners:partners', []);
  const [reviews, setReviews] = usePageState<CmsPartnerReview[]>('partners:reviews', []);
  const [loadingPartners, setLoadingPartners] = usePageLoading('partners:partners');
  const [loadingReviews, setLoadingReviews] = usePageLoading('partners:reviews');

  const [showPartnerModal, setShowPartnerModal] = useState(false);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [savingPartner, setSavingPartner] = useState(false);
  const [savingReview, setSavingReview] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingReviewerImage, setUploadingReviewerImage] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    label: string;
    type: 'partner' | 'review';
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [partnerForm, setPartnerForm] = useState<{ id: string | null; name: string; logo_url: string }>({
    id: null,
    name: '',
    logo_url: '',
  });
  const [reviewForm, setReviewForm] = useState<{
    id: string | null;
    company_name: string;
    reviewer_name: string;
    image: string;
    content: string;
  }>({
    id: null,
    company_name: '',
    reviewer_name: '',
    image: '',
    content: '',
  });

  const partnerFileInputRef = useRef<HTMLInputElement>(null);
  const reviewerFileInputRef = useRef<HTMLInputElement>(null);

  const fetchPartners = useCallback(async () => {
    try {
      setLoadingPartners(true);
      const data = await cmsService.listPartnerLogos();
      setPartners(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error loading partners';
      showToast(msg, 'error');
    } finally {
      setLoadingPartners(false);
    }
  }, [showToast]);

  const fetchReviews = useCallback(async () => {
    try {
      setLoadingReviews(true);
      const data = await cmsService.listPartnerReviews();
      setReviews(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error loading reviews';
      showToast(msg, 'error');
    } finally {
      setLoadingReviews(false);
    }
  }, [showToast]);

  useEffect(() => {
    fetchPartners();
    fetchReviews();
    const handleRefresh = () => {
      fetchPartners();
      fetchReviews();
    };
    window.addEventListener('cms-data-updated', handleRefresh);
    return () => window.removeEventListener('cms-data-updated', handleRefresh);
  }, [fetchPartners, fetchReviews]);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setUploadingLogo(true);
      const url = await cmsService.uploadBlogImage(file, 'partner-logos');
      setPartnerForm((prev) => ({ ...prev, logo_url: url }));
      showToast('Logo uploaded successfully', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error uploading logo';
      showToast(msg, 'error');
    } finally {
      setUploadingLogo(false);
      e.target.value = '';
    }
  };

  const handleReviewerImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setUploadingReviewerImage(true);
      const url = await cmsService.uploadBlogImage(file, 'reviewer-images');
      setReviewForm((prev) => ({ ...prev, image: url }));
      showToast('Reviewer image uploaded', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error uploading reviewer image';
      showToast(msg, 'error');
    } finally {
      setUploadingReviewerImage(false);
      e.target.value = '';
    }
  };

  const handleSavePartner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!partnerForm.name.trim()) return;
    try {
      setSavingPartner(true);
      await cmsService.savePartnerLogo({
        id: partnerForm.id,
        name: partnerForm.name.trim(),
        logo_url: partnerForm.logo_url.trim(),
      });
      showToast(`Partner ${partnerForm.id ? 'updated' : 'added'} successfully!`, 'success');
      setShowPartnerModal(false);
      setPartnerForm({ id: null, name: '', logo_url: '' });
      fetchPartners();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error saving partner';
      showToast(msg, 'error');
    } finally {
      setSavingPartner(false);
    }
  };

  const handleSaveReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewForm.company_name.trim() || !reviewForm.reviewer_name.trim() || !reviewForm.content.trim()) {
      return;
    }
    try {
      setSavingReview(true);
      await cmsService.savePartnerReview({
        id: reviewForm.id,
        company_name: reviewForm.company_name.trim(),
        reviewer_name: reviewForm.reviewer_name.trim(),
        image: reviewForm.image.trim(),
        content: reviewForm.content.trim(),
      });
      showToast(`Review ${reviewForm.id ? 'updated' : 'submitted'} successfully!`, 'success');
      setShowReviewModal(false);
      setReviewForm({ id: null, company_name: '', reviewer_name: '', image: '', content: '' });
      fetchReviews();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error saving review';
      showToast(msg, 'error');
    } finally {
      setSavingReview(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      setDeleting(true);
      if (deleteTarget.type === 'partner') {
        await cmsService.deletePartnerLogo(deleteTarget.id);
        fetchPartners();
      } else {
        await cmsService.deletePartnerReview(deleteTarget.id);
        fetchReviews();
      }
      showToast(`${deleteTarget.type === 'partner' ? 'Partner' : 'Review'} deleted`, 'success');
      setDeleteTarget(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error deleting item';
      showToast(msg, 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="crm-page">
      <p className="text-xs text-slate-500">
        Manage partner logos and customer testimonials published on the Digo Solution website.
      </p>

      {/* Active Partners Section */}
      <div className="crm-card overflow-hidden">
        <div className="crm-section-header">
          <div className="flex items-center gap-2">
            <Handshake weight="duotone" size={18} className="text-blue-600" />
            <h3 className="crm-section-title">Active Partners ({partners.length})</h3>
          </div>
          <button
            type="button"
            onClick={() => {
              setPartnerForm({ id: null, name: '', logo_url: '' });
              setShowPartnerModal(true);
            }}
            className="crm-btn-primary h-8"
          >
            <Plus weight="bold" size={14} />
            <span>Add Partner</span>
          </button>
        </div>

        {loadingPartners ? (
          <div className="p-4 space-y-2.5">
            <div className="h-10 crm-skeleton" />
            <div className="h-10 crm-skeleton" />
          </div>
        ) : partners.length === 0 ? (
          <div className="crm-empty">
            <p className="text-xs text-slate-500">No partners found. Add your first partner logo.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Logo</th>
                  <th>Partner Name</th>
                  <th>Added Date</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {partners.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div className="flex h-9 w-16 items-center justify-center rounded-lg border border-slate-200 bg-white p-1">
                        {p.logo_url ? (
                          <img src={p.logo_url} alt={p.name} className="max-h-full max-w-full object-contain" />
                        ) : (
                          <Buildings size={16} className="text-slate-400" />
                        )}
                      </div>
                    </td>
                    <td className="font-semibold text-slate-900">{p.name}</td>
                    <td className="font-mono text-[11px] tabular-nums text-slate-500">
                      {new Date(p.created_at).toLocaleDateString()}
                    </td>
                    <td className="text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setPartnerForm({ id: p.id, name: p.name, logo_url: p.logo_url || '' });
                            setShowPartnerModal(true);
                          }}
                          title="Edit Partner"
                          className="crm-icon-btn"
                        >
                          <PencilSimple weight="bold" size={16} />
                        </button>
                        {!isEmployee && (
                          <button
                            type="button"
                            onClick={() =>
                              setDeleteTarget({ id: p.id, label: p.name, type: 'partner' })
                            }
                            title="Delete Partner"
                            className="crm-icon-btn hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash weight="bold" size={16} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Partner Reviews Section */}
      <div className="crm-card overflow-hidden">
        <div className="crm-section-header">
          <div className="flex items-center gap-2">
            <ChatCircleDots weight="duotone" size={18} className="text-blue-600" />
            <h3 className="crm-section-title">Partner Reviews ({reviews.length})</h3>
          </div>
          <button
            type="button"
            onClick={() => {
              setReviewForm({ id: null, company_name: '', reviewer_name: '', image: '', content: '' });
              setShowReviewModal(true);
            }}
            className="crm-btn-secondary h-8"
          >
            <Plus weight="bold" size={14} />
            <span>Add Review</span>
          </button>
        </div>

        {loadingReviews ? (
          <div className="p-4 space-y-2.5">
            <div className="h-10 crm-skeleton" />
            <div className="h-10 crm-skeleton" />
          </div>
        ) : reviews.length === 0 ? (
          <div className="crm-empty">
            <p className="text-xs text-slate-500">No reviews found. Add the first testimonial.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Reviewer</th>
                  <th>Avatar</th>
                  <th>Testimonial</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {reviews.map((r) => (
                  <tr key={r.id}>
                    <td className="font-semibold text-blue-700">{r.company_name}</td>
                    <td className="font-medium text-slate-900">{r.reviewer_name}</td>
                    <td>
                      <div className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-full border border-slate-200 bg-slate-100">
                        {r.image ? (
                          <img src={r.image} alt={r.reviewer_name} className="h-full w-full object-cover" />
                        ) : (
                          <User size={14} className="text-slate-400" />
                        )}
                      </div>
                    </td>
                    <td className="max-w-md truncate text-slate-600">{r.content}</td>
                    <td className="text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setReviewForm({
                              id: r.id,
                              company_name: r.company_name,
                              reviewer_name: r.reviewer_name,
                              image: r.image || '',
                              content: r.content,
                            });
                            setShowReviewModal(true);
                          }}
                          title="Edit Review"
                          className="crm-icon-btn"
                        >
                          <PencilSimple weight="bold" size={16} />
                        </button>
                        {!isEmployee && (
                          <button
                            type="button"
                            onClick={() =>
                              setDeleteTarget({
                                id: r.id,
                                label: `${r.reviewer_name} (${r.company_name})`,
                                type: 'review',
                              })
                            }
                            title="Delete Review"
                            className="crm-icon-btn hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash weight="bold" size={16} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Partner Modal */}
      {showPartnerModal && (
        <div className="crm-modal-backdrop" role="dialog" aria-modal="true" aria-label="Partner form">
          <div className="crm-modal max-w-md">
            <div className="crm-modal-header">
              <h3 className="text-sm font-semibold text-slate-900">
                {partnerForm.id ? 'Edit Partner' : 'Add Partner'}
              </h3>
              <button type="button" onClick={() => setShowPartnerModal(false)} className="crm-icon-btn" aria-label="Close">
                <X weight="bold" size={15} />
              </button>
            </div>
            <form onSubmit={handleSavePartner}>
              <div className="crm-modal-body space-y-3">
                <div>
                  <label className="crm-label" htmlFor="partner-name">Partner Name *</label>
                  <input
                    id="partner-name"
                    type="text"
                    required
                    value={partnerForm.name}
                    onChange={(e) => setPartnerForm((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="Acme Corp"
                    className="crm-input w-full"
                  />
                </div>
                <div>
                  <label className="crm-label" htmlFor="partner-logo-url">Logo URL or Upload</label>
                  <div className="flex gap-2">
                    <input
                      id="partner-logo-url"
                      type="text"
                      value={partnerForm.logo_url}
                      onChange={(e) =>
                        setPartnerForm((prev) => ({ ...prev, logo_url: e.target.value }))
                      }
                      placeholder="https://..."
                      className="crm-input flex-1"
                    />
                    <input
                      type="file"
                      hidden
                      ref={partnerFileInputRef}
                      onChange={handleLogoUpload}
                      accept="image/*"
                    />
                    <button
                      type="button"
                      disabled={uploadingLogo}
                      onClick={() => partnerFileInputRef.current?.click()}
                      className="crm-btn-secondary shrink-0"
                    >
                      <UploadSimple weight="bold" size={14} />
                      <span>{uploadingLogo ? 'Uploading...' : 'Upload'}</span>
                    </button>
                  </div>
                </div>
              </div>
              <div className="crm-modal-footer">
                <button
                  type="button"
                  onClick={() => setShowPartnerModal(false)}
                  className="crm-btn-secondary"
                >
                  Cancel
                </button>
                <button type="submit" disabled={savingPartner} className="crm-btn-primary">
                  {savingPartner ? 'Saving...' : 'Save Partner'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Review Modal */}
      {showReviewModal && (
        <div className="crm-modal-backdrop" role="dialog" aria-modal="true" aria-label="Review form">
          <div className="crm-modal max-w-lg">
            <div className="crm-modal-header">
              <h3 className="text-sm font-semibold text-slate-900">
                {reviewForm.id ? 'Edit Review' : 'Add Review'}
              </h3>
              <button type="button" onClick={() => setShowReviewModal(false)} className="crm-icon-btn" aria-label="Close">
                <X weight="bold" size={15} />
              </button>
            </div>
            <form onSubmit={handleSaveReview}>
              <div className="crm-modal-body space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="crm-label" htmlFor="rev-company">Company *</label>
                    <input
                      id="rev-company"
                      type="text"
                      required
                      value={reviewForm.company_name}
                      onChange={(e) =>
                        setReviewForm((prev) => ({ ...prev, company_name: e.target.value }))
                      }
                      placeholder="Partner Organization"
                      className="crm-input w-full"
                    />
                  </div>
                  <div>
                    <label className="crm-label" htmlFor="rev-name">Reviewer Name *</label>
                    <input
                      id="rev-name"
                      type="text"
                      required
                      value={reviewForm.reviewer_name}
                      onChange={(e) =>
                        setReviewForm((prev) => ({ ...prev, reviewer_name: e.target.value }))
                      }
                      placeholder="Full Name"
                      className="crm-input w-full"
                    />
                  </div>
                </div>

                <div>
                  <label className="crm-label" htmlFor="rev-img">Reviewer Image URL or Upload</label>
                  <div className="flex gap-2">
                    <input
                      id="rev-img"
                      type="text"
                      value={reviewForm.image}
                      onChange={(e) => setReviewForm((prev) => ({ ...prev, image: e.target.value }))}
                      placeholder="https://..."
                      className="crm-input flex-1"
                    />
                    <input
                      type="file"
                      hidden
                      ref={reviewerFileInputRef}
                      onChange={handleReviewerImageUpload}
                      accept="image/*"
                    />
                    <button
                      type="button"
                      disabled={uploadingReviewerImage}
                      onClick={() => reviewerFileInputRef.current?.click()}
                      className="crm-btn-secondary shrink-0"
                    >
                      <UploadSimple weight="bold" size={14} />
                      <span>{uploadingReviewerImage ? 'Uploading...' : 'Upload'}</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="crm-label" htmlFor="rev-content">Review Content *</label>
                  <textarea
                    id="rev-content"
                    rows={4}
                    required
                    value={reviewForm.content}
                    onChange={(e) => setReviewForm((prev) => ({ ...prev, content: e.target.value }))}
                    placeholder="Share the partner experience..."
                    className="crm-textarea"
                  />
                </div>
              </div>
              <div className="crm-modal-footer">
                <button
                  type="button"
                  onClick={() => setShowReviewModal(false)}
                  className="crm-btn-secondary"
                >
                  Cancel
                </button>
                <button type="submit" disabled={savingReview} className="crm-btn-primary">
                  {savingReview ? 'Saving...' : 'Save Review'}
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
        title={`Delete ${deleteTarget?.type === 'partner' ? 'Partner' : 'Review'}`}
        message={`This will permanently remove "${deleteTarget?.label ?? ''}". This action cannot be undone.`}
        confirmLabel="Delete"
        busy={deleting}
      />
    </div>
  );
};
