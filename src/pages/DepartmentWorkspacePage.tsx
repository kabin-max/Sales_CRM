import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowClockwise, ArrowRight, ArrowUpRight, EnvelopeSimple, Plus } from '@phosphor-icons/react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { crmStore } from '../lib/crmStore';
import { cmsService } from '../lib/cmsService';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import {
  DEFAULT_DEPARTMENT_PERMISSIONS,
  DEPARTMENTS,
  EMPLOYEE_RESTRICTED_PERMISSIONS,
  PERMISSIONS,
  departmentDisplayName,
  departmentHomePath,
  getEffectiveDepartmentPermissions,
  hasPermission,
  isAdminProfile,
  normalizeDepartmentCode,
  orgRoleDisplayName,
  rbacService,
  resolveDepartmentCode,
  resolveOrgRole,
  resolvePermissions,
} from '../lib/rbac';
import { RequestEmailModal } from '../components/hr/RequestEmailModal';
import { AdminGroupedSummarySection } from '../components/admin/AdminDomainSummarySection';
import {
  buildAdminOverviewSectionMap,
  type AdminOverviewSectionKey,
} from '../lib/adminOverviewSummary';
import type { AdminOverviewSummaryInput } from '../lib/adminOverviewSummaryShared';
import { resolveAdminOverviewVisibility, scopeAdminOverviewSummaryInput } from '../lib/adminOverview';
import { formatCurrency, getKathmanduDateString } from '../lib/formatters';
import {
  ADMIN_DEPARTMENT_CONFIGS,
  adminDashboardSlugForDepartment,
} from '../lib/adminDepartments';
import {
  CurrencyCode,
  type AuditLog,
  type Client,
  type Deal,
  type Department,
  type EmailProvisioningRequest,
  type HandoffTask,
  type Lead,
  type Permission,
  type Profile,
} from '../types/crm';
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
} from '../types/cms';

export type WorkspaceViewKind =
  | 'admin-overview'
  | 'admin-permissions'
  | 'marketing-home'
  | 'marketing-blogs'
  | 'marketing-careers'
  | 'marketing-partners'
  | 'hr-home'
  | 'hr-employees'
  | 'hr-applications'
  | 'hr-leave'
  | 'finance-home'
  | 'finance-billing'
  | 'finance-aws-cleaner'
  | 'support-home'
  | 'support-tickets'
  | 'support-inquiries'
  | 'support-consultations'
  | 'support-queries'
  | 'sales-partner-onboarding'
  | 'me-leave'
  | 'me-requests'
  | 'me-profile';

interface DepartmentWorkspacePageProps {
  view: WorkspaceViewKind;
}

interface WorkspaceLeaveItem {
  id: string;
  userId?: string;
  employee: string;
  dept: string;
  type: string;
  dates: string;
  days: number;
  reason: string;
  status: string;
  created?: string;
}

interface WorkspaceRequestItem {
  id: string;
  userId?: string;
  employee?: string;
  dept?: string;
  type: string;
  subject: string;
  status: string;
  created: string;
}

