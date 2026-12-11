import { crmStore } from './crmStore';
import { cmsService } from './cmsService';
import {
  ADMIN_DEPARTMENT_CONFIGS,
  formatPeriodLabel,
  isDateInPeriod,
  memberBelongsToAdminDepartment,
  periodEndKey,
  resolveTargetProgress,
  targetLifecycleStatus,
  type AdminDepartmentConfig,
  type AdminTargetMetricDefinition,
} from './adminDepartments';
import { resolveOrgRole } from './rbac';
import { loadAdminSalesSnapshot, ADMIN_SALES_LINKS } from './adminList/adminSalesQueries';
import { getFollowUpDueStatus } from './formatters';
import type {
  AdminDepartmentSlug,
  DepartmentTarget,
  EmployeeTarget,
  Profile,
  TargetPeriodType,
  TargetProgressStatus,
} from '@/types/crm';
import type {
  CmsBlogPost,
  CmsCareer,
  CmsCareerApplication,
  CmsConsultation,
  CmsInquiry,
  CmsPartnerLogo,
  CmsPartnerProfile,
  CmsPartnerReview,
  CmsProductQuery,
  CmsSupportTicket,
} from '@/types/cms';

export interface AdminDepartmentKpi {
  key: string;
  label: string;
  value: string | number;
  subtext?: string;
  to?: string;
}

export interface AdminDepartmentStatusBucket {
  label: string;
  count: number;
  tone?: 'emerald' | 'amber' | 'rose' | 'blue' | 'neutral';
}

export interface AdminDepartmentTargetRow {
  metric: string;
  label: string;
  unit: AdminTargetMetricDefinition['unit'];
  targetValue: number;
  actualValue: number;
  progressPct: number;
  elapsedPct: number;
  status: TargetProgressStatus;
  hasTarget: boolean;
}

export interface AdminDepartmentEmployeeRow {
  profile: Profile;
  metricValues: Record<string, number>;
  targetValues: Record<string, number>;
  progressPct: number | null;
  status: TargetProgressStatus;
}

export interface AdminDepartmentActivityItem {
  id: string;
  title: string;
  meta: string;
  status?: string;
  date: string;
  to?: string;
}

export interface AdminDepartmentDashboardData {
  config: AdminDepartmentConfig;
  periodType: TargetPeriodType;
  periodStart: string;
  periodEnd: string;
  periodLabel: string;
  teamLead: Profile | null;
  members: Profile[];
  activeCount: number;
  kpis: AdminDepartmentKpi[];
  statusBreakdown: AdminDepartmentStatusBucket[];
  targets: AdminDepartmentTargetRow[];
  employees: AdminDepartmentEmployeeRow[];
  unassignedCounts: Record<string, number>;
  recentActivity: AdminDepartmentActivityItem[];
}

export interface AdminDepartmentLoadOptions {
  slug: AdminDepartmentSlug;
  periodType: TargetPeriodType;
  periodStart: string;
}
interface DepartmentRawData {
  profiles: Profile[];
  leads: Awaited<ReturnType<typeof crmStore.getLeads>>;
  clients: Awaited<ReturnType<typeof crmStore.getClients>>;
  deals: Awaited<ReturnType<typeof crmStore.getDeals>>;
  dailyLogs: Awaited<ReturnType<typeof crmStore.getDailyProgressLogs>>;
  handoffs: Awaited<ReturnType<typeof crmStore.getHandoffTasks>>;
  emailRequests: Awaited<ReturnType<typeof crmStore.getEmailProvisioningRequests>>;
  blogs: CmsBlogPost[];
  careers: CmsCareer[];
  applications: CmsCareerApplication[];
  partnerLogos: CmsPartnerLogo[];
  partnerReviews: CmsPartnerReview[];
  partnerProfiles: CmsPartnerProfile[];
  tickets: CmsSupportTicket[];
  inquiries: CmsInquiry[];
  consultations: CmsConsultation[];
  productQueries: CmsProductQuery[];
  departmentTargets: DepartmentTarget[];
  employeeTargets: EmployeeTarget[];
  salesTargets: Awaited<ReturnType<typeof crmStore.getSalesTargets>>;
}

function safeDate(value?: string | null): string {
  return (value || '').slice(0, 10);
}

function inPeriod(value: string | undefined | null, start: string, end: string): boolean {
  const day = safeDate(value);
  return Boolean(day) && isDateInPeriod(day, start, end);
}

function memberName(profile: Profile): string {
  return profile.full_name || profile.fullName || profile.email || 'Team Member';
}

function memberEmail(profile: Profile): string {
  return (profile.email || '').trim().toLowerCase();
}

function matchesAssignedTo(
  assignedTo: string | null | undefined,
  assignedEmail: string | null | undefined,
  profile: Profile,
): boolean {
  if (assignedTo && assignedTo === profile.id) return true;
  const email = memberEmail(profile);
  return Boolean(email) && (assignedEmail || '').trim().toLowerCase() === email;
}

