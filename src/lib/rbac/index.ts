export {
  ALL_PERMISSION_CODES,
  DEFAULT_DEPARTMENT_PERMISSIONS,
  DEPARTMENTS,
  PERMISSIONS,
  canAssignSalesRecordOwner,
  canViewDepartmentRecords,
  isAssignableSalesOwner,
  departmentDisplayName,
  departmentHomePath,
  hasPermission,
  isAdminProfile,
  isEmployeeProfile,
  isTeamLeadProfile,
  normalizeDepartmentCode,
  orgRoleDisplayName,
  profileRoleBadgeLabel,
  resolveDepartmentCode,
  resolveOrgRole,
  resolvePermissions,
  EMPLOYEE_RESTRICTED_PERMISSIONS,
  type PermissionCode,
} from './permissions';
export {
  assertActorHasPermission,
  assertActorInDepartment,
  type ActorPermissionContext,
} from './actorGuard';
export { NAV_ITEMS, getVisibleNavItems, type NavItem, type NavSection } from './navConfig';
export { RequirePermission } from './RequirePermission';
export {
  rbacService,
  getEffectiveDepartmentPermissions,
  type RbacContextPayload,
} from './rbacService';
