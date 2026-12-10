import React, { useState, useEffect } from 'react';
import { X, CircleNotch } from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { ActivityType, Client, Deal, Lead } from '../../types/crm';
import { buildKathmanduDateTimeIso, getKathmanduDateString } from '../../lib/formatters';

interface LogActivityModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLogged: () => void;
  defaultClientId?: string;
  defaultLeadId?: string;
  defaultDealId?: string;
  defaultType?: ActivityType;
  defaultDate?: string;
  scheduleMode?: boolean;
}

type TargetType = 'lead' | 'client';

export const LogActivityModal: React.FC<LogActivityModalProps> = ({
  isOpen,
  onClose,
  onLogged,
  defaultClientId,
  defaultLeadId,
  defaultDealId,
  defaultType,
  defaultDate,
  scheduleMode = false,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [loading, setLoading] = useState(false);
  const [clients, setClients] = useState<Client[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [targetType, setTargetType] = useState<TargetType>(defaultLeadId ? 'lead' : 'client');
  const [type, setType] = useState<ActivityType>(defaultType || ActivityType.CALL);
  const [clientId, setClientId] = useState(defaultClientId || '');
  const [leadId, setLeadId] = useState(defaultLeadId || '');
  const [dealId, setDealId] = useState(defaultDealId || '');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [durationMinutes, setDurationMinutes] = useState<number | ''>(15);
  const [scheduleFollowUp, setScheduleFollowUp] = useState(true);
  const [followUpDate, setFollowUpDate] = useState(defaultDate || getKathmanduDateString());
  const [followUpTime, setFollowUpTime] = useState('10:00');
  const [followUpTitle, setFollowUpTitle] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    crmStore.getClients().then(setClients).catch(() => setClients([]));
    crmStore.getLeads().then(setLeads).catch(() => setLeads([]));
    crmStore.getDeals().then(setDeals).catch(() => setDeals([]));
    if (defaultClientId) {
      setTargetType('client');
      setClientId(defaultClientId);
    }
    if (defaultLeadId) {
      setTargetType('lead');
      setLeadId(defaultLeadId);
    }
    if (defaultDealId) setDealId(defaultDealId);
    setType(defaultType || ActivityType.CALL);
    setFollowUpDate(defaultDate || getKathmanduDateString());
    setFollowUpTime('10:00');
  }, [isOpen, defaultClientId, defaultLeadId, defaultDealId, defaultType, defaultDate]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, loading, onClose]);

  if (!isOpen) return null;

  const isFollowUpMode = scheduleMode || type === ActivityType.FOLLOW_UP;
  const unconvertedLeads = leads.filter((lead) => lead.status !== 'converted');
  const selectedLead = unconvertedLeads.find((lead) => lead.id === leadId);
  const filteredDeals = clientId ? deals.filter((d) => d.clientId === clientId) : deals;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return showToast('Subject is required', 'error');
    if (targetType === 'lead' && !leadId) return showToast('Please select an unconverted lead', 'error');
    if (targetType === 'client' && !clientId) return showToast('Please select a client', 'error');
    if (isFollowUpMode && !followUpDate) return showToast('Next meeting date is required', 'error');

    try {
      setLoading(true);
      const shouldSchedule = isFollowUpMode || (scheduleFollowUp && Boolean(followUpDate));
      const dueIso = shouldSchedule
        ? buildKathmanduDateTimeIso(followUpDate, followUpTime || '10:00')
        : new Date().toISOString();
      const target = targetType === 'lead' ? { leadId, clientId: undefined } : { leadId: undefined, clientId };

      await crmStore.createActivity({
        type,
        ...target,
        dealId: targetType === 'client' ? dealId || undefined : undefined,
        performedBy: user?.id || '',
        title: title.trim(),
        description: description.trim() || undefined,
        notes: description.trim() || undefined,
        durationMinutes: durationMinutes ? Number(durationMinutes) : undefined,
        activityDate: dueIso,
        isCompleted: shouldSchedule ? false : true,
      });

      if (!isFollowUpMode && scheduleFollowUp && followUpDate) {
        await crmStore.createActivity({
          type: ActivityType.FOLLOW_UP,
          ...target,
          dealId: targetType === 'client' ? dealId || undefined : undefined,
          performedBy: user?.id || '',
          title: followUpTitle.trim() || `Follow up: ${title.trim()}`,
          activityDate: buildKathmanduDateTimeIso(followUpDate, followUpTime || '10:00'),
          isCompleted: false,
        });
      }

      setTitle('');
      setDescription('');
      setFollowUpDate(defaultDate || getKathmanduDateString());
      setFollowUpTime('10:00');
      setFollowUpTitle('');
      setScheduleFollowUp(scheduleMode);
      showToast(shouldSchedule ? 'Follow-up scheduled' : 'Activity logged', 'success');
      onLogged();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to log activity', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="crm-modal-backdrop" onClick={() => !loading && onClose()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="log-activity-title"
        className="crm-modal max-w-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <h3 id="log-activity-title" className="text-sm font-semibold text-slate-900">
            {isFollowUpMode ? 'Add Follow-up' : 'Log Activity'}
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
              <span className="crm-label">
                Follow-up For <span className="text-rose-500">*</span>
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setTargetType('lead')}
                  className={`flex-1 rounded-lg border px-3 py-2 text-xs font-semibold ${
                    targetType === 'lead'
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Lead
                </button>
                <button
                  type="button"
                  onClick={() => setTargetType('client')}
                  className={`flex-1 rounded-lg border px-3 py-2 text-xs font-semibold ${
                    targetType === 'client'
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Client
                </button>
              </div>
            </div>

            {targetType === 'lead' ? (
              <div>
                <label htmlFor="act-lead" className="crm-label">
                  Lead <span className="text-rose-500">*</span>
                </label>
                <select
                  id="act-lead"
                  required
                  value={leadId}
                  onChange={(e) => setLeadId(e.target.value)}
                  className="crm-select w-full"
                >
                  <option value="">Select unconverted lead...</option>
                  {unconvertedLeads.map((lead) => (
                    <option key={lead.id} value={lead.id}>
                      {lead.name} {lead.company_name ? `(${lead.company_name})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="act-client" className="crm-label">
                    Client <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="act-client"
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
                <div>
                  <label htmlFor="act-deal" className="crm-label">Linked Deal</label>
                  <select
                    id="act-deal"
                    value={dealId}
                    onChange={(e) => setDealId(e.target.value)}
                    className="crm-select w-full"
                  >
                    <option value="">None</option>
                    {filteredDeals.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="act-type" className="crm-label">Activity Type</label>
                <select
                  id="act-type"
                  value={type}
                  onChange={(e) => setType(e.target.value as ActivityType)}
                  className="crm-select w-full"
                >
                  <option value={ActivityType.CALL}>Phone Call</option>
                  <option value={ActivityType.MEETING}>Meeting</option>
                  <option value={ActivityType.NOTE}>Note / WhatsApp</option>
                  <option value={ActivityType.EMAIL}>Email</option>
                  <option value={ActivityType.FOLLOW_UP}>Scheduled Follow-up</option>
                </select>
              </div>
              {!isFollowUpMode && (
                <div>
                  <label htmlFor="act-duration" className="crm-label">Duration (mins)</label>
                  <input
                    id="act-duration"
                    type="number"
                    min="1"
                    value={durationMinutes}
                    onChange={(e) =>
                      setDurationMinutes(e.target.value === '' ? '' : Number(e.target.value))
                    }
                    placeholder="15"
                    className="crm-input w-full tabular-nums"
                  />
                </div>
              )}
            </div>

            <div>
              <label htmlFor="act-subject" className="crm-label">
                Subject <span className="text-rose-500">*</span>
              </label>
              <input
                id="act-subject"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Reviewed cloud quotation"
                className="crm-input w-full"
              />
            </div>

            <div>
              <label htmlFor="act-notes" className="crm-label">
                Note {isFollowUpMode && <span className="text-rose-500">*</span>}
              </label>
              <textarea
                id="act-notes"
                rows={3}
                required={isFollowUpMode}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Key outcomes or next steps..."
                className="crm-textarea"
              />
            </div>

            {isFollowUpMode ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="act-due-date" className="crm-label">
                    Next Meeting Date <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="act-due-date"
                    type="date"
                    required
                    value={followUpDate}
                    onChange={(e) => setFollowUpDate(e.target.value)}
                    className="crm-input w-full tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="act-due-time" className="crm-label">
                    Next Meeting Time <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="act-due-time"
                    type="time"
                    required
                    value={followUpTime}
                    onChange={(e) => setFollowUpTime(e.target.value)}
                    className="crm-input w-full tabular-nums"
                  />
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 space-y-2.5">
                <label className="flex items-center gap-2 cursor-pointer select-none text-xs font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={scheduleFollowUp}
                    onChange={(e) => setScheduleFollowUp(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Schedule next follow-up</span>
                </label>
                {scheduleFollowUp && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="date"
                        aria-label="Next follow-up date"
                        required={scheduleFollowUp}
                        value={followUpDate}
                        onChange={(e) => setFollowUpDate(e.target.value)}
                        className="crm-input w-full tabular-nums"
                      />
                      <input
                        type="time"
                        aria-label="Next follow-up time"
                        required={scheduleFollowUp}
                        value={followUpTime}
                        onChange={(e) => setFollowUpTime(e.target.value)}
                        className="crm-input w-full tabular-nums"
                      />
                    </div>
                    <input
                      type="text"
                      aria-label="Next follow-up action"
                      value={followUpTitle}
                      onChange={(e) => setFollowUpTitle(e.target.value)}
                      placeholder="Follow-up action..."
                      className="crm-input w-full"
                    />
                  </div>
                )}
              </div>
            )}

            {selectedLead && (
              <p className="text-[11px] text-slate-500">
                Follow-up stays linked to this lead and moves to the client automatically on conversion.
              </p>
            )}
          </div>

          <div className="crm-modal-footer">
            <button type="button" onClick={onClose} disabled={loading} className="crm-btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={loading} className="crm-btn-primary">
              {loading && <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />}
              <span>{loading ? 'Saving...' : isFollowUpMode ? 'Save Follow-up' : 'Save Activity'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
