import React from 'react';
import {
  DndContext,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  closestCorners,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import type { Lead, LeadStatus, Profile } from '@/types/crm';
import { LEAD_PIPELINE_COLUMNS } from '@/types/crm';
import { PipelineColumn } from './PipelineColumn';

export interface PipelineBoardProps {
  columns: Array<{
    status: LeadStatus;
    label: string;
    totalCount: number;
    leads: Lead[];
    nextCursor: number | null;
  }>;
  profilesById: Map<string, Profile>;
  overdueLeadIds: Set<string>;
  unreadByLeadId?: Record<string, number>;
  openTasksByLeadId?: Record<string, number>;
  lastActivityByLeadId?: Record<string, string>;
  readOnly?: boolean;
  onCardClick: (lead: Lead) => void;
  onLoadMore?: (status: LeadStatus) => void;
  onMoveCard?: (leadId: string, toStatus: LeadStatus) => void;
}

export const PipelineBoard: React.FC<PipelineBoardProps> = ({
  columns,
  profilesById,
  overdueLeadIds,
  unreadByLeadId,
  openTasksByLeadId,
  lastActivityByLeadId,
  readOnly = false,
  onCardClick,
  onLoadMore,
  onMoveCard,
}) => {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    if (readOnly || !onMoveCard) return;
    const leadId = String(event.active.id);
    const overId = event.over?.id;
    if (!overId) return;
    const overStatus = String(overId).replace(/^column:/, '') as LeadStatus;
    if (!LEAD_PIPELINE_COLUMNS.includes(overStatus)) return;
    const lead = columns.flatMap((c) => c.leads).find((l) => l.id === leadId);
    if (!lead || lead.status === overStatus) return;
    onMoveCard(leadId, overStatus);
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={handleDragEnd}>
      <div className="flex gap-3 overflow-x-auto pb-4" data-testid="pipeline-board">
        {columns.map((column) => (
          <PipelineColumn
            key={column.status}
            status={column.status}
            label={column.label}
            leads={column.leads}
            totalCount={column.totalCount}
            nextCursor={column.nextCursor}
            profilesById={profilesById}
            overdueLeadIds={overdueLeadIds}
            unreadByLeadId={unreadByLeadId}
            openTasksByLeadId={openTasksByLeadId}
            lastActivityByLeadId={lastActivityByLeadId}
            readOnly={readOnly}
            onCardClick={onCardClick}
            onLoadMore={onLoadMore}
          />
        ))}
      </div>
    </DndContext>
  );
};

export default PipelineBoard;