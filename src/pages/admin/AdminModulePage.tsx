import React from 'react';
import { useLocation } from 'react-router-dom';
import { AdminListPage } from '@/components/admin/AdminListPage';
import { getAdminModuleConfig } from '@/lib/adminList/registry';
import { ADMIN_MODULE_ROUTES } from '@/lib/adminList/routes';
import { SalesLeadDetail, SalesClientDetail } from '@/components/admin/AdminSalesDetail';

export const AdminModulePage: React.FC = () => {
  const location = useLocation();
  const route = ADMIN_MODULE_ROUTES.find((item) => item.path === location.pathname);
  const config = route ? getAdminModuleConfig(route.id) : undefined;

  if (!config || !route) {
    return (
      <div className="crm-page">
        <div className="crm-empty">
          <h2 className="text-sm font-semibold text-slate-900">Admin module not found</h2>
          <p className="mt-1 text-xs text-slate-500">
            The requested admin list is not configured.
          </p>
        </div>
      </div>
    );
  }

  const renderDetail =
    config.id === 'sales-leads'
      ? (row: unknown) => <SalesLeadDetail row={row as Parameters<typeof SalesLeadDetail>[0]['row']} />
      : config.id === 'sales-clients'
        ? (row: unknown) => (
            <SalesClientDetail row={row as Parameters<typeof SalesClientDetail>[0]['row']} />
          )
        : undefined;

  return <AdminListPage config={config} renderDetail={renderDetail} />;
};

export default AdminModulePage;