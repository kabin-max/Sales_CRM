import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Article,
  Briefcase,
  CalendarBlank,
  CheckCircle,
  Handshake,
  Kanban,
  PauseCircle,
  Pulse,
  WarningCircle,
} from '@phosphor-icons/react';
import { useAuth } from '@/context/AuthContext';
import { cmsService } from '@/lib/cmsService';
import { isProjectOverdue, isTaskOverdue, projectProgress } from '@/lib/marketing/dmDomain';
import { toDmActor } from '@/lib/marketing/dmService';
import type { CmsBlogPost } from '@/types/cms';
import {
  ActivityFeed,
  ContentStatusBadge,
  ErrorBlock,
  formatDate,
  formatDateTime,
  LoadingBlock,
  MemberAvatar,
  PlatformBadge,
  PriorityBadge,
  ProgressBar,
  ProjectStatusBadge,
  TaskStatusBadge,
  timeAgo,
  todayStr,
  useDmWorkspace,
} from '@/components/marketing/dmUi';

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const Kpi: React.FC<{
  label: string;
  value: number | string;
  to?: string;
  tone?: string;
  icon?: React.ReactNode;
  iconBg?: string;
  sub?: string;
}> = ({ label, value, to, tone, icon, iconBg = 'bg-slate-100 text-slate-600', sub }) => {
  const body = (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <span className="crm-kpi-label">{label}</span>
        <div className="mt-1.5 flex items-baseline gap-2">
          <span className={`crm-kpi-value ${tone ?? ''}`}>{value}</span>
          {sub && <span className="text-[11px] text-slate-500">{sub}</span>}
        </div>
      </div>
      <div className="flex flex-col items-end justify-between gap-2 shrink-0">
        {icon && (
          <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${iconBg}`}>
            {icon}
          </span>
        )}
        {to && (
          <ArrowUpRight
            aria-hidden="true"
            size={13}
            weight="bold"
            className="text-slate-300 transition-colors group-hover:text-blue-600"
          />
        )}
      </div>
    </div>
  );
  return to ? (
    <Link to={to} className="crm-kpi-card group hover:border-blue-200 transition-colors">{body}</Link>
  ) : (
    <div className="crm-kpi-card">{body}</div>
  );
};

export const MarketingOverviewPage: React.FC = () => {
  const { profile } = useAuth();
  const ws = useDmWorkspace();
  const { data } = ws;
  const actor = useMemo(() => (profile ? toDmActor(profile) : null), [profile]);
  const today = todayStr();
  const horizon = addDays(today, 14);
  const [blogs, setBlogs] = useState<CmsBlogPost[] | null>(null);
  const [cmsCounts, setCmsCounts] = useState<{ careers: number; partners: number } | null>(null);

  useEffect(() => {
    let active = true;
    cmsService
      .listBlogs(profile)
      .then((rows) => active && setBlogs(rows))
      .catch(() => active && setBlogs([]));
    Promise.all([
      cmsService.listCareers(profile).catch(() => []),
      cmsService.listPartnerLogos(profile).catch(() => []),
    ]).then(([careers, partners]) => {
      if (active) setCmsCounts({ careers: careers.length, partners: partners.length });
    });
    return () => {
      active = false;
    };
  }, [profile]);

  const derived = useMemo(() => {
    if (!data || !actor) return null;
    const lead = data.capabilities.isLead;
    const tasks = lead ? data.tasks : data.tasks.filter((t) => t.assignee_id === actor.id);
    const upcoming = [
      ...tasks
        .filter((t) => t.status !== 'completed' && t.due_date && t.due_date >= today && t.due_date <= horizon)
        .map((t) => ({ kind: 'task' as const, id: t.id, date: t.due_date!, label: `${t.key} · ${t.title}`, to: `/marketing/projects/${t.project_id}?task=${t.id}` })),
      ...data.projects
        .filter((p) => p.status !== 'completed' && p.status !== 'cancelled' && p.due_date && p.due_date >= today && p.due_date <= horizon)
        .map((p) => ({ kind: 'project' as const, id: p.id, date: p.due_date!, label: p.name, to: `/marketing/projects/${p.id}` })),
    ].sort((a, b) => a.date.localeCompare(b.date));
    const perEmployee = data.members
      .map((m) => {
        const mine = data.tasks.filter((t) => t.assignee_id === m.id);
        return {
          member: m,
          open: mine.filter((t) => t.status !== 'completed').length,
          review: mine.filter((t) => t.status === 'in_review').length,
          overdue: mine.filter((t) => isTaskOverdue(t, today)).length,
          done: mine.filter((t) => t.status === 'completed').length,
        };
      })
      .filter((r) => lead || r.member.id === actor.id)
      .sort((a, b) => b.open - a.open);
    const recentProjects = [...data.projects].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 5);
    const recentTasks = [...tasks].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 6);
    return { lead, tasks, upcoming, perEmployee, recentProjects, recentTasks };
  }, [data, actor, today, horizon]);

  if (ws.loading) return <LoadingBlock />;
  if (ws.error || !data || !actor || !derived) return <ErrorBlock message={ws.error || 'Unavailable'} onRetry={ws.reload} />;

  const { lead, upcoming, perEmployee, recentProjects, recentTasks } = derived;
  const projects = data.projects;
  const contents = data.contents;
  const reviewQueue = contents.filter((c) => c.status === 'internal_review');
  const myUnpublishedContent = contents.filter(
    (c) => c.creator_id === actor.id && c.status !== 'published'
  );
  const scope = lead ? '' : 'My ';

  return (
    <div className="crm-page pt-6 sm:pt-8">
      {data.backend === 'local' && (
        <div className="flex justify-end">
          <span className="crm-badge crm-badge-amber" title="Data is stored in this browser only because no server backend is reachable.">
            Offline storage mode
          </span>
        </div>
      )}

      {/* Projects KPI strip (department/project-based) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Kpi
          label={`${scope}Projects`}
          value={projects.length}
          icon={<Kanban size={16} weight="duotone" />}
          to="/marketing/projects"
        />
        <Kpi
          label="Active"
          value={projects.filter((p) => p.status === 'active').length}
          tone="text-blue-700"
          icon={<Pulse size={16} weight="duotone" />}
          iconBg="bg-blue-50 text-blue-600"
          to="/marketing/projects"
        />
        <Kpi
          label="On Hold"
          value={projects.filter((p) => p.status === 'on_hold').length}
          tone="text-amber-700"
          icon={<PauseCircle size={16} weight="duotone" />}
          iconBg="bg-amber-50 text-amber-600"
          to="/marketing/projects"
        />
        <Kpi
          label="Completed"
          value={projects.filter((p) => p.status === 'completed').length}
          tone="text-emerald-700"
          icon={<CheckCircle size={16} weight="duotone" />}
          iconBg="bg-emerald-50 text-emerald-600"
          sub={`${projects.filter((p) => isProjectOverdue(p, today)).length} overdue`}
          to="/marketing/projects"
        />
      </div>

      <div className={`grid grid-cols-1 ${lead ? 'xl:grid-cols-3' : 'xl:grid-cols-2'} gap-4`}>
        {/* Upcoming deadlines */}
        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <h3 className="crm-section-title flex items-center gap-1.5"><CalendarBlank size={16} /> Upcoming deadlines</h3>
            <span className="text-[11px] text-slate-500">next 14 days</span>
          </div>
          {upcoming.length === 0 ? (
            <p className="p-4 text-xs text-slate-400">Nothing due in the next two weeks.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {upcoming.slice(0, 8).map((u) => (
                <li key={`${u.kind}-${u.id}`}>
                  <Link to={u.to} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50">
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium text-slate-800">{u.label}</span>
                      <span className="text-[10px] uppercase tracking-wide text-slate-400">{u.kind}</span>
                    </span>
                    <span className={`shrink-0 text-[11px] font-semibold ${u.date === today ? 'text-rose-600' : 'text-slate-600'}`}>
                      {u.date === today ? 'Today' : formatDate(u.date)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Team Lead: Workload per employee */}
        {lead && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h3 className="crm-section-title">Tasks per employee</h3>
              <Link to="/marketing/team" className="crm-btn-secondary h-7 px-2.5 text-[11px]">Team</Link>
            </div>
            {perEmployee.length === 0 ? (
              <p className="p-4 text-xs text-slate-400">No team members yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {perEmployee.slice(0, 8).map((r) => (
                  <li key={r.member.id} className="flex items-center gap-2.5 px-4 py-2.5">
                    <MemberAvatar member={r.member} size={26} />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-800">{r.member.full_name}</span>
                    <span className="text-[11px] tabular-nums text-slate-600">{r.open} open</span>
                    {r.review > 0 && <span className="crm-badge crm-badge-amber">{r.review} review</span>}
                    {r.overdue > 0 && <span className="crm-badge crm-badge-rose">{r.overdue} late</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Team Lead: Social content approval queue; Employee: Active & recent projects */}
        {lead ? (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h3 className="crm-section-title">Social content pipeline</h3>
              <Link to="/marketing/social" className="crm-btn-secondary h-7 px-2.5 text-[11px]">Open</Link>
            </div>
            <div className="grid grid-cols-3 divide-x divide-slate-100 border-b border-slate-100 text-center">
              {[
                ['Awaiting review', reviewQueue.length, 'text-amber-700'],
                ['Approved', contents.filter((c) => c.status === 'approved').length, 'text-emerald-700'],
                ['Scheduled', contents.filter((c) => c.status === 'scheduled').length, 'text-blue-700'],
              ].map(([label, value, tone]) => (
                <div key={label as string} className="px-2 py-3">
                  <div className={`text-lg font-bold tabular-nums ${tone}`}>{value as number}</div>
                  <div className="text-[10px] uppercase tracking-wide text-slate-500">{label as string}</div>
                </div>
              ))}
            </div>
            {reviewQueue.length === 0 ? (
              <p className="p-4 text-xs text-slate-400">No content waiting for review.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {reviewQueue.slice(0, 5).map((c) => (
                  <li key={c.id}>
                    <Link to={`/marketing/social?content=${c.id}`} className="flex items-center gap-2 px-4 py-2.5 hover:bg-slate-50">
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-800">{c.title}</span>
                      <PlatformBadge platform={c.platform} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h3 className="crm-section-title">Project progress</h3>
              <Link to="/marketing/projects" className="crm-btn-secondary h-7 px-2.5 text-[11px]">All projects</Link>
            </div>
            {recentProjects.length === 0 ? (
              <p className="p-4 text-xs text-slate-400">No projects assigned yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {recentProjects.map((p) => {
                  const prog = projectProgress(p.id, data.tasks);
                  return (
                    <li key={p.id}>
                      <Link to={`/marketing/projects/${p.id}`} className="block px-4 py-2.5 hover:bg-slate-50">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-slate-900">{p.key} · {p.name}</span>
                          <ProjectStatusBadge status={p.status} />
                        </div>
                        <div className="mt-1.5 flex items-center gap-3">
                          <div className="flex-1"><ProgressBar percent={prog.percent} /></div>
                          <span className="text-[11px] tabular-nums text-slate-500">{prog.completed}/{prog.total} · {prog.percent}%</span>
                          {p.due_date && (
                            <span className={`text-[11px] ${isProjectOverdue(p, today) ? 'text-rose-600 font-semibold' : 'text-slate-400'}`}>
                              {formatDate(p.due_date)}
                            </span>
                          )}
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>

      {lead && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {/* Team Lead: Recently updated projects */}
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h3 className="crm-section-title">Recently updated projects</h3>
              <Link to="/marketing/projects" className="crm-btn-secondary h-7 px-2.5 text-[11px]">All projects</Link>
            </div>
            {recentProjects.length === 0 ? (
              <p className="p-4 text-xs text-slate-400">No projects yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {recentProjects.map((p) => {
                  const prog = projectProgress(p.id, data.tasks);
                  return (
                    <li key={p.id}>
                      <Link to={`/marketing/projects/${p.id}`} className="block px-4 py-2.5 hover:bg-slate-50">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-slate-900">{p.key} · {p.name}</span>
                          <ProjectStatusBadge status={p.status} />
                        </div>
                        <div className="mt-1.5 flex items-center gap-3">
                          <div className="flex-1"><ProgressBar percent={prog.percent} /></div>
                          <span className="text-[11px] tabular-nums text-slate-500">{prog.percent}%</span>
                          <span className="text-[11px] text-slate-400">{timeAgo(p.updated_at)}</span>
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Team Lead: Recently updated tasks */}
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h3 className="crm-section-title">Recently updated tasks</h3>
              <Link to="/marketing/tasks?scope=team" className="crm-btn-secondary h-7 px-2.5 text-[11px]">All tasks</Link>
            </div>
            {recentTasks.length === 0 ? (
              <p className="p-4 text-xs text-slate-400">No tasks yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {recentTasks.map((t) => (
                  <li key={t.id}>
                    <Link to={`/marketing/projects/${t.project_id}?task=${t.id}`} className="flex items-center gap-2 px-4 py-2.5 hover:bg-slate-50">
                      <span className="font-mono text-[10px] font-semibold text-slate-500 shrink-0">{t.key}</span>
                      <span className="min-w-0 flex-1 truncate text-xs text-slate-800">{t.title}</span>
                      {isTaskOverdue(t, today) && <WarningCircle size={13} weight="fill" className="text-rose-500 shrink-0" />}
                      <PriorityBadge priority={t.priority} />
                      <TaskStatusBadge status={t.status} />
                      <MemberAvatar member={t.assignee_id ? ws.membersById.get(t.assignee_id) ?? null : null} size={20} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Website content (Digo-CMS) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <Link to="/marketing/blogs" className="crm-kpi-card group">
          <span className="crm-kpi-label flex items-center gap-1"><Article size={13} /> Blog Posts</span>
          <div className="mt-2 crm-kpi-value">{blogs ? blogs.length : '—'}</div>
          <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
            <span>
              {blogs
                ? `${blogs.filter((b) => b.status === 'published').length} published · ${blogs.filter((b) => b.status === 'awaiting_approval').length} in review · ${blogs.filter((b) => b.status === 'draft').length} drafts`
                : 'Loading...'}
            </span>
            <ArrowUpRight size={12} weight="bold" className="text-blue-600" />
          </div>
        </Link>
        <Link to="/marketing/careers" className="crm-kpi-card group">
          <span className="crm-kpi-label flex items-center gap-1"><Briefcase size={13} /> Careers</span>
          <div className="mt-2 crm-kpi-value">{cmsCounts ? cmsCounts.careers : '—'}</div>
          <span className="mt-1 text-xs text-slate-500">Job openings on the website</span>
        </Link>
        <Link to="/marketing/partners" className="crm-kpi-card group">
          <span className="crm-kpi-label flex items-center gap-1"><Handshake size={13} /> Partner Listings</span>
          <div className="mt-2 crm-kpi-value">{cmsCounts ? cmsCounts.partners : '—'}</div>
          <span className="mt-1 text-xs text-slate-500">Logos &amp; reviews</span>
        </Link>
      </div>

      {lead && (
        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <h3 className="crm-section-title">Team activity</h3>
          </div>
          <div className="p-4">
            <ActivityFeed activities={data.activities} membersById={ws.membersById} limit={12} />
          </div>
        </div>
      )}
    </div>
  );
};

export default MarketingOverviewPage;
