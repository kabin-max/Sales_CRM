import React from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { CalendarBlank, ChatCircle, Paperclip } from '@phosphor-icons/react';
import {
  DM_TASK_STATUSES,
  DM_TASK_STATUS_LABELS,
  type DmMember,
  type DmProject,
  type DmTask,
  type DmTaskStatus,
} from '@/types/marketing';
import { formatDate, MemberAvatar, PriorityBadge, ProgressBar } from './dmUi';

const COLUMN_ACCENT: Record<DmTaskStatus, string> = {
  backlog: 'bg-slate-400',
  todo: 'bg-slate-500',
  in_progress: 'bg-blue-600',
  in_review: 'bg-amber-500',
  changes_requested: 'bg-rose-500',
  completed: 'bg-emerald-500',
};

export interface TaskBoardProps {
  tasks: DmTask[];
  projectsById: Map<string, DmProject>;
  membersById: Map<string, DmMember>;
  commentCounts: Map<string, number>;
  today: string;
  showProjectKey?: boolean;
  /** Statuses the current user may move a given task to. */
  allowedMoves: (task: DmTask) => DmTaskStatus[];
  onMove: (task: DmTask, to: DmTaskStatus) => void;
  onOpen: (task: DmTask) => void;
}

export const TaskBoard: React.FC<TaskBoardProps> = ({
  tasks,
  projectsById,
  membersById,
  commentCounts,
  today,
  showProjectKey,
  allowedMoves,
  onMove,
  onOpen,
}) => {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const [dragging, setDragging] = React.useState<DmTask | null>(null);
  const draggingAllowed = dragging ? allowedMoves(dragging) : [];

  const handleDragEnd = (event: DragEndEvent) => {
    setDragging(null);
    const task = tasks.find((t) => t.id === String(event.active.id));
    const overId = event.over?.id;
    if (!task || !overId) return;
    const rawOver = String(overId);
    const to = rawOver.startsWith('dm-column:')
      ? (rawOver.replace(/^dm-column:/, '') as DmTaskStatus)
      : tasks.find((t) => t.id === rawOver)?.status;
    if (!to || !DM_TASK_STATUSES.includes(to) || to === task.status) return;
    onMove(task, to);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={(e) => setDragging(tasks.find((t) => t.id === String(e.active.id)) ?? null)}
      onDragCancel={() => setDragging(null)}
      onDragEnd={handleDragEnd}
    >
      <div className="flex gap-3 overflow-x-auto pb-3" data-testid="dm-task-board">
        {DM_TASK_STATUSES.map((status) => (
          <BoardColumn
            key={status}
            status={status}
            tasks={tasks.filter((t) => t.status === status)}
            dropHint={dragging ? (draggingAllowed.includes(status) ? 'allowed' : status === dragging.status ? 'self' : 'blocked') : null}
          >
            {(task) => (
              <DraggableCard key={task.id} task={task} disabled={allowedMoves(task).length === 0}>
                <TaskCard
                  task={task}
                  project={projectsById.get(task.project_id)}
                  assignee={task.assignee_id ? membersById.get(task.assignee_id) : null}
                  comments={commentCounts.get(task.id) ?? 0}
                  overdue={Boolean(task.due_date && task.status !== 'completed' && task.due_date < today)}
                  showProjectKey={showProjectKey}
                  onOpen={onOpen}
                />
              </DraggableCard>
            )}
          </BoardColumn>
        ))}
      </div>
      <DragOverlay>
        {dragging ? (
          <div className="w-72 rotate-1 shadow-xl">
            <TaskCard
              task={dragging}
              project={projectsById.get(dragging.project_id)}
              assignee={dragging.assignee_id ? membersById.get(dragging.assignee_id) : null}
              comments={commentCounts.get(dragging.id) ?? 0}
              overdue={Boolean(dragging.due_date && dragging.status !== 'completed' && dragging.due_date < today)}
              showProjectKey={showProjectKey}
              onOpen={() => {}}
            />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
};

const BoardColumn: React.FC<{
  status: DmTaskStatus;
  tasks: DmTask[];
  dropHint: 'allowed' | 'blocked' | 'self' | null;
  children: (task: DmTask) => React.ReactNode;
}> = ({ status, tasks, dropHint, children }) => {
  const { setNodeRef, isOver } = useDroppable({ id: `dm-column:${status}` });
  return (
    <div
      ref={setNodeRef}
      data-testid={`dm-column-${status}`}
      className={`flex w-72 shrink-0 flex-col rounded-xl border bg-slate-50 transition-colors ${
        isOver && dropHint === 'allowed'
          ? 'border-blue-400 ring-2 ring-blue-200'
          : isOver && dropHint === 'blocked'
            ? 'border-rose-300 ring-2 ring-rose-100'
            : dropHint === 'blocked'
              ? 'border-slate-200 opacity-60'
              : 'border-slate-200'
      }`}
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700">
          <span className={`h-2 w-2 rounded-full ${COLUMN_ACCENT[status]}`} aria-hidden="true" />
          {DM_TASK_STATUS_LABELS[status]}
        </h3>
        <span className="crm-badge crm-badge-neutral">{tasks.length}</span>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto p-2 max-h-[calc(100vh-340px)] min-h-[120px]">
        {tasks.length === 0 && <div className="px-2 py-8 text-center text-xs text-slate-400">No tasks</div>}
        {tasks.map((t) => children(t))}
      </div>
    </div>
  );
};

const DraggableCard: React.FC<{ task: DmTask; disabled: boolean; children: React.ReactNode }> = ({
  task,
  disabled,
  children,
}) => {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, disabled });
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      className={disabled ? '' : 'touch-none cursor-grab active:cursor-grabbing'}
      style={{
        opacity: isDragging ? 0.35 : 1,
      }}
    >
      {children}
    </div>
  );
};

