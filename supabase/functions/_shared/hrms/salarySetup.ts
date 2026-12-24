/**
 * HRMS — salary setup for new employees.
 *
 * HR has SETUP_DAYS from the joining date to collect the bank details and bank
 * document and to set the salary; Finance can only pay someone whose salary is
 * set. The list is worked out from the records themselves, so it can never
 * disagree with them. The scheduled job reminds HR until everything is there.
 */
import type { HrContext } from './context.ts';
import { hrApproverIds } from './overtime.ts';
import { ensure, normalizeDept } from './policy.ts';
import type {
  Allowance,
  DirectoryProfile,
  EmployeeDocument,
  Offer,
  Onboarding,
  OnboardingDocument,
  SalaryStructure,
  SensitiveInfo,
} from './types.ts';

export const SETUP_DAYS = 7;
/** Reminders and the bank document apply to people who joined this recently; earlier staff were never asked for one. */
const NEW_HIRE_DAYS = 30;
export const BANK_DOCUMENT = 'bank_document';

export type SetupItem = 'salary' | 'bank_details' | 'bank_document';

export interface SalarySetupRow {
  profile_id: string;
  employee_name: string;
  department_code: string;
  joined_on: string | null;
  /** The last day HR has to finish the setup. */
  due_on: string | null;
  overdue: boolean;
  missing: SetupItem[];
  has_pan: boolean;
  /** Pay agreed in the accepted offer, to start the salary from. HR administrators only. */
  offer: { currency: string; basic_salary: number; allowances: Allowance[] } | null;
}

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function pendingSetups(ctx: HrContext): Promise<SalarySetupRow[]> {
  const today = ctx.today();
  const [dir, salaries, infos, onboardings, onboardingDocs, employeeDocs] = await Promise.all([
    ctx.directory(),
    ctx.repo.list<SalaryStructure>('hr_salary_structures', { is_current: true }),
    ctx.repo.list<SensitiveInfo>('hr_sensitive_info'),
    ctx.repo.list<Onboarding>('hr_onboarding', { status: 'completed' }),
    ctx.repo.list<OnboardingDocument>('hr_onboarding_documents', { doc_type: BANK_DOCUMENT, is_current: true }),
    ctx.repo.list<EmployeeDocument>('hr_employee_documents', { doc_type: BANK_DOCUMENT }),
  ]);
  const paid = new Set(salaries.map((s) => s.profile_id));
  const infoById = new Map(infos.map((i) => [i.profile_id, i]));
  const onboardingById = new Map(onboardings.map((o) => [o.id, o]));
  const documented = new Set([
    ...employeeDocs.map((d) => d.profile_id),
    ...onboardingDocs.filter((d) => d.status !== 'rejected').map((d) => onboardingById.get(d.onboarding_id)?.profile_id),
  ]);
  const onboardingByProfile = new Map(onboardings.map((o) => [o.profile_id, o]));

  const people = dir.filter((p) => p.status === 'active' && p.org_role !== 'admin' && normalizeDept(p.department_code) !== 'admin');
  const rows = await Promise.all(
    people.map(async (p: DirectoryProfile): Promise<SalarySetupRow> => {
      const info = infoById.get(p.id);
      const joined = p.joined_on ?? null;
      const due = joined ? addDays(joined, SETUP_DAYS) : null;
      const missing: SetupItem[] = [];
      if (!paid.has(p.id)) missing.push('salary');
      if (!info?.bank_name || !info.bank_account_name || !info.bank_account_no) missing.push('bank_details');
      if (joined && joined >= addDays(today, -NEW_HIRE_DAYS) && !documented.has(p.id)) missing.push('bank_document');
      const offerId = missing.includes('salary') ? onboardingByProfile.get(p.id)?.offer_id : null;
      const offer = offerId ? await ctx.repo.get<Offer>('hr_offers', offerId) : null;
      return {
        profile_id: p.id,
        employee_name: p.full_name,
        department_code: normalizeDept(p.department_code),
        joined_on: joined,
        due_on: due,
        overdue: Boolean(due && today > due),
        missing,
        has_pan: Boolean(info?.pan_no),
        offer: offer ? { currency: offer.details.currency, basic_salary: Number(offer.details.basic_salary), allowances: offer.details.allowances ?? [] } : null,
      };
    }),
  );
  return rows
    .filter((r) => r.missing.length)
    .sort((a, b) => (a.due_on ?? '9999').localeCompare(b.due_on ?? '9999') || a.employee_name.localeCompare(b.employee_name));
}

/** Everyone whose salary or bank information is not complete yet. */
export async function listSalarySetup(ctx: HrContext): Promise<SalarySetupRow[]> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin || roles.isFinance || roles.isFinalApprover, 'Only HR, Finance, or Management can view salary setup.');
  const rows = await pendingSetups(ctx);
  return roles.isHrAdmin ? rows : rows.map((r) => ({ ...r, offer: null }));
}

const ITEM_TEXT: Record<SetupItem, string> = { salary: 'salary', bank_details: 'bank details', bank_document: 'bank document' };

/**
 * Scheduled: tells HR about a new employee's setup when it opens, two days
 * before it is due, and once when it is late (administrators too). A reminder
 * already in the notifications is not sent again.
 */
export async function sendSalarySetupReminders(ctx: HrContext): Promise<number> {
  const today = ctx.today();
  const recent = addDays(today, -NEW_HIRE_DAYS);
  const dir = await ctx.directory();
  if (!dir.some((p) => p.status === 'active' && p.joined_on && p.joined_on >= recent)) return 0;

  let sent = 0;
  for (const r of await pendingSetups(ctx)) {
    if (!r.joined_on || !r.due_on || r.joined_on < recent) continue;
    const stage = r.overdue ? 'overdue' : today >= addDays(r.due_on, -2) ? 'due_soon' : 'open';
    const type = `hr.salary_setup.${stage}`;
    const link = `/hr/directory/${r.profile_id}?tab=payroll`;
    if ((await ctx.repo.list('notifications', { type, link })).length) continue;
    const admins = stage === 'overdue' ? dir.filter((p) => p.status === 'active' && p.org_role === 'admin').map((p) => p.id) : [];
    const title = stage === 'overdue' ? `Salary setup overdue: ${r.employee_name}` : `Set up salary by ${r.due_on}: ${r.employee_name}`;
    await ctx.notify([...(await hrApproverIds(ctx, r.profile_id)), ...admins], type, title, `Still needed: ${r.missing.map((m) => ITEM_TEXT[m]).join(', ')}`, link);
    sent += 1;
  }
  return sent;
}