function countBy<T>(items: readonly T[], keyFn: (item: T) => string): Record<string, number> {
  const result: Record<string, number> = {};
  for (const item of items) {
    const key = keyFn(item) || 'unknown';
    result[key] = (result[key] || 0) + 1;
  }
  return result;
}

function formatMetricValue(metric: AdminTargetMetricDefinition, value: number): string | number {
  if (metric.unit === 'npr') return `NPR ${Math.round(value).toLocaleString()}`;
  if (metric.unit === 'usd') return `$${Math.round(value).toLocaleString()}`;
  if (metric.unit === 'percent') return `${Math.round(value)}%`;
  return value;
}

async function loadRawData(
  slug: AdminDepartmentSlug,
  periodType: TargetPeriodType,
  periodStart: string,
): Promise<DepartmentRawData> {
  const needs = {
    sales: slug === 'sales',
    marketing: slug === 'marketing',
    hr: slug === 'hr',
    finance: slug === 'finance',
    support: slug === 'support' || slug === 'operations',
    workspace: slug === 'workspace' || slug === 'operations',
  };

  const [profiles, departmentTargets, employeeTargets, salesTargets] = await Promise.all([
    crmStore.getProfiles().catch(() => []),
    crmStore
      .listDepartmentTargets({
        department_code: slug,
        period_type: periodType,
        period_start: periodStart,
      })
      .catch(() => []),
    crmStore
      .listEmployeeTargets({
        department_code: slug,
        period_type: periodType,
        period_start: periodStart,
      })
      .catch(() => []),
    crmStore
      .getSalesTargets(Number(periodStart.slice(0, 4)), Number(periodStart.slice(5, 7)))
      .catch(() => []),
  ]);

  const [leads, clients, deals, dailyLogs, handoffs, emailRequests] = await Promise.all([
    needs.sales ? crmStore.getLeads().catch(() => []) : Promise.resolve([]),
    needs.sales ? crmStore.getClients().catch(() => []) : Promise.resolve([]),
    needs.sales ? crmStore.getDeals().catch(() => []) : Promise.resolve([]),
    needs.workspace || needs.sales
      ? crmStore.getDailyProgressLogs().catch(() => [])
      : Promise.resolve([]),
    needs.finance || needs.workspace || needs.support
      ? crmStore.getHandoffTasks().catch(() => [])
      : Promise.resolve([]),
    needs.hr ? crmStore.getEmailProvisioningRequests().catch(() => []) : Promise.resolve([]),
  ]);

  const [blogs, careers, applications, partnerLogos, partnerReviews, partnerProfiles] =
    await Promise.all([
      needs.marketing ? cmsService.listBlogs().catch(() => []) : Promise.resolve([]),
      needs.marketing ? cmsService.listCareers().catch(() => []) : Promise.resolve([]),
      needs.marketing || needs.hr
        ? cmsService.listCareerApplications().catch(() => [])
        : Promise.resolve([]),
      needs.marketing ? cmsService.listPartnerLogos().catch(() => []) : Promise.resolve([]),
      needs.marketing ? cmsService.listPartnerReviews().catch(() => []) : Promise.resolve([]),
      needs.sales || needs.finance || needs.workspace
        ? cmsService.listPartnerProfiles().catch(() => [])
        : Promise.resolve([]),
    ]);

  const [tickets, inquiries, consultations, productQueries] = await Promise.all([
    needs.support ? cmsService.listSupportTickets().catch(() => []) : Promise.resolve([]),
    needs.support ? cmsService.listInquiries().catch(() => []) : Promise.resolve([]),
    needs.support ? cmsService.listConsultations().catch(() => []) : Promise.resolve([]),
    needs.support ? cmsService.listProductQueries().catch(() => []) : Promise.resolve([]),
  ]);

  return {
    profiles,
    leads,
    clients,
    deals,
    dailyLogs,
    handoffs,
    emailRequests,
    blogs,
    careers,
    applications,
    partnerLogos,
    partnerReviews,
    partnerProfiles,
    tickets,
    inquiries,
    consultations,
    productQueries,
    departmentTargets,
    employeeTargets,
    salesTargets,
  };
}

interface DepartmentComputation {
  kpis: AdminDepartmentKpi[];
  statusBreakdown: AdminDepartmentStatusBucket[];
  metricValues: Record<string, number>;
  employeeMetricValues: Map<string, Record<string, number>>;
  unassignedCounts: Record<string, number>;
  recentActivity: AdminDepartmentActivityItem[];
}

function emptyComputation(): DepartmentComputation {
  return {
    kpis: [],
    statusBreakdown: [],
    metricValues: {},
    employeeMetricValues: new Map(),
    unassignedCounts: {},
    recentActivity: [],
  };
}

