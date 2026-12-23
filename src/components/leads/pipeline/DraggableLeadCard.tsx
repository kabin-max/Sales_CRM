import React from 'react';
import { useDraggable } from '@dnd-kit/core';
import type { Lead, Profile } from '@/types/crm';
import { LeadCard } from './LeadCard';

export const DraggableLeadCard: React.FC<{
  lead: Lead;
  owner?: Profile | null;
  overdue?: boolean;
  unreadNotes?: number;
  openTasks?: number;
  lastActivityLabel?: string;
  disabled?: boolean;
  onClick?: (lead: Lead) => void;
}> = ({ lead, owner, overdue, unreadNotes, openTasks, lastActivityLabel, disabled = false, onClick }) => {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: lead.id,
    disabled,
  });

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      // The card inside is the button; one button must not contain another.
      role="group"
      style={{
        transform: transform
          ? `translate3d(${transform.x}px, ${transform.y}px, 0)`
          : undefined,
        opacity: isDragging ? 0.5 : 1,
      }}
    >
      <LeadCard
        lead={lead}
        owner={owner}
        overdue={overdue}
        unreadNotes={unreadNotes}
        openTasks={openTasks}
        lastActivityLabel={lastActivityLabel}
        onClick={onClick}
      />
    </div>
  );
};

export default DraggableLeadCard;