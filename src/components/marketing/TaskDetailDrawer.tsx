import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle,
  ArrowCounterClockwise,
  Paperclip,
  PencilSimple,
  Trash,
  UploadSimple,
  X,
  WarningCircle,
} from '@phosphor-icons/react';
import {
  DM_PRIORITIES,
  DM_PRIORITY_LABELS,
  DM_TASK_STATUS_LABELS,
  type DmActor,
  type DmMember,
  type DmPriority,
  type DmSnapshot,
  type DmTask,
  type DmTaskStatus,
} from '@/types/marketing';
import {
  allowedTaskTransitions,
  canManageProject,
  isTaskOverdue,
} from '@/lib/marketing/dmDomain';
import { dmService } from '@/lib/marketing/dmService';
import { ConfirmModal } from '@/components/common/ConfirmModal';
import { useToast } from '@/context/ToastContext';
import { TaskFormModal } from './DmForms';
import {
  ActivityFeed,
  formatDate,
  formatDateTime,
  friendlyError,
  MemberChip,
  PriorityBadge,
  ProgressBar,
  TaskStatusBadge,
  timeAgo,
  todayStr,
  type UseDmWorkspace,
} from './dmUi';

/** Friendly action labels for status transitions. */
function transitionLabel(from: DmTaskStatus, to: DmTaskStatus): string {
  if (to === 'in_progress') return from === 'changes_requested' ? 'Resume work' : from === 'todo' ? 'Start work' : 'Move to In Progress';
  if (to === 'in_review') return 'Submit for review';
  if (to === 'todo') return from === 'backlog' ? 'Move to To Do' : 'Move back to To Do';
  if (to === 'completed') return 'Mark completed';
  if (to === 'changes_requested') return 'Request changes';
  return `Move to ${DM_TASK_STATUS_LABELS[to]}`;
}

