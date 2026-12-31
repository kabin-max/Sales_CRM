/**
 * Navigation model shared by the sidebar, header and search.
 *
 * It only arranges what getVisibleNavItems() already allows: who may see an
 * item is decided in navConfig, and who may open a page by the route guards.
 */
import type { DepartmentCode, OrgRole, Profile } from '@/types/crm';
import { hrmsAvailable } from '../hrms/availability';
import { adminDepartmentDashboardPath, isAdminDepartmentSlug } from '../adminDepartments';
import { getVisibleNavItems, type NavItem, type NavSection } from './navConfig';
import {
  PERMISSIONS,
  departmentDisplayName,
  departmentHomePath,
  hasPermission,
  resolveDepartmentCode,
  resolveOrgRole,
  resolvePermissions,
  type PermissionCode,
} from './permissions';

export interface NavViewer {
  granted: ReadonlySet<string>;
  isAdmin: boolean;
  orgRole: OrgRole;
  department: DepartmentCode;
}

export interface NavGroup {
  /** Small heading inside a section; null = items sit directly under the section. */
  label: string | null;
  items: NavItem[];
}

export interface NavSectionModel {
  key: string;
  label: string;
  groups: NavGroup[];
}

type ProfileInput = Pick<Profile, 'role' | 'department_code' | 'org_role' | 'status'> | null | undefined;

export function resolveNavViewer(profile: ProfileInput): NavViewer {
  const orgRole = resolveOrgRole(profile);
  return {
    granted: resolvePermissions(profile),
    // An inactive admin profile is not treated as Admin.
    isAdmin: orgRole === 'admin' && profile?.status === 'active',
    orgRole,
    department: resolveDepartmentCode(profile),
  };
}

export function navItemsFor(viewer: NavViewer): NavItem[] {
  return getVisibleNavItems(viewer.granted, { isAdmin: viewer.isAdmin, orgRole: viewer.orgRole });
}