export const TaskCard: React.FC<{
  task: DmTask;
  project?: DmProject;
  assignee?: DmMember | null;
  comments: number;
  overdue: boolean;
  showProjectKey?: boolean;
  onOpen: (task: DmTask) => void;
}> = ({ task, project, assignee, comments, overdue, showProjectKey, onOpen }) => (
  <div
    role="button"
    tabIndex={0}
    onClick={() => onOpen(task)}
    onKeyDown={(e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onOpen(task);
      }
    }}
    className={`w-full rounded-lg border bg-white p-2.5 text-left shadow-sm transition hover:border-blue-300 hover:shadow select-none ${
      overdue ? 'border-rose-200' : 'border-slate-200'
    }`}
  >
    <div className="flex items-center justify-between gap-2">
      <span className="font-mono text-[10px] font-semibold text-slate-500">{task.key}</span>
      <PriorityBadge priority={task.priority} />
    </div>
    <p className="mt-1.5 text-xs font-semibold text-slate-900 line-clamp-2">{task.title}</p>
    {showProjectKey && project && <p className="mt-0.5 text-[11px] text-slate-500 truncate">{project.name}</p>}
    {task.status !== 'backlog' && task.status !== 'todo' && task.status !== 'completed' && task.progress > 0 && (
      <div className="mt-2">
        <ProgressBar percent={task.progress} />
      </div>
    )}
    <div className="mt-2 flex items-center justify-between gap-2">
      <span
        className={`inline-flex items-center gap-1 text-[11px] ${overdue ? 'font-semibold text-rose-600' : 'text-slate-500'}`}
        title={overdue ? 'Overdue' : 'Due date'}
      >
        <CalendarBlank size={12} />
        {task.due_date ? formatDate(task.due_date) : 'No due date'}
      </span>
      <span className="flex items-center gap-2 text-[11px] text-slate-400">
        {task.attachments.length > 0 && (
          <span className="inline-flex items-center gap-0.5">
            <Paperclip size={12} />
            {task.attachments.length}
          </span>
        )}
        {comments > 0 && (
          <span className="inline-flex items-center gap-0.5">
            <ChatCircle size={12} />
            {comments}
          </span>
        )}
        <MemberAvatar member={assignee ?? null} size={20} title={assignee ? `Assignee: ${assignee.full_name}` : 'Unassigned'} />
      </span>
    </div>
  </div>
);
