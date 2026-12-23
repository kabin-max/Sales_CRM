/**
 * HRMS — job openings (= public.careers) and the organisation lookups they use
 * (organisational departments and designations).
 *
 * A published, in-date opening has is_active = true, which is what the public
 * careers page already filters on — publishing here is publishing there.
 */
import type { HrContext } from './context.ts';
import { isActiveStatus } from './pipeline.ts';
import { ensure } from './policy.ts';
import { fields } from './validate.ts';
import {
  conflict,
  EMPLOYMENT_TYPE_LABELS,
  EMPLOYMENT_TYPES,
  HrError,
  JOB_STATUSES,
  notFound,
  QUESTION_TYPES,
  REPORTING_LEVELS,
  WORK_ARRANGEMENTS,
  type Application,
  type Designation,
  type JobOpening,
  type JobQuestion,
  type JobStatus,
  type OrgDepartment,
} from './types.ts';

// ---------------------------------------------------------------------------
// Organisational departments and designations
// ---------------------------------------------------------------------------

const DEFAULT_DEPARTMENTS = [
  ['sales', 'Sales'],
  ['marketing', 'Digital Marketing'],
  ['hr', 'Human Resources'],
  ['finance', 'Finance'],
  ['support', 'Support'],
] as const;

/** The company's departments. The five CRM departments are added on first use. */
export async function ensureDepartments(ctx: HrContext): Promise<OrgDepartment[]> {
  const rows = await ctx.repo.list<OrgDepartment>('hr_org_departments');
  if (rows.length) return rows;
  for (const [code, name] of DEFAULT_DEPARTMENTS) {
    try {
      await ctx.repo.insert('hr_org_departments', { code: `DEP-${code.toUpperCase()}`, name, workspace_department_code: code, status: 'active', created_at: ctx.iso() });
    } catch (err) {
      // Another request may have added it at the same moment.
      if (!(await ctx.repo.list<OrgDepartment>('hr_org_departments')).some((d) => d.name === name)) throw err;
    }
  }
  return ctx.repo.list<OrgDepartment>('hr_org_departments');
}

/** The HR department of an employee: the one HR assigned, else the one for their CRM department. */
export function departmentOf(depts: readonly OrgDepartment[], assignedId: string | null | undefined, workspaceCode: string): OrgDepartment | undefined {
  if (assignedId) return depts.find((d) => d.id === assignedId);
  return depts.find((d) => d.status === 'active' && d.workspace_department_code === workspaceCode);
}

export async function listDepartments(ctx: HrContext): Promise<OrgDepartment[]> {
  const rows = await ensureDepartments(ctx);
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveDepartment(ctx: HrContext, id: string | null, body: unknown): Promise<OrgDepartment> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin, 'Only an HR administrator can manage departments.');
  const f = fields(body);
  const name = f.requiredText('name', 'Department name', 120);
  const description = f.text('description', { max: 2000 });
  const headId = f.text('head_profile_id', { max: 64 });
  const parentId = f.text('parent_id', { max: 64 });
  const status = f.oneOf('status', ['active', 'inactive'] as const) ?? 'active';
  const workspace = f.oneOf('workspace_department_code', ['admin', 'marketing', 'hr', 'sales', 'finance', 'support'] as const);
  f.done();

  const all = await ctx.repo.list<OrgDepartment>('hr_org_departments');
  if (all.some((d) => d.id !== id && d.name.toLowerCase() === name.toLowerCase())) {
    throw conflict('A department with this name already exists.', 'DUPLICATE_NAME');
  }
  if (headId) await ctx.activeProfile(headId, 'Department head');
  if (parentId) {
    if (parentId === id) throw new HrError(422, 'VALIDATION', 'A department cannot be its own parent.', { fields: { parent_id: 'Choose another parent.' } });
    if (!all.some((d) => d.id === parentId)) throw notFound('The parent department');
    // no cycles
    let cursor: string | null = parentId;
    const seen = new Set<string>();
    while (cursor) {
      if (cursor === id) throw new HrError(422, 'VALIDATION', 'That parent would create a loop.', { fields: { parent_id: 'Choose another parent.' } });
      if (seen.has(cursor)) break;
      seen.add(cursor);
      cursor = all.find((d) => d.id === cursor)?.parent_id ?? null;
    }
  }
  const patch = {
    name,
    description,
    head_profile_id: headId,
    parent_id: parentId,
    status,
    workspace_department_code: workspace,
    updated_at: ctx.iso(),
  };
  if (id) {
    if (!all.some((d) => d.id === id)) throw notFound('The department');
    return ctx.repo.update<OrgDepartment>('hr_org_departments', id, patch);
  }
  return ctx.repo.insert<OrgDepartment>('hr_org_departments', {
    ...patch,
    code: await ctx.code('DEP', 'department', 3, false),
    created_at: ctx.iso(),
  });
}

