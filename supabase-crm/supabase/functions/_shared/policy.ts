/**
 * Partner custom fields — permission matrix and field-level security (FLS).
 *
 * These codes are deliberately NOT part of src/lib/rbac PERMISSIONS: that list is
 * mirrored by SQL in the shared Digo database (see permissionMatrix.test.ts), and
 * this feature must not change that database.
 */
import type { AccessLevel, AccessRow, Actor, FieldRow, OrgRole } from './types.ts';

export const CUSTOM_FIELD_PERMISSIONS = {
  VIEW: 'partner_field.view',
  VALUE_EDIT: 'partner_field.value_edit',
  CREATE: 'partner_field.create',
  MANAGE: 'partner_field.manage',
  ERASE: 'partner_field.erase',
} as const;
export type CustomFieldPermission = (typeof CUSTOM_FIELD_PERMISSIONS)[keyof typeof CUSTOM_FIELD_PERMISSIONS];

export interface CustomFieldPermissionSet {
  view: boolean;
  value_edit: boolean;
  create: boolean;
  manage: boolean;
  erase: boolean;
}

const NONE: CustomFieldPermissionSet = { view: false, value_edit: false, create: false, manage: false, erase: false };

/** Same mapping as normalizeDepartmentCode in src/lib/rbac/permissions.ts (kept dependency-free here). */
export function normalizeDept(value: string | null | undefined): string {
  switch ((value || '').trim().toLowerCase()) {
    case 'admin':
      return 'admin';
    case 'marketing':
    case 'digital marketing':
      return 'marketing';
    case 'hr':
    case 'human resources':
      return 'hr';
    case 'accounts':
    case 'finance':
      return 'finance';
    case 'ops':
    case 'support':
      return 'support';
    default:
      return 'sales';
  }
}

/** Same rule as resolveOrgRole in src/lib/rbac/permissions.ts. */
export function normalizeOrgRole(dept: string, orgRole: string | null | undefined): OrgRole {
  if (dept === 'admin' || orgRole === 'admin') return 'admin';
  if (orgRole === 'team_lead') return 'team_lead';
  return 'employee';
}

export function isAdminActor(actor: Actor): boolean {
  return actor.status === 'active' && normalizeOrgRole(normalizeDept(actor.department_code), actor.org_role) === 'admin';
}

export function resolveCustomFieldPermissions(actor: Actor | null | undefined): CustomFieldPermissionSet {
  if (!actor || actor.status !== 'active') return { ...NONE };
  const dept = normalizeDept(actor.department_code);
  const role = normalizeOrgRole(dept, actor.org_role);
  if (role === 'admin') return { view: true, value_edit: true, create: true, manage: true, erase: true };
  if (dept === 'finance' && role === 'team_lead') {
    return { view: true, value_edit: true, create: true, manage: true, erase: false };
  }
  if (dept === 'finance') return { view: true, value_edit: true, create: true, manage: false, erase: false };
  return { ...NONE };
}

export function permissionCodes(set: CustomFieldPermissionSet): CustomFieldPermission[] {
  const out: CustomFieldPermission[] = [];
  if (set.view) out.push(CUSTOM_FIELD_PERMISSIONS.VIEW);
  if (set.value_edit) out.push(CUSTOM_FIELD_PERMISSIONS.VALUE_EDIT);
  if (set.create) out.push(CUSTOM_FIELD_PERMISSIONS.CREATE);
  if (set.manage) out.push(CUSTOM_FIELD_PERMISSIONS.MANAGE);
  if (set.erase) out.push(CUSTOM_FIELD_PERMISSIONS.ERASE);
  return out;
}

// ---- Field-level security ---------------------------------------------------

const RANK: Record<AccessLevel, number> = { hidden: 0, read: 1, edit: 2 };
const PRINCIPAL_RE = /^(dept:(admin|marketing|hr|sales|finance|support)(:(admin|team_lead|employee))?|org_role:(admin|team_lead|employee))$/;

export function isValidPrincipal(principal: string): boolean {
  return PRINCIPAL_RE.test(principal);
}

export function principalMatches(principal: string, actor: Actor): boolean {
  const dept = normalizeDept(actor.department_code);
  const role = normalizeOrgRole(dept, actor.org_role);
  const parts = principal.split(':');
  if (parts[0] === 'org_role') return parts[1] === role;
  if (parts[0] === 'dept') {
    if (parts[1] !== dept) return false;
    return parts.length === 2 || parts[2] === role;
  }
  return false;
}

/**
 * Effective access to one field's value for one actor.
 * - Admins are exempt from FLS (always edit).
 * - Baseline comes from the permission matrix (edit / read / hidden).
 * - Matching overrides can only narrow the baseline (most restrictive wins), except that
 *   a department with no baseline access may be granted `read` (never `edit`).
 */
export function effectiveAccess(
  actor: Actor,
  perms: CustomFieldPermissionSet,
  access: AccessRow[],
): AccessLevel {
  if (actor.status !== 'active') return 'hidden';
  if (isAdminActor(actor)) return 'edit';
  const baseline: AccessLevel = perms.value_edit ? 'edit' : perms.view ? 'read' : 'hidden';
  const matching = access.filter((a) => principalMatches(a.principal, actor));
  if (baseline === 'hidden') {
    if (matching.some((a) => a.level === 'hidden')) return 'hidden';
    return matching.some((a) => a.level === 'read' || a.level === 'edit') ? 'read' : 'hidden';
  }
  return matching.reduce<AccessLevel>((lvl, a) => (RANK[a.level] < RANK[lvl] ? a.level : lvl), baseline);
}

/** Creator-owned definition edits (label, options, default, …) vs. any field. */
export function canEditDefinition(actor: Actor, perms: CustomFieldPermissionSet, field: FieldRow): boolean {
  if (perms.manage) return true;
  return perms.create && field.created_by_email.toLowerCase() === actor.email.toLowerCase();
}
