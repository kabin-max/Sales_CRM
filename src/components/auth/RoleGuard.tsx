import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { UserRole, type OrgRole } from '../../types/crm';
import {
  departmentHomePath,
  hasPermission,
  normalizeDepartmentCode,
  resolveOrgRole,
  resolvePermissions,
  type PermissionCode,
} from '../../lib/rbac';
import { AccessDeniedRedirect } from './AccessDeniedRedirect';

interface RoleGuardProps {
  requiredRole?: UserRole | readonly UserRole[];
  requiredPermission?: PermissionCode | readonly PermissionCode[];
  requiredOrgRole?: OrgRole | readonly OrgRole[];
  children: React.ReactNode;
}

export const RoleGuard: React.FC<RoleGuardProps> = ({
  requiredRole,
  requiredPermission,
  requiredOrgRole,
  children,
}) => {
  const { profile } = useAuth();
  const userDept = normalizeDepartmentCode(profile?.department_code ?? profile?.role);
  const userOrgRole = resolveOrgRole(profile);
  const granted = resolvePermissions(profile);

  const isAdmin = (userDept === 'admin' || userOrgRole === 'admin') && profile?.status === 'active';
  let allowed = isAdmin;

  if (!allowed && profile?.status === 'active') {
    const roleOk =
      !requiredRole ||
      (Array.isArray(requiredRole) ? requiredRole : [requiredRole]).some(
        (r) => normalizeDepartmentCode(r) === userDept,
      );
    const orgRoleOk =
      !requiredOrgRole ||
      (Array.isArray(requiredOrgRole) ? requiredOrgRole : [requiredOrgRole]).includes(userOrgRole);
    const permOk =
      !requiredPermission || hasPermission(granted, requiredPermission, 'any');
    allowed = roleOk && orgRoleOk && permOk;
  }

  if (allowed) {
    return <>{children}</>;
  }

  const homePath = departmentHomePath(userDept);
  return <AccessDeniedRedirect to={homePath} />;
};