export async function listDesignations(ctx: HrContext): Promise<Designation[]> {
  const rows = await ctx.repo.list<Designation>('hr_designations');
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveDesignation(ctx: HrContext, id: string | null, body: unknown): Promise<Designation> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin, 'Only an HR administrator can manage designations.');
  const f = fields(body);
  const name = f.requiredText('name', 'Designation name', 120);
  const departmentId = f.text('department_id', { max: 64 });
  const description = f.text('description', { max: 4000 });
  const level = f.oneOf('reporting_level', REPORTING_LEVELS, { required: true, label: 'Reporting level' });
  const skills = f.stringList('required_skills', { max: 40 });
  const category = f.oneOf('employment_category', EMPLOYMENT_TYPES);
  const status = f.oneOf('status', ['active', 'inactive'] as const) ?? 'active';
  f.done();
  if (departmentId && !(await ctx.repo.get('hr_org_departments', departmentId))) throw notFound('The department');
  const all = await ctx.repo.list<Designation>('hr_designations');
  if (all.some((d) => d.id !== id && d.name.toLowerCase() === name.toLowerCase() && (d.department_id ?? null) === departmentId)) {
    throw conflict('This designation already exists for that department.', 'DUPLICATE_NAME');
  }
  const patch = {
    name,
    department_id: departmentId,
    description,
    reporting_level: level,
    required_skills: skills,
    employment_category: category,
    status,
    updated_at: ctx.iso(),
  };
  if (id) {
    if (!all.some((d) => d.id === id)) throw notFound('The designation');
    return ctx.repo.update<Designation>('hr_designations', id, patch);
  }
  return ctx.repo.insert<Designation>('hr_designations', { ...patch, created_at: ctx.iso() });
}

// ---------------------------------------------------------------------------
// Job openings
// ---------------------------------------------------------------------------

function salaryText(min: number | null, max: number | null, currency: string | null): string | null {
  const cur = currency || 'NPR';
  const fmt = (n: number) => n.toLocaleString('en-US');
  if (min !== null && max !== null) return `${cur} ${fmt(min)} – ${fmt(max)}`;
  if (min !== null) return `From ${cur} ${fmt(min)}`;
  if (max !== null) return `Up to ${cur} ${fmt(max)}`;
  return null;
}

/** Legacy flag the website filters on. */
export function computeIsActive(status: JobStatus, deadline: string | null, today: string): boolean {
  return status === 'published' && (!deadline || deadline >= today);
}

interface JobPrivate {
  id: string;
  hiring_manager_id: string | null;
  recruiter_id: string | null;
  salary_min: number | null;
  salary_max: number | null;
  created_by: string | null;
}

const PRIVATE_KEYS = ['hiring_manager_id', 'recruiter_id', 'salary_min', 'salary_max', 'created_by'] as const;

/**
 * Old rows written by Digo-CMS have no job_status yet: read them sensibly.
 * `priv` merges the internal fields kept out of the public careers table.
 */
