import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FolderSimplePlus, MagnifyingGlass, PencilSimple, Kanban, WarningCircle } from '@phosphor-icons/react';
import { useAuth } from '@/context/AuthContext';
import {
  DM_PRIORITIES,
  DM_PRIORITY_LABELS,
  DM_PROJECT_STATUSES,
  DM_PROJECT_STATUS_LABELS,
  type DmProject,
} from '@/types/marketing';
import { canManageProject, isProjectOverdue, projectProgress, isTaskOverdue } from '@/lib/marketing/dmDomain';
import { toDmActor } from '@/lib/marketing/dmService';
import { useOpenFromQuery } from '@/lib/useOpenFromQuery';
import { ProjectFormModal } from '@/components/marketing/DmForms';
import {
  ErrorBlock,
  formatDate,
  LoadingBlock,
  MemberAvatar,
  MemberChip,
  PriorityBadge,
  ProgressBar,
  ProjectStatusBadge,
  todayStr,
  useDmWorkspace,
} from '@/components/marketing/dmUi';

export const ProjectsPage: React.FC = () => {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const ws = useDmWorkspace();
  const { data } = ws;
  const actor = useMemo(() => (profile ? toDmActor(profile) : null), [profile]);
  const today = todayStr();

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<string>('open');
  const [priority, setPriority] = useState<string>('all');
  const [memberId, setMemberId] = useState<string>('all');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<DmProject | null>(null);
  useOpenFromQuery(() => {
    setEditing(null);
    setFormOpen(true);
  }, data?.capabilities.canCreateProject);

  const rows = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.projects
      .filter((p) => {
        if (status === 'open' && (p.status === 'completed' || p.status === 'cancelled')) return false;
        if (status === 'overdue' && !isProjectOverdue(p, today)) return false;
        if (status !== 'all' && status !== 'open' && status !== 'overdue' && p.status !== status) return false;
        if (priority !== 'all' && p.priority !== priority) return false;
        if (memberId !== 'all' && p.owner_id !== memberId && !p.member_ids.includes(memberId)) return false;
        if (q && !`${p.name} ${p.key} ${p.description}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .map((p) => ({
        project: p,
        progress: projectProgress(p.id, data.tasks),
        overdueTasks: data.tasks.filter((t) => t.project_id === p.id && isTaskOverdue(t, today)).length,
      }));
  }, [data, search, status, priority, memberId, today]);

  if (ws.loading) return <LoadingBlock />;
  if (ws.error || !data || !actor) return <ErrorBlock message={ws.error || 'Unavailable'} onRetry={ws.reload} />;

  const counts = {
    total: data.projects.length,
    active: data.projects.filter((p) => p.status === 'active').length,
    onHold: data.projects.filter((p) => p.status === 'on_hold').length,
    overdue: data.projects.filter((p) => isProjectOverdue(p, today)).length,
    completed: data.projects.filter((p) => p.status === 'completed').length,
  };

  return (
    <div className="crm-page">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          {data.capabilities.isLead
            ? 'Plan campaigns, assign the team and track delivery across all Digital Marketing projects.'
            : 'Projects you own or are a member of.'}
        </p>
        {data.capabilities.canCreateProject && (
          <button
            type="button"
            className="crm-btn-primary self-start sm:self-auto"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <FolderSimplePlus weight="bold" size={16} />
            New Project
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        {[
          { label: 'Total Projects', value: counts.total, key: 'all' },
          { label: 'Active', value: counts.active, key: 'active', tone: 'text-blue-700' },
          { label: 'On Hold', value: counts.onHold, key: 'on_hold', tone: 'text-amber-700' },
          { label: 'Overdue', value: counts.overdue, key: 'overdue', tone: 'text-rose-700' },
          { label: 'Completed', value: counts.completed, key: 'completed', tone: 'text-emerald-700' },
        ].map((k) => (
          <button
            key={k.key}
            type="button"
            onClick={() => setStatus(k.key)}
            className={`crm-kpi-card text-left ${status === k.key ? 'crm-kpi-card-active' : ''}`}
          >
            <span className="crm-kpi-label">{k.label}</span>
            <div className={`mt-2 crm-kpi-value ${k.tone ?? ''}`}>{k.value}</div>
          </button>
        ))}
      </div>

      <div className="crm-card overflow-hidden">
        <div className="crm-toolbar">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <MagnifyingGlass size={14} weight="bold" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                className="crm-input pl-8 w-56"
                placeholder="Search projects..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search projects"
              />
            </div>
            <select className="crm-select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
              <option value="open">Open (not closed)</option>
              <option value="all">All statuses</option>
              <option value="overdue">Overdue</option>
              {DM_PROJECT_STATUSES.map((s) => (
                <option key={s} value={s}>{DM_PROJECT_STATUS_LABELS[s]}</option>
              ))}
            </select>
            <select className="crm-select" value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Filter by priority">
              <option value="all">All priorities</option>
              {DM_PRIORITIES.map((p) => (
                <option key={p} value={p}>{DM_PRIORITY_LABELS[p]}</option>
              ))}
            </select>
            <select className="crm-select" value={memberId} onChange={(e) => setMemberId(e.target.value)} aria-label="Filter by employee">
              <option value="all">All employees</option>
              {data.members.map((m) => (
                <option key={m.id} value={m.id}>{m.full_name}</option>
              ))}
            </select>
          </div>
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            {rows.length} {rows.length === 1 ? 'project' : 'projects'}
          </span>
        </div>

        {rows.length === 0 ? (
          <div className="crm-empty">
            <Kanban weight="duotone" size={36} className="text-slate-300 mb-2" />
            <p className="text-xs font-semibold text-slate-700">
              {data.projects.length === 0 ? 'No projects yet' : 'No projects match your filters'}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              {data.projects.length === 0
                ? data.capabilities.canCreateProject
                  ? 'Create the first project to start assigning work.'
                  : 'You will see projects here once the Lead Marketer adds you to a team.'
                : 'Try clearing your filters.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Owner &amp; Team</th>
                  <th>Status</th>
                  <th>Progress</th>
                  <th>Deadline</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ project: p, progress, overdueTasks }) => {
                  const overdue = isProjectOverdue(p, today);
                  return (
                    <tr key={p.id} className="cursor-pointer" onClick={() => navigate(`/marketing/projects/${p.id}`)}>
                      <td>
                        <div className="flex items-center gap-2">
                          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600">{p.key}</span>
                          <span className="font-semibold text-slate-900 hover:text-blue-600">{p.name}</span>
                        </div>
                        {p.description && <p className="mt-0.5 max-w-sm truncate text-[11px] text-slate-500">{p.description}</p>}
                      </td>
                      <td>
                        <MemberChip member={p.owner_id ? ws.membersById.get(p.owner_id) : null} fallback="No owner" />
                        <div className="mt-1 flex -space-x-1.5">
                          {p.member_ids.slice(0, 6).map((id) => (
                            <span key={id} className="rounded-full ring-2 ring-white">
                              <MemberAvatar member={ws.membersById.get(id) ?? null} size={20} />
                            </span>
                          ))}
                          {p.member_ids.length > 6 && (
                            <span className="ml-2 text-[11px] text-slate-500">+{p.member_ids.length - 6}</span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div className="flex flex-col items-start gap-1">
                          <ProjectStatusBadge status={p.status} />
                          <PriorityBadge priority={p.priority} />
                        </div>
                      </td>
                      <td className="min-w-[160px]">
                        <div className="flex items-center justify-between text-[11px] text-slate-600 mb-1">
                          <span>{progress.completed}/{progress.total} tasks</span>
                          <span className="font-semibold tabular-nums">{progress.percent}%</span>
                        </div>
                        <ProgressBar percent={progress.percent} />
                        {overdueTasks > 0 && (
                          <p className="mt-1 text-[11px] font-medium text-rose-600">{overdueTasks} overdue task{overdueTasks === 1 ? '' : 's'}</p>
                        )}
                      </td>
                      <td>
                        <span className={`text-xs ${overdue ? 'font-semibold text-rose-600' : 'text-slate-700'}`}>
                          {overdue && <WarningCircle size={12} weight="fill" className="mr-1 inline" />}
                          {formatDate(p.due_date)}
                        </span>
                        {p.start_date && <p className="text-[11px] text-slate-400">from {formatDate(p.start_date)}</p>}
                      </td>
                      <td className="text-right">
                        {canManageProject(actor, p) && (
                          <button
                            type="button"
                            className="crm-icon-btn"
                            title="Edit project"
                            aria-label={`Edit ${p.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditing(p);
                              setFormOpen(true);
                            }}
                          >
                            <PencilSimple weight="bold" size={16} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ProjectFormModal
        open={formOpen}
        project={editing}
        members={data.members}
        canManageTeam={data.capabilities.canManageTeam}
        onClose={() => setFormOpen(false)}
        onSubmit={async (input) => {
          if (editing) {
            return Boolean(await ws.run({ type: 'project.update', id: editing.id, patch: input }, 'Project updated'));
          }
          const created = await ws.run<DmProject>({ type: 'project.create', input }, 'Project created');
          if (created && typeof created === 'object') navigate(`/marketing/projects/${created.id}`);
          return Boolean(created);
        }}
      />
    </div>
  );
};

export default ProjectsPage;
