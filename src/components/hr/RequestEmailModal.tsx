import React, { useEffect, useState } from 'react';
import { CircleNotch, EnvelopeSimple, X } from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { getPrimaryAllowedDomain } from '../../lib/supabase';
import { DEPARTMENTS } from '../../lib/rbac';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import type { DepartmentCode } from '../../types/crm';

interface RequestEmailModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: () => void;
}

function suggestCompanyEmail(fullName: string): string {
  const domain = getPrimaryAllowedDomain() || 'digosolution.com';
  const slug = fullName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .join('.');
  return slug ? `${slug}@${domain}` : '';
}

export const RequestEmailModal: React.FC<RequestEmailModalProps> = ({
  isOpen,
  onClose,
  onCreated,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [fullName, setFullName] = useState('');
  const [requestedCompanyEmail, setRequestedCompanyEmail] = useState('');
  const [companyEmailEdited, setCompanyEmailEdited] = useState(false);
  const [personalEmail, setPersonalEmail] = useState('');
  const [departmentCode, setDepartmentCode] = useState<DepartmentCode>('sales');
  const [jobTitle, setJobTitle] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, loading, onClose]);

  if (!isOpen) return null;

  const resetForm = () => {
    setFullName('');
    setRequestedCompanyEmail('');
    setCompanyEmailEdited(false);
    setPersonalEmail('');
    setDepartmentCode('sales');
    setJobTitle('');
    setPhone('');
    setNotes('');
  };

  const handleNameChange = (value: string) => {
    setFullName(value);
    if (!companyEmailEdited) {
      setRequestedCompanyEmail(suggestCompanyEmail(value));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      showToast('Please enter the employee name', 'error');
      return;
    }
    if (!requestedCompanyEmail.trim() || !requestedCompanyEmail.includes('@')) {
      showToast('Please enter a valid new company email address', 'error');
      return;
    }
    if (!personalEmail.trim() || !personalEmail.includes('@')) {
      showToast('Please enter a valid personal email address', 'error');
      return;
    }

    try {
      setLoading(true);
      await crmStore.createEmailProvisioningRequest({
        fullName: fullName.trim(),
        requestedCompanyEmail: requestedCompanyEmail.trim().toLowerCase(),
        personalEmail: personalEmail.trim().toLowerCase(),
        departmentCode,
        jobTitle: jobTitle.trim() || undefined,
        phone: phone.trim() || undefined,
        notes: notes.trim() || undefined,
        requestedBy: user?.id,
      });

      showToast(
        `Email request (${requestedCompanyEmail.trim().toLowerCase()}) submitted to Admin`,
        'success'
      );
      resetForm();
      onCreated();
      onClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to submit email request';
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="crm-modal-backdrop" onClick={() => !loading && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="request-email-title"
        className="crm-modal max-w-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <div className="flex items-center gap-2">
            <EnvelopeSimple weight="duotone" size={18} className="text-blue-600" />
            <h3 id="request-email-title" className="text-sm font-semibold text-slate-900">
              Request Company Email for New Hire
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            aria-label="Close modal"
            className="crm-icon-btn"
          >
            <X weight="bold" size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="crm-modal-body space-y-3.5">
            <p className="text-xs text-slate-500">
              Enter the new hire&apos;s name, requested company email, and personal email. Admin will
              see these details, generate a temporary password, and send the welcome mail.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="req-full-name" className="crm-label">
                  Employee Name <span className="text-rose-500">*</span>
                </label>
                <input
                  id="req-full-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => handleNameChange(e.target.value)}
                  placeholder="e.g. Aarav Sharma"
                  className="crm-input w-full"
                />
              </div>

              <div>
                <label htmlFor="req-department" className="crm-label">
                  Department <span className="text-rose-500">*</span>
                </label>
                <select
                  id="req-department"
                  value={departmentCode}
                  onChange={(e) => setDepartmentCode(e.target.value as DepartmentCode)}
                  className="crm-select w-full"
                >
                  {DEPARTMENTS.map((dept) => (
                    <option key={dept.code} value={dept.code}>
                      {dept.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="req-company-email" className="crm-label">
                New Company Email <span className="text-rose-500">*</span>
              </label>
              <input
                id="req-company-email"
                type="email"
                required
                value={requestedCompanyEmail}
                onChange={(e) => {
                  setCompanyEmailEdited(true);
                  setRequestedCompanyEmail(e.target.value);
                }}
                placeholder={`aarav.sharma@${getPrimaryAllowedDomain() || 'digosolution.com'}`}
                className="crm-input w-full font-mono text-xs"
              />
            </div>

            <div>
              <label htmlFor="req-personal-email" className="crm-label">
                Personal Email (for Welcome Mail) <span className="text-rose-500">*</span>
              </label>
              <input
                id="req-personal-email"
                type="email"
                required
                value={personalEmail}
                onChange={(e) => setPersonalEmail(e.target.value)}
                placeholder="aarav.sharma@gmail.com"
                className="crm-input w-full"
              />
              <p className="mt-1 text-[11px] text-slate-400">
                Welcome mail with company login credentials will be sent here once Admin creates the email.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="req-job-title" className="crm-label">
                  Job Title
                </label>
                <input
                  id="req-job-title"
                  type="text"
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="e.g. Cloud Sales Executive"
                  className="crm-input w-full"
                />
              </div>

              <div>
                <label htmlFor="req-phone" className="crm-label">
                  Phone Number
                </label>
                <input
                  id="req-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+977 98..."
                  className="crm-input w-full"
                />
              </div>
            </div>

            <div>
              <label htmlFor="req-notes" className="crm-label">
                Notes for Admin
              </label>
              <textarea
                id="req-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Joining date or special access notes..."
                className="crm-input w-full py-2"
              />
            </div>
          </div>

          <div className="crm-modal-footer">
            <button type="button" onClick={onClose} disabled={loading} className="crm-btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={loading} className="crm-btn-primary">
              {loading && <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />}
              <span>{loading ? 'Submitting...' : 'Submit Request to Admin'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
