import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { resolveOrgRole } from '../../lib/rbac';
import {
  adminDashboardSlugForDepartment,
  adminDepartmentDashboardPath,
} from '../../lib/adminDepartments';

interface EmployeePortalGuardProps {
  children: React.ReactNode;
  /** Employee portal department being accessed. */
  department?: string;
}

/**
 * Employee portal roots are for employees and team leads. Admins are redirected
 * to the matching management dashboard while record-level drill-down routes
 * remain accessible.
 */
export const EmployeePortalGuard: React.FC<EmployeePortalGuardProps> = ({
  children,
  department,
}) => {
  const { profile } = useAuth();
  const isAdmin = resolveOrgRole(profile) === 'admin' && profile?.status === 'active';

  if (isAdmin) {
    const slug = department
      ? adminDashboardSlugForDepartment(department)
      : adminDashboardSlugForDepartment(profile?.department_code ?? profile?.role);
    return <Navigate to={adminDepartmentDashboardPath(slug)} replace />;
  }

  return <>{children}</>;
};