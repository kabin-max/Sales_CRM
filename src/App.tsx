import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { RoleGuard } from './components/auth/RoleGuard';
import { AppLayout } from './components/layout/AppLayout';
import { DashboardPage } from './pages/DashboardPage';
import { LeadsPage } from './pages/LeadsPage';
import { HandoffTasksPage } from './pages/HandoffTasksPage';
import { ClientsPage } from './pages/ClientsPage';
import { TasksPage } from './pages/TasksPage';
import { DailyProgressPage } from './pages/DailyProgressPage';
import { TeamPage } from './pages/admin/TeamPage';
import { AuditSecurityPage } from './pages/admin/AuditSecurityPage';
import { DepartmentWorkspacePage } from './pages/DepartmentWorkspacePage';
import { MyProfilePage } from './pages/MyProfilePage';
import { useAuth } from './context/AuthContext';
import { PERMISSIONS, departmentHomePath } from './lib/rbac';

const DepartmentHomeRedirect: React.FC = () => {
  const { profile } = useAuth();
  return <Navigate to={departmentHomePath(profile?.role)} replace />;
};

export const App: React.FC = () => {
  return (
    <Routes>
      {/* Authenticated Workspace */}
      <Route
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route path="/" element={<DepartmentHomeRedirect />} />
        <Route path="/login" element={<DepartmentHomeRedirect />} />

        {/* Admin (All Departments) */}
        <Route
          path="/admin"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.EMPLOYEE_MANAGE}>
              <DepartmentWorkspacePage view="admin-overview" />
            </RoleGuard>
          }
        />
        <Route
          path="/admin/team"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.EMPLOYEE_MANAGE}>
              <TeamPage />
            </RoleGuard>
          }
        />
        <Route
          path="/admin/permissions"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.PERMISSION_MANAGE}>
              <DepartmentWorkspacePage view="admin-permissions" />
            </RoleGuard>
          }
        />
        <Route
          path="/admin/audit-security"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.AUDIT_VIEW}>
              <AuditSecurityPage />
            </RoleGuard>
          }
        />

        {/* Sales (Individual scope for reps; all data for Admin) */}
        <Route
          path="/dashboard"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.LEAD_MANAGE}>
              <DashboardPage />
            </RoleGuard>
          }
        />
        <Route
          path="/leads"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.LEAD_MANAGE}>
              <LeadsPage />
            </RoleGuard>
          }
        />
        <Route
          path="/clients"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.LEAD_MANAGE, PERMISSIONS.CLIENT_VIEW_ALL]}>
              <ClientsPage />
            </RoleGuard>
          }
        />
        <Route
          path="/tasks"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.LEAD_MANAGE}>
              <TasksPage />
            </RoleGuard>
          }
        />
        <Route
          path="/daily-progress"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.LEAD_MANAGE}>
              <DailyProgressPage />
            </RoleGuard>
          }
        />
        <Route
          path="/sales/partner-onboarding"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.PARTNER_ONBOARDING_MANAGE}>
              <DepartmentWorkspacePage view="sales-partner-onboarding" />
            </RoleGuard>
          }
        />

        {/* Handoff (Finance & Support + Admin) */}
        <Route
          path="/handoff"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.INVOICE_MANAGE, PERMISSIONS.TICKET_MANAGE]}>
              <HandoffTasksPage />
            </RoleGuard>
          }
        />

        {/* Digital Marketing */}
        <Route
          path="/marketing"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.BLOG_WRITE, PERMISSIONS.CAREER_MANAGE]}>
              <DepartmentWorkspacePage view="marketing-home" />
            </RoleGuard>
          }
        />
        <Route
          path="/marketing/blogs"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.BLOG_WRITE, PERMISSIONS.BLOG_PUBLISH]}>
              <DepartmentWorkspacePage view="marketing-blogs" />
            </RoleGuard>
          }
        />
        <Route
          path="/marketing/careers"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.CAREER_MANAGE}>
              <DepartmentWorkspacePage view="marketing-careers" />
            </RoleGuard>
          }
        />
        <Route
          path="/marketing/partners"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.PARTNER_LISTING_MANAGE}>
              <DepartmentWorkspacePage view="marketing-partners" />
            </RoleGuard>
          }
        />

        {/* Human Resources */}
        <Route
          path="/hr"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY, PERMISSIONS.LEAVE_APPROVE]}>
              <DepartmentWorkspacePage view="hr-home" />
            </RoleGuard>
          }
        />
        <Route
          path="/hr/applications"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.JOB_APPLICATION_MANAGE}>
              <DepartmentWorkspacePage view="hr-applications" />
            </RoleGuard>
          }
        />
        <Route
          path="/hr/leave"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.LEAVE_APPROVE}>
              <DepartmentWorkspacePage view="hr-leave" />
            </RoleGuard>
          }
        />

        {/* Finance */}
        <Route
          path="/finance"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.INVOICE_MANAGE}>
              <DepartmentWorkspacePage view="finance-home" />
            </RoleGuard>
          }
        />
        <Route
          path="/finance/billing"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.INVOICE_MANAGE}>
              <DepartmentWorkspacePage view="finance-billing" />
            </RoleGuard>
          }
        />
        <Route
          path="/finance/aws-cleaner"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.INVOICE_MANAGE}>
              <DepartmentWorkspacePage view="finance-aws-cleaner" />
            </RoleGuard>
          }
        />

        {/* Support */}
        <Route
          path="/support"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.TICKET_MANAGE, PERMISSIONS.INQUIRY_MANAGE]}>
              <DepartmentWorkspacePage view="support-home" />
            </RoleGuard>
          }
        />
        <Route
          path="/support/tickets"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.TICKET_MANAGE}>
              <DepartmentWorkspacePage view="support-tickets" />
            </RoleGuard>
          }
        />
        <Route
          path="/support/inquiries"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.INQUIRY_MANAGE, PERMISSIONS.INQUIRY_VIEW_ASSIGNED]}>
              <DepartmentWorkspacePage view="support-inquiries" />
            </RoleGuard>
          }
        />
        <Route
          path="/support/consultations"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.CONSULTATION_MANAGE}>
              <DepartmentWorkspacePage view="support-consultations" />
            </RoleGuard>
          }
        />
        <Route
          path="/support/product-queries"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.PRODUCT_QUERY_MANAGE}>
              <DepartmentWorkspacePage view="support-queries" />
            </RoleGuard>
          }
        />

        {/* Common Employee Self-Service */}
        <Route
          path="/me/leave"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.LEAVE_APPLY}>
              <DepartmentWorkspacePage view="me-leave" />
            </RoleGuard>
          }
        />
        <Route
          path="/me/requests"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.REQUEST_CREATE}>
              <DepartmentWorkspacePage view="me-requests" />
            </RoleGuard>
          }
        />
        <Route
          path="/profile"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.PROFILE_VIEW_OWN}>
              <DepartmentWorkspacePage view="me-profile" />
            </RoleGuard>
          }
        />
        <Route path="/me/profile" element={<Navigate to="/profile" replace />} />
      </Route>

      {/* 404 Catch-All */}
      <Route path="*" element={<DepartmentHomeRedirect />} />
    </Routes>
  );
};

export default App;