/** Finance and Support share /handoff; each link opens its own queue. */
export function navItemHref(item: NavItem): string {
  if (item.id === 'fin-handoff') return '/handoff?tab=accounts';
  if (item.id === 'sup-handoff') return '/handoff?tab=ops';
  return item.path;
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

const ADMIN_SECTIONS: ReadonlyArray<{ section: NavSection; label: string }> = [
  { section: 'admin', label: 'Management' },
  { section: 'sales', label: 'Sales' },
  { section: 'marketing', label: 'Marketing' },
  { section: 'hr', label: 'Human Resources' },
  { section: 'finance', label: 'Finance' },
  { section: 'support', label: 'Support' },
  { section: 'common', label: 'Workforce' },
];

/** Sub-headings for the Admin sections that are too long to scan as one list. */
const ADMIN_GROUPS: Record<string, string> = {
  'admin-marketing-blogs': 'Website',
  'admin-marketing-careers': 'Website',
  'admin-marketing-partner-listings': 'Website',
  'mkt-projects': 'Campaigns',
  'mkt-social': 'Campaigns',
  'mkt-team': 'Campaigns',
  'admin-hr-recruitment': 'Hiring',
  'admin-hr-jobs': 'Hiring',
  'admin-hr-applicants': 'Hiring',
  'admin-hr-applications': 'Hiring',
  'admin-hr-directory': 'People',
  'admin-hr-employees': 'People',
  'admin-hr-email-requests': 'People',
  'admin-hr-attendance': 'Time & leave',
  'admin-hr-leave-requests': 'Time & leave',
  'admin-hr-payroll': 'Pay & performance',
  'admin-hr-performance': 'Pay & performance',
  'admin-hr-analytics': 'Pay & performance',
};

const HOME_IDS = new Set([
  'workspace-overview',
  'sales-dashboard',
  'mkt-dashboard',
  'hr-dashboard',
  'fin-dashboard',
  'sup-dashboard',
]);

const TEAM_IDS = new Set(['team-lead-workspace', 'team-handover', 'common-hiring']);

/** Task-based sections for the departments with a longer list of pages. */
const DEPARTMENT_SECTIONS: Partial<Record<DepartmentCode, ReadonlyArray<{ label: string; ids: readonly string[] }>>> = {
  sales: [
    { label: 'Sales', ids: ['sales-leads', 'sales-clients', 'sales-tasks', 'sup-inquiries', 'sup-consultations'] },
    { label: 'Reports & Partners', ids: ['sales-daily', 'sales-partners'] },
  ],
  marketing: [
    { label: 'Campaigns', ids: ['mkt-tasks', 'mkt-projects', 'mkt-social', 'mkt-team'] },
    { label: 'Website', ids: ['mkt-blogs', 'mkt-careers', 'mkt-partners'] },
  ],
  hr: [
    { label: 'Hiring & People', ids: ['hr-applications', 'hr-directory'] },
    { label: 'Time & Leave', ids: ['hr-attendance', 'hr-leave'] },
    { label: 'Pay & Performance', ids: ['hr-payroll', 'hr-performance', 'hr-analytics'] },
  ],
};

export function buildNavSections(viewer: NavViewer, items: readonly NavItem[] = navItemsFor(viewer)): NavSectionModel[] {
  return viewer.isAdmin ? buildAdminSections(items) : buildEmployeeSections(viewer.department, items);
}

function buildAdminSections(items: readonly NavItem[]): NavSectionModel[] {
  return ADMIN_SECTIONS.map(({ section, label }) => {
    const groups: NavGroup[] = [];
    for (const item of items.filter((i) => i.section === section)) {
      const groupLabel = ADMIN_GROUPS[item.id] ?? null;
      const group = groups.find((g) => g.label === groupLabel);
      if (group) group.items.push(item);
      else groups.push({ label: groupLabel, items: [item] });
    }
    return { key: section, label, groups };
  }).filter((s) => s.groups.length > 0);
}

function buildEmployeeSections(department: DepartmentCode, items: readonly NavItem[]): NavSectionModel[] {
  const left = new Map(items.map((i) => [i.id, i]));
  const take = (ids: Iterable<string>): NavItem[] => {
    const taken: NavItem[] = [];
    for (const id of ids) {
      const item = left.get(id);
      if (!item) continue;
      taken.push(item);
      left.delete(id);
    }
    return taken;
  };

  const home = take(HOME_IDS);
  const team = take(TEAM_IDS);
  const work = (DEPARTMENT_SECTIONS[department] ?? []).map((s) => ({ label: s.label, items: take(s.ids) }));
  const rest = [...left.values()];
  // Anything not placed above still shows, so a new page can never go missing.
  const personal = rest.filter((i) => i.section === 'common');
  const otherWork = rest.filter((i) => i.section !== 'common');

  return [
    { key: 'home', label: 'Home', items: home },
    ...work.map((s) => ({ key: s.label, ...s })),
    { key: 'department', label: departmentDisplayName(department), items: otherWork },
    { key: 'team', label: 'My Team', items: team },
    { key: 'personal', label: 'My Workspace', items: personal },
  ]
    .filter((s) => s.items.length > 0)
    .map(({ key, label, items: sectionItems }) => ({ key, label, groups: [{ label: null, items: sectionItems }] }));
}

// ---------------------------------------------------------------------------
// Active page
// ---------------------------------------------------------------------------

/** Section homes: "/hr" must not light up for every page under /hr/. */
const EXACT_ONLY = new Set(['/admin', '/marketing', '/hr', '/finance', '/support', '/team']);

/** Pages reached from another page: which sidebar entry they belong to. */
const PARENT_PATHS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['/tasks', ['/follow-ups', '/admin/sales/follow-ups']],
  ['/follow-ups', ['/admin/sales/follow-ups']],
  ['/leads', ['/admin/sales/leads']],
  ['/clients', ['/admin/sales/clients']],
  ['/daily-progress', ['/admin/workspace/daily-logs']],
  ['/partner-announcements', ['/sales/partner-onboarding', '/admin/sales/partners']],
  ['/sales/partner-onboarding', ['/admin/sales/partners']],
  ['/marketing/blogs', ['/admin/marketing/blogs']],
  ['/marketing/careers', ['/admin/marketing/careers']],
  ['/marketing/partners', ['/admin/marketing/partner-listings']],
  ['/marketing/tasks', ['/marketing/projects']],
  ['/hr/employees', ['/hr/directory', '/admin/hr/employees']],
  ['/hr/applications', ['/hr/recruitment', '/admin/hr/applications']],
  ['/hr/leave', ['/admin/hr/leave-requests']],
  ['/hr/recruitment', ['/hr/recruitment/interviews']],
  ['/finance', ['/admin/finance/billing']],
  ['/support/tickets', ['/admin/support/tickets']],
  ['/support/inquiries', ['/admin/support/inquiries']],
  ['/support/consultations', ['/admin/support/consultations']],
  ['/support/product-queries', ['/admin/support/consultations']],
  ['/team', ['/admin/team']],
];

