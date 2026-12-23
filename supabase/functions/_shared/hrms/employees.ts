/**
 * HRMS — Phase 6: Centralized Employee Directory, Org Hierarchy & 11-tab Profile.
 *
 * Never creates a second employee database: every employee is an existing
 * `public.profiles` row. `hr_employee_records` is a 1:1 HR metadata extension
 * lazily ensured when HR views or edits an employee (or when onboarding links
 * a newly provisioned profile).
 *
 * Sensitive fields (citizenship, PAN, bank details) live exclusively in
 * `hr_sensitive_info`, are always masked in standard reads, and can only be
 * revealed by an HR administrator with a stated purpose logged in the
 * append-only `hr_sensitive_access_log`.
 */
import type { HrContext } from './context.ts';
import { readUpload } from './intake.ts';
import { departmentOf, ensureDepartments } from './jobs.ts';
import { DOC_MAX_BYTES, DOC_TYPES, mask } from './onboarding.ts';
import { ensure } from './policy.ts';
import { fields } from './validate.ts';
import {
  EMPLOYMENT_STATUSES,
  EMPLOYMENT_TYPES,
  forbidden,
  HrError,
  invalid,
  notFound,
  PROBATION_STATUSES,
  FINANCE_SENSITIVE_FIELDS,
  SENSITIVE_FIELDS,
  WORK_ARRANGEMENTS,
  type AttendanceRecord,
  type Designation,
  type DirectoryProfile,
  type EmailMessage,
  type EmployeeDocument,
  type EmployeeHistoryEvent,
  type EmployeeHistoryKind,
  type EmployeeRecord,
  type EmployeeTraining,
  type Goal,
  type HrLeaveBalance,
  type HrLeaveRequest,
  type HrLeaveType,
  type Onboarding,
  type OnboardingDocument,
  type OnboardingPersonal,
  type OrgDepartment,
  type Payslip,
  type PerformanceReview,
  type Pip,
  type SalaryStructure,
  type SensitiveAccessLog,
  type SensitiveField,
  type SensitiveInfo,
  type TrainingCategory,
  type TrainingStatus,
} from './types.ts';

// ---------------------------------------------------------------------------
// Helpers & access control
// ---------------------------------------------------------------------------

export async function isManagerOf(ctx: HrContext, employeeProfileId: string): Promise<boolean> {
  if (!ctx.actor.profile_id || ctx.actor.profile_id === employeeProfileId) return false;
  const dir = await ctx.directory();
  const byId = new Map(dir.map((p) => [p.id, p]));
  let cursor = byId.get(employeeProfileId)?.manager_id ?? null;
  const seen = new Set<string>();
  while (cursor) {
    if (cursor === ctx.actor.profile_id) return true;
    if (seen.has(cursor)) break;
    seen.add(cursor);
    cursor = byId.get(cursor)?.manager_id ?? null;
  }
  return false;
}

export async function directReportIds(ctx: HrContext, managerId: string): Promise<string[]> {
  const dir = await ctx.directory();
  return dir.filter((p) => p.manager_id === managerId).map((p) => p.id);
}

export async function logEmployeeHistory(
  ctx: HrContext,
  profileId: string,
  kind: EmployeeHistoryKind,
  summary: string,
  opts: { reason?: string | null; data?: Record<string, unknown> | null } = {},
): Promise<EmployeeHistoryEvent> {
  return ctx.repo.insert<EmployeeHistoryEvent>('hr_employee_history', {
    profile_id: profileId,
    kind,
    summary,
    reason: opts.reason ?? null,
    data: opts.data ?? null,
    actor_id: ctx.actor.profile_id,
    actor_email: ctx.actor.email,
    actor_name: await ctx.actorName(),
    created_at: ctx.iso(),
  });
}

export async function ensureEmployeeRecord(ctx: HrContext, profileId: string, seed?: Partial<EmployeeRecord>): Promise<EmployeeRecord> {
  const existing = (await ctx.repo.list<EmployeeRecord>('hr_employee_records', { profile_id: profileId }))[0];
  if (existing) return existing;
  const code = await ctx.code('EMP', 'employee', 4, false);
  const now = ctx.iso();
  return ctx.repo.insert<EmployeeRecord>('hr_employee_records', {
    profile_id: profileId,
    employee_code: code,
    org_department_id: seed?.org_department_id ?? null,
    designation_id: seed?.designation_id ?? null,
    employment_type: seed?.employment_type ?? 'full_time',
    employment_status: seed?.employment_status ?? 'active',
    probation_end_date: seed?.probation_end_date ?? null,
    probation_status: seed?.probation_status ?? 'not_applicable',
    work_location: seed?.work_location ?? null,
    work_arrangement: seed?.work_arrangement ?? null,
    marital_status: seed?.marital_status ?? 'single',
    ssf_enrolled: seed?.ssf_enrolled ?? true,
    ssf_number: seed?.ssf_number ?? null,
    personal: seed?.personal ?? null,
    onboarding_id: seed?.onboarding_id ?? null,
    updated_by: ctx.actor.profile_id,
    created_at: now,
    updated_at: now,
  });
}

