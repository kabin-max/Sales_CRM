import React, { useEffect, useState } from 'react';
import {
  ArrowsClockwise,
  Check,
  CircleNotch,
  Copy,
  Eye,
  EyeSlash,
  Key,
  PaperPlaneTilt,
  X,
} from '@phosphor-icons/react';
import { crmStore, generateSecurePassword } from '../../lib/crmStore';
import { getPrimaryAllowedDomain } from '../../lib/supabase';
import { DEPARTMENTS } from '../../lib/rbac';
import { useToast } from '../../context/ToastContext';
import type { DepartmentCode, EmailProvisioningRequest, OrgRole } from '../../types/crm';
import { emailRequestNote } from '../../lib/emailRequestNote';

interface ProvisionEmailModalProps {
  isOpen: boolean;
  request: EmailProvisioningRequest | null;
  onClose: () => void;
  onProvisioned: () => void;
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
  return slug ? `${slug}@${domain}` : `@${domain}`;
}

export const ProvisionEmailModal: React.FC<ProvisionEmailModalProps> = ({
  isOpen,
  request,
  onClose,
  onProvisioned,
}) => {
  const { showToast } = useToast();
  const note = emailRequestNote(request?.notes);

  const [fullName, setFullName] = useState('');
  const [personalEmail, setPersonalEmail] = useState('');
  const [companyEmail, setCompanyEmail] = useState('');
  const [password, setPassword] = useState('');
  const [departmentCode, setDepartmentCode] = useState<DepartmentCode>('sales');
  const [orgRole, setOrgRole] = useState<OrgRole>('employee');
  const [jobTitle, setJobTitle] = useState('');
  const [phone, setPhone] = useState('');
  const [showPassword, setShowPassword] = useState(true);
  const [copiedPassword, setCopiedPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (request) {
      setFullName(request.full_name);
      setPersonalEmail(request.personal_email);
      setCompanyEmail(request.requested_company_email || suggestCompanyEmail(request.full_name));
      setDepartmentCode(request.department_code);
      setOrgRole(request.org_role === 'team_lead' ? 'team_lead' : 'employee');
      setJobTitle(request.job_title || '');
      setPhone(request.phone || '');
    } else {
      setFullName('');
      setPersonalEmail('');
      setCompanyEmail('');
      setDepartmentCode('sales');
      setOrgRole('employee');
      setJobTitle('');
      setPhone('');
    }
    setPassword(generateSecurePassword(14));
    setShowPassword(true);
    setCopiedPassword(false);
  }, [isOpen, request]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, loading, onClose]);

  if (!isOpen) return null;

  const handleRegeneratePassword = () => {
    setPassword(generateSecurePassword(14));
    setCopiedPassword(false);
  };

  const handleCopyPassword = async () => {
    try {
      await navigator.clipboard.writeText(password);
      setCopiedPassword(true);
      setTimeout(() => setCopiedPassword(false), 1800);
    } catch {
      showToast('Could not copy to clipboard', 'error');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      showToast('Employee full name is required', 'error');
      return;
    }
    if (!personalEmail.trim() || !personalEmail.includes('@')) {
      showToast('Valid personal email is required to send welcome credentials', 'error');
      return;
    }
    if (!companyEmail.trim() || !companyEmail.includes('@')) {
      showToast('Valid company email is required', 'error');
      return;
    }
    if (password.length < 10) {
      showToast('Password must be at least 10 characters', 'error');
      return;
    }

    try {
      setLoading(true);
      const result = await crmStore.provisionEmployeeEmail({
        requestId: request?.id,
        companyEmail: companyEmail.trim().toLowerCase(),
        password,
        fullName: fullName.trim(),
        personalEmail: personalEmail.trim().toLowerCase(),
        departmentCode,
        orgRole: departmentCode === 'admin' ? undefined : orgRole,
        jobTitle: jobTitle.trim() || undefined,
        phone: phone.trim() || undefined,
      });

      if (result.welcomeEmailStatus === 'sent') {
        showToast(
          `Created ${result.companyEmail} and sent welcome email to ${result.personalEmail}`,
          'success'
        );
      } else {
        showToast(
          `Created ${result.companyEmail}, but welcome email was not sent (${result.welcomeEmailError || 'email provider not configured'}).`,
          'info'
        );
      }
      onProvisioned();
      onClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to provision employee email';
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
        aria-labelledby="provision-email-title"
        className="crm-modal max-w-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <div className="flex items-center gap-2">
            <Key weight="duotone" size={18} className="text-blue-600" />
            <h3 id="provision-email-title" className="text-sm font-semibold text-slate-900">
              {request ? 'Provision Employee Email' : 'Create Employee Email & Send Welcome'}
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
            {request && (
              <div className="rounded-lg border border-blue-100 bg-blue-50/70 px-3 py-2 text-xs text-blue-900">
                Requested by{' '}
                <span className="font-semibold">{request.requested_by_name || 'HR Team'}</span>
                {note ? (
                  <p className="mt-1 text-[11px] text-blue-800">Note: {note}</p>
                ) : null}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="prov-full-name" className="crm-label">
                  Employee Name <span className="text-rose-500">*</span>
                </label>
                <input
                  id="prov-full-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setFullName(nextName);
                    if (!request && (!companyEmail || companyEmail.startsWith('@'))) {
                      setCompanyEmail(suggestCompanyEmail(nextName));
                    }
                  }}
                  placeholder="Aarav Sharma"
                  className="crm-input w-full"
                />
              </div>

              <div>
                <label htmlFor="prov-department" className="crm-label">
                  Department <span className="text-rose-500">*</span>
                </label>
                <select
                  id="prov-department"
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

            {departmentCode !== 'admin' && (
              <div>
                <label htmlFor="prov-role" className="crm-label">
                  Role in the department <span className="text-rose-500">*</span>
                </label>
                <select id="prov-role" value={orgRole} onChange={(e) => setOrgRole(e.target.value as OrgRole)} className="crm-select w-full">
                  <option value="employee">Employee</option>
                  <option value="team_lead">Team Lead</option>
                </select>
                {note && <p className="mt-1 text-[11px] text-slate-500">{note}</p>}
                {orgRole === 'team_lead' && (
                  <p className="mt-1 text-[11px] text-amber-700">A department has one Team Lead: the current one becomes an Employee.</p>
                )}
              </div>
            )}

            <div>
              <label htmlFor="prov-company-email" className="crm-label">
                New Company Email <span className="text-rose-500">*</span>
              </label>
              <input
                id="prov-company-email"
                type="text"
                inputMode="email"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                required
                value={companyEmail}
                onChange={(e) => setCompanyEmail(e.target.value)}
                placeholder={`name@${getPrimaryAllowedDomain() || 'digosolution.com'}`}
                className="crm-input w-full font-mono text-xs"
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="prov-password" className="crm-label">
                  Temporary Random Password <span className="text-rose-500">*</span>
                </label>
                <button
                  type="button"
                  onClick={handleRegeneratePassword}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700"
                >
                  <ArrowsClockwise weight="bold" size={12} />
                  <span>Generate Random</span>
                </button>
              </div>
              <div className="relative flex items-center gap-1.5">
                <div className="relative flex-1">
                  <input
                    id="prov-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={10}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="crm-input w-full pr-9 font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    {showPassword ? <EyeSlash size={15} /> : <Eye size={15} />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleCopyPassword}
                  aria-label="Copy password"
                  className="crm-btn-secondary px-2.5 h-9"
                >
                  {copiedPassword ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="prov-personal-email" className="crm-label">
                Personal Email (for Welcome Mail) <span className="text-rose-500">*</span>
              </label>
              <input
                id="prov-personal-email"
                type="text"
                inputMode="email"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                required
                value={personalEmail}
                onChange={(e) => setPersonalEmail(e.target.value)}
                placeholder="employee.personal@gmail.com"
                className="crm-input w-full"
              />
              <p className="mt-1 text-[11px] text-slate-400">
                Credentials and onboarding instructions will be emailed here upon creation.
              </p>
            </div>
          </div>

          <div className="crm-modal-footer">
            <button type="button" onClick={onClose} disabled={loading} className="crm-btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={loading} className="crm-btn-primary">
              {loading ? (
                <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <PaperPlaneTilt aria-hidden="true" weight="bold" size={14} />
              )}
              <span>{loading ? 'Creating & Sending...' : 'Create Email & Send Welcome'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