export const TaskDetailDrawer: React.FC<{
  taskId: string | null;
  data: DmSnapshot;
  actor: DmActor;
  ws: UseDmWorkspace;
  onClose: () => void;
}> = ({ taskId, data, actor, ws, onClose }) => {
  const { showToast } = useToast();
  const task = data.tasks.find((t) => t.id === taskId) ?? null;
  const project = task ? data.projects.find((p) => p.id === task.project_id) : undefined;
  const manager = Boolean(project && canManageProject(actor, project));
  const isAssignee = Boolean(task && task.assignee_id === actor.id);
  const transitions = task ? allowedTaskTransitions(actor, task, project) : [];
  const today = todayStr();

  const [comment, setComment] = useState('');
  const [asProgress, setAsProgress] = useState(false);
  const [reviewNote, setReviewNote] = useState('');
  const [submitNote, setSubmitNote] = useState('');
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setComment('');
    setReviewNote('');
    setSubmitNote('');
    setAsProgress(false);
    setProgress(task?.progress ?? 0);
  }, [taskId, task?.progress]);

  useEffect(() => {
    if (!taskId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editing && !confirmDelete) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [taskId, editing, confirmDelete, onClose]);

  const comments = useMemo(
    () => (task ? data.comments.filter((c) => c.entity_type === 'task' && c.entity_id === task.id) : []),
    [data.comments, task]
  );
  const activities = useMemo(
    () => (task ? data.activities.filter((a) => a.entity_type === 'task' && a.entity_id === task.id) : []),
    [data.activities, task]
  );
  const projectMembers = useMemo<DmMember[]>(() => {
    if (!project) return [];
    return data.capabilities.isLead ? data.members : data.members.filter((m) => project.member_ids.includes(m.id));
  }, [project, data.members, data.capabilities.isLead]);

  if (!taskId) return null;

  const wrap = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const move = (to: DmTaskStatus) =>
    wrap(() =>
      ws.run(
        { type: 'task.move', id: task!.id, status: to, note: to === 'in_review' ? submitNote : undefined },
        `${task!.key} moved to ${DM_TASK_STATUS_LABELS[to]}`
      ).then((r) => {
        if (r) setSubmitNote('');
      })
    );

  const review = (decision: 'approve' | 'request_changes') => {
    if (decision === 'request_changes' && !reviewNote.trim()) {
      showToast('Explain what needs to change before sending the task back.', 'error');
      return;
    }
    return wrap(() =>
      ws.run(
        { type: 'task.review', id: task!.id, decision, note: reviewNote },
        decision === 'approve' ? `${task!.key} approved` : `Changes requested on ${task!.key}`
      ).then((r) => {
        if (r) setReviewNote('');
      })
    );
  };

  const updateField = (patch: Partial<Pick<DmTask, 'assignee_id' | 'priority' | 'due_date' | 'start_date' | 'progress'>>, msg: string) =>
    wrap(() => ws.run({ type: 'task.update', id: task!.id, patch }, msg));

  const addComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!comment.trim()) return;
    await wrap(() =>
      ws.run(
        { type: 'comment.add', entity_type: 'task', entity_id: task!.id, body: comment, kind: asProgress ? 'progress' : 'comment' },
        asProgress ? 'Progress update posted' : 'Comment added'
      ).then((r) => {
        if (r) {
          setComment('');
          setAsProgress(false);
        }
      })
    );
  };

  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await wrap(async () => {
      try {
        const asset = await dmService.uploadAsset(file);
        await ws.run(
          { type: 'task.attach', id: task!.id, attachment: { name: asset.name, url: asset.url, content_type: asset.contentType } },
          'Attachment uploaded'
        );
      } catch (err) {
        showToast(friendlyError(err), 'error');
      }
    });
  };

  if (!task) {
    return (
      <DrawerShell onClose={onClose} title="Task">
        <div className="crm-empty">
          <p className="text-xs text-slate-500">This task no longer exists or you no longer have access to it.</p>
        </div>
      </DrawerShell>
    );
  }

  const overdue = isTaskOverdue(task, today);
  const assignee = task.assignee_id ? ws.membersById.get(task.assignee_id) : null;
  const creator = ws.membersById.get(task.created_by);
  const forwardMoves = transitions.filter((s) => !(manager && (s === 'completed' || s === 'changes_requested') && task.status === 'in_review'));

  return (
    <DrawerShell
      onClose={onClose}
      title={task.key}
      headerExtra={
        manager ? (
          <div className="flex items-center gap-1">
            <button type="button" className="crm-icon-btn" title="Edit task" onClick={() => setEditing(true)}>
              <PencilSimple size={15} weight="bold" />
            </button>
            <button
              type="button"
              className="crm-icon-btn hover:bg-rose-50 hover:text-rose-600"
              title="Delete task"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash size={15} weight="bold" />
            </button>
          </div>
        ) : null
      }
    >
      <div className="space-y-5">
        {/* Summary */}
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <TaskStatusBadge status={task.status} />
            <PriorityBadge priority={task.priority} />
            {overdue && (
              <span className="crm-badge crm-badge-rose">
                <WarningCircle size={11} weight="fill" /> Overdue
              </span>
            )}
          </div>
          <h2 className="mt-2 text-base font-semibold text-slate-900 break-words">{task.title}</h2>
          {project && (
            <Link to={`/marketing/projects/${project.id}`} className="text-xs text-blue-600 hover:underline" onClick={onClose}>
              {project.key} · {project.name}
            </Link>
          )}
        </div>

        {/* Review feedback */}
        {task.status === 'changes_requested' && task.review_note && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            <p className="font-semibold">Changes requested by {ws.membersById.get(task.reviewed_by || '')?.full_name || 'reviewer'}</p>
            <p className="mt-1 whitespace-pre-wrap">{task.review_note}</p>
          </div>
        )}
        {task.status === 'completed' && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
            <p className="font-semibold flex items-center gap-1">
              <CheckCircle size={14} weight="fill" /> Completed {formatDateTime(task.completed_at)}
              {task.reviewed_by && ` · approved by ${ws.membersById.get(task.reviewed_by)?.full_name || 'reviewer'}`}
            </p>
            {task.review_note && <p className="mt-1 whitespace-pre-wrap">{task.review_note}</p>}
          </div>
        )}

        {/* Manager review panel */}
        {manager && task.status === 'in_review' && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 space-y-2">
            <p className="text-xs font-semibold text-amber-900">
              Submitted for review {task.submitted_at ? timeAgo(task.submitted_at) : ''} by {assignee?.full_name || 'assignee'}
            </p>
            <textarea
              className="crm-textarea"
              rows={2}
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              placeholder="Feedback (required when requesting changes)"
            />
            <div className="flex flex-wrap gap-2">
              <button type="button" className="crm-btn-primary h-8" disabled={busy} onClick={() => review('approve')}>
                <CheckCircle size={14} weight="bold" /> Approve &amp; complete
              </button>
              <button
                type="button"
                className="crm-btn-secondary h-8 border-rose-200 text-rose-700 hover:bg-rose-50"
                disabled={busy}
                onClick={() => review('request_changes')}
              >
                <ArrowCounterClockwise size={14} weight="bold" /> Request changes
              </button>
            </div>
          </div>
        )}

        {/* Workflow actions */}
        {forwardMoves.length > 0 && (
          <div className="space-y-2">
            <span className="crm-label">Workflow</span>
            {isAssignee && forwardMoves.includes('in_review') && (
              <textarea
                className="crm-textarea"
                rows={2}
                value={submitNote}
                onChange={(e) => setSubmitNote(e.target.value)}
                placeholder="Optional hand-off note for the reviewer (links, what changed...)"
              />
            )}
            <div className="flex flex-wrap gap-1.5">
              {forwardMoves.map((to) => (
                <button
                  key={to}
                  type="button"
                  disabled={busy}
                  onClick={() => move(to)}
                  className={to === 'in_review' || to === 'in_progress' ? 'crm-btn-primary h-8' : 'crm-btn-secondary h-8'}
                >
                  {transitionLabel(task.status, to)}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Fields */}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
          <div className="col-span-2 sm:col-span-1">
            <dt className="crm-label">Assignee</dt>
            <dd>
              {manager ? (
                <select
                  className="crm-select w-full"
                  value={task.assignee_id ?? ''}
                  disabled={busy}
                  onChange={(e) =>
                    updateField({ assignee_id: e.target.value || null }, e.target.value ? 'Task reassigned' : 'Task unassigned')
                  }
                  aria-label="Assignee"
                >
                  <option value="">Unassigned</option>
                  {projectMembers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.full_name}
                    </option>
                  ))}
                </select>
              ) : (
                <MemberChip member={assignee} />
              )}
            </dd>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <dt className="crm-label">Priority</dt>
            <dd>
              {manager ? (
                <select
                  className="crm-select w-full"
                  value={task.priority}
                  disabled={busy}
                  onChange={(e) => updateField({ priority: e.target.value as DmPriority }, 'Priority updated')}
                  aria-label="Priority"
                >
                  {DM_PRIORITIES.map((p) => (
                    <option key={p} value={p}>{DM_PRIORITY_LABELS[p]}</option>
                  ))}
                </select>
              ) : (
                <PriorityBadge priority={task.priority} />
              )}
            </dd>
          </div>
          <div>
            <dt className="crm-label">Start date</dt>
            <dd>
              {manager ? (
                <input
                  type="date"
                  className="crm-input w-full"
                  value={task.start_date ?? ''}
                  disabled={busy}
                  onChange={(e) => updateField({ start_date: e.target.value || null }, 'Start date updated')}
                  aria-label="Start date"
                />
              ) : (
                <span className="text-slate-800">{formatDate(task.start_date)}</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="crm-label">Due date</dt>
            <dd>
              {manager ? (
                <input
                  type="date"
                  className={`crm-input w-full ${overdue ? 'border-rose-300 text-rose-700' : ''}`}
                  value={task.due_date ?? ''}
                  disabled={busy}
                  onChange={(e) => updateField({ due_date: e.target.value || null }, 'Deadline updated')}
                  aria-label="Due date"
                />
              ) : (
                <span className={overdue ? 'font-semibold text-rose-600' : 'text-slate-800'}>{formatDate(task.due_date)}</span>
              )}
            </dd>
          </div>
          <div>
            <dt className="crm-label">Reporter</dt>
            <dd><MemberChip member={creator} fallback="Former member" /></dd>
          </div>
          <div>
            <dt className="crm-label">Updated</dt>
            <dd className="text-slate-600">{formatDateTime(task.updated_at)}</dd>
          </div>
        </dl>

        {/* Progress */}
        <div>
          <div className="flex items-center justify-between">
            <span className="crm-label">Progress</span>
            <span className="text-xs font-semibold tabular-nums text-slate-700">{progress}%</span>
          </div>
          {(isAssignee || manager) && task.status !== 'completed' ? (
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={progress}
                onChange={(e) => setProgress(Number(e.target.value))}
                className="flex-1 accent-blue-600"
                aria-label="Task progress"
              />
              <button
                type="button"
                className="crm-btn-secondary h-7 px-2 text-[11px]"
                disabled={busy || progress === task.progress}
                onClick={() => updateField({ progress }, 'Progress saved')}
              >
                Save
              </button>
            </div>
          ) : (
            <ProgressBar percent={task.progress} />
          )}
        </div>

        {/* Description */}
        <div>
          <span className="crm-label">Description &amp; requirements</span>
          {task.description ? (
            <p className="whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
              {task.description}
            </p>
          ) : (
            <p className="text-xs text-slate-400">No description provided.</p>
          )}
        </div>

        {/* Attachments */}
        <div>
          <div className="flex items-center justify-between">
            <span className="crm-label">Attachments</span>
            {(isAssignee || manager) && (
              <>
                <input ref={fileRef} type="file" className="hidden" onChange={upload} />
                <button type="button" className="crm-btn-secondary h-7 px-2.5 text-xs" disabled={busy} onClick={() => fileRef.current?.click()}>
                  <UploadSimple size={13} weight="bold" /> Upload
                </button>
              </>
            )}
          </div>
          {task.attachments.length === 0 ? (
            <p className="text-xs text-slate-400">No files attached.</p>
          ) : (
            <ul className="space-y-1">
              {task.attachments.map((a) => (
                <li key={a.id} className="flex items-center gap-2 rounded-md border border-slate-200 px-2 py-1.5 text-xs">
                  <Paperclip size={13} className="text-slate-400 shrink-0" />
                  <a href={a.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate text-blue-600 hover:underline">
                    {a.name}
                  </a>
                  <span className="text-[10px] text-slate-400 shrink-0">{timeAgo(a.uploaded_at)}</span>
                  {(manager || a.uploaded_by === actor.id) && (
                    <button
                      type="button"
                      className="crm-icon-btn h-6 w-6"
                      aria-label={`Remove ${a.name}`}
                      disabled={busy}
                      onClick={() => wrap(() => ws.run({ type: 'task.detach', id: task.id, attachmentId: a.id }, 'Attachment removed'))}
                    >
                      <X size={12} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Comments */}
        <div>
          <span className="crm-label">Comments &amp; progress updates ({comments.length})</span>
          <div className="space-y-2">
            {comments.map((c) => (
              <div
                key={c.id}
                className={`rounded-lg border p-2.5 text-xs ${
                  c.kind === 'review'
                    ? 'border-amber-200 bg-amber-50'
                    : c.kind === 'progress'
                      ? 'border-blue-200 bg-blue-50/60'
                      : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">
                    {c.author_name}
                    {c.kind !== 'comment' && (
                      <span className="ml-1.5 font-normal text-slate-500">· {c.kind === 'review' ? 'review' : 'progress update'}</span>
                    )}
                  </span>
                  <span className="text-[10px] text-slate-400" title={new Date(c.created_at).toLocaleString()}>
                    {timeAgo(c.created_at)}
                  </span>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-slate-700 break-words">{c.body}</p>
              </div>
            ))}
          </div>
          <form onSubmit={addComment} className="mt-2 space-y-2">
            <textarea
              className="crm-textarea"
              rows={2}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={isAssignee ? 'Share progress, ask a question...' : 'Add a comment...'}
              aria-label="New comment"
            />
            <div className="flex items-center justify-between">
              {isAssignee ? (
                <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
                  <input type="checkbox" checked={asProgress} onChange={(e) => setAsProgress(e.target.checked)} className="h-3.5 w-3.5" />
                  Mark as progress update
                </label>
              ) : (
                <span />
              )}
              <button type="submit" className="crm-btn-primary h-8" disabled={busy || !comment.trim()}>
                Post
              </button>
            </div>
          </form>
        </div>

        {/* History */}
        <div>
          <span className="crm-label">Activity history</span>
          <ActivityFeed activities={activities} membersById={ws.membersById} limit={50} />
        </div>
      </div>

      <TaskFormModal
        open={editing}
        projects={project ? [project] : []}
        members={data.members}
        isLead={data.capabilities.isLead}
        task={task}
        onClose={() => setEditing(false)}
        onSubmit={async (input) =>
          Boolean(
            await ws.run(
              {
                type: 'task.update',
                id: task.id,
                patch: {
                  title: input.title,
                  description: input.description,
                  assignee_id: input.assignee_id ?? null,
                  priority: input.priority,
                  start_date: input.start_date ?? null,
                  due_date: input.due_date ?? null,
                },
              },
              'Task updated'
            )
          )
        }
      />
      <ConfirmModal
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={async () => {
          const ok = await ws.run({ type: 'task.delete', id: task.id }, `${task.key} deleted`);
          setConfirmDelete(false);
          if (ok) onClose();
        }}
        title={`Delete ${task.key}?`}
        message={`"${task.title}" and its comments will be permanently removed. This cannot be undone.`}
        confirmLabel="Delete Task"
      />
    </DrawerShell>
  );
};

const DrawerShell: React.FC<{
  title: string;
  onClose: () => void;
  headerExtra?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, onClose, headerExtra, children }) => (
  <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true" aria-label={`Task ${title}`}>
    <button type="button" className="absolute inset-0 bg-slate-900/30" aria-label="Close task panel" onClick={onClose} />
    <aside className="relative flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
        <span className="font-mono text-xs font-semibold text-slate-500">{title}</span>
        <div className="flex items-center gap-1">
          {headerExtra}
          <button type="button" className="crm-icon-btn" onClick={onClose} aria-label="Close">
            <X size={15} weight="bold" />
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
    </aside>
  </div>
);
