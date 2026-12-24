import React, { useEffect, useState } from 'react';
import { Plus, Trash } from '@phosphor-icons/react';
import {
  EMPLOYMENT_TYPES,
  EMPLOYMENT_TYPE_LABELS,
  hrApi,
  REPORTING_LEVELS,
  type Designation,
  type DocumentRequirement,
  type HrSettings,
  type OrgDepartment,
} from '@/lib/hrms/api';
import { useToast } from '@/context/ToastContext';
import { Badge, ErrorState, errorText, Field, FormError, Loading, Modal, PageHeader, PersonSelect, Section, useHrLoad, useRecruitment, useSubmit } from './ui';

const ROLE_LABEL: Record<string, string> = {
  hr_admin: 'HR administrator',
  recruiter: 'Recruiter',
  final_approver: 'Final approver (management)',
  finance_approver: 'Finance approver',
};
const LEVEL_LABEL: Record<string, string> = { ceo: 'CEO', department_head: 'Department head', manager: 'Manager', team_leader: 'Team leader', employee: 'Employee' };

export const SettingsPage: React.FC = () => (
  <>
    <PageHeader title="HR settings" subtitle="Organization structure, who can do what in recruitment, and how the system behaves." />
    <GeneralSettings />
    <Grants />
    <Departments />
    <Designations />
    <DocumentRequirements />
  </>
);

const DocumentRequirements: React.FC = () => {
  const { data, error, loading, reload } = useHrLoad(() => hrApi.documentRequirements(), []);
  const [editing, setEditing] = useState<Partial<DocumentRequirement> | null>(null);
  return (
    <Section
      title="Onboarding documents"
      actions={
        <button className="crm-btn-secondary h-7 px-2.5 text-[11px]" onClick={() => setEditing({ required: true, sensitive: false, is_active: true, sort_order: 100 })}>
          <Plus size={12} weight="bold" /> Add document
        </button>
      }
    >
      <p className="mb-3 text-xs text-slate-500">
        What every new hire uploads. Mark identity documents (citizenship, PAN, passport…) as sensitive: only HR administrators can open them, and each opening is logged.
      </p>
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loading rows={2} />
      ) : (
        <div className="overflow-x-auto">
          <table className="crm-table crm-table-actions">
            <thead>
              <tr>
                <th>Document</th>
                <th>Required</th>
                <th>Sensitive</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(data ?? []).map((r) => (
                <tr key={r.id}>
                  <td>
                    <div className="font-medium text-slate-900">{r.label}</div>
                    {r.description && <div className="text-[11px] text-slate-500">{r.description}</div>}
                  </td>
                  <td>{r.required ? 'Yes' : 'Optional'}</td>
                  <td>{r.sensitive ? <Badge tone="amber">Sensitive</Badge> : '—'}</td>
                  <td>
                    <Badge tone={r.is_active ? 'emerald' : 'neutral'}>{r.is_active ? 'active' : 'inactive'}</Badge>
                  </td>
                  <td className="text-right">
                    <button className="crm-btn-ghost h-7 px-2.5 text-[11px]" onClick={() => setEditing(r)}>
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <RequirementDialog req={editing} onClose={() => setEditing(null)} />}
    </Section>
  );
};

const RequirementDialog: React.FC<{ req: Partial<DocumentRequirement>; onClose: () => void }> = ({ req, onClose }) => {
  const [form, setForm] = useState({
    label: req.label ?? '',
    description: req.description ?? '',
    required: req.required ?? true,
    sensitive: req.sensitive ?? false,
    is_active: req.is_active ?? true,
    sort_order: req.sort_order ?? 100,
  });
  const { busy, error, fields, submit } = useSubmit();
  return (
    <Modal
      open
      title={req.id ? 'Edit document' : 'Add document'}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button className="crm-btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="req-form" className="crm-btn-primary" disabled={busy}>
            Save
          </button>
        </>
      }
    >
      <form
        id="req-form"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await submit(() => hrApi.saveDocumentRequirement(req.id ?? null, { ...form, description: form.description || null }))) onClose();
        }}
      >
        <FormError message={error} />
        <Field label="Document name" required error={fields.label}>
          <input className="crm-input w-full" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} autoFocus />
        </Field>
        <Field label="Instructions for the new hire" error={fields.description}>
          <input className="crm-input w-full" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <Field label="Order" error={fields.sort_order}>
          <input type="number" min={0} className="crm-input w-32" value={form.sort_order} onChange={(e) => setForm({ ...form, sort_order: Number(e.target.value) })} />
        </Field>
        {(
          [
            ['required', 'Required before submitting'],
            ['sensitive', 'Identity document (HR administrators only)'],
            ['is_active', 'Active'],
          ] as const
        ).map(([k, label]) => (
          <label key={k} className="flex items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.checked })} /> {label}
          </label>
        ))}
      </form>
    </Modal>
  );
};

