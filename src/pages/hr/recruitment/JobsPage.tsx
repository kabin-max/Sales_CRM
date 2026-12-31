import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Briefcase, Plus, Trash } from '@phosphor-icons/react';
import {
  EMPLOYMENT_TYPES,
  EMPLOYMENT_TYPE_LABELS,
  hrApi,
  QUESTION_TYPES,
  WORK_ARRANGEMENTS,
  type JobOpening,
  type JobQuestion,
  type JobStatus,
} from '@/lib/hrms/api';
import { useToast } from '@/context/ToastContext';
import { syncJobToWebsite } from '@/lib/hrms/websiteSync';
import { Badge, Empty, ErrorState, errorText, Field, fmtDate, FormError, Loading, PageHeader, PersonSelect, useHrLoad, useRecruitment, useSubmit } from './ui';

const JOB_TONE: Record<JobStatus, 'neutral' | 'emerald' | 'rose' | 'amber'> = { draft: 'neutral', published: 'emerald', closed: 'rose', archived: 'neutral' };
const ARRANGEMENT_LABEL: Record<string, string> = { onsite: 'On-site', hybrid: 'Hybrid', remote: 'Remote' };
const QUESTION_LABEL: Record<string, string> = { short_text: 'Short answer', long_text: 'Paragraph', yes_no: 'Yes / No', number: 'Number' };

type Action = 'publish' | 'unpublish' | 'close' | 'reopen' | 'archive';
const DONE: Record<Action, string> = { publish: 'published', unpublish: 'moved back to draft', close: 'closed', reopen: 'reopened', archive: 'archived' };
const ACTIONS_FOR: Record<JobStatus, Array<[Action, string]>> = {
  draft: [
    ['publish', 'Publish'],
    ['close', 'Close'],
    ['archive', 'Archive'],
  ],
  published: [
    ['unpublish', 'Unpublish'],
    ['close', 'Close'],
  ],
  closed: [
    ['reopen', 'Reopen'],
    ['archive', 'Archive'],
  ],
  archived: [],
};

export const JobStatusButtons: React.FC<{ job: JobOpening; onChanged?: (j: JobOpening) => void }> = ({ job, onChanged }) => {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <>
      {ACTIONS_FOR[job.job_status].map(([action, label]) => (
        <button
          key={action}
          type="button"
          disabled={busy}
          className={action === 'publish' || action === 'reopen' ? 'crm-btn-primary h-7 px-2.5 text-[11px]' : 'crm-btn-secondary h-7 px-2.5 text-[11px]'}
          onClick={async () => {
            setBusy(true);
            try {
              const updated = await hrApi.jobStatus(job.id, action);
              const syncError = await syncJobToWebsite(updated);
              if (syncError) showToast(syncError, 'error');
              else showToast(`${job.title}: ${DONE[action]}`);
              onChanged?.(updated);
            } catch (err) {
              showToast(errorText(err), 'error');
            } finally {
              setBusy(false);
            }
          }}
        >
          {label}
        </button>
      ))}
    </>
  );
};

