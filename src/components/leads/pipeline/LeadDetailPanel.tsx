import React, { useEffect, useMemo, useState } from 'react';
import { OwnershipHistoryNote } from '../../handover/OwnershipHistoryNote';
import { Link } from 'react-router-dom';
import {
  X,
  FloppyDisk,
  CircleNotch,
  CalendarBlank,
  NotePencil,
  ClipboardText,
  type IconProps,
} from '@phosphor-icons/react';
import {
  LEAD_INTERESTS,
  LEAD_MANUAL_STATUSES,
  LEAD_PRIORITY_LABELS,
  LEAD_SOURCE_LABELS,
  LEAD_STATUS_LABELS,
  type Activity,
  type ActivityType,
  type Lead,
  type LeadInterest,
  type LeadNote,
  type LeadPriority,
  type LeadSource,
  type LeadStatus,
  type LeadTimelineItem,
  type Profile,
} from '@/types/crm';
import { formatKathmanduDateTime, formatNpr } from '@/lib/formatters';
import { LEAD_STATUS_CHANCE, leadFullValueNpr, leadSimulatedValueNpr } from '@/lib/leadValue';
import { FollowUpSection } from './FollowUpSection';
import { ActivityTimeline } from './ActivityTimeline';

export type LeadDetailTab = 'overview' | 'followups' | 'notes';

export interface LeadDetailPanelProps {
  lead: Lead;
  profiles: Profile[];
  profilesById: Map<string, Profile>;
  followUps: Activity[];
  notes: LeadNote[];
  activities: LeadTimelineItem[];
  currentActorId?: string;
  readOnly?: boolean;
  canReassign?: boolean;
  initialTab?: LeadDetailTab;
  onClose: () => void;
  onSave: (patch: Partial<Lead>) => Promise<void>;
  onAddNote: (body: string) => Promise<void>;
  onDeleteNote: (noteId: string) => Promise<void>;
  onScheduleFollowUp: (input: {
    dueAt: string;
    type: ActivityType;
    notes: string;
  }) => Promise<void>;
  onCompleteFollowUp: (
    activityId: string,
    input: { outcome?: string; next?: { dueAt: string; type: ActivityType; notes: string } }
  ) => Promise<void>;
  onConvert?: () => void;
  onDeny?: () => void;
  onReopen?: () => void;
  onReassign?: (ownerId: string) => Promise<void>;
}

