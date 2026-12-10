import type { DepartmentCode, Profile } from '@/types/crm';
import { hasPermission, resolveDepartmentCode, resolveOrgRole, resolvePermissions, type PermissionCode } from './permissions';

/**
 * Backend/service-layer authorization guard.
 *
 * UI checks are only hints. Every mutation in crmStore/cmsService must resolve
 * the actor server-side and call one of these helpers before changing data.
 */
export interface ActorPermissionContext {
  profile: Profile;
  department: DepartmentCode;
  orgRole: ReturnType<typeof resolveOrgRole>;
  permissions: Set<PermissionCode>;
}

/**
 * Resolves an active actor's department, org role and effective permissions.
 * Throws UNAUTHORIZED/ACCOUNT_DEACTIVATED/FORBIDDEN with stable prefixes.
 */
export function resolveActorPermissionContext(
  actor: Profile | null | undefined,
  serverPermissions?: readonly string[] | null,
): ActorPermissionContext {
  if (!actor) {
    throw new Error('UNAUTHORIZED: Active CRM session required.');
  }
  if (actor.status !== 'active') {
    throw new Error('ACCOUNT_DEACTIVATED: Your account has been deactivated by an Administrator.');
  }
  return {
    profile: actor,
    department: resolveDepartmentCode(actor),
    orgRole: resolveOrgRole(actor),
    permissions: resolvePermissions(actor, serverPermissions),
  };
}

/** Asserts the active actor holds every required permission. */
export function assertActorHasPermission(
  actor: Profile | null | undefined,
  required: PermissionCode | readonly PermissionCode[],
  options?: {
    serverPermissions?: readonly string[] | null;
    mode?: 'any' | 'all';
    message?: string;
  },
): ActorPermissionContext {
  const context = resolveActorPermissionContext(actor, options?.serverPermissions);
  if (!hasPermission(context.permissions, required, options?.mode ?? 'all')) {
    throw new Error(
      options?.message ??
        `FORBIDDEN: Missing required permission (${Array.isArray(required) ? required.join(', ') : required}).`,
    );
  }
  return context;
}

/**
 * Asserts the actor belongs to (or can admin) the target department.
 * Admins pass for every department; Team Leads only for their own department.
 */
export function assertActorInDepartment(
  context: ActorPermissionContext,
  targetDepartment: DepartmentCode,
  options?: { allowTeamLead?: boolean; message?: string },
): ActorPermissionContext {
  if (context.orgRole === 'admin') return context;
  const allowTeamLead = options?.allowTeamLead ?? true;
  const sameDepartment = context.department === targetDepartment;
  if (sameDepartment && (context.orgRole === 'employee' || (allowTeamLead && context.orgRole === 'team_lead'))) {
    return context;
  }
  if (sameDepartment && context.orgRole === 'team_lead' && !allowTeamLead) {
    throw new Error(options?.message ?? 'FORBIDDEN: Team Lead access is not allowed for this action.');
  }
  throw new Error(
    options?.message ?? 'FORBIDDEN: You can only perform this action within your own department.',
  );
}