/** Called from onboarding.linkProfile so a hired candidate lands directly in the employee directory. */
export async function syncRecordFromOnboarding(ctx: HrContext, o: Onboarding, profileId: string): Promise<EmployeeRecord> {
  const existing = (await ctx.repo.list<EmployeeRecord>('hr_employee_records', { profile_id: profileId }))[0];
  const marital = o.personal?.marital_status?.toLowerCase() === 'married' ? 'married' : 'single';
  const patch = {
    org_department_id: o.org_department_id ?? existing?.org_department_id ?? null,
    designation_id: o.designation_id ?? existing?.designation_id ?? null,
    employment_type: o.employment_type ?? existing?.employment_type ?? 'full_time',
    employment_status: existing?.employment_status ?? 'probation',
    probation_status: existing?.probation_status ?? 'in_progress',
    marital_status: marital as 'single' | 'married',
    personal: o.personal ?? existing?.personal ?? null,
    onboarding_id: o.id,
    updated_by: ctx.actor.profile_id,
    updated_at: ctx.iso(),
  };
  let rec: EmployeeRecord;
  if (existing) {
    rec = await ctx.repo.update<EmployeeRecord>('hr_employee_records', existing.id, patch, existing.version);
  } else {
    rec = await ensureEmployeeRecord(ctx, profileId, patch);
  }
  await logEmployeeHistory(ctx, profileId, 'onboarding', `Onboarding ${o.onboarding_code} completed and linked to employee profile`);
  return rec;
}