export const JobsPage: React.FC = () => {
  const { data, error, loading, reload } = useHrLoad(() => hrApi.jobs(), [], 'jobs');
  const [filter, setFilter] = useState<JobStatus | ''>('');
  const jobs = useMemo(() => (data ?? []).filter((j) => (filter ? j.job_status === filter : j.job_status !== 'archived')), [data, filter]);
  return (
    <>
      <PageHeader
        title="Job openings"
        subtitle="Published openings appear on the careers page; closed or past-deadline openings stop accepting applications."
        actions={
          <Link to="/hr/recruitment/jobs/new" className="crm-btn-primary">
            <Plus size={14} weight="bold" /> New job opening
          </Link>
        }
      />
      <div className="crm-card overflow-hidden">
        <div className="crm-toolbar">
          <select className="crm-select" value={filter} onChange={(e) => setFilter(e.target.value as JobStatus | '')} aria-label="Filter by status">
            <option value="">Active (not archived)</option>
            <option value="draft">Draft</option>
            <option value="published">Published</option>
            <option value="closed">Closed</option>
            <option value="archived">Archived</option>
          </select>
          <span className="text-xs text-slate-500 tabular-nums">{jobs.length} openings</span>
        </div>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : loading && !data ? (
          <Loading />
        ) : jobs.length === 0 ? (
          <Empty icon={<Briefcase size={36} weight="duotone" className="mb-2 text-slate-300" />} title="No job openings" />
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Position</th>
                  <th>Department</th>
                  <th>Type</th>
                  <th>Positions</th>
                  <th>Deadline</th>
                  <th>Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td>
                      <Link to={`/hr/recruitment/jobs/${j.id}`} className="font-semibold text-slate-900 hover:text-blue-700">
                        {j.title}
                      </Link>
                      <div className="text-[11px] text-slate-500">
                        {j.job_code} · {j.location ?? '—'}
                        {j.work_arrangement ? ` · ${ARRANGEMENT_LABEL[j.work_arrangement]}` : ''}
                      </div>
                    </td>
                    <td>{j.department ?? '—'}</td>
                    <td>{j.employment_type ? EMPLOYMENT_TYPE_LABELS[j.employment_type] : j.type ?? '—'}</td>
                    <td className="tabular-nums">{j.positions}</td>
                    <td className="text-[11px]">{fmtDate(j.deadline)}</td>
                    <td>
                      <Badge tone={JOB_TONE[j.job_status]}>{j.job_status}</Badge>
                      {j.job_status === 'published' && !j.is_active && <div className="mt-0.5 text-[10px] text-amber-700">Deadline passed</div>}
                    </td>
                    <td className="text-right">
                      <div className="flex justify-end gap-1.5">
                        <Link to={`/hr/recruitment/applications?job=${j.id}`} className="crm-btn-ghost h-7 px-2.5 text-[11px]">
                          Candidates
                        </Link>
                        <JobStatusButtons job={j} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
};

// ---- editor ------------------------------------------------------------------------

interface JobForm {
  title: string;
  department_id: string;
  designation_id: string;
  description: string;
  responsibilities: string;
  qualifications: string;
  skills: string;
  experience_min_years: string;
  experience_max_years: string;
  employment_type: string;
  positions: string;
  deadline: string;
  location: string;
  work_arrangement: string;
  salary_min: string;
  salary_max: string;
  salary_currency: string;
  salary_visible: boolean;
  benefits: string;
  hiring_manager_id: string;
  recruiter_id: string;
  questions: Array<Partial<JobQuestion>>;
}

const toForm = (j?: JobOpening | null): JobForm => ({
  title: j?.title ?? '',
  department_id: j?.department_id ?? '',
  designation_id: j?.designation_id ?? '',
  description: j?.description ?? '',
  responsibilities: j?.responsibilities ?? '',
  qualifications: j?.qualifications ?? '',
  skills: (j?.skills ?? []).join(', '),
  experience_min_years: j?.experience_min_years?.toString() ?? '',
  experience_max_years: j?.experience_max_years?.toString() ?? '',
  employment_type: j?.employment_type ?? 'full_time',
  positions: String(j?.positions ?? 1),
  deadline: j?.deadline ?? '',
  location: j?.location ?? 'Kathmandu, Nepal',
  work_arrangement: j?.work_arrangement ?? 'onsite',
  salary_min: j?.salary_min?.toString() ?? '',
  salary_max: j?.salary_max?.toString() ?? '',
  salary_currency: j?.salary_currency ?? 'NPR',
  salary_visible: j?.salary_visible ?? false,
  benefits: j?.benefits ?? '',
  hiring_manager_id: j?.hiring_manager_id ?? '',
  recruiter_id: j?.recruiter_id ?? '',
  questions: j?.questions ?? [],
});

const num = (v: string) => (v.trim() === '' ? null : Number(v));

export const JobEditorPage: React.FC = () => {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { me } = useRecruitment();
  const meta = useHrLoad(async () => {
    const [departments, designations, job] = await Promise.all([hrApi.departments(), hrApi.designations(), isNew ? Promise.resolve(null) : hrApi.job(id!)]);
    return { departments, designations, job };
  }, [id]);
  const [form, setForm] = useState<JobForm | null>(null);
  const [job, setJob] = useState<JobOpening | null>(null);
  const { busy, error, fields, submit } = useSubmit();

  useEffect(() => {
    if (meta.data && !form) {
      setForm(toForm(meta.data.job));
      setJob(meta.data.job);
    }
  }, [meta.data, form]);

  if (meta.error)
    return (
      <div className="crm-card">
        <ErrorState message={meta.error} onRetry={meta.reload} />
      </div>
    );
  if (!form || !meta.data)
    return (
      <div className="crm-card">
        <Loading rows={6} />
      </div>
    );

  const set = <K extends keyof JobForm>(k: K, v: JobForm[K]) => setForm({ ...form, [k]: v });
  const departments = meta.data.departments.filter((d) => d.status === 'active' || d.id === form.department_id);
  const designations = meta.data.designations.filter((d) => (!form.department_id || !d.department_id || d.department_id === form.department_id) && (d.status === 'active' || d.id === form.designation_id));

  const save = async (publish: boolean) => {
    const body = {
      title: form.title,
      department_id: form.department_id || null,
      designation_id: form.designation_id || null,
      description: form.description,
      responsibilities: form.responsibilities || null,
      qualifications: form.qualifications || null,
      skills: form.skills
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      experience_min_years: num(form.experience_min_years),
      experience_max_years: num(form.experience_max_years),
      employment_type: form.employment_type,
      positions: num(form.positions),
      deadline: form.deadline || null,
      location: form.location || null,
      work_arrangement: form.work_arrangement,
      salary_min: num(form.salary_min),
      salary_max: num(form.salary_max),
      salary_currency: form.salary_currency,
      salary_visible: form.salary_visible,
      benefits: form.benefits || null,
      hiring_manager_id: form.hiring_manager_id || null,
      recruiter_id: form.recruiter_id || null,
      questions: form.questions,
      version: job?.version,
    };
    const saved = await submit(async () => {
      let j = await hrApi.saveJob(isNew ? null : id!, body);
      if (publish && j.job_status !== 'published') j = await hrApi.jobStatus(j.id, 'publish');
      return j;
    });
    if (saved) {
      const syncError = await syncJobToWebsite(saved);
      if (syncError) showToast(syncError, 'error');
      else showToast(publish ? 'Job opening published' : 'Job opening saved');
      setJob(saved);
      setForm(toForm(saved));
      if (isNew) navigate(`/hr/recruitment/jobs/${saved.id}`, { replace: true });
    }
  };

  const setQuestion = (i: number, patch: Partial<JobQuestion>) => set('questions', form.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)));

  return (
    <>
      <div>
        <Link to="/hr/recruitment/jobs" className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
          <ArrowLeft size={12} /> Job openings
        </Link>
        <PageHeader
          title={isNew ? 'New job opening' : form.title || 'Job opening'}
          subtitle={job ? `${job.job_code} · ${job.job_status}${job.published_at ? ` · published ${fmtDate(job.published_at)}` : ''}` : 'Saved as a draft until you publish it.'}
          actions={
            <>
              {job && <JobStatusButtons job={job} onChanged={(j) => { setJob(j); setForm(toForm(j)); }} />}
              <button type="button" className="crm-btn-secondary" disabled={busy} onClick={() => save(false)}>
                {isNew ? 'Save draft' : 'Save changes'}
              </button>
              {(!job || job.job_status === 'draft') && (
                <button type="button" className="crm-btn-primary" disabled={busy} onClick={() => save(true)}>
                  Save and publish
                </button>
              )}
            </>
          }
        />
      </div>
      <FormError message={error} />

      <form className="grid grid-cols-1 gap-5 xl:grid-cols-3" onSubmit={(e) => e.preventDefault()}>
        <div className="crm-card space-y-4 p-4 xl:col-span-2">
          <Field label="Job title" required error={fields.title}>
            <input className="crm-input w-full" value={form.title} onChange={(e) => set('title', e.target.value)} />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Department" required error={fields.department_id} hint={departments.length ? undefined : 'Add departments in Settings first.'}>
              <select className="crm-select w-full" value={form.department_id} onChange={(e) => setForm({ ...form, department_id: e.target.value, designation_id: '' })}>
                <option value="">Choose…</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Designation" error={fields.designation_id}>
              <select className="crm-select w-full" value={form.designation_id} onChange={(e) => set('designation_id', e.target.value)}>
                <option value="">None</option>
                {designations.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Job description" required error={fields.description}>
            <textarea className="crm-textarea w-full" rows={6} value={form.description} onChange={(e) => set('description', e.target.value)} />
          </Field>
          <Field label="Responsibilities" error={fields.responsibilities}>
            <textarea className="crm-textarea w-full" rows={5} value={form.responsibilities} onChange={(e) => set('responsibilities', e.target.value)} />
          </Field>
          <Field label="Qualifications and requirements" error={fields.qualifications}>
            <textarea className="crm-textarea w-full" rows={5} value={form.qualifications} onChange={(e) => set('qualifications', e.target.value)} />
          </Field>
          <Field label="Required skills" hint="Separate with commas" error={fields.skills}>
            <input className="crm-input w-full" value={form.skills} onChange={(e) => set('skills', e.target.value)} />
          </Field>
          <Field label="Benefits" error={fields.benefits}>
            <textarea className="crm-textarea w-full" rows={3} value={form.benefits} onChange={(e) => set('benefits', e.target.value)} />
          </Field>

          <div>
            <div className="flex items-center justify-between">
              <span className="crm-label">Application questions</span>
              <button type="button" className="crm-btn-ghost h-7 px-2 text-[11px]" onClick={() => set('questions', [...form.questions, { label: '', type: 'short_text', required: false }])}>
                <Plus size={12} weight="bold" /> Add question
              </button>
            </div>
            {fields.questions && <p className="mt-1 text-[11px] text-rose-600">{fields.questions}</p>}
            <div className="mt-2 space-y-2">
              {form.questions.map((q, i) => (
                <div key={q.id ?? i} className="flex flex-col gap-2 rounded-lg border border-slate-200 p-2 sm:flex-row sm:items-center">
                  <input className="crm-input flex-1" placeholder="Question" aria-label={`Question ${i + 1}`} value={q.label ?? ''} onChange={(e) => setQuestion(i, { label: e.target.value })} />
                  <select className="crm-select" aria-label={`Question ${i + 1} type`} value={q.type ?? 'short_text'} onChange={(e) => setQuestion(i, { type: e.target.value as JobQuestion['type'] })}>
                    {QUESTION_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {QUESTION_LABEL[t]}
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1.5 text-xs text-slate-600">
                    <input type="checkbox" checked={Boolean(q.required)} onChange={(e) => setQuestion(i, { required: e.target.checked })} /> Required
                  </label>
                  <button type="button" className="crm-icon-btn" aria-label="Remove question" onClick={() => set('questions', form.questions.filter((_, j) => j !== i))}>
                    <Trash size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="space-y-5">
          <div className="crm-card space-y-3 p-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Employment type" required error={fields.employment_type}>
                <select className="crm-select w-full" value={form.employment_type} onChange={(e) => set('employment_type', e.target.value)}>
                  {EMPLOYMENT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {EMPLOYMENT_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Positions" required error={fields.positions}>
                <input type="number" min={1} className="crm-input w-full" value={form.positions} onChange={(e) => set('positions', e.target.value)} />
              </Field>
              <Field label="Experience from (years)" error={fields.experience_min_years}>
                <input type="number" min={0} className="crm-input w-full" value={form.experience_min_years} onChange={(e) => set('experience_min_years', e.target.value)} />
              </Field>
              <Field label="to (years)" error={fields.experience_max_years}>
                <input type="number" min={0} className="crm-input w-full" value={form.experience_max_years} onChange={(e) => set('experience_max_years', e.target.value)} />
              </Field>
            </div>
            <Field label="Application deadline" hint="Applications close automatically after this date." error={fields.deadline}>
              <input type="date" className="crm-input w-full" value={form.deadline} onChange={(e) => set('deadline', e.target.value)} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Location" error={fields.location}>
                <input className="crm-input w-full" value={form.location} onChange={(e) => set('location', e.target.value)} />
              </Field>
              <Field label="Work arrangement" required error={fields.work_arrangement}>
                <select className="crm-select w-full" value={form.work_arrangement} onChange={(e) => set('work_arrangement', e.target.value)}>
                  {WORK_ARRANGEMENTS.map((w) => (
                    <option key={w} value={w}>
                      {ARRANGEMENT_LABEL[w]}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </div>

          <div className="crm-card space-y-3 p-4">
            <div className="grid grid-cols-3 gap-2">
              <Field label="Currency">
                <select className="crm-select w-full" value={form.salary_currency} onChange={(e) => set('salary_currency', e.target.value)}>
                  <option value="NPR">NPR</option>
                  <option value="USD">USD</option>
                </select>
              </Field>
              <Field label="Salary from" error={fields.salary_min}>
                <input type="number" min={0} className="crm-input w-full" value={form.salary_min} onChange={(e) => set('salary_min', e.target.value)} />
              </Field>
              <Field label="to" error={fields.salary_max}>
                <input type="number" min={0} className="crm-input w-full" value={form.salary_max} onChange={(e) => set('salary_max', e.target.value)} />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" checked={form.salary_visible} onChange={(e) => set('salary_visible', e.target.checked)} />
              Show the salary range on the careers page
            </label>
            <p className="text-[11px] text-slate-400">When hidden, the salary range is visible to the HR team only.</p>
          </div>

          <div className="crm-card space-y-3 p-4">
            <Field label="Hiring manager" error={fields.hiring_manager_id} hint="A department team lead (or HR / admin). Reviews evaluations and makes the hiring decision; open candidates following this job are updated when it changes.">
              <PersonSelect value={form.hiring_manager_id} onChange={(v) => set('hiring_manager_id', v)} placeholder="None" aria-label="Hiring manager" hiringPanelOnly />
            </Field>
            <Field label="Recruiter" error={fields.recruiter_id} hint="New applications are assigned to this person; open candidates following this job are updated when it changes.">
              <PersonSelect value={form.recruiter_id} onChange={(v) => set('recruiter_id', v)} placeholder="Unassigned" aria-label="Recruiter" />
            </Field>
            {!me.can.administer_hr && <p className="text-[11px] text-slate-400">Departments and designations are managed by HR administrators in Settings.</p>}
          </div>
        </div>
      </form>
    </>
  );
};
