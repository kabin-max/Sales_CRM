import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight } from '@phosphor-icons/react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { crmStore } from '../lib/crmStore';
import {
  DEFAULT_DEPARTMENT_PERMISSIONS,
  DEPARTMENTS,
  departmentDisplayName,
  normalizeDepartmentCode,
  rbacService,
  resolvePermissions,
} from '../lib/rbac';
import { formatCurrency } from '../lib/formatters';
import {
  CurrencyCode,
  type AuditLog,
  type Client,
  type Deal,
  type Department,
  type HandoffTask,
  type Permission,
  type Profile,
} from '../types/crm';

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

const SAMPLE_BLOGS = [
  { id: 'b1', title: 'AWS Cost Optimization for Nepal FinTechs', status: 'published', author: 'Aayusha Koirala', updated: '2026-11-24' },
  { id: 'b2', title: 'Zero-Downtime EKS Migration Checklist', status: 'awaiting_approval', author: 'Aayusha Koirala', updated: '2026-11-28' },
  { id: 'b3', title: 'Digo Academy Cloud Cohort Q1 Recap', status: 'draft', author: 'Aayusha Koirala', updated: '2026-11-29' },
];

const SAMPLE_CAREERS = [
  { id: 'c1', title: 'DevOps Engineer (AWS)', location: 'Kathmandu · Hybrid', active: true, applicants: 14 },
  { id: 'c2', title: 'Inside Sales Executive', location: 'Kathmandu · On-site', active: true, applicants: 9 },
  { id: 'c3', title: 'Technical Support Specialist', location: 'Kathmandu · On-site', active: true, applicants: 6 },
];

const SAMPLE_PARTNERS = [
  { id: 'p1', name: 'Himalayan Cloud Systems', tier: 'AWS Select Partner', status: 'Published' },
  { id: 'p2', name: 'Everest FinTech Hub', tier: 'Solution Integrator', status: 'Published' },
  { id: 'p3', name: 'Pokhara Tech Labs', tier: 'Academy Partner', status: 'Draft' },
];

const SAMPLE_APPLICATIONS = [
  { id: 'a1', candidate: 'Suman Adhikari', role: 'DevOps Engineer (AWS)', stage: 'Shortlisted', applied: '2026-11-25' },
  { id: 'a2', candidate: 'Kriti Maharjan', role: 'Inside Sales Executive', stage: 'Interview', applied: '2026-11-27' },
  { id: 'a3', candidate: 'Bibek Gurung', role: 'Technical Support Specialist', stage: 'New', applied: '2026-11-29' },
];

const SAMPLE_LEAVE_QUEUE = [
  { id: 'l1', employee: 'Sita Sharma', dept: 'Sales', type: 'Annual Leave', dates: '2026-12-03 – 2026-12-05', days: 3, status: 'pending' },
  { id: 'l2', employee: 'Er. Nitesh Regmi', dept: 'Support', type: 'Sick Leave', dates: '2026-12-01', days: 1, status: 'pending' },
];

const SAMPLE_SUPPORT_TICKETS = [
  { id: 'TCK-1042', subject: 'IAM Identity Center SSO setup', priority: 'high', status: 'open', assignee: 'Er. Nitesh Regmi' },
  { id: 'TCK-1041', subject: 'HulakZen WhatsApp webhook retry', priority: 'medium', status: 'pending', assignee: 'Er. Nitesh Regmi' },
  { id: 'TCK-1039', subject: 'AWS billing export format check', priority: 'low', status: 'resolved', assignee: 'Er. Nitesh Regmi' },
];

const SAMPLE_INQUIRIES = [
  { id: 'INQ-210', name: 'Nirmal Shrestha', topic: 'AWS Billing Consolidation', assignee: 'Er. Nitesh Regmi', status: 'open' },
  { id: 'INQ-209', name: 'Reema Thapa', topic: 'Digo Academy Corporate Training', assignee: 'Sita Sharma', status: 'assigned' },
];

const SAMPLE_CONSULTATIONS = [
  { id: 'CON-104', client: 'Bagmati FinTech', topic: 'AWS Landing Zone Architecture', scheduled: '2026-12-04', status: 'confirmed' },
  { id: 'CON-103', client: 'Pokhara Logistics', topic: 'Cloud Cost Assessment', scheduled: '2026-12-06', status: 'pending' },
];