export const LeadDetailPanel: React.FC<LeadDetailPanelProps> = ({
  lead,
  profiles,
  profilesById,
  followUps,
  notes,
  activities,
  currentActorId,
  readOnly = false,
  canReassign = false,
  initialTab = 'overview',
  onClose,
  onSave,
  onAddNote,
  onDeleteNote,
  onScheduleFollowUp,
  onCompleteFollowUp,
  onConvert,
  onDeny,
  onReopen,
  onReassign,
}) => {
  const [draft, setDraft] = useState<Lead>(lead);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<LeadDetailTab>(initialTab);

  useEffect(() => {
    setDraft(lead);
    setError(null);
  }, [lead]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [lead.id, initialTab]);

  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(lead),
    [draft, lead]
  );

  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const setField = <K extends keyof Lead>(key: K, value: Lead[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const toggleInterest = (interest: LeadInterest) => {
    setDraft((prev) => {
      const current = prev.interests || [];
      return {
        ...prev,
        interests: current.includes(interest)
          ? current.filter((item) => item !== interest)
          : [...current, interest],
      };
    });
  };

  const handleSave = async () => {
    if (!draft.name.trim() || !draft.company_name.trim()) {
      setError('Contact name and company are required.');
      return;
    }
    if (!draft.phone.trim() && !draft.email.trim()) {
      setError('A phone number or email is required.');
      return;
    }
    if (
      draft.status === 'disqualified' &&
      (draft.denied_reason?.trim().length ?? 0) < 3 &&
      lead.status !== 'disqualified'
    ) {
      setError('A reason (at least 3 characters) is required to mark this lead Not Interested.');
      return;
    }
    try {
      setSaving(true);
      setError(null);
      await onSave({
        name: draft.name,
        company_name: draft.company_name,
        phone: draft.phone,
        email: draft.email,
        city: draft.city,
        source: draft.source,
        interests: draft.interests,
        status: draft.status,
        // The service needs a reason to mark a lead Not Interested.
        ...(draft.status === 'disqualified' && lead.status !== 'disqualified'
          ? { denied_reason: draft.denied_reason?.trim() || '' }
          : {}),
        priority: draft.priority,
        expected_value_npr: draft.expected_value_npr,
        tags: draft.tags,
        notes: draft.notes,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save lead');
    } finally {
      setSaving(false);
    }
  };
  const inputClass = 'crm-input text-xs w-full';
  const labelClass = 'block text-[11px] font-medium text-slate-500 mb-1';
  const owner = profilesById.get(draft.owner_id);
  const ownerName =
    owner?.fullName ||
    owner?.full_name ||
    (draft.owner_id && draft.owner_id === currentActorId ? 'You' : 'Unassigned');
  const isConverted = lead.status === 'converted';
  const isDenied = lead.status === 'disqualified';
  const fieldsDisabled = readOnly || isConverted;
  const upcomingCount = followUps.filter((item) => !item.completed_at).length;

  const tabs: Array<{
    id: LeadDetailTab;
    label: string;
    icon: React.ComponentType<IconProps>;
    count?: number;
  }> = [
    { id: 'overview', label: 'Overview', icon: ClipboardText },
    { id: 'followups', label: 'Follow-ups', icon: CalendarBlank, count: followUps.length },
    {
      id: 'notes',
      label: 'Notes & activity',
      icon: NotePencil,
      count: notes.length + activities.length,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-900/30"
      data-testid="lead-detail-panel"
    >
      <div className="w-full max-w-2xl bg-white h-full shadow-xl flex flex-col">
        <div className="px-5 pt-4 border-b border-slate-200">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-slate-800 truncate">{lead.name}</h2>
                <span
                  className={`crm-badge ${
                    isConverted
                      ? 'crm-badge-emerald'
                      : isDenied
                        ? 'crm-badge-neutral'
                        : 'crm-badge-blue'
                  }`}
                >
                  {LEAD_STATUS_LABELS[lead.status]}
                </span>
              </div>
              <p className="text-xs text-slate-500 truncate">
                {lead.company_name} · {lead.city}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {dirty && !fieldsDisabled && (
                <button
                  type="button"
                  className="crm-btn-primary text-xs inline-flex items-center gap-1"
                  onClick={handleSave}
                  disabled={saving}
                >
                  {saving ? (
                    <CircleNotch size={13} className="animate-spin" />
                  ) : (
                    <FloppyDisk size={13} />
                  )}
                  Save
                </button>
              )}
              <button
                type="button"
                className="crm-btn-ghost"
                onClick={onClose}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          <div className="flex gap-1 mt-3" role="tablist" aria-label="Lead sections">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 -mb-px transition-colors ${
                    isActive
                      ? 'border-sky-600 text-sky-700'
                      : 'border-transparent text-slate-500 hover:text-slate-700'
                  }`}
                >
                  <Icon size={14} />
                  {tab.label}
                  {typeof tab.count === 'number' && tab.count > 0 && (
                    <span className="crm-badge crm-badge-neutral text-[10px]">
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Outside the scrolling area, so it stays visible beside Save. */}
        {error && (
          <div role="alert" className="mx-5 mt-3 shrink-0 rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700 break-words">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5">
          {activeTab === 'overview' && (
            <div className="space-y-5">
              {isConverted && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                  This lead was onboarded as a client. The record is read-only.
                  {lead.converted_client_id && (
                    <Link
                      to={`/clients?clientId=${lead.converted_client_id}`}
                      className="ml-2 underline font-medium"
                    >
                      View client
                    </Link>
                  )}
                </div>
              )}

              {isDenied && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                  <div className="font-medium">Not Interested</div>
                  {lead.denied_reason && <p className="mt-1">{lead.denied_reason}</p>}
                  {!readOnly && onReopen && (
                    <button
                      type="button"
                      className="crm-btn-secondary text-[11px] mt-2"
                      onClick={onReopen}
                    >
                      Reopen lead
                    </button>
                  )}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelClass}>Contact name</label>
                  <input
                    className={inputClass}
                    value={draft.name}
                    disabled={fieldsDisabled}
                    onChange={(event) => setField('name', event.target.value)}
                  />
                </div>
                <div>
                  <label className={labelClass}>Company</label>
                  <input
                    className={inputClass}
                    value={draft.company_name}
                    disabled={fieldsDisabled}
                    onChange={(event) => setField('company_name', event.target.value)}
                  />
                </div>
                <div>
                  <label className={labelClass}>Phone</label>
                  <input
                    className={inputClass}
                    value={draft.phone}
                    disabled={fieldsDisabled}
                    onChange={(event) => setField('phone', event.target.value)}
                  />
                </div>
                <div>
                  <label className={labelClass}>Email</label>
                  <input
                    className={inputClass}
                    value={draft.email}
                    disabled={fieldsDisabled}
                    onChange={(event) => setField('email', event.target.value)}
                  />
                </div>
                <div>
                  <label className={labelClass}>City</label>
                  <input
                    className={inputClass}
                    value={draft.city}
                    disabled={fieldsDisabled}
                    onChange={(event) => setField('city', event.target.value)}
                  />
                </div>
                <div>
                  <label className={labelClass}>Source</label>
                  <select
                    className={inputClass}
                    value={draft.source}
                    disabled={fieldsDisabled}
                    onChange={(event) => setField('source', event.target.value as LeadSource)}
                  >
                    {Object.entries(LEAD_SOURCE_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Status</label>
                  <select
                    className={inputClass}
                    value={draft.status}
                    disabled={fieldsDisabled || isDenied}
                    title={isDenied ? 'Use Reopen lead to move it back into the pipeline' : undefined}
                    onChange={(event) => setField('status', event.target.value as LeadStatus)}
                  >
                    {LEAD_MANUAL_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {LEAD_STATUS_LABELS[status]}
                      </option>
                    ))}
                    {isConverted && (
                      <option value="converted">{LEAD_STATUS_LABELS.converted}</option>
                    )}
                  </select>
                </div>
                {draft.status === 'disqualified' && !isDenied && (
                  <div className="col-span-2">
                    <label htmlFor="lead-denied-reason" className={labelClass}>
                      Reason for Not Interested <span className="text-rose-500">*</span>
                    </label>
                    <textarea
                      id="lead-denied-reason"
                      rows={2}
                      className="crm-textarea text-xs"
                      value={draft.denied_reason ?? ''}
                      disabled={fieldsDisabled}
                      onChange={(event) => setField('denied_reason', event.target.value)}
                      placeholder="e.g. Budget not approved this year"
                    />
                  </div>
                )}
                <div>
                  <label className={labelClass}>Priority</label>
                  <select
                    className={inputClass}
                    value={draft.priority ?? 'medium'}
                    disabled={fieldsDisabled}
                    onChange={(event) =>
                      setField('priority', event.target.value as LeadPriority)
                    }
                  >
                    {Object.entries(LEAD_PRIORITY_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelClass}>Expected value (NPR)</label>
                  <input
                    type="number"
                    className={inputClass}
                    value={draft.expected_value_npr ?? ''}
                    disabled={fieldsDisabled}
                    onChange={(event) =>
                      setField(
                        'expected_value_npr',
                        event.target.value === '' ? undefined : Number(event.target.value)
                      )
                    }
                  />
                  {leadFullValueNpr(draft) > 0 && LEAD_STATUS_CHANCE[draft.status] > 0 && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      Counts as {formatNpr(leadSimulatedValueNpr(draft))} (
                      {Math.round(LEAD_STATUS_CHANCE[draft.status] * 100)}%) in Simulated Earnings.
                    </p>
                  )}
                </div>
                <div>
                  <label className={labelClass}>Owner</label>
                  <select
                    className={inputClass}
                    value={draft.owner_id}
                    disabled={fieldsDisabled || !canReassign}
                    onChange={async (event) => {
                      const nextOwnerId = event.target.value;
                      const previousOwnerId = draft.owner_id;
                      if (nextOwnerId === previousOwnerId) return;
                      setField('owner_id', nextOwnerId);
                      if (onReassign) {
                        try {
                          await onReassign(nextOwnerId);
                        } catch (err) {
                          // Show the owner the lead actually still has.
                          setField('owner_id', previousOwnerId);
                          setError(err instanceof Error ? err.message : 'Failed to reassign');
                        }
                      }
                    }}
                  >
                    {/* Employees do not get the owner list, so name the current owner here. */}
                    {!profiles.some((item) => item.id === draft.owner_id) && (
                      <option value={draft.owner_id}>{ownerName}</option>
                    )}
                    {profiles.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.full_name}
                      </option>
                    ))}
                  </select>
                  <OwnershipHistoryNote recordTable="leads" recordId={lead.id} className="mt-1" />
                </div>
                <div className="col-span-2">
                  <label className={labelClass}>Services</label>
                  <div className="flex flex-wrap gap-2">
                    {LEAD_INTERESTS.map((interest) => (
                      <label key={interest} className="inline-flex items-center gap-1 text-xs">
                        <input
                          type="checkbox"
                          checked={draft.interests?.includes(interest) ?? false}
                          disabled={fieldsDisabled}
                          onChange={() => toggleInterest(interest)}
                        />
                        {interest}
                      </label>
                    ))}
                  </div>
                </div>
                <div className="col-span-2">
                  <label className={labelClass}>Tags (comma separated)</label>
                  <input
                    className={inputClass}
                    value={(draft.tags || []).join(', ')}
                    disabled={fieldsDisabled}
                    onChange={(event) =>
                      setField(
                        'tags',
                        event.target.value
                          .split(',')
                          .map((tag) => tag.trim())
                          .filter(Boolean)
                      )
                    }
                  />
                </div>
                <div className="col-span-2">
                  <label className={labelClass}>Notes</label>
                  <textarea
                    className="crm-textarea text-xs"
                    rows={3}
                    value={draft.notes}
                    disabled={fieldsDisabled}
                    onChange={(event) => setField('notes', event.target.value)}
                  />
                </div>
              </div>

              {!readOnly && !isConverted && (
                <div className="flex flex-wrap gap-2">
                  {onConvert && !isDenied && (
                    <button
                      type="button"
                      className="crm-btn-primary text-xs"
                      onClick={onConvert}
                    >
                      Convert to client
                    </button>
                  )}
                  {onDeny && !isDenied && (
                    <button type="button" className="crm-btn-danger text-xs" onClick={onDeny}>
                      Mark Not Interested
                    </button>
                  )}
                </div>
              )}

              <p className="text-[10px] text-slate-400">
                Last updated {formatKathmanduDateTime(lead.updated_at)}
              </p>
            </div>
          )}

          {activeTab === 'followups' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-800">
                  Follow-ups ({upcomingCount} upcoming)
                </h3>
              </div>
              <FollowUpSection
                followUps={followUps}
                disabled={readOnly || isConverted}
                onSchedule={onScheduleFollowUp}
                onComplete={onCompleteFollowUp}
              />
            </div>
          )}

          {activeTab === 'notes' && (
            <ActivityTimeline
              notes={notes}
              activities={activities}
              profilesById={profilesById}
              currentActorId={currentActorId}
              readOnly={readOnly || isConverted}
              onAddNote={onAddNote}
              onDeleteNote={onDeleteNote}
            />
          )}
        </div>
      </div>
    </div>
  );
};

export default LeadDetailPanel;
