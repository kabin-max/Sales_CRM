import React, { useState, useEffect } from 'react';
import { X, CheckCircle, CircleNotch } from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useToast } from '../../context/ToastContext';
import { Lead, LeadInterest, LeadSource } from '../../types/crm';

interface WebsiteWebhookModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLeadReceived: () => void;
}

export const WebsiteWebhookModal: React.FC<WebsiteWebhookModalProps> = ({
  isOpen,
  onClose,
  onLeadReceived,
}) => {
  const { showToast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [successResult, setSuccessResult] = useState<Lead | null>(null);

  const [contactName, setContactName] = useState('Prashant Sharma');
  const [companyName, setCompanyName] = useState('Himalayan Cloud FinTech');
  const [phone, setPhone] = useState('9851098765');
  const [email, setEmail] = useState('prashant.sharma@himalayancloud.com.np');
  const [city, setCity] = useState('Kathmandu');
  const [panNumber, setPanNumber] = useState('601239874');
  const [interests, setInterests] = useState<LeadInterest[]>([
    'AWS resale/billing',
    'DevOps/migration',
  ]);
  const [marketingConsent, setMarketingConsent] = useState(true);
  const [notes, setNotes] = useState(
    'Inquiry from digosolution.com: "We spend ~$3,500/mo on AWS. Looking for local NPR invoicing, VAT bill, and DevOps infrastructure support."'
  );

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        setSuccessResult(null);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const handleSimulateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSubmitting(true);

      const newLead = await crmStore.createLead({
        name: contactName.trim(),
        company_name: companyName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        city: city.trim(),
        pan: panNumber.trim(),
        source: 'website' as LeadSource,
        interests,
        marketing_consent: marketingConsent,
        notes: notes.trim(),
      });

      await crmStore.createActivity({
        client_id: newLead.id,
        type: 'follow_up',
        title: `Call website inquiry within 24 hours: ${contactName}`,
        summary: `Call website inquiry within 24 hours: ${contactName}`,
        description: `Website inquiry. Interests: ${interests.join(', ')}`,
        isCompleted: false,
        activityDate: new Date(Date.now() + 24 * 3600000).toISOString(),
      });

      setSuccessResult(newLead);
      showToast('Website inquiry added and 24-hour follow-up scheduled.', 'success');
      onLeadReceived();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to add website inquiry';
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleInterest = (interest: LeadInterest) => {
    setInterests((prev) =>
      prev.includes(interest) ? prev.filter((i) => i !== interest) : [...prev, interest]
    );
  };

  return (
    <div
      className="crm-modal-backdrop"
      onClick={() => {
        if (!submitting) {
          setSuccessResult(null);
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="website-inquiry-title"
        className="crm-modal max-w-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <h3 id="website-inquiry-title" className="text-sm font-semibold text-slate-900">
            Add Website Inquiry
          </h3>
          <button
            type="button"
            onClick={() => {
              setSuccessResult(null);
              onClose();
            }}
            disabled={submitting}
            aria-label="Close modal"
            className="crm-icon-btn"
          >
            <X weight="bold" size={16} />
          </button>
        </div>

        {successResult ? (
          <div className="crm-modal-body text-center space-y-4 py-8">
            <CheckCircle aria-hidden="true" weight="fill" size={28} className="mx-auto text-emerald-600" />
            <div>
              <h4 className="text-sm font-semibold text-slate-900">Website Inquiry Added</h4>
              <p className="mt-1 text-xs text-slate-600">
                <strong>{successResult.name}</strong> ({successResult.company_name}) was added to Leads with a 24-hour call reminder.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSuccessResult(null);
                onClose();
              }}
              className="crm-btn-primary"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSimulateWebhook} className="flex flex-col flex-1 min-h-0">
            <div className="crm-modal-body space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="web-contact" className="crm-label">
                    Contact Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="web-contact"
                    type="text"
                    required
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    className="crm-input w-full"
                  />
                </div>
                <div>
                  <label htmlFor="web-company" className="crm-label">
                    Company <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="web-company"
                    type="text"
                    required
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    className="crm-input w-full"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="web-phone" className="crm-label">
                    Phone <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="web-phone"
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="crm-input w-full font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="web-email" className="crm-label">Email</label>
                  <input
                    id="web-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="crm-input w-full"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="web-city" className="crm-label">City</label>
                  <input
                    id="web-city"
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="crm-input w-full"
                  />
                </div>
                <div>
                  <label htmlFor="web-pan" className="crm-label">Company PAN</label>
                  <input
                    id="web-pan"
                    type="text"
                    value={panNumber}
                    onChange={(e) => setPanNumber(e.target.value)}
                    className="crm-input w-full font-mono tabular-nums"
                  />
                </div>
              </div>

              <div>
                <span className="crm-label">Services Interested</span>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      'AWS resale/billing',
                      'DevOps/migration',
                      'Training',
                      'HulakZen',
                    ] as LeadInterest[]
                  ).map((interest) => {
                    const isSelected = interests.includes(interest);
                    return (
                      <button
                        key={interest}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => toggleInterest(interest)}
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                          isSelected
                            ? 'border-blue-600 bg-blue-50 text-blue-700'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {interest}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label htmlFor="web-message" className="crm-label">Message</label>
                <textarea
                  id="web-message"
                  rows={2}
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
                <span>Consent given for follow-up communications (Privacy Act 2075).</span>
              </label>
            </div>

            <div className="crm-modal-footer">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="crm-btn-secondary"
              >
                Cancel
              </button>
              <button type="submit" disabled={submitting} className="crm-btn-primary">
                {submitting && (
                  <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>{submitting ? 'Adding...' : 'Add Inquiry'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