function maskedSensitive(info: SensitiveInfo | null): Record<SensitiveField, string | null> {
  const out = {} as Record<SensitiveField, string | null>;
  for (const k of SENSITIVE_FIELDS) {
    const v = info?.[k] ?? null;
    if (!v) out[k] = null;
    else if (k === 'citizenship_no' || k === 'pan_no' || k === 'bank_account_no') out[k] = mask(v);
    else out[k] = v;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Directory list & org hierarchy
// ---------------------------------------------------------------------------

export interface EmployeeListItem {
  profile_id: string;
  employee_code: string | null;
  full_name: string;
  email: string;
  phone: string | null;
  workspace_department_code: string;
  org_role: string;
  account_status: string;
  org_department_id: string | null;
  org_department_name: string | null;
  designation_id: string | null;
  designation_name: string | null;
  reporting_level: string | null;
  job_title: string | null;
  manager_id: string | null;
  manager_name: string | null;
  joined_on: string | null;
  employment_type: string;
  employment_status: string;
  probation_status: string;
  probation_end_date: string | null;
  work_location: string | null;
  work_arrangement: string | null;
}

export interface EmployeeDirectoryResponse {
  items: EmployeeListItem[];
  total: number;
  page: number;
  page_size: number;
  departments: OrgDepartment[];
  designations: Designation[];
}

export async function listEmployees(
  ctx: HrContext,
  query: { q?: string; department_id?: string; status?: string; employment_type?: string; sort?: string; dir?: string; page?: number; page_size?: number } = {},
): Promise<EmployeeDirectoryResponse> {
  const roles = await ctx.roles();
  const isHrOrFin = roles.isRecruiter || roles.isHrAdmin || roles.isFinance || roles.isFinalApprover || roles.isAdmin;
  const dir = await ctx.directory();
  const myReports = ctx.actor.profile_id ? new Set(await directReportIds(ctx, ctx.actor.profile_id)) : new Set<string>();

  // Regular employees only see themselves (and direct reports if they are a manager).
  const visibleProfiles = isHrOrFin
    ? dir
    : dir.filter((p) => p.id === ctx.actor.profile_id || myReports.has(p.id));

  const [records, depts, desigs] = await Promise.all([
    ctx.repo.list<EmployeeRecord>('hr_employee_records'),
    ensureDepartments(ctx),
    ctx.repo.list<Designation>('hr_designations'),
  ]);
  const recByProfile = new Map(records.map((r) => [r.profile_id, r]));
  const desigById = new Map(desigs.map((d) => [d.id, d]));
  const nameById = new Map(dir.map((p) => [p.id, p.full_name]));

  let items: EmployeeListItem[] = visibleProfiles.map((p) => {
    const r = recByProfile.get(p.id);
    const d = departmentOf(depts, r?.org_department_id, p.department_code);
    const des = r?.designation_id ? desigById.get(r.designation_id) : undefined;
    return {
      profile_id: p.id,
      employee_code: r?.employee_code ?? null,
      full_name: p.full_name,
      email: p.email,
      phone: p.phone ?? r?.personal?.personal_phone ?? null,
      workspace_department_code: p.department_code,
      org_role: p.org_role,
      account_status: p.status,
      org_department_id: d?.id ?? null,
      org_department_name: d?.name ?? null,
      designation_id: r?.designation_id ?? null,
      designation_name: des?.name ?? null,
      reporting_level: des?.reporting_level ?? null,
      job_title: p.job_title ?? des?.name ?? null,
      manager_id: p.manager_id,
      manager_name: p.manager_id ? nameById.get(p.manager_id) ?? null : null,
      joined_on: p.joined_on ?? null,
      employment_type: r?.employment_type ?? 'full_time',
      employment_status: r?.employment_status ?? (p.status === 'active' ? 'active' : 'resigned'),
      probation_status: r?.probation_status ?? 'not_applicable',
      probation_end_date: r?.probation_end_date ?? null,
      work_location: r?.work_location ?? null,
      work_arrangement: r?.work_arrangement ?? null,
    };
  });

  if (query.q) {
    const needle = query.q.toLowerCase();
    items = items.filter((i) =>
      [i.full_name, i.email, i.employee_code ?? '', i.job_title ?? '', i.org_department_name ?? '', i.designation_name ?? '']
        .join(' ')
        .toLowerCase()
        .includes(needle),
    );
  }
  if (query.department_id) {
    items = items.filter((i) => i.org_department_id === query.department_id);
  }
  if (query.status) {
    items = items.filter((i) => i.employment_status === query.status);
  }
  if (query.employment_type) {
    items = items.filter((i) => i.employment_type === query.employment_type);
  }

  const sortField = query.sort || 'full_name';
  const mult = query.dir === 'desc' ? -1 : 1;
  items.sort((a, b) => {
    const av = String((a as unknown as Record<string, unknown>)[sortField] ?? '');
    const bv = String((b as unknown as Record<string, unknown>)[sortField] ?? '');
    return av.localeCompare(bv) * mult;
  });

  const total = items.length;
  const pageSize = Math.min(100, Math.max(1, Number(query.page_size) || 50));
  const page = Math.max(1, Number(query.page) || 1);
  const sliced = items.slice((page - 1) * pageSize, page * pageSize);

  return {
    items: sliced,
    total,
    page,
    page_size: pageSize,
    departments: depts.sort((a, b) => a.name.localeCompare(b.name)),
    designations: desigs.sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export interface OrgTreeNode {
  profile_id: string;
  full_name: string;
  email: string;
  job_title: string | null;
  org_department_name: string | null;
  designation_name: string | null;
  reporting_level: string | null;
  manager_id: string | null;
  direct_reports: OrgTreeNode[];
}

export async function getOrgHierarchy(ctx: HrContext): Promise<{ roots: OrgTreeNode[]; total_active: number }> {
  const dir = (await ctx.directory()).filter((p) => p.status === 'active');
  const [records, depts, desigs] = await Promise.all([
    ctx.repo.list<EmployeeRecord>('hr_employee_records'),
    ensureDepartments(ctx),
    ctx.repo.list<Designation>('hr_designations'),
  ]);
  const recByProfile = new Map(records.map((r) => [r.profile_id, r]));
  const desigById = new Map(desigs.map((d) => [d.id, d]));

  const nodes = new Map<string, OrgTreeNode>();
  for (const p of dir) {
    const r = recByProfile.get(p.id);
    const dept = departmentOf(depts, r?.org_department_id, p.department_code);
    const des = r?.designation_id ? desigById.get(r.designation_id) : undefined;
    nodes.set(p.id, {
      profile_id: p.id,
      full_name: p.full_name,
      email: p.email,
      job_title: p.job_title ?? des?.name ?? null,
      org_department_name: dept?.name ?? null,
      designation_name: des?.name ?? null,
      reporting_level: des?.reporting_level ?? (p.org_role === 'admin' ? 'ceo' : p.org_role === 'team_lead' ? 'team_leader' : 'employee'),
      manager_id: p.manager_id,
      direct_reports: [],
    });
  }

  const roots: OrgTreeNode[] = [];
  for (const node of nodes.values()) {
    if (node.manager_id && node.manager_id !== node.profile_id && nodes.has(node.manager_id)) {
      nodes.get(node.manager_id)!.direct_reports.push(node);
    } else {
      roots.push(node);
    }
  }
  const sortTree = (arr: OrgTreeNode[]) => {
    arr.sort((a, b) => a.full_name.localeCompare(b.full_name));
    for (const n of arr) sortTree(n.direct_reports);
  };
  sortTree(roots);
  return { roots, total_active: dir.length };
}

// ---------------------------------------------------------------------------
// Centralized 11-Tab Employee Profile
// ---------------------------------------------------------------------------

export interface EmployeeProfileDetail {
  profile: DirectoryProfile;
  record: EmployeeRecord;
  department: OrgDepartment | null;
  designation: Designation | null;
  manager: { id: string; full_name: string; job_title: string | null; email: string } | null;
  direct_reports: Array<{ id: string; full_name: string; job_title: string | null; email: string }>;
  sensitive: Record<SensitiveField, string | null> | null;
  sensitive_provided: boolean;
  documents: Array<{
    id: string;
    source: 'employee' | 'onboarding';
    doc_type: string;
    title: string;
    file_name: string;
    mime: string;
    size_bytes: number;
    sensitive: boolean;
    notes: string | null;
    uploaded_at: string;
  }>;
  attendance: {
    recent: AttendanceRecord[];
    month_summary: { month: string; present: number; late: number; remote: number; half_day: number; on_leave: number; absent: number; total_hours: number; overtime_hours: number };
  };
  leave: {
    balances: Array<{ leave_type_id: string; code: string; name: string; is_paid: boolean; allotted: number; carried_forward: number; used: number; remaining: number }>;
    requests: Array<HrLeaveRequest & { leave_type_name: string }>;
  };
  payroll: {
    current_salary: SalaryStructure | null;
    salary_history: SalaryStructure[];
    payslips: Payslip[];
  } | null;
  performance: {
    reviews: Array<PerformanceReview & { cycle_name: string }>;
    pips: Pip[];
  } | null;
  goals: Goal[];
  trainings: EmployeeTraining[];
  history: EmployeeHistoryEvent[];
  emails: EmailMessage[];
  can: {
    edit_profile: boolean;
    view_sensitive: boolean;
    reveal_sensitive: boolean;
    manage_documents: boolean;
    view_payroll: boolean;
    edit_salary: boolean;
    manage_performance: boolean;
    manage_goals: boolean;
    manage_trainings: boolean;
  };
}

export async function getEmployeeProfile(ctx: HrContext, profileId: string): Promise<EmployeeProfileDetail> {
  const roles = await ctx.roles();
  const isSelf = ctx.actor.profile_id === profileId;
  const managerOf = await isManagerOf(ctx, profileId);
  const canView = isSelf || managerOf || roles.isHrAdmin || roles.isRecruiter || roles.isFinance || roles.isFinalApprover || roles.isAdmin;
  if (!canView) throw forbidden('You do not have permission to view this employee profile.');

  const dir = await ctx.directory();
  const profile = dir.find((p) => p.id === profileId);
  if (!profile) throw notFound('The employee');

  const existingRecord = (await ctx.repo.list<EmployeeRecord>('hr_employee_records', { profile_id: profileId }))[0];
  const record: EmployeeRecord = existingRecord ?? {
    id: `virtual-${profileId}`,
    profile_id: profileId,
    employee_code: 'Pending',
    org_department_id: null,
    designation_id: null,
    employment_type: 'full_time',
    employment_status: profile.status === 'active' ? 'active' : 'resigned',
    probation_end_date: null,
    probation_status: 'not_applicable',
    work_location: null,
    work_arrangement: null,
    marital_status: 'single',
    ssf_enrolled: true,
    ssf_number: null,
    personal: null,
    onboarding_id: null,
    updated_by: null,
    created_at: ctx.iso(),
    updated_at: ctx.iso(),
    version: 1,
  };

  const [depts, desigs, sensRows, empDocs, onbRows, attRows, leaveTypes, leaveBals, leaveReqs, salaries, payslips, goals, reviews, cycles, pips, trainings, history, emails] =
    await Promise.all([
      ctx.repo.list<OrgDepartment>('hr_org_departments'),
      ctx.repo.list<Designation>('hr_designations'),
      ctx.repo.list<SensitiveInfo>('hr_sensitive_info', { profile_id: profileId }),
      ctx.repo.list<EmployeeDocument>('hr_employee_documents', { profile_id: profileId }),
      ctx.repo.list<Onboarding>('hr_onboarding', { profile_id: profileId }),
      ctx.repo.list<AttendanceRecord>('hr_attendance_records', { profile_id: profileId }),
      ctx.repo.list<HrLeaveType>('leave_types'),
      ctx.repo.list<HrLeaveBalance>('leave_balances', { user_id: profileId }),
      ctx.repo.list<HrLeaveRequest>('leave_requests', { user_id: profileId }),
      ctx.repo.list<SalaryStructure>('hr_salary_structures', { profile_id: profileId }),
      ctx.repo.list<Payslip>('hr_payslips', { profile_id: profileId }),
      ctx.repo.list<Goal>('hr_goals', { profile_id: profileId }),
      ctx.repo.list<PerformanceReview>('hr_performance_reviews', { profile_id: profileId }),
      ctx.repo.list<{ id: string; name: string }>('hr_review_cycles'),
      ctx.repo.list<Pip>('hr_pips', { profile_id: profileId }),
      ctx.repo.list<EmployeeTraining>('hr_employee_trainings', { profile_id: profileId }),
      ctx.repo.list<EmployeeHistoryEvent>('hr_employee_history', { profile_id: profileId }),
      ctx.repo.list<EmailMessage>('hr_email_messages', { employee_id: profileId }),
    ]);

  // Also include verified onboarding docs linked to this profile
  const onboardingDocs: OnboardingDocument[] = [];
  for (const onb of onbRows) {
    const docs = await ctx.repo.list<OnboardingDocument>('hr_onboarding_documents', { onboarding_id: onb.id, is_current: true });
    onboardingDocs.push(...docs);
  }

  const department = record.org_department_id ? depts.find((d) => d.id === record.org_department_id) ?? null : null;
  const designation = record.designation_id ? desigs.find((d) => d.id === record.designation_id) ?? null : null;
  const managerProf = profile.manager_id ? dir.find((p) => p.id === profile.manager_id) ?? null : null;
  const directReports = dir
    .filter((p) => p.manager_id === profileId && p.status === 'active')
    .map((p) => ({ id: p.id, full_name: p.full_name, job_title: p.job_title, email: p.email }))
    .sort((a, b) => a.full_name.localeCompare(b.full_name));

  // Sensitive info visibility: HR Admin, Recruiter (masked), Finance (masked for payroll bank check), or Self (masked)
  const canViewSensitive = roles.isHrAdmin || roles.isRecruiter || roles.isFinance || isSelf;
  const sens = sensRows[0] ?? null;

  // Attendance summary for current Nepal month
  const currentMonth = ctx.today().slice(0, 7);
  const monthAtt = attRows.filter((a) => a.work_date.startsWith(currentMonth));
  const monthSummary = {
    month: currentMonth,
    present: monthAtt.filter((a) => a.status === 'present').length,
    late: monthAtt.filter((a) => a.status === 'late').length,
    remote: monthAtt.filter((a) => a.status === 'remote' || a.work_mode === 'remote').length,
    half_day: monthAtt.filter((a) => a.status === 'half_day').length,
    on_leave: monthAtt.filter((a) => a.status === 'on_leave').length,
    absent: monthAtt.filter((a) => a.status === 'absent').length,
    total_hours: Math.round((monthAtt.reduce((s, a) => s + Number(a.worked_minutes || 0), 0) / 60) * 10) / 10,
    overtime_hours: Math.round((monthAtt.reduce((s, a) => s + Number(a.overtime_minutes || 0), 0) / 60) * 10) / 10,
  };

  // Leave balances for current year
  const thisYear = ctx.year();
  const ltById = new Map(leaveTypes.map((t) => [t.id, t]));
  const balances = leaveTypes
    .filter((t) => t.is_active)
    .map((lt) => {
      const b = leaveBals.find((x) => x.leave_type_id === lt.id && Number(x.year) === thisYear);
      const allotted = b ? Number(b.allotted_days) : Number(lt.default_days);
      const cf = b ? Number(b.carried_forward ?? 0) : 0;
      const used = b ? Number(b.used_days) : 0;
      return {
        leave_type_id: lt.id,
        code: lt.code,
        name: lt.name,
        is_paid: lt.is_paid !== false,
        allotted,
        carried_forward: cf,
        used,
        remaining: Math.max(0, Math.round((allotted + cf - used) * 10) / 10),
      };
    });

  // Payroll visibility: Self (approved/paid payslips + own current salary), HR Admin, Finance, Authorized Management
  const canViewPayroll = isSelf || roles.isHrAdmin || roles.isFinance || roles.isFinalApprover || roles.isAdmin;
  const visiblePayslips = payslips
    .filter((p) => (isSelf && !roles.isHrAdmin && !roles.isFinance && !roles.isAdmin ? p.status === 'approved' || p.status === 'paid' : true))
    .map((p) => (isSelf && !roles.isHrAdmin && !roles.isFinance ? { ...p, payment_note: null } : p))
    .sort((a, b) => b.year - a.year || b.month - a.month);
  const sortedSalaries = [...salaries].sort((a, b) => b.effective_from.localeCompare(a.effective_from));

  // Performance confidentiality: Self, Manager, HR Admin, Authorized Management
  const canViewPerf = isSelf || managerOf || roles.isHrAdmin || roles.isFinalApprover || roles.isAdmin;
  const cycleById = new Map(cycles.map((c) => [c.id, c.name]));

  // Documents (hide sensitive docs from non-HR-Admin except self's own uploaded docs)
  const docReqs = await ctx.repo.list<{ doc_type: string; label: string; sensitive: boolean }>('hr_document_requirements');
  const reqMap = new Map(docReqs.map((r) => [r.doc_type, r]));
  const combinedDocs = [
    ...empDocs.map((d) => ({
      id: d.id,
      source: 'employee' as const,
      doc_type: d.doc_type,
      title: d.title,
      file_name: d.file_name,
      mime: d.mime,
      size_bytes: d.size_bytes,
      sensitive: d.sensitive,
      notes: d.notes,
      uploaded_at: d.uploaded_at,
    })),
    ...onboardingDocs.map((d) => {
      const req = reqMap.get(d.doc_type);
      return {
        id: d.id,
        source: 'onboarding' as const,
        doc_type: d.doc_type,
        title: req?.label ?? d.doc_type,
        file_name: d.file_name,
        mime: d.mime,
        size_bytes: d.size_bytes,
        sensitive: Boolean(req?.sensitive),
        notes: d.review_note,
        uploaded_at: d.uploaded_at,
      };
    }),
  ]
    .filter((d) => !d.sensitive || roles.isHrAdmin || isSelf)
    .sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at));

  return {
    profile,
    record,
    department,
    designation,
    manager: managerProf ? { id: managerProf.id, full_name: managerProf.full_name, job_title: managerProf.job_title, email: managerProf.email } : null,
    direct_reports: directReports,
    sensitive: canViewSensitive ? maskedSensitive(sens) : null,
    sensitive_provided: Boolean(sens && SENSITIVE_FIELDS.some((k) => sens[k])),
    documents: combinedDocs,
    attendance: {
      recent: [...attRows].sort((a, b) => b.work_date.localeCompare(a.work_date)).slice(0, 60),
      month_summary: monthSummary,
    },
    leave: {
      balances,
      requests: [...leaveReqs]
        .sort((a, b) => b.start_date.localeCompare(a.start_date))
        .map((r) => ({ ...r, leave_type_name: ltById.get(r.leave_type_id)?.name ?? 'Leave' })),
    },
    payroll: canViewPayroll
      ? {
          current_salary: sortedSalaries.find((s) => s.is_current) ?? sortedSalaries[0] ?? null,
          salary_history: sortedSalaries,
          payslips: visiblePayslips,
        }
      : null,
    performance: canViewPerf
      ? {
          reviews: [...reviews]
            .sort((a, b) => b.created_at.localeCompare(a.created_at))
            .map((r) => ({
              ...r,
              // Hide HR internal notes from the employee until completed
              hr_notes: isSelf && !roles.isHrAdmin && r.status !== 'completed' ? null : r.hr_notes,
              cycle_name: cycleById.get(r.cycle_id) ?? 'Review Cycle',
            })),
          pips: [...pips].sort((a, b) => b.created_at.localeCompare(a.created_at)),
        }
      : null,
    goals: [...goals].sort((a, b) => b.due_date.localeCompare(a.due_date)),
    trainings: [...trainings].sort((a, b) => (b.issued_on ?? b.created_at).localeCompare(a.issued_on ?? a.created_at)),
    history: [...history].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    emails: [...emails].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    can: {
      edit_profile: roles.isHrAdmin,
      view_sensitive: canViewSensitive,
      reveal_sensitive: roles.isHrAdmin || roles.isFinance,
      manage_documents: roles.isHrAdmin || roles.isRecruiter,
      view_payroll: canViewPayroll,
      edit_salary: roles.isHrAdmin,
      manage_performance: roles.isHrAdmin || managerOf,
      manage_goals: roles.isHrAdmin || managerOf,
      manage_trainings: roles.isHrAdmin || isSelf || managerOf,
    },
  };
}

// ---------------------------------------------------------------------------
// Update employee employment & personal details (HR Admin)
// ---------------------------------------------------------------------------

export async function updateEmployeeRecord(ctx: HrContext, profileId: string, body: unknown): Promise<EmployeeProfileDetail> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin, 'Only an HR administrator can edit employee records.');

  const dir = await ctx.directory();
  const profile = dir.find((p) => p.id === profileId);
  if (!profile) throw notFound('The employee');

  const f = fields(body);
  const orgDeptId = f.text('org_department_id', { max: 64 });
  const desigId = f.text('designation_id', { max: 64 });
  const managerId = f.text('manager_id', { max: 64 });
  const jobTitle = f.text('job_title', { max: 150 });
  const phone = f.text('phone', { max: 40 });
  const joinedOn = f.date('joined_on', { label: 'Joining date' });
  const employmentType = f.oneOf('employment_type', EMPLOYMENT_TYPES);
  const employmentStatus = f.oneOf('employment_status', EMPLOYMENT_STATUSES);
  const probationStatus = f.oneOf('probation_status', PROBATION_STATUSES);
  const probationEndDate = f.date('probation_end_date', { label: 'Probation end date' });
  const workLocation = f.text('work_location', { max: 150 });
  const workArrangement = f.oneOf('work_arrangement', WORK_ARRANGEMENTS);
  const maritalStatus = f.oneOf('marital_status', ['single', 'married'] as const);
  const ssfNumber = f.text('ssf_number', { max: 60 });
  const reason = f.text('reason', { max: 500 });
  const rawBody = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const hasSsfEnrolled = 'ssf_enrolled' in rawBody;
  const ssfEnrolled = hasSsfEnrolled ? f.bool('ssf_enrolled', true) : undefined;
  f.done();

  if (orgDeptId && !(await ctx.repo.get('hr_org_departments', orgDeptId))) throw notFound('The department');
  if (desigId && !(await ctx.repo.get('hr_designations', desigId))) throw notFound('The designation');
  if (managerId) {
    if (managerId === profileId) throw invalid({ manager_id: 'An employee cannot report to themselves.' });
    await ctx.activeProfile(managerId, 'Reporting manager');
    // Check reporting cycle
    let cursor = dir.find((p) => p.id === managerId)?.manager_id ?? null;
    const seen = new Set<string>([managerId]);
    while (cursor) {
      if (cursor === profileId) throw invalid({ manager_id: 'That reporting manager would create a circular reporting loop.' });
      if (seen.has(cursor)) break;
      seen.add(cursor);
      cursor = dir.find((p) => p.id === cursor)?.manager_id ?? null;
    }
  }

  const rec = await ensureEmployeeRecord(ctx, profileId);

  // Merge personal object if passed
  let personal: OnboardingPersonal | null = rec.personal;
  if (rawBody.personal && typeof rawBody.personal === 'object') {
    const pf = fields(rawBody.personal);
    const nextPersonal: OnboardingPersonal = {
      date_of_birth: pf.date('date_of_birth', { label: 'Date of birth' }) ?? rec.personal?.date_of_birth ?? null,
      gender: pf.text('gender', { max: 40 }) ?? rec.personal?.gender ?? null,
      marital_status: pf.text('marital_status', { max: 40 }) ?? rec.personal?.marital_status ?? null,
      permanent_address: pf.text('permanent_address', { max: 300 }) ?? rec.personal?.permanent_address ?? null,
      current_address: pf.text('current_address', { max: 300 }) ?? rec.personal?.current_address ?? null,
      personal_phone: pf.text('personal_phone', { max: 40 }) ?? rec.personal?.personal_phone ?? null,
      emergency_contact_name: pf.text('emergency_contact_name', { max: 120 }) ?? rec.personal?.emergency_contact_name ?? null,
      emergency_contact_relation: pf.text('emergency_contact_relation', { max: 60 }) ?? rec.personal?.emergency_contact_relation ?? null,
      emergency_contact_phone: pf.text('emergency_contact_phone', { max: 40 }) ?? rec.personal?.emergency_contact_phone ?? null,
    };
    pf.done();
    personal = nextPersonal;
  }

  const patch: Record<string, unknown> = { updated_by: ctx.actor.profile_id, updated_at: ctx.iso() };
  const changes: Array<[EmployeeHistoryKind, string]> = [];

  if ('org_department_id' in rawBody && orgDeptId !== rec.org_department_id) {
    patch.org_department_id = orgDeptId;
    const dName = orgDeptId ? (await ctx.repo.get<OrgDepartment>('hr_org_departments', orgDeptId))?.name ?? 'Department' : 'Unassigned';
    changes.push(['department', `Department changed to ${dName}`]);
  }
  if ('designation_id' in rawBody && desigId !== rec.designation_id) {
    patch.designation_id = desigId;
    const dName = desigId ? (await ctx.repo.get<Designation>('hr_designations', desigId))?.name ?? 'Designation' : 'Unassigned';
    changes.push(['designation', `Designation changed to ${dName}`]);
  }
  if (employmentType && employmentType !== rec.employment_type) {
    patch.employment_type = employmentType;
    changes.push(['profile', `Employment type changed to ${employmentType}`]);
  }
  if (employmentStatus && employmentStatus !== rec.employment_status) {
    patch.employment_status = employmentStatus;
    changes.push(['status', `Employment status changed from ${rec.employment_status} to ${employmentStatus}`]);
  }
  if (probationStatus && probationStatus !== rec.probation_status) {
    patch.probation_status = probationStatus;
    changes.push(['probation', `Probation status updated to ${probationStatus}`]);
  }
  if ('probation_end_date' in rawBody) patch.probation_end_date = probationEndDate;
  if ('work_location' in rawBody) patch.work_location = workLocation;
  if ('work_arrangement' in rawBody) patch.work_arrangement = workArrangement;
  if (maritalStatus) patch.marital_status = maritalStatus;
  if (hasSsfEnrolled) patch.ssf_enrolled = ssfEnrolled;
  if ('ssf_number' in rawBody) patch.ssf_number = ssfNumber;
  if (rawBody.personal) patch.personal = personal;

  await ctx.repo.update<EmployeeRecord>('hr_employee_records', rec.id, patch, rec.version);

  // Sync HR fields onto single public.profiles row
  const profPatch: { manager_id?: string | null; joined_on?: string | null; job_title?: string | null; phone?: string | null } = {};
  if ('manager_id' in rawBody && managerId !== profile.manager_id) {
    profPatch.manager_id = managerId;
    const mName = managerId ? dir.find((p) => p.id === managerId)?.full_name ?? 'Manager' : 'None';
    changes.push(['manager', `Reporting manager changed to ${mName}`]);
  }
  if ('joined_on' in rawBody) profPatch.joined_on = joinedOn;
  if ('job_title' in rawBody) profPatch.job_title = jobTitle;
  if ('phone' in rawBody) profPatch.phone = phone;
  if (Object.keys(profPatch).length > 0) {
    await ctx.repo.updateProfileHr(profileId, profPatch);
  }

  for (const [kind, summary] of changes) {
    await logEmployeeHistory(ctx, profileId, kind, summary, { reason });
  }
  if (!changes.length) {
    await logEmployeeHistory(ctx, profileId, 'profile', 'Employee profile details updated', { reason });
  }

  // Clear directory cache so updated profile fields show immediately
  const freshCtx = Object.assign(Object.create(Object.getPrototypeOf(ctx)), ctx, { directoryCache: null });
  return getEmployeeProfile(freshCtx, profileId);
}

