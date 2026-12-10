import React from 'react';
import { Routes, Route, Navigate, useParams } from 'react-router-dom';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { RoleGuard } from './components/auth/RoleGuard';
import { AdminGuard } from './components/auth/AdminGuard';
import { EmployeePortalGuard } from './components/auth/EmployeePortalGuard';
import { AppLayout } from './components/layout/AppLayout';
import { AdminDepartmentDashboardPage } from './pages/AdminDepartmentDashboardPage';
import { AdminModulePage } from './pages/admin/AdminModulePage';
import { isAdminDepartmentSlug } from './lib/adminDepartments';
import { DashboardPage } from './pages/DashboardPage';
import { LeadsPipelinePage } from './pages/LeadsPipelinePage';
import { HandoffTasksPage } from './pages/HandoffTasksPage';
import { ClientsPage } from './pages/ClientsPage';
import { TasksPage } from './pages/TasksPage';
import { DailyProgressPage } from './pages/DailyProgressPage';
import { TeamPage } from './pages/admin/TeamPage';
import { AuditSecurityPage } from './pages/admin/AuditSecurityPage';
import { DepartmentWorkspacePage } from './pages/DepartmentWorkspacePage';
import { MyProfilePage } from './pages/MyProfilePage';
import { PartnerOnboardingPage } from './pages/sales/PartnerOnboardingPage';
import { PartnerAnnouncementsPage } from './pages/PartnerAnnouncementsPage';
import { TeamLeadWorkspacePage } from './pages/TeamLeadWorkspacePage';
import { BlogsPage } from './pages/marketing/BlogsPage';
import { BlogEditorPage } from './pages/marketing/BlogEditorPage';
import { CareersPage } from './pages/marketing/CareersPage';
import { CareerEditorPage } from './pages/marketing/CareerEditorPage';
import { PartnersPage } from './pages/marketing/PartnersPage';
import { JobApplicationsPage } from './pages/hr/JobApplicationsPage';
import { BillingPage } from './pages/finance/BillingPage';
import AwsInvoiceCleanerPage from './pages/finance/AwsInvoiceCleanerPage';
import SupportTicketsPage from './pages/support/SupportTicketsPage';
import SupportTicketDetailPage from './pages/support/SupportTicketDetailPage';
import InquiriesPage from './pages/support/InquiriesPage';
import ConsultationsPage from './pages/support/ConsultationsPage';
import ProductQueriesPage from './pages/support/ProductQueriesPage';
import { useAuth } from './context/AuthContext';
import { LoginPage } from './pages/LoginPage';
import { PERMISSIONS, departmentHomePath } from './lib/rbac';

const DepartmentHomeRedirect: React.FC = () => {
  const { profile } = useAuth();
  return <Navigate to={departmentHomePath(profile?.department_code ?? profile?.role)} replace />;
};

const AdminDepartmentRedirect: React.FC = () => {
  const { department } = useParams<{ department: string }>();
  const target = department && isAdminDepartmentSlug(department)
    ? `/admin/${department}/dashboard`
    : '/admin';
  return <Navigate to={target} replace />;
};

const SupportTicketDetailRoute: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const isUuid = Boolean(
    id && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id),
  );
  if (!isUuid) {
    return <Navigate to="/support/tickets" replace />;
  }
  return <SupportTicketDetailPage />;
};

