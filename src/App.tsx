import React from 'react';
import { Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { RoleGuard } from './components/auth/RoleGuard';
import { AdminGuard } from './components/auth/AdminGuard';
import { EmployeePortalGuard } from './components/auth/EmployeePortalGuard';
import { AppLayout } from './components/layout/AppLayout';
import { isAdminDepartmentSlug } from './lib/adminDepartments';
import { MarketingOverviewPage } from './pages/marketing/MarketingOverviewPage';
import { ProjectsPage } from './pages/marketing/ProjectsPage';
import { ProjectDetailPage } from './pages/marketing/ProjectDetailPage';
import { MyTasksPage } from './pages/marketing/MyTasksPage';
import { SocialContentPage } from './pages/marketing/SocialContentPage';
import { MarketingTeamPage } from './pages/marketing/MarketingTeamPage';
import { HrApplicationsEntry, HrEmployeesEntry, HrLeaveEntry, HrmsFeatureGate, MyLeaveEntry, RecruitmentGate } from './pages/hr/recruitment/routes';
import { EmployeeDirectoryPage } from './pages/hr/workspace/EmployeeDirectoryPage';
import { EmployeeProfilePage } from './pages/hr/workspace/EmployeeProfilePage';
import { HrAttendancePage, MyAttendancePage } from './pages/hr/workspace/AttendancePages';
import { HrPayrollPage, MyPayslipsPage } from './pages/hr/workspace/PayrollPages';
import { HrPerformancePage, MyPerformancePage } from './pages/hr/workspace/PerformancePages';
import { HrAnalyticsPage } from './pages/hr/workspace/HrAnalyticsPage';
import { RecruitmentLayout } from './pages/hr/recruitment/RecruitmentLayout';
import { RecruitmentOverviewPage } from './pages/hr/recruitment/RecruitmentOverviewPage';
import { ApplicationsPage } from './pages/hr/recruitment/ApplicationsPage';
import { ApplicationDetailPage } from './pages/hr/recruitment/ApplicationDetailPage';
import { JobEditorPage, JobsPage } from './pages/hr/recruitment/JobsPage';
import { InterviewsPage } from './pages/hr/recruitment/InterviewsPage';
import { ApprovalsPage } from './pages/hr/recruitment/ApprovalsPage';
import { TemplatesPage } from './pages/hr/recruitment/TemplatesPage';
import { SettingsPage } from './pages/hr/recruitment/SettingsPage';
import { CareersApplyPage, CareersListPage } from './pages/public/CareersApplyPage';
import { OfferResponsePage } from './pages/public/OfferResponsePage';
import { OnboardingPortalPage } from './pages/public/OnboardingPortalPage';
import { OnboardingDetailPage, OnboardingListPage } from './pages/hr/recruitment/OnboardingPages';
import { useAuth } from './context/AuthContext';
import { LoginPage } from './pages/LoginPage';
import { PERMISSIONS, departmentHomePath } from './lib/rbac';
import { lazyPage } from './lib/lazyPage';

// Pages are code-split: each route loads its own chunk on first visit.
const AdminDepartmentDashboardPage = lazyPage(() => import('./pages/AdminDepartmentDashboardPage'), 'AdminDepartmentDashboardPage');
const AdminModulePage = lazyPage(() => import('./pages/admin/AdminModulePage'), 'AdminModulePage');
const AdminTeamLeadViewPage = lazyPage(() => import('./pages/admin/AdminTeamLeadViewPage'), 'AdminTeamLeadViewPage');
const DashboardPage = lazyPage(() => import('./pages/DashboardPage'), 'DashboardPage');
const LeadsPipelinePage = lazyPage(() => import('./pages/LeadsPipelinePage'), 'LeadsPipelinePage');
const HandoffTasksPage = lazyPage(() => import('./pages/HandoffTasksPage'), 'HandoffTasksPage');
const ClientsPage = lazyPage(() => import('./pages/ClientsPage'), 'ClientsPage');
const TasksPage = lazyPage(() => import('./pages/TasksPage'), 'TasksPage');
const DailyProgressPage = lazyPage(() => import('./pages/DailyProgressPage'), 'DailyProgressPage');
const TeamPage = lazyPage(() => import('./pages/admin/TeamPage'), 'TeamPage');
const AuditSecurityPage = lazyPage(() => import('./pages/admin/AuditSecurityPage'), 'AuditSecurityPage');
const DepartmentWorkspacePage = lazyPage(() => import('./pages/DepartmentWorkspacePage'), 'DepartmentWorkspacePage');
const MyProfilePage = lazyPage(() => import('./pages/MyProfilePage'), 'MyProfilePage');
const PartnerOnboardingPage = lazyPage(() => import('./pages/sales/PartnerOnboardingPage'), 'PartnerOnboardingPage');
const PartnerAnnouncementsPage = lazyPage(() => import('./pages/PartnerAnnouncementsPage'), 'PartnerAnnouncementsPage');
const TeamLeadWorkspacePage = lazyPage(() => import('./pages/TeamLeadWorkspacePage'), 'TeamLeadWorkspacePage');
const BlogsPage = lazyPage(() => import('./pages/marketing/BlogsPage'), 'BlogsPage');
const BlogEditorPage = lazyPage(() => import('./pages/marketing/BlogEditorPage'), 'BlogEditorPage');
const CareersPage = lazyPage(() => import('./pages/marketing/CareersPage'), 'CareersPage');
const CareerEditorPage = lazyPage(() => import('./pages/marketing/CareerEditorPage'), 'CareerEditorPage');
const PartnersPage = lazyPage(() => import('./pages/marketing/PartnersPage'), 'PartnersPage');
const BillingPage = lazyPage(() => import('./pages/finance/BillingPage'), 'BillingPage');
const AwsInvoiceCleanerPage = lazyPage(() => import('./pages/finance/AwsInvoiceCleanerPage'));
const PartnerFieldsPage = lazyPage(() => import('./pages/finance/PartnerFieldsPage'), 'PartnerFieldsPage');
const SupportTicketsPage = lazyPage(() => import('./pages/support/SupportTicketsPage'));
const SupportTicketDetailPage = lazyPage(() => import('./pages/support/SupportTicketDetailPage'));
const InquiriesPage = lazyPage(() => import('./pages/support/InquiriesPage'));
const ConsultationsPage = lazyPage(() => import('./pages/support/ConsultationsPage'));
const ProductQueriesPage = lazyPage(() => import('./pages/support/ProductQueriesPage'));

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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SupportTicketAliasRedirect: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  return (
    <Navigate to={id && UUID_RE.test(id) ? `/support/tickets/${id}` : '/support/tickets'} replace />
  );
};

