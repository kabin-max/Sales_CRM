import React, { useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ArrowLeft, Eye, LockSimple, Users, X } from '@phosphor-icons/react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { crmStore } from '../../lib/crmStore';
import { cmsService } from '../../lib/cmsService';
import { formatShortDate } from '../../lib/formatters';
import { departmentDisplayName, orgRoleDisplayName, resolveOrgRole } from '../../lib/rbac';
import {
  TEAM_LEAD_VIEW_DEPARTMENTS,
  TeamLeadDepartmentTabs,
  teamLeadViewPath,
} from '../../components/admin/TeamLeadDepartmentTabs';
import {
  DEPARTMENT_TASK_SOURCES,
  buildDepartmentTasks,
  departmentMembers,
  type DepartmentTaskSources,
  type TrackedTask,
  type TrackedTaskState,
} from '../../lib/departmentTaskBoard';
import type { DepartmentCode, Profile } from '../../types/crm';
import { usePageLoading, usePageState } from '@/lib/pageMemory';

type ReportDepartment = Exclude<DepartmentCode, 'admin'>;

const STATE_BADGE: Record<TrackedTaskState, string> = {
  open: 'crm-badge-blue',
  overdue: 'crm-badge-rose',
  done: 'crm-badge-emerald',
};
const STATE_LABEL: Record<TrackedTaskState, string> = { open: 'Open', overdue: 'Overdue', done: 'Done' };

