import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  MagnifyingGlass,
  CaretDown,
  CalendarBlank,
  List,
  UserCircle,
  Bell,
  EnvelopeSimple,
  FileText,
  Article,
  Lifebuoy,
  SignOut,
  ArrowsLeftRight,
  Flask,
  Plus,
  CaretRight,
} from '@phosphor-icons/react';
import { useAuth } from '../../context/AuthContext';
import { cmsService } from '../../lib/cmsService';
import { supabase, isSupabaseConfigured, cmsRealtimeClient } from '../../lib/supabase';
import { buildBreadcrumbs, getQuickActions, profileRoleBadgeLabel, resolveNavViewer } from '../../lib/rbac';
import { toBikramSambat, getKathmanduTodayBs } from '../../lib/nepalCalendar';
import type { CmsNotificationItem } from '../../types/cms';
import {
  DevUserSwitcher,
  isDevQuickLoginAvailable,
} from '@dev-quick-login';

const showDevUserSwitcher =
  isDevQuickLoginAvailable && import.meta.env.VITE_DEV_QUICK_LOGIN === 'true';

interface HeaderProps {
  onOpenCommandPalette: () => void;
  onOpenMobileNav?: () => void;
}

const ROUTE_HEADINGS: Record<string, string> = {
  '/admin': 'Admin Overview',
  '/overview': 'My Overview',
  '/admin/team': 'Employees & Invites',
  '/admin/audit-security': 'Audit & Security',
  '/admin/sales/dashboard': 'Sales Management Dashboard',
  '/admin/sales/leads': 'All Sales Leads',
  '/admin/sales/clients': 'All Sales Clients',
  '/admin/sales/follow-ups': 'All Sales Follow-ups',
  '/admin/sales/partners': 'Partners & Bills',
  '/admin/sales/inquiries': 'Sales Inquiries',
  '/admin/support/dashboard': 'Support Management Dashboard',
  '/admin/support/tickets': 'All Support Tickets',
  '/admin/support/inquiries': 'All Inquiries',
  '/admin/support/consultations': 'Consultations & Product Queries',
  '/admin/support/ops-handoffs': 'Operations Handoffs',
  '/admin/marketing/dashboard': 'Marketing Management Dashboard',
  '/admin/marketing/blogs': 'All Blogs',
  '/admin/marketing/careers': 'All Careers',
  '/admin/marketing/partner-listings': 'Partner Listings & Reviews',
  '/admin/hr/dashboard': 'HR Management Dashboard',
  '/admin/hr/applications': 'All Job Applications',
  '/admin/hr/leave-requests': 'All Leave Requests',
  '/admin/hr/email-requests': 'Email Provisioning Requests',
  '/admin/hr/employees': 'All Employees',
  '/admin/finance/dashboard': 'Finance Management Dashboard',
  '/admin/finance/billing': 'All Partner Bills',
  '/admin/finance/accounts-handoffs': 'Accounts Handoffs',
  '/admin/operations/dashboard': 'Operations Management Dashboard',
  '/admin/workspace/dashboard': 'Workforce Management Dashboard',
  '/admin/workspace/daily-logs': 'All Daily Logs',
  '/admin/workspace/leave': 'All Leave Requests',
  '/admin/workspace/requests': 'All Internal Requests',
  '/dashboard': 'Sales Dashboard',
  '/leads/pipeline': 'Leads',
  '/clients': 'Clients',
  '/tasks': 'Follow-ups & Tasks',
  '/follow-ups': 'Follow-ups & Tasks',
  '/handoff': 'Delivery & Billing',
  '/daily-progress': 'Daily Report',
  '/sales/partner-onboarding': 'Partner Onboarding',
  '/marketing': 'Digital Marketing Overview',
  '/marketing/blogs': 'Blog Manager',
  '/marketing/projects': 'Projects',
  '/marketing/tasks': 'My Tasks',
  '/marketing/social': 'Social Media Content',
  '/marketing/team': 'Team Management',
  '/marketing/careers': 'Careers',
  '/marketing/partners': 'Partner Listings & Reviews',
  '/hr': 'HR Dashboard',
  '/hr/employees': 'People Directory',
  '/hr/directory': 'People Directory',
  '/hr/attendance': 'Attendance Management',
  '/hr/payroll': 'Payroll & Salaries',
  '/hr/performance': 'Performance & Goals',
  '/hr/analytics': 'HR Analytics',
  '/hr/applications': 'Job Applications',
  '/hr/recruitment': 'Recruitment',
  '/hr/recruitment/applications': 'Candidates',
  '/hr/recruitment/jobs': 'Job Openings',
  '/hr/recruitment/jobs/new': 'New Job Opening',
  '/hr/recruitment/interviews': 'Interviews',
  '/hr/recruitment/onboarding': 'Onboarding',
  '/hr/recruitment/approvals': 'Hiring Approvals',
  '/hr/recruitment/templates': 'Email Templates',
  '/hr/recruitment/settings': 'HR Settings',
  '/hr/leave': 'Leave Approvals',
  '/finance': 'Finance Dashboard',
  '/finance/billing': 'Invoices & Billing',
  '/finance/aws-cleaner': 'AWS Bill Cleaner',
  '/finance/partner-fields': 'Partner Custom Fields',
  '/support': 'Support Dashboard',
  '/support/tickets': 'Support Tickets',
  '/support/inquiries': 'Inquiries',
  '/support/consultations': 'Consultations',
  '/support/product-queries': 'Product Queries',
  '/me/attendance': 'My Attendance',
  '/me/leave': 'My Leave',
  '/me/payslips': 'My Payslips',
  '/profile': 'My Profile',
  '/team': 'Team & Targets',
  '/team/handover': 'Employee Handover',
  '/blogs': 'Blog Library',
  '/editor': 'New Blog Post',
  '/careers': 'Careers',
  '/career-editor': 'New Career Opening',
  '/career-applications': 'Job Applications',
  '/partners': 'Partner Listings & Reviews',
  '/partner-onboarding': 'Partner Onboarding',
  '/partner-announcements': 'Partner Announcements',
  '/billing': 'Invoices & Billing',
  '/aws-cleaner': 'AWS Bill Cleaner',
  '/inquiries': 'Inquiries',
  '/consultations': 'Consultations',
  '/product-queries': 'Product Queries',
};

