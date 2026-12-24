import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { departmentHomePath, resolveOrgRole } from '../../lib/rbac';
import { AccessDeniedRedirect } from './AccessDeniedRedirect';

interface AdminGuardProps {
  children: React.ReactNode;
}

/** Strict guard for every /admin/* route: org_role === 'admin' only. */
export const AdminGuard: React.FC<AdminGuardProps> = ({ children }) => {
  const { profile } = useAuth();
  const isAdmin = resolveOrgRole(profile) === 'admin' && profile?.status === 'active';

  if (isAdmin) {
    return <>{children}</>;
  }

  const homePath = departmentHomePath(profile?.department_code ?? profile?.role);
  return <AccessDeniedRedirect to={homePath} />;
};