const GeneralSettings: React.FC = () => {
  const { data, error, loading, reload } = useHrLoad(() => hrApi.settings(), []);
  const [form, setForm] = useState<HrSettings | null>(null);
  const { busy, error: saveError, fields, submit } = useSubmit();
  const { showToast } = useToast();
  useEffect(() => {
    if (data) setForm(data);
  }, [data]);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !form)
    return (
      <div className="crm-card">
        <Loading rows={2} />
      </div>
    );
  return (
    <Section title="General">
      <form
        className="grid grid-cols-1 gap-3 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await submit(() => hrApi.saveSettings(form))) showToast('Settings saved');
        }}
      >
        <div className="sm:col-span-2">
          <FormError message={saveError} />
        </div>
        <Field label="Company name (used in emails and offer letters)" required error={fields.company_name}>
          <input className="crm-input w-full" value={form.company_name} onChange={(e) => setForm({ ...form, company_name: e.target.value })} />
        </Field>
        <Field label="Portal address (used for candidate offer links)" required error={fields.portal_url}>
          <input type="url" className="crm-input w-full" value={form.portal_url} onChange={(e) => setForm({ ...form, portal_url: e.target.value })} />
        </Field>
        <Field label="Copy new-application alerts to" hint="Optional shared HR inbox" error={fields.hr_notification_email}>
          <input type="email" className="crm-input w-full" value={form.hr_notification_email ?? ''} onChange={(e) => setForm({ ...form, hr_notification_email: e.target.value || null })} />
        </Field>
        <Field label="Keep recruitment records for (days after the final outcome)" hint="Company retention policy for CVs and candidate data." error={fields.retention_days}>
          <input type="number" min={30} className="crm-input w-full" value={form.retention_days} onChange={(e) => setForm({ ...form, retention_days: Number(e.target.value) })} />
        </Field>
        <label className="flex items-center gap-2 text-xs text-slate-700 sm:col-span-2">
          <input type="checkbox" checked={form.offers_require_approval} onChange={(e) => setForm({ ...form, offers_require_approval: e.target.checked })} />
          Offer letters must be approved by management before they are sent
        </label>
        <div className="sm:col-span-2 mt-2 border-t border-slate-100 pt-3">
          <div className="mb-2 text-xs font-semibold text-slate-800">Automated CV Screening (Amazon Textract + Nova Lite)</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Pass threshold (%) for interview round" hint="Applicants scoring at or above this % move to Shortlisted." error={fields.ats_pass_threshold}>
              <input
                type="number"
                min={1}
                max={100}
                className="crm-input w-full"
                value={form.ats_pass_threshold ?? 70}
                onChange={(e) => setForm({ ...form, ats_pass_threshold: Number(e.target.value) })}
              />
            </Field>
            <div className="space-y-2 pt-1 sm:col-span-2">
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={form.ats_enabled ?? true} onChange={(e) => setForm({ ...form, ats_enabled: e.target.checked })} />
                Automatically scan new applications with Textract + Amazon Nova Lite
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={form.ats_auto_shortlist_email ?? true}
                  onChange={(e) => setForm({ ...form, ats_auto_shortlist_email: e.target.checked })}
                />
                Automatically send interview-round email when score reaches threshold
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={form.ats_auto_reject_email ?? false}
                  onChange={(e) => setForm({ ...form, ats_auto_reject_email: e.target.checked })}
                />
                Automatically reject &amp; email candidates below threshold (unchecked = HR 1-click confirmation)
              </label>
            </div>
          </div>
        </div>
        <div className="sm:col-span-2 flex justify-end">
          <button className="crm-btn-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </form>
    </Section>
  );
};

