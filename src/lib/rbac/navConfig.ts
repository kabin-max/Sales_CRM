import type { OrgRole } from '@/types/crm';
import { PERMISSIONS, type PermissionCode, hasPermission } from './permissions';
import { hrmsAvailable } from '../hrms/availability';
import { ADMIN_DEPARTMENT_SLUGS, adminDepartmentDashboardPath, getAdminDepartmentConfig } from '../adminDepartments';

const ADMIN_DASHBOARD_NAV_ITEMS: readonly NavItem[] = ADMIN_DEPARTMENT_SLUGS.map((slug) => {
  const config = getAdminDepartmentConfig(slug)!;
  const section: NavSection =
    slug === 'workspace'
      ? 'common'
      : slug === 'operations'
        ? 'support'
        : slug;
  return {
    id: `admin-${slug}-dashboard`,
    label: `${config.shortLabel} Dashboard`,
    path: adminDepartmentDashboardPath(slug),
    section,
    anyOf: [],
    showInAdminSidebar: true,
    adminOnly: true,
  };
});

const ADMIN_MODULE_NAV_ITEMS: readonly NavItem[] = [
  { id: 'admin-sales-leads', label: 'All Leads', path: '/admin/sales/leads', section: 'sales', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-sales-clients', label: 'All Clients', path: '/admin/sales/clients', section: 'sales', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-sales-follow-ups', label: 'All Follow-ups', path: '/admin/sales/follow-ups', section: 'sales', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-sales-partners', label: 'Partners & Bills', path: '/admin/sales/partners', section: 'sales', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-sales-inquiries', label: 'Sales Inquiries', path: '/admin/sales/inquiries', section: 'sales', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-support-tickets', label: 'All Tickets', path: '/admin/support/tickets', section: 'support', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-support-inquiries', label: 'All Inquiries', path: '/admin/support/inquiries', section: 'support', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-support-consultations', label: 'Consultations', path: '/admin/support/consultations', section: 'support', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-support-ops-handoffs', label: 'Ops Handoffs', path: '/admin/support/ops-handoffs', section: 'support', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-marketing-blogs', label: 'All Blogs', path: '/admin/marketing/blogs', section: 'marketing', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-marketing-careers', label: 'All Careers', path: '/admin/marketing/careers', section: 'marketing', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-marketing-partner-listings', label: 'Partner Listings', path: '/admin/marketing/partner-listings', section: 'marketing', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  ...(hrmsAvailable()
    ? [
        { id: 'admin-hr-recruitment', label: 'Recruitment', path: '/hr/recruitment', section: 'hr' as const, anyOf: [], showInAdminSidebar: true, adminOnly: true },
        { id: 'admin-hr-jobs', label: 'Job Openings', path: '/hr/recruitment/jobs', section: 'hr' as const, anyOf: [], showInAdminSidebar: true, adminOnly: true },
        { id: 'admin-hr-applicants', label: 'Applicants', path: '/hr/recruitment/applications', section: 'hr' as const, anyOf: [], showInAdminSidebar: true, adminOnly: true },
        { id: 'admin-hr-directory', label: 'People Directory', path: '/hr/directory', section: 'hr' as const, anyOf: [], showInAdminSidebar: true, adminOnly: true },
        { id: 'admin-hr-attendance', label: 'Attendance', path: '/hr/attendance', section: 'hr' as const, anyOf: [], showInAdminSidebar: true, adminOnly: true },
        { id: 'admin-hr-payroll', label: 'Payroll', path: '/hr/payroll', section: 'hr' as const, anyOf: [], showInAdminSidebar: true, adminOnly: true },
        { id: 'admin-hr-performance', label: 'Performance', path: '/hr/performance', section: 'hr' as const, anyOf: [], showInAdminSidebar: true, adminOnly: true },
        { id: 'admin-hr-analytics', label: 'HR Analytics', path: '/hr/analytics', section: 'hr' as const, anyOf: [], showInAdminSidebar: true, adminOnly: true },
      ]
    : []),
  { id: 'admin-hr-applications', label: 'All Applications', path: '/admin/hr/applications', section: 'hr', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-hr-leave-requests', label: 'All Leave Requests', path: '/admin/hr/leave-requests', section: 'hr', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-hr-email-requests', label: 'Email Requests', path: '/admin/hr/email-requests', section: 'hr', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-hr-employees', label: 'All Employees', path: '/admin/hr/employees', section: 'hr', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-finance-billing', label: 'All Bills', path: '/admin/finance/billing', section: 'finance', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-finance-accounts-handoffs', label: 'Accounts Handoffs', path: '/admin/finance/accounts-handoffs', section: 'finance', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-workspace-daily-logs', label: 'All Daily Logs', path: '/admin/workspace/daily-logs', section: 'common', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-workspace-leave', label: 'All Leave', path: '/admin/workspace/leave', section: 'common', anyOf: [], showInAdminSidebar: true, adminOnly: true },
  { id: 'admin-workspace-requests', label: 'All Requests', path: '/admin/workspace/requests', section: 'common', anyOf: [], showInAdminSidebar: true, adminOnly: true },
];

export type NavSection =
  | 'admin'
  | 'sales'
  | 'marketing'
  | 'hr'
  | 'finance'
  | 'support'
  | 'common';

export interface NavItem {
  id: string;
  label: string;
  path: string;
  section: NavSection;
  /** User needs at least one of these permissions (empty = every active user). */
  anyOf: readonly PermissionCode[];
  /** Show in Admin sidebar (Admin sees only management routes + department dashboards). */
  showInAdminSidebar?: boolean;
  /** Admin-only route (hidden from employees and team leads). */
  adminOnly?: boolean;
  /** Employee portal home route (hidden from the Admin sidebar). */
  hideFromAdmin?: boolean;
  /** Only department team leads see it (not regular employees). */
  teamLeadOnly?: boolean;
}

export const NAV_ITEMS: readonly NavItem[] = [
  // Admin (only visible to Admin)
  {
    id: 'admin-overview',
    label: 'Admin Overview',
    path: '/admin',
    section: 'admin',
    anyOf: [PERMISSIONS.EMPLOYEE_MANAGE, PERMISSIONS.AUDIT_VIEW],
    showInAdminSidebar: true,
  },
  ...ADMIN_DASHBOARD_NAV_ITEMS,
  ...ADMIN_MODULE_NAV_ITEMS,
  {
    id: 'admin-employees',
    label: 'Employees & Invites',
    path: '/admin/team',
    section: 'admin',
    anyOf: [PERMISSIONS.EMPLOYEE_MANAGE],
    showInAdminSidebar: true,
  },
  {
    id: 'admin-handover',
    label: 'Employee Handover',
    path: '/team/handover',
    section: 'admin',
    anyOf: [],
    showInAdminSidebar: true,
    adminOnly: true,
  },
  {
    id: 'admin-audit',
    label: 'Audit & Security',
    path: '/admin/audit-security',
    section: 'admin',
    anyOf: [PERMISSIONS.AUDIT_VIEW],
    showInAdminSidebar: true,
  },

  // Sales
  {
    id: 'sales-dashboard',
    label: 'Sales Dashboard',
    path: '/dashboard',
    section: 'sales',
    anyOf: [PERMISSIONS.LEAD_MANAGE],
    hideFromAdmin: true,
  },
  {
    id: 'sales-leads',
    label: 'Leads',
    path: '/leads/pipeline',
    section: 'sales',
    anyOf: [PERMISSIONS.LEAD_MANAGE],
  },
  {
    id: 'sales-clients',
    label: 'Clients',
    path: '/clients',
    section: 'sales',
    anyOf: [PERMISSIONS.LEAD_MANAGE, PERMISSIONS.CLIENT_VIEW_ALL],
  },
  {
    id: 'sales-tasks',
    label: 'Follow-ups & Tasks',
    path: '/follow-ups',
    section: 'sales',
    anyOf: [PERMISSIONS.LEAD_MANAGE],
  },
  {
    id: 'sales-daily',
    label: 'Daily Report',
    path: '/daily-progress',
    section: 'sales',
    anyOf: [PERMISSIONS.LEAD_MANAGE],
  },
  {
    id: 'sales-partners',
    label: 'Partner Onboarding',
    path: '/sales/partner-onboarding',
    section: 'sales',
    anyOf: [PERMISSIONS.PARTNER_ONBOARDING_MANAGE],
  },

  // Digital Marketing
  {
    id: 'mkt-dashboard',
    label: 'Overview',
    path: '/marketing',
    section: 'marketing',
    anyOf: [PERMISSIONS.BLOG_WRITE, PERMISSIONS.CAREER_MANAGE],
    hideFromAdmin: true,
  },
  {
    id: 'mkt-blogs',
    label: 'Blog Manager',
    path: '/marketing/blogs',
    section: 'marketing',
    anyOf: [PERMISSIONS.BLOG_WRITE, PERMISSIONS.BLOG_PUBLISH],
  },
  {
    id: 'mkt-projects',
    label: 'Projects',
    path: '/marketing/projects',
    section: 'marketing',
    anyOf: [PERMISSIONS.PROJECT_MANAGE, PERMISSIONS.PROJECT_REPORT_WRITE],
    showInAdminSidebar: true,
  },
  {
    id: 'mkt-tasks',
    label: 'My Tasks',
    path: '/marketing/tasks',
    section: 'marketing',
    anyOf: [PERMISSIONS.PROJECT_MANAGE, PERMISSIONS.PROJECT_REPORT_WRITE],
  },
  {
    id: 'mkt-social',
    label: 'Social Media Content',
    path: '/marketing/social',
    section: 'marketing',
    anyOf: [PERMISSIONS.PROJECT_MANAGE, PERMISSIONS.PROJECT_REPORT_WRITE],
    showInAdminSidebar: true,
  },
  {
    id: 'mkt-team',
    label: 'Team Management',
    path: '/marketing/team',
    section: 'marketing',
    anyOf: [PERMISSIONS.PROJECT_MANAGE],
    showInAdminSidebar: true,
  },
  {
    id: 'mkt-careers',
    label: 'Careers',
    path: '/marketing/careers',
    section: 'marketing',
    anyOf: [PERMISSIONS.CAREER_MANAGE],
  },
  {
    id: 'mkt-partners',
    label: 'Partner Listings',
    path: '/marketing/partners',
    section: 'marketing',
    anyOf: [PERMISSIONS.PARTNER_LISTING_MANAGE],
  },

  // HR
  {
    id: 'hr-dashboard',
    label: 'HR Dashboard',
    path: '/hr',
    section: 'hr',
    anyOf: [PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY, PERMISSIONS.LEAVE_APPROVE],
    hideFromAdmin: true,
  },
  {
    // With the HRMS backend live this is the full recruitment workspace;
    // before that, the previous applications page.
    id: 'hr-applications',
    label: hrmsAvailable() ? 'Recruitment' : 'Job Applications',
    path: hrmsAvailable() ? '/hr/recruitment' : '/hr/applications',
    section: 'hr',
    anyOf: [PERMISSIONS.JOB_APPLICATION_MANAGE],
  },
  {
    id: 'hr-leave',
    label: 'Leave Approvals',
    path: '/hr/leave',
    section: 'hr',
    anyOf: [PERMISSIONS.LEAVE_APPROVE],
  },
  ...(hrmsAvailable()
    ? [
        { id: 'hr-directory', label: 'People & Org', path: '/hr/directory', section: 'hr' as const, anyOf: [PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY] },
        { id: 'hr-attendance', label: 'Attendance', path: '/hr/attendance', section: 'hr' as const, anyOf: [PERMISSIONS.ATTENDANCE_MANAGE, PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY] },
        { id: 'hr-payroll', label: 'Payroll', path: '/hr/payroll', section: 'hr' as const, anyOf: [PERMISSIONS.SALARY_MANAGE] },
        { id: 'hr-performance', label: 'Performance', path: '/hr/performance', section: 'hr' as const, anyOf: [PERMISSIONS.EVALUATION_WRITE_HR, PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY] },
        { id: 'hr-analytics', label: 'HR Analytics', path: '/hr/analytics', section: 'hr' as const, anyOf: [PERMISSIONS.EMPLOYEE_VIEW_DIRECTORY] },
      ]
    : []),

  // Finance
  {
    id: 'fin-dashboard',
    label: 'Finance Dashboard',
    path: '/finance',
    section: 'finance',
    anyOf: [PERMISSIONS.INVOICE_MANAGE],
    hideFromAdmin: true,
  },
  {
    id: 'fin-handoff',
    label: 'Billing Handoffs',
    path: '/handoff',
    section: 'finance',
    anyOf: [PERMISSIONS.INVOICE_MANAGE],
  },
  {
    id: 'fin-invoices',
    label: 'Invoices & Billing',
    path: '/finance/billing',
    section: 'finance',
    anyOf: [PERMISSIONS.INVOICE_MANAGE],
  },
  {
    id: 'fin-aws',
    label: 'AWS Invoice Cleaner',
    path: '/finance/aws-cleaner',
    section: 'finance',
    anyOf: [PERMISSIONS.INVOICE_MANAGE],
  },
  {
    id: 'fin-partner-fields',
    label: 'Partner Custom Fields',
    path: '/finance/partner-fields',
    section: 'finance',
    anyOf: [PERMISSIONS.INVOICE_MANAGE],
  },
  ...(hrmsAvailable()
    ? [{ id: 'fin-payroll', label: 'Payroll', path: '/hr/payroll', section: 'finance' as const, anyOf: [PERMISSIONS.PAYROLL_RUN, PERMISSIONS.PAYROLL_APPROVE] }]
    : []),

  // Support
  {
    id: 'sup-dashboard',
    label: 'Support Dashboard',
    path: '/support',
    section: 'support',
    anyOf: [PERMISSIONS.TICKET_MANAGE, PERMISSIONS.INQUIRY_MANAGE],
    hideFromAdmin: true,
  },
  {
    id: 'sup-handoff',
    label: 'Delivery Handoffs',
    path: '/handoff',
    section: 'support',
    anyOf: [PERMISSIONS.TICKET_MANAGE],
  },
  {
    id: 'sup-tickets',
    label: 'Tickets',
    path: '/support/tickets',
    section: 'support',
    anyOf: [PERMISSIONS.TICKET_MANAGE],
  },
  {
    id: 'sup-inquiries',
    label: 'Inquiries',
    path: '/support/inquiries',
    section: 'support',
    anyOf: [PERMISSIONS.INQUIRY_MANAGE, PERMISSIONS.INQUIRY_VIEW_ASSIGNED],
  },
  {
    id: 'sup-consultations',
    label: 'Consultations',
    path: '/support/consultations',
    section: 'support',
    anyOf: [PERMISSIONS.CONSULTATION_MANAGE],
  },
  {
    id: 'sup-queries',
    label: 'Product Queries',
    path: '/support/product-queries',
    section: 'support',
    anyOf: [PERMISSIONS.PRODUCT_QUERY_MANAGE],
  },

  // Common employee self-service + Team Lead Workspace
  {
    id: 'workspace-overview',
    label: 'My Overview',
    path: '/overview',
    section: 'common',
    anyOf: [],
  },
  {
    id: 'team-lead-workspace',
    label: 'My Team & Targets',
    path: '/team',
    section: 'common',
    anyOf: [PERMISSIONS.TARGET_MANAGE],
  },
  {
    id: 'team-handover',
    label: 'Employee Handover',
    path: '/team/handover',
    section: 'common',
    anyOf: [],
    teamLeadOnly: true,
  },
  {
    id: 'common-leave',
    label: 'My Leave',
    path: '/me/leave',
    section: 'common',
    anyOf: [PERMISSIONS.LEAVE_APPLY],
  },
  ...(hrmsAvailable()
    ? [
        { id: 'common-attendance', label: 'My Attendance', path: '/me/attendance', section: 'common' as const, anyOf: [] },
        { id: 'common-payslips', label: 'My Payslips', path: '/me/payslips', section: 'common' as const, anyOf: [PERMISSIONS.SALARY_VIEW_OWN] },
      ]
    : []),
  // Interviews and hiring decisions belong to each department's team lead,
  // not to regular employees (HR reaches recruitment from the HR section).
  ...(hrmsAvailable()
    ? [{ id: 'common-hiring', label: 'Interviews & Hiring', path: '/hr/recruitment/interviews', section: 'common' as const, anyOf: [], teamLeadOnly: true }]
    : []),
];

export function getVisibleNavItems(
  grantedPermissions: ReadonlySet<string>,
  options?: {
    isAdmin?: boolean;
    /** Kept for API compatibility; Admin navigation now always uses the focused management set. */
    includeAdminSubItems?: boolean;
    orgRole?: OrgRole;
  }
): NavItem[] {
  // resolvePermissions() returns an empty set for a deactivated (or missing)
  // profile, while every active user holds at least the common codes. No
  // permissions means no navigation at all, whatever isAdmin / orgRole says.
  if (grantedPermissions.size === 0) return [];
  const isAdmin =
    options?.isAdmin ??
    (options?.orgRole === 'admin' ||
      grantedPermissions.has('*') ||
      (grantedPermissions.has(PERMISSIONS.EMPLOYEE_MANAGE) &&
        grantedPermissions.has(PERMISSIONS.PERMISSION_MANAGE)));
  const seenPaths = new Set<string>();
  return NAV_ITEMS.filter((item) => {
    if (item.adminOnly && !isAdmin) return false;
    if (isAdmin) {
      // Admin should manage the organization and open department dashboards.
      // Employee operational pages (leads, clients, tickets, etc.) remain
      // available through dashboard drill-down links, not the Admin sidebar.
      if (!item.showInAdminSidebar) return false;
    }
    if (item.id === 'workspace-overview' && isAdmin) return false;
    if (item.id === 'team-lead-workspace' && options?.orgRole !== 'team_lead') {
      return false;
    }
    if (item.teamLeadOnly && options?.orgRole !== 'team_lead') return false;
    if (!hasPermission(grantedPermissions, item.anyOf, 'any')) return false;
    if (seenPaths.has(item.path)) return false;
    seenPaths.add(item.path);
    return true;
  });
}
