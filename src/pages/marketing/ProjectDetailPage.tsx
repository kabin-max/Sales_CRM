import React, { useCallback, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarBlank,
  Kanban,
  ListBullets,
  ClockCounterClockwise,
  PencilSimple,
  Plus,
  Trash,
  UsersThree,
  WarningCircle,
} from '@phosphor-icons/react';
import { useAuth } from '@/context/AuthContext';
import {
  DM_PROJECT_STATUSES,
  DM_PROJECT_STATUS_LABELS,
  DM_TASK_STATUSES,
  type DmProjectStatus,
  type DmTask,
  type DmTaskStatus,
} from '@/types/marketing';
import {
  allowedTaskTransitions,
  canManageProject,
  isProjectOverdue,
  isTaskOverdue,
  projectMemberContributions,
  projectProgress,
} from '@/lib/marketing/dmDomain';
import { toDmActor } from '@/lib/marketing/dmService';
import { ConfirmModal } from '@/components/common/ConfirmModal';
import { ProjectFormModal, TaskFormModal } from '@/components/marketing/DmForms';
import { TaskBoard } from '@/components/marketing/TaskBoard';
import { TaskDetailDrawer } from '@/components/marketing/TaskDetailDrawer';
import {
  ActivityFeed,
  ErrorBlock,
  formatDate,
  formatDateTime,
  LoadingBlock,
  MemberAvatar,
  MemberChip,
  PriorityBadge,
  ProgressBar,
  ProjectStatusBadge,
  roleLabel,
  TaskStatusBadge,
  todayStr,
  useDmWorkspace,
} from '@/components/marketing/dmUi';

type Tab = 'board' | 'list' | 'activity';