function recentItems<T>(
  items: readonly T[],
  dateOf: (item: T) => string | undefined,
  limit = 8,
): T[] {
  return [...items]
    .sort((a, b) => safeDate(dateOf(b)).localeCompare(safeDate(dateOf(a))))
    .slice(0, limit);
}

function computeSales(raw: DepartmentRawData, start: string, end: string): DepartmentComputation {
  const result = emptyComputation();
  const leads = raw.leads.filter((l) => !l.is_deleted);
  const clients = raw.clients.filter((c) => !c.is_deleted);
  const deals = raw.deals.filter((d) => !d.is_deleted);
  const wonDeals = deals.filter((d) => d.stage === 'won');
  const wonRevenue = wonDeals
    .filter((d) => inPeriod(d.closed_at || d.updated_at, start, end))
    .reduce((sum, d) => sum + (d.deal_value_npr || d.deal_value || 0), 0);
  const pipelineValue = deals
    .filter((d) => d.stage !== 'won' && d.stage !== 'lost')
    .reduce((sum, d) => sum + (d.deal_value_npr || d.deal_value || 0), 0);
  const periodLeads = leads.filter((l) => inPeriod(l.created_at, start, end));
  const convertedLeads = leads.filter((l) => l.status === 'converted' && inPeriod(l.converted_at || l.updated_at, start, end));

  result.kpis = [
    { key: 'won_revenue', label: 'Won Revenue', value: `NPR ${Math.round(wonRevenue).toLocaleString()}`, subtext: `${wonDeals.length} won deals`, to: '/dashboard' },
    { key: 'pipeline', label: 'Pipeline Value', value: `NPR ${Math.round(pipelineValue).toLocaleString()}`, subtext: `${deals.length - wonDeals.length} active deals`, to: '/dashboard' },
    { key: 'clients', label: 'Clients Onboarded', value: clients.filter((c) => inPeriod(c.created_at, start, end)).length, subtext: `${clients.length} total clients`, to: '/clients' },
    { key: 'leads', label: 'Leads', value: periodLeads.length, subtext: `${convertedLeads.length} converted`, to: '/leads/pipeline' },
  ];

  result.statusBreakdown = [
    { label: 'New', count: deals.filter((d) => d.stage === 'new').length, tone: 'neutral' },
    { label: 'Contacted', count: deals.filter((d) => d.stage === 'contacted').length, tone: 'blue' },
    { label: 'Quoted', count: deals.filter((d) => d.stage === 'quoted').length, tone: 'blue' },
    { label: 'Negotiation', count: deals.filter((d) => d.stage === 'negotiation').length, tone: 'amber' },
    { label: 'Won', count: wonDeals.length, tone: 'emerald' },
    { label: 'Lost', count: deals.filter((d) => d.stage === 'lost').length, tone: 'rose' },
  ];

  result.metricValues = {
    revenue_npr: wonRevenue,
    clients_onboarded: clients.filter((c) => inPeriod(c.created_at, start, end)).length,
    deals_won: wonDeals.filter((d) => inPeriod(d.closed_at || d.updated_at, start, end)).length,
    daily_calls: raw.dailyLogs.reduce((sum, l) => sum + (l.callsCount ?? l.calls_count ?? 0), 0),
    daily_meetings: raw.dailyLogs.reduce((sum, l) => sum + (l.meetingsCount ?? l.meetings_count ?? 0), 0),
  };

  for (const member of raw.profiles) {
    const memberDeals = deals.filter((d) => d.owner_id === member.id);
    const memberWon = memberDeals.filter((d) => d.stage === 'won');
    const memberLogs = raw.dailyLogs.filter((l) => (l.userId || l.user_id) === member.id);
    result.employeeMetricValues.set(member.id, {
      revenue_npr: memberWon
        .filter((d) => inPeriod(d.closed_at || d.updated_at, start, end))
        .reduce((sum, d) => sum + (d.deal_value_npr || d.deal_value || 0), 0),
      clients_onboarded: clients.filter(
        (c) => c.owner_id === member.id && inPeriod(c.created_at, start, end),
      ).length,
      deals_won: memberWon.filter((d) => inPeriod(d.closed_at || d.updated_at, start, end)).length,
      daily_calls: memberLogs.reduce((sum, l) => sum + (l.callsCount ?? l.calls_count ?? 0), 0),
      daily_meetings: memberLogs.reduce(
        (sum, l) => sum + (l.meetingsCount ?? l.meetings_count ?? 0),
        0,
      ),
    });
  }

  result.unassignedCounts = {
    leads: leads.filter((l) => !l.owner_id).length,
    deals: deals.filter((d) => !d.owner_id).length,
  };

  result.recentActivity = recentItems(
    deals,
    (d) => d.created_at,
  ).map((deal) => ({
    id: deal.id,
    title: deal.title,
    meta: `${deal.stage} · NPR ${Math.round(deal.deal_value_npr || deal.deal_value || 0).toLocaleString()}`,
    status: deal.stage,
    date: safeDate(deal.created_at),
    to: '/clients',
  }));
  return result;
}