function statusLabel(status: string): string {
  return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function displayName(p: Profile): string {
  return p.full_name || p.fullName || p.email;
}

/** Loads only the data the chosen department's board needs (all reads). */
async function loadSources(dept: ReportDepartment, actor: Profile | null): Promise<DepartmentTaskSources> {
  const wanted = new Set(DEPARTMENT_TASK_SOURCES[dept]);
  const read = <T,>(key: keyof DepartmentTaskSources, fn: () => Promise<T[]>): Promise<T[]> =>
    wanted.has(key) ? fn().catch(() => [] as T[]) : Promise.resolve([] as T[]);
  const [activities, leads, clients, handoffs, tickets, inquiries, consultations, productQueries, blogs, applications] =
    await Promise.all([
      read('activities', () => crmStore.getActivities()),
      read('leads', () => crmStore.getLeads()),
      read('clients', () => crmStore.getClients()),
      read('handoffs', () => crmStore.getHandoffTasks()),
      read('tickets', () => cmsService.listSupportTickets(actor)),
      read('inquiries', () => cmsService.listInquiries(actor)),
      read('consultations', () => cmsService.listConsultations(actor)),
      read('productQueries', () => cmsService.listProductQueries(actor)),
      read('blogs', () => cmsService.listBlogs(actor)),
      read('applications', () => cmsService.listCareerApplications(undefined, actor)),
    ]);
  return { activities, leads, clients, handoffs, tickets, inquiries, consultations, productQueries, blogs, applications };
}

// ---------------------------------------------------------------------------
// Detail modals (read-only)
// ---------------------------------------------------------------------------

const ModalShell: React.FC<{
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ title, subtitle, onClose, children }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="crm-modal-backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="tl-view-modal-title"
        className="crm-modal max-w-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="crm-modal-header">
          <div className="min-w-0">
            <h3 id="tl-view-modal-title" className="truncate text-sm font-semibold text-slate-900">
              {title}
            </h3>
            {subtitle && <p className="text-[11px] text-slate-500">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="crm-icon-btn" aria-label="Close">
            <X weight="bold" size={16} />
          </button>
        </div>
        <div className="crm-modal-body max-h-[70vh] space-y-4 overflow-y-auto">{children}</div>
        <div className="crm-modal-footer">
          <span className="mr-auto inline-flex items-center gap-1 text-[11px] text-slate-500">
            <LockSimple aria-hidden="true" size={12} /> View only
          </span>
          <button type="button" onClick={onClose} className="crm-btn-secondary h-8">
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

const DetailGrid: React.FC<{ items: Array<{ label: string; value: React.ReactNode }> }> = ({ items }) => (
  <dl className="grid grid-cols-1 gap-x-4 gap-y-3 text-xs sm:grid-cols-2">
    {items.map((item, index) => (
      <div key={`${item.label}-${index}`} className="min-w-0">
        <dt className="crm-kpi-label">{item.label}</dt>
        <dd className="mt-1 whitespace-pre-wrap break-words text-slate-800">{item.value}</dd>
      </div>
    ))}
  </dl>
);

const TaskDetailModal: React.FC<{ task: TrackedTask; onClose: () => void }> = ({ task, onClose }) => (
  <ModalShell title={task.title} subtitle={task.sourceLabel} onClose={onClose}>
    <DetailGrid
      items={[
        { label: 'Assigned to', value: task.assigneeName },
        {
          label: 'Status',
          value: (
            <span className="inline-flex flex-wrap items-center gap-1.5">
              <span className={`crm-badge ${STATE_BADGE[task.state]}`}>{STATE_LABEL[task.state]}</span>
              <span className="text-slate-600">{statusLabel(task.status)}</span>
            </span>
          ),
        },
        { label: 'Created', value: formatShortDate(task.createdAt) },
        { label: 'Due', value: task.dueDate ? formatShortDate(task.dueDate) : '—' },
        ...task.details.map((d) => ({ label: d.label, value: d.value })),
      ]}
    />
  </ModalShell>
);

const MemberDetailModal: React.FC<{
  member: Profile;
  tasks: TrackedTask[];
  onClose: () => void;
  onViewTask: (task: TrackedTask) => void;
}> = ({ member, tasks, onClose, onViewTask }) => (
  <ModalShell
    title={displayName(member)}
    subtitle={member.job_title || orgRoleDisplayName(resolveOrgRole(member))}
    onClose={onClose}
  >
    <DetailGrid
      items={[
        { label: 'Email', value: member.email },
        { label: 'Phone', value: member.phone || '—' },
        { label: 'Role', value: orgRoleDisplayName(resolveOrgRole(member)) },
        { label: 'Status', value: statusLabel(member.status) },
        { label: 'Joined', value: member.joined_on ? formatShortDate(member.joined_on) : '—' },
        {
          label: 'Tasks',
          value: `${tasks.filter((t) => t.state !== 'done').length} open · ${
            tasks.filter((t) => t.state === 'overdue').length
          } overdue · ${tasks.filter((t) => t.state === 'done').length} done`,
        },
      ]}
    />
    <div>
      <h4 className="crm-kpi-label mb-2">Tracked tasks</h4>
      {tasks.length === 0 ? (
        <p className="text-xs text-slate-500">No tracked tasks.</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {tasks.map((t) => (
            <li key={t.id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-slate-900">{t.title}</p>
                <p className="text-[11px] text-slate-500">
                  {t.sourceLabel}
                  {t.dueDate ? ` · due ${formatShortDate(t.dueDate)}` : ''}
                </p>
              </div>
              <span className={`crm-badge ${STATE_BADGE[t.state]}`}>{STATE_LABEL[t.state]}</span>
              <button
                type="button"
                onClick={() => onViewTask(t)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline"
              >
                <Eye aria-hidden="true" size={14} /> View
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  </ModalShell>
);

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export const AdminTeamLeadViewPage: React.FC = () => {
  const { department } = useParams<{ department: string }>();
  const { profile } = useAuth();
  const { showToast } = useToast();
  const dept = TEAM_LEAD_VIEW_DEPARTMENTS.find((d) => d.code === department)?.code;

  const [profiles, setProfiles] = usePageState<Profile[]>(`team-lead-view:profiles:${dept ?? ''}`, []);
  const [tasks, setTasks] = usePageState<TrackedTask[]>(`team-lead-view:tasks:${dept ?? ''}`, []);
  const [loading, setLoading] = usePageLoading(`team-lead-view:tasks:${dept ?? ''}`);
  const [stateFilter, setStateFilter] = useState<'all' | TrackedTaskState>('all');
  const [memberFilter, setMemberFilter] = useState('all');
  const [viewingMember, setViewingMember] = useState<Profile | null>(null);
  const [viewingTask, setViewingTask] = useState<TrackedTask | null>(null);

  useEffect(() => {
    if (!dept) return;
    let active = true;
    setLoading(true);
    setStateFilter('all');
    setMemberFilter('all');
    (async () => {
      try {
        const allProfiles = await crmStore.getProfiles();
        const members = departmentMembers(allProfiles, dept);
        const sources = await loadSources(dept, profile ?? null);
        if (!active) return;
        setProfiles(allProfiles);
        setTasks(buildDepartmentTasks(dept, members, sources));
      } catch (err) {
        if (active) showToast(err instanceof Error ? err.message : 'Failed to load department', 'error');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [dept, profile, showToast, setProfiles, setTasks, setLoading]);

  const members = useMemo(() => {
    if (!dept) return [];
    const rank = (p: Profile) => (resolveOrgRole(p) === 'team_lead' ? 0 : p.status === 'active' ? 1 : 2);
    return departmentMembers(profiles, dept).sort(
      (a, b) => rank(a) - rank(b) || displayName(a).localeCompare(displayName(b))
    );
  }, [dept, profiles]);

  const memberCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const d of TEAM_LEAD_VIEW_DEPARTMENTS) {
      counts[d.code] = departmentMembers(profiles, d.code).filter((p) => p.status === 'active').length;
    }
    return counts;
  }, [profiles]);

  if (!dept) return <Navigate to={teamLeadViewPath('sales')} replace />;

  const teamLead = members.find((m) => resolveOrgRole(m) === 'team_lead' && m.status === 'active');
  const tasksFor = (id: string) => tasks.filter((t) => t.assigneeId === id);
  const openCount = tasks.filter((t) => t.state !== 'done').length;
  const overdueCount = tasks.filter((t) => t.state === 'overdue').length;
  const doneCount = tasks.filter((t) => t.state === 'done').length;
  const filteredTasks = tasks.filter(
    (t) =>
      (stateFilter === 'all' || t.state === stateFilter) &&
      (memberFilter === 'all' ||
        (memberFilter === 'unassigned' ? !t.assigneeId : t.assigneeId === memberFilter))
  );

  const kpis = [
    { label: 'Team Lead', value: teamLead ? displayName(teamLead) : 'Not assigned', text: true },
    { label: 'Active Members', value: members.filter((m) => m.status === 'active').length },
    { label: 'Open Tasks', value: openCount },
    { label: 'Overdue', value: overdueCount },
    { label: 'Completed', value: doneCount },
  ];

  return (
    <div className="crm-page space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            to="/admin"
            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-blue-600"
          >
            <ArrowLeft aria-hidden="true" size={12} weight="bold" /> Admin Dashboard
          </Link>
          <h1 className="mt-1 font-display text-lg font-bold text-slate-900">
            {departmentDisplayName(dept)} · Team Lead Dashboard
          </h1>
          <p className="text-[11px] text-slate-500">
            What the {departmentDisplayName(dept)} Team Lead sees: their team and its tracked tasks.
          </p>
        </div>
        <span className="crm-badge crm-badge-amber inline-flex items-center gap-1">
          <LockSimple aria-hidden="true" weight="bold" size={11} /> View only
        </span>
      </div>

      <TeamLeadDepartmentTabs active={dept} counts={memberCounts} />

      {loading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-5">
            {kpis.map((k) => (
              <div key={k.label} className="crm-skeleton h-20" />
            ))}
          </div>
          <div className="crm-skeleton h-64" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-5">
            {kpis.map((k) => (
              <div key={k.label} className={`crm-kpi-card ${k.text ? 'col-span-2 lg:col-span-1' : ''}`}>
                <span className="crm-kpi-label">{k.label}</span>
                <div
                  className={
                    k.text ? 'mt-2 truncate text-base font-bold text-slate-900' : 'mt-2 crm-kpi-value'
                  }
                >
                  {k.value}
                </div>
              </div>
            ))}
          </div>

          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <div>
                <h2 className="crm-section-title">Team Members</h2>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {members.length} {members.length === 1 ? 'person' : 'people'} in{' '}
                  {departmentDisplayName(dept)}
                </p>
              </div>
              <Users aria-hidden="true" size={18} className="text-slate-400" />
            </div>
            {members.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No one is assigned to this department yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th className="hidden md:table-cell">Role</th>
                      <th className="hidden sm:table-cell">Status</th>
                      <th className="text-right">Open</th>
                      <th className="text-right">Overdue</th>
                      <th className="hidden text-right sm:table-cell">Done</th>
                      <th className="text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {members.map((m) => {
                      const own = tasksFor(m.id);
                      const overdue = own.filter((t) => t.state === 'overdue').length;
                      return (
                        <tr key={m.id}>
                          <td className="min-w-0">
                            <div className="truncate text-xs font-semibold text-slate-900">{displayName(m)}</div>
                            <div className="truncate text-[11px] text-slate-500">{m.job_title || m.email}</div>
                          </td>
                          <td className="hidden md:table-cell">
                            <span
                              className={`crm-badge ${
                                resolveOrgRole(m) === 'team_lead' ? 'crm-badge-blue' : 'crm-badge-neutral'
                              }`}
                            >
                              {orgRoleDisplayName(resolveOrgRole(m))}
                            </span>
                          </td>
                          <td className="hidden text-xs text-slate-600 sm:table-cell">{statusLabel(m.status)}</td>
                          <td className="text-right font-mono text-xs tabular-nums">
                            {own.filter((t) => t.state !== 'done').length}
                          </td>
                          <td
                            className={`text-right font-mono text-xs tabular-nums ${
                              overdue ? 'font-semibold text-rose-600' : ''
                            }`}
                          >
                            {overdue}
                          </td>
                          <td className="hidden text-right font-mono text-xs tabular-nums sm:table-cell">
                            {own.filter((t) => t.state === 'done').length}
                          </td>
                          <td className="text-right">
                            <button
                              type="button"
                              onClick={() => setViewingMember(m)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline"
                            >
                              <Eye aria-hidden="true" size={14} /> View
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="crm-card overflow-hidden">
            <div className="crm-section-header flex-wrap gap-3">
              <div>
                <h2 className="crm-section-title">Tracked Tasks</h2>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Showing {filteredTasks.length} of {tasks.length}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={stateFilter}
                  onChange={(e) => setStateFilter(e.target.value as 'all' | TrackedTaskState)}
                  className="crm-select h-8 w-auto text-xs"
                  aria-label="Filter by status"
                >
                  <option value="all">All statuses</option>
                  <option value="overdue">Overdue</option>
                  <option value="open">Open</option>
                  <option value="done">Done</option>
                </select>
                <select
                  value={memberFilter}
                  onChange={(e) => setMemberFilter(e.target.value)}
                  className="crm-select h-8 w-auto max-w-[12rem] text-xs"
                  aria-label="Filter by employee"
                >
                  <option value="all">Everyone</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {displayName(m)}
                    </option>
                  ))}
                  <option value="unassigned">Unassigned</option>
                </select>
              </div>
            </div>
            {filteredTasks.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">No tasks match these filters.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Task</th>
                      <th className="hidden sm:table-cell">Assigned to</th>
                      <th>Status</th>
                      <th className="hidden md:table-cell">Due</th>
                      <th className="text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredTasks.map((t) => (
                      <tr key={t.id}>
                        <td className="min-w-0 max-w-xs">
                          <div className="truncate text-xs font-medium text-slate-900">{t.title}</div>
                          <div className="text-[11px] text-slate-500">
                            {t.sourceLabel}
                            <span className="sm:hidden"> · {t.assigneeName}</span>
                          </div>
                        </td>
                        <td className="hidden text-xs text-slate-700 sm:table-cell">{t.assigneeName}</td>
                        <td>
                          <span className={`crm-badge ${STATE_BADGE[t.state]}`}>{STATE_LABEL[t.state]}</span>
                        </td>
                        <td className="hidden font-mono text-[11px] tabular-nums text-slate-500 md:table-cell">
                          {t.dueDate ? formatShortDate(t.dueDate) : '—'}
                        </td>
                        <td className="text-right">
                          <button
                            type="button"
                            onClick={() => setViewingTask(t)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline"
                          >
                            <Eye aria-hidden="true" size={14} /> View
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {viewingMember && !viewingTask && (
        <MemberDetailModal
          member={viewingMember}
          tasks={tasksFor(viewingMember.id)}
          onClose={() => setViewingMember(null)}
          onViewTask={setViewingTask}
        />
      )}
      {viewingTask && <TaskDetailModal task={viewingTask} onClose={() => setViewingTask(null)} />}
    </div>
  );
};

export default AdminTeamLeadViewPage;
