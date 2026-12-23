import { hrApplicationsPath } from '@/lib/hrms/availability';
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
import { CurrencyCode, type Profile } from '@/types/crm';
import {
  PERMISSIONS,
  hasPermission,
  resolveOrgRole,
  resolvePermissions,
} from './rbac';

export interface AdminOverviewBuildOptions {
  viewerProfile?: Pick<
    Profile,
    'id' | 'role' | 'department_code' | 'org_role' | 'status'
  > | null;
}

function viewerContext(options?: AdminOverviewBuildOptions) {
  const viewer = options?.viewerProfile;
  const orgRole = viewer ? resolveOrgRole(viewer) : 'admin';
  const isAdminViewer = orgRole === 'admin';
  const granted = viewer ? resolvePermissions(viewer) : null;
  const canManageLeads =
    isAdminViewer || (granted ? hasPermission(granted, PERMISSIONS.LEAD_MANAGE) : true);
  return { orgRole, isAdminViewer, canManageLeads };
}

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
      const memberClients = input.clients.filter((client) => client.owner_id === member.id);
      const clients = memberClients.length;
      const won = memberClients.reduce(
        (sum, client) => sum + (Number(client.onboarded_value_npr) || 0),
        0,
      );
      const inquiries = input.inquiries.filter(
        (inquiry) =>
          inquiry.assigned_to === member.id ||
          (inquiry.assigned_email || '').toLowerCase() === email,
      ).length;
      result.set(
        member.id,
        `${leads} leads · ${clients} clients (${formatCurrency(
          won,
          CurrencyCode.NPR,
        )} onboarded) · ${inquiries} inquiries · ${workspace}`,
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
        `${applications} assigned applications · ${pendingLeaves} pending leaves in queue · ${workspace}`,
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
  options?: AdminOverviewBuildOptions,
): AdminDomainSummarySectionProps {
  const { isAdminViewer } = viewerContext(options);
  const employees = employeeRowsFor(input, 'sales');
  const att = attendance(employees);
  const wonValue = input.clients.reduce(
    (sum, client) => sum + (Number(client.onboarded_value_npr) || 0),
    0,
  );
  const partnerBills = input.partnerProfiles.flatMap((partner) => partner.partner_billing || []);
  const convertedLeads = input.leads.filter((lead) => lead.status === 'converted').length;
  const hasLeads = input.leads.length > 0;
  return {
    id: 'admin-summary-sales',
    title: 'Sales',
    subtitle: 'Leads, clients, onboarded value, partner onboarding, and rep activity.',
    dashboardPath: isAdminViewer ? '/admin/sales/dashboard' : '/dashboard',
    dashboardLabel: 'Sales Dashboard',
    employeeDrilldownPath: isAdminViewer ? '/admin/team?department=sales' : '/team',
    teamLeadName: leadName(employees),
    ...att,
    progressPct: hasLeads ? (convertedLeads / input.leads.length) * 100 : att.progressPct,
    progressLabel: hasLeads ? 'Lead Conversion' : 'Active Workforce',
    progressDetail: hasLeads
      ? `${convertedLeads} of ${input.leads.length} leads onboarded`
      : att.progressDetail,
    highlights: [
      {
        label: 'Leads',
        value: input.leads.length,
        subtext: `${input.clients.length} clients`,
        to: isAdminViewer ? '/admin/sales/leads' : '/leads/pipeline',
      },
      {
        label: 'Clients',
        value: input.clients.length,
        subtext: `${formatCurrency(wonValue, CurrencyCode.NPR)} onboarded`,
        to: isAdminViewer ? '/admin/sales/clients' : '/clients',
      },
      {
        label: 'Onboarded Partners',
        value: input.partnerProfiles.length,
        subtext: `${partnerBills.length} partner bills`,
        to: isAdminViewer ? '/admin/sales/partners' : '/sales/partner-onboarding',
      },
    ],
    quickLinks: isAdminViewer
      ? [
          { label: 'Leads', to: '/admin/sales/leads' },
          { label: 'Clients', to: '/admin/sales/clients' },
          { label: 'Follow-ups', to: '/admin/sales/follow-ups' },
        ]
      : [
          { label: 'Leads', to: '/leads/pipeline' },
          { label: 'Clients', to: '/clients' },
          { label: 'Follow-ups', to: '/follow-ups' },
        ],
    employees,
    recentActivity: recent(input.clients, (client) => client.created_at).map((client) => ({
      id: client.id,
      title: client.company_name || client.contact_name,
      meta: `${departmentDisplayName('sales')} · ${formatCurrency(
        Number(client.onboarded_value_npr) || 0,
        CurrencyCode.NPR,
      )}`,
      status: 'onboarded',
      statusTone: toneForStatus('won'),
      date: formatDate(client.created_at),
      to: isAdminViewer ? `/admin/sales/clients?id=${client.id}` : `/clients?clientId=${client.id}`,
    })),
    emptyActivityText: 'No clients onboarded yet.',
  };
}