export const ProjectDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const ws = useDmWorkspace();
  const { data } = ws;
  const actor = useMemo(() => (profile ? toDmActor(profile) : null), [profile]);
  const [params, setParams] = useSearchParams();
  const today = todayStr();

  const [tab, setTab] = useState<Tab>('board');
  const [assigneeFilter, setAssigneeFilter] = useState('all');
  const [editOpen, setEditOpen] = useState(false);
  const [taskFormOpen, setTaskFormOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const openTaskId = params.get('task');

  const setOpenTask = useCallback(
    (taskId: string | null) => {
      const next = new URLSearchParams(params);
      if (taskId) next.set('task', taskId);
      else next.delete('task');
      setParams(next, { replace: true });
    },
    [params, setParams]
  );

  const project = data?.projects.find((p) => p.id === id) ?? null;
  const tasks = useMemo(() => (data && project ? data.tasks.filter((t) => t.project_id === project.id) : []), [data, project]);
  const visibleTasks = useMemo(
    () =>
      tasks.filter((t) =>
        assigneeFilter === 'all' ? true : assigneeFilter === 'unassigned' ? !t.assignee_id : t.assignee_id === assigneeFilter
      ),
    [tasks, assigneeFilter]
  );
  const commentCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of data?.comments ?? []) if (c.entity_type === 'task') map.set(c.entity_id, (map.get(c.entity_id) ?? 0) + 1);
    return map;
  }, [data]);
  const projectActivities = useMemo(() => {
    if (!data || !project) return [];
    const taskIds = new Set(tasks.map((t) => t.id));
    return data.activities.filter(
      (a) => a.project_id === project.id || (a.entity_type === 'task' && taskIds.has(a.entity_id))
    );
  }, [data, project, tasks]);

  if (ws.loading) return <LoadingBlock />;
  if (ws.error || !data || !actor) return <ErrorBlock message={ws.error || 'Unavailable'} onRetry={ws.reload} />;
  if (!project) {
    return (
      <div className="crm-page">
        <Link to="/marketing/projects" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-blue-600">
          <ArrowLeft weight="bold" size={14} /> Back to Projects
        </Link>
        <div className="crm-card crm-empty">
          <p className="text-xs font-semibold text-slate-700">Project not found</p>
          <p className="text-[11px] text-slate-500 mt-1">It may have been deleted, or you are not a member of its team.</p>
        </div>
      </div>
    );
  }

  const manager = canManageProject(actor, project);
  const lead = data.capabilities.isLead;
  const progress = projectProgress(project.id, data.tasks);
  const overdue = isProjectOverdue(project, today);
  const projectById = new Map(data.projects.map((p) => [p.id, p]));
  const statusCounts = DM_TASK_STATUSES.reduce<Record<DmTaskStatus, number>>(
    (acc, s) => ({ ...acc, [s]: tasks.filter((t) => t.status === s).length }),
    {} as Record<DmTaskStatus, number>
  );
  const overdueTasks = tasks.filter((t) => isTaskOverdue(t, today));
  const teamIds = Array.from(new Set([...(project.owner_id ? [project.owner_id] : []), ...project.member_ids]));
  const contributions = projectMemberContributions(project.id, data.tasks, teamIds, today);

  const moveTask = (task: DmTask, to: DmTaskStatus) => {
    if (task.status === 'in_review' && (to === 'completed' || to === 'changes_requested') && manager) {
      // Review decisions go through the drawer so feedback can be recorded.
      setOpenTask(task.id);
      return;
    }
    void ws.run({ type: 'task.move', id: task.id, status: to }, `${task.key} moved`);
  };

  return (
    <div className="crm-page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to="/marketing/projects" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-blue-600">
          <ArrowLeft weight="bold" size={14} /> Back to Projects
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          {manager && (
            <select
              className="crm-select h-8"
              value={project.status}
              aria-label="Project status"
              onChange={(e) =>
                void ws.run(
                  { type: 'project.update', id: project.id, patch: { status: e.target.value as DmProjectStatus } },
                  'Project status updated'
                )
              }
            >
              {DM_PROJECT_STATUSES.map((s) => (
                <option key={s} value={s}>{DM_PROJECT_STATUS_LABELS[s]}</option>
              ))}
            </select>
          )}
          {manager && (
            <button type="button" className="crm-btn-secondary h-8" onClick={() => setEditOpen(true)}>
              <PencilSimple size={14} weight="bold" /> Edit
            </button>
          )}
          {lead && (
            <button
              type="button"
              className="crm-btn-secondary h-8 hover:text-rose-600"
              onClick={() => setConfirmDelete(true)}
              title={tasks.length ? 'Delete tasks first, or set the project to Cancelled' : 'Delete project'}
            >
              <Trash size={14} weight="bold" />
            </button>
          )}
          {manager && project.status !== 'cancelled' && project.status !== 'completed' && (
            <button type="button" className="crm-btn-primary h-8" onClick={() => setTaskFormOpen(true)}>
              <Plus size={14} weight="bold" /> Create Task
            </button>
          )}
        </div>
      </div>

      {/* Overview */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="crm-card p-5 xl:col-span-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">{project.key}</span>
            <ProjectStatusBadge status={project.status} />
            <PriorityBadge priority={project.priority} />
            {overdue && (
              <span className="crm-badge crm-badge-rose">
                <WarningCircle size={11} weight="fill" /> Overdue
              </span>
            )}
          </div>
          <h2 className="mt-2 font-display text-xl font-bold text-slate-900">{project.name}</h2>
          {project.description ? (
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-600">{project.description}</p>
          ) : (
            <p className="mt-2 text-xs text-slate-400">No description.</p>
          )}
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div>
              <span className="crm-label">Owner</span>
              <MemberChip member={project.owner_id ? ws.membersById.get(project.owner_id) : null} fallback="Lead Marketer" />
            </div>
            <div>
              <span className="crm-label">Start</span>
              <span className="inline-flex items-center gap-1 text-slate-700"><CalendarBlank size={12} />{formatDate(project.start_date)}</span>
            </div>
            <div>
              <span className="crm-label">Deadline</span>
              <span className={`inline-flex items-center gap-1 ${overdue ? 'font-semibold text-rose-600' : 'text-slate-700'}`}>
                <CalendarBlank size={12} />{formatDate(project.due_date)}
              </span>
            </div>
            <div>
              <span className="crm-label">Last updated</span>
              <span className="text-slate-700">{formatDateTime(project.updated_at)}</span>
            </div>
          </div>
          <div className="mt-4">
            <div className="mb-1 flex items-center justify-between text-xs text-slate-600">
              <span>
                Progress · {progress.completed} of {progress.total} tasks completed
              </span>
              <span className="font-semibold tabular-nums">{progress.percent}%</span>
            </div>
            <ProgressBar percent={progress.percent} />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {DM_TASK_STATUSES.map((s) => (
                <span key={s} className="text-[11px] text-slate-500">
                  <TaskStatusBadge status={s} /> <span className="tabular-nums">{statusCounts[s]}</span>
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Team */}
        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <h3 className="crm-section-title flex items-center gap-1.5"><UsersThree size={16} /> Team ({teamIds.length})</h3>
            {lead && (
              <button type="button" className="crm-btn-secondary h-7 px-2.5 text-xs" onClick={() => setEditOpen(true)}>
                <Plus size={12} weight="bold" /> Add member
              </button>
            )}
          </div>
          {teamIds.length === 0 ? (
            <p className="p-4 text-xs text-slate-400">No team members assigned yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {teamIds.map((mid) => {
                const m = ws.membersById.get(mid);
                const c = contributions.byUserId.get(mid);
                const assignedCount = c?.assignedCount ?? 0;
                const completedCount = c?.completedCount ?? 0;
                const late = c?.overdueCount ?? 0;
                const contribPct = c?.contributionPercent ?? 0;
                return (
                  <li key={mid}>
                    <button
                      type="button"
                      className={`flex w-full items-center gap-2.5 px-4 py-2.5 text-left hover:bg-slate-50 ${assigneeFilter === mid ? 'bg-blue-50/60' : ''}`}
                      onClick={() => setAssigneeFilter(assigneeFilter === mid ? 'all' : mid)}
                      title="Filter tasks by this member"
                    >
                      <MemberAvatar member={m ?? null} size={28} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-slate-800">
                          {m?.full_name || 'Former member'}
                          {mid === project.owner_id && <span className="ml-1 font-normal text-slate-400">· owner</span>}
                        </span>
                        <span className="block truncate text-[11px] text-slate-500">
                          {m ? roleLabel(m) : '—'} · {completedCount}/{assignedCount} done
                        </span>
                        <span className="mt-1 block h-1 w-full rounded-full bg-slate-100 overflow-hidden">
                          <span
                            className="block h-full rounded-full bg-emerald-500"
                            style={{ width: `${contribPct}%` }}
                          />
                        </span>
                      </span>
                      <span className="text-right text-[11px] text-slate-500 shrink-0">
                        <span className="block font-bold tabular-nums text-slate-800">{contribPct}%</span>
                        <span className="block text-[10px] text-slate-400">
                          {c?.taskSharePercent ?? 0}% share
                        </span>
                        {late > 0 && <span className="block font-semibold text-rose-600 tabular-nums">{late} overdue</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {contributions.unassignedCount > 0 && (
            <div className="border-t border-slate-100 bg-slate-50 px-4 py-2 text-[11px] text-slate-500">
              {contributions.unassignedCount} unassigned task{contributions.unassignedCount === 1 ? '' : 's'}
            </div>
          )}
          {overdueTasks.length > 0 && (
            <div className="border-t border-slate-100 bg-rose-50/50 px-4 py-2 text-[11px] font-medium text-rose-700">
              {overdueTasks.length} overdue task{overdueTasks.length === 1 ? '' : 's'} in this project
            </div>
          )}
        </div>
      </div>

      {/* Work */}
      <div className="crm-card overflow-hidden">
        <div className="crm-toolbar">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            {([
              ['board', 'Board', Kanban],
              ['list', 'List', ListBullets],
              ['activity', 'Activity', ClockCounterClockwise],
            ] as const).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
                  tab === key ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-900'
                }`}
              >
                <Icon size={14} weight="bold" /> {label}
              </button>
            ))}
          </div>
          {tab !== 'activity' && (
            <select className="crm-select" value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value)} aria-label="Filter by assignee">
              <option value="all">All assignees</option>
              <option value={actor.id}>My tasks</option>
              <option value="unassigned">Unassigned</option>
              {teamIds.filter((mid) => mid !== actor.id).map((mid) => (
                <option key={mid} value={mid}>{ws.membersById.get(mid)?.full_name || 'Former member'}</option>
              ))}
            </select>
          )}
        </div>

        <div className="p-3">
          {tab === 'board' && (
            tasks.length === 0 ? (
              <EmptyTasks manager={manager} onCreate={() => setTaskFormOpen(true)} />
            ) : (
              <TaskBoard
                tasks={visibleTasks}
                projectsById={projectById}
                membersById={ws.membersById}
                commentCounts={commentCounts}
                today={today}
                allowedMoves={(t) => allowedTaskTransitions(actor, t, project)}
                onMove={moveTask}
                onOpen={(t) => setOpenTask(t.id)}
              />
            )
          )}

          {tab === 'list' && (
            visibleTasks.length === 0 ? (
              <EmptyTasks manager={manager} onCreate={() => setTaskFormOpen(true)} />
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Key</th>
                      <th>Task</th>
                      <th>Assignee</th>
                      <th>Status</th>
                      <th>Priority</th>
                      <th>Due</th>
                      <th>Progress</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleTasks.map((t) => {
                      const late = isTaskOverdue(t, today);
                      const assignableMembers = lead
                        ? data.members
                        : data.members.filter((m) => teamIds.includes(m.id));
                      return (
                        <tr key={t.id} className="cursor-pointer" onClick={() => setOpenTask(t.id)}>
                          <td className="font-mono text-[11px] font-semibold text-slate-500">{t.key}</td>
                          <td className="font-semibold text-slate-900">{t.title}</td>
                          <td onClick={(e) => manager && e.stopPropagation()}>
                            {manager ? (
                              <select
                                className="crm-select h-7 text-xs max-w-[160px]"
                                aria-label={`Assign ${t.key}`}
                                value={t.assignee_id ?? ''}
                                onChange={(e) => {
                                  const nextId = e.target.value || null;
                                  void ws.run(
                                    { type: 'task.update', id: t.id, patch: { assignee_id: nextId } },
                                    nextId ? 'Task assigned' : 'Task unassigned'
                                  );
                                }}
                              >
                                <option value="">Unassigned</option>
                                {assignableMembers.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.full_name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <MemberChip member={t.assignee_id ? ws.membersById.get(t.assignee_id) : null} />
                            )}
                          </td>
                          <td><TaskStatusBadge status={t.status} /></td>
                          <td><PriorityBadge priority={t.priority} /></td>
                          <td className={late ? 'text-xs font-semibold text-rose-600' : 'text-xs text-slate-600'}>{formatDate(t.due_date)}</td>
                          <td className="min-w-[100px]"><ProgressBar percent={t.status === 'completed' ? 100 : t.progress} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          )}

          {tab === 'activity' && (
            <div className="max-w-2xl p-2">
              <ActivityFeed activities={projectActivities} membersById={ws.membersById} limit={200} emptyText="No project activity yet." />
            </div>
          )}
        </div>
      </div>

      <ProjectFormModal
        open={editOpen}
        project={project}
        members={data.members}
        canManageTeam={lead}
        onClose={() => setEditOpen(false)}
        onSubmit={async (input) => Boolean(await ws.run({ type: 'project.update', id: project.id, patch: input }, 'Project updated'))}
      />
      <TaskFormModal
        open={taskFormOpen}
        projects={[project]}
        defaultProjectId={project.id}
        members={data.members}
        isLead={lead}
        onClose={() => setTaskFormOpen(false)}
        onSubmit={async (input) => {
          const created = await ws.run<DmTask>({ type: 'task.create', input }, 'Task created');
          return Boolean(created);
        }}
      />
      {openTaskId && (
        <TaskDetailDrawer taskId={openTaskId} data={data} actor={actor} ws={ws} onClose={() => setOpenTask(null)} />
      )}
      <ConfirmModal
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={async () => {
          const ok = await ws.run({ type: 'project.delete', id: project.id }, 'Project deleted');
          setConfirmDelete(false);
          if (ok) navigate('/marketing/projects');
        }}
        title={`Delete project ${project.key}?`}
        message={
          tasks.length
            ? `This project still has ${tasks.length} task(s). Delete them first, or set the project status to Cancelled to keep its history.`
            : `"${project.name}" and its activity history will be permanently removed.`
        }
        confirmLabel="Delete Project"
      />
    </div>
  );
};

const EmptyTasks: React.FC<{ manager: boolean; onCreate: () => void }> = ({ manager, onCreate }) => (
  <div className="crm-empty">
    <Kanban weight="duotone" size={36} className="text-slate-300 mb-2" />
    <p className="text-xs font-semibold text-slate-700">No tasks here yet</p>
    {manager ? (
      <button type="button" className="crm-btn-primary mt-3" onClick={onCreate}>
        <Plus size={14} weight="bold" /> Create the first task
      </button>
    ) : (
      <p className="text-[11px] text-slate-500 mt-1">Tasks assigned to you will appear here.</p>
    )}
  </div>
);

export default ProjectDetailPage;