export function normalizeJob(row: JobOpening, priv?: JobPrivate | null): JobOpening {
  return {
    ...row,
    hiring_manager_id: priv?.hiring_manager_id ?? null,
    recruiter_id: priv?.recruiter_id ?? null,
    salary_min: priv?.salary_min ?? null,
    salary_max: priv?.salary_max ?? null,
    created_by: priv?.created_by ?? null,
    job_status: row.job_status ?? (row.is_active ? 'published' : 'closed'),
    skills: row.skills ?? [],
    questions: row.questions ?? [],
    positions: row.positions ?? 1,
    salary_visible: row.salary_visible ?? false,
    qualifications: row.qualifications ?? row.requirements ?? null,
    version: row.version ?? 1,
  };
}

function parseQuestions(raw: unknown, f: ReturnType<typeof fields>, ctx: HrContext): JobQuestion[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    f.addError('questions', 'Questions must be a list.');
    return [];
  }
  if (raw.length > 15) f.addError('questions', 'At most 15 application questions.');
  const out: JobQuestion[] = [];
  raw.forEach((q, i) => {
    const r = (q ?? {}) as Record<string, unknown>;
    const label = String(r.label ?? '').trim();
    const type = String(r.type ?? 'short_text') as JobQuestion['type'];
    if (!label || label.length > 300) f.addError(`questions.${i}`, 'Each question needs text (max 300 characters).');
    if (!QUESTION_TYPES.includes(type)) f.addError(`questions.${i}`, 'Choose a valid answer type.');
    const id = typeof r.id === 'string' && /^[a-z0-9-]{1,40}$/.test(r.id) ? r.id : `q-${ctx.randomHex(4)}`;
    out.push({ id, label, type, required: r.required === true });
  });
  return out;
}

/** One opening with its internal fields. */
export async function loadJob(ctx: HrContext, id: string): Promise<JobOpening | null> {
  const row = await ctx.repo.get<JobOpening>('careers', id);
  if (!row) return null;
  return normalizeJob(row, await ctx.repo.get<JobPrivate>('hr_job_private', id));
}

export async function loadJobs(ctx: HrContext): Promise<JobOpening[]> {
  const [rows, priv] = await Promise.all([ctx.repo.list<JobOpening>('careers'), ctx.repo.list<JobPrivate>('hr_job_private')]);
  const byId = new Map(priv.map((p) => [p.id, p]));
  return rows.map((r) => normalizeJob(r, byId.get(r.id)));
}

async function writePrivate(ctx: HrContext, id: string, patch: Partial<JobOpening>): Promise<void> {
  const data: Record<string, unknown> = {};
  for (const k of PRIVATE_KEYS) if (k in patch) data[k] = patch[k];
  if (!Object.keys(data).length) return;
  data.updated_at = ctx.iso();
  if (await ctx.repo.get('hr_job_private', id)) await ctx.repo.update('hr_job_private', id, data);
  else await ctx.repo.insert('hr_job_private', { id, hiring_manager_id: null, recruiter_id: null, salary_min: null, salary_max: null, created_by: null, ...data });
}

function publicPart(patch: Partial<JobOpening>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...patch };
  for (const k of PRIVATE_KEYS) delete out[k];
  return out;
}

