import React from 'react';
import { useAuth } from '@/context/AuthContext';
import { hasPermission, resolvePermissions, type PermissionCode } from './permissions';

interface RequirePermissionProps {
  permission: PermissionCode | readonly PermissionCode[];
  mode?: 'any' | 'all';
  grantedPermissions?: readonly string[] | ReadonlySet<string> | null;
  fallback?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * UI-level permission guard. Server-side RLS remains the security boundary;
 * this component prevents rendering unauthorized controls or routes.
 */
export const RequirePermission: React.FC<RequirePermissionProps> = ({
  permission,
  mode = 'any',
  grantedPermissions,
  fallback = null,
  children,
}) => {
  const { profile } = useAuth();
  const effective =
    grantedPermissions instanceof Set
      ? grantedPermissions
      : grantedPermissions
        ? new Set(grantedPermissions)
        : resolvePermissions(profile);

  if (!hasPermission(effective, permission, mode)) {
    return <>{fallback}</>;
  }

  return <>{children}</>;
};
