import type {
  AdminDomainActivityItem,
  AdminDomainSummarySectionProps,
} from '@/components/admin/AdminDomainSummarySection';
import {
  activityDateOf,
  buildEmployeeRow,
  departmentDisplayName,
  departmentOf,
  formatDate,
  groupMembers,
  profileEmail,
  profileName,
  profileNameKey,
  recent,
  toneForStatus,
  workspaceSummaryFor,
  type AdminOverviewSummaryInput,
} from './adminOverviewSummaryShared';
import { formatCurrency } from './formatters';
import { CurrencyCode } from '@/types/crm';

type EmployeeRow = ReturnType<typeof buildEmployeeRow>;
type DepartmentKey = Exclude<ReturnType<typeof departmentOf>, 'admin'>;

function departmentEmployeeMetrics(
  input: AdminOverviewSummaryInput,
  department: DepartmentKey,
): Map<string, string> {
  const result = new Map<string, string>();
  for (const member of groupMembers(input.profiles, department)) {
    const email = profileEmail(member);
    const nameKey = profileNameKey(member);
    const workspace = workspaceSummaryFor(input, member);

    if (department === 'sales') {
      const leads = input.leads.filter((lead) => lead.owner_id === member.id).length;
      const clients = input.clients.filter((client) => client.owner_id === member.id).length;
      const deals = input.deals.filter((deal) => deal.owner_id === member.id);
      const won = deals
        .filter((deal) => deal.stage === 'won')
        .reduce((sum, deal) => sum + (deal.deal_value_npr || deal.deal_value || 0), 0);
      const inquiries = input.inquiries.filter(
        (inquiry) =>
          inquiry.assigned_to === member.id ||
          (inquiry.assigned_email || '').toLowerCase() === email,
      ).length;
      result.set(
        member.id,
        `${leads} leads · ${clients} clients · ${deals.length} deals (${formatCurrency(
          won,
          CurrencyCode.NPR,
        )} won) · ${inquiries} inquiries · ${workspace}`,
      );
    } else if (department === 'marketing') {
      const blogs = input.blogs.filter(
        (blog) =>
          blog.author_id === member.id ||
          (blog.author_email || '').toLowerCase() === email ||
          (blog.author_name || '').trim().toLowerCase() === nameKey,
      ).length;
      result.set(member.id, `${blogs} authored blogs · ${workspace}`);
    } else if (department === 'hr') {
      const applications = input.applications.filter(
        (app) =>
          app.assigned_to === member.id || (app.assigned_email || '').toLowerCase() === email,
      ).length;
      const pendingLeaves = input.leaves.filter((leave) => leave.status === 'pending').length;
      result.set(
        member.id,
        `${applications} assigned applications · ${pendingLeaves} pending leaves company-wide · ${workspace}`,
      );
    } else if (department === 'finance') {
      const handoffs = input.handoffs.filter(
        (handoff) => handoff.department === 'accounts' && handoff.assigned_to === member.id,
      ).length;
      const bills = input.partnerProfiles.flatMap((partner) => partner.partner_billing || []);
      result.set(
        member.id,
        `${handoffs} billing handoffs · ${bills.length} partner bills · ${workspace}`,
      );
    } else {
      const tickets = input.tickets.filter(
        (ticket) =>
          ticket.assigned_to === member.id ||
          (ticket.assigned_admin_email || '').toLowerCase() === email,
      ).length;
      const inquiries = input.inquiries.filter(
        (inquiry) =>
          inquiry.assigned_to === member.id ||
          (inquiry.assigned_email || '').toLowerCase() === email,
      ).length;
      const opsHandoffs = input.handoffs.filter(
        (handoff) => handoff.department === 'ops' && handoff.assigned_to === member.id,
      ).length;
      result.set(
        member.id,
        `${tickets} tickets · ${inquiries} inquiries · ${opsHandoffs} ops handoffs · ${workspace}`,
      );
    }
  }
  return result;
}

function leadName(rows: EmployeeRow[]): string | null {
  return rows.find((row) => row.orgRole === 'team_lead')?.name ?? null;
}

function attendance(rows: EmployeeRow[]) {
  const activeCount = rows.filter((row) => row.isActive).length;
  return {
    headcount: rows.length,
    activeCount,
    inactiveCount: rows.length - activeCount,
    progressPct: rows.length ? (activeCount / rows.length) * 100 : 0,
    progressDetail: `${activeCount} of ${rows.length} employees active`,
  };
}

