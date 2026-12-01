import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from '@phosphor-icons/react';
import { useAuth } from '../../context/AuthContext';
import { UserRole } from '../../types/crm';
import {
  departmentDisplayName,
  departmentHomePath,
  hasPermission,
  normalizeDepartmentCode,
  resolvePermissions,
  type PermissionCode,
} from '../../lib/rbac';

interface RoleGuardProps {
  requiredRole?: UserRole | readonly UserRole[];
  requiredPermission?: PermissionCode | readonly PermissionCode[];
  children: React.ReactNode;
}

export const RoleGuard: React.FC<RoleGuardProps> = ({
  requiredRole,
  requiredPermission,
  children,
}) => {
  const { profile } = useAuth();
  const userDept = normalizeDepartmentCode(profile?.role);
  const granted = resolvePermissions(profile);

  const isAdmin = userDept === 'admin' && profile?.status === 'active';
  let allowed = isAdmin;

  if (!allowed && profile?.status === 'active') {
    const roleOk =
      !requiredRole ||
      (Array.isArray(requiredRole) ? requiredRole : [requiredRole]).some(
        (r) => normalizeDepartmentCode(r) === userDept,
      );
    const permOk =
      !requiredPermission || hasPermission(granted, requiredPermission, 'any');
    allowed = roleOk && permOk;
  }

  if (allowed) {
    return <>{children}</>;
  }

  const homePath = departmentHomePath(userDept);
  const deptLabel = departmentDisplayName(userDept);

  return (
    <div className="crm-page">
      <div className="mx-auto mt-12 max-w-md crm-card p-6 text-center">
        <span className="crm-badge crm-badge-rose mb-2">403 Forbidden</span>
        <h2 className="text-base font-semibold text-slate-900">Access Restricted</h2>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
          Your department (<strong>{deptLabel}</strong>) does not have permission to view this page.
        </p>
        <Link to={homePath} className="crm-btn-primary mt-5">
          <ArrowLeft aria-hidden="true" weight="bold" size={14} />
          <span>Back to {deptLabel}</span>
        </Link>
      </div>
    </div>
  );
};
