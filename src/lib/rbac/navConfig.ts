import type { OrgRole } from '@/types/crm';
import { PERMISSIONS, type PermissionCode, hasPermission } from './permissions';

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
  {
    id: 'admin-employees',
    label: 'Employees & Invites',
    path: '/admin/team',
    section: 'admin',
    anyOf: [PERMISSIONS.EMPLOYEE_MANAGE],
    showInAdminSidebar: true,
  },
  {
    id: 'admin-permissions',
    label: 'Roles & Permissions',
    path: '/admin/permissions',
    section: 'admin',
    anyOf: [PERMISSIONS.PERMISSION_MANAGE],
    showInAdminSidebar: true,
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
    showInAdminSidebar: true,
  },
  {
    id: 'sales-leads',
    label: 'Leads',
    path: '/leads',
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
    path: '/tasks',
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
    label: 'Marketing Dashboard',
    path: '/marketing',
    section: 'marketing',
    anyOf: [PERMISSIONS.BLOG_WRITE, PERMISSIONS.CAREER_MANAGE],
    showInAdminSidebar: true,
  },
  {
    id: 'mkt-blogs',
    label: 'Blogs',
    path: '/marketing/blogs',
    section: 'marketing',
    anyOf: [PERMISSIONS.BLOG_WRITE, PERMISSIONS.BLOG_PUBLISH],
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
    showInAdminSidebar: true,
  },
  {
    id: 'hr-applications',
    label: 'Job Applications',
    path: '/hr/applications',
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

  // Finance
  {
    id: 'fin-dashboard',
    label: 'Finance Dashboard',
    path: '/finance',
    section: 'finance',
    anyOf: [PERMISSIONS.INVOICE_MANAGE],
    showInAdminSidebar: true,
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

  // Support
  {
    id: 'sup-dashboard',
    label: 'Support Dashboard',
    path: '/support',
    section: 'support',
    anyOf: [PERMISSIONS.TICKET_MANAGE, PERMISSIONS.INQUIRY_MANAGE],
    showInAdminSidebar: true,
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
    id: 'common-leave',
    label: 'My Leave',
    path: '/me/leave',
    section: 'common',
    anyOf: [PERMISSIONS.LEAVE_APPLY],
  },
  {
    id: 'common-requests',
    label: 'My Requests',
    path: '/me/requests',
    section: 'common',
    anyOf: [PERMISSIONS.REQUEST_CREATE],
  },
];

export function getVisibleNavItems(
  grantedPermissions: ReadonlySet<string>,
  options?: {
    isAdmin?: boolean;
    includeAdminSubItems?: boolean;
    orgRole?: OrgRole;
  }
): NavItem[] {
  const isAdmin =
    options?.isAdmin ??
    (options?.orgRole === 'admin' ||
      grantedPermissions.has('*') ||
      (grantedPermissions.has(PERMISSIONS.EMPLOYEE_MANAGE) &&
        grantedPermissions.has(PERMISSIONS.PERMISSION_MANAGE)));
  const includeAdminSubItems = options?.includeAdminSubItems ?? false;
  const seenPaths = new Set<string>();
  return NAV_ITEMS.filter((item) => {
    if (item.id === 'workspace-overview' && isAdmin) {
      return false;
    }
    if (item.id === 'team-lead-workspace' && options?.orgRole !== 'team_lead') {
      return false;
    }
    if (options?.orgRole === 'employee') {
      if (item.id === 'fin-invoices') {
        // Finance employees focus on their assigned delivery/billing handoffs & AWS bill cleaning
        return false;
      }
    }
    if (isAdmin && !includeAdminSubItems && !item.showInAdminSidebar) return false;
    if (!hasPermission(grantedPermissions, item.anyOf, 'any')) return false;
    const dedupeKey = includeAdminSubItems ? `${item.section}:${item.path}` : item.path;
    if (seenPaths.has(dedupeKey)) return false;
    seenPaths.add(dedupeKey);
    return true;
  });
}