function employeeRowsFor(
  input: AdminOverviewSummaryInput,
  department: DepartmentKey,
): EmployeeRow[] {
  const metrics = departmentEmployeeMetrics(input, department);
  return groupMembers(input.profiles, department).map((member) =>
    buildEmployeeRow(member, metrics.get(member.id) || ''),
  );
}

export function buildSalesSection(
  input: AdminOverviewSummaryInput,
): AdminDomainSummarySectionProps {
  const employees = employeeRowsFor(input, 'sales');
  const wonValue = input.deals
    .filter((deal) => deal.stage === 'won')
    .reduce((sum, deal) => sum + (deal.deal_value_npr || deal.deal_value || 0), 0);
  const partnerBills = input.partnerProfiles.flatMap((partner) => partner.partner_billing || []);
  return {
    id: 'admin-summary-sales',
    title: 'Sales',
    subtitle: 'Leads, clients, closed deals, partner onboarding, and rep activity.',
    dashboardPath: '/dashboard',
    dashboardLabel: 'Sales Dashboard',
    employeeDrilldownPath: '/admin/team?department=sales',
    teamLeadName: leadName(employees),
    ...attendance(employees),
    progressLabel: 'Active Workforce',
    highlights: [
      {
        label: 'Leads',
        value: input.leads.length,
        subtext: `${input.clients.length} clients`,
        to: '/leads',
      },
      {
        label: 'Deals',
        value: input.deals.length,
        subtext: `${formatCurrency(wonValue, CurrencyCode.NPR)} won`,
        to: '/dashboard',
      },
      {
        label: 'Onboarded Partners',
        value: input.partnerProfiles.length,
        subtext: `${partnerBills.length} partner bills`,
        to: '/partner-onboarding',
      },
    ],
    quickLinks: [
      { label: 'Leads', to: '/leads' },
      { label: 'Clients', to: '/clients' },
      { label: 'Partners', to: '/partner-onboarding' },
    ],
    employees,
    recentActivity: recent(input.deals, (deal) => deal.created_at).map((deal) => ({
      id: deal.id,
      title: deal.title,
      meta: `${departmentDisplayName('sales')} · ${deal.stage}`,
      status: deal.stage,
      statusTone: toneForStatus(deal.stage),
      date: formatDate(deal.created_at),
      to: '/dashboard',
    })),
    emptyActivityText: 'No sales deals recorded yet.',
  };
}

export function buildMarketingSection(
  input: AdminOverviewSummaryInput,
): AdminDomainSummarySectionProps {
  const employees = employeeRowsFor(input, 'marketing');
  const published = input.blogs.filter((blog) => blog.status === 'published');
  const pending = input.blogs.filter((blog) => blog.status !== 'published');
  const activeCareers = input.careers.filter((career) => career.is_active);
  return {
    id: 'admin-summary-marketing',
    title: 'Marketing',
    subtitle:
      'Blog publishing pipeline, website careers, partner showcase logos, and client reviews.',
    dashboardPath: '/marketing',
    dashboardLabel: 'Marketing Dashboard',
    employeeDrilldownPath: '/admin/team?department=marketing',
    teamLeadName: leadName(employees),
    ...attendance(employees),
    progressPct: input.blogs.length ? (published.length / input.blogs.length) * 100 : 0,
    progressLabel: 'Published Content',
    progressDetail: `${published.length} of ${input.blogs.length} blogs published`,
    highlights: [
      {
        label: 'Total Blogs',
        value: input.blogs.length,
        subtext: `${pending.length} drafts / review`,
        to: '/blogs',
      },
      {
        label: 'Active Careers',
        value: `${activeCareers.length}/${input.careers.length}`,
        subtext: 'Open vacancies',
        to: '/careers',
      },
      {
        label: 'Partners & Reviews',
        value: `${input.partnerLogos.length} / ${input.partnerReviews.length}`,
        subtext: 'Showcase entries',
        to: '/partners',
      },
    ],
    quickLinks: [
      { label: 'Blogs', to: '/blogs' },
      { label: 'Careers', to: '/careers' },
      { label: 'Partner Listings', to: '/partners' },
    ],
    employees,
    recentActivity: recent(input.blogs, (blog) => blog.created_at).map((blog) => ({
      id: blog.id,
      title: blog.title,
      meta: blog.author_name || blog.author_email || 'Marketing',
      status: blog.status.replace(/_/g, ' '),
      statusTone: toneForStatus(blog.status),
      date: formatDate(blog.created_at),
      to: `/editor/${blog.id}`,
    })),
    emptyActivityText: 'No blogs or careers found.',
  };
}

