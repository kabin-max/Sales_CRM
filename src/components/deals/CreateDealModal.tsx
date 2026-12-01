import React, { useState, useEffect } from 'react';
import { X, CircleNotch } from '@phosphor-icons/react';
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

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, loading, onClose]);

  if (!isOpen) return null;

  const isOpenStage = stage !== DealStage.WON && stage !== DealStage.LOST;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast('Deal title is required', 'error');
      return;
    }
    if (!clientId) {
      showToast('Select a client', 'error');
      return;
    }
    if (value === '' || Number(value) < 0) {
      showToast('Enter a valid deal value', 'error');
      return;
    }
    if (isOpenStage && (!nextStep.trim() || !nextStepDate)) {
      showToast('Next step and next step date are required for open deals', 'error');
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

      showToast('Deal created', 'success');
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
    <div className="crm-modal-backdrop" onClick={() => !loading && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-deal-title"
        className="crm-modal max-w-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <h3 id="create-deal-title" className="text-sm font-semibold text-slate-900">
            New Deal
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
            <div>
              <label htmlFor="deal-title" className="crm-label">
                Deal Title <span className="text-rose-500">*</span>
              </label>
              <input
                id="deal-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Digo Enterprise Cloud Retainer"
                className="crm-input w-full"
              />
            </div>

            <div>
              <label htmlFor="deal-client" className="crm-label">
                Client <span className="text-rose-500">*</span>
              </label>
              <select
                id="deal-client"
                required
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className="crm-select w-full"
              >
                <option value="">Select client...</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.company ? `(${c.company})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="deal-line" className="crm-label">
                  Business Line <span className="text-rose-500">*</span>
                </label>
                <select
                  id="deal-line"
                  value={businessLine}
                  onChange={(e) =>
                    setBusinessLine(e.target.value as 'Digo Solution' | 'Digo Academy' | 'HulakZen')
                  }
                  className="crm-select w-full"
                >
                  <option value="Digo Solution">Digo Solution (AWS &amp; DevOps)</option>
                  <option value="Digo Academy">Digo Academy (Training)</option>
                  <option value="HulakZen">HulakZen (SaaS)</option>
                </select>
              </div>
              <div>
                <label htmlFor="deal-type" className="crm-label">Billing Type</label>
                <select
                  id="deal-type"
                  value={dealType}
                  onChange={(e) =>
                    setDealType(e.target.value as 'one_time' | 'monthly_recurring' | 'per_seat')
                  }
                  className="crm-select w-full"
                >
                  <option value="one_time">One-time</option>
                  <option value="monthly_recurring">Monthly Recurring</option>
                  <option value="per_seat">Per Seat</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2">
                <label htmlFor="deal-value" className="crm-label">
                  Value <span className="text-rose-500">*</span>
                </label>
                <input
                  id="deal-value"
                  type="number"
                  min="0"
                  step="any"
                  required
                  value={value}
                  onChange={(e) => setValue(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder="250000"
                  className="crm-input w-full font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="deal-currency" className="crm-label">Currency</label>
                <select
                  id="deal-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                  className="crm-select w-full"
                >
                  <option value={CurrencyCode.NPR}>NPR</option>
                  <option value={CurrencyCode.USD}>USD</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="deal-stage" className="crm-label">Stage</label>
                <select
                  id="deal-stage"
                  value={stage}
                  onChange={(e) => setStage(e.target.value as DealStage)}
                  className="crm-select w-full"
                >
                  {DEAL_STAGES.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="deal-close" className="crm-label">
                  Expected Close
                  {bsCloseDate && (
                    <span className="ml-1 text-[11px] font-normal text-slate-400">
                      ({bsCloseDate.formattedEn})
                    </span>
                  )}
                </label>
                <input
                  id="deal-close"
                  type="date"
                  value={expectedCloseDate}
                  onChange={(e) => setExpectedCloseDate(e.target.value)}
                  className="crm-input w-full tabular-nums"
                />
              </div>
            </div>

            {isOpenStage && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <div>
                  <label htmlFor="deal-next-step" className="crm-label">
                    Next Action <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="deal-next-step"
                    type="text"
                    required
                    value={nextStep}
                    onChange={(e) => setNextStep(e.target.value)}
                    placeholder="Present architecture proposal"
                    className="crm-input w-full"
                  />
                </div>
                <div>
                  <label htmlFor="deal-next-date" className="crm-label">
                    Next Action Date <span className="text-rose-500">*</span>
                    {bsNextDate && (
                      <span className="ml-1 text-[11px] font-normal text-slate-400">
                        ({bsNextDate.formattedEn})
                      </span>
                    )}
                  </label>
                  <input
                    id="deal-next-date"
                    type="date"
                    required
                    value={nextStepDate}
                    onChange={(e) => setNextStepDate(e.target.value)}
                    className="crm-input w-full tabular-nums"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="deal-notes" className="crm-label">Notes</label>
              <textarea
                id="deal-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Requirements or key stakeholders..."
                className="crm-textarea"
              />
            </div>
          </div>

          <div className="crm-modal-footer">
            <button type="button" onClick={onClose} disabled={loading} className="crm-btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={loading} className="crm-btn-primary">
              {loading && <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />}
              <span>{loading ? 'Saving...' : 'Create Deal'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
