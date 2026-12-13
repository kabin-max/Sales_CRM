import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  FilePdf,
  UploadSimple,
  Eye,
  Copy,
  Trash,
  CheckCircle,
  WarningCircle,
  X,
  FileText,
} from '@phosphor-icons/react';
import { cmsService } from '../../lib/cmsService';
import { useToast } from '../../context/ToastContext';
import { ConfirmModal } from '../common/ConfirmModal';
import { AgreementPreviewModal } from './AgreementPreviewModal';
import type { CmsKycDocStatus, CmsPartnerKyc, CmsPartnerProfile } from '../../types/cms';
import { getKathmanduDateString } from '../../lib/formatters';

function getKycObject(partner: CmsPartnerProfile | null): CmsPartnerKyc | null {
  if (!partner?.partner_kyc) return null;
  if (Array.isArray(partner.partner_kyc)) return partner.partner_kyc[0] || null;
  return partner.partner_kyc;
}

function getStatusBadge(status?: string) {
  switch (status) {
    case 'approved':
    case 'verified':
    case 'active':
      return 'crm-badge-emerald';
    case 'pending_approval':
    case 'pending_signature':
    case 'under_review':
      return 'crm-badge-amber';
    case 'rejected':
      return 'crm-badge-rose';
    case 'submitted':
    case 'uploaded':
      return 'crm-badge-blue';
    default:
      return 'crm-badge-neutral';
  }
}