export function buildMarketingSection(
  input: AdminOverviewSummaryInput,
  options?: AdminOverviewBuildOptions,
): AdminDomainSummarySectionProps {
  const { isAdminViewer } = viewerContext(options);
  const employees = employeeRowsFor(input, 'marketing');
  const published = input.blogs.filter((blog) => blog.status === 'published');
  const pending = input.blogs.filter((blog) => blog.status !== 'published');
  const activeCareers = input.careers.filter((career) => career.is_active);
  return {
    id: 'admin-summary-marketing',
    title: 'Marketing',
    subtitle:
      'Blog publishing pipeline, website careers, partner showcase logos, and client reviews.',
    dashboardPath: isAdminViewer ? '/admin/marketing/dashboard' : '/marketing',
    dashboardLabel: 'Marketing Dashboard',
    employeeDrilldownPath: isAdminViewer ? '/admin/team?department=marketing' : '/team',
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
        to: isAdminViewer ? '/admin/marketing/blogs' : '/marketing/blogs',
      },
      {
        label: 'Active Careers',
        value: `${activeCareers.length}/${input.careers.length}`,
        subtext: 'Open vacancies',
        to: isAdminViewer ? '/admin/marketing/careers' : '/marketing/careers',
      },
      {
        label: 'Partners & Reviews',
        value: `${input.partnerLogos.length} / ${input.partnerReviews.length}`,
        subtext: 'Showcase entries',
        to: isAdminViewer ? '/admin/marketing/partner-listings' : '/marketing/partners',
      },
    ],
    quickLinks: isAdminViewer
      ? [
          { label: 'Blogs', to: '/admin/marketing/blogs' },
          { label: 'Careers', to: '/admin/marketing/careers' },
          { label: 'Partner Listings', to: '/admin/marketing/partner-listings' },
        ]
      : [
          { label: 'Blogs', to: '/marketing/blogs' },
          { label: 'Careers', to: '/marketing/careers' },
          { label: 'Partner Listings', to: '/marketing/partners' },
        ],
    employees,
    recentActivity: recent(input.blogs, (blog) => blog.created_at).map((blog) => ({
      id: blog.id,
      title: blog.title,
      meta: blog.author_name || blog.author_email || 'Marketing',
      status: blog.status.replace(/_/g, ' '),
      statusTone: toneForStatus(blog.status),
      date: formatDate(blog.created_at),
      to: `/marketing/blogs/${blog.id}`,
    })),
    emptyActivityText: 'No blogs or careers found.',
  };
}