export function buildHrSection(
  input: AdminOverviewSummaryInput,
): AdminDomainSummarySectionProps {
  const employees = employeeRowsFor(input, 'hr');
  const pendingLeaves = input.leaves.filter((leave) => leave.status === 'pending');
  const pendingEmailRequests = input.emailRequests.filter(
    (request) => request.status === 'pending',
  );
  const applicationActivity: AdminDomainActivityItem[] = recent(
    input.applications,
    (app) => app.created_at,
  ).map((app) => ({
    id: `app-${app.id}`,
    title: app.full_name,
    meta: `${app.careers?.title || 'Role'} · ${
      app.assigned_name || app.assigned_email || 'Unassigned'
    }`,
    status: app.status || 'New',
    statusTone: toneForStatus(app.status || 'new'),
    date: formatDate(app.created_at),
    to: '/hr/applications',
  }));
  const leaveActivity: AdminDomainActivityItem[] = recent(
    input.leaves,
    (leave) => leave.created,
  ).map((leave) => ({
    id: `leave-${leave.id}`,
    title: `${leave.employee} · ${leave.type}`,
    meta: leave.dates || leave.reason || 'Leave request',
    status: leave.status,
    statusTone: toneForStatus(leave.status),
    date: formatDate(leave.created),
    to: '/hr/leave',
  }));

  return {
    id: 'admin-summary-hr',
    title: 'Human Resources',
    subtitle:
      'Recruitment applications, leave approval queue, and company email provisioning requests.',
    dashboardPath: '/hr',
    dashboardLabel: 'HR Dashboard',
    employeeDrilldownPath: '/admin/team?department=hr',
    teamLeadName: leadName(employees),
    ...attendance(employees),
    progressLabel: 'Active Workforce',
    highlights: [
      {
        label: 'Job Applications',
        value: input.applications.length,
        subtext: `${input.applications.filter((app) => app.status === 'New').length} new`,
        to: '/hr/applications',
      },
      {
        label: 'Pending Leaves',
        value: pendingLeaves.length,
        subtext: `${input.leaves.length} total requests`,
        to: '/hr/leave',
      },
      {
        label: 'Pending Email Reqs',
        value: pendingEmailRequests.length,
        subtext: `${input.emailRequests.length} total requests`,
        to: '/admin/team',
      },
    ],
    quickLinks: [
      { label: 'Applications', to: '/hr/applications' },
      { label: 'Leave Queue', to: '/hr/leave' },
      { label: 'Employees', to: '/hr/employees' },
    ],
    employees,
    recentActivity: [...applicationActivity, ...leaveActivity]
      .sort((a, b) => activityDateOf(b.date) - activityDateOf(a.date))
      .slice(0, 5),
    emptyActivityText: 'No career applications or leave requests recorded yet.',
  };
}

export function buildFinanceSection(
  input: AdminOverviewSummaryInput,
): AdminDomainSummarySectionProps {
  const employees = employeeRowsFor(input, 'finance');
  const partnerBills = input.partnerProfiles.flatMap((partner) =>
    (partner.partner_billing || []).map((bill) => ({
      ...bill,
      company_name: partner.company_name,
    })),
  );
  const paidBills = partnerBills.filter((bill) => bill.payment_status === 'paid');
  const totalBilled = partnerBills.reduce((sum, bill) => sum + (Number(bill.total) || 0), 0);
  const accountsHandoffs = input.handoffs.filter(
    (handoff) => handoff.department === 'accounts',
  );

  return {
    id: 'admin-summary-finance',
    title: 'Finance',
    subtitle: 'Partner Portal billing, payment status, and CRM accounts delivery handoffs.',
    dashboardPath: '/finance',
    dashboardLabel: 'Finance Dashboard',
    employeeDrilldownPath: '/admin/team?department=finance',
    teamLeadName: leadName(employees),
    ...attendance(employees),
    progressPct: partnerBills.length ? (paidBills.length / partnerBills.length) * 100 : 0,
    progressLabel: 'Bills Paid',
    progressDetail: `${paidBills.length} of ${partnerBills.length} partner bills paid`,
    highlights: [
      {
        label: 'Partner Bills',
        value: partnerBills.length,
        subtext: `${partnerBills.length - paidBills.length} unpaid`,
        to: '/billing',
      },
      {
        label: 'Total Billed',
        value: formatCurrency(totalBilled, CurrencyCode.USD),
        subtext: `${paidBills.length} paid`,
        to: '/billing',
      },
      {
        label: 'Accounts Handoffs',
        value: accountsHandoffs.length,
        subtext: `${accountsHandoffs.filter((handoff) => handoff.status !== 'completed').length} open`,
        to: '/handoff?tab=accounts',
      },
    ],
    quickLinks: [
      { label: 'Billing', to: '/billing' },
      { label: 'Accounts Handoffs', to: '/handoff?tab=accounts' },
    ],
    employees,
    recentActivity: recent(partnerBills, (bill) => bill.created_at).map((bill) => ({
      id: bill.id,
      title: bill.company_name,
      meta: bill.service_description,
      status: bill.payment_status,
      statusTone: toneForStatus(bill.payment_status),
      date: formatDate(bill.created_at),
      to: '/billing',
    })),
    emptyActivityText: 'No partner billing invoices found.',
  };
}

