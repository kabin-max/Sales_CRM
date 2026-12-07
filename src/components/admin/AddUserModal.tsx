import React, { useEffect, useState } from 'react';
import {
  ArrowsClockwise,
  Check,
  CircleNotch,
  Copy,
  Eye,
  EyeSlash,
  UserPlus,
  X,
} from '@phosphor-icons/react';
import { crmStore, generateSecurePassword } from '../../lib/crmStore';
import { getPrimaryAllowedDomain } from '../../lib/supabase';
import { DEPARTMENTS } from '../../lib/rbac';
import { useToast } from '../../context/ToastContext';
import type { DepartmentCode, OrgRole } from '../../types/crm';

interface AddUserModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAdded: () => void;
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

export const AddUserModal: React.FC<AddUserModalProps> = ({
  isOpen,
  onClose,
  onAdded,
}) => {
  const { showToast } = useToast();

  const [fullName, setFullName] = useState('');
  const [companyEmail, setCompanyEmail] = useState('');
  const [emailEdited, setEmailEdited] = useState(false);
  const [departmentCode, setDepartmentCode] = useState<DepartmentCode>('sales');
  const [orgRole, setOrgRole] = useState<OrgRole>('employee');
  const [jobTitle, setJobTitle] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [personalEmail, setPersonalEmail] = useState('');
  const [showPassword, setShowPassword] = useState(true);
  const [copiedPassword, setCopiedPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setFullName('');
    setCompanyEmail('');
    setEmailEdited(false);
    setDepartmentCode('sales');
    setOrgRole('employee');
    setJobTitle('');
    setPhone('');
    setPassword(generateSecurePassword(14));
    setPersonalEmail('');
    setShowPassword(true);
    setCopiedPassword(false);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, loading, onClose]);

  if (!isOpen) return null;

  const handleNameChange = (value: string) => {
    setFullName(value);
    if (!emailEdited) {
      setCompanyEmail(suggestCompanyEmail(value));
    }
  };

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
      showToast('Please enter the user full name', 'error');
      return;
    }
    if (!companyEmail.trim() || !companyEmail.includes('@')) {
      showToast('Please enter a valid company email address', 'error');
      return;
    }
    if (password.length < 10) {
      showToast('Password must be at least 10 characters', 'error');
      return;
    }
    if (personalEmail.trim() && !personalEmail.includes('@')) {
      showToast('Please enter a valid personal email address or leave it blank', 'error');
      return;
    }

    try {
      setLoading(true);
      const result = await crmStore.addTeamUser({
        fullName: fullName.trim(),
        companyEmail: companyEmail.trim().toLowerCase(),
        password,
        departmentCode,
        orgRole,
        personalEmail: personalEmail.trim() ? personalEmail.trim().toLowerCase() : undefined,
        jobTitle: jobTitle.trim() || undefined,
        phone: phone.trim() || undefined,
      });

      if (result.welcomeEmailStatus === 'sent') {
        showToast(
          `Added ${result.companyEmail} and sent welcome email to ${result.personalEmail}`,
          'success'
        );
      } else {
        showToast(`Added user ${result.companyEmail}`, 'success');
      }
      onAdded();
      onClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to add user';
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
        aria-labelledby="add-user-title"
        className="crm-modal max-w-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <div className="flex items-center gap-2">
            <UserPlus weight="duotone" size={18} className="text-blue-600" />
            <h3 id="add-user-title" className="text-sm font-semibold text-slate-900">
              Add User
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
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="add-user-name" className="crm-label">
                  Full Name <span className="text-rose-500">*</span>
                </label>
                <input
                  id="add-user-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => handleNameChange(e.target.value)}
                  placeholder="e.g. Aarav Sharma"
                  className="crm-input w-full"
                />
              </div>

              <div>
                <label htmlFor="add-user-org-role" className="crm-label">
                  Organization Role <span className="text-rose-500">*</span>
                </label>
                <select
                  id="add-user-org-role"
                  value={orgRole}
                  onChange={(e) => {
                    const nextRole = e.target.value as OrgRole;
                    setOrgRole(nextRole);
                    if (nextRole === 'admin') {
                      setDepartmentCode('admin');
                    } else if (departmentCode === 'admin') {
                      setDepartmentCode('sales');
                    }
                  }}
                  className="crm-select w-full"
                >
                  <option value="employee">Employee (Own Data Only)</option>
                  <option value="team_lead">Team Lead (Department Control)</option>
                  <option value="admin">Admin (Full Access)</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="add-user-department" className="crm-label">
                Department <span className="text-rose-500">*</span>
              </label>
              <select
                id="add-user-department"
                value={departmentCode}
                onChange={(e) => {
                  const nextDept = e.target.value as DepartmentCode;
                  setDepartmentCode(nextDept);
                  if (nextDept === 'admin') {
                    setOrgRole('admin');
                  } else if (orgRole === 'admin') {
                    setOrgRole('employee');
                  }
                }}
                className="crm-select w-full"
              >
                {DEPARTMENTS.map((dept) => (
                  <option key={dept.code} value={dept.code}>
                    {dept.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="add-user-email" className="crm-label">
                Company Email <span className="text-rose-500">*</span>
              </label>
              <input
                id="add-user-email"
                type="email"
                required
                value={companyEmail}
                onChange={(e) => {
                  setEmailEdited(true);
                  setCompanyEmail(e.target.value);
                }}
                placeholder={`name@${getPrimaryAllowedDomain() || 'digosolution.com'}`}
                className="crm-input w-full font-mono text-xs"
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="add-user-password" className="crm-label">
                  Temporary Password <span className="text-rose-500">*</span>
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
                    id="add-user-password"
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="add-user-title" className="crm-label">
                  Job Title
                </label>
                <input
                  id="add-user-title"
                  type="text"
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="e.g. Sales Executive"
                  className="crm-input w-full"
                />
              </div>

              <div>
                <label htmlFor="add-user-phone" className="crm-label">
                  Phone Number
                </label>
                <input
                  id="add-user-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+977 98..."
                  className="crm-input w-full"
                />
              </div>
            </div>

            <div>
              <label htmlFor="add-user-personal-email" className="crm-label">
                Personal Email (optional — send welcome mail)
              </label>
              <input
                id="add-user-personal-email"
                type="email"
                value={personalEmail}
                onChange={(e) => setPersonalEmail(e.target.value)}
                placeholder="employee.personal@gmail.com"
                className="crm-input w-full"
              />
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
                <UserPlus aria-hidden="true" weight="bold" size={14} />
              )}
              <span>{loading ? 'Adding User...' : 'Add User'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