function computeMarketing(raw: DepartmentRawData, start: string, end: string): DepartmentComputation {
  const result = emptyComputation();
  const blogs = raw.blogs;
  const careers = raw.careers;
  const reviews = raw.partnerReviews;
  const published = blogs.filter((b) => b.status === 'published');
  const pending = blogs.filter((b) => b.status === 'awaiting_approval');

  result.kpis = [
    { key: 'blogs', label: 'Published Blogs', value: published.length, subtext: `${blogs.length} total posts`, to: '/marketing/blogs' },
    { key: 'review', label: 'Pending Review', value: pending.length, subtext: `${blogs.filter((b) => b.status === 'draft').length} drafts`, to: '/marketing/blogs' },
    { key: 'careers', label: 'Active Careers', value: careers.filter((c) => c.is_active).length, subtext: `${careers.length} total listings`, to: '/marketing/careers' },
    { key: 'partners', label: 'Partner Logos', value: raw.partnerLogos.length, subtext: `${reviews.length} reviews`, to: '/marketing/partners' },
  ];

  result.statusBreakdown = [
    { label: 'Published', count: published.length, tone: 'emerald' },
    { label: 'Awaiting Approval', count: pending.length, tone: 'amber' },
    { label: 'Draft', count: blogs.filter((b) => b.status === 'draft').length, tone: 'neutral' },
  ];

  result.metricValues = {
    blogs_published: blogs.filter(
      (b) => b.status === 'published' && inPeriod(b.updated_at || b.created_at, start, end),
    ).length,
    careers_published: careers.filter((c) => inPeriod(c.created_at, start, end)).length,
    reviews_published: reviews.filter((r) => inPeriod(r.created_at, start, end)).length,
  };

  for (const member of raw.profiles) {
    const email = memberEmail(member);
    const nameKey = memberName(member).trim().toLowerCase();
    const authored = blogs.filter(
      (b) =>
        b.author_id === member.id ||
        (b.author_email || '').toLowerCase() === email ||
        (b.author_name || '').trim().toLowerCase() === nameKey,
    );
    result.employeeMetricValues.set(member.id, {
      blogs_published: authored.filter(
        (b) => b.status === 'published' && inPeriod(b.updated_at || b.created_at, start, end),
      ).length,
      careers_published: 0,
      reviews_published: 0,
    });
  }

  result.unassignedCounts = {
    blogs: blogs.filter((b) => !b.author_id && !b.author_email).length,
  };

  result.recentActivity = recentItems(blogs, (b) => b.updated_at || b.created_at).map((blog) => ({
    id: blog.id,
    title: blog.title,
    meta: `${blog.status} · ${blog.author_name || 'Unassigned'}`,
    status: blog.status,
    date: safeDate(blog.updated_at || blog.created_at),
    to: `/marketing/blogs/${blog.id}`,
  }));
  return result;
}

function computeHr(raw: DepartmentRawData, start: string, end: string): DepartmentComputation {
  const result = emptyComputation();
  const apps = raw.applications;
  const newApps = apps.filter((a) => !a.status || a.status === 'New');
  const shortlisted = apps.filter((a) => a.status === 'Shortlisted' || a.status === 'Interview');
  const offered = apps.filter((a) => a.status === 'Offered');
  const pendingLeaves = raw.emailRequests.length;
  const emailPending = raw.emailRequests.filter((r) => r.status === 'pending').length;

  result.kpis = [
    { key: 'applications', label: 'Job Applications', value: apps.length, subtext: `${newApps.length} unreviewed`, to: '/hr/applications' },
    { key: 'pipeline', label: 'Shortlisted / Interview', value: shortlisted.length, subtext: `${offered.length} offered`, to: '/hr/applications' },
    { key: 'leaves', label: 'Leave Queue', value: pendingLeaves, subtext: 'Review required', to: '/hr/leave' },
    { key: 'emails', label: 'Email Requests', value: emailPending, subtext: `${raw.emailRequests.length} total`, to: '/hr/employees' },
  ];

  const byStatus = countBy(apps, (a) => a.status || 'New');
  result.statusBreakdown = Object.entries(byStatus).map(([label, count]) => ({
    label,
    count,
    tone:
      label === 'Offered'
        ? 'emerald'
        : label === 'Rejected'
          ? 'rose'
          : label === 'New'
            ? 'blue'
            : 'amber',
  }));

  result.metricValues = {
    applications_processed: apps.filter(
      (a) => a.status && a.status !== 'New' && inPeriod(a.created_at, start, end),
    ).length,
    hires_completed: offered.filter((a) => inPeriod(a.created_at, start, end)).length,
    leaves_reviewed: 0,
  };

  for (const member of raw.profiles) {
    const assigned = apps.filter(
      (a) => matchesAssignedTo(a.assigned_to, a.assigned_email, member),
    );
    result.employeeMetricValues.set(member.id, {
      applications_processed: assigned.filter(
        (a) => a.status && a.status !== 'New' && inPeriod(a.created_at, start, end),
      ).length,
      hires_completed: assigned.filter(
        (a) => a.status === 'Offered' && inPeriod(a.created_at, start, end),
      ).length,
      leaves_reviewed: 0,
    });
  }

  result.unassignedCounts = {
    applications: apps.filter((a) => !a.assigned_to && !a.assigned_email).length,
  };

  result.recentActivity = recentItems(apps, (a) => a.created_at).map((app) => ({
    id: app.id,
    title: app.full_name,
    meta: `${app.careers?.title || 'Open Role'} · ${app.status || 'New'}`,
    status: app.status || 'New',
    date: safeDate(app.created_at),
    to: '/hr/applications',
  }));
  return result;
}

