import React, { useState } from 'react';
import { Trash, NotePencil, ClockCounterClockwise } from '@phosphor-icons/react';
import type { LeadNote, LeadTimelineItem, Profile } from '@/types/crm';
import { formatKathmanduDateTime, getInitials } from '@/lib/formatters';

export interface ActivityTimelineProps {
  notes: LeadNote[];
  activities: LeadTimelineItem[];
  profilesById: Map<string, Profile>;
  currentActorId?: string;
  readOnly?: boolean;
  onAddNote: (body: string) => Promise<void>;
  onDeleteNote: (noteId: string) => Promise<void>;
}

export const ActivityTimeline: React.FC<ActivityTimelineProps> = ({
  notes,
  activities,
  profilesById,
  currentActorId,
  readOnly = false,
  onAddNote,
  onDeleteNote,
}) => {
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submitNote = async () => {
    if (!body.trim()) {
      setError('Write a note before saving.');
      return;
    }
    try {
      setSaving(true);
      setError(null);
      await onAddNote(body);
      setBody('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save note');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold text-slate-800">Notes & activity</h3>

      {!readOnly && (
        <div className="rounded-lg border border-slate-200 p-3 bg-slate-50 space-y-2">
          <textarea
            className="crm-input text-xs w-full"
            rows={3}
            placeholder="Add a note for the team…"
            value={body}
            onChange={(event) => setBody(event.target.value)}
          />
          {error && <p className="text-xs text-rose-600">{error}</p>}
          <button
            type="button"
            className="crm-btn-primary text-xs inline-flex items-center gap-1"
            onClick={submitNote}
            disabled={saving}
          >
            <NotePencil size={13} />
            Add note
          </button>
        </div>
      )}

      {notes.length > 0 && (
        <div className="space-y-2">
          {notes.map((note) => {
            const author = profilesById.get(note.author_id);
            return (
              <div key={note.id} className="rounded-lg border border-slate-200 p-3 bg-white">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="h-6 w-6 rounded-full bg-sky-100 text-sky-700 text-[10px] font-semibold flex items-center justify-center">
                      {getInitials(author?.full_name || 'User')}
                    </span>
                    <div>
                      <div className="text-xs font-medium text-slate-800">
                        {author?.full_name || 'Unknown user'}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {formatKathmanduDateTime(note.created_at)}
                      </div>
                    </div>
                  </div>
                  {!readOnly && note.author_id === currentActorId && (
                    <button
                      type="button"
                      className="text-slate-400 hover:text-rose-600"
                      onClick={() => onDeleteNote(note.id)}
                      title="Delete note"
                    >
                      <Trash size={13} />
                    </button>
                  )}
                </div>
                <p className="text-xs text-slate-700 mt-2 whitespace-pre-wrap">{note.body}</p>
              </div>
            );
          })}
        </div>
      )}

      <div className="space-y-2">
        <h4 className="text-xs font-semibold text-slate-500 uppercase flex items-center gap-1">
          <ClockCounterClockwise size={12} />
          Activity
        </h4>
        {activities.length === 0 && (
          <p className="text-xs text-slate-400">No activity recorded yet.</p>
        )}
        {activities.map((item) => {
          const actor = profilesById.get(item.actor_id);
          return (
            <div key={item.id} className="flex gap-2 text-[11px]">
              <span className="mt-1 h-1.5 w-1.5 rounded-full bg-slate-300 shrink-0" />
              <div>
                <p className="text-slate-600">
                  <span className="font-medium text-slate-700">
                    {actor?.full_name || 'System'}
                  </span>{' '}
                  {item.body}
                </p>
                <p className="text-slate-400">{formatKathmanduDateTime(item.created_at)}</p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};

export default ActivityTimeline;