// ---------------------------------------------------------------------------
// Sensitive Identity & Bank Info (logged reveal: HR Admin all, Finance bank + PAN)
// ---------------------------------------------------------------------------

export async function revealEmployeeSensitive(ctx: HrContext, profileId: string, body: unknown): Promise<Record<SensitiveField, string | null>> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin || roles.isFinance, 'Only an HR administrator or Finance can reveal sensitive employee records.');
  const allowed = roles.isHrAdmin ? SENSITIVE_FIELDS : FINANCE_SENSITIVE_FIELDS;
  const f = fields(body);
  const purpose = f.requiredText('purpose', 'Reason for viewing', 500);
  f.done();

  const p = await ctx.profile(profileId);
  if (!p) throw notFound('The employee');

  const info = (await ctx.repo.list<SensitiveInfo>('hr_sensitive_info', { profile_id: profileId }))[0] ?? null;
  const presentFields = allowed.filter((k) => Boolean(info?.[k]));

  await ctx.repo.insert<SensitiveAccessLog>('hr_sensitive_access_log', {
    onboarding_id: info?.onboarding_id ?? null,
    profile_id: profileId,
    subject: 'employee_sensitive_info',
    accessed_by: ctx.actor.profile_id,
    accessed_by_email: ctx.actor.email,
    purpose,
    fields: presentFields,
    created_at: ctx.iso(),
  });

  // Fields this role may not reveal stay masked.
  const out = maskedSensitive(info);
  for (const k of allowed) out[k] = info?.[k] ?? null;
  return out;
}