export const DepartmentWorkspacePage: React.FC<DepartmentWorkspacePageProps> = ({ view }) => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const deptCode = resolveDepartmentCode(profile);
  const isAdmin = isAdminProfile(profile);
  const todayStr = getKathmanduDateString();

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [handoffs, setHandoffs] = useState<HandoffTask[]>([]);
  const [dailyLogs, setDailyLogs] = useState<Awaited<ReturnType<typeof crmStore.getDailyProgressLogs>>>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [cmsBlogs, setCmsBlogs] = useState<CmsBlogPost[]>([]);
  const [cmsCareers, setCmsCareers] = useState<CmsCareer[]>([]);
  const [cmsApplications, setCmsApplications] = useState<CmsCareerApplication[]>([]);
  const [cmsPartners, setCmsPartners] = useState<CmsPartnerLogo[]>([]);
  const [cmsPartnerProfiles, setCmsPartnerProfiles] = useState<CmsPartnerProfile[]>([]);
  const [cmsReviews, setCmsReviews] = useState<CmsPartnerReview[]>([]);
  const [cmsInquiries, setCmsInquiries] = useState<CmsInquiry[]>([]);
  const [cmsTickets, setCmsTickets] = useState<CmsSupportTicket[]>([]);
  const [cmsConsultations, setCmsConsultations] = useState<CmsConsultation[]>([]);
  const [cmsProductQueries, setCmsProductQueries] = useState<CmsProductQuery[]>([]);
  const [escalatedTicketsCount, setEscalatedTicketsCount] = useState(0);
  const [leaveQueue, setLeaveQueue] = useState<WorkspaceLeaveItem[]>([]);
  const [myLeaves, setMyLeaves] = useState<WorkspaceLeaveItem[]>([]);
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveStart, setLeaveStart] = useState(todayStr);
  const [leaveEnd, setLeaveEnd] = useState(todayStr);
  const [myRequests, setMyRequests] = useState<WorkspaceRequestItem[]>([]);
  const [allRequests, setAllRequests] = useState<WorkspaceRequestItem[]>([]);
  const [requestSubject, setRequestSubject] = useState('');
  const [emailRequests, setEmailRequests] = useState<EmailProvisioningRequest[]>([]);
  const [isRequestEmailOpen, setIsRequestEmailOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const loadWorkspaceData = useCallback(
    async (isCancelled: () => boolean = () => false) => {
      try {
        setLoading(true);
        if (view === 'admin-overview') {
          setOverviewError(null);
          const vis = resolveAdminOverviewVisibility(profile);
          const viewerDept = resolveDepartmentCode(profile);
          const needSales = vis.canViewOrgWide || viewerDept === 'sales';
          const needMarketing = vis.canViewOrgWide || viewerDept === 'marketing';
          const needHr = vis.canViewOrgWide || viewerDept === 'hr';
          const needFinance = vis.canViewOrgWide || viewerDept === 'finance';
          const needSupport = vis.canViewOrgWide || viewerDept === 'support';

          const [
            p,
            c,
            d,
            l,
            h,
            dLogs,
            eReqs,
            logs,
            blogs,
            careers,
            apps,
            partners,
            reviews,
            partnerProfs,
            tickets,
            inquiries,
            consultations,
            productQueries,
            escalated,
          ] = await Promise.all([
            crmStore.getProfiles(),
            needSales ? crmStore.getClients().catch(() => []) : Promise.resolve([]),
            needSales ? crmStore.getDeals().catch(() => []) : Promise.resolve([]),
            needSales ? crmStore.getLeads().catch(() => []) : Promise.resolve([]),
            needFinance || needSupport || needSales
              ? crmStore.getHandoffTasks().catch(() => [])
              : Promise.resolve([]),
            crmStore.getDailyProgressLogs().catch(() => []),
            needHr
              ? crmStore.getEmailProvisioningRequests().catch(() => [])
              : Promise.resolve([]),
            vis.canViewOrgWide ? crmStore.getAuditLogs().catch(() => []) : Promise.resolve([]),
            needMarketing ? cmsService.listBlogs(profile).catch(() => []) : Promise.resolve([]),
            needMarketing || needHr
              ? cmsService.listCareers(profile).catch(() => [])
              : Promise.resolve([]),
            needHr
              ? cmsService.listCareerApplications(undefined, profile).catch(() => [])
              : Promise.resolve([]),
            needMarketing
              ? cmsService.listPartnerLogos(profile).catch(() => [])
              : Promise.resolve([]),
            needMarketing
              ? cmsService.listPartnerReviews(profile).catch(() => [])
              : Promise.resolve([]),
            needSales || needFinance
              ? cmsService.listPartnerProfiles(profile).catch(() => [])
              : Promise.resolve([]),
            needSupport
              ? cmsService.listSupportTickets(profile).catch(() => [])
              : Promise.resolve([]),
            needSales || needSupport
              ? cmsService.listInquiries(profile).catch(() => [])
              : Promise.resolve([]),
            needSupport
              ? cmsService.listConsultations(profile).catch(() => [])
              : Promise.resolve([]),
            needSupport
              ? cmsService.listProductQueries(profile).catch(() => [])
              : Promise.resolve([]),
            needSupport
              ? cmsService.getEscalatedTicketCount().catch(() => 0)
              : Promise.resolve(0),
          ]);

          const profileMap = new Map(p.map((prof) => [prof.id, prof]));
          const [leaveRows, requestRows] = await Promise.all([
            crmStore.getWorkspaceLeaveRequests().catch(() => []),
            crmStore.getWorkspaceInternalRequests().catch(() => []),
          ]);

          const leavesAll: WorkspaceLeaveItem[] = leaveRows.map((row) => ({
            id: row.id,
            userId: row.userId,
            employee:
              row.employee || profileMap.get(row.userId)?.full_name || 'Employee',
            dept:
              row.dept ||
              (profileMap.get(row.userId)
                ? departmentDisplayName(resolveDepartmentCode(profileMap.get(row.userId)!))
                : 'Workspace'),
            type: row.type,
            dates: row.dates,
            days: row.days,
            reason: row.reason,
            status: row.status,
            created: row.createdAt,
          }));

          const requestsAll: WorkspaceRequestItem[] = requestRows.map((row) => ({
            id: row.id,
            userId: row.userId,
            employee:
              row.employee || profileMap.get(row.userId)?.full_name || 'Employee',
            dept:
              row.dept ||
              (profileMap.get(row.userId)
                ? departmentDisplayName(resolveDepartmentCode(profileMap.get(row.userId)!))
                : 'Workspace'),
            type: row.type,
            subject: row.subject,
            status: row.status,
            created: row.created,
          }));

          if (isCancelled()) return;
          setProfiles(p);
          setClients(c);
          setDeals(d);
          setLeads(l);
          setHandoffs(h);
          setDailyLogs(dLogs);
          setEmailRequests(eReqs);
          setAuditLogs(logs.slice(0, 6) as AuditLog[]);
          setCmsBlogs(blogs);
          setCmsCareers(careers);
          setCmsApplications(apps);
          setCmsPartners(partners);
          setCmsReviews(reviews);
          setCmsPartnerProfiles(partnerProfs);
          setCmsTickets(tickets);
          setCmsInquiries(inquiries);
          setCmsConsultations(consultations);
          setCmsProductQueries(productQueries);
          setEscalatedTicketsCount(escalated);
          setLeaveQueue(leavesAll);
          setAllRequests(requestsAll);
        } else if (view.startsWith('marketing-')) {
          const [blogs, careers, partners] = await Promise.all([
            cmsService.listBlogs(profile),
            cmsService.listCareers(profile),
            cmsService.listPartnerLogos(profile),
          ]);
          if (isCancelled()) return;
          setCmsBlogs(blogs);
          setCmsCareers(careers);
          setCmsPartners(partners);
        } else if (view === 'sales-partner-onboarding') {
          const partners = await cmsService.listPartnerLogos();
          if (isCancelled()) return;
          setCmsPartners(partners);
        } else if (view === 'admin-permissions') {
          const [depts, perms] = await Promise.all([
            rbacService.listDepartments(),
            rbacService.listPermissions(),
          ]);
          if (isCancelled()) return;
          setDepartments(depts);
          setPermissions(perms);
        } else if (view.startsWith('hr-')) {
          const [p, apps, eReqs] = await Promise.all([
            crmStore.getProfiles(),
            cmsService.listCareerApplications(undefined, profile),
            crmStore.getEmailProvisioningRequests().catch(() => []),
          ]);
          const leaveRows = await crmStore.getWorkspaceLeaveRequests().catch(() => []);
          const profileMap = new Map(p.map((prof) => [prof.id, prof]));
          const queue: WorkspaceLeaveItem[] = leaveRows.map((row) => ({
            id: row.id,
            userId: row.userId,
            employee: row.employee || profileMap.get(row.userId)?.full_name || 'Employee',
            dept:
              row.dept ||
              (profileMap.get(row.userId)
                ? departmentDisplayName(resolveDepartmentCode(profileMap.get(row.userId)!))
                : 'Workspace'),
            type: row.type,
            dates: row.dates,
            days: row.days,
            reason: row.reason,
            status: row.status,
            created: row.createdAt,
          }));
          if (isCancelled()) return;
          setProfiles(p);
          setCmsApplications(apps);
          setLeaveQueue(queue);
          setEmailRequests(eReqs);
        } else if (view.startsWith('finance-') || view.startsWith('support-')) {
          const [h, t, inq, cons, pq] = await Promise.all([
            crmStore.getHandoffTasks(),
            view.startsWith('support-') ? cmsService.listSupportTickets() : Promise.resolve([]),
            view.startsWith('support-') ? cmsService.listInquiries(profile) : Promise.resolve([]),
            view.startsWith('support-') ? cmsService.listConsultations() : Promise.resolve([]),
            view.startsWith('support-') ? cmsService.listProductQueries() : Promise.resolve([]),
          ]);
          if (isCancelled()) return;
          setHandoffs(h);
          setCmsTickets(t);
          setCmsInquiries(inq);
          setCmsConsultations(cons);
          setCmsProductQueries(pq);
        } else if (view === 'me-leave') {
          const leaveRows = await crmStore
            .getWorkspaceLeaveRequests({ userId: user?.id })
            .catch(() => []);
          const rows: WorkspaceLeaveItem[] = leaveRows.map((row) => ({
            id: row.id,
            userId: row.userId,
            employee: row.employee || profile?.full_name || 'Me',
            dept: row.dept || departmentDisplayName(deptCode),
            type: row.type,
            dates: row.dates,
            days: row.days,
            reason: row.reason,
            status: row.status,
            created: row.createdAt,
          }));
          if (isCancelled()) return;
          setMyLeaves(rows);
        } else if (view === 'me-requests') {
          const requestRows = await crmStore
            .getWorkspaceInternalRequests({ userId: user?.id })
            .catch(() => []);
          const rows: WorkspaceRequestItem[] = requestRows.map((row) => ({
            id: row.id,
            userId: row.userId,
            employee: row.employee,
            dept: row.dept,
            type: row.type,
            subject: row.subject,
            status: row.status,
            created: row.created,
          }));
          if (isCancelled()) return;
          setMyRequests(rows);
        }
      } catch (err: unknown) {
        if (!isCancelled() && view === 'admin-overview') {
          setOverviewError(
            err instanceof Error ? err.message : 'Unable to load overview data.',
          );
        }
      } finally {
        if (!isCancelled()) setLoading(false);
      }
    },
    [view, user?.id, profile, deptCode],
  );

  useEffect(() => {
    let active = true;
    void loadWorkspaceData(() => !active);

    if (view !== 'admin-overview') {
      return () => {
        active = false;
      };
    }

    const refreshOverview = () => {
      if (active) void loadWorkspaceData(() => !active);
    };
    window.addEventListener('crm-data-updated', refreshOverview);
    window.addEventListener('cms-data-updated', refreshOverview);
    window.addEventListener('storage', refreshOverview);

    return () => {
      active = false;
      window.removeEventListener('crm-data-updated', refreshOverview);
      window.removeEventListener('cms-data-updated', refreshOverview);
      window.removeEventListener('storage', refreshOverview);
    };
  }, [loadWorkspaceData, view]);

  // -------------------------------------------------------------------------
  // ADMIN OVERVIEW
  // -------------------------------------------------------------------------
  if (view === 'admin-overview') {
    const adminOverviewVisibility = resolveAdminOverviewVisibility(profile);
    const summaryInput: AdminOverviewSummaryInput = {
      profiles,
      clients,
      deals,
      leads,
      handoffs,
      dailyLogs,
      leaves: leaveQueue,
      requests: allRequests.map((request) => ({
        ...request,
        employee: request.employee || 'Employee',
      })),
      blogs: cmsBlogs,
      careers: cmsCareers,
      applications: cmsApplications,
      partnerLogos: cmsPartners,
      partnerReviews: cmsReviews,
      partnerProfiles: cmsPartnerProfiles,
      tickets: cmsTickets,
      inquiries: cmsInquiries,
      consultations: cmsConsultations,
      productQueries: cmsProductQueries,
      emailRequests,
    };
    const scopedSummaryInput = scopeAdminOverviewSummaryInput(summaryInput, profile);
    const sectionMap = buildAdminOverviewSectionMap(scopedSummaryInput, {
      viewerProfile: profile,
    });
    const adminOverviewSections = adminOverviewVisibility.visibleSections.map(
      (sectionKey: AdminOverviewSectionKey) => ({
        ...sectionMap[sectionKey],
        employeeDirectoryVisible: adminOverviewVisibility.canViewEmployeeDirectory,
      }),
    );

    const operationalDeptCounts = DEPARTMENTS.filter((d) => d.code !== 'admin').map((d) => ({
      ...d,
      adminDashboardPath: adminDashboardSlugForDepartment(d.code)
        ? ADMIN_DEPARTMENT_CONFIGS[adminDashboardSlugForDepartment(d.code)].adminDashboardPath
        : '/admin',
      count: profiles.filter(
        (p) => normalizeDepartmentCode(p.department_code ?? p.role) === d.code && p.status === 'active'
      ).length,
    }));
    const wonValue = deals
      .filter((d) => d.stage === 'won')
      .reduce((sum, d) => sum + (d.deal_value_npr || d.deal_value || 0), 0);
    const pendingHandoffs = handoffs.filter((h) => h.status !== 'completed').length;

    const myHomePath = departmentHomePath(deptCode);
    const myDeptName = departmentDisplayName(deptCode);
    const viewerEmail = (profile?.email || '').trim().toLowerCase();
    const viewerNameKey = (profile?.full_name || profile?.fullName || '').trim().toLowerCase();

    const scopedPendingLeaves = scopedSummaryInput.leaves.filter(
      (leave) => leave.status === 'pending',
    ).length;
    const scopedOpenRequests = scopedSummaryInput.requests.filter(
      (req) => req.status === 'open' || req.status === 'pending',
    ).length;

    const ownQueueSummary = (() => {
      if (deptCode === 'sales') {
        const openLeads = scopedSummaryInput.leads.filter(
          (l) => l.status !== 'converted' && l.status !== 'disqualified',
        ).length;
        return {
          label: 'Open Leads',
          value: openLeads,
          subtext: `${scopedSummaryInput.clients.length} clients`,
          to: '/leads/pipeline',
        };
      }
      if (deptCode === 'marketing') {
        const myBlogs = scopedSummaryInput.blogs.filter(
          (b) =>
            b.author_id === user?.id ||
            (b.author_email || '').trim().toLowerCase() === viewerEmail ||
            (b.author_name || '').trim().toLowerCase() === viewerNameKey,
        );
        return {
          label: 'Authored Blogs',
          value: myBlogs.length,
          subtext: `${myBlogs.filter((b) => b.status === 'published').length} published`,
          to: '/marketing/blogs',
        };
      }
      if (deptCode === 'hr') {
        return {
          label: 'Assigned Applications',
          value: scopedSummaryInput.applications.length,
          subtext: 'Candidate queue',
          to: '/hr/applications',
        };
      }
      if (deptCode === 'finance') {
        const accountsPending = scopedSummaryInput.handoffs.filter(
          (h) => h.department === 'accounts' && h.status !== 'completed',
        ).length;
        return {
          label: 'Open Billing Handoffs',
          value: accountsPending,
          subtext: 'Accounts queue',
          to: '/handoff?tab=accounts',
        };
      }
      const openTickets = scopedSummaryInput.tickets.filter(
        (t) => t.status !== 'resolved' && t.status !== 'closed',
      ).length;
      return {
        label: 'Assigned Tickets',
        value: openTickets,
        subtext: `${scopedSummaryInput.inquiries.length} inquiries`,
        to: '/support/tickets',
      };
    })();

    const teamQueueSummary = (() => {
      if (deptCode === 'sales') {
        return {
          label: 'Active Pipeline Leads',
          value: scopedSummaryInput.leads.filter((l) => l.status !== 'converted').length,
          subtext: `${scopedSummaryInput.clients.length} team clients`,
          to: '/leads/pipeline',
        };
      }
      if (deptCode === 'marketing') {
        const publishedBlogs = scopedSummaryInput.blogs.filter(
          (b) => b.status === 'published',
        ).length;
        return {
          label: 'Department Blogs',
          value: scopedSummaryInput.blogs.length,
          subtext: `${publishedBlogs} published`,
          to: '/marketing/blogs',
        };
      }
      if (deptCode === 'hr') {
        return {
          label: 'Applications Queue',
          value: scopedSummaryInput.applications.length,
          subtext: 'Recruitment pipeline',
          to: '/hr/applications',
        };
      }
      if (deptCode === 'finance') {
        return {
          label: 'Accounts Handoffs',
          value: scopedSummaryInput.handoffs.filter((h) => h.department === 'accounts').length,
          subtext: 'Billing queue',
          to: '/handoff?tab=accounts',
        };
      }
      return {
        label: 'Team Tickets & Inquiries',
        value: scopedSummaryInput.tickets.length,
        subtext: `${scopedSummaryInput.inquiries.length} inquiries`,
        to: '/support/tickets',
      };
    })();

    return (
      <div className="crm-page">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {adminOverviewVisibility.title}
              </h2>
              <span
                className={`crm-badge ${
                  adminOverviewVisibility.orgRole === 'admin'
                    ? 'crm-badge-blue'
                    : adminOverviewVisibility.orgRole === 'team_lead'
                      ? 'crm-badge-amber'
                      : 'crm-badge-neutral'
                }`}
              >
                {adminOverviewVisibility.orgRole === 'admin'
                  ? 'Organization Scope'
                  : adminOverviewVisibility.orgRole === 'team_lead'
                    ? 'Team Lead Scope'
                    : 'Employee Scope'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {adminOverviewVisibility.scopeDescription}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadWorkspaceData()}
              disabled={loading}
              className="crm-btn-secondary h-8"
              title="Refresh overview"
            >
              <ArrowClockwise
                aria-hidden="true"
                weight="bold"
                size={13}
                className={loading ? 'animate-spin' : ''}
              />
              <span>Refresh</span>
            </button>

            {adminOverviewVisibility.canViewOrgWide ? (
              <>
                <Link to="/team" className="crm-btn-secondary h-8">
                  <span>Team Controls</span>
                </Link>
                <Link to="/admin/team" className="crm-btn-primary h-8">
                  <span>Manage Employees</span>
                  <ArrowRight aria-hidden="true" weight="bold" size={12} />
                </Link>
              </>
            ) : adminOverviewVisibility.orgRole === 'team_lead' ? (
              <>
                <Link to="/team" className="crm-btn-secondary h-8">
                  <span>My Team &amp; Targets</span>
                </Link>
                <Link to={myHomePath} className="crm-btn-primary h-8">
                  <span>Open {myDeptName}</span>
                  <ArrowRight aria-hidden="true" weight="bold" size={12} />
                </Link>
              </>
            ) : (
              <>
                <Link to="/profile" className="crm-btn-secondary h-8">
                  <span>My Profile</span>
                </Link>
                <Link to={myHomePath} className="crm-btn-primary h-8">
                  <span>Open {myDeptName}</span>
                  <ArrowRight aria-hidden="true" weight="bold" size={12} />
                </Link>
              </>
            )}
          </div>
        </div>

        {overviewError && (
          <div
            role="alert"
            className="crm-card border-rose-200 bg-rose-50/70 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-800"
          >
            <span>{overviewError}</span>
            <button
              type="button"
              onClick={() => void loadWorkspaceData()}
              className="crm-btn-secondary h-7 text-xs"
            >
              Retry
            </button>
          </div>
        )}

        {loading ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="h-24 crm-skeleton" />
              <div className="h-24 crm-skeleton" />
              <div className="h-24 crm-skeleton" />
              <div className="h-24 crm-skeleton" />
            </div>
            <div className="h-56 crm-skeleton" />
          </div>
        ) : (
          <>
            {adminOverviewVisibility.canViewOrgWide ? (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                  <Link to="/admin/team" className="crm-kpi-card group">
                    <span className="crm-kpi-label">Active Employees</span>
                    <div className="mt-2 crm-kpi-value">
                      {profiles.filter((p) => p.status === 'active').length}
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span>{operationalDeptCounts.length} departments</span>
                      <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                        Team <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
                      </span>
                    </div>
                  </Link>

                  <Link to="/admin/sales/clients" className="crm-kpi-card group">
                    <span className="crm-kpi-label">Clients</span>
                    <div className="mt-2 crm-kpi-value">{clients.length}</div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span>{deals.length} deals</span>
                      <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                        Directory <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
                      </span>
                    </div>
                  </Link>

                  <Link to="/admin/sales/dashboard" className="crm-kpi-card group">
                    <span className="crm-kpi-label">Won Sales</span>
                    <div className="mt-2 crm-kpi-value">
                      {formatCurrency(wonValue, CurrencyCode.NPR)}
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span>Confirmed revenue</span>
                      <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                        Sales <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
                      </span>
                    </div>
                  </Link>

                  <Link to="/handoff" className="crm-kpi-card group">
                    <span className="crm-kpi-label">Open Handoffs</span>
                    <div className="mt-2 crm-kpi-value">{pendingHandoffs}</div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span>Delivery &amp; billing</span>
                      <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                        Queue <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
                      </span>
                    </div>
                  </Link>
                </div>

                <div className="crm-card overflow-hidden">
                  <div className="crm-section-header">
                    <div>
                      <h2 className="crm-section-title">All-Department Progress Overview</h2>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Click any department card to open its dashboard.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Link to="/team" className="crm-btn-secondary h-8">
                        <span>Team Controls</span>
                      </Link>
                      <Link to="/admin/team" className="crm-btn-primary h-8">
                        <span>Manage Employees</span>
                        <ArrowRight aria-hidden="true" weight="bold" size={12} />
                      </Link>
                    </div>
                  </div>

                  <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
                    {operationalDeptCounts.map((d) => (
                      <Link key={d.code} to={d.adminDashboardPath} className="crm-kpi-card group">
                        <span className="crm-kpi-label">{d.name}</span>
                        <div className="mt-2 crm-kpi-value">{d.count}</div>
                        <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                          <span>{d.count === 1 ? 'Employee' : 'Employees'}</span>
                          <ArrowUpRight
                            aria-hidden="true"
                            weight="bold"
                            size={12}
                            className="text-blue-600 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                          />
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              </>
            ) : adminOverviewVisibility.orgRole === 'team_lead' ? (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                <Link to="/team" className="crm-kpi-card group">
                  <span className="crm-kpi-label">Active Team Members</span>
                  <div className="mt-2 crm-kpi-value">
                    {scopedSummaryInput.profiles.filter((p) => p.status === 'active').length}
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span>{myDeptName}</span>
                    <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                      Team <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
                    </span>
                  </div>
                </Link>

                <Link to={teamQueueSummary.to} className="crm-kpi-card group">
                  <span className="crm-kpi-label">{teamQueueSummary.label}</span>
                  <div className="mt-2 crm-kpi-value">{teamQueueSummary.value}</div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span>{teamQueueSummary.subtext}</span>
                    <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                      Open <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
                    </span>
                  </div>
                </Link>

                <Link
                  to={deptCode === 'hr' ? '/hr/leave' : '/team'}
                  className="crm-kpi-card group"
                >
                  <span className="crm-kpi-label">Team Pending Leaves</span>
                  <div className="mt-2 crm-kpi-value">{scopedPendingLeaves}</div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span>{scopedSummaryInput.leaves.length} total</span>
                    <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                      Review <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
                    </span>
                  </div>
                </Link>

                <Link to="/me/requests" className="crm-kpi-card group">
                  <span className="crm-kpi-label">Open Team Requests</span>
                  <div className="mt-2 crm-kpi-value">{scopedOpenRequests}</div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span>{scopedSummaryInput.requests.length} total</span>
                    <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                      Queue <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
                    </span>
                  </div>
                </Link>
              </div>
            ) : (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                <Link to={myHomePath} className="crm-kpi-card group">
                  <span className="crm-kpi-label">My Department</span>
                  <div className="mt-2 text-base font-bold text-slate-900 truncate">
                    {myDeptName}
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span>{orgRoleDisplayName(resolveOrgRole(profile))}</span>
                    <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                      Portal <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
                    </span>
                  </div>
                </Link>

                <Link to={ownQueueSummary.to} className="crm-kpi-card group">
                  <span className="crm-kpi-label">{ownQueueSummary.label}</span>
                  <div className="mt-2 crm-kpi-value">{ownQueueSummary.value}</div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span>{ownQueueSummary.subtext}</span>
                    <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                      Open <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
                    </span>
                  </div>
                </Link>

                <Link to="/me/leave" className="crm-kpi-card group">
                  <span className="crm-kpi-label">My Leave</span>
                  <div className="mt-2 crm-kpi-value">{scopedSummaryInput.leaves.length}</div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span>{scopedPendingLeaves} pending</span>
                    <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                      Apply <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
                    </span>
                  </div>
                </Link>

                <Link to="/me/requests" className="crm-kpi-card group">
                  <span className="crm-kpi-label">My Requests</span>
                  <div className="mt-2 crm-kpi-value">{scopedSummaryInput.requests.length}</div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span>{scopedOpenRequests} open</span>
                    <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                      View <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
                    </span>
                  </div>
                </Link>
              </div>
            )}

            {/* Role-Scoped Grouped Summary (Admin = all 7 Â· Team Lead = own dept + workspace Â· Employee = personal workspace) */}
            <AdminGroupedSummarySection
              title={adminOverviewVisibility.title}
              description={adminOverviewVisibility.scopeDescription}
              sections={adminOverviewSections}
              hideHeader
            />

            {/* Admin-only audit trail */}
            {adminOverviewVisibility.canViewOrgWide && (
              <div className="crm-card overflow-hidden">
                <div className="crm-section-header">
                  <h2 className="crm-section-title">Recent Activity</h2>
                  <Link
                    to="/admin/audit-security"
                    className="text-xs font-semibold text-blue-600 hover:underline"
                  >
                    View all
                  </Link>
                </div>
                {auditLogs.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">No recent activity.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="crm-table">
                      <thead>
                        <tr>
                          <th>Action</th>
                          <th>Table</th>
                          <th className="text-right">Date</th>
                        </tr>
                      </thead>
                      <tbody>
                        {auditLogs.map((log) => (
                          <tr key={String(log.id)}>
                            <td>
                              <span className="crm-badge crm-badge-neutral">{log.action}</span>
                            </td>
                            <td className="font-mono text-[11px] text-slate-700">
                              {log.table_name}
                            </td>
                            <td className="text-right font-mono text-[11px] tabular-nums text-slate-500">
                              {new Date(log.created_at).toLocaleDateString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // ADMIN PERMISSIONS MATRIX
  // -------------------------------------------------------------------------
  if (view === 'admin-permissions') {
    return (
      <div className="crm-page">
        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <h2 className="crm-section-title">
              Permissions Matrix <span className="ml-1 font-normal text-xs text-slate-400 tabular-nums">({permissions.length})</span>
            </h2>
          </div>

          {loading ? (
            <div className="p-4 space-y-2.5">
              <div className="h-9 crm-skeleton" />
              <div className="h-9 crm-skeleton" />
              <div className="h-9 crm-skeleton" />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Permission</th>
                    {departments.map((d) => (
                      <th key={d.code} className="text-center">
                        {d.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {permissions.map((perm) => (
                    <tr key={perm.code}>
                      <td className="font-mono text-[11px] font-medium text-slate-800">{perm.code}</td>
                      {departments.map((d) => {
                        const granted = DEFAULT_DEPARTMENT_PERMISSIONS[d.code]?.includes(
                          perm.code as never,
                        );
                        return (
                          <td key={d.code} className="text-center">
                            {granted ? (
                              <span className="crm-badge crm-badge-emerald">Allowed</span>
                            ) : (
                              <span className="text-slate-300">â€”</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // SALES PARTNER ONBOARDING
  // -------------------------------------------------------------------------
  if (view === 'sales-partner-onboarding') {
    return (
      <div className="crm-page">
        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <h2 className="crm-section-title">Partner Onboarding</h2>
            <Link to="/clients" className="crm-btn-secondary h-8">
              <span>View Clients</span>
              <ArrowRight aria-hidden="true" weight="bold" size={12} />
            </Link>
          </div>
          {cmsPartners.length === 0 ? (
            <div className="crm-empty py-10">
              <p className="text-xs text-slate-500">No partners onboarded yet.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Partner</th>
                    <th>Added</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {cmsPartners.map((p) => (
                    <tr key={p.id}>
                      <td className="font-semibold text-slate-900">{p.name}</td>
                      <td className="font-mono text-[11px] tabular-nums text-slate-500">
                        {new Date(p.created_at).toLocaleDateString()}
                      </td>
                      <td>
                        <span className="crm-badge crm-badge-emerald">Active</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // DIGITAL MARKETING WORKSPACE
  // -------------------------------------------------------------------------
  if (view.startsWith('marketing-')) {
    const publishedCount = cmsBlogs.filter((b) => b.status === 'published').length;
    const reviewCount = cmsBlogs.filter((b) => b.status === 'awaiting_approval').length;
    const activeRolesCount = cmsCareers.filter((c) => c.is_active).length;

    return (
      <div className="crm-page">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Link
            to="/marketing/blogs"
            className={`crm-kpi-card group ${view === 'marketing-blogs' ? 'crm-kpi-card-active' : ''}`}
          >
            <span className="crm-kpi-label">Blog Posts</span>
            <div className="mt-2 crm-kpi-value">{cmsBlogs.length}</div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>{publishedCount} published Â· {reviewCount} in review</span>
              <span className="inline-flex items-center gap-0.5 shrink-0 font-medium text-blue-600">
                Blogs <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </Link>

          <Link
            to="/marketing/careers"
            className={`crm-kpi-card group ${view === 'marketing-careers' ? 'crm-kpi-card-active' : ''}`}
          >
            <span className="crm-kpi-label">Open Roles</span>
            <div className="mt-2 crm-kpi-value">{cmsCareers.length}</div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>{activeRolesCount} active postings</span>
              <span className="inline-flex items-center gap-0.5 shrink-0 font-medium text-blue-600">
                Careers <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </Link>

          <Link
            to="/marketing/partners"
            className={`crm-kpi-card group ${view === 'marketing-partners' ? 'crm-kpi-card-active' : ''}`}
          >
            <span className="crm-kpi-label">Partner Listings</span>
            <div className="mt-2 crm-kpi-value">{cmsPartners.length}</div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>Live website logos</span>
              <span className="inline-flex items-center gap-0.5 shrink-0 font-medium text-blue-600">
                Partners <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </Link>
        </div>

        {(view === 'marketing-home' || view === 'marketing-blogs') && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Blog Posts</h2>
              <div className="flex items-center gap-2">
                <Link to="/marketing/blogs" className="crm-btn-secondary h-8">
                  <span>All Posts</span>
                </Link>
                <Link to="/marketing/blogs/new" className="crm-btn-primary h-8">
                  <span>New Blog Post</span>
                  <ArrowRight aria-hidden="true" weight="bold" size={12} />
                </Link>
              </div>
            </div>
            {cmsBlogs.length === 0 ? (
              <div className="crm-empty py-10">
                <p className="text-xs text-slate-500">No blog posts yet.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Title</th>
                      <th>Author</th>
                      <th>Updated</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cmsBlogs.map((b) => (
                      <tr key={b.id}>
                        <td className="font-semibold text-slate-900">
                          <Link to={`/marketing/blogs/${b.id}`} className="hover:text-blue-600 hover:underline">
                            {b.title}
                          </Link>
                        </td>
                        <td>{b.author_name}</td>
                        <td className="font-mono text-[11px] tabular-nums text-slate-500">
                          {new Date(b.created_at).toLocaleDateString()}
                        </td>
                        <td>
                          <span
                            className={`crm-badge capitalize ${
                              b.status === 'published'
                                ? 'crm-badge-emerald'
                                : b.status === 'awaiting_approval'
                                  ? 'crm-badge-amber'
                                  : 'crm-badge-neutral'
                            }`}
                          >
                            {b.status.replace('_', ' ')}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {(view === 'marketing-home' || view === 'marketing-careers') && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Open Roles</h2>
              <div className="flex items-center gap-2">
                <Link to="/marketing/careers" className="crm-btn-secondary h-8">
                  <span>All Roles</span>
                </Link>
                <Link to="/marketing/careers/new" className="crm-btn-primary h-8">
                  <span>New Job Opening</span>
                  <ArrowRight aria-hidden="true" weight="bold" size={12} />
                </Link>
              </div>
            </div>
            {cmsCareers.length === 0 ? (
              <div className="crm-empty py-10">
                <p className="text-xs text-slate-500">No open roles yet.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Position</th>
                      <th>Type</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cmsCareers.map((c) => (
                      <tr key={c.id}>
                        <td className="font-semibold text-slate-900">
                          <Link to={`/marketing/careers/${c.id}`} className="hover:text-blue-600 hover:underline">
                            {c.title}
                          </Link>
                        </td>
                        <td>{c.type}</td>
                        <td>
                          <span className={`crm-badge ${c.is_active ? 'crm-badge-emerald' : 'crm-badge-amber'}`}>
                            {c.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {view === 'marketing-partners' && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Partner Listings</h2>
            </div>
            {cmsPartners.length === 0 ? (
              <div className="crm-empty py-10">
                <p className="text-xs text-slate-500">No partner listings yet.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Partner</th>
                      <th>Added</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cmsPartners.map((p) => (
                      <tr key={p.id}>
                        <td className="font-semibold text-slate-900">{p.name}</td>
                        <td className="font-mono text-[11px] tabular-nums text-slate-500">
                          {new Date(p.created_at).toLocaleDateString()}
                        </td>
                        <td>
                          <span className="crm-badge crm-badge-emerald">Published</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // HUMAN RESOURCES WORKSPACE
  // -------------------------------------------------------------------------
  if (view.startsWith('hr-')) {
    const activeCount = profiles.filter((p) => p.status === 'active').length;
    const pendingLeaves = leaveQueue.filter((l) => l.status === 'pending').length;
    const hrGranted = resolvePermissions(profile);
    const canApproveLeave = hasPermission(hrGranted, PERMISSIONS.LEAVE_APPROVE);
    const canCreateRequest = hasPermission(
      hrGranted,
      [PERMISSIONS.EMAIL_REQUEST_CREATE, PERMISSIONS.EMPLOYEE_EDIT_HR],
      'any'
    );

    return (
      <div className="crm-page">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Link
            to="/hr/employees"
            className={`crm-kpi-card group ${view === 'hr-employees' ? 'crm-kpi-card-active' : ''}`}
          >
            <span className="crm-kpi-label">Active Employees</span>
            <div className="mt-2 crm-kpi-value">{activeCount}</div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>Directory</span>
              <span className="inline-flex items-center gap-0.5 shrink-0 font-medium text-blue-600">
                View <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </Link>

          <Link
            to="/hr/leave"
            className={`crm-kpi-card group ${view === 'hr-leave' ? 'crm-kpi-card-active' : ''}`}
          >
            <span className="crm-kpi-label">Pending Leave</span>
            <div className="mt-2 crm-kpi-value">{pendingLeaves}</div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>Needs review</span>
              <span className="inline-flex items-center gap-0.5 shrink-0 font-medium text-blue-600">
                Review <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </Link>

          <Link
            to="/hr/applications"
            className={`crm-kpi-card group ${view === 'hr-applications' ? 'crm-kpi-card-active' : ''}`}
          >
            <span className="crm-kpi-label">Job Applications</span>
            <div className="mt-2 crm-kpi-value">{cmsApplications.length}</div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>Active candidates</span>
              <span className="inline-flex items-center gap-0.5 shrink-0 font-medium text-blue-600">
                Candidates <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </Link>
        </div>

        {(view === 'hr-home' || view === 'hr-employees') && (
          <>
            <div className="crm-card overflow-hidden">
              <div className="crm-section-header flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <EnvelopeSimple weight="duotone" size={18} className="text-blue-600" />
                  <h2 className="crm-section-title">
                    New Hire Email Requests{' '}
                    <span className="ml-1 font-normal text-xs text-slate-400 tabular-nums">
                      ({emailRequests.length})
                    </span>
                  </h2>
                </div>
                {canCreateRequest && (
                  <button
                    type="button"
                    onClick={() => setIsRequestEmailOpen(true)}
                    className="crm-btn-primary h-8"
                  >
                    <Plus aria-hidden="true" weight="bold" size={14} />
                    <span>Request Company Email</span>
                  </button>
                )}
              </div>

              {emailRequests.length === 0 ? (
                <div className="crm-empty py-8">
                  <p className="text-xs text-slate-500">
                    No email requests yet. Submit a request when a new employee is hired so Admin can
                    provision their company email and send welcome credentials.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="crm-table">
                    <thead>
                      <tr>
                        <th>Employee Name</th>
                        <th>New Company Email</th>
                        <th>Personal Email (Welcome Mail)</th>
                        <th>Department</th>
                        <th>Status</th>
                        <th className="text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {emailRequests.map((req) => (
                        <tr key={req.id}>
                          <td>
                            <div className="font-semibold text-slate-900">{req.full_name}</div>
                            <div className="text-[11px] text-slate-500">{req.job_title || 'New Hire'}</div>
                          </td>
                          <td className="font-mono text-[11px] text-slate-800">
                            {req.provisioned_email || req.requested_company_email || 'â€”'}
                          </td>
                          <td className="text-xs text-slate-600">{req.personal_email}</td>
                          <td>
                            <span className="crm-badge crm-badge-neutral">
                              {departmentDisplayName(req.department_code)}
                            </span>
                          </td>
                          <td>
                            <span
                              className={`crm-badge capitalize ${
                                req.status === 'provisioned'
                                  ? 'crm-badge-emerald'
                                  : req.status === 'pending'
                                    ? 'crm-badge-amber'
                                    : req.status === 'rejected'
                                      ? 'crm-badge-rose'
                                      : 'crm-badge-neutral'
                              }`}
                            >
                              {req.status}
                            </span>
                          </td>
                          <td className="text-right">
                            {req.status === 'pending' && canCreateRequest ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await crmStore.cancelEmailProvisioningRequest(req.id);
                                    const updated = await crmStore.getEmailProvisioningRequests();
                                    setEmailRequests(updated);
                                    showToast('Email request cancelled', 'info');
                                  } catch (err) {
                                    showToast(
                                      err instanceof Error ? err.message : 'Failed to cancel request',
                                      'error'
                                    );
                                  }
                                }}
                                className="crm-btn-secondary h-7 px-2 text-xs"
                              >
                                Cancel
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">
                                {req.status === 'provisioned'
                                  ? `Mail: ${req.welcome_email_status.replace('_', ' ')}`
                                  : req.rejection_reason || 'â€”'}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="crm-card overflow-hidden">
              <div className="crm-section-header">
                <h2 className="crm-section-title">
                  Employee Directory <span className="ml-1 font-normal text-xs text-slate-400 tabular-nums">({profiles.length})</span>
                </h2>
              </div>
              {loading ? (
                <div className="p-4 space-y-2.5">
                  <div className="h-9 crm-skeleton" />
                  <div className="h-9 crm-skeleton" />
                  <div className="h-9 crm-skeleton" />
                </div>
              ) : profiles.length === 0 ? (
                <div className="crm-empty py-10">
                  <p className="text-xs text-slate-500">No employees found.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="crm-table">
                    <thead>
                      <tr>
                        <th>Employee</th>
                        <th>Email</th>
                        <th>Department</th>
                        <th>Title</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {profiles.map((p) => (
                        <tr key={p.id}>
                          <td className="font-semibold text-slate-900">{p.full_name}</td>
                          <td>{p.email}</td>
                          <td>{departmentDisplayName(resolveDepartmentCode(p))}</td>
                          <td className="text-slate-500">{p.job_title || 'â€”'}</td>
                          <td>
                            <span
                              className={`crm-badge capitalize ${
                                p.status === 'active' ? 'crm-badge-emerald' : 'crm-badge-neutral'
                              }`}
                            >
                              {p.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <RequestEmailModal
              isOpen={isRequestEmailOpen}
              onClose={() => setIsRequestEmailOpen(false)}
              onCreated={async () => {
                const updated = await crmStore.getEmailProvisioningRequests().catch(() => []);
                setEmailRequests(updated);
              }}
            />
          </>
        )}

        {(view === 'hr-home' || view === 'hr-leave') && canApproveLeave && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Leave Approvals</h2>
            </div>
            {leaveQueue.length === 0 ? (
              <div className="crm-empty py-10">
                <p className="text-xs text-slate-500">No pending leave requests.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Department</th>
                      <th>Leave Type</th>
                      <th>Dates</th>
                      <th className="text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaveQueue.map((item) => (
                      <tr key={item.id}>
                        <td className="font-semibold text-slate-900">{item.employee}</td>
                        <td>{item.dept}</td>
                        <td>{item.type}</td>
                        <td className="tabular-nums text-slate-600">
                          {item.dates} ({item.days}d)
                        </td>
                        <td className="text-right">
                          {item.status === 'pending' ? (
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={async () => {
                                  if (item.userId && user?.id && item.userId === user.id) {
                                    showToast('Self-approval is not allowed for your own leave request.', 'error');
                                    return;
                                  }
                                  try {
                                    await crmStore.decideWorkspaceLeaveRequest(item.id, 'approved');
                                    setLeaveQueue((prev) =>
                                      prev.map((l) =>
                                        l.id === item.id ? { ...l, status: 'approved' } : l,
                                      ),
                                    );
                                    showToast(`Approved leave for ${item.employee}`, 'success');
                                  } catch (err) {
                                    showToast(
                                      err instanceof Error ? err.message : 'Failed to approve leave',
                                      'error',
                                    );
                                  }
                                }}
                                className="crm-btn-primary h-7 px-2.5 text-[11px]"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  if (item.userId && user?.id && item.userId === user.id) {
                                    showToast('Self-approval is not allowed for your own leave request.', 'error');
                                    return;
                                  }
                                  try {
                                    await crmStore.decideWorkspaceLeaveRequest(item.id, 'rejected');
                                    setLeaveQueue((prev) =>
                                      prev.map((l) =>
                                        l.id === item.id ? { ...l, status: 'rejected' } : l,
                                      ),
                                    );
                                    showToast(`Rejected leave for ${item.employee}`, 'info');
                                  } catch (err) {
                                    showToast(
                                      err instanceof Error ? err.message : 'Failed to reject leave',
                                      'error',
                                    );
                                  }
                                }}
                                className="crm-btn-secondary h-7 px-2.5 text-[11px]"
                              >
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span
                              className={`crm-badge capitalize ${
                                item.status === 'approved' ? 'crm-badge-emerald' : 'crm-badge-rose'
                              }`}
                            >
                              {item.status}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {view === 'hr-applications' && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Job Applications</h2>
            </div>
            {cmsApplications.length === 0 ? (
              <div className="crm-empty py-10">
                <p className="text-xs text-slate-500">No job applications yet.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Candidate</th>
                      <th>Position</th>
                      <th>Applied</th>
                      <th>Stage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cmsApplications.map((app) => (
                      <tr key={app.id}>
                        <td className="font-semibold text-slate-900">{app.full_name}</td>
                        <td>{app.careers?.title || 'Open Role'}</td>
                        <td className="font-mono text-[11px] tabular-nums text-slate-500">
                          {new Date(app.created_at).toLocaleDateString()}
                        </td>
                        <td>
                          <span className="crm-badge crm-badge-blue">{app.status || 'New'}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // FINANCE & SUPPORT WORKSPACES
  // -------------------------------------------------------------------------
  if (view.startsWith('finance-') || view.startsWith('support-')) {
    const isFin = view.startsWith('finance-');
    const totalBilled = handoffs.reduce((s, h) => s + (h.invoice_amount_npr || 0), 0);
    const billingItems = handoffs.filter((h) => h.department === 'accounts');
    const awsItems = handoffs.filter((h) => Boolean(h.aws_account_id) || h.business_line === 'Digo Solution');

    return (
      <div className="crm-page">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Link
            to={isFin ? '/handoff?tab=accounts' : '/support/tickets'}
            className={`crm-kpi-card group ${!isFin && view === 'support-tickets' ? 'crm-kpi-card-active' : ''}`}
          >
            <span className="crm-kpi-label">{isAdmin ? 'Department Queue' : 'Assigned to Me'}</span>
            <div className="mt-2 crm-kpi-value">{handoffs.length}</div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>{isFin ? 'Billing items' : 'Delivery & support'}</span>
              <span className="inline-flex items-center gap-0.5 shrink-0 font-medium text-blue-600">
                {isFin ? 'Queue' : 'Tickets'} <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </Link>

          <Link
            to={isFin ? '/finance/billing' : '/handoff?tab=ops&status=open'}
            className={`crm-kpi-card group ${isFin && view === 'finance-billing' ? 'crm-kpi-card-active' : ''}`}
          >
            <span className="crm-kpi-label">{isFin ? 'Tracked Billing' : 'Pending Actions'}</span>
            <div className="mt-2 crm-kpi-value">
              {isFin
                ? formatCurrency(totalBilled, CurrencyCode.NPR)
                : handoffs.filter((h) => h.status !== 'completed').length}
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>{isFin ? 'Gross invoices' : 'Open tasks'}</span>
              <span className="inline-flex items-center gap-0.5 shrink-0 font-medium text-blue-600">
                {isFin ? 'Billing' : 'Open'} <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </Link>

          <Link
            to={isFin ? '/handoff?tab=accounts&status=completed' : '/handoff?tab=ops&status=completed'}
            className="crm-kpi-card group"
          >
            <span className="crm-kpi-label">Completed</span>
            <div className="mt-2 crm-kpi-value">
              {handoffs.filter((h) => h.status === 'completed').length}
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>Closed items</span>
              <span className="inline-flex items-center gap-0.5 shrink-0 font-medium text-blue-600">
                View <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </Link>
        </div>

        {/* Finance Sub-views */}
        {view === 'finance-billing' && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Invoices &amp; Tax Withholding</h2>
              <Link to="/handoff?tab=accounts" className="crm-btn-primary h-8">
                <span>Manage Billing</span>
                <ArrowRight aria-hidden="true" weight="bold" size={12} />
              </Link>
            </div>
            {billingItems.length === 0 ? (
              <div className="crm-empty py-10">
                <p className="text-xs text-slate-500">No invoices tracked yet.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Invoice</th>
                      <th>Company</th>
                      <th className="text-right">Gross (13% VAT)</th>
                      <th className="text-right">1.5% TDS</th>
                      <th>Payment</th>
                      <th>Due</th>
                    </tr>
                  </thead>
                  <tbody>
                    {billingItems.map((item) => (
                      <tr key={item.id}>
                        <td className="font-mono text-xs font-medium text-slate-900">
                          {item.invoice_number || 'Unbilled'}
                        </td>
                        <td className="font-semibold text-slate-800">{item.company_name}</td>
                        <td className="text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatCurrency(
                            item.invoice_amount_npr || Math.round(item.deal_value_npr * 1.13),
                            CurrencyCode.NPR
                          )}
                        </td>
                        <td className="text-right font-mono tabular-nums text-slate-600">
                          {formatCurrency(
                            item.tds_amount_npr || Math.round(item.deal_value_npr * 0.015),
                            CurrencyCode.NPR
                          )}
                        </td>
                        <td>
                          <span
                            className={`crm-badge capitalize ${
                              item.payment_status === 'paid' ? 'crm-badge-emerald' : 'crm-badge-amber'
                            }`}
                          >
                            {(item.payment_status || 'unbilled').replace('_', ' ')}
                          </span>
                        </td>
                        <td className="font-mono text-[11px] tabular-nums text-slate-500">
                          {item.due_date}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {view === 'finance-aws-cleaner' && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">AWS Linked Accounts &amp; Billing</h2>
              <Link to="/handoff?tab=accounts" className="crm-btn-secondary h-8">
                <span>Billing Queue</span>
                <ArrowRight aria-hidden="true" weight="bold" size={12} />
              </Link>
            </div>
            {awsItems.length === 0 ? (
              <div className="crm-empty py-10">
                <p className="text-xs text-slate-500">No AWS linked accounts in the current queue.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Company</th>
                      <th>AWS Account</th>
                      <th className="text-right">Deal Value</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {awsItems.map((item) => (
                      <tr key={item.id}>
                        <td className="font-semibold text-slate-900">{item.company_name}</td>
                        <td className="font-mono text-xs tabular-nums text-slate-600">
                          {item.aws_account_id || 'Pending ID'}
                        </td>
                        <td className="text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatCurrency(item.deal_value_npr, CurrencyCode.NPR)}
                        </td>
                        <td>
                          <span className="crm-badge crm-badge-neutral capitalize">
                            {item.status.replace('_', ' ')}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Support Sub-views */}
        {(view === 'support-tickets' || view === 'support-home') && !isFin && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Recent Partner Support Tickets</h2>
              <Link to="/support/tickets" className="crm-btn-primary h-8">
                <span>Open All Tickets</span>
                <ArrowRight aria-hidden="true" weight="bold" size={12} />
              </Link>
            </div>
            {cmsTickets.length === 0 ? (
              <div className="crm-empty py-8">
                <p className="text-xs text-slate-500">No support tickets yet.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Ticket</th>
                      <th>Subject</th>
                      <th>Partner</th>
                      <th>Priority</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cmsTickets.slice(0, 5).map((t) => (
                      <tr key={t.id}>
                        <td className="font-mono text-xs font-medium text-blue-700">
                          <Link to={`/support/tickets/${t.id}`} className="hover:underline">
                            {t.ticket_number}
                          </Link>
                        </td>
                        <td className="font-semibold text-slate-900">
                          <Link to={`/support/tickets/${t.id}`} className="hover:text-blue-600 hover:underline">
                            {t.subject}
                          </Link>
                        </td>
                        <td className="text-xs text-slate-600">
                          {t.partner_profiles?.company_name || t.assigned_admin_email || 'Unassigned'}
                        </td>
                        <td>
                          <span
                            className={`crm-badge capitalize ${
                              t.priority === 'urgent' || t.priority === 'high'
                                ? 'crm-badge-rose'
                                : t.priority === 'medium'
                                  ? 'crm-badge-amber'
                                  : 'crm-badge-neutral'
                            }`}
                          >
                            {t.priority}
                          </span>
                        </td>
                        <td>
                          <span
                            className={`crm-badge capitalize ${
                              t.status === 'resolved'
                                ? 'crm-badge-emerald'
                                : t.status === 'escalated'
                                  ? 'crm-badge-rose'
                                  : 'crm-badge-blue'
                            }`}
                          >
                            {t.status.replace(/_/g, ' ')}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {view === 'support-inquiries' && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Inquiries</h2>
            </div>
            {cmsInquiries.length === 0 ? (
              <div className="crm-empty py-10">
                <p className="text-xs text-slate-500">No inquiries yet.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Sender</th>
                      <th>Subject</th>
                      <th>Assignee</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cmsInquiries.map((inq) => (
                      <tr key={inq.id}>
                        <td className="font-semibold text-slate-900">{inq.name}</td>
                        <td>{inq.subject}</td>
                        <td>{inq.assigned_name || 'Unassigned'}</td>
                        <td>
                          <span className="crm-badge crm-badge-blue capitalize">{inq.status || 'new'}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {view === 'support-consultations' && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Consultations</h2>
            </div>
            {cmsConsultations.length === 0 ? (
              <div className="crm-empty py-10">
                <p className="text-xs text-slate-500">No consultations scheduled.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Client</th>
                      <th>Service</th>
                      <th>Date</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cmsConsultations.map((c) => (
                      <tr key={c.id}>
                        <td className="font-semibold text-slate-900">{c.full_name}</td>
                        <td>{c.service}</td>
                        <td className="font-mono text-[11px] tabular-nums text-slate-500">
                          {new Date(c.created_at).toLocaleDateString()}
                        </td>
                        <td>
                          <span
                            className={`crm-badge capitalize ${
                              c.status === 'completed' || c.status === 'scheduled'
                                ? 'crm-badge-emerald'
                                : 'crm-badge-amber'
                            }`}
                          >
                            {c.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {view === 'support-queries' && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Product Queries</h2>
            </div>
            {cmsProductQueries.length === 0 ? (
              <div className="crm-empty py-10">
                <p className="text-xs text-slate-500">No product queries yet.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Product / Plan</th>
                      <th>Sender</th>
                      <th>Summary</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cmsProductQueries.map((q) => (
                      <tr key={q.id}>
                        <td className="font-medium text-slate-800">{q.selected_plan || 'General'}</td>
                        <td className="font-semibold text-slate-900">{q.full_name}</td>
                        <td>{q.description}</td>
                        <td>
                          <span
                            className={`crm-badge capitalize ${
                              q.status === 'answered' ? 'crm-badge-emerald' : 'crm-badge-blue'
                            }`}
                          >
                            {q.status || 'new'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Shared Handoff Queue Summary */}
        {(view === 'finance-home' || view === 'support-home') && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">
                {isFin ? 'Billing Queue' : 'Delivery Handoffs'}
              </h2>
              <Link to="/handoff" className="crm-btn-primary h-8">
                <span>Open Queue</span>
                <ArrowRight aria-hidden="true" weight="bold" size={12} />
              </Link>
            </div>
            {loading ? (
              <div className="p-4 space-y-2.5">
                <div className="h-9 crm-skeleton" />
                <div className="h-9 crm-skeleton" />
              </div>
            ) : handoffs.length === 0 ? (
              <div className="crm-empty py-10">
                <p className="text-xs text-slate-500">No items assigned right now.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Task</th>
                      <th>Company</th>
                      <th>Due</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {handoffs.map((item) => (
                      <tr key={item.id}>
                        <td className="font-semibold text-slate-900">{item.title}</td>
                        <td>{item.company_name}</td>
                        <td className="font-mono text-[11px] tabular-nums text-slate-500">{item.due_date}</td>
                        <td>
                          <span className="crm-badge crm-badge-neutral capitalize">
                            {item.status.replace('_', ' ')}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // PERSONAL SELF-SERVICE: MY PROFILE / MY LEAVE / MY REQUESTS
  // -------------------------------------------------------------------------
  if (view === 'me-profile') {
    const granted = Array.from(resolvePermissions(profile));
    return (
      <div className="crm-page">
        <div className="crm-card p-5 space-y-5">
          <div className="flex items-center gap-3.5 pb-4 border-b border-slate-100">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-xs font-semibold text-white">
              {(profile?.full_name || 'U').slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 truncate">{profile?.full_name}</h2>
              <p className="text-xs text-slate-500 truncate">
                {profile?.email} Â· {departmentDisplayName(deptCode)}
                {profile?.job_title ? ` Â· ${profile.job_title}` : ''}
              </p>
            </div>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2.5">
              Permissions ({granted.length})
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {granted.map((code) => (
                <span key={code} className="crm-badge crm-badge-neutral font-mono">
                  {code}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (view === 'me-leave') {
    return (
      <div className="crm-page">
        <div className="crm-card p-5">
          <h2 className="crm-section-title pb-3 border-b border-slate-100">Request Leave</h2>
          <form
            className="mt-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
            onSubmit={async (e) => {
              e.preventDefault();
              const trimmed = leaveReason.trim();
              if (trimmed.length < 3) {
                showToast('Please enter a reason (at least 3 characters).', 'error');
                return;
              }
              try {
                const created = await crmStore.createWorkspaceLeaveRequest({
                  startDate: leaveStart,
                  endDate: leaveEnd,
                  reason: trimmed,
                  type: 'Annual Leave',
                });
                const newEntry: WorkspaceLeaveItem = {
                  id: created.id,
                  userId: created.userId,
                  employee: created.employee,
                  dept: created.dept,
                  type: created.type,
                  dates: created.dates,
                  days: created.days,
                  reason: created.reason,
                  status: created.status,
                };
                setMyLeaves((prev) => [newEntry, ...prev]);
              } catch (err) {
                showToast(
                  err instanceof Error ? err.message : 'Failed to submit leave request.',
                  'error',
                );
                return;
              }
              setLeaveReason('');
              showToast('Leave request submitted', 'success');
            }}
          >
            <div>
              <label htmlFor="leave-start" className="crm-label">Start Date</label>
              <input
                id="leave-start"
                type="date"
                value={leaveStart}
                onChange={(e) => setLeaveStart(e.target.value)}
                className="crm-input w-full tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="leave-end" className="crm-label">End Date</label>
              <input
                id="leave-end"
                type="date"
                value={leaveEnd}
                onChange={(e) => setLeaveEnd(e.target.value)}
                className="crm-input w-full tabular-nums"
              />
            </div>

            <div className="sm:col-span-2 flex gap-2 items-end">
              <div className="flex-1">
                <label htmlFor="leave-reason" className="crm-label">
                  Reason <span className="text-rose-500">*</span>
                </label>
                <input
                  id="leave-reason"
                  type="text"
                  required
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                  placeholder="Enter reason for leave..."
                  className="crm-input w-full"
                />
              </div>
              <button type="submit" className="crm-btn-primary shrink-0">
                Submit
              </button>
            </div>
          </form>
        </div>

        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <h2 className="crm-section-title">Leave History</h2>
          </div>
          {myLeaves.length === 0 ? (
            <div className="crm-empty py-10">
              <p className="text-xs text-slate-500">No leave requests submitted yet.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Dates</th>
                    <th>Reason</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {myLeaves.map((l) => (
                    <tr key={l.id}>
                      <td className="font-semibold text-slate-900">{l.type}</td>
                      <td className="font-mono text-[11px] tabular-nums text-slate-600">{l.dates}</td>
                      <td>{l.reason}</td>
                      <td>
                        <span
                          className={`crm-badge capitalize ${
                            l.status === 'approved'
                              ? 'crm-badge-emerald'
                              : l.status === 'rejected'
                                ? 'crm-badge-rose'
                                : 'crm-badge-amber'
                          }`}
                        >
                          {l.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (view === 'me-requests') {
    return (
      <div className="crm-page">
        <div className="crm-card p-5">
          <h2 className="crm-section-title pb-3 border-b border-slate-100">New Internal Request</h2>
          <form
            className="mt-4 flex flex-col sm:flex-row gap-2.5 sm:items-end"
            onSubmit={async (e) => {
              e.preventDefault();
              const trimmed = requestSubject.trim();
              if (trimmed.length < 3) {
                showToast('Please enter request details (at least 3 characters).', 'error');
                return;
              }
              try {
                const created = await crmStore.createWorkspaceInternalRequest({
                  subject: trimmed,
                  type: 'other',
                });
                const newReq: WorkspaceRequestItem = {
                  id: created.id,
                  userId: created.userId,
                  employee: created.employee,
                  dept: created.dept,
                  type: created.type,
                  subject: created.subject,
                  status: created.status,
                  created: created.created,
                };
                setMyRequests((prev) => [newReq, ...prev]);
              } catch (err) {
                showToast(
                  err instanceof Error ? err.message : 'Failed to submit request.',
                  'error',
                );
                return;
              }
              setRequestSubject('');
              showToast('Request submitted', 'success');
            }}
          >
            <div className="flex-1">
              <label htmlFor="internal-req-subject" className="crm-label">
                Request Details <span className="text-rose-500">*</span>
              </label>
              <input
                id="internal-req-subject"
                type="text"
                required
                value={requestSubject}
                onChange={(e) => setRequestSubject(e.target.value)}
                placeholder="Equipment, document, or system access..."
                className="crm-input w-full"
              />
            </div>
            <button type="submit" className="crm-btn-primary shrink-0">
              Submit Request
            </button>
          </form>
        </div>

        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <h2 className="crm-section-title">My Requests</h2>
          </div>
          {myRequests.length === 0 ? (
            <div className="crm-empty py-10">
              <p className="text-xs text-slate-500">No internal requests submitted yet.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Submitted</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {myRequests.map((r) => (
                    <tr key={r.id}>
                      <td className="font-semibold text-slate-900">{r.subject}</td>
                      <td className="font-mono text-[11px] tabular-nums text-slate-500">{r.created}</td>
                      <td>
                        <span className="crm-badge crm-badge-blue capitalize">{r.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="crm-page">
      <div className="crm-card p-6">
        <h2 className="text-sm font-semibold text-slate-900">
          {departmentDisplayName(deptCode)}
        </h2>
        <p className="mt-1 text-xs text-slate-500">{profile?.full_name}</p>
      </div>
    </div>
  );
};
