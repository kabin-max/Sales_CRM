import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  MagnifyingGlass,
  Eye,
  CheckCircle,
  EnvelopeSimple,
  Trash,
  FileText,
  X,
} from '@phosphor-icons/react';
import { cmsService } from '../../lib/cmsService';
import { useToast } from '../../context/ToastContext';
import { ConfirmModal } from '../common/ConfirmModal';
import { AgreementPreviewModal } from './AgreementPreviewModal';
import type { CmsPartnerKyc, CmsPartnerProfile } from '../../types/cms';

interface UnifiedAgreement {
  id: string;
  rawId: string;
  isMasterAgreement: boolean;
  partnerId: string;
  companyName: string;
  email: string;
  title: string;
  templateType: string;
  tenure: string;
  discountRate: number;
  status: string;
  fileUrl?: string;
  createdAt: string;
  kycData: CmsPartnerKyc;
  profileData: CmsPartnerProfile;
}

interface PartnerAgreementsTabProps {
  onBadgeUpdate?: () => void;
}

export const PartnerAgreementsTab: React.FC<PartnerAgreementsTabProps> = ({ onBadgeUpdate }) => {
  const { showToast } = useToast();
  const [agreements, setAgreements] = useState<UnifiedAgreement[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedAgreement, setSelectedAgreement] = useState<UnifiedAgreement | null>(null);
  const [updating, setUpdating] = useState(false);

  const [reviewAgreement, setReviewAgreement] = useState<UnifiedAgreement | null>(null);
  const [incorrectItems, setIncorrectItems] = useState({
    pan_vat: false,
    logo: false,
    signature: false,
    registration: false,
  });
  const [reviewNotes, setReviewNotes] = useState('');
  const [hideMsaTarget, setHideMsaTarget] = useState<UnifiedAgreement | null>(null);

  const [viewedIds, setViewedIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('admin_viewed_agreements') || '[]');
    } catch {
      return [];
    }
  });

  const markAsViewed = useCallback(
    (agreement: UnifiedAgreement) => {
      const idToMark = agreement.rawId || agreement.id;
      setViewedIds((prev) => {
        if (prev.includes(idToMark)) return prev;
        const updated = [...prev, idToMark];
        localStorage.setItem('admin_viewed_agreements', JSON.stringify(updated));
        return updated;
      });
      onBadgeUpdate?.();
    },
    [onBadgeUpdate]
  );

  const markAllAsViewed = () => {
    const allIds = agreements.map((a) => a.rawId || a.id);
    const updated = Array.from(new Set([...viewedIds, ...allIds]));
    setViewedIds(updated);
    localStorage.setItem('admin_viewed_agreements', JSON.stringify(updated));
    onBadgeUpdate?.();
    showToast('All agreements marked as reviewed', 'success');
  };

  const fetchAgreements = useCallback(async () => {
    try {
      setLoading(true);
      const profiles = await cmsService.listPartnerProfiles();
      const combined: UnifiedAgreement[] = [];

      profiles.forEach((profile) => {
        const kyc: CmsPartnerKyc = Array.isArray(profile.partner_kyc)
          ? profile.partner_kyc[0] || ({} as CmsPartnerKyc)
          : profile.partner_kyc || ({} as CmsPartnerKyc);

        const isKhalti =
          profile.email?.toLowerCase().includes('khalti') ||
          profile.company_name?.toLowerCase().includes('khalti');

        if (
          !isKhalti &&
          profile.agreement_status !== 'hidden' &&
          profile.agreement_status !== 'disabled'
        ) {
          combined.push({
            id: `ONB-${profile.id.substring(0, 6).toUpperCase()}`,
            rawId: profile.id,
            isMasterAgreement: true,
            partnerId: profile.id,
            companyName: profile.company_name || kyc.company_name || 'Unnamed Partner',
            email: profile.email,
            title: 'Master Service Agreement (Onboarding)',
            templateType: 'AWS Onboarding MSA',
            tenure: '1 Year',
            discountRate: profile.partner_discount_rate || 0,
            status: profile.agreement_status || 'draft',
            createdAt: profile.created_at,
            kycData: kyc,
            profileData: profile,
          });
        }

        (profile.partner_contracts || []).forEach((contract) => {
          const docUrl = contract.document_url || contract.contract_url || contract.file_url;
          combined.push({
            id: `CNT-${contract.id.substring(0, 6).toUpperCase()}`,
            rawId: contract.id,
            isMasterAgreement: false,
            partnerId: profile.id,
            companyName: profile.company_name || kyc.company_name || 'Unnamed Partner',
            email: profile.email,
            title: contract.title || 'Signed Physical Agreement',
            templateType:
              contract.template_type === 'signed_physical' ? 'Signed Physical PDF' : 'Custom Contract',
            tenure: '1 Year',
            discountRate: profile.partner_discount_rate || 0,
            status: contract.status || 'active',
            fileUrl: docUrl,
            createdAt: contract.created_at,
            kycData: kyc,
            profileData: profile,
          });
        });
      });

      setAgreements(combined);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error loading partner agreements';
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    fetchAgreements();
    const handleRefresh = () => fetchAgreements();
    window.addEventListener('cms-data-updated', handleRefresh);
    return () => window.removeEventListener('cms-data-updated', handleRefresh);
  }, [fetchAgreements]);

  const handleApprove = async (agreement: UnifiedAgreement) => {
    try {
      setUpdating(true);
      markAsViewed(agreement);
      await cmsService.approvePartnerAgreement(
        agreement.profileData,
        agreement.discountRate
      );
      showToast(`Master Agreement approved for ${agreement.companyName}!`, 'success');
      fetchAgreements();
      onBadgeUpdate?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error approving agreement';
      showToast(msg, 'error');
    } finally {
      setUpdating(false);
    }
  };

  const handleConfirmHideMsa = async () => {
    if (!hideMsaTarget) return;
    try {
      setUpdating(true);
      await cmsService.hidePartnerMsa(hideMsaTarget.partnerId);
      showToast(`Onboarding MSA hidden for ${hideMsaTarget.companyName}`, 'info');
      setHideMsaTarget(null);
      fetchAgreements();
      onBadgeUpdate?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error hiding MSA';
      showToast(msg, 'error');
    } finally {
      setUpdating(false);
    }
  };

  const handleSendReviewRequest = async () => {
    if (!reviewAgreement) return;
    const selectedItems: string[] = [];
    if (incorrectItems.pan_vat) selectedItems.push('PAN / VAT Number');
    if (incorrectItems.logo) selectedItems.push('Company Logo');
    if (incorrectItems.signature) selectedItems.push('Digital Signature');
    if (incorrectItems.registration) selectedItems.push('Company Registration Certificate');

    if (selectedItems.length === 0 && !reviewNotes.trim()) {
      showToast('Select at least one incorrect item or enter review comments.', 'info');
      return;
    }

    try {
      setUpdating(true);
      await cmsService.sendPartnerKycReview({
        partnerId: reviewAgreement.partnerId,
        email: reviewAgreement.email,
        companyName: reviewAgreement.companyName,
        incorrectItems: selectedItems,
        notes: reviewNotes,
      });
      showToast(`KYC review request sent for ${reviewAgreement.companyName}`, 'success');
      setReviewAgreement(null);
      setReviewNotes('');
      setIncorrectItems({ pan_vat: false, logo: false, signature: false, registration: false });
      fetchAgreements();
      onBadgeUpdate?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error sending review request';
      showToast(msg, 'error');
    } finally {
      setUpdating(false);
    }
  };

  const isAgreementUnviewed = (agreement: UnifiedAgreement) => {
    const id = agreement.rawId || agreement.id;
    const isPending = ['pending_approval', 'pending_signature', 'draft'].includes(agreement.status);
    return isPending && !viewedIds.includes(id);
  };

  const filteredAgreements = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return agreements.filter((item) => {
      const matchesSearch =
        !q ||
        item.companyName.toLowerCase().includes(q) ||
        item.email.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q);
      if (!matchesSearch) return false;
      if (statusFilter === 'all') return true;
      if (statusFilter === 'pending_approval') {
        return ['pending_approval', 'pending_signature', 'under_review'].includes(item.status);
      }
      if (statusFilter === 'approved') {
        return item.status === 'approved' || item.status === 'active';
      }
      return item.status === statusFilter;
    });
  }, [agreements, searchTerm, statusFilter]);

  const unviewedCount = agreements.filter(isAgreementUnviewed).length;

  const getStatusClass = (status: string) => {
    if (status === 'approved' || status === 'active') return 'crm-badge-emerald';
    if (['pending_approval', 'pending_signature', 'under_review'].includes(status)) {
      return 'crm-badge-amber';
    }
    if (status === 'rejected') return 'crm-badge-rose';
    return 'crm-badge-neutral';
  };

  return (
    <div className="crm-card overflow-hidden">
      <div className="crm-toolbar">
        <div className="relative">
          <MagnifyingGlass
            weight="bold"
            size={14}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search company, title, or ID..."
            className="crm-input pl-8 w-64"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { key: 'all', label: 'All' },
            { key: 'pending_approval', label: 'Pending Approval' },
            { key: 'approved', label: 'Approved & Active' },
            { key: 'rejected', label: 'Rejected' },
            { key: 'draft', label: 'Draft' },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={
                statusFilter === tab.key
                  ? 'crm-btn-primary h-7 px-2.5 text-[11px]'
                  : 'crm-btn-secondary h-7 px-2.5 text-[11px]'
              }
            >
              {tab.label}
            </button>
          ))}

          {unviewedCount > 0 && (
            <button
              type="button"
              onClick={markAllAsViewed}
              className="crm-btn-secondary h-7 px-2.5 text-[11px] border-blue-200 text-blue-700"
            >
              Mark All Read
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="p-4 space-y-2.5">
          <div className="h-10 crm-skeleton" />
          <div className="h-10 crm-skeleton" />
        </div>
      ) : filteredAgreements.length === 0 ? (
        <div className="crm-empty">
          <FileText size={32} className="text-slate-300 mb-2" />
          <p className="text-xs font-semibold text-slate-700">No partner agreements found</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="crm-table">
            <thead>
              <tr>
                <th>Agreement</th>
                <th>Partner / Company</th>
                <th>Template / Tenure</th>
                <th>Discount</th>
                <th>Status</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredAgreements.map((agreement) => {
                const unviewed = isAgreementUnviewed(agreement);
                return (
                  <tr
                    key={`${agreement.id}-${agreement.title}`}
                    className={unviewed ? 'bg-blue-50/40' : ''}
                  >
                    <td>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-[11px] font-semibold text-slate-800 bg-slate-100 px-1.5 py-0.5 rounded">
                          {agreement.id}
                        </span>
                        {agreement.isMasterAgreement && (
                          <span className="crm-badge crm-badge-blue">Primary MSA</span>
                        )}
                        {unviewed && <span className="crm-badge crm-badge-rose">NEW</span>}
                      </div>
                      <div className="font-semibold text-slate-900 mt-1">{agreement.title}</div>
                    </td>
                    <td>
                      <div className="font-semibold text-slate-900">{agreement.companyName}</div>
                      <div className="text-[11px] text-slate-500">{agreement.email}</div>
                    </td>
                    <td>
                      <div className="font-medium text-slate-800">{agreement.templateType}</div>
                      <div className="text-[11px] text-slate-500">Tenure: {agreement.tenure}</div>
                    </td>
                    <td className="font-mono text-xs font-semibold text-slate-700">
                      {agreement.discountRate}% OFF
                    </td>
                    <td>
                      <span className={`crm-badge capitalize ${getStatusClass(agreement.status)}`}>
                        {agreement.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            markAsViewed(agreement);
                            if (agreement.fileUrl) {
                              cmsService.openPartnerDocument(agreement.fileUrl);
                            } else {
                              setSelectedAgreement(agreement);
                            }
                          }}
                          className="crm-btn-secondary h-7 px-2.5 text-[11px]"
                        >
                          <Eye weight="bold" size={13} />
                          <span>{agreement.fileUrl ? 'View PDF' : 'View'}</span>
                        </button>

                        {agreement.status !== 'approved' && agreement.status !== 'active' && (
                          <>
                            <button
                              type="button"
                              disabled={updating}
                              onClick={() => handleApprove(agreement)}
                              className="crm-btn-primary h-7 px-2.5 text-[11px]"
                            >
                              <CheckCircle weight="bold" size={13} />
                              <span>Approve</span>
                            </button>
                            <button
                              type="button"
                              disabled={updating}
                              onClick={() => setReviewAgreement(agreement)}
                              className="crm-btn-secondary h-7 px-2.5 text-[11px] border-amber-300 text-amber-800"
                            >
                              <EnvelopeSimple weight="bold" size={13} />
                              <span>Review</span>
                            </button>
                          </>
                        )}

                        {agreement.isMasterAgreement && (
                          <button
                            type="button"
                            disabled={updating}
                            onClick={() => setHideMsaTarget(agreement)}
                            title="Hide Onboarding MSA"
                            className="crm-icon-btn h-7 w-7 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {selectedAgreement && (
        <AgreementPreviewModal
          application={{
            company_name: selectedAgreement.companyName,
            email: selectedAgreement.email,
            company_address:
              selectedAgreement.kycData?.company_address ||
              selectedAgreement.profileData?.company_address ||
              '',
            phone_number: selectedAgreement.kycData?.phone_number || '',
            pan_number: selectedAgreement.kycData?.pan_number || '',
            vat_number: selectedAgreement.kycData?.vat_number || '',
            full_name: selectedAgreement.kycData?.full_name || '',
            designation: selectedAgreement.kycData?.designation || '',
            digital_signature_url: selectedAgreement.kycData?.digital_signature_url || '',
            logo_url: selectedAgreement.kycData?.company_logo_url || '',
            partner_discount_rate: selectedAgreement.discountRate || 0,
            created_at: selectedAgreement.createdAt,
            custom_title: selectedAgreement.title,
          }}
          onClose={() => setSelectedAgreement(null)}
        />
      )}

      {reviewAgreement && (
        <div className="crm-modal-backdrop z-[60]" role="dialog" aria-modal="true" aria-label="Request Review">
          <div className="crm-modal max-w-lg">
            <div className="crm-modal-header">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Request KYC &amp; Document Review
                </h3>
                <p className="text-[11px] text-slate-500">
                  {reviewAgreement.companyName} ({reviewAgreement.email})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReviewAgreement(null)}
                className="crm-icon-btn"
              >
                <X weight="bold" size={15} />
              </button>
            </div>
            <div className="crm-modal-body space-y-3">
              {(
                [
                  { key: 'pan_vat', label: 'PAN / VAT Number' },
                  { key: 'logo', label: 'Company Logo' },
                  { key: 'signature', label: 'Digital Signature' },
                  { key: 'registration', label: 'Company Registration Certificate' },
                ] as const
              ).map((item) => (
                <label
                  key={item.key}
                  className="flex items-center gap-2.5 rounded-lg border border-slate-200 p-2.5 text-xs font-medium text-slate-800 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={incorrectItems[item.key]}
                    onChange={(e) =>
                      setIncorrectItems((prev) => ({ ...prev, [item.key]: e.target.checked }))
                    }
                    className="h-4 w-4 rounded border-slate-300 text-amber-600"
                  />
                  <span>{item.label}</span>
                </label>
              ))}
              <div>
                <label className="crm-label" htmlFor="agr-review-notes">Comments</label>
                <textarea
                  id="agr-review-notes"
                  rows={3}
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  className="crm-textarea"
                />
              </div>
            </div>
            <div className="crm-modal-footer">
              <button
                type="button"
                onClick={() => setReviewAgreement(null)}
                className="crm-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={updating}
                onClick={handleSendReviewRequest}
                className="crm-btn-primary"
              >
                {updating ? 'Sending...' : 'Send Review Request'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={Boolean(hideMsaTarget)}
        onClose={() => setHideMsaTarget(null)}
        onConfirm={handleConfirmHideMsa}
        title="Hide Onboarding MSA"
        message={`Hide the Master Service Agreement (Onboarding) for "${hideMsaTarget?.companyName ?? ''}"?`}
        confirmLabel="Hide MSA"
        busy={updating}
      />
    </div>
  );
};