/** Redirect an alias to its canonical path, filling :params and keeping ?query/#hash. */
const LegacyRedirect: React.FC<{ to: string }> = ({ to }) => {
  const params = useParams();
  const { search, hash } = useLocation();
  const path = to.replace(/:(\w+)/g, (_, key: string) => encodeURIComponent(params[key] ?? ''));
  return <Navigate to={`${path}${search}${hash}`} replace />;
};

const LEGACY_ALIASES: ReadonlyArray<readonly [string, string]> = [
  ['/blogs', '/marketing/blogs'],
  ['/editor', '/marketing/blogs/new'],
  ['/editor/:id', '/marketing/blogs/:id'],
  ['/careers', '/marketing/careers'],
  ['/career-editor', '/marketing/careers/new'],
  ['/career-editor/:id', '/marketing/careers/:id'],
  ['/career-applications', '/hr/applications'],
  ['/career-applications/:careerId', '/hr/applications/:careerId'],
  ['/partners', '/marketing/partners'],
  ['/partner-onboarding', '/sales/partner-onboarding'],
  ['/billing', '/finance/billing'],
  ['/aws-cleaner', '/finance/aws-cleaner'],
  ['/inquiries', '/support/inquiries'],
  ['/consultations', '/support/consultations'],
  ['/product-queries', '/support/product-queries'],
];