export async function updateEmployeeSensitive(ctx: HrContext, profileId: string, body: unknown): Promise<Record<SensitiveField, string | null>> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin, 'Only an HR administrator can update sensitive employee records.');
  const p = await ctx.profile(profileId);
  if (!p) throw notFound('The employee');

  const f = fields(body);
  const citizenshipNo = f.text('citizenship_no', { max: 30 });
  const citizenshipDistrict = f.text('citizenship_issue_district', { max: 150 });
  const citizenshipDate = f.date('citizenship_issue_date', { label: 'Citizenship issue date' });
  const panNo = f.text('pan_no', { max: 20 });
  const bankName = f.text('bank_name', { max: 150 });
  const bankBranch = f.text('bank_branch', { max: 150 });
  const bankAccountName = f.text('bank_account_name', { max: 150 });
  const bankAccountNo = f.text('bank_account_no', { max: 34 });
  f.done();

  const errs: Record<string, string> = {};
  if (citizenshipNo && !/^[0-9][0-9/\- ]{2,29}$/.test(citizenshipNo)) errs.citizenship_no = 'Enter a valid citizenship number.';
  if (panNo && !/^[0-9]{9}$/.test(panNo)) errs.pan_no = 'Nepal PAN must be 9 digits.';
  if (bankAccountNo && !/^[A-Za-z0-9 -]{6,34}$/.test(bankAccountNo)) errs.bank_account_no = 'Enter a valid bank account number.';
  if (Object.keys(errs).length) throw invalid(errs);

  const existing = (await ctx.repo.list<SensitiveInfo>('hr_sensitive_info', { profile_id: profileId }))[0] ?? null;
  const patch = {
    citizenship_no: citizenshipNo ?? existing?.citizenship_no ?? null,
    citizenship_issue_district: citizenshipDistrict ?? existing?.citizenship_issue_district ?? null,
    citizenship_issue_date: citizenshipDate ?? existing?.citizenship_issue_date ?? null,
    pan_no: panNo ?? existing?.pan_no ?? null,
    bank_name: bankName ?? existing?.bank_name ?? null,
    bank_branch: bankBranch ?? existing?.bank_branch ?? null,
    bank_account_name: bankAccountName ?? existing?.bank_account_name ?? null,
    bank_account_no: bankAccountNo ?? existing?.bank_account_no ?? null,
    updated_at: ctx.iso(),
    updated_by: ctx.actor.profile_id,
  };
  let saved: SensitiveInfo;
  if (existing) {
    saved = await ctx.repo.update<SensitiveInfo>('hr_sensitive_info', existing.id, patch);
  } else {
    saved = await ctx.repo.insert<SensitiveInfo>('hr_sensitive_info', { onboarding_id: null, profile_id: profileId, ...patch });
  }
  await logEmployeeHistory(ctx, profileId, 'profile', 'Updated identity / banking information');
  return maskedSensitive(saved);
}