const Grants: React.FC = () => {
  const { me, personName } = useRecruitment();
  const { data, error, loading, reload } = useHrLoad(() => hrApi.grants(), []);
  const [profileId, setProfileId] = useState('');
  const [role, setRole] = useState('recruiter');
  const [busy, setBusy] = useState(false);
  const { showToast } = useToast();
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    try {
      await fn();
      showToast(msg);
    } catch (err) {
      showToast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Recruitment roles">
      <p className="mb-3 text-xs text-slate-500">
        Everyone in the HR department can already manage recruitment, HR team leads are HR administrators, and organization admins can give final approval. Grant
        these roles to anyone else who needs them. Interviewers and hiring managers need no role: they are chosen per interview and per job opening.
      </p>
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loading rows={2} />
      ) : (
        <ul className="mb-3 divide-y divide-slate-100">
          {(data ?? []).length === 0 && <li className="py-2 text-xs text-slate-500">No extra roles granted.</li>}
          {(data ?? []).map((g) => (
            <li key={g.id} className="flex items-center justify-between py-2 text-xs">
              <span>
                <b>{personName(g.profile_id)}</b> — {ROLE_LABEL[g.role]}
              </span>
              <button className="crm-icon-btn" aria-label="Remove role" disabled={busy} onClick={() => run(() => hrApi.removeGrant(g.id), 'Role removed')}>
                <Trash size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex-1">
          <PersonSelect value={profileId} onChange={setProfileId} aria-label="Person" />
        </div>
        <select className="crm-select" value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role">
          {Object.entries(ROLE_LABEL)
            .filter(([k]) => me.can.admin || k === 'recruiter')
            .map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
        </select>
        <button
          className="crm-btn-primary"
          disabled={busy || !profileId}
          onClick={() =>
            run(async () => {
              await hrApi.addGrant({ profile_id: profileId, role });
              setProfileId('');
            }, 'Role granted')
          }
        >
          Grant
        </button>
      </div>
    </Section>
  );
};

const Departments: React.FC = () => {
  const { personName } = useRecruitment();
  const { data, error, loading, reload } = useHrLoad(() => hrApi.departments(), []);
  const [editing, setEditing] = useState<Partial<OrgDepartment> | null>(null);
  const byId = new Map((data ?? []).map((d) => [d.id, d.name]));
  return (
    <Section
      title="Departments"
      actions={
        <button className="crm-btn-secondary h-7 px-2.5 text-[11px]" onClick={() => setEditing({ status: 'active' })}>
          <Plus size={12} weight="bold" /> Add department
        </button>
      }
    >
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loading rows={2} />
      ) : (data ?? []).length === 0 ? (
        <p className="text-xs text-slate-500">No departments yet. Add the departments job openings belong to (e.g. Software Development, Cloud Services, Sales).</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="crm-table crm-table-actions">
            <thead>
              <tr>
                <th>Code</th>
                <th>Department</th>
                <th>Head</th>
                <th>Parent</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data!.map((d) => (
                <tr key={d.id}>
                  <td className="font-mono text-[11px]">{d.code}</td>
                  <td className="font-medium text-slate-900">{d.name}</td>
                  <td>{d.head_profile_id ? personName(d.head_profile_id) : '—'}</td>
                  <td>{d.parent_id ? byId.get(d.parent_id) ?? '—' : '—'}</td>
                  <td>
                    <Badge tone={d.status === 'active' ? 'emerald' : 'neutral'}>{d.status}</Badge>
                  </td>
                  <td className="text-right">
                    <button className="crm-btn-ghost h-7 px-2.5 text-[11px]" onClick={() => setEditing(d)}>
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <DepartmentDialog dept={editing} all={data ?? []} onClose={() => setEditing(null)} />}
    </Section>
  );
};

const DepartmentDialog: React.FC<{ dept: Partial<OrgDepartment>; all: OrgDepartment[]; onClose: () => void }> = ({ dept, all, onClose }) => {
  const [form, setForm] = useState({
    name: dept.name ?? '',
    description: dept.description ?? '',
    head_profile_id: dept.head_profile_id ?? '',
    parent_id: dept.parent_id ?? '',
    workspace_department_code: dept.workspace_department_code ?? '',
    status: dept.status ?? 'active',
  });
  const { busy, error, fields, submit } = useSubmit();
  return (
    <Modal
      open
      title={dept.id ? 'Edit department' : 'Add department'}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button className="crm-btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="dept-form" className="crm-btn-primary" disabled={busy}>
            Save
          </button>
        </>
      }
    >
      <form
        id="dept-form"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const body = { ...form, head_profile_id: form.head_profile_id || null, parent_id: form.parent_id || null, workspace_department_code: form.workspace_department_code || null } as Partial<OrgDepartment>;
          if (await submit(() => hrApi.saveDepartment(dept.id ?? null, body))) onClose();
        }}
      >
        <FormError message={error} />
        <Field label="Name" required error={fields.name}>
          <input className="crm-input w-full" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
        </Field>
        <Field label="Description" error={fields.description}>
          <textarea className="crm-textarea w-full" rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <Field label="Department head" error={fields.head_profile_id}>
          <PersonSelect value={form.head_profile_id} onChange={(v) => setForm({ ...form, head_profile_id: v })} placeholder="None" />
        </Field>
        <Field label="Parent department" error={fields.parent_id}>
          <select className="crm-select w-full" value={form.parent_id} onChange={(e) => setForm({ ...form, parent_id: e.target.value })}>
            <option value="">None (top level)</option>
            {all
              .filter((d) => d.id !== dept.id)
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="CRM workspace" hint="Which portal workspace employees of this department use." error={fields.workspace_department_code}>
          <select className="crm-select w-full" value={form.workspace_department_code} onChange={(e) => setForm({ ...form, workspace_department_code: e.target.value })}>
            <option value="">Not linked</option>
            {['admin', 'marketing', 'hr', 'sales', 'finance', 'support'].map((c) => (
              <option key={c} value={c}>
                {c[0].toUpperCase() + c.slice(1)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Status">
          <select className="crm-select w-full" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as OrgDepartment['status'] })}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </Field>
      </form>
    </Modal>
  );
};

const Designations: React.FC = () => {
  const depts = useHrLoad(() => hrApi.departments(), []);
  const { data, error, loading, reload } = useHrLoad(() => hrApi.designations(), []);
  const [editing, setEditing] = useState<Partial<Designation> | null>(null);
  const deptName = new Map((depts.data ?? []).map((d) => [d.id, d.name]));
  return (
    <Section
      title="Designations"
      actions={
        <button className="crm-btn-secondary h-7 px-2.5 text-[11px]" onClick={() => setEditing({ status: 'active', reporting_level: 'employee', required_skills: [] })}>
          <Plus size={12} weight="bold" /> Add designation
        </button>
      }
    >
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loading rows={2} />
      ) : (data ?? []).length === 0 ? (
        <p className="text-xs text-slate-500">No designations yet (e.g. Software Engineer, Cloud Engineer, HR Officer).</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="crm-table crm-table-actions">
            <thead>
              <tr>
                <th>Designation</th>
                <th>Department</th>
                <th>Level</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data!.map((d) => (
                <tr key={d.id}>
                  <td className="font-medium text-slate-900">{d.name}</td>
                  <td>{d.department_id ? deptName.get(d.department_id) ?? '—' : 'Any'}</td>
                  <td>{LEVEL_LABEL[d.reporting_level]}</td>
                  <td>
                    <Badge tone={d.status === 'active' ? 'emerald' : 'neutral'}>{d.status}</Badge>
                  </td>
                  <td className="text-right">
                    <button className="crm-btn-ghost h-7 px-2.5 text-[11px]" onClick={() => setEditing(d)}>
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <DesignationDialog des={editing} departments={depts.data ?? []} onClose={() => setEditing(null)} />}
    </Section>
  );
};

const DesignationDialog: React.FC<{ des: Partial<Designation>; departments: OrgDepartment[]; onClose: () => void }> = ({ des, departments, onClose }) => {
  const [form, setForm] = useState({
    name: des.name ?? '',
    department_id: des.department_id ?? '',
    description: des.description ?? '',
    reporting_level: des.reporting_level ?? 'employee',
    required_skills: (des.required_skills ?? []).join(', '),
    employment_category: des.employment_category ?? '',
    status: des.status ?? 'active',
  });
  const { busy, error, fields, submit } = useSubmit();
  return (
    <Modal
      open
      title={des.id ? 'Edit designation' : 'Add designation'}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button className="crm-btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="des-form" className="crm-btn-primary" disabled={busy}>
            Save
          </button>
        </>
      }
    >
      <form
        id="des-form"
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          const body = {
            ...form,
            department_id: form.department_id || null,
            employment_category: form.employment_category || null,
            required_skills: form.required_skills
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
          } as unknown as Partial<Designation>;
          if (await submit(() => hrApi.saveDesignation(des.id ?? null, body))) onClose();
        }}
      >
        <FormError message={error} />
        <Field label="Name" required error={fields.name}>
          <input className="crm-input w-full" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
        </Field>
        <Field label="Department" error={fields.department_id}>
          <select className="crm-select w-full" value={form.department_id} onChange={(e) => setForm({ ...form, department_id: e.target.value })}>
            <option value="">Any department</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Reporting level" required error={fields.reporting_level}>
            <select className="crm-select w-full" value={form.reporting_level} onChange={(e) => setForm({ ...form, reporting_level: e.target.value as Designation['reporting_level'] })}>
              {REPORTING_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {LEVEL_LABEL[l]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Employment category" error={fields.employment_category}>
            <select className="crm-select w-full" value={form.employment_category} onChange={(e) => setForm({ ...form, employment_category: e.target.value })}>
              <option value="">Any</option>
              {EMPLOYMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {EMPLOYMENT_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Required skills" hint="Separate with commas" error={fields.required_skills}>
          <input className="crm-input w-full" value={form.required_skills} onChange={(e) => setForm({ ...form, required_skills: e.target.value })} />
        </Field>
        <Field label="Description" error={fields.description}>
          <textarea className="crm-textarea w-full" rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <Field label="Status">
          <select className="crm-select w-full" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as Designation['status'] })}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </Field>
      </form>
    </Modal>
  );
};
