import React, { useState, useEffect } from 'react';
import { X, CircleNotch, Warning, Check } from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { canAssignSalesRecordOwner, isAssignableSalesOwner } from '../../lib/rbac';
import {
  LeadSource,
  LEAD_SOURCE_LABELS,
  LeadInterest,
  LEAD_INTERESTS,
  Lead,
  Profile,
} from '../../types/crm';
import { logLoadError } from '../../lib/logLoadError';

interface CreateLeadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (lead?: Lead) => void;
}

const COMMON_CITIES = ['Kathmandu', 'Lalitpur', 'Bhaktapur', 'Pokhara', 'Biratnagar', 'Butwal'];

export const CreateLeadModal: React.FC<CreateLeadModalProps> = ({
  isOpen,
  onClose,
  onCreated,
}) => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(false);
  const [checkingDuplicate, setCheckingDuplicate] = useState(false);
  const [duplicateWarning, setDuplicateWarning] = useState<{
    field: string;
    ownerName: string;
    matchedName?: string;
  } | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);

  const [name, setName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState('Kathmandu');
  const [pan, setPan] = useState('');
  const [source, setSource] = useState<LeadSource>('phone_call');
  const [interests, setInterests] = useState<LeadInterest[]>(['AWS resale/billing']);
  const [marketingConsent, setMarketingConsent] = useState(true);
  const [notes, setNotes] = useState('');
  // Admins outside Sales can't own sales records, so they must pick a rep.
  const defaultOwnerId = profile && isAssignableSalesOwner(profile) ? user?.id || '' : '';
  const [assignedOwnerId, setAssignedOwnerId] = useState(defaultOwnerId);

  // Admin and Sales Team Leads may assign the owner; the data layer enforces scope.
  const canAssignOwner = canAssignSalesRecordOwner(profile);

  useEffect(() => {
    if (isOpen) {
      setName('');
      setCompanyName('');
      setPhone('+977-');
      setEmail('');
      setCity('Kathmandu');
      setPan('');
      setSource('phone_call');
      setInterests(['AWS resale/billing']);
      setMarketingConsent(true);
      setNotes('');
      setDuplicateWarning(null);
      setAssignedOwnerId(defaultOwnerId);

      if (canAssignOwner) {
        crmStore.getProfiles().then(setProfiles).catch(logLoadError('profiles'));
      }
    }
  }, [isOpen, user?.id, canAssignOwner, defaultOwnerId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, loading, onClose]);

  useEffect(() => {
    const rawPhone = phone.replace('+977-', '').trim();
    const rawEmail = email.trim();
    const rawPan = pan.trim();

    if (!rawPhone && !rawEmail && !rawPan) {
      setDuplicateWarning(null);
      return;
    }

    const timer = setTimeout(async () => {
      setCheckingDuplicate(true);
      try {
        const result = await crmStore.checkDuplicateLead({
          phone: rawPhone ? phone : undefined,
          email: rawEmail || undefined,
          pan: rawPan || undefined,
        });

        if (result.is_duplicate || result.isDuplicate) {
          setDuplicateWarning({
            field: result.match_field || result.matchField || 'record',
            ownerName: result.owner_name || result.ownerName || 'another team member',
            matchedName: result.matched_name,
          });
        } else {
          setDuplicateWarning(null);
        }
      } catch (err) {
        console.error('Duplicate check error:', err);
      } finally {
        setCheckingDuplicate(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [phone, email, pan]);

  if (!isOpen) return null;

  const toggleInterest = (interest: LeadInterest) => {
    setInterests((prev) =>
      prev.includes(interest) ? prev.filter((i) => i !== interest) : [...prev, interest]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!name.trim()) {
      showToast('Contact name is required', 'error');
      return;
    }
    if (!companyName.trim()) {
      showToast('Company name is required', 'error');
      return;
    }

    const rawPhone = phone.replace('+977-', '').trim();
    if (!rawPhone && !email.trim()) {
      showToast('Provide either a phone number or email', 'error');
      return;
    }

    if (interests.length === 0) {
      showToast('Select at least one service interest', 'error');
      return;
    }

    setLoading(true);
    try {
      await crmStore.createLead({
        name: name.trim(),
        company_name: companyName.trim(),
        phone: phone.trim(),
        email: email.trim() || undefined,
        city: city.trim(),
        pan: pan.trim() || undefined,
        source,
        interests,
        marketing_consent: marketingConsent,
        notes: notes.trim(),
        owner_id: assignedOwnerId || user?.id,
      });

      showToast(`Added lead for ${companyName.trim()}`, 'success');
      window.dispatchEvent(new CustomEvent('crm-data-updated'));
      const created = await crmStore.getLeads({ search: name.trim() });
      const match = created.find(
        (lead) =>
          lead.name === name.trim() &&
          lead.company_name === companyName.trim() &&
          (lead.phone === phone.trim() || lead.email === email.trim())
      );
      onCreated(match);
      onClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to register lead';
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
        aria-labelledby="create-lead-title"
        className="crm-modal max-w-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <h3 id="create-lead-title" className="text-sm font-semibold text-slate-900">
            Add Lead
          </h3>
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
                <label htmlFor="lead-name" className="crm-label">
                  Contact Name <span className="text-rose-500">*</span>
                </label>
                <input
                  id="lead-name"
                  type="text"
                  required
                  placeholder="Rupesh Karki"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="crm-input w-full"
                />
              </div>

              <div>
                <label htmlFor="lead-company" className="crm-label">
                  Company <span className="text-rose-500">*</span>
                </label>
                <input
                  id="lead-company"
                  type="text"
                  required
                  placeholder="Nabil FinTech Ltd"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="crm-input w-full"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="lead-phone" className="text-xs font-medium text-slate-700">
                    Phone <span className="text-rose-500">*</span>
                  </label>
                  {checkingDuplicate && (
                    <span className="flex items-center gap-1 text-[11px] text-blue-600">
                      <CircleNotch aria-hidden="true" weight="bold" className="h-3 w-3 animate-spin" /> Checking
                    </span>
                  )}
                </div>
                <input
                  id="lead-phone"
                  type="tel"
                  placeholder="+977-98XXXXXXXX"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="crm-input w-full font-mono tabular-nums"
                />
              </div>

              <div>
                <label htmlFor="lead-email" className="crm-label">Email</label>
                <input
                  id="lead-email"
                  type="email"
                  placeholder="name@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="crm-input w-full"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="lead-city" className="crm-label">City</label>
                <input
                  id="lead-city"
                  type="text"
                  placeholder="Kathmandu"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="crm-input w-full"
                />
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {COMMON_CITIES.map((c) => (
                    <button
                      type="button"
                      key={c}
                      onClick={() => setCity(c)}
                      className={`text-[10px] px-2 py-0.5 rounded border transition-colors ${
                        city === c
                          ? 'border-blue-500 bg-blue-50 text-blue-700 font-medium'
                          : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="lead-pan" className="crm-label">Company PAN</label>
                <input
                  id="lead-pan"
                  type="text"
                  placeholder="9-digit PAN"
                  value={pan}
                  onChange={(e) => setPan(e.target.value)}
                  className="crm-input w-full font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="lead-source" className="crm-label">Source</label>
                <select
                  id="lead-source"
                  value={source}
                  onChange={(e) => setSource(e.target.value as LeadSource)}
                  className="crm-select w-full"
                >
                  {Object.entries(LEAD_SOURCE_LABELS).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              {canAssignOwner && (
                <div>
                  <label htmlFor="lead-owner" className="crm-label">Sales Person</label>
                  <select
                    id="lead-owner"
                    value={assignedOwnerId}
                    onChange={(e) => setAssignedOwnerId(e.target.value)}
                    className="crm-select w-full"
                  >
                    <option value="" disabled>
                      Select a sales person…
                    </option>
                    {profiles
                      .filter(isAssignableSalesOwner)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.full_name} ({p.role})
                        </option>
                      ))}
                  </select>
                </div>
              )}
            </div>

            <div>
              <span className="crm-label">
                Services Interested <span className="text-rose-500">*</span>
              </span>
              <div className="grid grid-cols-2 gap-2">
                {LEAD_INTERESTS.map((interest) => {
                  const isSelected = interests.includes(interest);
                  return (
                    <button
                      type="button"
                      key={interest}
                      aria-pressed={isSelected}
                      onClick={() => toggleInterest(interest)}
                      className={`flex items-center justify-between rounded-lg border px-2.5 py-2 text-xs font-medium text-left transition-colors ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/70 text-blue-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="truncate pr-1">{interest}</span>
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          isSelected
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {isSelected && <Check aria-hidden="true" weight="bold" size={10} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label htmlFor="lead-notes" className="crm-label">Notes</label>
              <textarea
                id="lead-notes"
                rows={2}
                placeholder="Requirements or timeline..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="crm-textarea"
              />
            </div>

            <label className="flex items-start gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={marketingConsent}
                onChange={(e) => setMarketingConsent(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Consent given for WhatsApp &amp; email follow-up (Privacy Act 2075).</span>
            </label>
          </div>

          {/* Beside Save, because it is also the reason Save is disabled. */}
          {duplicateWarning && (
            <div
              role="alert"
              className="mx-5 mb-3 flex shrink-0 items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
            >
              <Warning aria-hidden="true" weight="fill" className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">
                  Duplicate {duplicateWarning.field.toUpperCase()}
                </div>
                <p className="mt-0.5 text-amber-800">
                  Matches an existing record owned by <strong>{duplicateWarning.ownerName}</strong>
                  {duplicateWarning.matchedName ? ` (${duplicateWarning.matchedName})` : ''}.
                </p>
              </div>
            </div>
          )}

          <div className="crm-modal-footer">
            <button type="button" onClick={onClose} disabled={loading} className="crm-btn-secondary">
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || Boolean(duplicateWarning)}
              className="crm-btn-primary"
            >
              {loading && <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />}
              <span>{loading ? 'Saving...' : 'Save Lead'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