export function buildHrSection(
  input: AdminOverviewSummaryInput,
  options?: AdminOverviewBuildOptions,
): AdminDomainSummarySectionProps {
  const { isAdminViewer } = viewerContext(options);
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
    to: isAdminViewer ? '/admin/hr/applications' : hrApplicationsPath(),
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
    to: isAdminViewer ? '/admin/hr/leave-requests' : '/hr/leave',
  }));

  return {
    id: 'admin-summary-hr',
    title: 'Human Resources',
    subtitle:
      'Recruitment applications, leave approval queue, and company email provisioning requests.',
    dashboardPath: isAdminViewer ? '/admin/hr/dashboard' : '/hr',
    dashboardLabel: 'HR Dashboard',
    employeeDrilldownPath: isAdminViewer ? '/admin/team?department=hr' : '/team',
    teamLeadName: leadName(employees),
    ...attendance(employees),
    progressLabel: 'Active Workforce',
    highlights: [
      {
        label: 'Job Applications',
        value: input.applications.length,
        subtext: `${input.applications.filter((app) => app.status === 'New').length} new`,
        to: isAdminViewer ? '/admin/hr/applications' : hrApplicationsPath(),
      },
      {
        label: 'Pending Leaves',
        value: pendingLeaves.length,
        subtext: `${input.leaves.length} total requests`,
        to: isAdminViewer ? '/admin/hr/leave-requests' : '/hr/leave',
      },
      {
        label: 'Pending Email Reqs',
        value: pendingEmailRequests.length,
        subtext: `${input.emailRequests.length} total requests`,
        to: isAdminViewer ? '/admin/team' : '/hr/employees',
      },
    ],
    quickLinks: isAdminViewer
      ? [
          { label: 'Applications', to: '/admin/hr/applications' },
          { label: 'Leave Queue', to: '/admin/hr/leave-requests' },
          { label: 'Employees', to: '/admin/hr/employees' },
        ]
      : [
          { label: 'Applications', to: hrApplicationsPath() },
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
  options?: AdminOverviewBuildOptions,
): AdminDomainSummarySectionProps {
  const { isAdminViewer } = viewerContext(options);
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
    dashboardPath: isAdminViewer ? '/admin/finance/dashboard' : '/finance',
    dashboardLabel: 'Finance Dashboard',
    employeeDrilldownPath: isAdminViewer ? '/admin/team?department=finance' : '/team',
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
        to: isAdminViewer ? '/admin/finance/billing' : '/finance/billing',
      },
      {
        label: 'Total Billed',
        value: formatCurrency(totalBilled, CurrencyCode.USD),
        subtext: `${paidBills.length} paid`,
        to: isAdminViewer ? '/admin/finance/billing' : '/finance/billing',
      },
      {
        label: 'Accounts Handoffs',
        value: accountsHandoffs.length,
        subtext: `${accountsHandoffs.filter((handoff) => handoff.status !== 'completed').length} open`,
        to: isAdminViewer ? '/admin/finance/accounts-handoffs' : '/handoff?tab=accounts',
      },
    ],
    quickLinks: isAdminViewer
      ? [
          { label: 'Billing', to: '/admin/finance/billing' },
          { label: 'Accounts Handoffs', to: '/admin/finance/accounts-handoffs' },
        ]
      : [
          { label: 'Billing', to: '/finance/billing' },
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
      to: isAdminViewer ? '/admin/finance/billing' : '/finance/billing',
    })),
    emptyActivityText: 'No partner billing invoices found.',
  };
}

