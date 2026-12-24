import React, { useEffect, useMemo, useState } from 'react';
import {
  DM_PRIORITIES,
  DM_PRIORITY_LABELS,
  DM_PROJECT_STATUSES,
  DM_PROJECT_STATUS_LABELS,
  type DmMember,
  type DmPriority,
  type DmProject,
  type DmProjectStatus,
  type DmTask,
} from '@/types/marketing';
import type { ProjectInput, TaskInput } from '@/lib/marketing/dmDomain';
import { FormAlert } from '@/components/common/FormAlert';
import { DmModal, MemberAvatar, roleLabel } from './dmUi';

// ---------------------------------------------------------------------------
// Team member picker (checkbox list)
// ---------------------------------------------------------------------------

export const MemberMultiSelect: React.FC<{
  members: DmMember[];
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  lockedIds?: string[];
}> = ({ members, value, onChange, disabled, lockedIds = [] }) => {
  if (members.length === 0) {
    return (
      <p className="text-xs text-slate-500 rounded-lg border border-dashed border-slate-200 p-3">
        No active Digital Marketing employees found. Add them in Admin → Employees &amp; Invites.
      </p>
    );
  }
  return (
    <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
      {members.map((m) => {
        const checked = value.includes(m.id);
        const locked = lockedIds.includes(m.id);
        return (
          <label
            key={m.id}
            className={`flex items-center gap-2.5 px-3 py-2 text-xs ${disabled || locked ? 'opacity-70' : 'cursor-pointer hover:bg-slate-50'}`}
          >
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 text-blue-600"
              checked={checked}
              disabled={disabled || locked}
              onChange={(e) =>
                onChange(e.target.checked ? [...value, m.id] : value.filter((id) => id !== m.id))
              }
            />
            <MemberAvatar member={m} size={22} />
            <span className="min-w-0 flex-1">
              <span className="block font-medium text-slate-800 truncate">{m.full_name}</span>
              <span className="block text-[11px] text-slate-500 truncate">{roleLabel(m)}</span>
            </span>
            {locked && <span className="text-[10px] text-slate-400">owner</span>}
          </label>
        );
      })}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Project form
// ---------------------------------------------------------------------------

export const ProjectFormModal: React.FC<{
  open: boolean;
  project?: DmProject | null;
  members: DmMember[];
  canManageTeam: boolean;
  onClose: () => void;
  onSubmit: (input: ProjectInput) => Promise<boolean>;
}> = ({ open, project, members, canManageTeam, onClose, onSubmit }) => {
  const editing = Boolean(project);
  const defaultOwner = useMemo(
    () => members.find((m) => m.org_role === 'team_lead')?.id ?? '',
    [members]
  );
  const [form, setForm] = useState({
    name: '',
    key: '',
    description: '',
    owner_id: '',
    member_ids: [] as string[],
    status: 'planning' as DmProjectStatus,
    priority: 'medium' as DmPriority,
    start_date: '',
    due_date: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm({
      name: project?.name ?? '',
      key: project?.key ?? '',
      description: project?.description ?? '',
      owner_id: project?.owner_id ?? defaultOwner,
      member_ids: project?.member_ids ?? [],
      status: project?.status ?? 'planning',
      priority: project?.priority ?? 'medium',
      start_date: project?.start_date ?? '',
      due_date: project?.due_date ?? '',
    });
    // Only when the pop-up opens: a data refresh must not discard typed text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project?.id]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return setError('Project name is required.');
    if (form.start_date && form.due_date && form.due_date < form.start_date) {
      return setError('Deadline cannot be earlier than the start date.');
    }
    setBusy(true);
    const payload: ProjectInput = {
      name: form.name,
      description: form.description,
      status: form.status,
      priority: form.priority,
      start_date: form.start_date || null,
      due_date: form.due_date || null,
    };
    if (!editing && form.key.trim()) payload.key = form.key;
    if (canManageTeam) {
      payload.owner_id = form.owner_id || null;
      payload.member_ids = form.member_ids;
    }
    const ok = await onSubmit(payload);
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <DmModal
      open={open}
      title={editing ? `Edit Project · ${project?.key}` : 'New Digital Marketing Project'}
      onClose={onClose}
      wide
      busy={busy}
      footer={
        <>
          <button type="button" className="crm-btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="dm-project-form" className="crm-btn-primary" disabled={busy}>
            {busy ? 'Saving...' : editing ? 'Save Changes' : 'Create Project'}
          </button>
        </>
      }
    >
      <form id="dm-project-form" onSubmit={submit} className="space-y-3.5">
        <FormAlert message={error} />
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_120px] gap-3">
          <div>
            <label className="crm-label" htmlFor="dm-project-name">Project name *</label>
            <input
              id="dm-project-name"
              className="crm-input w-full"
              value={form.name}
              maxLength={120}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g. Q1 SEO Campaign"
              autoFocus
            />
          </div>
          <div>
            <label className="crm-label" htmlFor="dm-project-key">Key</label>
            <input
              id="dm-project-key"
              className="crm-input w-full font-mono uppercase"
              value={form.key}
              maxLength={6}
              disabled={editing}
              onChange={(e) => setForm({ ...form, key: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })}
              placeholder="Auto"
              title="Used for task IDs (e.g. SEO-12). Cannot change later."
            />
          </div>
        </div>
        <div>
          <label className="crm-label" htmlFor="dm-project-desc">Description</label>
          <textarea
            id="dm-project-desc"
            rows={3}
            className="crm-textarea"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="Goals, scope, deliverables..."
          />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="crm-label" htmlFor="dm-project-status">Status</label>
            <select
              id="dm-project-status"
              className="crm-select w-full"
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value as DmProjectStatus })}
            >
              {DM_PROJECT_STATUSES.map((s) => (
                <option key={s} value={s}>{DM_PROJECT_STATUS_LABELS[s]}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="crm-label" htmlFor="dm-project-priority">Priority</label>
            <select
              id="dm-project-priority"
              className="crm-select w-full"
              value={form.priority}
              onChange={(e) => setForm({ ...form, priority: e.target.value as DmPriority })}
            >
              {DM_PRIORITIES.map((p) => (
                <option key={p} value={p}>{DM_PRIORITY_LABELS[p]}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="crm-label" htmlFor="dm-project-start">Start date</label>
            <input
              id="dm-project-start"
              type="date"
              className="crm-input w-full"
              value={form.start_date}
              onChange={(e) => setForm({ ...form, start_date: e.target.value })}
            />
          </div>
          <div>
            <label className="crm-label" htmlFor="dm-project-due">Deadline</label>
            <input
              id="dm-project-due"
              type="date"
              className="crm-input w-full"
              value={form.due_date}
              onChange={(e) => setForm({ ...form, due_date: e.target.value })}
            />
          </div>
        </div>

        {canManageTeam ? (
          <>
            <div>
              <label className="crm-label" htmlFor="dm-project-owner">Project owner</label>
              <select
                id="dm-project-owner"
                className="crm-select w-full"
                value={form.owner_id}
                onChange={(e) => {
                  const owner = e.target.value;
                  setForm({
                    ...form,
                    owner_id: owner,
                    member_ids: owner && !form.member_ids.includes(owner) ? [...form.member_ids, owner] : form.member_ids,
                  });
                }}
              >
                <option value="">— No owner (Lead Marketer manages) —</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.full_name} · {roleLabel(m)}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-slate-500">
                The owner can create, assign and review tasks within this project.
              </p>
            </div>
            <div>
              <span className="crm-label">Team members</span>
              <MemberMultiSelect
                members={members}
                value={form.member_ids}
                lockedIds={form.owner_id ? [form.owner_id] : []}
                onChange={(ids) => setForm({ ...form, member_ids: ids })}
              />
            </div>
          </>
        ) : (
          <p className="text-[11px] text-slate-500">Ownership and team membership are managed by the Lead Marketer.</p>
        )}
      </form>
    </DmModal>
  );
};

// ---------------------------------------------------------------------------
// Task form
// ---------------------------------------------------------------------------

export const TaskFormModal: React.FC<{
  open: boolean;
  projects: DmProject[];
  defaultProjectId?: string;
  members: DmMember[];
  isLead: boolean;
  task?: DmTask | null;
  onClose: () => void;
  onSubmit: (input: TaskInput) => Promise<boolean>;
}> = ({ open, projects, defaultProjectId, members, isLead, task, onClose, onSubmit }) => {
  const editing = Boolean(task);
  const [form, setForm] = useState({
    project_id: '',
    title: '',
    description: '',
    assignee_id: '',
    priority: 'medium' as DmPriority,
    status: 'todo' as 'backlog' | 'todo',
    start_date: '',
    due_date: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm({
      project_id: task?.project_id ?? defaultProjectId ?? projects[0]?.id ?? '',
      title: task?.title ?? '',
      description: task?.description ?? '',
      assignee_id: task?.assignee_id ?? '',
      priority: task?.priority ?? 'medium',
      status: 'todo',
      start_date: task?.start_date ?? '',
      due_date: task?.due_date ?? '',
    });
    // Only when the pop-up opens: a data refresh must not discard typed text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task?.id]);

  const project = projects.find((p) => p.id === form.project_id);
  const assignable = useMemo(() => {
    if (!project) return [];
    // Lead Marketer may assign any DM member (auto-added to the team); owners pick from the team.
    return isLead ? members : members.filter((m) => project.member_ids.includes(m.id) || m.id === project.owner_id);
  }, [project, members, isLead]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.project_id) return setError('Select a project.');
    if (!form.title.trim()) return setError('Task title is required.');
    if (form.start_date && form.due_date && form.due_date < form.start_date) {
      return setError('Due date cannot be earlier than the start date.');
    }
    setBusy(true);
    const ok = await onSubmit({
      project_id: form.project_id,
      title: form.title,
      description: form.description,
      assignee_id: form.assignee_id || null,
      priority: form.priority,
      status: form.assignee_id ? form.status : 'backlog',
      start_date: form.start_date || null,
      due_date: form.due_date || null,
    });
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <DmModal
      open={open}
      title={editing ? `Edit ${task?.key}` : 'Create Task'}
      onClose={onClose}
      wide
      busy={busy}
      footer={
        <>
          <button type="button" className="crm-btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="dm-task-form" className="crm-btn-primary" disabled={busy}>
            {busy ? 'Saving...' : editing ? 'Save Task' : 'Create Task'}
          </button>
        </>
      }
    >
      <form id="dm-task-form" onSubmit={submit} className="space-y-3.5">
        <FormAlert message={error} />
        {!editing && (
          <div>
            <label className="crm-label" htmlFor="dm-task-project">Project *</label>
            <select
              id="dm-task-project"
              className="crm-select w-full"
              value={form.project_id}
              onChange={(e) => setForm({ ...form, project_id: e.target.value, assignee_id: '' })}
            >
              {projects.length === 0 && <option value="">No projects you can manage</option>}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.key} · {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label className="crm-label" htmlFor="dm-task-title">Title *</label>
          <input
            id="dm-task-title"
            className="crm-input w-full"
            value={form.title}
            maxLength={200}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            placeholder="e.g. Design LinkedIn carousel for product launch"
            autoFocus
          />
        </div>
        <div>
          <label className="crm-label" htmlFor="dm-task-desc">Description &amp; requirements</label>
          <textarea
            id="dm-task-desc"
            rows={5}
            className="crm-textarea"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder="What needs to be delivered, acceptance criteria, references..."
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="crm-label" htmlFor="dm-task-assignee">Assignee</label>
            <select
              id="dm-task-assignee"
              className="crm-select w-full"
              value={form.assignee_id}
              onChange={(e) => setForm({ ...form, assignee_id: e.target.value })}
            >
              <option value="">Unassigned (Backlog)</option>
              {assignable.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.full_name}
                  {project && !project.member_ids.includes(m.id) ? ' (will join team)' : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="crm-label" htmlFor="dm-task-priority">Priority</label>
            <select
              id="dm-task-priority"
              className="crm-select w-full"
              value={form.priority}
              onChange={(e) => setForm({ ...form, priority: e.target.value as DmPriority })}
            >
              {DM_PRIORITIES.map((p) => (
                <option key={p} value={p}>{DM_PRIORITY_LABELS[p]}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="crm-label" htmlFor="dm-task-start">Start date</label>
            <input
              id="dm-task-start"
              type="date"
              className="crm-input w-full"
              value={form.start_date}
              onChange={(e) => setForm({ ...form, start_date: e.target.value })}
            />
          </div>
          <div>
            <label className="crm-label" htmlFor="dm-task-due">Due date</label>
            <input
              id="dm-task-due"
              type="date"
              className="crm-input w-full"
              value={form.due_date}
              onChange={(e) => setForm({ ...form, due_date: e.target.value })}
            />
          </div>
        </div>
        {!editing && form.assignee_id && (
          <div>
            <label className="crm-label" htmlFor="dm-task-initial">Initial column</label>
            <select
              id="dm-task-initial"
              className="crm-select w-full"
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value as 'backlog' | 'todo' })}
            >
              <option value="todo">To Do (ready to start)</option>
              <option value="backlog">Backlog (not yet scheduled)</option>
            </select>
          </div>
        )}
      </form>
    </DmModal>
  );
};