export function buildSupportSection(
  input: AdminOverviewSummaryInput,
): AdminDomainSummarySectionProps {
  const employees = employeeRowsFor(input, 'support');
  const escalated = input.tickets.filter((ticket) => ticket.status === 'escalated').length;
  const ticketActivity: AdminDomainActivityItem[] = recent(
    input.tickets,
    (ticket) => ticket.last_message_at || ticket.created_at,
  ).map((ticket) => ({
    id: `ticket-${ticket.id}`,
    title: `${ticket.ticket_number} · ${ticket.subject}`,
    meta: `Support Ticket · ${
      ticket.assigned_name || ticket.assigned_admin_email || 'Unassigned'
    }`,
    status: ticket.status.replace(/_/g, ' '),
    statusTone:
      ticket.status === 'escalated' ? ('rose' as const) : toneForStatus(ticket.status),
    date: formatDate(ticket.last_message_at || ticket.created_at),
    to: `/support/tickets/${ticket.id}`,
  }));
  const inquiryActivity: AdminDomainActivityItem[] = recent(
    input.inquiries,
    (inquiry) => inquiry.created_at,
  ).map((inquiry) => ({
    id: `inquiry-${inquiry.id}`,
    title: `${inquiry.name} · ${inquiry.subject || 'Website Inquiry'}`,
    meta: `Inquiry · ${inquiry.assigned_name || inquiry.assigned_email || 'Unassigned'}`,
    status: (inquiry.status || 'new').replace(/_/g, ' '),
    statusTone: toneForStatus(inquiry.status || 'new'),
    date: formatDate(inquiry.created_at),
    to: '/inquiries',
  }));

  return {
    id: 'admin-summary-support',
    title: 'Support',
    subtitle:
      'Partner tickets, escalated threads, website inquiries, consultations, and product queries.',
    dashboardPath: '/support',
    dashboardLabel: 'Support Dashboard',
    employeeDrilldownPath: '/admin/team?department=support',
    teamLeadName: leadName(employees),
    ...attendance(employees),
    progressPct: input.tickets.length ? (escalated / input.tickets.length) * 100 : 0,
    progressLabel: 'Escalation Rate',
    progressDetail: `${escalated} of ${input.tickets.length} tickets escalated`,
    highlights: [
      {
        label: 'Support Tickets',
        value: input.tickets.length,
        subtext: `${escalated} escalated`,
        to: '/support/tickets',
      },
      {
        label: 'Inquiries',
        value: input.inquiries.length,
        subtext: `${input.inquiries.filter((inquiry) => (inquiry.status || 'new') === 'new').length} new`,
        to: '/inquiries',
      },
      {
        label: 'Consultations / Queries',
        value: `${input.consultations.length} / ${input.productQueries.length}`,
        subtext: 'Scheduled & product questions',
        to: '/consultations',
      },
    ],
    quickLinks: [
      { label: 'Tickets', to: '/support/tickets' },
      { label: 'Inquiries', to: '/inquiries' },
      { label: 'Consultations', to: '/consultations' },
    ],
    employees,
    recentActivity: [...ticketActivity, ...inquiryActivity]
      .sort((a, b) => activityDateOf(b.date) - activityDateOf(a.date))
      .slice(0, 5),
    emptyActivityText: 'No support tickets or inquiries found.',
  };
}