function computeFinance(raw: DepartmentRawData, start: string, end: string): DepartmentComputation {
  const result = emptyComputation();
  const bills = raw.partnerProfiles.flatMap((p) => p.partner_billing || []);
  const contracts = raw.partnerProfiles.flatMap((p) => p.partner_contracts || []);
  const accounts = raw.handoffs.filter((h) => h.department === 'accounts');
  const paidBills = bills.filter((b) => b.payment_status === 'paid');
  const unpaidBills = bills.filter((b) => b.payment_status !== 'paid');
  const totalBilled = bills.reduce((sum, b) => sum + (Number(b.total) || 0), 0);
  const collected = paidBills.reduce((sum, b) => sum + (Number(b.total) || 0), 0);

  result.kpis = [
    { key: 'billed', label: 'Total Billed', value: `NPR ${Math.round(totalBilled).toLocaleString()}`, subtext: `${bills.length} invoices`, to: '/finance/billing' },
    { key: 'collected', label: 'Collected', value: `NPR ${Math.round(collected).toLocaleString()}`, subtext: `${paidBills.length} paid`, to: '/finance/billing' },
    { key: 'unpaid', label: 'Unpaid / Overdue', value: unpaidBills.length, subtext: `${bills.filter((b) => b.payment_status === 'overdue').length} overdue`, to: '/finance/billing' },
    { key: 'handoffs', label: 'Accounts Handoffs', value: accounts.filter((h) => h.status !== 'completed').length, subtext: `${accounts.length} total`, to: '/handoff?tab=accounts' },
    { key: 'contracts', label: 'Active Contracts', value: contracts.filter((c) => c.status === 'active').length, subtext: `${contracts.length} total`, to: '/finance/billing' },
  ];

  result.statusBreakdown = [
    { label: 'Paid', count: paidBills.length, tone: 'emerald' },
    { label: 'Pending', count: bills.filter((b) => b.payment_status === 'pending').length, tone: 'amber' },
    { label: 'Overdue', count: bills.filter((b) => b.payment_status === 'overdue').length, tone: 'rose' },
  ];

  result.metricValues = {
    invoices_paid: paidBills.filter((b) => inPeriod(b.created_at, start, end)).length,
    billed_amount_usd: bills
      .filter((b) => inPeriod(b.created_at, start, end))
      .reduce((sum, b) => sum + (Number(b.total) || 0), 0),
    accounts_handoffs_completed: accounts.filter(
      (h) => h.status === 'completed' && inPeriod(h.completed_at || h.updated_at, start, end),
    ).length,
  };

  for (const member of raw.profiles) {
    const memberHandoffs = accounts.filter((h) => h.assigned_to === member.id);
    result.employeeMetricValues.set(member.id, {
      invoices_paid: 0,
      billed_amount_usd: 0,
      accounts_handoffs_completed: memberHandoffs.filter(
        (h) => h.status === 'completed' && inPeriod(h.completed_at || h.updated_at, start, end),
      ).length,
    });
  }

  result.unassignedCounts = {
    accounts_handoffs: accounts.filter((h) => !h.assigned_to).length,
    bills: bills.filter((b) => !b.partner_id).length,
  };

  result.recentActivity = recentItems(accounts, (h) => h.updated_at || h.created_at).map((h) => ({
    id: h.id,
    title: h.title,
    meta: `${h.company_name} · ${h.status}`,
    status: h.status,
    date: safeDate(h.updated_at || h.created_at),
    to: '/handoff?tab=accounts',
  }));
  return result;
}

