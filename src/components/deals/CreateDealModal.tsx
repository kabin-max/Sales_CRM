import React, { useState, useEffect } from 'react';
import { X, Handshake, CircleNotch, Plus, Calendar, Clock, Buildings } from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { Client, CurrencyCode, DealStage, DEAL_STAGES } from '../../types/crm';
import { toBikramSambat } from '../../lib/nepalCalendar';

interface CreateDealModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: () => void;
  defaultClientId?: string;
  defaultStage?: DealStage;
}

export const CreateDealModal: React.FC<CreateDealModalProps> = ({
  isOpen,
  onClose,
  onCreated,
  defaultClientId,
  defaultStage = DealStage.NEW,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [clients, setClients] = useState<Client[]>([]);
  const [loading, setLoading] = useState(false);

  const [title, setTitle] = useState('');
  const [clientId, setClientId] = useState(defaultClientId || '');
  const [value, setValue] = useState<number | ''>('');
  const [currency, setCurrency] = useState<CurrencyCode>(CurrencyCode.NPR);
  const [stage, setStage] = useState<DealStage>(defaultStage);
  const [businessLine, setBusinessLine] = useState<'Digo Solution' | 'Digo Academy' | 'HulakZen'>('Digo Solution');
  const [dealType, setDealType] = useState<'one_time' | 'monthly_recurring' | 'per_seat'>('one_time');
  const [expectedCloseDate, setExpectedCloseDate] = useState('');
  const [nextStep, setNextStep] = useState('Schedule discovery call & technical assessment');
  const [nextStepDate, setNextStepDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 2);
    return d.toISOString().split('T')[0];
  });
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (isOpen) {
      crmStore.getClients().then(setClients);
      if (defaultClientId) setClientId(defaultClientId);
      if (defaultStage) setStage(defaultStage);
    }
  }, [isOpen, defaultClientId, defaultStage]);

  if (!isOpen) return null;

  const isOpenStage = stage !== DealStage.WON && stage !== DealStage.LOST;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast('Please provide a deal title', 'error');
      return;
    }
    if (!clientId) {
      showToast('Please select an associated client', 'error');
      return;
    }
    if (value === '' || Number(value) < 0) {
      showToast('Please provide a valid deal value', 'error');
      return;
    }
    // CRM Invariant from Requirements (Page 7 & 19): "No open deal can be saved without a next step and a next step date"
    if (isOpenStage && (!nextStep.trim() || !nextStepDate)) {
      showToast('A next step and next step date are mandatory for all open deals (CRM Rule).', 'error');
      return;
    }

    try {
      setLoading(true);
      await crmStore.createDeal({
        title: title.trim(),
        clientId,
        ownerId: user?.id || '',
        value: Number(value),
        currency,
        stage,
        business_line: businessLine,
        deal_type: dealType,
        next_step: nextStep.trim(),
        next_step_date: nextStepDate,
        expectedCloseDate: expectedCloseDate ? expectedCloseDate : undefined,
        notes: notes.trim() || undefined,
      });

      showToast('Deal created successfully', 'success');
      onCreated();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to create deal';
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const bsNextDate = nextStepDate ? toBikramSambat(nextStepDate) : null;
  const bsCloseDate = expectedCloseDate ? toBikramSambat(expectedCloseDate) : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 animate-in fade-in duration-150">
      <div
        className="relative w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
              <Handshake weight="bold" size={20} />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Create New Deal</h3>
              <p className="caption-5 text-slate-700">Add a high-value opportunity to the sales pipeline</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
          >
            <X weight="bold" size={16} />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Deal Title <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Digo Enterprise Cloud Retainer"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Client Account <span className="text-rose-500">*</span>
            </label>
            <select
              required
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="">Select a registered client...</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.company ? `(${c.company})` : ''} - {c.phone}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Business Line <span className="text-rose-500">*</span>
              </label>
              <select
                value={businessLine}
                onChange={(e) => setBusinessLine(e.target.value as any)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="Digo Solution">Digo Solution (AWS Resale & DevOps)</option>
                <option value="Digo Academy">Digo Academy (Training)</option>
                <option value="HulakZen">HulakZen (SaaS / WhatsApp & Email)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Deal Type</label>
              <select
                value={dealType}
                onChange={(e) => setDealType(e.target.value as any)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="one_time">One-time Contract</option>
                <option value="monthly_recurring">Monthly Recurring (MRR)</option>
                <option value="per_seat">Per Seat (Academy)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Value <span className="text-rose-500">*</span>
              </label>
              <input
                type="number"
                min="0"
                step="any"
                required
                value={value}
                onChange={(e) => setValue(e.target.value === '' ? '' : Number(e.target.value))}
                placeholder="e.g. 250000"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Currency</label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                <option value={CurrencyCode.NPR}>NPR (Rs.)</option>
                <option value={CurrencyCode.USD}>USD ($)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Initial Stage</label>
              <select
                value={stage}
                onChange={(e) => setStage(e.target.value as DealStage)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                {DEAL_STAGES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Expected Close
                {bsCloseDate && (
                  <span className="text-[10px] text-blue-600 font-normal ml-1">
                    ({bsCloseDate.formattedEn})
                  </span>
                )}
              </label>
              <input
                type="date"
                value={expectedCloseDate}
                onChange={(e) => setExpectedCloseDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          </div>

          {/* CRM Mandatory Invariant: Next Step & Next Step Date (Pages 7 & 19 of Requirements) */}
          {isOpenStage && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-blue-900 flex items-center gap-1.5">
                  <Clock weight="bold" className="text-blue-600" />
                  <span>Mandatory Next Step & Date</span>
                </span>
                <span className="text-[10px] uppercase font-bold tracking-wider text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded">
                  Required by CRM Policy
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Next Action <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={nextStep}
                    onChange={(e) => setNextStep(e.target.value)}
                    placeholder="e.g. Present AWS architecture proposal"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Next Step Date <span className="text-rose-500">*</span>
                    {bsNextDate && (
                      <span className="text-[10px] text-blue-600 font-normal ml-1">
                        ({bsNextDate.formattedEn})
                      </span>
                    )}
                  </label>
                  <input
                    type="date"
                    required
                    value={nextStepDate}
                    onChange={(e) => setNextStepDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Scope & Notes</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Initial requirements, key stakeholders, proposal deliverables..."
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 resize-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50 transition-colors"
            >
              {loading ? (
                <>
                  <CircleNotch weight="bold" className="h-4 w-4 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Plus weight="bold" size={14} />
                  <span>Create Deal</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
