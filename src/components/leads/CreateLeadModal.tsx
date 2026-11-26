import React, { useState, useEffect } from 'react';
import {
  X,
  UserPlus,
  CircleNotch,
  Warning,
  CheckCircle,
  Buildings,
  Phone,
  EnvelopeSimple,
  MapPin,
  FileText,
  IdentificationBadge,
  Sparkle,
} from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  LeadSource,
  LEAD_SOURCE_LABELS,
  LeadInterest,
  LEAD_INTERESTS,
  UserRole,
  Profile,
} from '../../types/crm';

interface CreateLeadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: () => void;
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

  // Form State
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
  const [assignedOwnerId, setAssignedOwnerId] = useState(user?.id || '');

  const isAdmin = profile?.role === UserRole.ADMIN;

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
      setAssignedOwnerId(user?.id || '');

      if (isAdmin) {
        crmStore.getProfiles().then(setProfiles);
      }
    }
  }, [isOpen, user?.id, isAdmin]);

  // Real-time Debounced Duplicate Check across Phone, Email, and PAN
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
            ownerName: result.owner_name || result.ownerName || 'Another Representative',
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
      prev.includes(interest)
        ? prev.filter((i) => i !== interest)
        : [...prev, interest]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!name.trim()) {
      showToast('Lead contact name is required', 'error');
      return;
    }
    if (!companyName.trim()) {
      showToast('Company name is required', 'error');
      return;
    }

    const rawPhone = phone.replace('+977-', '').trim();
    if (!rawPhone && !email.trim()) {
      showToast('Either phone (+977) or email is required for lead follow-up', 'error');
      return;
    }

    if (interests.length === 0) {
      showToast('Select at least one product interest', 'error');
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

      showToast(`Lead for ${companyName.trim()} captured successfully!`, 'success');
      window.dispatchEvent(new CustomEvent('crm-data-updated'));
      onCreated();
      onClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to register lead';
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/60 backdrop-blur-xs transition-opacity animate-in fade-in duration-200">
      <div className="relative w-full max-w-xl max-h-[92vh] sm:max-h-[88vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl border border-slate-200 flex flex-col">
        {/* Modal Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white/95 px-5 py-3.5 backdrop-blur-sm">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600 border border-blue-100 shadow-xs">
              <UserPlus weight="bold" className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900 tracking-tight">Quick Lead Capture</h3>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200">
                  <Sparkle weight="fill" className="h-2.5 w-2.5" /> &lt; 1 min entry
                </span>
              </div>
              <p className="text-xs text-slate-700">Add an incoming customer inquiry from phone, web, or event</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
          >
            <X weight="bold" className="h-4 w-4" />
          </button>
        </div>

        {/* Modal Form */}
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {/* Duplicate Warning Banner */}
          {duplicateWarning && (
            <div className="rounded-xl border border-amber-300 bg-amber-50/90 p-3.5 text-xs text-amber-900 shadow-xs animate-in fade-in duration-200">
              <div className="flex items-start gap-2.5">
                <Warning weight="fill" className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold text-amber-900">
                    Duplicate Warning ({duplicateWarning.field.toUpperCase()})
                  </div>
                  <p className="text-amber-800 leading-relaxed">
                    This {duplicateWarning.field} matches an existing lead or client owned by{' '}
                    <strong className="underline decoration-amber-400">{duplicateWarning.ownerName}</strong>
                    {duplicateWarning.matchedName ? ` (${duplicateWarning.matchedName})` : ''}. Digo CRM restricts duplicate entries to protect deal attribution.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Section 1: Contact & Company */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Contact Person Name <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <input
                  type="text"
                  required
                  placeholder="e.g. Rupesh Karki"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 placeholder-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition-all outline-hidden"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Company / Organization <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <input
                  type="text"
                  required
                  placeholder="e.g. Nabil FinTech Ltd"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 placeholder-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition-all outline-hidden"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Phone & Email with Live Duplicate Indicator */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Phone (+977 Nepal) <span className="text-rose-500">*</span>
                </label>
                {checkingDuplicate && (
                  <span className="flex items-center gap-1 text-[10px] text-blue-600 font-medium">
                    <CircleNotch weight="bold" className="h-3 w-3 animate-spin" /> Checking...
                  </span>
                )}
              </div>
              <div className="relative">
                <Phone className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="tel"
                  placeholder="+977-98XXXXXXXX"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 pl-8 pr-3 py-2 text-xs font-medium text-slate-800 placeholder-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition-all outline-hidden"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Official Email Address
              </label>
              <div className="relative">
                <EnvelopeSimple className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="email"
                  placeholder="name@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 pl-8 pr-3 py-2 text-xs font-medium text-slate-800 placeholder-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition-all outline-hidden"
                />
              </div>
            </div>
          </div>

          {/* Section 3: City & PAN */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                City / Location
              </label>
              <div className="relative">
                <MapPin className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Kathmandu"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 pl-8 pr-3 py-2 text-xs font-medium text-slate-800 placeholder-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition-all outline-hidden"
                />
              </div>
              {/* Quick City Pills */}
              <div className="flex flex-wrap gap-1 mt-1.5">
                {COMMON_CITIES.map((c) => (
                  <button
                    type="button"
                    key={c}
                    onClick={() => setCity(c)}
                    className={`text-[10px] px-2 py-0.5 rounded-md border transition-colors ${
                      city === c
                        ? 'border-blue-500 bg-blue-50 text-blue-700 font-semibold'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Company PAN (Tax ID)
              </label>
              <div className="relative">
                <IdentificationBadge className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="e.g. 301294821"
                  value={pan}
                  onChange={(e) => setPan(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 pl-8 pr-3 py-2 text-xs font-medium text-slate-800 placeholder-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition-all outline-hidden"
                />
              </div>
              <span className="text-[10px] text-slate-600 mt-1 block">
                9-digit Nepal PAN for duplicate protection &amp; billing
              </span>
            </div>
          </div>

          {/* Section 4: Lead Source */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Lead Acquisition Source
            </label>
            <select
              value={source}
              onChange={(e) => setSource(e.target.value as LeadSource)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition-all outline-hidden bg-white"
            >
              {Object.entries(LEAD_SOURCE_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          {/* Section 5: Interest Multi-select (Required by spec) */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Product &amp; Solution Interest (Select all that apply) <span className="text-rose-500">*</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              {LEAD_INTERESTS.map((interest) => {
                const isSelected = interests.includes(interest);
                return (
                  <button
                    type="button"
                    key={interest}
                    onClick={() => toggleInterest(interest)}
                    className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium text-left transition-all ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/80 text-blue-900 shadow-xs'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <span>{interest}</span>
                    <span
                      className={`h-4 w-4 rounded-md flex items-center justify-center border text-[10px] ${
                        isSelected
                          ? 'border-blue-600 bg-blue-600 text-white font-bold'
                          : 'border-slate-300 bg-white'
                      }`}
                    >
                      {isSelected ? '✓' : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Admin Owner Assignment */}
          {isAdmin && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Assign Sales Representative
              </label>
              <select
                value={assignedOwnerId}
                onChange={(e) => setAssignedOwnerId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition-all outline-hidden bg-white"
              >
                {profiles
                  .filter((p) => p.status === 'active')
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name} ({p.role.toUpperCase()})
                    </option>
                  ))}
              </select>
            </div>
          )}

          {/* Notes & Requirements */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Requirement Notes &amp; Initial Context
            </label>
            <textarea
              rows={2}
              placeholder="e.g. Inquired about AWS migration, current monthly spend ~$2,000, wants proposal by Friday."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 placeholder-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition-all outline-hidden"
            />
          </div>

          {/* Marketing & WhatsApp Consent */}
          <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={marketingConsent}
              onChange={(e) => setMarketingConsent(e.target.checked)}
              className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 mt-0.5"
            />
            <span>
              Customer provided consent for WhatsApp / Email communication under Nepal Privacy Act 2075.
            </span>
          </label>

          {/* Action Footer */}
          <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || Boolean(duplicateWarning)}
              className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 active:bg-blue-800 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? (
                <>
                  <CircleNotch weight="bold" className="h-4 w-4 animate-spin" />
                  <span>Saving Lead...</span>
                </>
              ) : (
                <>
                  <UserPlus weight="bold" className="h-4 w-4" />
                  <span>Save Lead</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
