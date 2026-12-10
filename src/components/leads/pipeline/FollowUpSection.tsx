import React, { useState } from 'react';
import { CalendarBlank, Check, Clock, Plus } from '@phosphor-icons/react';
import type { Activity, ActivityType } from '@/types/crm';
import { formatKathmanduDateTime } from '@/lib/formatters';

const FOLLOW_UP_TYPES: Array<{ value: ActivityType; label: string }> = [
  { value: 'call', label: 'Call' },
  { value: 'meeting', label: 'Meeting' },
  { value: 'follow_up', label: 'WhatsApp' },
  { value: 'email', label: 'Email' },
  { value: 'note', label: 'Other' },
];

export interface FollowUpSectionProps {
  followUps: Activity[];
  disabled?: boolean;
  onSchedule: (input: { dueAt: string; type: ActivityType; notes: string }) => Promise<void>;
  onComplete: (
    activityId: string,
    input: { outcome?: string; next?: { dueAt: string; type: ActivityType; notes: string } }
  ) => Promise<void>;
}

export const FollowUpSection: React.FC<FollowUpSectionProps> = ({
  followUps,
  disabled = false,
  onSchedule,
  onComplete,
}) => {
  const [dueAt, setDueAt] = useState('');
  const [type, setType] = useState<ActivityType>('call');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState('');
  const [nextDueAt, setNextDueAt] = useState('');
  const [nextNotes, setNextNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  const upcoming = followUps.filter((item) => !item.completed_at);
  const past = followUps.filter((item) => Boolean(item.completed_at));

  const submitNew = async () => {
    if (!dueAt) {
      setError('Select a follow-up date and time.');
      return;
    }
    try {
      setSaving(true);
      setError(null);
      await onSchedule({ dueAt, type, notes: notes.trim() });
      setDueAt('');
      setNotes('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to schedule follow-up');
    } finally {
      setSaving(false);
    }
  };

  const submitComplete = async (activityId: string) => {
    try {
      setSaving(true);
      setError(null);
      await onComplete(activityId, {
        outcome: outcome.trim() || undefined,
        next: nextDueAt
          ? { dueAt: nextDueAt, type, notes: nextNotes.trim() }
          : undefined,
      });
      setCompletingId(null);
      setOutcome('');
      setNextDueAt('');
      setNextNotes('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to complete follow-up');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold text-slate-800">Follow-ups</h3>

      {!disabled && (
        <div className="rounded-lg border border-slate-200 p-3 space-y-2 bg-slate-50">
          <div className="grid grid-cols-2 gap-2">
            <input
              type="datetime-local"
              className="crm-input text-xs"
              value={dueAt}
              onChange={(event) => setDueAt(event.target.value)}
              aria-label="Follow-up date and time"
            />
            <select
              className="crm-input text-xs"
              value={type}
              onChange={(event) => setType(event.target.value as ActivityType)}
              aria-label="Follow-up type"
            >
              {FOLLOW_UP_TYPES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <textarea
            className="crm-input text-xs w-full"
            rows={2}
            placeholder="Follow-up note…"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
          {error && <p className="text-xs text-rose-600">{error}</p>}
          <button
            type="button"
            className="crm-btn-primary inline-flex items-center gap-1 text-xs"
            onClick={submitNew}
            disabled={saving}
          >
            <Plus size={13} />
            Add follow-up
          </button>
        </div>
      )}

      <div className="space-y-2">
        <h4 className="text-xs font-semibold text-slate-500 uppercase">Upcoming</h4>
        {upcoming.length === 0 && (
          <p className="text-xs text-slate-400">No upcoming follow-ups.</p>
        )}
        {upcoming.map((item) => (
          <div key={item.id} className="rounded-lg border border-slate-200 p-2.5 bg-white">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-medium text-slate-800">{item.summary}</div>
                <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                  <Clock size={11} />
                  {formatKathmanduDateTime(item.due_at || item.occurred_at)}
                  <span className="capitalize">· {item.type.replace('_', ' ')}</span>
                </div>
                {item.notes && <p className="text-[11px] text-slate-600 mt-1">{item.notes}</p>}
              </div>
              {!disabled && (
                <button
                  type="button"
                  className="crm-btn-secondary text-[11px] shrink-0 inline-flex items-center gap-1"
                  onClick={() => setCompletingId(completingId === item.id ? null : item.id)}
                >
                  <Check size={11} />
                  Done
                </button>
              )}
            </div>
            {completingId === item.id && (
              <div className="mt-2 space-y-2 border-t border-slate-100 pt-2">
                <input
                  className="crm-input text-xs w-full"
                  placeholder="Outcome (optional)"
                  value={outcome}
                  onChange={(event) => setOutcome(event.target.value)}
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="datetime-local"
                    className="crm-input text-xs"
                    value={nextDueAt}
                    onChange={(event) => setNextDueAt(event.target.value)}
                    aria-label="Next follow-up date"
                  />
                  <input
                    className="crm-input text-xs"
                    placeholder="Next note (optional)"
                    value={nextNotes}
                    onChange={(event) => setNextNotes(event.target.value)}
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="crm-btn-primary text-[11px]"
                    onClick={() => submitComplete(item.id)}
                    disabled={saving}
                  >
                    Mark done{nextDueAt ? ' & schedule next' : ''}
                  </button>
                  <button
                    type="button"
                    className="crm-btn-ghost text-[11px]"
                    onClick={() => setCompletingId(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="space-y-2">
        <h4 className="text-xs font-semibold text-slate-500 uppercase">History</h4>
        {past.length === 0 && (
          <p className="text-xs text-slate-400">No completed follow-ups yet.</p>
        )}
        {past.map((item) => (
          <div key={item.id} className="rounded-lg border border-slate-100 p-2.5 bg-slate-50">
            <div className="text-xs font-medium text-slate-700 flex items-center gap-1">
              <CalendarBlank size={11} />
              {item.summary}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {formatKathmanduDateTime(item.completed_at || item.due_at || item.occurred_at)}
              {item.outcome ? ` · ${item.outcome}` : ''}
            </div>
            {item.notes && <p className="text-[11px] text-slate-500 mt-1">{item.notes}</p>}
          </div>
        ))}
      </div>
    </section>
  );
};

export default FollowUpSection;