export async function listJobs(ctx: HrContext): Promise<JobOpening[]> {
  const roles = await ctx.roles();
  const rows = await loadJobs(ctx);
  const visible = roles.isRecruiter
    ? rows
    : rows.filter((j) => j.hiring_manager_id && j.hiring_manager_id === ctx.actor.profile_id);
  return visible.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export async function getJob(ctx: HrContext, id: string): Promise<JobOpening> {
  const job = await loadJob(ctx, id);
  if (!job) throw notFound('The job opening');
  const roles = await ctx.roles();
  ensure(roles.isRecruiter || job.hiring_manager_id === ctx.actor.profile_id);
  return job;
}

type Assignment = Pick<JobPrivate, 'recruiter_id' | 'hiring_manager_id'>;

/**
 * The job opening's recruiter and hiring manager are the defaults for its
 * candidates. When either changes, every open application that still follows
 * the job (empty, or equal to the job's previous person) moves to the new
 * person. Candidates someone reassigned by hand keep their own owner, and a
 * job's person being removed never clears a candidate's owner.
 */
export async function syncOpenApplicationsWithJob(ctx: HrContext, careerId: string, before: Assignment, after: Assignment): Promise<number> {
  const keys = (['recruiter_id', 'hiring_manager_id'] as const).filter((k) => after[k] && after[k] !== before[k]);
  if (!keys.length) return 0;
  const apps = await ctx.repo.list<Application>('career_applications', { career_id: careerId });
  const open = apps.filter((a) => isActiveStatus(a.pipeline_status) && a.pipeline_status !== 'hired');
  const label = { recruiter_id: 'Recruiter', hiring_manager_id: 'Hiring manager' } as const;
  const moved: Record<'recruiter_id' | 'hiring_manager_id', Application[]> = { recruiter_id: [], hiring_manager_id: [] };
  for (const a of open) {
    const patch: Partial<Application> = {};
    for (const k of keys) {
      if (!a[k] || a[k] === before[k]) patch[k] = after[k];
    }
    if (!Object.keys(patch).length) continue;
    const updated = await ctx.repo.update<Application>('career_applications', a.id, { ...patch, updated_at: ctx.iso() }, a.version);
    for (const k of keys) {
      if (!(k in patch)) continue;
      moved[k].push(updated);
      const p = await ctx.profile(after[k]);
      await ctx.event(updated, 'assignment', `${label[k]} updated from the job opening: ${p?.full_name ?? label[k].toLowerCase()}`);
    }
  }
  if (moved.recruiter_id.length) {
    await ctx.notify([after.recruiter_id!], 'hr.application.assigned', `${moved.recruiter_id.length} candidate(s) assigned to you`, null, `/hr/recruitment/applications?job=${encodeURIComponent(careerId)}`);
  }
  const waiting = moved.hiring_manager_id.filter((a) => a.pipeline_status === 'pending_evaluation');
  if (waiting.length) {
    await ctx.notify([after.hiring_manager_id!], 'hr.application.hiring_manager', `${waiting.length} candidate(s) need your hiring decision`, null, '/hr/recruitment/applications?status=pending_evaluation');
  } else if (moved.hiring_manager_id.length) {
    await ctx.notify([after.hiring_manager_id!], 'hr.application.hiring_manager', `You are hiring manager for ${moved.hiring_manager_id.length} candidate(s)`, null, `/hr/recruitment/applications?job=${encodeURIComponent(careerId)}`);
  }
  return new Set([...moved.recruiter_id, ...moved.hiring_manager_id].map((a) => a.id)).size;
}

export async function saveJob(ctx: HrContext, id: string | null, body: unknown): Promise<JobOpening> {
  const roles = await ctx.roles();
  ensure(roles.isRecruiter, 'Only the HR team can manage job openings.');
  const f = fields(body);
  const title = f.requiredText('title', 'Job title', 150);
  const departmentId = f.text('department_id', { required: true, label: 'Department', max: 64 });
  const designationId = f.text('designation_id', { max: 64 });
  const description = f.requiredText('description', 'Job description', 20000);
  const responsibilities = f.text('responsibilities', { max: 20000 });
  const qualifications = f.text('qualifications', { max: 20000 });
  const skills = f.stringList('skills', { max: 40 });
  const expMin = f.number('experience_min_years', { min: 0, max: 50, label: 'Minimum experience' });
  const expMax = f.number('experience_max_years', { min: 0, max: 50, label: 'Maximum experience' });
  const employmentType = f.oneOf('employment_type', EMPLOYMENT_TYPES, { required: true, label: 'Employment type' });
  const positions = f.number('positions', { required: true, min: 1, max: 500, int: true, label: 'Number of vacancies' });
  const deadline = f.date('deadline', { label: 'Application deadline' });
  const location = f.text('location', { max: 200 });
  const arrangement = f.oneOf('work_arrangement', WORK_ARRANGEMENTS, { required: true, label: 'Work arrangement' });
  const salaryMin = f.number('salary_min', { min: 0, max: 1e9, label: 'Minimum salary' });
  const salaryMax = f.number('salary_max', { min: 0, max: 1e9, label: 'Maximum salary' });
  const currency = f.oneOf('salary_currency', ['NPR', 'USD'] as const) ?? 'NPR';
  const salaryVisible = f.bool('salary_visible');
  const benefits = f.text('benefits', { max: 5000 });
  const hiringManagerId = f.text('hiring_manager_id', { max: 64 });
  const recruiterId = f.text('recruiter_id', { max: 64 });
  const questions = parseQuestions(f.raw('questions'), f, ctx);
  const expectVersion = f.number('version', { int: true, min: 1 });
  if (expMin !== null && expMax !== null && expMax < expMin) f.addError('experience_max_years', 'Must be at least the minimum.');
  if (salaryMin !== null && salaryMax !== null && salaryMax < salaryMin) f.addError('salary_max', 'Must be at least the minimum.');
  f.done();

  const dept = await ctx.repo.get<OrgDepartment>('hr_org_departments', departmentId!);
  if (!dept) throw new HrError(422, 'VALIDATION', 'Choose a department.', { fields: { department_id: 'Choose a department.' } });
  if (designationId) {
    const des = await ctx.repo.get<Designation>('hr_designations', designationId);
    if (!des) throw new HrError(422, 'VALIDATION', 'Choose a designation.', { fields: { designation_id: 'Choose a designation.' } });
  }
  if (hiringManagerId) await ctx.hiringPanelProfile(hiringManagerId, 'Hiring manager', 'hiring_manager_id');
  if (recruiterId) await ctx.activeProfile(recruiterId, 'Recruiter');

  const patch: Partial<JobOpening> = {
    title,
    department_id: dept.id,
    department: dept.name,
    designation_id: designationId,
    description,
    responsibilities,
    qualifications,
    requirements: qualifications ?? '',
    skills,
    experience_min_years: expMin,
    experience_max_years: expMax,
    employment_type: employmentType,
    type: EMPLOYMENT_TYPE_LABELS[employmentType!],
    positions: positions!,
    deadline,
    location,
    work_arrangement: arrangement,
    salary_min: salaryMin,
    salary_max: salaryMax,
    salary_currency: currency,
    salary_visible: salaryVisible,
    salary_range: salaryVisible ? salaryText(salaryMin, salaryMax, currency) : null,
    benefits,
    questions,
    hiring_manager_id: hiringManagerId,
    recruiter_id: recruiterId,
    updated_by: ctx.actor.profile_id,
    updated_at: ctx.iso(),
  };

  if (id) {
    const job = await loadJob(ctx, id);
    if (!job) throw notFound('The job opening');
    if (job.job_status === 'archived') throw conflict('Archived openings cannot be edited.');
    patch.is_active = computeIsActive(job.job_status, deadline, ctx.today());
    // A posting saved by Digo-CMS before this module has no code yet.
    if (!job.job_code) patch.job_code = await ctx.code('JOB', 'job');
    await ctx.repo.update<JobOpening>('careers', id, publicPart(patch), expectVersion ?? job.version);
    await writePrivate(ctx, id, patch);
    await syncOpenApplicationsWithJob(ctx, id, job, { recruiter_id: recruiterId, hiring_manager_id: hiringManagerId });
    return (await loadJob(ctx, id))!;
  }
  const created = await ctx.repo.insert<JobOpening>('careers', {
    ...publicPart(patch),
    job_code: await ctx.code('JOB', 'job'),
    job_status: 'draft',
    is_active: false,
    application_link: '',
    created_at: ctx.iso(),
    published_at: null,
    closed_at: null,
  });
  await writePrivate(ctx, created.id, { ...patch, created_by: ctx.actor.email });
  return (await loadJob(ctx, created.id))!;
}

export async function setJobStatus(ctx: HrContext, id: string, body: unknown): Promise<JobOpening> {
  const roles = await ctx.roles();
  ensure(roles.isRecruiter, 'Only the HR team can publish or close job openings.');
  const f = fields(body);
  const action = f.oneOf('action', ['publish', 'unpublish', 'close', 'reopen', 'archive'] as const, { required: true, label: 'Action' });
  f.done();
  const job = await loadJob(ctx, id);
  if (!job) throw notFound('The job opening');
  const today = ctx.today();
  const allowed: Record<string, JobStatus[]> = {
    publish: ['draft', 'closed'],
    unpublish: ['published'],
    close: ['published', 'draft'],
    reopen: ['closed'],
    archive: ['closed', 'draft'],
  };
  if (!allowed[action!].includes(job.job_status)) {
    throw conflict(`An opening that is ${job.job_status} cannot be ${action === 'unpublish' ? 'unpublished' : `${action}ed`}.`, 'INVALID_JOB_STATUS');
  }
  const target: JobStatus = action === 'publish' || action === 'reopen' ? 'published' : action === 'unpublish' ? 'draft' : action === 'close' ? 'closed' : 'archived';
  if (target === 'published') {
    if (job.deadline && job.deadline < today) {
      throw new HrError(422, 'VALIDATION', 'The application deadline has passed. Set a new deadline first.', { fields: { deadline: 'Set a future deadline.' } });
    }
    if (!job.department_id) {
      throw new HrError(422, 'VALIDATION', 'Choose a department before publishing.', { fields: { department_id: 'Choose a department.' } });
    }
  }
  await ctx.repo.update<JobOpening>(
    'careers',
    id,
    {
      job_status: target,
      is_active: computeIsActive(target, job.deadline, today),
      published_at: target === 'published' ? ctx.iso() : job.published_at,
      closed_at: target === 'closed' ? ctx.iso() : target === 'published' ? null : job.closed_at,
      updated_by: ctx.actor.profile_id,
      updated_at: ctx.iso(),
    },
    job.version,
  );
  return (await loadJob(ctx, id))!;
}

/** Scheduled: close published openings whose deadline has passed. */
export async function closeExpiredJobs(ctx: HrContext): Promise<number> {
  const today = ctx.today();
  let closed = 0;
  for (const job of await loadJobs(ctx)) {
    if (job.job_status === 'published' && job.deadline && job.deadline < today) {
      await ctx.repo.update('careers', job.id, { job_status: 'closed', is_active: false, closed_at: ctx.iso(), updated_at: ctx.iso() });
      closed += 1;
    }
  }
  return closed;
}

/** What the public careers page may see: published, in date, no internal fields. */
export interface PublicJob {
  id: string;
  job_code: string | null;
  title: string;
  department: string | null;
  description: string;
  responsibilities: string | null;
  qualifications: string | null;
  skills: string[];
  experience_min_years: number | null;
  experience_max_years: number | null;
  employment_type: string | null;
  type: string | null;
  positions: number;
  deadline: string | null;
  location: string | null;
  work_arrangement: string | null;
  salary_range: string | null;
  benefits: string | null;
  questions: JobQuestion[];
  published_at: string | null;
}

export function toPublicJob(j: JobOpening): PublicJob {
  return {
    id: j.id,
    job_code: j.job_code,
    title: j.title,
    department: j.department,
    description: j.description,
    responsibilities: j.responsibilities,
    qualifications: j.qualifications,
    skills: j.skills,
    experience_min_years: j.experience_min_years,
    experience_max_years: j.experience_max_years,
    employment_type: j.employment_type,
    type: j.type,
    positions: j.positions,
    deadline: j.deadline,
    location: j.location,
    work_arrangement: j.work_arrangement,
    salary_range: j.salary_visible ? j.salary_range : null,
    benefits: j.benefits,
    questions: j.questions,
    published_at: j.published_at,
  };
}

export async function listPublicJobs(ctx: HrContext): Promise<PublicJob[]> {
  const today = ctx.today();
  return (await loadJobs(ctx))
    .filter((j) => computeIsActive(j.job_status, j.deadline, today))
    .sort((a, b) => (b.published_at ?? b.created_at).localeCompare(a.published_at ?? a.created_at))
    .map(toPublicJob);
}