export const App: React.FC = () => {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />

      {/* Public: careers application form and candidate offer link (no sign-in). */}
      <Route path="/apply" element={<CareersListPage />} />
      <Route path="/apply/:jobId" element={<CareersApplyPage />} />
      <Route path="/offer/:token" element={<OfferResponsePage />} />
      <Route path="/onboarding/:token" element={<OnboardingPortalPage />} />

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
          path="/admin/team-lead-view/:department"
          element={
            <AdminGuard>
              <AdminTeamLeadViewPage />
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
        {/* Deals were removed; old links land on the clients list. */}
        <Route
          path="/admin/sales/deals"
          element={<Navigate to="/admin/sales/clients" replace />}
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
                <MarketingOverviewPage />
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
        <Route
          path="/marketing/projects"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.PROJECT_MANAGE, PERMISSIONS.PROJECT_REPORT_WRITE]}>
              <ProjectsPage />
            </RoleGuard>
          }
        />
        <Route
          path="/marketing/projects/:id"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.PROJECT_MANAGE, PERMISSIONS.PROJECT_REPORT_WRITE]}>
              <ProjectDetailPage />
            </RoleGuard>
          }
        />
        <Route
          path="/marketing/tasks"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.PROJECT_MANAGE, PERMISSIONS.PROJECT_REPORT_WRITE]}>
              <MyTasksPage />
            </RoleGuard>
          }
        />
        <Route
          path="/marketing/social"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.PROJECT_MANAGE, PERMISSIONS.PROJECT_REPORT_WRITE]}>
              <SocialContentPage />
            </RoleGuard>
          }
        />
        <Route
          path="/marketing/team"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.PROJECT_MANAGE}>
              <MarketingTeamPage />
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
              <HrEmployeesEntry legacy={<DepartmentWorkspacePage view="hr-employees" />} />
            </RoleGuard>
          }
        />
        <Route
          path="/hr/directory"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY, PERMISSIONS.EMPLOYEE_EDIT_HR]}>
              <HrmsFeatureGate>
                <EmployeeDirectoryPage />
              </HrmsFeatureGate>
            </RoleGuard>
          }
        />
        <Route
          path="/hr/directory/:id"
          element={
            <RoleGuard>
              <HrmsFeatureGate>
                <EmployeeProfilePage />
              </HrmsFeatureGate>
            </RoleGuard>
          }
        />
        <Route
          path="/hr/attendance"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.ATTENDANCE_MANAGE, PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY, PERMISSIONS.TARGET_MANAGE]}>
              <HrmsFeatureGate>
                <HrAttendancePage />
              </HrmsFeatureGate>
            </RoleGuard>
          }
        />
        <Route
          path="/hr/payroll"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.PAYROLL_RUN, PERMISSIONS.SALARY_MANAGE, PERMISSIONS.PAYROLL_APPROVE]}>
              <HrmsFeatureGate>
                <HrPayrollPage />
              </HrmsFeatureGate>
            </RoleGuard>
          }
        />
        <Route
          path="/hr/performance"
          element={
            <RoleGuard requiredPermission={[PERMISSIONS.EVALUATION_WRITE_HR, PERMISSIONS.EVALUATION_WRITE_TEAM, PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY, PERMISSIONS.TARGET_MANAGE]}>
              <HrmsFeatureGate>
                <HrPerformancePage />
              </HrmsFeatureGate>
            </RoleGuard>
          }
        />
        <Route
          path="/hr/analytics"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY}>
              <HrmsFeatureGate>
                <HrAnalyticsPage />
              </HrmsFeatureGate>
            </RoleGuard>
          }
        />
        <Route
          path="/hr/applications"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.JOB_APPLICATION_MANAGE}>
              <HrApplicationsEntry />
            </RoleGuard>
          }
        />
        <Route
          path="/hr/applications/:careerId"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.JOB_APPLICATION_MANAGE}>
              <HrApplicationsEntry />
            </RoleGuard>
          }
        />
        {/* Recruitment: open to every signed-in employee (interviewers, hiring
            managers and approvers come from any department); the hrms backend
            decides what each person can see and do. */}
        <Route
          path="/hr/recruitment"
          element={
            <RecruitmentGate>
              <RecruitmentLayout />
            </RecruitmentGate>
          }
        >
          <Route index element={<RecruitmentOverviewPage />} />
          <Route path="applications" element={<ApplicationsPage />} />
          <Route path="applications/:id" element={<ApplicationDetailPage />} />
          <Route path="jobs" element={<JobsPage />} />
          <Route path="jobs/:id" element={<JobEditorPage />} />
          <Route path="onboarding" element={<OnboardingListPage />} />
          <Route path="onboarding/:id" element={<OnboardingDetailPage />} />
          <Route path="interviews" element={<InterviewsPage />} />
          <Route path="approvals" element={<ApprovalsPage />} />
          <Route path="templates" element={<TemplatesPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
        <Route
          path="/hr/leave"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.LEAVE_APPROVE}>
              <HrLeaveEntry legacy={<DepartmentWorkspacePage view="hr-leave" />} />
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
          path="/finance/partner-fields"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.INVOICE_MANAGE}>
              <PartnerFieldsPage />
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

        {/* Digo-CMS compatibility aliases. Each old address redirects to its
            canonical route (keeping :id and the query string), so every page
            has one URL and one guard. */}
        {LEGACY_ALIASES.map(([from, to]) => (
          <Route key={from} path={from} element={<LegacyRedirect to={to} />} />
        ))}
        <Route
          path="/partner-announcements"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.PARTNER_ONBOARDING_MANAGE}>
              <PartnerAnnouncementsPage />
            </RoleGuard>
          }
        />
        {/* Old ticket links: /support/<uuid>. Anything else under /support/
            that isn't a known route goes to the ticket list. */}
        <Route path="/support/:id" element={<SupportTicketAliasRedirect />} />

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
          path="/me/attendance"
          element={
            <RoleGuard>
              <HrmsFeatureGate fallback="/overview">
                <MyAttendancePage />
              </HrmsFeatureGate>
            </RoleGuard>
          }
        />
        <Route
          path="/me/leave"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.LEAVE_APPLY}>
              <MyLeaveEntry legacy={<DepartmentWorkspacePage view="me-leave" />} />
            </RoleGuard>
          }
        />
        <Route
          path="/me/payslips"
          element={
            <RoleGuard requiredPermission={PERMISSIONS.SALARY_VIEW_OWN}>
              <HrmsFeatureGate fallback="/overview">
                <MyPayslipsPage />
              </HrmsFeatureGate>
            </RoleGuard>
          }
        />
        <Route
          path="/me/performance"
          element={
            <RoleGuard>
              <HrmsFeatureGate fallback="/overview">
                <MyPerformancePage />
              </HrmsFeatureGate>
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