function resolvePageHeading(pathname: string): string {
  if (ROUTE_HEADINGS[pathname]) return ROUTE_HEADINGS[pathname];
  if (pathname === '/marketing/blogs/new' || pathname === '/editor') return 'New Blog Post';
  if (pathname.startsWith('/marketing/blogs/') || pathname.startsWith('/editor/')) return 'Edit Blog Post';
  if (pathname === '/marketing/careers/new' || pathname === '/career-editor') return 'New Career Opening';
  if (pathname.startsWith('/marketing/careers/') || pathname.startsWith('/career-editor/')) return 'Edit Career Opening';
  if (pathname.startsWith('/marketing/projects/')) return 'Project Workspace';
  if (pathname.startsWith('/leads/pipeline/')) return 'Leads';
  if (pathname.startsWith('/admin/team-lead-view/')) return 'Team Lead View';
  if (pathname.startsWith('/hr/recruitment/applications/')) return 'Candidate';
  if (pathname.startsWith('/hr/recruitment/jobs/')) return 'Edit Job Opening';
  if (pathname.startsWith('/hr/recruitment/onboarding/')) return 'New Hire Onboarding';
  if (pathname.startsWith('/hr/recruitment/')) return 'Recruitment';
  if (pathname.startsWith('/hr/directory/')) return 'Employee Profile';
  if (pathname.startsWith('/hr/applications/') || pathname.startsWith('/career-applications/')) return 'Role Applications';
  if (
    pathname.startsWith('/support/tickets/') ||
    (pathname.startsWith('/support/') &&
      ![
        '/support/tickets',
        '/support/inquiries',
        '/support/consultations',
        '/support/product-queries',
      ].includes(pathname))
  ) {
    return 'Support Ticket Thread';
  }
  return 'Digo CRM';
}

