import React from 'react';
import { UserRole } from '../../types/crm';

interface RoleGuardProps {
  requiredRole: UserRole;
  children: React.ReactNode;
}

export const RoleGuard: React.FC<RoleGuardProps> = ({ children }) => {
  // Login necessity and strict role blocking removed — direct access enabled
  return <>{children}</>;
};