export const PartnerPortalManagementTab: React.FC = () => {
  const { showToast } = useToast();

  const [partners, setPartners] = useState<CmsPartnerProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedPartner, setSelectedPartner] = useState<CmsPartnerProfile | null>(null);
  const [activeTab, setActiveTab] = useState<'kyc' | 'agreement' | 'contracts'>('kyc');
  const [updating, setUpdating] = useState(false);

  const [partnerDiscountRate, setPartnerDiscountRate] = useState<number>(0);
  const [showAgreementPreview, setShowAgreementPreview] = useState(false);

  // Physical Agreement Upload
  const [uploadingAgreement, setUploadingAgreement] = useState(false);
  const [agreementTitle, setAgreementTitle] = useState('Signed Physical Agreement');
  const [agreementStartDate, setAgreementStartDate] = useState(() => getKathmanduDateString());
  const [selectedAgreementFile, setSelectedAgreementFile] = useState<File | null>(null);
  const [deletingContractId, setDeletingContractId] = useState<string | null>(null);
  const [contractToDelete, setContractToDelete] = useState<{ id: string; title: string } | null>(
    null
  );
  const agreementFileInputRef = useRef<HTMLInputElement>(null);

  // KYC Review Modal
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [incorrectItems, setIncorrectItems] = useState({
    pan_vat: false,
    logo: false,
    signature: false,
    registration: false,
  });
  const [reviewNotes, setReviewNotes] = useState('');

  // Delete partner confirmation
  const [showDeletePartner, setShowDeletePartner] = useState(false);

  const fetchPartners = useCallback(async () => {
    try {
      setLoading(true);
      const data = await cmsService.listPartnerProfiles();
      setPartners(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error loading partner profiles';
      showToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    fetchPartners();
    const handleRefresh = () => fetchPartners();
    window.addEventListener('cms-data-updated', handleRefresh);
    return () => window.removeEventListener('cms-data-updated', handleRefresh);
  }, [fetchPartners]);

  const handleOpenPartner = async (partner: CmsPartnerProfile) => {
    setSelectedPartner(partner);
    setPartnerDiscountRate(partner.partner_discount_rate || 0);
    setSelectedAgreementFile(null);
    setAgreementTitle('Signed Physical Agreement');
    setAgreementStartDate(getKathmanduDateString());
    if (agreementFileInputRef.current) agreementFileInputRef.current.value = '';
    setActiveTab('kyc');

    try {
      const contracts = await cmsService.listPartnerContracts(partner.id);
      setSelectedPartner((prev) =>
        prev && prev.id === partner.id ? { ...prev, partner_contracts: contracts } : prev
      );
    } catch {
      // keep existing
    }
  };

  const handleUpdateKycDoc = async (
    docType: 'company_logo' | 'digital_signature',
    status: CmsKycDocStatus
  ) => {
    const kyc = getKycObject(selectedPartner);
    if (!selectedPartner || !kyc) return;
    try {
      setUpdating(true);
      await cmsService.updatePartnerKycDocStatus(selectedPartner.id, kyc.id, docType, status);
      const updatedKyc = { ...kyc, [`${docType}_status`]: status };
      setSelectedPartner({
        ...selectedPartner,
        partner_kyc: Array.isArray(selectedPartner.partner_kyc) ? [updatedKyc] : updatedKyc,
      });
      showToast('Document verification status updated', 'success');
      fetchPartners();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error updating document status';
      showToast(msg, 'error');
    } finally {
      setUpdating(false);
    }
  };

  const handleSaveDiscount = async () => {
    if (!selectedPartner) return;
    try {
      setUpdating(true);
      await cmsService.savePartnerDiscount(selectedPartner.id, partnerDiscountRate);
      setSelectedPartner({ ...selectedPartner, partner_discount_rate: partnerDiscountRate });
      showToast('Partner discount rate updated', 'success');
      fetchPartners();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error saving discount';
      showToast(msg, 'error');
    } finally {
      setUpdating(false);
    }
  };

  const handleApproveAgreement = async () => {
    if (!selectedPartner) return;
    try {
      setUpdating(true);
      const { emailSent } = await cmsService.approvePartnerAgreement(
        selectedPartner,
        partnerDiscountRate
      );
      setSelectedPartner({
        ...selectedPartner,
        agreement_status: 'approved',
        onboarding_status: 'approved',
        partner_discount_rate: partnerDiscountRate,
      });
      showToast(
        emailSent
          ? 'Agreement approved and welcome email sent!'
          : 'Agreement approved!',
        'success'
      );
      fetchPartners();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error approving agreement';
      showToast(msg, 'error');
    } finally {
      setUpdating(false);
    }
  };

  const handleSendReviewRequest = async () => {
    if (!selectedPartner) return;
    const selectedItems: string[] = [];
    if (incorrectItems.pan_vat) selectedItems.push('PAN / VAT Number');
    if (incorrectItems.logo) selectedItems.push('Company Logo');
    if (incorrectItems.signature) selectedItems.push('Digital Signature');
    if (incorrectItems.registration) selectedItems.push('Company Registration Certificate');

    if (selectedItems.length === 0 && !reviewNotes.trim()) {
      showToast('Select at least one incorrect item or enter review notes', 'info');
      return;
    }

    try {
      setUpdating(true);
      const { reasonText } = await cmsService.sendPartnerKycReview({
        partnerId: selectedPartner.id,
        email: selectedPartner.email,
        companyName: selectedPartner.company_name,
        incorrectItems: selectedItems,
        notes: reviewNotes,
      });
      setSelectedPartner({
        ...selectedPartner,
        agreement_status: 'rejected',
        onboarding_status: 'in_progress',
        onboarding_rejection_reason: reasonText,
      });
      setShowReviewModal(false);
      setReviewNotes('');
      setIncorrectItems({ pan_vat: false, logo: false, signature: false, registration: false });
      showToast(`KYC review request recorded for ${selectedPartner.email}`, 'success');
      fetchPartners();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error sending review request';
      showToast(msg, 'error');
    } finally {
      setUpdating(false);
    }
  };

  const handleAgreementFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      showToast('Please select a valid PDF file.', 'error');
      e.target.value = '';
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      showToast('PDF file size must be under 25MB.', 'error');
      e.target.value = '';
      return;
    }
    setSelectedAgreementFile(file);
  };

  const handleUploadSignedAgreement = async () => {
    if (!selectedPartner || !selectedAgreementFile) {
      showToast('Select a signed agreement PDF first', 'info');
      return;
    }
    try {
      setUploadingAgreement(true);
      const newContract = await cmsService.uploadSignedPartnerAgreement({
        partnerId: selectedPartner.id,
        title: agreementTitle,
        startDate: agreementStartDate,
        file: selectedAgreementFile,
      });
      setSelectedPartner({
        ...selectedPartner,
        signed_agreement_url: newContract.document_url || null,
        partner_contracts: [newContract, ...(selectedPartner.partner_contracts || [])],
      });
      setSelectedAgreementFile(null);
      setAgreementTitle('Signed Physical Agreement');
      if (agreementFileInputRef.current) agreementFileInputRef.current.value = '';
      showToast('Signed physical agreement uploaded!', 'success');
      fetchPartners();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error uploading agreement';
      showToast(msg, 'error');
    } finally {
      setUploadingAgreement(false);
    }
  };

  const handleConfirmDeleteContract = async () => {
    if (!selectedPartner || !contractToDelete) return;
    try {
      setDeletingContractId(contractToDelete.id);
      const nextUrl = await cmsService.deletePartnerContract(
        selectedPartner.id,
        contractToDelete.id
      );
      setSelectedPartner({
        ...selectedPartner,
        signed_agreement_url: nextUrl,
        partner_contracts: (selectedPartner.partner_contracts || []).filter(
          (c) => c.id !== contractToDelete.id
        ),
      });
      setContractToDelete(null);
      showToast('Contract deleted', 'success');
      fetchPartners();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error deleting contract';
      showToast(msg, 'error');
    } finally {
      setDeletingContractId(null);
    }
  };

  const handleConfirmDeletePartner = async () => {
    if (!selectedPartner) return;
    try {
      setUpdating(true);
      await cmsService.deletePartnerAccount(selectedPartner.id);
      setShowDeletePartner(false);
      setSelectedPartner(null);
      showToast('Partner account deleted', 'success');
      fetchPartners();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete partner account';
      showToast(msg, 'error');
    } finally {
      setUpdating(false);
    }
  };

  const kycObj = getKycObject(selectedPartner);

  return (
    <div className="crm-card overflow-hidden">
      <div className="crm-section-header">
        <h3 className="crm-section-title">Partner Portal Accounts ({partners.length})</h3>
      </div>

      {loading ? (
        <div className="p-4 space-y-2.5">
          <div className="h-10 crm-skeleton" />
          <div className="h-10 crm-skeleton" />
        </div>
      ) : partners.length === 0 ? (
        <div className="crm-empty">
          <p className="text-xs text-slate-500">No partner portal accounts yet.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="crm-table">
            <thead>
              <tr>
                <th>Company / Partner</th>
                <th>Onboarding Status</th>
                <th>Agreement</th>
                <th>Discount</th>
                <th className="text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {partners.map((partner) => (
                <tr
                  key={partner.id}
                  onClick={() => handleOpenPartner(partner)}
                  className="cursor-pointer"
                >
                  <td>
                    <div className="font-semibold text-slate-900">
                      {partner.company_name || 'Unnamed'}
                    </div>
                    <div className="text-[11px] text-slate-500">{partner.email}</div>
                  </td>
                  <td>
                    <span className={`crm-badge capitalize ${getStatusBadge(partner.onboarding_status)}`}>
                      {(partner.onboarding_status || 'incomplete').replace('_', ' ')}
                    </span>
                  </td>
                  <td>
                    <span className={`crm-badge capitalize ${getStatusBadge(partner.agreement_status)}`}>
                      {(partner.agreement_status || 'draft').replace('_', ' ')}
                    </span>
                  </td>
                  <td className="font-mono text-xs tabular-nums text-slate-700">
                    {partner.partner_discount_rate || 0}%
                  </td>
                  <td className="text-right">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenPartner(partner);
                      }}
                      className="text-xs font-semibold text-blue-600 hover:underline"
                    >
                      Manage
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Partner Manage Modal */}
      {selectedPartner && (
        <div className="crm-modal-backdrop" role="dialog" aria-modal="true" aria-label="Manage Partner">
          <div className="crm-modal max-w-4xl h-[88dvh]">
            <div className="crm-modal-header">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {selectedPartner.company_name}
                </h3>
                <p className="text-[11px] text-slate-500">{selectedPartner.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPartner(null)}
                className="crm-icon-btn"
              >
                <X weight="bold" size={15} />
              </button>
            </div>

            <div className="flex border-b border-slate-200 px-5 bg-slate-50/70">
              {(
                [
                  { key: 'kyc', label: 'KYC Review' },
                  { key: 'agreement', label: 'Onboarding Agreement' },
                  {
                    key: 'contracts',
                    label: `Signed Agreements (${selectedPartner.partner_contracts?.length || 0})`,
                  },
                ] as const
              ).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setActiveTab(t.key)}
                  className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors ${
                    activeTab === t.key
                      ? 'border-blue-600 text-blue-600'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="crm-modal-body space-y-5">
              {activeTab === 'kyc' &&
                (!kycObj ? (
                  <div className="crm-empty border border-dashed border-slate-200 rounded-lg">
                    <p className="text-xs text-slate-500">
                      Partner has not submitted KYC information yet.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                        <span className="crm-label">PAN Number</span>
                        <p className="font-mono text-sm font-semibold text-slate-900">
                          {kycObj.pan_number || 'N/A'}
                        </p>
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                        <span className="crm-label">Company Address</span>
                        <p className="text-xs text-slate-800">{kycObj.company_address || 'N/A'}</p>
                      </div>
                    </div>

                    <div className="space-y-3">
                      {(['company_logo', 'digital_signature'] as const).map((docType) => {
                        const url = kycObj[`${docType}_url`];
                        const status = kycObj[`${docType}_status`] || 'not_uploaded';
                        const label =
                          docType === 'company_logo' ? 'Company Logo' : 'Digital Signature';
                        return (
                          <div
                            key={docType}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-slate-200 p-3.5"
                          >
                            <div>
                              <div className="text-xs font-semibold text-slate-900">{label}</div>
                              <span className={`mt-1 crm-badge capitalize ${getStatusBadge(status)}`}>
                                {status.replace('_', ' ')}
                              </span>
                            </div>

                            <div className="flex-1 sm:max-w-xs">
                              {url ? (
                                <a
                                  href={url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-xs font-medium text-blue-600 hover:underline"
                                >
                                  Open Uploaded Asset
                                </a>
                              ) : (
                                <span className="text-xs italic text-slate-400">Not uploaded</span>
                              )}
                            </div>

                            <select
                              value={status}
                              disabled={!url || updating}
                              onChange={(e) =>
                                handleUpdateKycDoc(docType, e.target.value as CmsKycDocStatus)
                              }
                              className="crm-select"
                            >
                              <option value="not_uploaded" disabled>
                                Not Uploaded
                              </option>
                              <option value="uploaded">Uploaded</option>
                              <option value="under_review">Under Review</option>
                              <option value="verified">Verified</option>
                              <option value="rejected">Rejected</option>
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}

              {activeTab === 'agreement' && (
                <div className="mx-auto max-w-lg rounded-xl border border-slate-200 bg-slate-50/70 p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900">Onboarding MSA</h4>
                      <p className="text-xs text-slate-500">Status &amp; standing discount</p>
                    </div>
                    <span
                      className={`crm-badge capitalize ${getStatusBadge(
                        selectedPartner.agreement_status
                      )}`}
                    >
                      {(selectedPartner.agreement_status || 'draft').replace('_', ' ')}
                    </span>
                  </div>

                  {selectedPartner.onboarding_rejection_reason &&
                    selectedPartner.agreement_status === 'rejected' && (
                      <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                        <strong>Rejection Reason:</strong>{' '}
                        {selectedPartner.onboarding_rejection_reason}
                      </div>
                    )}

                  <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-3">
                    <span className="crm-label">Partner Discount Configuration</span>
                    <div className="flex items-center gap-4 text-xs">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          checked={partnerDiscountRate === 0}
                          onChange={() => setPartnerDiscountRate(0)}
                        />
                        <span>No Discount</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          checked={partnerDiscountRate > 0}
                          onChange={() =>
                            setPartnerDiscountRate(
                              selectedPartner.partner_discount_rate > 0
                                ? selectedPartner.partner_discount_rate
                                : 25
                            )
                          }
                        />
                        <span>Apply Discount (%)</span>
                      </label>
                    </div>
                    {partnerDiscountRate > 0 && (
                      <input
                        type="number"
                        min={0.1}
                        max={100}
                        step={0.1}
                        value={partnerDiscountRate}
                        onChange={(e) => setPartnerDiscountRate(Number(e.target.value))}
                        className="crm-input w-full"
                      />
                    )}
                    <button
                      type="button"
                      disabled={
                        updating || selectedPartner.partner_discount_rate === partnerDiscountRate
                      }
                      onClick={handleSaveDiscount}
                      className="crm-btn-secondary w-full"
                    >
                      Save Discount Configuration
                    </button>
                  </div>

                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAgreementPreview(true)}
                      className="crm-btn-secondary w-full"
                    >
                      <Eye weight="bold" size={14} />
                      <span>Preview Generated Agreement</span>
                    </button>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={updating || selectedPartner.agreement_status === 'approved'}
                        onClick={handleApproveAgreement}
                        className="crm-btn-primary"
                      >
                        <CheckCircle weight="bold" size={14} />
                        <span>Approve Agreement</span>
                      </button>
                      <button
                        type="button"
                        disabled={updating || selectedPartner.agreement_status === 'approved'}
                        onClick={() => setShowReviewModal(true)}
                        className="crm-btn-secondary border-amber-300 text-amber-800 hover:bg-amber-50"
                      >
                        <WarningCircle weight="bold" size={14} />
                        <span>Request Review</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'contracts' && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                    <h4 className="text-xs font-semibold text-slate-900">
                      Upload Executed Physical Agreement (PDF)
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="crm-label" htmlFor="cnt-title">Agreement Title</label>
                        <input
                          id="cnt-title"
                          type="text"
                          value={agreementTitle}
                          onChange={(e) => setAgreementTitle(e.target.value)}
                          className="crm-input w-full"
                        />
                      </div>
                      <div>
                        <label className="crm-label" htmlFor="cnt-date">Signed / Effective Date</label>
                        <input
                          id="cnt-date"
                          type="date"
                          value={agreementStartDate}
                          onChange={(e) => setAgreementStartDate(e.target.value)}
                          className="crm-input w-full"
                        />
                      </div>
                    </div>

                    <div
                      onClick={() => agreementFileInputRef.current?.click()}
                      className="cursor-pointer rounded-lg border-2 border-dashed border-slate-300 bg-white p-4 text-center hover:border-blue-400"
                    >
                      <input
                        ref={agreementFileInputRef}
                        type="file"
                        accept=".pdf,application/pdf"
                        onChange={handleAgreementFileSelect}
                        className="hidden"
                      />
                      {selectedAgreementFile ? (
                        <div className="flex items-center justify-center gap-2 text-xs font-medium text-slate-800">
                          <FilePdf weight="bold" size={18} className="text-rose-600" />
                          <span>{selectedAgreementFile.name}</span>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center gap-1 text-xs text-slate-500">
                          <UploadSimple weight="bold" size={18} className="text-blue-600" />
                          <span>Click to select signed PDF (max 25MB)</span>
                        </div>
                      )}
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={!selectedAgreementFile || uploadingAgreement}
                        onClick={handleUploadSignedAgreement}
                        className="crm-btn-primary"
                      >
                        {uploadingAgreement ? 'Uploading...' : 'Upload & Assign to Partner'}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h4 className="text-xs font-semibold text-slate-700">
                      Executed Agreements on File ({selectedPartner.partner_contracts?.length || 0})
                    </h4>
                    {(selectedPartner.partner_contracts || []).length === 0 ? (
                      <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
                        <FileText size={24} className="mx-auto mb-1 text-slate-300" />
                        No signed physical documents uploaded yet.
                      </div>
                    ) : (
                      (selectedPartner.partner_contracts || []).map((contract) => {
                        const fileUrl =
                          contract.document_url || contract.contract_url || contract.file_url;
                        return (
                          <div
                            key={contract.id}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3"
                          >
                            <div>
                              <div className="text-xs font-semibold text-slate-900">
                                {contract.title}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono">
                                Ref: {contract.id.slice(0, 8).toUpperCase()} · Date:{' '}
                                {contract.start_date || 'N/A'}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {fileUrl && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => cmsService.openPartnerDocument(fileUrl)}
                                    className="crm-btn-secondary h-7 px-2.5 text-[11px]"
                                  >
                                    <Eye weight="bold" size={13} />
                                    <span>View PDF</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      navigator.clipboard.writeText(fileUrl);
                                      showToast('Link copied', 'success');
                                    }}
                                    title="Copy Link"
                                    className="crm-icon-btn h-7 w-7"
                                  >
                                    <Copy size={14} />
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                disabled={deletingContractId === contract.id}
                                onClick={() =>
                                  setContractToDelete({ id: contract.id, title: contract.title })
                                }
                                title="Delete Contract"
                                className="crm-icon-btn h-7 w-7 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash size={14} />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="crm-modal-footer justify-between">
              <button
                type="button"
                disabled={updating}
                onClick={() => setShowDeletePartner(true)}
                className="crm-btn-danger"
              >
                <Trash weight="bold" size={14} />
                <span>Delete Partner Account</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedPartner(null)}
                className="crm-btn-secondary"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {showAgreementPreview && selectedPartner && (
        <AgreementPreviewModal
          application={{
            company_name: selectedPartner.company_name || kycObj?.company_name,
            email: selectedPartner.email,
            company_address:
              kycObj?.company_address || selectedPartner.company_address || '',
            phone_number: kycObj?.phone_number || '',
            pan_number: kycObj?.pan_number || '',
            vat_number: kycObj?.vat_number || '',
            full_name: kycObj?.full_name || '',
            designation: kycObj?.designation || '',
            digital_signature_url: kycObj?.digital_signature_url || '',
            logo_url: kycObj?.company_logo_url || '',
            partner_discount_rate:
              selectedPartner.partner_discount_rate || partnerDiscountRate || 0,
            created_at: selectedPartner.created_at,
          }}
          onClose={() => setShowAgreementPreview(false)}
        />
      )}

      {/* KYC Review Modal */}
      {showReviewModal && selectedPartner && (
        <div className="crm-modal-backdrop z-[60]" role="dialog" aria-modal="true" aria-label="Request KYC Review">
          <div className="crm-modal max-w-lg">
            <div className="crm-modal-header">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Request KYC &amp; Document Review
                </h3>
                <p className="text-[11px] text-slate-500">
                  {selectedPartner.company_name} ({selectedPartner.email})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowReviewModal(false)}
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
                  className="flex items-center gap-2.5 rounded-lg border border-slate-200 p-2.5 text-xs font-medium text-slate-800 cursor-pointer hover:bg-slate-50"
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
                <label className="crm-label" htmlFor="kyc-review-notes">Additional Comments</label>
                <textarea
                  id="kyc-review-notes"
                  rows={3}
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  placeholder="Instructions for the partner..."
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
        isOpen={Boolean(contractToDelete)}
        onClose={() => setContractToDelete(null)}
        onConfirm={handleConfirmDeleteContract}
        title="Delete Contract"
        message={`Remove executed contract "${contractToDelete?.title ?? ''}"?`}
        confirmLabel="Delete Contract"
        busy={Boolean(deletingContractId)}
      />

      <ConfirmModal
        isOpen={showDeletePartner}
        onClose={() => setShowDeletePartner(false)}
        onConfirm={handleConfirmDeletePartner}
        title="Delete Partner Account"
        message={`Permanently delete partner portal account for "${selectedPartner?.company_name ?? ''}"?`}
        confirmLabel="Delete Partner"
        busy={updating}
      />
    </div>
  );
};
