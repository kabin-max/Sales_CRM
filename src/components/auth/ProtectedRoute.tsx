import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';

interface ProtectedRouteProps {
  children: React.ReactNode;
}

/** Who used the CRM last in this tab. Their page is not the next person's page. */
let lastUserId: string | null = null;

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children }) => {
  const { user, isLoading, signOut } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-slate-200 border-t-blue-600" />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location, userId: lastUserId }} />;
  }
  lastUserId = user.id;

  // An account deactivated while signed in fails every route guard, which
  // left an empty workspace. Show why, and let the user sign out.
  if (user.status !== 'active') {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50 px-4">
        <div role="alert" className="crm-card max-w-sm p-6 text-center">
          <h1 className="text-sm font-semibold text-slate-900">Account deactivated</h1>
          <p className="mt-1 text-xs text-slate-500">
            Your CRM account has been deactivated by an Administrator. Contact them if you
            think this is a mistake.
          </p>
          <button type="button" className="crm-btn-primary mt-4" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
};