const NOTIF_ICON_MAP = {
  inquiry: EnvelopeSimple,
  application: FileText,
  blog: Article,
  ticket: Lifebuoy,
  handover: ArrowsLeftRight,
} as const;

export const Header: React.FC<HeaderProps> = ({ onOpenCommandPalette, onOpenMobileNav }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { profile, signOut } = useAuth();
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showDevSwitcher, setShowDevSwitcher] = useState(false);
  const [showNotifMenu, setShowNotifMenu] = useState(false);
  const [showNewMenu, setShowNewMenu] = useState(false);
  const [notifications, setNotifications] = useState<CmsNotificationItem[]>([]);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());
  const menuRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const newRef = useRef<HTMLDivElement>(null);
  const [bsDateInfo, setBsDateInfo] = useState(() =>
    getKathmanduTodayBs ? getKathmanduTodayBs() : toBikramSambat()
  );

  useEffect(() => {
    const interval = setInterval(() => {
      setBsDateInfo(getKathmanduTodayBs());
    }, 60_000);
    return () => clearInterval(interval);
  }, []);

  const loadNotifications = useCallback(async () => {
    try {
      const list = await cmsService.getNotifications(profile);
      setNotifications(list);
    } catch {
      // ignore non-critical alert fetch failures
    }
  }, [profile]);

  useEffect(() => {
    loadNotifications();
    const handleRefresh = () => loadNotifications();
    window.addEventListener('cms-data-updated', handleRefresh);
    window.addEventListener('crm-data-updated', handleRefresh);

    const rtClient = cmsRealtimeClient ?? (isSupabaseConfigured ? supabase : null);
    let channel: ReturnType<NonNullable<typeof rtClient>['channel']> | null = null;
    if (rtClient) {
      channel = rtClient
        .channel('header-realtime-notifications')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'inquiries' }, handleRefresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'career_applications' }, handleRefresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'blogs' }, handleRefresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'support_tickets' }, handleRefresh)
        .subscribe();
    }

    // Submissions made by other users (e.g. a blog sent for approval) reach
    // this browser only via realtime, which RLS may filter for the CRM's
    // bridge users — so also poll while the tab is visible.
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') handleRefresh();
    }, 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') handleRefresh();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('cms-data-updated', handleRefresh);
      window.removeEventListener('crm-data-updated', handleRefresh);
      if (channel && rtClient) {
        rtClient.removeChannel(channel);
      }
    };
  }, [loadNotifications]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowProfileMenu(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setShowNotifMenu(false);
      }
      if (newRef.current && !newRef.current.contains(e.target as Node)) {
        setShowNewMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowProfileMenu(false);
        setShowNotifMenu(false);
        setShowNewMenu(false);
      }
    };
    if (showProfileMenu || showNotifMenu || showNewMenu) {
      document.addEventListener('mousedown', handleOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showProfileMenu, showNotifMenu, showNewMenu]);

  const visibleNotifications = notifications.filter((n) => !dismissedIds.has(n.id));
  const pageHeading = resolvePageHeading(location.pathname);
  const viewer = useMemo(() => resolveNavViewer(profile), [profile]);
  const quickActions = useMemo(() => getQuickActions(viewer), [viewer]);
  const crumbs = useMemo(
    () => buildBreadcrumbs(viewer, location.pathname, location.search, pageHeading),
    [viewer, location.pathname, location.search, pageHeading],
  );

  // Tells browser tabs apart when several CRM pages are open.
  useEffect(() => {
    document.title = pageHeading === 'Digo CRM' ? pageHeading : `${pageHeading} · Digo CRM`;
  }, [pageHeading]);

  const displayName = profile?.fullName || profile?.full_name || 'User';
  const roleLabel = profileRoleBadgeLabel(profile);

  return (
    <header className="sticky top-0 z-30 h-14 shrink-0 border-b border-slate-200 bg-white">
      <div className="mx-auto flex h-full w-full max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 min-w-0">
        {/* Left: Mobile Menu Trigger + Route Heading */}
        <div className="flex flex-1 items-center gap-2.5 min-w-0">
          {onOpenMobileNav && (
            <button
              type="button"
              onClick={onOpenMobileNav}
              aria-label="Open navigation menu"
              className="crm-icon-btn -ml-2 h-10 w-10 md:hidden"
            >
              <List weight="bold" size={18} />
            </button>
          )}

          <div className="min-w-0">
            {crumbs.length > 0 && (
              <nav aria-label="Breadcrumb" className="hidden sm:block">
                <ol className="flex items-center gap-1 text-xs leading-4 text-slate-500">
                  {crumbs.map((crumb) => (
                    <li key={crumb.label} className="flex min-w-0 items-center gap-1">
                      {crumb.to ? (
                        <Link to={crumb.to} className="truncate rounded hover:text-blue-600 hover:underline">
                          {crumb.label}
                        </Link>
                      ) : (
                        <span className="truncate">{crumb.label}</span>
                      )}
                      <CaretRight aria-hidden="true" weight="bold" size={9} className="shrink-0 text-slate-400" />
                    </li>
                  ))}
                </ol>
              </nav>
            )}
            <h1 className="line-clamp-2 break-words font-display text-sm font-bold leading-[1.15rem] sm:line-clamp-1 tracking-tight text-slate-900 sm:text-lg sm:leading-6">
              {pageHeading}
            </h1>
          </div>
        </div>

        {/* Right: Search, Nepali BS Date, Notifications & Profile Menu */}
        <div className="flex items-center gap-2 shrink-0">
          {quickActions.length > 0 && (
            <div ref={newRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowNewMenu((prev) => !prev);
                  setShowProfileMenu(false);
                  setShowNotifMenu(false);
                }}
                aria-label="Create new"
                aria-expanded={showNewMenu}
                className="crm-btn-secondary px-2.5 font-semibold"
              >
                <Plus aria-hidden="true" weight="bold" size={14} className="text-blue-600" />
                <span className="hidden sm:inline">New</span>
              </button>
              {showNewMenu && (
                <div className="absolute right-0 z-50 mt-1.5 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg max-sm:-right-24">
                  {quickActions.map((action) => (
                    <Link
                      key={action.id}
                      to={action.path}
                      onClick={() => setShowNewMenu(false)}
                      className="flex items-center rounded-lg px-2.5 py-2 text-[13px] font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                    >
                      {action.label}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="flex h-9 w-9 lg:w-56 shrink-0 items-center justify-center lg:justify-between rounded-lg border border-slate-200 bg-slate-50 px-0 lg:px-2.5 text-[13px] text-slate-500 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-700 transition-colors duration-150"
            aria-label="Search workspace (Ctrl+K)"
          >
            <span className="flex items-center gap-2 min-w-0">
              <MagnifyingGlass aria-hidden="true" weight="bold" className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <span className="hidden lg:inline truncate">Search or jump to...</span>
            </span>
            <kbd className="hidden lg:inline-flex items-center rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-500">
              Ctrl K
            </kbd>
          </button>

          <div
            className="hidden xl:flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-600"
            title={`${bsDateInfo.fullDateNp} • ${bsDateInfo.fiscalYear}`}
          >
            <CalendarBlank aria-hidden="true" weight="regular" className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <span className="font-medium tabular-nums text-slate-700 whitespace-nowrap">
              {bsDateInfo.topBarDateEn}
            </span>
          </div>

          {/* Notifications Bell */}
          <div ref={notifRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setShowNotifMenu((prev) => !prev);
                setShowProfileMenu(false);
                setShowNewMenu(false);
              }}
              aria-label={`Notifications (${visibleNotifications.length})`}
              aria-expanded={showNotifMenu}
              className={`relative flex h-9 w-9 items-center justify-center rounded-lg border transition-colors ${
                showNotifMenu
                  ? 'border-blue-500 bg-blue-50 text-blue-600'
                  : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Bell weight={visibleNotifications.length > 0 ? 'fill' : 'regular'} size={16} />
              {visibleNotifications.length > 0 && (
                <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white ring-2 ring-white tabular-nums">
                  {visibleNotifications.length}
                </span>
              )}
            </button>

            {showNotifMenu && (
              <div
                role="menu"
                aria-label="Recent alerts"
                className="absolute right-0 mt-1.5 w-80 max-w-[calc(100vw-1.5rem)] max-sm:-right-12 rounded-xl border border-slate-200 bg-white shadow-lg z-50 overflow-hidden"
              >
                <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-3 py-2.5">
                  <span className="text-xs font-semibold text-slate-900">Recent Alerts</span>
                  {visibleNotifications.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setDismissedIds(new Set(notifications.map((item) => item.id)))
                      }
                      className="text-[11px] font-medium text-blue-600 hover:underline"
                    >
                      Clear all
                    </button>
                  )}
                </div>

                <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                  {visibleNotifications.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-400">
                      No new notifications
                    </div>
                  ) : (
                    visibleNotifications.map((notif) => {
                      const Icon = NOTIF_ICON_MAP[notif.type] || Bell;
                      return (
                        <button
                          key={notif.id}
                          type="button"
                          onClick={() => {
                            setDismissedIds((prev) => new Set(prev).add(notif.id));
                            setShowNotifMenu(false);
                            navigate(notif.path);
                          }}
                          className="flex w-full items-start gap-2.5 px-3 py-2.5 text-left hover:bg-slate-50 transition-colors"
                        >
                          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                            <Icon weight="duotone" size={15} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-slate-900 truncate">{notif.title}</p>
                            <p className="text-[11px] text-slate-500 truncate">{notif.message}</p>
                            <p className="mt-0.5 text-[10px] font-mono text-slate-400">
                              {new Date(notif.time).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </p>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setShowProfileMenu(!showProfileMenu);
                setShowNotifMenu(false);
                setShowNewMenu(false);
              }}
              className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white pl-1.5 pr-2 hover:bg-slate-50 hover:border-slate-300 transition-colors duration-150"
              aria-label={`Account menu for ${displayName}`}
              aria-expanded={showProfileMenu}
              aria-haspopup="menu"
            >
              <span className="flex h-5 w-5 items-center justify-center rounded bg-slate-900 text-[10px] font-semibold text-white">
                {displayName.slice(0, 1).toUpperCase()}
              </span>
              <span className="hidden lg:inline max-w-[110px] truncate text-xs font-medium text-slate-700">
                {displayName.split(' ')[0]}
              </span>
              <CaretDown aria-hidden="true" weight="bold" size={11} className="text-slate-400" />
            </button>

            {showProfileMenu && (
              <div
                role="menu"
                aria-label="Account options"
                className="absolute right-0 mt-1.5 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg z-50"
              >
                <div className="border-b border-slate-100 px-2.5 py-2">
                  <div className="text-xs font-semibold text-slate-900 truncate">
                    {displayName}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">{profile?.email}</div>
                  <div className="mt-1 inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                    {roleLabel}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 xl:hidden">{bsDateInfo.topBarDateEn}</div>
                </div>

                <Link
                  to="/profile"
                  role="menuitem"
                  onClick={() => setShowProfileMenu(false)}
                  className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  <UserCircle aria-hidden="true" weight="regular" className="h-4 w-4 text-slate-400 shrink-0" />
                  <span>My Profile</span>
                </Link>

                {showDevUserSwitcher && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowProfileMenu(false);
                      setShowDevSwitcher(true);
                    }}
                    className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-50 transition-colors"
                  >
                    <Flask aria-hidden="true" weight="duotone" className="h-4 w-4 shrink-0" />
                    <span>Switch test user</span>
                    <span className="ml-auto rounded bg-indigo-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-indigo-700">
                      Dev
                    </span>
                  </button>
                )}

                <div className="my-1 border-t border-slate-100" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={async () => {
                    setShowProfileMenu(false);
                    await signOut();
                    navigate('/login');
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 transition-colors"
                >
                  <SignOut aria-hidden="true" weight="regular" className="h-4 w-4 shrink-0" />
                  <span>Sign Out</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Dev-only test user switcher (no-op component in production builds) */}
      <DevUserSwitcher
        open={showDevUserSwitcher && showDevSwitcher}
        onClose={() => setShowDevSwitcher(false)}
        currentEmail={profile?.email}
      />
    </header>
  );
};
