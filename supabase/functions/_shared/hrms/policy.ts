/**
 * HRMS — who may do what.
 *
 * Roles come from the existing CRM model (workspace department + org role)
 * plus explicit grants (hr_role_grants), plus per-record assignment:
 *
 *   Admin (org_role admin)        everything
 *   HR Administrator              HR team lead, or granted hr_admin
 *   HR Recruiter                  any HR department member, or granted recruiter
 *   Interviewer                   assigned on a specific interview (record-level)
 *   Hiring Manager                set on the job opening / application (record-level)
 *   (Interviewers and hiring managers must be a department team lead, an
 *    HR member or an admin — see isHiringPanelEligible.)
 *   Authorized Management         admin, or granted final_approver
 *   Finance                       finance department, or granted finance_approver
 *   Employee                      everyone signed in (own records only)
 *
 * Enforced here, on the server. The UI only hides what this denies.
 */
import { forbidden, type Actor, type Application, type DirectoryProfile, type GrantableRole, type Interview, type RoleGrant } from './types.ts';

export type HrRole =
  | 'admin'
  | 'hr_admin'
  | 'recruiter'
  | 'final_approver'
  | 'finance'
  | 'employee';

export interface ResolvedRoles {
  roles: HrRole[];
  isAdmin: boolean;
  isHrAdmin: boolean;
  isRecruiter: boolean;
  isFinalApprover: boolean;
  isFinance: boolean;
  /** May approve payroll, record payment and change payroll rates: Finance Team Lead, Admin or an explicit finance_approver grant. */
  isFinanceApprover: boolean;
}

export function normalizeDept(raw: string | null | undefined): string {
  const v = String(raw ?? '').trim().toLowerCase();
  if (v === 'accounts') return 'finance';
  if (v === 'ops' || v === 'operations') return 'support';
  if (v === 'digital_marketing') return 'marketing';
  if (v === 'human_resources') return 'hr';
  return v;
}

export function resolveRoles(actor: Actor, grants: readonly RoleGrant[]): ResolvedRoles {
  const mine = new Set<GrantableRole>(
    actor.profile_id ? grants.filter((g) => g.profile_id === actor.profile_id).map((g) => g.role) : [],
  );
  const dept = normalizeDept(actor.department_code);
  const isAdmin = actor.org_role === 'admin' || dept === 'admin';
  const isHrAdmin = isAdmin || (dept === 'hr' && actor.org_role === 'team_lead') || mine.has('hr_admin');
  const isRecruiter = isHrAdmin || dept === 'hr' || mine.has('recruiter');
  const isFinalApprover = isAdmin || mine.has('final_approver');
  const isFinance = isAdmin || dept === 'finance' || mine.has('finance_approver');
  const isFinanceApprover = isAdmin || (dept === 'finance' && actor.org_role === 'team_lead') || mine.has('finance_approver');
  const roles: HrRole[] = ['employee'];
  if (isAdmin) roles.push('admin');
  if (isHrAdmin) roles.push('hr_admin');
  if (isRecruiter) roles.push('recruiter');
  if (isFinalApprover) roles.push('final_approver');
  if (isFinance) roles.push('finance');
  return { roles, isAdmin, isHrAdmin, isRecruiter, isFinalApprover, isFinance, isFinanceApprover };
}

/**
 * Interviews and hiring decisions belong to each department's team lead (plus
 * HR and admins), not to regular employees. Used for the interviewer and
 * hiring-manager pickers and enforced when either is assigned.
 */
export function isHiringPanelEligible(p: Pick<DirectoryProfile, 'org_role' | 'department_code'>): boolean {
  const dept = normalizeDept(p.department_code);
  return p.org_role === 'team_lead' || p.org_role === 'admin' || dept === 'admin' || dept === 'hr';
}

export function isInterviewerOn(actor: Actor, interview: Pick<Interview, 'interviewer_ids' | 'status'>): boolean {
  return Boolean(actor.profile_id) && interview.interviewer_ids.includes(actor.profile_id as string);
}

export function isHiringManagerOf(actor: Actor, app: Pick<Application, 'hiring_manager_id'>): boolean {
  return Boolean(actor.profile_id) && app.hiring_manager_id === actor.profile_id;
}

/** How much of an application a caller may see. */
export type ApplicationAccess = 'full' | 'hiring_manager' | 'approver' | 'interviewer' | 'none';

export function applicationAccess(
  actor: Actor,
  roles: ResolvedRoles,
  app: Pick<Application, 'hiring_manager_id' | 'pipeline_status'>,
  interviewsForApp: ReadonlyArray<Pick<Interview, 'interviewer_ids' | 'status'>>,
): ApplicationAccess {
  if (roles.isRecruiter || roles.isAdmin) return 'full';
  if (isHiringManagerOf(actor, app)) return 'hiring_manager';
  if (
    roles.isFinalApprover &&
    ['pending_final_approval', 'selected', 'offer_sent', 'offer_accepted', 'hired', 'offer_declined'].includes(
      app.pipeline_status,
    )
  ) {
    return 'approver';
  }
  if (interviewsForApp.some((iv) => iv.status !== 'cancelled' && isInterviewerOn(actor, iv))) return 'interviewer';
  return 'none';
}

export function ensure(cond: boolean, msg?: string): void {
  if (!cond) throw forbidden(msg);
}