function computeSupport(raw: DepartmentRawData, start: string, end: string): DepartmentComputation {
  const result = emptyComputation();
  const tickets = raw.tickets;
  const inquiries = raw.inquiries;
  const consultations = raw.consultations;
  const queries = raw.productQueries;
  const resolved = tickets.filter((t) => t.status === 'resolved' || t.status === 'closed');

  result.kpis = [
    { key: 'tickets', label: 'Open Tickets', value: tickets.filter((t) => t.status === 'open' || t.status === 'in_progress').length, subtext: `${tickets.length} total`, to: '/support/tickets' },
    { key: 'escalated', label: 'Escalated', value: tickets.filter((t) => t.status === 'escalated').length, subtext: `${tickets.filter((t) => t.priority === 'urgent').length} urgent`, to: '/support/tickets' },
    { key: 'inquiries', label: 'Website Inquiries', value: inquiries.filter((i) => i.status === 'new' || i.status === 'assigned').length, subtext: `${inquiries.length} total`, to: '/support/inquiries' },
    { key: 'consultations', label: 'Consultations', value: consultations.length, subtext: `${consultations.filter((c) => c.status === 'completed').length} completed`, to: '/support/consultations' },
    { key: 'queries', label: 'Product Queries', value: queries.filter((q) => q.status === 'new').length, subtext: `${queries.length} total`, to: '/support/product-queries' },
  ];

  const ticketStatuses = countBy(tickets, (t) => t.status);
  result.statusBreakdown = Object.entries(ticketStatuses).map(([label, count]) => ({
    label: label.replace(/_/g, ' '),
    count,
    tone:
      label === 'resolved' || label === 'closed'
        ? 'emerald'
        : label === 'escalated'
          ? 'rose'
          : label === 'waiting_for_partner'
            ? 'amber'
            : 'blue',
  }));

  result.metricValues = {
    tickets_resolved: resolved.filter((t) => inPeriod(t.resolved_at || t.last_message_at, start, end)).length,
    inquiries_resolved: inquiries.filter(
      (i) => i.status === 'resolved' && inPeriod(i.created_at, start, end),
    ).length,
    consultations_completed: consultations.filter(
      (c) => c.status === 'completed' && inPeriod(c.created_at, start, end),
    ).length,
  };

  for (const member of raw.profiles) {
    result.employeeMetricValues.set(member.id, {
      tickets_resolved: resolved.filter(
        (t) =>
          matchesAssignedTo(t.assigned_to, t.assigned_admin_email, member) &&
          inPeriod(t.resolved_at || t.last_message_at, start, end),
      ).length,
      inquiries_resolved: inquiries.filter(
        (i) =>
          i.status === 'resolved' &&
          matchesAssignedTo(i.assigned_to, i.assigned_email, member) &&
          inPeriod(i.created_at, start, end),
      ).length,
      consultations_completed: consultations.filter(
        (c) =>
          c.status === 'completed' &&
          matchesAssignedTo(c.assigned_to, c.assigned_email, member) &&
          inPeriod(c.created_at, start, end),
      ).length,
    });
  }

  result.unassignedCounts = {
    tickets: tickets.filter((t) => !t.assigned_to && !t.assigned_admin_email).length,
    inquiries: inquiries.filter((i) => !i.assigned_to && !i.assigned_email).length,
    consultations: consultations.filter((c) => !c.assigned_to && !c.assigned_email).length,
    product_queries: queries.filter((q) => !q.assigned_to && !q.assigned_email).length,
  };

  result.recentActivity = recentItems(tickets, (t) => t.last_message_at || t.created_at).map(
    (ticket) => ({
      id: ticket.id,
      title: `${ticket.ticket_number} · ${ticket.subject}`,
      meta: `${ticket.status.replace(/_/g, ' ')} · ${ticket.priority}`,
      status: ticket.status,
      date: safeDate(ticket.last_message_at || ticket.created_at),
      to: `/support/tickets/${ticket.id}`,
    }),
  );
  return result;
}

function computeOperations(
  raw: DepartmentRawData,
  start: string,
  end: string,
): DepartmentComputation {
  const result = emptyComputation();
  const ops = raw.handoffs.filter((h) => h.department === 'ops');
  const completed = ops.filter((h) => h.status === 'completed');
  const partners = raw.partnerProfiles;

  result.kpis = [
    { key: 'ops', label: 'Delivery Handoffs', value: ops.filter((h) => h.status !== 'completed').length, subtext: `${ops.length} total`, to: '/handoff?tab=ops' },
    { key: 'completed', label: 'Completed', value: completed.length, subtext: 'Closed delivery items', to: '/handoff?tab=ops' },
    { key: 'blocked', label: 'Blocked / Pending', value: ops.filter((h) => h.status === 'blocked' || h.status === 'pending').length, subtext: 'Needs action', to: '/handoff?tab=ops' },
    { key: 'partners', label: 'Partner Profiles', value: partners.length, subtext: `${partners.filter((p) => p.onboarding_status === 'approved').length} approved`, to: '/sales/partner-onboarding' },
  ];

  result.statusBreakdown = [
    { label: 'Pending', count: ops.filter((h) => h.status === 'pending').length, tone: 'amber' },
    { label: 'In Progress', count: ops.filter((h) => h.status === 'in_progress').length, tone: 'blue' },
    { label: 'Completed', count: completed.length, tone: 'emerald' },
    { label: 'Blocked', count: ops.filter((h) => h.status === 'blocked').length, tone: 'rose' },
  ];

  result.metricValues = {
    ops_handoffs_completed: completed.filter((h) =>
      inPeriod(h.completed_at || h.updated_at, start, end),
    ).length,
    partners_onboarded: partners.filter(
      (p) => p.onboarding_status === 'approved' && inPeriod(p.onboarding_approved_at || p.created_at, start, end),
    ).length,
  };

  for (const member of raw.profiles) {
    const memberOps = ops.filter((h) => h.assigned_to === member.id);
    result.employeeMetricValues.set(member.id, {
      ops_handoffs_completed: memberOps.filter(
        (h) => h.status === 'completed' && inPeriod(h.completed_at || h.updated_at, start, end),
      ).length,
      partners_onboarded: 0,
    });
  }

  result.unassignedCounts = {
    ops_handoffs: ops.filter((h) => !h.assigned_to).length,
  };

  result.recentActivity = recentItems(ops, (h) => h.updated_at || h.created_at).map((h) => ({
    id: h.id,
    title: h.title,
    meta: `${h.company_name} · ${h.status}`,
    status: h.status,
    date: safeDate(h.updated_at || h.created_at),
    to: '/handoff?tab=ops',
  }));
  return result;
}