// ---------------------------------------------------------------------------
// Employee Documents (private hr-private bucket)
// ---------------------------------------------------------------------------

export async function uploadEmployeeDocument(ctx: HrContext, profileId: string, body: unknown): Promise<Omit<EmployeeDocument, 'file_path'>> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin || roles.isRecruiter, 'Only HR can upload employee documents.');
  if (!(await ctx.profile(profileId))) throw notFound('The employee');

  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const f = fields(body);
  const title = f.requiredText('title', 'Document title', 160);
  const docType = (f.text('doc_type', { max: 40 }) ?? 'general').toLowerCase().replace(/[^a-z0-9_]+/g, '_');
  const sensitive = f.bool('sensitive', false);
  const notes = f.text('notes', { max: 500 });
  f.done();

  if (sensitive && !roles.isHrAdmin) throw forbidden('Only an HR administrator can upload sensitive identity documents.');

  const upload = readUpload(raw.file, DOC_TYPES, DOC_MAX_BYTES, 'Document');
  const filePath = `employees/${profileId}/${docType}-${Date.now()}-${upload.name}`;
  await ctx.files.put(filePath, upload.bytes, upload.type);

  const row = await ctx.repo.insert<EmployeeDocument>('hr_employee_documents', {
    profile_id: profileId,
    doc_type: docType,
    title,
    file_path: filePath,
    file_name: upload.name,
    mime: upload.type,
    size_bytes: upload.bytes.byteLength,
    sensitive,
    notes,
    uploaded_by: ctx.actor.profile_id,
    uploaded_at: ctx.iso(),
  });
  await logEmployeeHistory(ctx, profileId, 'document', `Uploaded document: ${title}`);
  const { file_path: _fp, ...pub } = row;
  return pub;
}

