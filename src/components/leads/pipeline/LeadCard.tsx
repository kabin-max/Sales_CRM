import React from 'react';
import { CalendarBlank, Warning, ChatCircleText, MapPin, Briefcase } from '@phosphor-icons/react';
import type { Lead, Profile } from '@/types/crm';
import { LEAD_PRIORITY_LABELS, LEAD_SOURCE_LABELS } from '@/types/crm';
import { getInitials } from '@/lib/formatters';
import { HandoverBadge } from '@/components/handover/HandoverBadge';

export interface LeadCardProps {
  lead: Lead;
  owner?: Profile | null;
  overdue?: boolean;
  unreadNotes?: number;
  openTasks?: number;
  lastActivityLabel?: string;
  onClick?: (lead: Lead) => void;
}

/**
 * Jira-style lead card. Presentational only; all data is supplied by the
 * board column so it can be reused in the calendar and list views.
 */
export const LeadCard: React.FC<LeadCardProps> = ({
  lead,
  owner,
  overdue = false,
  unreadNotes = 0,
  openTasks = 0,
  lastActivityLabel,
  onClick,
}) => {
  const priority = lead.priority ?? 'medium';

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onClick?.(lead)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onClick?.(lead);
        }
      }}
      className="crm-card p-3 cursor-pointer hover:border-sky-400 hover:shadow-md transition-all select-none"
      data-testid={`lead-card-${lead.id}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <div className="text-sm font-semibold text-slate-800 truncate">{lead.name}</div>
            <HandoverBadge table="leads" recordId={lead.id} ownerId={lead.owner_id} />
          </div>
          <div className="text-xs text-slate-500 truncate">{lead.company_name}</div>
        </div>
        <span className="crm-badge crm-badge-neutral shrink-0">
          {LEAD_PRIORITY_LABELS[priority]}
        </span>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
        {lead.city && (
          <span className="inline-flex items-center gap-1">
            <MapPin size={12} />
            {lead.city}
          </span>
        )}
        {lead.interests?.[0] && (
          <span className="inline-flex items-center gap-1">
            <Briefcase size={12} />
            {lead.interests[0]}
          </span>
        )}
        <span className="inline-flex items-center gap-1">
          {LEAD_SOURCE_LABELS[lead.source] || lead.source}
        </span>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="h-6 w-6 rounded-full bg-sky-100 text-sky-700 text-[10px] font-semibold flex items-center justify-center shrink-0"
            title={owner?.full_name || 'Unassigned'}
          >
            {getInitials(owner?.full_name || 'Unassigned')}
          </span>
          {lead.followup_date && (
            <span
              className={`inline-flex items-center gap-1 text-[11px] ${
                overdue ? 'text-rose-600 font-semibold' : 'text-slate-500'
              }`}
              title={overdue ? 'Overdue follow-up' : 'Next follow-up'}
            >
              {overdue ? <Warning size={12} /> : <CalendarBlank size={12} />}
              {lead.followup_date.slice(0, 10)}
              {overdue && <span className="crm-badge crm-badge-rose">Overdue</span>}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {unreadNotes > 0 && (
            <span
              className="inline-flex items-center gap-0.5 text-[11px] text-sky-700"
              title={`${unreadNotes} unread note${unreadNotes === 1 ? '' : 's'}`}
            >
              <ChatCircleText size={13} />
              {unreadNotes}
            </span>
          )}
          {openTasks > 0 && (
            <span
              className="crm-badge crm-badge-amber"
              title={`${openTasks} open task${openTasks === 1 ? '' : 's'}`}
            >
              {openTasks}
            </span>
          )}
        </div>
      </div>

      {lastActivityLabel && (
        <div className="mt-2 text-[10px] text-slate-400 truncate">{lastActivityLabel}</div>
      )}
    </div>
  );
};

export default LeadCard;