export function buildSupportSection(
  input: AdminOverviewSummaryInput,
  options?: AdminOverviewBuildOptions,
): AdminDomainSummarySectionProps {
  const { isAdminViewer } = viewerContext(options);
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
    to: isAdminViewer ? '/admin/support/inquiries' : '/support/inquiries',
  }));

  return {
    id: 'admin-summary-support',
    title: 'Support',
    subtitle:
      'Partner tickets, escalated threads, website inquiries, consultations, and product queries.',
    dashboardPath: isAdminViewer ? '/admin/support/dashboard' : '/support',
    dashboardLabel: 'Support Dashboard',
    employeeDrilldownPath: isAdminViewer ? '/admin/team?department=support' : '/team',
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
        to: isAdminViewer ? '/admin/support/tickets' : '/support/tickets',
      },
      {
        label: 'Inquiries',
        value: input.inquiries.length,
        subtext: `${input.inquiries.filter((inquiry) => (inquiry.status || 'new') === 'new').length} new`,
        to: isAdminViewer ? '/admin/support/inquiries' : '/support/inquiries',
      },
      {
        label: 'Consultations / Queries',
        value: `${input.consultations.length} / ${input.productQueries.length}`,
        subtext: 'Scheduled & product questions',
        to: isAdminViewer ? '/admin/support/consultations' : '/support/consultations',
      },
    ],
    quickLinks: isAdminViewer
      ? [
          { label: 'Tickets', to: '/admin/support/tickets' },
          { label: 'Inquiries', to: '/admin/support/inquiries' },
          { label: 'Consultations', to: '/admin/support/consultations' },
        ]
      : [
          { label: 'Tickets', to: '/support/tickets' },
          { label: 'Inquiries', to: '/support/inquiries' },
          { label: 'Consultations', to: '/support/consultations' },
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
  options?: AdminOverviewBuildOptions,
): AdminDomainSummarySectionProps {
  const { orgRole, isAdminViewer, canManageLeads } = viewerContext(options);
  const isTeamLeadViewer = orgRole === 'team_lead';
  const isEmployeeViewer = orgRole === 'employee';
  const dailyReportPath = isAdminViewer
    ? '/admin/workspace/daily-logs'
    : canManageLeads
      ? '/daily-progress'
      : undefined;
  const leavePath = isAdminViewer ? '/admin/workspace/leave' : '/me/leave';
  // Internal requests are only handled in the admin queue; the employee portal has no requests page.
  const requestsPath = isAdminViewer ? '/admin/workspace/requests' : undefined;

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
      to: dailyReportPath,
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
    to: leavePath,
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
    to: requestsPath,
  }));

  return {
    id: 'admin-summary-workspace',
    title: isEmployeeViewer
      ? 'My Self-Service & Activity'
      : isTeamLeadViewer
        ? 'Team Workspace'
        : 'My Workspace',
    subtitle: isEmployeeViewer
      ? 'Your submitted check-ins and leave applications.'
      : isTeamLeadViewer
        ? 'Daily progress check-ins and leave requests across your department.'
        : 'Aggregated employee daily progress logs, leave requests, and internal requests across the company.',
    dashboardPath: isAdminViewer
      ? '/admin/workspace/dashboard'
      : isTeamLeadViewer
        ? '/team'
        : canManageLeads
          ? '/daily-progress'
          : '/me/leave',
    dashboardLabel: isAdminViewer
      ? 'Workspace Dashboard'
      : isTeamLeadViewer
        ? 'My Team & Targets'
        : canManageLeads
          ? 'Log Daily Report'
          : 'Apply for Leave',
    employeeDrilldownPath: isAdminViewer ? '/admin/team' : '/team',
    hideWorkforceCards: isEmployeeViewer,
    hideEmployeesTable: isEmployeeViewer,
    teamLeadName: undefined,
    ...attendance(employees),
    progressLabel: 'Active Workforce',
    highlights: [
      {
        label: 'Daily Progress Logs',
        value: input.dailyLogs.length,
        subtext: isEmployeeViewer ? 'Your check-ins' : 'Submitted check-ins',
        to: dailyReportPath,
      },
      {
        label: 'Leave Requests',
        value: input.leaves.length,
        subtext: `${pendingLeaves.length} pending`,
        to: leavePath,
      },
      ...(isAdminViewer
        ? [
            {
              label: 'Internal Requests',
              value: input.requests.length,
              subtext: `${openRequests.length} open`,
              to: requestsPath,
            },
          ]
        : []),
    ],
    quickLinks: isAdminViewer
      ? [
          { label: 'Daily Logs', to: '/admin/workspace/daily-logs' },
          { label: 'Leave Requests', to: '/admin/workspace/leave' },
          { label: 'Internal Requests', to: '/admin/workspace/requests' },
        ]
      : [
          ...(canManageLeads ? [{ label: 'Daily Report', to: '/daily-progress' }] : []),
          { label: 'My Leave', to: '/me/leave' },
          ...(isEmployeeViewer ? [{ label: 'My Profile', to: '/profile' }] : []),
        ],
    employees,
    recentActivity: [...logActivity, ...leaveActivity, ...requestActivity]
      .sort((a, b) => activityDateOf(b.date) - activityDateOf(a.date))
      .slice(0, 6),
    emptyActivityText:
      'No daily progress logs, leave entries, or internal requests submitted yet.',
  };
}