function computeWorkspace(
  raw: DepartmentRawData,
  start: string,
  end: string,
): DepartmentComputation {
  const result = emptyComputation();
  const logs = raw.dailyLogs.filter((l) => inPeriod(l.logDate || l.log_date, start, end));

  result.kpis = [
    { key: 'logs', label: 'Daily Check-ins', value: logs.length, subtext: `${raw.profiles.length} employees`, to: '/daily-progress' },
    { key: 'emails', label: 'Email Requests', value: raw.emailRequests.filter((r) => r.status === 'pending').length, subtext: 'Pending provisioning', to: '/admin/team' },
    { key: 'handoffs', label: 'Open Handoffs', value: raw.handoffs.filter((h) => h.status !== 'completed').length, subtext: `${raw.handoffs.length} total`, to: '/handoff' },
    { key: 'partners', label: 'Partner Profiles', value: raw.partnerProfiles.length, subtext: 'Onboarding & billing', to: '/sales/partner-onboarding' },
  ];

  const byDept = countBy(raw.profiles, (p) => p.department_code || p.role || 'sales');
  result.statusBreakdown = Object.entries(byDept).map(([label, count]) => ({
    label,
    count,
    tone: 'blue',
  }));

  result.metricValues = {
    daily_checkins_submitted: logs.length,
    internal_requests_resolved: 0,
  };

  for (const member of raw.profiles) {
    const memberLogs = logs.filter((l) => (l.userId || l.user_id) === member.id);
    result.employeeMetricValues.set(member.id, {
      daily_checkins_submitted: memberLogs.length,
      internal_requests_resolved: 0,
    });
  }

  result.recentActivity = recentItems(logs, (l) => l.logDate || l.log_date).map((log) => ({
    id: log.id,
    title: memberName(
      raw.profiles.find((p) => p.id === (log.userId || log.user_id)) ||
        ({ id: '', full_name: 'Team Member', email: '', role: 'sales', status: 'active', created_at: '', updated_at: '' } as Profile),
    ),
    meta: `${log.callsCount ?? log.calls_count ?? 0} calls · ${log.meetingsCount ?? log.meetings_count ?? 0} meetings`,
    date: safeDate(log.logDate || log.log_date),
    to: '/daily-progress',
  }));
  return result;
}

function computeDepartment(
  slug: AdminDepartmentSlug,
  raw: DepartmentRawData,
  start: string,
  end: string,
): DepartmentComputation {
  switch (slug) {
    case 'sales':
      return computeSales(raw, start, end);
    case 'marketing':
      return computeMarketing(raw, start, end);
    case 'hr':
      return computeHr(raw, start, end);
    case 'finance':
      return computeFinance(raw, start, end);
    case 'support':
      return computeSupport(raw, start, end);
    case 'operations':
      return computeOperations(raw, start, end);
    case 'workspace':
      return computeWorkspace(raw, start, end);
    default:
      return emptyComputation();
  }
}

function buildTargetRows(
  config: AdminDepartmentConfig,
  computation: DepartmentComputation,
  raw: DepartmentRawData,
  periodType: TargetPeriodType,
  periodStart: string,
): AdminDepartmentTargetRow[] {
  return config.targetMetrics.map((metric) => {
    const target = raw.departmentTargets.find(
      (row) => row.metric === metric.key && targetLifecycleStatus(row.status) === 'active',
    );
    const actualValue = computation.metricValues[metric.key] ?? 0;
    const targetValue = target?.target_value ?? 0;
    const progress = resolveTargetProgress(actualValue, targetValue, periodType, periodStart);
    return {
      metric: metric.key,
      label: metric.label,
      unit: metric.unit,
      targetValue,
      actualValue,
      progressPct: progress.progressPct,
      elapsedPct: progress.elapsedPct,
      status: target ? progress.status : 'not_set',
      hasTarget: Boolean(target),
    };
  });
}

