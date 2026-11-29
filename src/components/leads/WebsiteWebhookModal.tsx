import React, { useState } from 'react';
import {
  X,
  Globe,
  Lightning,
  CheckCircle,
  CircleNotch,
  ShieldCheck,
  PaperPlaneRight,
  UserCheck,
} from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useToast } from '../../context/ToastContext';
import { LeadInterest, LeadSource } from '../../types/crm';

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
  const [successResult, setSuccessResult] = useState<any | null>(null);

  // Form Fields simulating digosolution.com/contact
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

  if (!isOpen) return null;

  const handleSimulateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSubmitting(true);

      // 1. Simulate webhook POST to /api/webhooks/website-lead
      // Auto-assigns by business line, sends 5-min acknowledgement, creates 24h task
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

      // 2. Simulate 24-hour call task auto-provisioning
      await crmStore.createActivity({
        client_id: newLead.id,
        type: 'follow_up',
        title: `[Automated SLA] Call website lead within 24 hours: ${contactName}`,
        summary: `[Automated SLA] Call website lead within 24 hours: ${contactName}`,
        description: `Lead arrived via digosolution.com webhook. Interests: ${interests.join(', ')}`,
        isCompleted: false,
        activityDate: new Date(Date.now() + 24 * 3600000).toISOString(),
      });

      setSuccessResult(newLead);
      showToast('Website webhook received! Lead auto-assigned and 24h task scheduled.', 'success');
      onLeadReceived();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Webhook ingestion failed';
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 animate-in fade-in duration-150">
      <div
        className="relative w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-gradient-to-r from-emerald-50 via-teal-50 to-white">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm shadow-emerald-500/20">
              <Globe weight="bold" size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900">Website Lead Ingestion Webhook</h3>
                <span className="rounded bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider">
                  Live Webhook
                </span>
              </div>
              <p className="caption-5 text-slate-600">
                Simulates incoming leads from digosolution.com/contact (Page 5 & 7 Requirements)
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
          >
            <X weight="bold" size={16} />
          </button>
        </div>

        {/* SLA Information Banner */}
        <div className="border-b border-emerald-100 bg-emerald-50/50 px-6 py-2.5 flex items-center gap-2 text-xs text-emerald-900">
          <ShieldCheck weight="bold" className="text-emerald-600 shrink-0 h-4 w-4" />
          <span>
            <strong>Automatic SLA:</strong> Webhook triggers automated acknowledgement email, owner routing, and a 24-hour call task.
          </span>
        </div>

        {/* Form Body */}
        {successResult ? (
          <div className="p-8 text-center space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
              <CheckCircle weight="fill" size={32} />
            </div>
            <div>
              <h4 className="text-lg font-bold text-slate-900">Lead Ingested Successfully!</h4>
              <p className="text-xs text-slate-600 mt-1 max-w-sm mx-auto">
                Lead <strong>{successResult.contact_name}</strong> from <strong>{successResult.company_name}</strong> has been added to the Leads registry and assigned to active sales rotation.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-left text-xs font-mono space-y-1">
              <div>• Status: <span className="text-emerald-600 font-bold">New (24h SLA Active)</span></div>
              <div>• Automated Task: <span className="text-blue-600">Call within 24 hours</span></div>
              <div>• Source: <span className="text-slate-800">digosolution.com Webhook</span></div>
            </div>
            <button
              onClick={() => {
                setSuccessResult(null);
                onClose();
              }}
              className="w-full rounded-xl bg-slate-900 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors"
            >
              Done & Return to Leads
            </button>
          </div>
        ) : (
          <form onSubmit={handleSimulateWebhook} className="p-6 space-y-3.5 overflow-y-auto max-h-[70vh]">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Contact Person <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Company Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Nepal Phone <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="98XXXXXXXX"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono text-slate-900 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">City</label>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Company PAN</label>
                <input
                  type="text"
                  value={panNumber}
                  onChange={(e) => setPanNumber(e.target.value)}
                  placeholder="9-digit tax ID"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono text-slate-900 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            {/* Interest Tags */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Service Interests (Multi-select)
              </label>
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
                      onClick={() => toggleInterest(interest)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                        isSelected
                          ? 'bg-emerald-600 text-white font-semibold'
                          : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {interest}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Marketing Consent Under Nepal Privacy Act */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={marketingConsent}
                  onChange={(e) => setMarketingConsent(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span className="text-[11px] text-slate-700 leading-tight">
                  Customer ticked marketing consent under Nepal Individual Privacy Act 2075. Allows follow-up email and WhatsApp communications.
                </span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Customer Message</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none resize-none"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 transition-colors"
              >
                {submitting ? (
                  <>
                    <CircleNotch weight="bold" className="h-4 w-4 animate-spin" />
                    <span>Transmitting Webhook...</span>
                  </>
                ) : (
                  <>
                    <Lightning weight="bold" size={14} />
                    <span>Simulate Webhook Trigger</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
