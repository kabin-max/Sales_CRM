import React from 'react';
import { useDroppable } from '@dnd-kit/core';
import type { Lead, LeadStatus, Profile } from '@/types/crm';
import { DraggableLeadCard } from './DraggableLeadCard';

export interface PipelineColumnProps {
  status: LeadStatus;
  label: string;
  leads: Lead[];
  totalCount: number;
  nextCursor: number | null;
  profilesById: Map<string, Profile>;
  overdueLeadIds: Set<string>;
  unreadByLeadId?: Record<string, number>;
  openTasksByLeadId?: Record<string, number>;
  lastActivityByLeadId?: Record<string, string>;
  readOnly?: boolean;
  onCardClick: (lead: Lead) => void;
  onLoadMore?: (status: LeadStatus) => void;
}

export const PipelineColumn: React.FC<PipelineColumnProps> = ({
  status,
  label,
  leads,
  totalCount,
  nextCursor,
  profilesById,
  overdueLeadIds,
  unreadByLeadId = {},
  openTasksByLeadId = {},
  lastActivityByLeadId = {},
  readOnly = false,
  onCardClick,
  onLoadMore,
}) => {
  const { setNodeRef, isOver } = useDroppable({ id: `column:${status}` });

  return (
    <div
      ref={setNodeRef}
      className={`flex flex-col w-72 shrink-0 rounded-xl bg-slate-50 border ${
        isOver ? 'border-sky-400 ring-2 ring-sky-200' : 'border-slate-200'
      }`}
      data-testid={`pipeline-column-${status}`}
    >
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-200">
        <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">{label}</h3>
        <span className="crm-badge crm-badge-neutral" data-testid={`pipeline-count-${status}`}>
          {totalCount}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-2 max-h-[calc(100vh-320px)]">
        {leads.length === 0 && (
          <div className="text-center text-xs text-slate-400 py-8 px-2">
            No leads in {label}.
          </div>
        )}
        {leads.map((lead) => (
          <DraggableLeadCard
            key={lead.id}
            lead={lead}
            owner={profilesById.get(lead.owner_id)}
            overdue={overdueLeadIds.has(lead.id)}
            unreadNotes={unreadByLeadId[lead.id]}
            openTasks={openTasksByLeadId[lead.id]}
            lastActivityLabel={lastActivityByLeadId[lead.id]}
            disabled={readOnly}
            onClick={onCardClick}
          />
        ))}
        {nextCursor !== null && (
          <button
            type="button"
            className="crm-btn-secondary w-full text-xs"
            onClick={() => onLoadMore?.(status)}
          >
            Load more ({totalCount - leads.length} remaining)
          </button>
        )}
      </div>
    </div>
  );
};

export default PipelineColumn;