function buildEmployeeRows(
  config: AdminDepartmentConfig,
  members: Profile[],
  computation: DepartmentComputation,
  raw: DepartmentRawData,
  periodType: TargetPeriodType,
  periodStart: string,
): AdminDepartmentEmployeeRow[] {
  return members.map((member) => {
    const metricValues = computation.employeeMetricValues.get(member.id) ?? {};
    const memberTargets = raw.employeeTargets.filter((row) => row.user_id === member.id);
    const targetValues: Record<string, number> = {};
    for (const target of memberTargets) {
      if (targetLifecycleStatus(target.status) === 'active') {
        targetValues[target.metric] = target.target_value;
      }
    }

    // Sales legacy targets stay visible even when no EmployeeTarget row exists.
    if (config.slug === 'sales') {
      const legacy = raw.salesTargets.find(
        (row) =>
          row.user_id === member.id &&
          row.period_month.startsWith(periodStart.slice(0, 7)),
      );
      if (legacy) {
        targetValues.revenue_npr = targetValues.revenue_npr ?? legacy.revenue_target_npr ?? 0;
        targetValues.clients_onboarded =
          targetValues.clients_onboarded ?? legacy.clients_target ?? legacy.deals_won_target ?? 0;
        targetValues.deals_won = targetValues.deals_won ?? legacy.deals_won_target ?? 0;
      }
    }

    const ratios = Object.entries(targetValues)
      .filter(([, value]) => value > 0)
      .map(([metric, value]) => (metricValues[metric] ?? 0) / value);
    const averageRatio = ratios.length
      ? ratios.reduce((sum, ratio) => sum + ratio, 0) / ratios.length
      : 0;
    const progress = resolveTargetProgress(
      averageRatio * 100,
      100,
      periodType,
      periodStart,
    );

    return {
      profile: member,
      metricValues,
      targetValues,
      progressPct: ratios.length ? Math.round(averageRatio * 100) : null,
      status: ratios.length ? progress.status : 'not_set',
    };
  });
}

export async function loadAdminDepartmentDashboard(
  options: AdminDepartmentLoadOptions,
): Promise<AdminDepartmentDashboardData> {
  const config = ADMIN_DEPARTMENT_CONFIGS[options.slug];
  const periodStart = options.periodStart;
  const periodEnd = periodEndKey(options.periodType, periodStart);
  const raw = await loadRawData(options.slug, options.periodType, periodStart);
  const computation = computeDepartment(options.slug, raw, periodStart, periodEnd);
  const members = raw.profiles.filter((profile) =>
    memberBelongsToAdminDepartment(profile, options.slug),
  );
  const activeMembers = members.filter((profile) => profile.status === 'active');
  const teamLead =
    activeMembers.find((profile) => resolveOrgRole(profile) === 'team_lead') ?? null;

  let kpis = computation.kpis;
  if (options.slug === 'sales') {
    // Use the exact same snapshot as /admin/sales/{leads,clients,follow-ups}
    // so all-time counts never drift between admin pages.
    const snapshot = await loadAdminSalesSnapshot();
    kpis = [
      {
        key: 'leads',
        label: 'Leads',
        value: snapshot.totalLeads,
        subtext: `${snapshot.waitingCallLeads} waiting call · ${snapshot.convertedLeads} onboarded`,
        to: ADMIN_SALES_LINKS.leads,
      },
      {
        key: 'clients',
        label: 'Clients',
        value: snapshot.totalClients,
        subtext: `${snapshot.convertedClients} from leads`,
        to: ADMIN_SALES_LINKS.clients,
      },
      {
        key: 'conversion_rate',
        label: 'Conversion Rate',
        value: `${snapshot.conversionRatePct}%`,
        subtext: `${snapshot.convertedLeads} of ${snapshot.totalLeads} leads`,
        to: ADMIN_SALES_LINKS.leads,
      },
      {
        key: 'follow_ups',
        label: 'Open Follow-ups',
        value: snapshot.openFollowUps,
        subtext: `${snapshot.overdueFollowUps} overdue · ${snapshot.dueTodayFollowUps} today`,
        to: ADMIN_SALES_LINKS.followUps,
      },
    ];
  }

  return {
    config,
    periodType: options.periodType,
    periodStart,
    periodEnd,
    periodLabel: formatPeriodLabel(options.periodType, periodStart),
    teamLead,
    members,
    activeCount: activeMembers.length,
    kpis,
    statusBreakdown: computation.statusBreakdown,
    targets: buildTargetRows(config, computation, raw, options.periodType, periodStart),
    employees: buildEmployeeRows(
      config,
      activeMembers,
      computation,
      raw,
      options.periodType,
      periodStart,
    ),
    unassignedCounts: computation.unassignedCounts,
    recentActivity: computation.recentActivity,
  };
}

export { formatMetricValue };
