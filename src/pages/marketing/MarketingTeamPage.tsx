import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Crown, UserPlus, UsersThree } from '@phosphor-icons/react';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { crmStore } from '@/lib/crmStore';
import { isDmLead, isTaskOverdue } from '@/lib/marketing/dmDomain';
import { toDmActor } from '@/lib/marketing/dmService';
import { ConfirmModal } from '@/components/common/ConfirmModal';
import type { DmMember } from '@/types/marketing';
import {
  ErrorBlock,
  friendlyError,
  LoadingBlock,
  MemberAvatar,
  roleLabel,
  todayStr,
  useDmWorkspace,
} from '@/components/marketing/dmUi';

export const MarketingTeamPage: React.FC = () => {
  const { profile } = useAuth();
  const { showToast } = useToast();
  const ws = useDmWorkspace();
  const { data } = ws;
  const actor = useMemo(() => (profile ? toDmActor(profile) : null), [profile]);
  const today = todayStr();
  const [addTarget, setAddTarget] = useState<Record<string, string>>({});
  const [leadCandidate, setLeadCandidate] = useState<DmMember | null>(null);
  const [busy, setBusy] = useState(false);

  const stats = useMemo(() => {
    if (!data) return [];
    return data.members.map((m) => {
      const tasks = data.tasks.filter((t) => t.assignee_id === m.id);
      const open = tasks.filter((t) => t.status !== 'completed');
      const projects = data.projects.filter((p) => p.member_ids.includes(m.id) || p.owner_id === m.id);
      return {
        member: m,
        projects,
        total: tasks.length,
        open: open.length,
        inProgress: tasks.filter((t) => t.status === 'in_progress').length,
        inReview: tasks.filter((t) => t.status === 'in_review').length,
        changes: tasks.filter((t) => t.status === 'changes_requested').length,
        overdue: tasks.filter((t) => isTaskOverdue(t, today)).length,
        completed: tasks.filter((t) => t.status === 'completed').length,
        content: data.contents.filter((c) => c.creator_id === m.id && c.status !== 'published').length,
      };
    });
  }, [data, today]);

  if (ws.loading) return <LoadingBlock />;
  if (ws.error || !data || !actor) return <ErrorBlock message={ws.error || 'Unavailable'} onRetry={ws.reload} />;

  const lead = isDmLead(actor);
  const isAdmin = data.capabilities.isAdmin;
  const leadMarketer = data.members.find((m) => m.org_role === 'team_lead') ?? null;
  const maxOpen = Math.max(1, ...stats.map((s) => s.open));
  const openProjects = data.projects.filter((p) => p.status !== 'completed' && p.status !== 'cancelled');

  const addToProject = async (memberId: string) => {
    const projectId = addTarget[memberId];
    const project = data.projects.find((p) => p.id === projectId);
    if (!project) return;
    const ok = await ws.run(
      { type: 'project.update', id: project.id, patch: { member_ids: [...project.member_ids, memberId] } },
      `Added to ${project.name}`
    );
    if (ok) setAddTarget((prev) => ({ ...prev, [memberId]: '' }));
  };

  const makeLead = async () => {
    if (!leadCandidate) return;
    setBusy(true);
    try {
      await crmStore.assignDepartmentTeamLead('marketing', leadCandidate.id);
      showToast(`${leadCandidate.full_name} is now the Lead Marketer`, 'success');
      setLeadCandidate(null);
      await ws.reload();
    } catch (err) {
      showToast(friendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="crm-page">
      <div>
        <h2 className="font-display text-lg font-bold text-slate-900">Team Management</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Digital Marketing team workload, assignments and performance. Team members come from the CRM employee directory.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="crm-card p-4">
          <span className="crm-kpi-label">Lead Marketer</span>
          {leadMarketer ? (
            <div className="mt-2 flex items-center gap-2.5">
              <MemberAvatar member={leadMarketer} size={36} />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-900">{leadMarketer.full_name}</p>
                <p className="truncate text-[11px] text-slate-500">{leadMarketer.email}</p>
              </div>
              <Crown size={18} weight="fill" className="ml-auto text-amber-500" />
            </div>
          ) : (
            <p className="mt-2 text-xs text-amber-700">
              No Lead Marketer assigned. {isAdmin ? 'Choose one from the team below.' : 'An Admin must assign the Marketing Team Lead.'}
            </p>
          )}
          <p className="mt-3 text-[11px] text-slate-500">
            There is exactly one Lead Marketer — the Marketing department Team Lead. They create projects, assign work and review submissions.
          </p>
        </div>
        <div className="crm-kpi-card">
          <span className="crm-kpi-label">Team members</span>
          <div className="mt-2 crm-kpi-value">{data.members.length}</div>
          <span className="text-[11px] text-slate-500">{data.members.filter((m) => m.org_role === 'employee').length} employees</span>
        </div>
        <div className="crm-kpi-card">
          <span className="crm-kpi-label">Open tasks across team</span>
          <div className="mt-2 crm-kpi-value">{stats.reduce((n, s) => n + s.open, 0)}</div>
          <span className="text-[11px] text-rose-600">{stats.reduce((n, s) => n + s.overdue, 0)} overdue</span>
        </div>
      </div>

      <div className="crm-card overflow-hidden">
        <div className="crm-section-header">
          <h3 className="crm-section-title flex items-center gap-1.5"><UsersThree size={16} /> Team workload</h3>
          <Link to="/marketing/tasks?scope=team" className="crm-btn-secondary h-8">View all team tasks</Link>
        </div>
        {stats.length === 0 ? (
          <div className="crm-empty">
            <p className="text-xs font-semibold text-slate-700">No Digital Marketing employees yet</p>
            <p className="text-[11px] text-slate-500 mt-1">Admins add employees to the Marketing department in Employees &amp; Invites.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Projects</th>
                  <th>Workload</th>
                  <th>In review</th>
                  <th>Changes req.</th>
                  <th>Overdue</th>
                  <th>Completed</th>
                  <th>Content in pipeline</th>
                  {lead && <th className="text-right">Manage</th>}
                </tr>
              </thead>
              <tbody>
                {stats.map((s) => {
                  const available = openProjects.filter((p) => !p.member_ids.includes(s.member.id));
                  return (
                    <tr key={s.member.id}>
                      <td>
                        <div className="flex items-center gap-2.5">
                          <MemberAvatar member={s.member} size={30} />
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-slate-900">
                              {s.member.full_name}
                              {s.member.org_role === 'team_lead' && <Crown size={12} weight="fill" className="ml-1 inline text-amber-500" />}
                            </p>
                            <p className="truncate text-[11px] text-slate-500">{roleLabel(s.member)}</p>
                          </div>
                        </div>
                      </td>
                      <td className="text-xs">
                        {s.projects.length === 0 ? (
                          <span className="text-slate-400">—</span>
                        ) : (
                          <div className="flex max-w-[220px] flex-wrap gap-1">
                            {s.projects.map((p) => (
                              <Link key={p.id} to={`/marketing/projects/${p.id}`} className="crm-badge crm-badge-neutral hover:bg-slate-200" title={p.name}>
                                {p.key}
                              </Link>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="min-w-[140px]">
                        <div className="flex items-center justify-between text-[11px] text-slate-600">
                          <span>{s.open} open</span>
                          <span>{s.inProgress} in progress</span>
                        </div>
                        <div className="mt-1 h-1.5 w-full rounded-full bg-slate-100">
                          <div className={`h-full rounded-full ${s.open / maxOpen > 0.8 ? 'bg-amber-500' : 'bg-blue-600'}`} style={{ width: `${(s.open / maxOpen) * 100}%` }} />
                        </div>
                      </td>
                      <td className="tabular-nums text-xs">{s.inReview}</td>
                      <td className={`tabular-nums text-xs ${s.changes ? 'text-rose-600 font-semibold' : ''}`}>{s.changes}</td>
                      <td className={`tabular-nums text-xs ${s.overdue ? 'text-rose-600 font-semibold' : ''}`}>{s.overdue}</td>
                      <td className="tabular-nums text-xs text-emerald-700">{s.completed}</td>
                      <td className="tabular-nums text-xs">{s.content}</td>
                      {lead && (
                        <td className="text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {available.length > 0 && (
                              <>
                                <select
                                  className="crm-select h-8 max-w-[150px]"
                                  value={addTarget[s.member.id] ?? ''}
                                  onChange={(e) => setAddTarget((prev) => ({ ...prev, [s.member.id]: e.target.value }))}
                                  aria-label={`Add ${s.member.full_name} to project`}
                                >
                                  <option value="">Add to project…</option>
                                  {available.map((p) => <option key={p.id} value={p.id}>{p.key} · {p.name}</option>)}
                                </select>
                                <button
                                  type="button"
                                  className="crm-icon-btn"
                                  title="Add to project"
                                  disabled={!addTarget[s.member.id]}
                                  onClick={() => void addToProject(s.member.id)}
                                >
                                  <UserPlus size={15} weight="bold" />
                                </button>
                              </>
                            )}
                            {isAdmin && s.member.org_role !== 'team_lead' && (
                              <button type="button" className="crm-btn-ghost h-8 px-2 text-[11px]" onClick={() => setLeadCandidate(s.member)}>
                                Make Lead
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmModal
        isOpen={Boolean(leadCandidate)}
        onClose={() => setLeadCandidate(null)}
        onConfirm={makeLead}
        busy={busy}
        tone="primary"
        title="Change Lead Marketer?"
        message={`${leadCandidate?.full_name ?? ''} will become the Marketing Team Lead (Lead Marketer). ${
          leadMarketer ? `${leadMarketer.full_name} will become a Marketing employee. ` : ''
        }This uses the existing Admin team-lead assignment.`}
        confirmLabel="Assign Lead Marketer"
      />
    </div>
  );
};

export default MarketingTeamPage;