export function buildOperationsSection(
  input: AdminOverviewSummaryInput,
  options?: AdminOverviewBuildOptions,
): AdminDomainSummarySectionProps {
  const { isAdminViewer } = viewerContext(options);
  const opsHandoffs = input.handoffs.filter((handoff) => handoff.department === 'ops');
  const completed = opsHandoffs.filter((handoff) => handoff.status === 'completed');
  const pending = opsHandoffs.filter((handoff) => handoff.status !== 'completed');
  const approvedPartners = input.partnerProfiles.filter(
    (partner) => partner.onboarding_status === 'approved',
  );
  const opsProfiles = input.profiles.filter(
    (p) => departmentOf(p) === 'support' || p.role === 'ops',
  );
  const opsEmployees = opsProfiles.map((member) => {
    const assignedCount = opsHandoffs.filter((h) => h.assigned_to === member.id).length;
    return buildEmployeeRow(
      member,
      `${assignedCount} ops handoffs · ${workspaceSummaryFor(input, member)}`,
    );
  });
  return {
    id: 'admin-summary-operations',
    title: 'Operations & Delivery',
    subtitle: 'Delivery handoffs, AWS account setups, and partner onboarding execution.',
    dashboardPath: isAdminViewer ? '/admin/operations/dashboard' : '/handoff?tab=ops',
    dashboardLabel: 'Operations Dashboard',
    employeeDrilldownPath: isAdminViewer ? '/admin/team?department=support' : '/team',
    teamLeadName: leadName(opsEmployees),
    ...attendance(opsEmployees),
    progressPct: opsHandoffs.length ? (completed.length / opsHandoffs.length) * 100 : 0,
    progressLabel: 'Delivery Completion',
    progressDetail: `${completed.length} of ${opsHandoffs.length} handoffs completed`,
    highlights: [
      {
        label: 'Open Handoffs',
        value: pending.length,
        subtext: `${opsHandoffs.length} total`,
        to: isAdminViewer ? '/admin/support/ops-handoffs' : '/handoff?tab=ops',
      },
      {
        label: 'Approved Partners',
        value: approvedPartners.length,
        subtext: `${input.partnerProfiles.length} partner profiles`,
        to: isAdminViewer ? '/admin/sales/partners' : '/sales/partner-onboarding',
      },
      {
        label: 'Completed Setups',
        value: completed.length,
        subtext: 'Delivered handoffs',
        to: isAdminViewer ? '/admin/support/ops-handoffs' : '/handoff?tab=ops',
      },
    ],
    quickLinks: isAdminViewer
      ? [
          { label: 'Delivery Handoffs', to: '/admin/support/ops-handoffs' },
          { label: 'Partner Onboarding', to: '/admin/sales/partners' },
        ]
      : [
          { label: 'Delivery Handoffs', to: '/handoff?tab=ops' },
          { label: 'Partner Onboarding', to: '/sales/partner-onboarding' },
        ],
    employees: opsEmployees,
    recentActivity: recent(opsHandoffs, (handoff) => handoff.updated_at || handoff.created_at).map(
      (handoff) => ({
        id: handoff.id,
        title: handoff.title,
        meta: `${handoff.company_name} · ${handoff.status}`,
        status: handoff.status,
        statusTone: toneForStatus(handoff.status),
        date: formatDate(handoff.updated_at || handoff.created_at),
        to: isAdminViewer ? '/admin/support/ops-handoffs' : '/handoff?tab=ops',
      }),
    ),
    emptyActivityText: 'No delivery handoffs recorded yet.',
  };
}

/** Builds all seven grouped summary sections from a shared snapshot. */
export function buildAdminOverviewSections(
  input: AdminOverviewSummaryInput,
  options?: AdminOverviewBuildOptions,
): AdminDomainSummarySectionProps[] {
  return [
    buildSalesSection(input, options),
    buildMarketingSection(input, options),
    buildHrSection(input, options),
    buildFinanceSection(input, options),
    buildSupportSection(input, options),
    buildOperationsSection(input, options),
    buildWorkspaceSection(input, options),
  ];
}

export type AdminOverviewSectionKey =
  | 'sales'
  | 'marketing'
  | 'hr'
  | 'finance'
  | 'support'
  | 'operations'
  | 'workspace';

/** Builds a key-addressable map for role-scoped rendering. */
export function buildAdminOverviewSectionMap(
  input: AdminOverviewSummaryInput,
  options?: AdminOverviewBuildOptions,
): Record<AdminOverviewSectionKey, AdminDomainSummarySectionProps> {
  const [sales, marketing, hr, finance, support, operations, workspace] =
    buildAdminOverviewSections(input, options);
  return { sales, marketing, hr, finance, support, operations, workspace };
}
