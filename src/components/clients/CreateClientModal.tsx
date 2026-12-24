import React, { useState, useEffect } from 'react';
import { X, CircleNotch, Warning } from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { canAssignSalesRecordOwner, isAssignableSalesOwner } from '../../lib/rbac';
import { LEAD_SOURCES, Profile } from '../../types/crm';
import { logLoadError } from '../../lib/logLoadError';

interface CreateClientModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: () => void;
}

export const CreateClientModal: React.FC<CreateClientModalProps> = ({
  isOpen,
  onClose,
  onCreated,
}) => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(false);
  const [checkingDuplicate, setCheckingDuplicate] = useState(false);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [leadSource, setLeadSource] = useState('Google / Website');
  const [address, setAddress] = useState('');
  const [valueNpr, setValueNpr] = useState('');
  const [notes, setNotes] = useState('');
  // Admins outside Sales can't own sales records, so they must pick a rep.
  const defaultOwnerId = profile && isAssignableSalesOwner(profile) ? user?.id || '' : '';
  const [assignedOwnerId, setAssignedOwnerId] = useState(defaultOwnerId);

  // Admin and Sales Team Leads may assign the owner; the data layer enforces scope.
  const canAssignOwner = canAssignSalesRecordOwner(profile);

  useEffect(() => {
    if (isOpen) {
      setName('');
      setPhone('');
      setEmail('');
      setCompany('');
      setAddress('');
      setValueNpr('');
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
    if (!phone.trim() && !email.trim()) {
      setDuplicateWarning(null);
      return;
    }

    const timer = setTimeout(async () => {
      setCheckingDuplicate(true);
      try {
        const result = await crmStore.checkDuplicateClient(phone, email);
        if (result.isDuplicate) {
          setDuplicateWarning(
            `Already registered under ${result.ownerName || 'another team member'}. Contact an admin to reassign.`
          );
        } else {
          setDuplicateWarning(null);
        }
      } catch (err) {
        console.error('Duplicate check failed', err);
      } finally {
        setCheckingDuplicate(false);
      }
    }, 400);

    return () => clearTimeout(timer);
  }, [phone, email]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      showToast('Client name is required', 'error');
      return;
    }
    if (!phone.trim()) {
      showToast('Phone number is required', 'error');
      return;
    }
    if (duplicateWarning) {
      showToast('Cannot add duplicate client', 'error');
      return;
    }
    const parsedValue = valueNpr.trim() ? Number(valueNpr) : 0;
    if (!Number.isFinite(parsedValue) || parsedValue < 0) {
      showToast('Client value must be 0 or greater', 'error');
      return;
    }

    try {
      setLoading(true);
      await crmStore.createClient({
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim() || undefined,
        company: company.trim() || undefined,
        leadSource: leadSource || undefined,
        address: address.trim() || undefined,
        onboarded_value_npr: Math.round(parsedValue),
        notes: notes.trim() || undefined,
        ownerId: assignedOwnerId || user?.id || '',
        tags: [],
      });

      showToast('Client added', 'success');
      onCreated();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to save client';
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
        aria-labelledby="create-client-title"
        className="crm-modal max-w-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <h3 id="create-client-title" className="text-sm font-semibold text-slate-900">
            Add Client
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
                <label htmlFor="client-name" className="crm-label">
                  Client Name <span className="text-rose-500">*</span>
                </label>
                <input
                  id="client-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Bijay Shrestha"
                  className="crm-input w-full"
                />
              </div>
              <div>
                <label htmlFor="client-company" className="crm-label">Company</label>
                <input
                  id="client-company"
                  type="text"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="Himalayan Ventures Pvt Ltd"
                  className="crm-input w-full"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="client-phone" className="text-xs font-medium text-slate-700">
                    Phone <span className="text-rose-500">*</span>
                  </label>
                  {checkingDuplicate && (
                    <span className="text-[11px] text-blue-600 flex items-center gap-1">
                      <CircleNotch aria-hidden="true" className="h-3 w-3 animate-spin" /> Checking
                    </span>
                  )}
                </div>
                <input
                  id="client-phone"
                  type="tel"
                  required
                  aria-invalid={Boolean(duplicateWarning)}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="9841234567"
                  className="crm-input w-full font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="client-email" className="crm-label">Email</label>
                <input
                  id="client-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="bijay@himalayan.com"
                  className="crm-input w-full"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="client-source" className="crm-label">Source</label>
                <select
                  id="client-source"
                  value={leadSource}
                  onChange={(e) => setLeadSource(e.target.value)}
                  className="crm-select w-full"
                >
                  {LEAD_SOURCES.map((source) => (
                    <option key={source} value={source}>
                      {source}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="client-address" className="crm-label">Location</label>
                <input
                  id="client-address"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Kathmandu"
                  className="crm-input w-full"
                />
              </div>
            </div>

            <div>
              <label htmlFor="client-value-npr" className="crm-label">
                Client Value (NPR)
              </label>
              <input
                id="client-value-npr"
                type="number"
                min="0"
                step="1"
                value={valueNpr}
                onChange={(e) => setValueNpr(e.target.value)}
                placeholder="e.g. 50000"
                className="crm-input w-full tabular-nums"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Counts toward your monthly confirmed earning target.
              </p>
            </div>

            {canAssignOwner && (
              <div>
                <label htmlFor="client-owner" className="crm-label">Owner</label>
                <select
                  id="client-owner"
                  value={assignedOwnerId}
                  onChange={(e) => setAssignedOwnerId(e.target.value)}
                  className="crm-select w-full"
                >
                  <option value="" disabled>
                    Select a sales person…
                  </option>
                  {profiles.filter(isAssignableSalesOwner).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName} ({p.role})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label htmlFor="client-notes" className="crm-label">Notes</label>
              <textarea
                id="client-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Background or project requirements..."
                className="crm-textarea"
              />
            </div>
          </div>

          {/* Beside Save, because it is also the reason Save is disabled. */}
          {duplicateWarning && (
            <div
              role="alert"
              className="mx-5 mb-3 flex shrink-0 items-start gap-2.5 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
            >
              <Warning aria-hidden="true" weight="fill" className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Duplicate Contact</div>
                <p className="mt-0.5 text-rose-700">{duplicateWarning}</p>
              </div>
            </div>
          )}

          <div className="crm-modal-footer">
            <button type="button" onClick={onClose} disabled={loading} className="crm-btn-secondary">
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || !!duplicateWarning}
              className="crm-btn-primary"
            >
              {loading && <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />}
              <span>{loading ? 'Saving...' : 'Save Client'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
