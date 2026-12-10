import type { AdminModuleId } from '@/lib/adminList/types';

export interface AdminRouteDefinition {
  id: AdminModuleId;
  path: string;
  title: string;
  department: 'sales' | 'support' | 'marketing' | 'hr' | 'finance' | 'workspace';
}

export const ADMIN_MODULE_ROUTES: readonly AdminRouteDefinition[] = [
  { id: 'sales-leads', path: '/admin/sales/leads', title: 'All Sales Leads', department: 'sales' },
  { id: 'sales-clients', path: '/admin/sales/clients', title: 'All Sales Clients', department: 'sales' },
  { id: 'sales-follow-ups', path: '/admin/sales/follow-ups', title: 'All Sales Follow-ups', department: 'sales' },
  { id: 'sales-deals', path: '/admin/sales/deals', title: 'All Sales Deals', department: 'sales' },
  { id: 'sales-partners', path: '/admin/sales/partners', title: 'Partners & Bills', department: 'sales' },
  { id: 'sales-inquiries', path: '/admin/sales/inquiries', title: 'Sales Inquiries', department: 'sales' },
  { id: 'support-tickets', path: '/admin/support/tickets', title: 'All Support Tickets', department: 'support' },
  { id: 'support-inquiries', path: '/admin/support/inquiries', title: 'All Inquiries', department: 'support' },
  { id: 'support-consultations', path: '/admin/support/consultations', title: 'Consultations & Product Queries', department: 'support' },
  { id: 'support-ops-handoffs', path: '/admin/support/ops-handoffs', title: 'Operations Handoffs', department: 'support' },
  { id: 'marketing-blogs', path: '/admin/marketing/blogs', title: 'All Blogs', department: 'marketing' },
  { id: 'marketing-careers', path: '/admin/marketing/careers', title: 'All Careers', department: 'marketing' },
  { id: 'marketing-partner-listings', path: '/admin/marketing/partner-listings', title: 'Partner Listings & Reviews', department: 'marketing' },
  { id: 'hr-applications', path: '/admin/hr/applications', title: 'All Job Applications', department: 'hr' },
  { id: 'hr-leave-requests', path: '/admin/hr/leave-requests', title: 'All Leave Requests', department: 'hr' },
  { id: 'hr-email-requests', path: '/admin/hr/email-requests', title: 'Email Provisioning Requests', department: 'hr' },
  { id: 'hr-employees', path: '/admin/hr/employees', title: 'All Employees', department: 'hr' },
  { id: 'finance-billing', path: '/admin/finance/billing', title: 'All Partner Bills', department: 'finance' },
  { id: 'finance-accounts-handoffs', path: '/admin/finance/accounts-handoffs', title: 'Accounts Handoffs', department: 'finance' },
  { id: 'workspace-daily-logs', path: '/admin/workspace/daily-logs', title: 'All Daily Logs', department: 'workspace' },
  { id: 'workspace-leave', path: '/admin/workspace/leave', title: 'All Leave Requests', department: 'workspace' },
  { id: 'workspace-requests', path: '/admin/workspace/requests', title: 'All Internal Requests', department: 'workspace' },
];

export function getAdminRoute(id: AdminModuleId): AdminRouteDefinition | undefined {
  return ADMIN_MODULE_ROUTES.find((route) => route.id === id);
}