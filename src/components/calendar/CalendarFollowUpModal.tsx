import React, { useEffect, useMemo, useState } from 'react';
import { X } from '@phosphor-icons/react';
import type { ActivityType, Lead } from '@/types/crm';

export interface CalendarFollowUpModalProps {
  isOpen: boolean;
  date: string;
  leads: Lead[];
  onClose: () => void;
  onSubmit: (input: {
    leadId: string;
    dueAt: string;
    type: ActivityType;
    notes: string;
  }) => Promise<void>;
}

const TYPES: Array<{ value: ActivityType; label: string }> = [
  { value: 'call', label: 'Call' },
  { value: 'meeting', label: 'Meeting' },
  { value: 'follow_up', label: 'WhatsApp' },
  { value: 'email', label: 'Email' },
  { value: 'note', label: 'Other' },
];

export const CalendarFollowUpModal: React.FC<CalendarFollowUpModalProps> = ({
  isOpen,
  date,
  leads,
  onClose,
  onSubmit,
}) => {
  const [leadId, setLeadId] = useState('');
  const [time, setTime] = useState('10:00');
  const [type, setType] = useState<ActivityType>('call');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (isOpen) {
      setLeadId(leads[0]?.id || '');
      setTime('10:00');
      setType('call');
      setNotes('');
      setError(null);
      setSearch('');
    }
  }, [isOpen, leads]);

  const filteredLeads = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return leads;
    return leads.filter(
      (lead) =>
        lead.name.toLowerCase().includes(q) || lead.company_name.toLowerCase().includes(q)
    );
  }, [leads, search]);

  if (!isOpen) return null;

  const handleSubmit = async () => {
    if (!leadId) {
      setError('Select a lead for this follow-up.');
      return;
    }
    if (!/^\d{2}:\d{2}$/.test(time)) {
      setError('Select a valid time (HH:MM).');
      return;
    }
    try {
      setSaving(true);
      setError(null);
      await onSubmit({
        leadId,
        dueAt: `${date}T${time}`,
        type,
        notes: notes.trim(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to schedule follow-up');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="crm-modal-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        className="crm-modal max-w-md"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="crm-modal-header">
          <h3 className="text-sm font-semibold text-slate-900">New follow-up · {date}</h3>
          <button type="button" className="crm-icon-btn" onClick={onClose} aria-label="Close">
            <X weight="bold" size={16} />
          </button>
        </div>
        <div className="crm-modal-body space-y-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Lead</label>
            <input
              className="crm-input text-xs w-full mb-1"
              placeholder="Search lead…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <select
              className="crm-input text-xs w-full"
              value={leadId}
              onChange={(event) => setLeadId(event.target.value)}
            >
              <option value="">Select lead…</option>
              {filteredLeads.map((lead) => (
                <option key={lead.id} value={lead.id}>
                  {lead.name} · {lead.company_name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Time</label>
              <input
                type="time"
                className="crm-input text-xs w-full"
                value={time}
                onChange={(event) => setTime(event.target.value)}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Type</label>
              <select
                className="crm-input text-xs w-full"
                value={type}
                onChange={(event) => setType(event.target.value as ActivityType)}
              >
                {TYPES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Note</label>
            <textarea
              className="crm-input text-xs w-full"
              rows={3}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="What needs to happen?"
            />
          </div>
          {error && <p className="text-xs text-rose-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="crm-btn-ghost text-xs" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="crm-btn-primary text-xs"
              onClick={handleSubmit}
              disabled={saving}
            >
              {saving ? 'Saving…' : 'Schedule follow-up'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CalendarFollowUpModal;