const SAMPLE_PRODUCT_QUERIES = [
  { id: 'PRQ-308', product: 'HulakZen Pro', sender: 'Kiran Thapa', summary: 'Bulk WhatsApp template approval SLA', status: 'open' },
  { id: 'PRQ-307', product: 'Digo Academy', sender: 'Anjali Rai', summary: 'Group voucher pricing for 15 engineers', status: 'answered' },
];

export const DepartmentWorkspacePage: React.FC<DepartmentWorkspacePageProps> = ({ view }) => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const deptCode = normalizeDepartmentCode(profile?.role);
  const isAdmin = deptCode === 'admin';

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [handoffs, setHandoffs] = useState<HandoffTask[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [leaveQueue, setLeaveQueue] = useState(SAMPLE_LEAVE_QUEUE);
  const [myLeaves, setMyLeaves] = useState([
    { id: 'ml1', type: 'Annual Leave', dates: '2026-12-15 – 2026-12-16', days: 2, reason: 'Family event', status: 'pending' },
  ]);
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveStart, setLeaveStart] = useState('2026-12-10');
  const [leaveEnd, setLeaveEnd] = useState('2026-12-10');
  const [myRequests, setMyRequests] = useState([
    { id: 'rq1', type: 'access', subject: 'AWS Staging Read Access', status: 'open', created: '2026-11-28' },
  ]);
  const [requestSubject, setRequestSubject] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        setLoading(true);
        if (view === 'admin-overview') {
          const [p, c, d, h, logs] = await Promise.all([
            crmStore.getProfiles(),
            crmStore.getClients(),
            crmStore.getDeals(),
            crmStore.getHandoffTasks(),
            crmStore.getAuditLogs(),
          ]);
          if (!active) return;
          setProfiles(p);
          setClients(c);
          setDeals(d);
          setHandoffs(h);
          setAuditLogs(logs.slice(0, 6) as AuditLog[]);
        } else if (view === 'admin-permissions') {
          const [depts, perms] = await Promise.all([
            rbacService.listDepartments(),
            rbacService.listPermissions(),
          ]);
          if (!active) return;
          setDepartments(depts);
          setPermissions(perms);
        } else if (view.startsWith('hr-')) {
          const p = await crmStore.getProfiles();
          if (!active) return;
          setProfiles(p);
        } else if (view.startsWith('finance-') || view.startsWith('support-')) {
          const h = await crmStore.getHandoffTasks();
          if (!active) return;
          setHandoffs(h);
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [view, user?.id]);

  // -------------------------------------------------------------------------
  // ADMIN OVERVIEW
  // -------------------------------------------------------------------------
  if (view === 'admin-overview') {
    const deptCounts = DEPARTMENTS.map((d) => ({
      ...d,
      count: profiles.filter((p) => normalizeDepartmentCode(p.role) === d.code && p.status === 'active').length,
    }));
    const wonValue = deals
      .filter((d) => d.stage === 'won')
      .reduce((sum, d) => sum + (d.deal_value_npr || d.deal_value || 0), 0);
    const pendingHandoffs = handoffs.filter((h) => h.status !== 'completed').length;

    return (
      <div className="crm-page">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          <Link to="/admin/team" className="crm-kpi-card group">
            <span className="crm-kpi-label">Active Employees</span>
            <div className="mt-2 crm-kpi-value">{profiles.filter((p) => p.status === 'active').length}</div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>6 departments</span>
              <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                Team <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </Link>

          <Link to="/clients" className="crm-kpi-card group">
            <span className="crm-kpi-label">Clients</span>
            <div className="mt-2 crm-kpi-value">{clients.length}</div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>{deals.length} deals</span>
              <span className="inline-flex items-center gap-0.5 font-medium text-blue-600">
                Directory <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </Link>

          <Link to="/dashboard" className="crm-kpi-card group">
            <span className="crm-kpi-label">Won Sales</span>
            <div className="mt-2 crm-kpi-value">{formatCurrency(wonValue, CurrencyCode.NPR)}</div>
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
            <h2 className="crm-section-title">Departments</h2>
            <Link to="/admin/team" className="crm-btn-primary h-8">
              <span>Manage Employees</span>
              <ArrowRight aria-hidden="true" weight="bold" size={12} />
            </Link>
          </div>

          {loading ? (
            <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="h-14 crm-skeleton" />
              <div className="h-14 crm-skeleton" />
              <div className="h-14 crm-skeleton" />
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 divide-y sm:divide-y-0 sm:gap-px bg-slate-100">
              {deptCounts.map((d) => (
                <Link
                  key={d.code}
                  to={d.homePath}
                  className="flex items-center justify-between bg-white px-4 py-3.5 hover:bg-slate-50 transition-colors"
                >
                  <div>
                    <div className="text-xs font-semibold text-slate-900">{d.name}</div>
                    <div className="text-[11px] tabular-nums text-slate-500 mt-0.5">
                      {d.count} active {d.count === 1 ? 'member' : 'members'}
                    </div>
                  </div>
                  <ArrowRight aria-hidden="true" weight="bold" size={13} className="text-slate-400" />
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="crm-card overflow-hidden">
          <div className="crm-section-header">
            <h2 className="crm-section-title">Recent Activity</h2>
            <Link to="/admin/audit-security" className="text-xs font-semibold text-blue-600 hover:underline">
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
                      <td className="font-mono text-[11px] text-slate-700">{log.table_name}</td>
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
                              <span className="text-slate-300">—</span>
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
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Partner</th>
                  <th>Program Tier</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {SAMPLE_PARTNERS.map((p) => (
                  <tr key={p.id}>
                    <td className="font-semibold text-slate-900">{p.name}</td>
                    <td>{p.tier}</td>
                    <td>
                      <span
                        className={`crm-badge ${
                          p.status === 'Published' ? 'crm-badge-emerald' : 'crm-badge-amber'
                        }`}
                      >
                        {p.status === 'Published' ? 'Active' : 'Onboarding'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // DIGITAL MARKETING WORKSPACE
  // -------------------------------------------------------------------------
  if (view.startsWith('marketing-')) {
    return (
      <div className="crm-page">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Link
            to="/marketing/blogs"
            className={`crm-kpi-card group ${view === 'marketing-blogs' ? 'crm-kpi-card-active' : ''}`}
          >
            <span className="crm-kpi-label">Blog Posts</span>
            <div className="mt-2 crm-kpi-value">{SAMPLE_BLOGS.length}</div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>1 published · 1 in review</span>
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
            <div className="mt-2 crm-kpi-value">{SAMPLE_CAREERS.length}</div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>29 applicants</span>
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
            <div className="mt-2 crm-kpi-value">{SAMPLE_PARTNERS.length}</div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>2 live on website</span>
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
            </div>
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
                  {SAMPLE_BLOGS.map((b) => (
                    <tr key={b.id}>
                      <td className="font-semibold text-slate-900">{b.title}</td>
                      <td>{b.author}</td>
                      <td className="font-mono text-[11px] tabular-nums text-slate-500">{b.updated}</td>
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
          </div>
        )}

        {(view === 'marketing-home' || view === 'marketing-careers') && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Open Roles</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Position</th>
                    <th>Location</th>
                    <th className="text-right">Applicants</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {SAMPLE_CAREERS.map((c) => (
                    <tr key={c.id}>
                      <td className="font-semibold text-slate-900">{c.title}</td>
                      <td>{c.location}</td>
                      <td className="text-right font-mono font-semibold tabular-nums text-slate-800">
                        {c.applicants}
                      </td>
                      <td>
                        <span className="crm-badge crm-badge-emerald">Active</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {view === 'marketing-partners' && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Partner Listings</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Partner</th>
                    <th>Tier</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {SAMPLE_PARTNERS.map((p) => (
                    <tr key={p.id}>
                      <td className="font-semibold text-slate-900">{p.name}</td>
                      <td>{p.tier}</td>
                      <td>
                        <span
                          className={`crm-badge ${
                            p.status === 'Published' ? 'crm-badge-emerald' : 'crm-badge-neutral'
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
            <div className="mt-2 crm-kpi-value">{SAMPLE_APPLICATIONS.length}</div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500">
              <span>Active candidates</span>
              <span className="inline-flex items-center gap-0.5 shrink-0 font-medium text-blue-600">
                Candidates <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </Link>
        </div>

        {(view === 'hr-home' || view === 'hr-employees') && (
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
                        <td>{departmentDisplayName(p.role)}</td>
                        <td className="text-slate-500">{p.job_title || '—'}</td>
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
        )}

        {(view === 'hr-home' || view === 'hr-leave') && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Leave Approvals</h2>
            </div>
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
                              onClick={() => {
                                setLeaveQueue((prev) =>
                                  prev.map((l) => (l.id === item.id ? { ...l, status: 'approved' } : l)),
                                );
                                showToast(`Approved leave for ${item.employee}`, 'success');
                              }}
                              className="crm-btn-primary h-7 px-2.5 text-[11px]"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setLeaveQueue((prev) =>
                                  prev.map((l) => (l.id === item.id ? { ...l, status: 'rejected' } : l)),
                                );
                                showToast(`Rejected leave for ${item.employee}`, 'info');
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
          </div>
        )}

        {view === 'hr-applications' && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Job Applications</h2>
            </div>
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
                  {SAMPLE_APPLICATIONS.map((app) => (
                    <tr key={app.id}>
                      <td className="font-semibold text-slate-900">{app.candidate}</td>
                      <td>{app.role}</td>
                      <td className="font-mono text-[11px] tabular-nums text-slate-500">{app.applied}</td>
                      <td>
                        <span className="crm-badge crm-badge-blue">{app.stage}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
              <h2 className="crm-section-title">Support Tickets</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Ticket</th>
                    <th>Subject</th>
                    <th>Assignee</th>
                    <th>Priority</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {SAMPLE_SUPPORT_TICKETS.map((t) => (
                    <tr key={t.id}>
                      <td className="font-mono text-xs text-slate-500">{t.id}</td>
                      <td className="font-semibold text-slate-900">{t.subject}</td>
                      <td>{t.assignee}</td>
                      <td>
                        <span
                          className={`crm-badge capitalize ${
                            t.priority === 'high'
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
                            t.status === 'resolved' ? 'crm-badge-emerald' : 'crm-badge-blue'
                          }`}
                        >
                          {t.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {view === 'support-inquiries' && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Inquiries</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Sender</th>
                    <th>Topic</th>
                    <th>Assignee</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {SAMPLE_INQUIRIES.filter(
                    (i) => isAdmin || deptCode === 'support' || i.assignee === profile?.full_name,
                  ).map((inq) => (
                    <tr key={inq.id}>
                      <td className="font-mono text-xs text-slate-500">{inq.id}</td>
                      <td className="font-semibold text-slate-900">{inq.name}</td>
                      <td>{inq.topic}</td>
                      <td>{inq.assignee}</td>
                      <td>
                        <span className="crm-badge crm-badge-blue capitalize">{inq.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {view === 'support-consultations' && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Consultations</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Client</th>
                    <th>Topic</th>
                    <th>Date</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {SAMPLE_CONSULTATIONS.map((c) => (
                    <tr key={c.id}>
                      <td className="font-mono text-xs text-slate-500">{c.id}</td>
                      <td className="font-semibold text-slate-900">{c.client}</td>
                      <td>{c.topic}</td>
                      <td className="font-mono text-[11px] tabular-nums text-slate-500">{c.scheduled}</td>
                      <td>
                        <span
                          className={`crm-badge capitalize ${
                            c.status === 'confirmed' ? 'crm-badge-emerald' : 'crm-badge-amber'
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
          </div>
        )}

        {view === 'support-queries' && (
          <div className="crm-card overflow-hidden">
            <div className="crm-section-header">
              <h2 className="crm-section-title">Product Queries</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Product</th>
                    <th>Sender</th>
                    <th>Summary</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {SAMPLE_PRODUCT_QUERIES.map((q) => (
                    <tr key={q.id}>
                      <td className="font-mono text-xs text-slate-500">{q.id}</td>
                      <td className="font-medium text-slate-800">{q.product}</td>
                      <td className="font-semibold text-slate-900">{q.sender}</td>
                      <td>{q.summary}</td>
                      <td>
                        <span
                          className={`crm-badge capitalize ${
                            q.status === 'answered' ? 'crm-badge-emerald' : 'crm-badge-blue'
                          }`}
                        >
                          {q.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
                {profile?.email} · {departmentDisplayName(deptCode)}
                {profile?.job_title ? ` · ${profile.job_title}` : ''}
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
            onSubmit={(e) => {
              e.preventDefault();
              if (!leaveReason.trim()) return;
              setMyLeaves((prev) => [
                {
                  id: `ml-${Date.now()}`,
                  type: 'Annual Leave',
                  dates: leaveStart === leaveEnd ? leaveStart : `${leaveStart} – ${leaveEnd}`,
                  days: 1,
                  reason: leaveReason.trim(),
                  status: 'pending',
                },
                ...prev,
              ]);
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
                  placeholder="Family event, medical appointment..."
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
                      <span className="crm-badge crm-badge-amber capitalize">{l.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
            onSubmit={(e) => {
              e.preventDefault();
              if (!requestSubject.trim()) return;
              setMyRequests((prev) => [
                {
                  id: `rq-${Date.now()}`,
                  type: 'other',
                  subject: requestSubject.trim(),
                  status: 'open',
                  created: new Date().toISOString().slice(0, 10),
                },
                ...prev,
              ]);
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