export function buildWorkspaceSection(
  input: AdminOverviewSummaryInput,
): AdminDomainSummarySectionProps {
  const employees = input.profiles.map((profile) => {
    const nameKey = profileNameKey(profile);
    const logs = input.dailyLogs.filter(
      (log) => (log.userId || log.user_id) === profile.id,
    ).length;
    const leaves = input.leaves.filter(
      (leave) => leave.userId === profile.id || leave.employee.trim().toLowerCase() === nameKey,
    ).length;
    const requests = input.requests.filter((request) => request.userId === profile.id).length;
    return buildEmployeeRow(
      profile,
      `${logs} daily logs · ${leaves} leave · ${requests} internal requests`,
    );
  });
  const pendingLeaves = input.leaves.filter((leave) => leave.status === 'pending');
  const openRequests = input.requests.filter(
    (request) => request.status === 'open' || request.status === 'pending',
  );

  const logActivity: AdminDomainActivityItem[] = recent(
    input.dailyLogs,
    (log) => log.logDate || log.log_date,
    4,
  ).map((log) => {
    const author = input.profiles.find((profile) => profile.id === (log.userId || log.user_id));
    return {
      id: `log-${log.id}`,
      title: author ? profileName(author) : 'Employee',
      meta: `Daily Report · ${log.callsCount ?? log.calls_count ?? 0} calls · ${
        log.meetingsCount ?? log.meetings_count ?? 0
      } meetings`,
      status: 'logged',
      statusTone: 'emerald',
      date: formatDate(log.logDate || log.log_date),
      to: '/daily-progress',
    };
  });
  const leaveActivity: AdminDomainActivityItem[] = recent(
    input.leaves,
    (leave) => leave.created,
    4,
  ).map((leave) => ({
    id: `leave-${leave.id}`,
    title: leave.employee,
    meta: `Leave (${leave.type}) · ${leave.dates || leave.reason || ''}`,
    status: leave.status,
    statusTone: toneForStatus(leave.status),
    date: formatDate(leave.created),
    to: '/me/leave',
  }));
  const requestActivity: AdminDomainActivityItem[] = recent(
    input.requests,
    (request) => request.created,
    4,
  ).map((request) => ({
    id: `request-${request.id}`,
    title: request.employee || 'Employee',
    meta: `${request.type}: ${request.subject || ''}`,
    status: request.status,
    statusTone: toneForStatus(request.status),
    date: formatDate(request.created),
    to: '/me/requests',
  }));

  return {
    id: 'admin-summary-workspace',
    title: 'My Workspace',
    subtitle:
      'Aggregated employee daily progress logs, leave requests, and internal requests across the company.',
    dashboardPath: '/daily-progress',
    dashboardLabel: 'Review Workspace',
    employeeDrilldownPath: '/admin/team',
    teamLeadName: undefined,
    ...attendance(employees),
    progressLabel: 'Active Workforce',
    highlights: [
      {
        label: 'Daily Progress Logs',
        value: input.dailyLogs.length,
        subtext: 'Submitted check-ins',
        to: '/daily-progress',
      },
      {
        label: 'Leave Requests',
        value: input.leaves.length,
        subtext: `${pendingLeaves.length} pending`,
        to: '/me/leave',
      },
      {
        label: 'Internal Requests',
        value: input.requests.length,
        subtext: `${openRequests.length} open`,
        to: '/me/requests',
      },
    ],
    quickLinks: [
      { label: 'My Leave', to: '/me/leave' },
      { label: 'My Requests', to: '/me/requests' },
    ],
    employees,
    recentActivity: [...logActivity, ...leaveActivity, ...requestActivity]
      .sort((a, b) => activityDateOf(b.date) - activityDateOf(a.date))
      .slice(0, 6),
    emptyActivityText:
      'No daily progress logs, leave entries, or internal requests submitted yet.',
  };
}

/** Builds all six grouped summary sections from a shared snapshot. */
export function buildAdminOverviewSections(
  input: AdminOverviewSummaryInput,
): AdminDomainSummarySectionProps[] {
  return [
    buildSalesSection(input),
    buildMarketingSection(input),
    buildHrSection(input),
    buildFinanceSection(input),
    buildSupportSection(input),
    buildWorkspaceSection(input),
  ];
}

export type AdminOverviewSectionKey =
  | 'sales'
  | 'marketing'
  | 'hr'
  | 'finance'
  | 'support'
  | 'workspace';

/** Builds a key-addressable map for role-scoped rendering. */
export function buildAdminOverviewSectionMap(
  input: AdminOverviewSummaryInput,
): Record<AdminOverviewSectionKey, AdminDomainSummarySectionProps> {
  const [sales, marketing, hr, finance, support, workspace] =
    buildAdminOverviewSections(input);
  return { sales, marketing, hr, finance, support, workspace };
}
