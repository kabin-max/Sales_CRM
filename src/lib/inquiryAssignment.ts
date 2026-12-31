import type { DepartmentCode, Profile } from '@/types/crm';
import type { CmsInquiry } from '@/types/cms';
import {
  PERMISSIONS,
  departmentDisplayName,
  hasPermission,
  resolveDepartmentCode,
  resolveOrgRole,
  resolvePermissions,
} from './rbac';

/**
 * Departments whose team leads can receive and work website inquiries.
 * Must stay in step with the server bridge (team-lead / employee write
 * allowlists) and the inquiries RLS policy (migration 026).
 */
export const INQUIRY_DEPARTMENTS: readonly DepartmentCode[] = ['support', 'sales'];

export const INQUIRY_TRANSFER_REASON_MAX = 500;

type ActorLike = Pick<Profile, 'id' | 'role' | 'department_code' | 'org_role' | 'status'>;
type TargetLike = Pick<Profile, 'id' | 'role' | 'department_code' | 'org_role' | 'status'>;

export type InquiryAssignmentKind = 'admin' | 'department' | 'transfer' | 'unassign';

export interface InquiryAssignmentDecision {
  kind: InquiryAssignmentKind;
  /** Department the inquiry leaves on a cross-department transfer. */
  fromDepartment?: DepartmentCode;
  toDepartment?: DepartmentCode;
}

function isActive(p: { status?: string } | null | undefined): boolean {
  return Boolean(p && p.status === 'active');
}

/** Admins and team leads holding `inquiry.manage` (Support) see every inquiry. */
export function canManageAllInquiries(actor: ActorLike | null | undefined): boolean {
  if (!actor || !isActive(actor)) return false;
  const orgRole = resolveOrgRole(actor);
  if (orgRole === 'admin') return true;
  return (
    orgRole === 'team_lead' &&
    hasPermission(resolvePermissions(actor), PERMISSIONS.INQUIRY_MANAGE)
  );
}

/** Team lead of a department that works inquiries (Support or Sales). */
export function isInquiryTeamLead(actor: ActorLike | null | undefined): boolean {
  return Boolean(
    actor &&
      isActive(actor) &&
      resolveOrgRole(actor) === 'team_lead' &&
      INQUIRY_DEPARTMENTS.includes(resolveDepartmentCode(actor))
  );
}

/** Admins, plus team leads of inquiry departments, may assign inquiries. */
export function canAssignInquiries(actor: ActorLike | null | undefined): boolean {
  return canManageAllInquiries(actor) || isInquiryTeamLead(actor);
}

/**
 * Ids whose inquiries a non-manage team lead (e.g. Sales TL) can see and
 * reassign: themselves and the active members of their own department. New,
 * unassigned inquiries are theirs to hand out as well.
 */
export function teamLeadInquiryScopeIds(actor: ActorLike, profiles: readonly TargetLike[]): string[] {
  const dept = resolveDepartmentCode(actor);
  const ids = new Set<string>([actor.id]);
  for (const p of profiles) {
    if (isActive(p) && resolveDepartmentCode(p) === dept) ids.add(p.id);
  }
  return Array.from(ids);
}

/** Whether the actor may reassign this particular inquiry. */
export function canAssignThisInquiry(
  actor: ActorLike | null | undefined,
  inquiry: Pick<CmsInquiry, 'assigned_to'>,
  profiles: readonly TargetLike[]
): boolean {
  if (!actor) return false;
  if (canManageAllInquiries(actor)) return true;
  if (!isInquiryTeamLead(actor)) return false;
  const assignee = inquiry.assigned_to || '';
  return !assignee || teamLeadInquiryScopeIds(actor, profiles).includes(assignee);
}

/** Assignee picker options for the actor, split into the two groups the UI shows. */
export function inquiryAssigneeOptions<T extends TargetLike>(
  actor: ActorLike | null | undefined,
  profiles: readonly T[]
): { ownDepartment: T[]; otherTeamLeads: T[]; everyone: T[] } {
  const active = profiles.filter(isActive);
  if (!actor) return { ownDepartment: [], otherTeamLeads: [], everyone: [] };
  if (resolveOrgRole(actor) === 'admin') {
    return { ownDepartment: [], otherTeamLeads: [], everyone: active };
  }
  const dept = resolveDepartmentCode(actor);
  return {
    ownDepartment: active.filter((p) => resolveDepartmentCode(p) === dept),
    otherTeamLeads: active.filter(
      (p) =>
        resolveDepartmentCode(p) !== dept &&
        resolveOrgRole(p) === 'team_lead' &&
        INQUIRY_DEPARTMENTS.includes(resolveDepartmentCode(p))
    ),
    everyone: [],
  };
}

/** True when assigning `target` would move the inquiry out of the actor's department. */
export function isCrossDepartmentTransfer(
  actor: ActorLike | null | undefined,
  target: TargetLike | null | undefined
): boolean {
  if (!actor || !target || resolveOrgRole(actor) === 'admin') return false;
  return resolveDepartmentCode(target) !== resolveDepartmentCode(actor);
}

/**
 * Validates an inquiry (re)assignment. Throws a FORBIDDEN/VALIDATION error
 * when it is not allowed; returns what kind of assignment it is otherwise.
 *
 * - Admin: any active user, reason optional.
 * - Team lead: any active member of their own department; or the team lead
 *   of another inquiry department, which requires a reason.
 * - Only admins and `inquiry.manage` team leads may unassign.
 */
export function evaluateInquiryAssignment(
  actor: ActorLike | null | undefined,
  target: TargetLike | null | undefined,
  reason?: string | null
): InquiryAssignmentDecision {
  if (!actor || !canAssignInquiries(actor)) {
    throw new Error('FORBIDDEN: Only Team Leads or Admin can assign inquiries.');
  }

  if (!target) {
    if (!canManageAllInquiries(actor)) {
      throw new Error('FORBIDDEN: Reassign the inquiry instead of unassigning it.');
    }
    return { kind: 'unassign' };
  }

  if (!isActive(target)) {
    throw new Error('VALIDATION: Inquiries can only be assigned to active users.');
  }

  if (resolveOrgRole(actor) === 'admin') return { kind: 'admin' };

  const actorDept = resolveDepartmentCode(actor);
  const targetDept = resolveDepartmentCode(target);
  if (targetDept === actorDept) return { kind: 'department' };

  if (resolveOrgRole(target) !== 'team_lead' || !INQUIRY_DEPARTMENTS.includes(targetDept)) {
    throw new Error(
      `FORBIDDEN: Outside your department, inquiries can only go to the ${INQUIRY_DEPARTMENTS.map(
        departmentDisplayName
      ).join(' or ')} Team Lead.`
    );
  }

  const trimmed = (reason || '').trim();
  if (!trimmed) {
    throw new Error('VALIDATION: A reason is required to transfer an inquiry to another department.');
  }
  if (trimmed.length > INQUIRY_TRANSFER_REASON_MAX) {
    throw new Error(
      `VALIDATION: Transfer reason must be ${INQUIRY_TRANSFER_REASON_MAX} characters or fewer.`
    );
  }
  return { kind: 'transfer', fromDepartment: actorDept, toDepartment: targetDept };
}