export async function getEmployeeDocumentLink(ctx: HrContext, docId: string): Promise<{ url: string; file_name: string }> {
  const doc = await ctx.repo.get<EmployeeDocument>('hr_employee_documents', docId);
  if (!doc) throw notFound('The document');
  const roles = await ctx.roles();
  const isSelf = ctx.actor.profile_id === doc.profile_id;
  if (doc.sensitive) {
    ensure(roles.isHrAdmin || isSelf, 'Only an HR administrator can open sensitive identity documents.');
    if (roles.isHrAdmin && !isSelf) {
      await ctx.repo.insert<SensitiveAccessLog>('hr_sensitive_access_log', {
        onboarding_id: null,
        profile_id: doc.profile_id,
        subject: `employee_document:${doc.doc_type}`,
        accessed_by: ctx.actor.profile_id,
        accessed_by_email: ctx.actor.email,
        purpose: `Opened sensitive employee document ${doc.file_name}`,
        fields: [doc.doc_type],
        created_at: ctx.iso(),
      });
    }
  } else {
    ensure(roles.isHrAdmin || roles.isRecruiter || isSelf || (await isManagerOf(ctx, doc.profile_id)), 'You do not have permission to view this document.');
  }
  return { url: await ctx.files.signedUrl(doc.file_path, 300), file_name: doc.file_name };
}

