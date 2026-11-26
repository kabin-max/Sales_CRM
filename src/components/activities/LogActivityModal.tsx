import React, { useState, useEffect } from 'react';
import { X, PhoneCall, CalendarBlank, CircleNotch, Plus } from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { ActivityType, Client, Deal } from '../../types/crm';

interface LogActivityModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLogged: () => void;
  defaultClientId?: string;
  defaultDealId?: string;
}

export const LogActivityModal: React.FC<LogActivityModalProps> = ({
  isOpen,
  onClose,
  onLogged,
  defaultClientId,
  defaultDealId,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(false);
  const [clients, setClients] = useState<Client[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);

  const [type, setType] = useState<ActivityType>(ActivityType.CALL);
  const [clientId, setClientId] = useState(defaultClientId || '');
  const [dealId, setDealId] = useState(defaultDealId || '');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [durationMinutes, setDurationMinutes] = useState<number | ''>(15);

  // Next follow up scheduling
  const [scheduleFollowUp, setScheduleFollowUp] = useState(false);
  const [followUpDate, setFollowUpDate] = useState('');
  const [followUpTitle, setFollowUpTitle] = useState('');

  useEffect(() => {
    if (isOpen) {
      crmStore.getClients().then(setClients);
      crmStore.getDeals().then(setDeals);
      if (defaultClientId) setClientId(defaultClientId);
      if (defaultDealId) setDealId(defaultDealId);
    }
  }, [isOpen, defaultClientId, defaultDealId]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast('Activity title or subject is required', 'error');
      return;
    }
    if (!clientId) {
      showToast('Please select a client account', 'error');
      return;
    }

    try {
      setLoading(true);
      await crmStore.createActivity({
        type,
        clientId,
        dealId: dealId || undefined,
        performedBy: user?.id || '',
        title: title.trim(),
        description: description.trim() || undefined,
        durationMinutes: durationMinutes ? Number(durationMinutes) : undefined,
        activityDate: new Date().toISOString(),
      });

      // If scheduled follow-up
      if (scheduleFollowUp && followUpDate) {
        await crmStore.createActivity({
          type: ActivityType.FOLLOW_UP,
          clientId,
          dealId: dealId || undefined,
          performedBy: user?.id || '',
          title: followUpTitle.trim() || `Follow up: ${title.trim()}`,
          activityDate: new Date(followUpDate).toISOString(),
          isCompleted: false,
        });
      }

      showToast('Sales activity logged and metrics updated', 'success');
      onLogged();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to log activity';
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const filteredDeals = clientId
    ? deals.filter((d) => d.clientId === clientId)
    : deals;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 animate-in fade-in duration-150">
      <div
        className="relative w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-purple-50 text-purple-600">
              <PhoneCall weight="bold" size={20} />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Log Sales Activity</h3>
              <p className="caption-5 text-slate-700">Auto-tallies towards your daily progress and client record</p>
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
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Activity Type</label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as ActivityType)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                <option value={ActivityType.CALL}>Phone Call</option>
                <option value={ActivityType.MEETING}>Client Meeting (In-Person / Zoom)</option>
                <option value={ActivityType.NOTE}>Internal Note / WhatsApp Update</option>
                <option value={ActivityType.EMAIL}>Email Sent</option>
                <option value={ActivityType.FOLLOW_UP}>Scheduled Follow-up</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Duration (Minutes)</label>
              <input
                type="number"
                min="1"
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value === '' ? '' : Number(e.target.value))}
                placeholder="e.g. 15"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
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
                <option value="">Select client...</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.company ? `(${c.company})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Linked Deal (Optional)</label>
              <select
                value={dealId}
                onChange={(e) => setDealId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="">No linked deal</option>
                {filteredDeals.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Summary / Subject <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Demo review of enterprise quotation"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Key Discussion Points</label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Customer feedback, budget confirmation, objections addressed..."
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 resize-none"
            />
          </div>

          {/* Schedule Next Follow-up Checkbox */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3 space-y-2">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={scheduleFollowUp}
                onChange={(e) => setScheduleFollowUp(e.target.checked)}
                className="rounded text-blue-600 focus:ring-blue-500 h-4 w-4"
              />
              <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                <CalendarBlank weight="bold" className="text-blue-600" />
                Schedule next follow-up action
              </span>
            </label>

            {scheduleFollowUp && (
              <div className="grid grid-cols-2 gap-2 pt-2 animate-in fade-in duration-100">
                <div>
                  <input
                    type="date"
                    required={scheduleFollowUp}
                    value={followUpDate}
                    onChange={(e) => setFollowUpDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <input
                    type="text"
                    value={followUpTitle}
                    onChange={(e) => setFollowUpTitle(e.target.value)}
                    placeholder="Follow up action..."
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>
            )}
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
              className="flex items-center gap-1.5 rounded-xl bg-purple-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-purple-700 disabled:opacity-50 transition-colors"
            >
              {loading ? (
                <>
                  <CircleNotch weight="bold" className="h-4 w-4 animate-spin" />
                  <span>Logging...</span>
                </>
              ) : (
                <>
                  <Plus weight="bold" size={14} />
                  <span>Log Activity</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
