import React from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { departmentHomePath } from '../lib/rbac';

export const NotFoundPage: React.FC = () => {
  const { profile } = useAuth();
  return (
    <div className="crm-page">
      <div className="crm-card crm-empty">
        <h2 className="text-sm font-semibold text-slate-900">Page not found</h2>
        <p className="mt-1 text-xs text-slate-500">This address does not exist, or the page has moved.</p>
        <Link to={departmentHomePath(profile?.department_code ?? profile?.role)} className="crm-btn-primary mt-3">
          Go to my dashboard
        </Link>
      </div>
    </div>
  );
};