const isUnder = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`);

function longestMatch(items: readonly NavItem[], pathname: string): NavItem | null {
  let best: NavItem | null = null;
  for (const item of items) {
    const matches = EXACT_ONLY.has(item.path) ? pathname === item.path : isUnder(pathname, item.path);
    if (matches && (!best || item.path.length > best.path.length)) best = item;
  }
  return best;
}

/** The one sidebar entry for the current address, or null when there is none. */
export function findActiveNavItem(items: readonly NavItem[], pathname: string, search = ''): NavItem | null {
  const direct = longestMatch(items, pathname);
  if (direct) return direct;

  const candidates: string[] = [];
  if (isUnder(pathname, '/handoff')) {
    candidates.push(
      search.includes('tab=accounts') ? '/admin/finance/accounts-handoffs' : '/admin/support/ops-handoffs',
    );
  }
  const teamLeadView = /^\/admin\/team-lead-view\/([^/]+)/.exec(pathname)?.[1];
  if (teamLeadView && isAdminDepartmentSlug(teamLeadView)) candidates.push(adminDepartmentDashboardPath(teamLeadView));
  for (const [from, parents] of PARENT_PATHS) if (isUnder(pathname, from)) candidates.push(...parents);

  for (const path of candidates) {
    const item = items.find((i) => i.path === path);
    if (item) return item;
  }
  return null;
}

export function findSection(sections: readonly NavSectionModel[], itemId: string | undefined): NavSectionModel | null {
  if (!itemId) return null;
  return sections.find((s) => s.groups.some((g) => g.items.some((i) => i.id === itemId))) ?? null;
}

// ---------------------------------------------------------------------------
// Breadcrumbs
// ---------------------------------------------------------------------------

export interface Crumb {
  label: string;
  to?: string;
}

/** Where the current page sits, without the page itself (the header shows that as the title). */
export function buildBreadcrumbs(viewer: NavViewer, pathname: string, search: string, heading: string): Crumb[] {
  const items = navItemsFor(viewer);
  const active = findActiveNavItem(items, pathname, search);
  const section = findSection(buildNavSections(viewer, items), active?.id);
  if (!active || !section) return [];

  const crumbs: Crumb[] = [];
  const dashboard = viewer.isAdmin
    ? section.groups.flatMap((g) => g.items).find((i) => i.path.endsWith('/dashboard') || i.path === '/admin')?.path
    : active.section === viewer.department
      ? departmentHomePath(viewer.department)
      : undefined;
  if (section.key !== 'home') {
    crumbs.push({ label: section.label, to: dashboard && dashboard !== pathname ? dashboard : undefined });
  }
  if (active.path !== pathname && active.label !== heading) {
    crumbs.push({ label: active.label, to: navItemHref(active) });
  }
  return crumbs;
}

// ---------------------------------------------------------------------------
// Quick actions ("New" menu and search)
// ---------------------------------------------------------------------------

export interface QuickAction {
  id: string;
  label: string;
  path: string;
}

interface QuickActionRule extends QuickAction {
  anyOf: readonly PermissionCode[];
  show?: (viewer: NavViewer) => boolean;
}

const notAdmin = (v: NavViewer) => !v.isAdmin;

/** Each one opens the existing form on its own page; `new=1` is read by useOpenFromQuery. */
const QUICK_ACTIONS: readonly QuickActionRule[] = [
  // Admin has read-only access to the pipeline board.
  { id: 'new-lead', label: 'Add lead', path: '/leads/pipeline?new=1', anyOf: [PERMISSIONS.LEAD_MANAGE], show: notAdmin },
  { id: 'new-client', label: 'Add client', path: '/clients?new=1', anyOf: [PERMISSIONS.LEAD_MANAGE], show: (v) => v.isAdmin || v.department === 'sales' },
  { id: 'new-follow-up', label: 'Add follow-up', path: '/follow-ups?new=1', anyOf: [PERMISSIONS.LEAD_MANAGE], show: notAdmin },
  { id: 'daily-report', label: 'Write daily report', path: '/daily-progress', anyOf: [PERMISSIONS.LEAD_MANAGE], show: notAdmin },
  { id: 'new-employee', label: 'Add user', path: '/admin/team?new=1', anyOf: [PERMISSIONS.EMPLOYEE_MANAGE], show: (v) => v.isAdmin },
  { id: 'new-project', label: 'New project', path: '/marketing/projects?new=1', anyOf: [PERMISSIONS.PROJECT_MANAGE] },
  { id: 'new-social', label: 'New social post', path: '/marketing/social?new=1', anyOf: [PERMISSIONS.PROJECT_MANAGE, PERMISSIONS.PROJECT_REPORT_WRITE] },
  { id: 'new-blog', label: 'New blog post', path: '/marketing/blogs/new', anyOf: [PERMISSIONS.BLOG_WRITE] },
  { id: 'new-career', label: 'New career opening', path: '/marketing/careers/new', anyOf: [PERMISSIONS.CAREER_MANAGE], show: notAdmin },
  { id: 'new-job', label: 'New job opening', path: '/hr/recruitment/jobs/new', anyOf: [PERMISSIONS.JOB_APPLICATION_MANAGE], show: () => hrmsAvailable() },
  { id: 'clean-aws-bill', label: 'Clean AWS bill', path: '/finance/aws-cleaner', anyOf: [PERMISSIONS.INVOICE_MANAGE] },
  { id: 'apply-leave', label: 'Apply for leave', path: '/me/leave', anyOf: [PERMISSIONS.LEAVE_APPLY], show: notAdmin },
];

export function getQuickActions(viewer: NavViewer): QuickAction[] {
  if (viewer.granted.size === 0) return [];
  return QUICK_ACTIONS.filter((a) => hasPermission(viewer.granted, a.anyOf) && (a.show?.(viewer) ?? true)).map(
    ({ id, label, path }) => ({ id, label, path }),
  );
}