export const App: React.FC = () => {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />

      {/* Authenticated Workspace */}
      <Route
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route path="/" element={<DepartmentHomeRedirect />} />

        {/* Admin (All Departments) ? strictly org_role === 'admin' */}
        <Route
          path="/admin"
          element={
            <AdminGuard>
              <DepartmentWorkspacePage view="admin-overview" />
            </AdminGuard>
          }
        />
        <Route
          path="/admin/:department/dashboard"
          element={
            <AdminGuard>
              <AdminDepartmentDashboardPage />
            </AdminGuard>
          }
        />
        <Route
          path="/admin/:department/:moduleId"
          element={
            <AdminGuard>
              <AdminModulePage />
            </AdminGuard>
          }
        />
        <Route
          path="/admin/:department"
          element={
            <AdminGuard>
              <AdminDepartmentRedirect />
            </AdminGuard>
          }
        />
        {/* Personal / team / org-scoped overview. The page itself renders
            Organization, Team Lead, or Employee scope based on the profile. */}
        <Route
          path="/overview"
          element={
            <RoleGuard>
              <DepartmentWorkspacePage view="admin-overview" />
            </RoleGuard>
          }
        />
        <Route
          path="/admin/team"
          element={
            <RoleGuard requiredOrgRole={['admin', 'team_lead']}>
              <TeamPage />
            </RoleGuard>
          }
        />
        <Route
          path="/admin/permissions"
          element={
            <AdminGuard>
              <DepartmentWorkspacePage view="admin-permissions" />
            </AdminGuard>
          }
        />
        <Route
          path="/admin/audit-security"
          element={
            <AdminGuard>
              <AuditSecurityPage />
            </AdminGuard>
          }
        />

        {/* Sales (Individual scope for reps; all data for Admin) */}
        <Route
          path="/dashboard"
          element={
            <EmployeePortalGuard department="sales">
              <RoleGuard requiredPermission={PERMISSIONS.LEAD_MANAGE}>
                <DashboardPage />
              </RoleGuard>
            </EmployeePortalGuard>
          }
        />
        <Route path="/leads" element={<Navigate to="/leads/pipeline" replace />} />
        <Route
          path="/leads/pipeline"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.LEAD_MANAGE}>
              <LeadsPipelinePage />
            </RoleGuard>
          }
        />
        <Route
          path="/leads/pipeline/:id"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.LEAD_MANAGE}>
              <LeadsPipelinePage />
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
          path="/follow-ups"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.LEAD_MANAGE}>
              <TasksPage />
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
              <PartnerOnboardingPage />
            </RoleGuard>
          }
        />

        {/* Handoff is a shared delivery/billing queue for Admin, Finance, and Support. */}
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
            <EmployeePortalGuard department="marketing">
              <RoleGuard requiredPermission={[PERMISSIONS.BLOG_WRITE, PERMISSIONS.CAREER_MANAGE]}>
                <DepartmentWorkspacePage view="marketing-home" />
              </RoleGuard>
            </EmployeePortalGuard>
          }
        />
        <Route
          path="/marketing/blogs"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.BLOG_WRITE, PERMISSIONS.BLOG_PUBLISH]}>
              <BlogsPage />
            </RoleGuard>
          }
        />
        <Route
          path="/marketing/blogs/new"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.BLOG_WRITE, PERMISSIONS.BLOG_PUBLISH]}>
              <BlogEditorPage />
            </RoleGuard>
          }
        />
        <Route
          path="/marketing/blogs/:id"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.BLOG_WRITE, PERMISSIONS.BLOG_PUBLISH]}>
              <BlogEditorPage />
            </RoleGuard>
          }
        />
        <Route
          path="/marketing/careers"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.CAREER_MANAGE}>
              <CareersPage />
            </RoleGuard>
          }
        />
        <Route
          path="/marketing/careers/new"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.CAREER_MANAGE}>
              <CareerEditorPage />
            </RoleGuard>
          }
        />
        <Route
          path="/marketing/careers/:id"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.CAREER_MANAGE}>
              <CareerEditorPage />
            </RoleGuard>
          }
        />
        <Route
          path="/marketing/partners"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.PARTNER_LISTING_MANAGE}>
              <PartnersPage />
            </RoleGuard>
          }
        />

        {/* Human Resources */}
        <Route
          path="/hr"
          element={
            <EmployeePortalGuard department="hr">
              <RoleGuard requiredPermission={[PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY, PERMISSIONS.LEAVE_APPROVE]}>
                <DepartmentWorkspacePage view="hr-home" />
              </RoleGuard>
            </EmployeePortalGuard>
          }
        />
        <Route
          path="/hr/employees"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY, PERMISSIONS.EMAIL_REQUEST_CREATE]}>
              <DepartmentWorkspacePage view="hr-employees" />
            </RoleGuard>
          }
        />
        <Route
          path="/hr/applications"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.JOB_APPLICATION_MANAGE}>
              <JobApplicationsPage />
            </RoleGuard>
          }
        />
        <Route
          path="/hr/applications/:careerId"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.JOB_APPLICATION_MANAGE}>
              <JobApplicationsPage />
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
            <EmployeePortalGuard department="finance">
              <RoleGuard requiredPermission={PERMISSIONS.INVOICE_MANAGE}>
                <DepartmentWorkspacePage view="finance-home" />
              </RoleGuard>
            </EmployeePortalGuard>
          }
        />
        <Route
          path="/finance/billing"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.INVOICE_MANAGE}>
              <BillingPage />
            </RoleGuard>
          }
        />
        <Route
          path="/finance/aws-cleaner"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.INVOICE_MANAGE}>
              <AwsInvoiceCleanerPage />
            </RoleGuard>
          }
        />

        {/* Support */}
        <Route
          path="/support"
          element={
            <EmployeePortalGuard department="support">
              <RoleGuard requiredPermission={[PERMISSIONS.TICKET_MANAGE, PERMISSIONS.INQUIRY_MANAGE]}>
                <DepartmentWorkspacePage view="support-home" />
              </RoleGuard>
            </EmployeePortalGuard>
          }
        />
        <Route
          path="/support/tickets"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.TICKET_MANAGE}>
              <SupportTicketsPage />
            </RoleGuard>
          }
        />
        <Route
          path="/support/tickets/:id"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.TICKET_MANAGE}>
              <SupportTicketDetailPage />
            </RoleGuard>
          }
        />
        <Route
          path="/support/inquiries"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.INQUIRY_MANAGE, PERMISSIONS.INQUIRY_VIEW_ASSIGNED]}>
              <InquiriesPage />
            </RoleGuard>
          }
        />
        <Route
          path="/support/consultations"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.CONSULTATION_MANAGE}>
              <ConsultationsPage />
            </RoleGuard>
          }
        />
        <Route
          path="/support/product-queries"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.PRODUCT_QUERY_MANAGE}>
              <ProductQueriesPage />
            </RoleGuard>
          }
        />

        {/* Shared Digo-CMS Common Routes */}
        <Route
          path="/blogs"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.BLOG_WRITE, PERMISSIONS.BLOG_PUBLISH]}>
              <BlogsPage />
            </RoleGuard>
          }
        />
        <Route
          path="/editor"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.BLOG_WRITE, PERMISSIONS.BLOG_PUBLISH]}>
              <BlogEditorPage />
            </RoleGuard>
          }
        />
        <Route
          path="/editor/:id"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.BLOG_WRITE, PERMISSIONS.BLOG_PUBLISH]}>
              <BlogEditorPage />
            </RoleGuard>
          }
        />
        <Route
          path="/careers"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.CAREER_MANAGE}>
              <CareersPage />
            </RoleGuard>
          }
        />
        <Route
          path="/career-editor"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.CAREER_MANAGE}>
              <CareerEditorPage />
            </RoleGuard>
          }
        />
        <Route
          path="/career-editor/:id"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.CAREER_MANAGE}>
              <CareerEditorPage />
            </RoleGuard>
          }
        />
        <Route
          path="/career-applications"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.JOB_APPLICATION_MANAGE}>
              <JobApplicationsPage />
            </RoleGuard>
          }
        />
        <Route
          path="/career-applications/:careerId"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.JOB_APPLICATION_MANAGE}>
              <JobApplicationsPage />
            </RoleGuard>
          }
        />
        <Route
          path="/partners"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.PARTNER_LISTING_MANAGE}>
              <PartnersPage />
            </RoleGuard>
          }
        />
        <Route
          path="/partner-onboarding"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.PARTNER_ONBOARDING_MANAGE}>
              <PartnerOnboardingPage />
            </RoleGuard>
          }
        />
        <Route
          path="/partner-announcements"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.PARTNER_ONBOARDING_MANAGE}>
              <PartnerAnnouncementsPage />
            </RoleGuard>
          }
        />
        <Route
          path="/billing"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.INVOICE_MANAGE}>
              <BillingPage />
            </RoleGuard>
          }
        />
        <Route
          path="/aws-cleaner"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.INVOICE_MANAGE}>
              <AwsInvoiceCleanerPage />
            </RoleGuard>
          }
        />
        <Route
          path="/inquiries"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.INQUIRY_MANAGE, PERMISSIONS.INQUIRY_VIEW_ASSIGNED]}>
              <InquiriesPage />
            </RoleGuard>
          }
        />
        <Route
          path="/consultations"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.CONSULTATION_MANAGE}>
              <ConsultationsPage />
            </RoleGuard>
          }
        />
        <Route
          path="/product-queries"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.PRODUCT_QUERY_MANAGE}>
              <ProductQueriesPage />
            </RoleGuard>
          }
        />
        {/* Digo-CMS compatibility alias. Valid ticket references are UUIDs; any
            other /support/<segment> is not a known route and must fall through
            to the catch-all redirect instead of rendering a blank ticket. */}
        <Route
          path="/support/:id"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.TICKET_MANAGE}>
              <SupportTicketDetailRoute />
            </RoleGuard>
          }
        />

        {/* Team Lead Workspace */}
        <Route
          path="/team"
          element={
            <RoleGuard requiredOrgRole={['admin', 'team_lead']}>
              <TeamLeadWorkspacePage />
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
              <MyProfilePage />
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