// ---------------------------------------------------------------------------
// Training & Certifications
// ---------------------------------------------------------------------------

const TRAINING_CATS: readonly TrainingCategory[] = ['training', 'certification', 'workshop', 'compliance'];
const TRAINING_STATS: readonly TrainingStatus[] = ['planned', 'in_progress', 'completed', 'expired'];

export async function saveEmployeeTraining(ctx: HrContext, profileId: string, trainingId: string | null, body: unknown): Promise<EmployeeTraining> {
  const roles = await ctx.roles();
  const isSelf = ctx.actor.profile_id === profileId;
  const managerOf = await isManagerOf(ctx, profileId);
  ensure(roles.isHrAdmin || isSelf || managerOf, 'You do not have permission to update training records for this employee.');
  if (!(await ctx.profile(profileId))) throw notFound('The employee');

  const f = fields(body);
  const title = f.requiredText('title', 'Title', 200);
  const provider = f.text('provider', { max: 160 });
  const category = f.oneOf('category', TRAINING_CATS) ?? 'training';
  const status = f.oneOf('status', TRAINING_STATS) ?? 'completed';
  const issuedOn = f.date('issued_on', { label: 'Issued date' });
  const expiresOn = f.date('expires_on', { label: 'Expiry date' });
  const credentialId = f.text('credential_id', { max: 120 });
  const notes = f.text('notes', { max: 1000 });
  f.done();

  const patch = {
    title,
    provider,
    category,
    status,
    issued_on: issuedOn,
    expires_on: expiresOn,
    credential_id: credentialId,
    notes,
    updated_at: ctx.iso(),
  };

  if (trainingId) {
    const cur = await ctx.repo.get<EmployeeTraining>('hr_employee_trainings', trainingId);
    if (!cur || cur.profile_id !== profileId) throw notFound('The training record');
    return ctx.repo.update<EmployeeTraining>('hr_employee_trainings', trainingId, patch);
  }
  const created = await ctx.repo.insert<EmployeeTraining>('hr_employee_trainings', {
    profile_id: profileId,
    ...patch,
    created_by: ctx.actor.profile_id,
    created_at: ctx.iso(),
  });
  await logEmployeeHistory(ctx, profileId, 'profile', `Added ${category}: ${title}`);
  return created;
}

export async function deleteEmployeeTraining(ctx: HrContext, profileId: string, trainingId: string): Promise<void> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin || ctx.actor.profile_id === profileId, 'You do not have permission to remove this training record.');
  const cur = await ctx.repo.get<EmployeeTraining>('hr_employee_trainings', trainingId);
  if (!cur || cur.profile_id !== profileId) throw notFound('The training record');
  await ctx.repo.remove('hr_employee_trainings', trainingId);
}
