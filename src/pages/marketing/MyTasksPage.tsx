import React, { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChatCircle, CheckSquareOffset, Kanban, ListBullets, MagnifyingGlass, Paperclip, Plus } from '@phosphor-icons/react';
import { useAuth } from '@/context/AuthContext';
import {
  DM_PRIORITIES,
  DM_PRIORITY_LABELS,
  DM_TASK_STATUSES,
  DM_TASK_STATUS_LABELS,
  type DmTask,
  type DmTaskStatus,
} from '@/types/marketing';
import { allowedTaskTransitions, canManageProject, isTaskOverdue } from '@/lib/marketing/dmDomain';
import { toDmActor } from '@/lib/marketing/dmService';
import { TaskBoard } from '@/components/marketing/TaskBoard';
import { TaskDetailDrawer } from '@/components/marketing/TaskDetailDrawer';
import { TaskFormModal } from '@/components/marketing/DmForms';
import {
  ErrorBlock,
  formatDate,
  LoadingBlock,
  MemberChip,
  PriorityBadge,
  ProgressBar,
  ProjectStatusBadge,
  TaskStatusBadge,
  todayStr,
  useDmWorkspace,
} from '@/components/marketing/dmUi';

type Scope = 'mine' | 'review' | 'team';

export const MyTasksPage: React.FC = () => {
  const { profile } = useAuth();
  const ws = useDmWorkspace();
  const { data } = ws;
  const actor = useMemo(() => (profile ? toDmActor(profile) : null), [profile]);
  const [params, setParams] = useSearchParams();
  const today = todayStr();

  const scope = (params.get('scope') as Scope) || 'mine';
  const openTaskId = params.get('task');
  const [view, setView] = useState<'list' | 'board'>('list');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [priority, setPriority] = useState('all');
  const [projectFilter, setProjectFilter] = useState('all');
  const [assignee, setAssignee] = useState('all');
  const [createOpen, setCreateOpen] = useState(false);

  const setParam = useCallback(
    (key: string, value: string | null) => {
      const next = new URLSearchParams(params);
      if (value) next.set(key, value);
      else next.delete(key);
      setParams(next, { replace: true });
    },
    [params, setParams]
  );

  const projectById = useMemo(() => new Map((data?.projects ?? []).map((p) => [p.id, p])), [data]);
  const managedProjects = useMemo(
    () => (data && actor ? data.projects.filter((p) => canManageProject(actor, p) && p.status !== 'cancelled' && p.status !== 'completed') : []),
    [data, actor]
  );
  const isManager = Boolean(data?.capabilities.isLead) || managedProjects.length > 0;

  const scoped = useMemo(() => {
    if (!data || !actor) return [];
    if (scope === 'review') {
      return data.tasks.filter((t) => {
        const p = projectById.get(t.project_id);
        return t.status === 'in_review' && p && canManageProject(actor, p);
      });
    }
    if (scope === 'team') {
      return data.tasks.filter((t) => {
        const p = projectById.get(t.project_id);
        return data.capabilities.isLead || (p && canManageProject(actor, p));
      });
    }
    return data.tasks.filter((t) => t.assignee_id === actor.id);
  }, [data, actor, scope, projectById]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scoped
      .filter((t) => {
        if (status === 'pending' && t.status === 'completed') return false;
        if (status === 'overdue' && !isTaskOverdue(t, today)) return false;
        if (status !== 'all' && status !== 'pending' && status !== 'overdue' && t.status !== status) return false;
        if (priority !== 'all' && t.priority !== priority) return false;
        if (projectFilter !== 'all' && t.project_id !== projectFilter) return false;
        if (assignee !== 'all' && (assignee === 'unassigned' ? Boolean(t.assignee_id) : t.assignee_id !== assignee)) return false;
        if (q && !`${t.key} ${t.title} ${projectById.get(t.project_id)?.name ?? ''}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        const la = isTaskOverdue(a, today) ? 0 : 1;
        const lb = isTaskOverdue(b, today) ? 0 : 1;
        if (la !== lb) return la - lb;
        return (a.due_date || '9999').localeCompare(b.due_date || '9999');
      });
  }, [scoped, search, status, priority, projectFilter, assignee, today, projectById]);

  const groupedByProject = useMemo(() => {
    const groups = new Map<string, DmTask[]>();
    for (const t of rows) {
      const list = groups.get(t.project_id) ?? [];
      list.push(t);
      groups.set(t.project_id, list);
    }
    return Array.from(groups.entries()).map(([projectId, projectTasks]) => ({
      projectId,
      project: projectById.get(projectId),
      tasks: projectTasks,
    }));
  }, [rows, projectById]);

  const commentCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of data?.comments ?? []) if (c.entity_type === 'task') map.set(c.entity_id, (map.get(c.entity_id) ?? 0) + 1);
    return map;
  }, [data]);

  if (ws.loading) return <LoadingBlock />;
  if (ws.error || !data || !actor) return <ErrorBlock message={ws.error || 'Unavailable'} onRetry={ws.reload} />;

  const mine = data.tasks.filter((t) => t.assignee_id === actor.id);
  const reviewCount = data.tasks.filter((t) => {
    const p = projectById.get(t.project_id);
    return t.status === 'in_review' && p && canManageProject(actor, p);
  }).length;
  const kpis = [
    { label: 'Assigned to me', value: mine.length },
    { label: 'In progress', value: mine.filter((t) => t.status === 'in_progress').length, tone: 'text-blue-700' },
    { label: 'Changes requested', value: mine.filter((t) => t.status === 'changes_requested').length, tone: 'text-rose-700' },
    { label: 'Overdue', value: mine.filter((t) => isTaskOverdue(t, today)).length, tone: 'text-rose-700' },
    { label: 'Completed', value: mine.filter((t) => t.status === 'completed').length, tone: 'text-emerald-700' },
  ];

  const moveTask = (task: DmTask, to: DmTaskStatus) => {
    const p = projectById.get(task.project_id);
    if (task.status === 'in_review' && (to === 'completed' || to === 'changes_requested') && p && canManageProject(actor, p)) {
      setParam('task', task.id);
      return;
    }
    void ws.run({ type: 'task.move', id: task.id, status: to }, `${task.key} moved`);
  };

  return (
    <div className="crm-page">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-xs text-slate-500">Your assigned work, deadlines and review feedback.</p>
        {managedProjects.length > 0 && (
          <button type="button" className="crm-btn-primary self-start sm:self-auto" onClick={() => setCreateOpen(true)}>
            <Plus weight="bold" size={16} /> Create Task
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        {kpis.map((k) => (
          <div key={k.label} className="crm-kpi-card">
            <span className="crm-kpi-label">{k.label}</span>
            <div className={`mt-2 crm-kpi-value ${k.tone ?? ''}`}>{k.value}</div>
          </div>
        ))}
      </div>

      <div className="crm-card overflow-hidden">
        <div className="crm-toolbar">
          <div className="flex flex-wrap items-center gap-2.5">
            {isManager && (
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                {([
                  ['mine', 'Assigned to me', null],
                  ['review', 'Review queue', reviewCount],
                  ['team', data.capabilities.isLead ? 'All team tasks' : 'My projects', null],
                ] as ReadonlyArray<readonly [Scope, string, number | null]>).map(([key, label, count]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setParam('scope', key === 'mine' ? null : key);
                      setStatus(key === 'review' ? 'all' : 'pending');
                    }}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                      scope === key ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {label}
                    {count ? <span className="ml-1.5 crm-badge crm-badge-amber">{count}</span> : null}
                  </button>
                ))}
              </div>
            )}
            <div className="relative">
              <MagnifyingGlass size={14} weight="bold" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input className="crm-input pl-8 w-52" placeholder="Search tasks..." value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search tasks" />
            </div>
            <select className="crm-select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
              <option value="pending">Pending (not completed)</option>
              <option value="all">All statuses</option>
              <option value="overdue">Overdue</option>
              {DM_TASK_STATUSES.map((s) => (
                <option key={s} value={s}>{DM_TASK_STATUS_LABELS[s]}</option>
              ))}
            </select>
            <select className="crm-select" value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Filter by priority">
              <option value="all">All priorities</option>
              {DM_PRIORITIES.map((p) => (
                <option key={p} value={p}>{DM_PRIORITY_LABELS[p]}</option>
              ))}
            </select>
            {data.projects.length > 0 && (
              <select className="crm-select max-w-[180px]" value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} aria-label="Filter by project">
                <option value="all">All projects</option>
                {data.projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.key} · {p.name}</option>
                ))}
              </select>
            )}
            {scope === 'team' && (
              <select className="crm-select" value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="Filter by assignee">
                <option value="all">All assignees</option>
                <option value="unassigned">Unassigned</option>
                {data.members.map((m) => (
                  <option key={m.id} value={m.id}>{m.full_name}</option>
                ))}
              </select>
            )}
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            <button type="button" aria-label="List view" onClick={() => setView('list')} className={`rounded-md px-2 py-1.5 ${view === 'list' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500'}`}>
              <ListBullets size={15} weight="bold" />
            </button>
            <button type="button" aria-label="Board view" onClick={() => setView('board')} className={`rounded-md px-2 py-1.5 ${view === 'board' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500'}`}>
              <Kanban size={15} weight="bold" />
            </button>
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="crm-empty">
            <CheckSquareOffset weight="duotone" size={36} className="text-slate-300 mb-2" />
            <p className="text-xs font-semibold text-slate-700">
              {scope === 'review' ? 'Nothing waiting for your review' : 'No tasks match these filters'}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              {scope === 'mine' ? 'New assignments from the Lead Marketer will appear here.' : 'Try another filter.'}
            </p>
          </div>
        ) : view === 'board' ? (
          <div className="p-3">
            <TaskBoard
              tasks={rows}
              projectsById={projectById}
              membersById={ws.membersById}
              commentCounts={commentCounts}
              today={today}
              showProjectKey
              allowedMoves={(t) => allowedTaskTransitions(actor, t, projectById.get(t.project_id))}
              onMove={moveTask}
              onOpen={(t) => setParam('task', t.id)}
            />
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {groupedByProject.map(({ projectId, project, tasks: pTasks }) => {
              const doneCount = pTasks.filter((t) => t.status === 'completed').length;
              const pct = pTasks.length > 0 ? Math.round((doneCount / pTasks.length) * 100) : 0;
              return (
                <div key={projectId}>
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50/80 px-4 py-2.5 border-b border-slate-100">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <Link
                        to={`/marketing/projects/${projectId}`}
                        className="text-xs font-semibold text-slate-900 hover:text-blue-600 hover:underline truncate"
                      >
                        {project ? `${project.key} · ${project.name}` : 'Project'}
                      </Link>
                      {project && <ProjectStatusBadge status={project.status} />}
                      {project?.due_date && (
                        <span className="text-[11px] text-slate-500">
                          Due {formatDate(project.due_date)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="text-[11px] tabular-nums text-slate-600">
                        {doneCount}/{pTasks.length} completed
                      </span>
                      <div className="w-20">
                        <ProgressBar percent={pct} />
                      </div>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="crm-table">
                      <thead>
                        <tr>
                          <th>Task</th>
                          {scope !== 'mine' && <th>Assignee</th>}
                          <th>Status</th>
                          <th>Priority</th>
                          <th>Due</th>
                          <th>Progress</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pTasks.map((t) => {
                          const late = isTaskOverdue(t, today);
                          const comments = commentCounts.get(t.id) ?? 0;
                          const pctVal = t.status === 'completed' ? 100 : t.progress;
                          return (
                            <tr key={t.id} className="cursor-pointer" onClick={() => setParam('task', t.id)}>
                              <td>
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-[10px] font-semibold text-slate-500">{t.key}</span>
                                  {t.attachments.length > 0 && (
                                    <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-400">
                                      <Paperclip size={11} /> {t.attachments.length}
                                    </span>
                                  )}
                                  {comments > 0 && (
                                    <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-400">
                                      <ChatCircle size={11} /> {comments}
                                    </span>
                                  )}
                                </div>
                                <p className="font-semibold text-slate-900">{t.title}</p>
                                {t.description && (
                                  <p className="mt-0.5 max-w-md truncate text-[11px] text-slate-500">{t.description}</p>
                                )}
                                {t.status === 'changes_requested' && t.review_note && (
                                  <p className="mt-0.5 max-w-md truncate text-[11px] text-rose-600">Feedback: {t.review_note}</p>
                                )}
                              </td>
                              {scope !== 'mine' && <td><MemberChip member={t.assignee_id ? ws.membersById.get(t.assignee_id) : null} /></td>}
                              <td><TaskStatusBadge status={t.status} /></td>
                              <td><PriorityBadge priority={t.priority} /></td>
                              <td className={late ? 'text-xs font-semibold text-rose-600' : 'text-xs text-slate-600'}>
                                {formatDate(t.due_date)}
                                {late && <span className="block text-[10px] uppercase tracking-wide">Overdue</span>}
                              </td>
                              <td className="min-w-[110px]">
                                <div className="flex items-center gap-2">
                                  <div className="flex-1"><ProgressBar percent={pctVal} /></div>
                                  <span className="text-[11px] tabular-nums text-slate-500">{pctVal}%</span>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <TaskFormModal
        open={createOpen}
        projects={managedProjects}
        members={data.members}
        isLead={data.capabilities.isLead}
        onClose={() => setCreateOpen(false)}
        onSubmit={async (input) => Boolean(await ws.run({ type: 'task.create', input }, 'Task created'))}
      />
      {openTaskId && (
        <TaskDetailDrawer taskId={openTaskId} data={data} actor={actor} ws={ws} onClose={() => setParam('task', null)} />
      )}
    </div>
  );
};

export default MyTasksPage;
