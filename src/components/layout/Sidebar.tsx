import React, { useState, useRef, useEffect, useMemo } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  SquaresFour,
  Users,
  CheckSquare,
  ChartBar,
  ShieldCheck,
  LockKey,
  FileText,
  UserPlus,
  ClipboardText,
  Article,
  Briefcase,
  Handshake,
  Receipt,
  Lifebuoy,
  ChatCircleText,
  CalendarCheck,
  Question,
  PaperPlaneTilt,
  Sparkle,
  SignOut,
  CaretDown,
  CaretRight,
  SidebarSimple,
  X,
  EnvelopeSimple,
  Kanban,
  ListChecks,
  MegaphoneSimple,
  UsersThree,
  type IconProps,
} from '@phosphor-icons/react';
import { useAuth } from '../../context/AuthContext';
import { cmsService } from '../../lib/cmsService';
import { supabase, isSupabaseConfigured, cmsRealtimeClient } from '../../lib/supabase';
import {
  PERMISSIONS,
  departmentDisplayName,
  departmentHomePath,
  getVisibleNavItems,
  hasPermission,
  normalizeDepartmentCode,
  profileRoleBadgeLabel,
  resolveDepartmentCode,
  resolveOrgRole,
  resolvePermissions,
  type NavItem,
  type NavSection,
} from '../../lib/rbac';

interface SidebarProps {
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

type IconComponent = React.ComponentType<IconProps>;

const NAV_ICON_MAP: Record<string, IconComponent> = {
  'admin-overview': ShieldCheck,
  'admin-employees': Users,
  'admin-permissions': LockKey,
  'admin-audit': FileText,
  'admin-sales-dashboard': SquaresFour,
  'admin-marketing-dashboard': Sparkle,
  'admin-hr-dashboard': Users,
  'admin-finance-dashboard': Receipt,
  'admin-support-dashboard': Lifebuoy,
  'admin-operations-dashboard': ClipboardText,
  'admin-sales-leads': UserPlus,
  'admin-sales-clients': Users,
  'admin-sales-follow-ups': CheckSquare,
  'admin-sales-partners': Handshake,
  'admin-sales-inquiries': ChatCircleText,
  'admin-support-tickets': Lifebuoy,
  'admin-support-inquiries': ChatCircleText,
  'admin-support-consultations': CalendarCheck,
  'admin-support-ops-handoffs': ClipboardText,
  'admin-marketing-blogs': Article,
  'admin-marketing-careers': Briefcase,
  'admin-marketing-partner-listings': Handshake,
  'admin-hr-applications': Briefcase,
  'admin-hr-recruitment': Briefcase,
  'admin-hr-jobs': Briefcase,
  'admin-hr-applicants': Users,
  'admin-hr-directory': UsersThree,
  'admin-hr-attendance': CalendarCheck,
  'admin-hr-payroll': Receipt,
  'admin-hr-performance': ChartBar,
  'admin-hr-analytics': ChartBar,
  'admin-hr-leave-requests': CalendarCheck,
  'admin-hr-email-requests': EnvelopeSimple,
  'admin-hr-employees': Users,
  'admin-finance-billing': Receipt,
  'admin-finance-accounts-handoffs': ClipboardText,
  'admin-workspace-daily-logs': ChartBar,
  'admin-workspace-leave': CalendarCheck,
  'admin-workspace-requests': PaperPlaneTilt,
  'sales-dashboard': SquaresFour,
  'sales-leads': UserPlus,
  'sales-clients': Users,
  'sales-tasks': CheckSquare,
  'sales-daily': ChartBar,
  'sales-partners': Handshake,
  'mkt-dashboard': Sparkle,
  'mkt-blogs': Article,
  'mkt-careers': Briefcase,
  'mkt-partners': Handshake,
  'mkt-projects': Kanban,
  'mkt-tasks': ListChecks,
  'mkt-social': MegaphoneSimple,
  'mkt-team': UsersThree,
  'hr-dashboard': Users,
  'hr-applications': Briefcase,
  'hr-leave': CalendarCheck,
  'hr-directory': UsersThree,
  'hr-attendance': CalendarCheck,
  'hr-payroll': Receipt,
  'hr-performance': ChartBar,
  'hr-analytics': ChartBar,
  'fin-dashboard': Receipt,
  'fin-handoff': ClipboardText,
  'fin-invoices': Receipt,
  'fin-aws': FileText,
  'fin-payroll': Receipt,
  'sup-dashboard': Lifebuoy,
  'sup-handoff': ClipboardText,
  'sup-tickets': Lifebuoy,
  'sup-inquiries': ChatCircleText,
  'sup-consultations': CalendarCheck,
  'sup-queries': Question,
  'workspace-overview': SquaresFour,
  'common-leave': CalendarCheck,
  'common-attendance': CalendarCheck,
  'common-payslips': Receipt,
  'common-performance': ChartBar,
  'common-requests': PaperPlaneTilt,
  'common-hiring': ClipboardText,
  'team-lead-workspace': Users,
};

const SECTION_LABELS: Record<NavSection, string> = {
  admin: 'Management',
  sales: 'Sales',
  marketing: 'Marketing',
  hr: 'Human Resources',
  finance: 'Finance',
  support: 'Support',
  common: 'My Workspace',
};

const SECTION_ORDER: readonly NavSection[] = [
  'admin',
  'sales',
  'marketing',
  'hr',
  'finance',
  'support',
  'common',
];

function inferSectionFromPath(pathname: string): NavSection {
  if (pathname.startsWith('/admin/sales')) return 'sales';
  if (pathname.startsWith('/admin/marketing')) return 'marketing';
  if (pathname.startsWith('/admin/hr')) return 'hr';
  if (pathname.startsWith('/admin/finance')) return 'finance';
  if (pathname.startsWith('/admin/support') || pathname.startsWith('/admin/operations')) {
    return 'support';
  }
  if (pathname.startsWith('/admin/workspace')) return 'common';
  if (pathname.startsWith('/admin')) return 'admin';
  if (
    pathname.startsWith('/dashboard') ||
    pathname.startsWith('/leads') ||
    pathname.startsWith('/clients') ||
    pathname.startsWith('/follow-ups') ||
    pathname.startsWith('/tasks') ||
    pathname.startsWith('/daily-progress') ||
    pathname.startsWith('/sales') ||
    pathname.startsWith('/partner-onboarding') ||
    pathname.startsWith('/partner-announcements')
  ) {
    return 'sales';
  }
  if (
    pathname.startsWith('/marketing') ||
    pathname.startsWith('/blogs') ||
    pathname.startsWith('/editor') ||
    pathname.startsWith('/careers') ||
    pathname.startsWith('/career-editor') ||
    pathname.startsWith('/partners')
  ) {
    return 'marketing';
  }
  if (pathname.startsWith('/hr') || pathname.startsWith('/career-applications')) return 'hr';
  if (
    pathname.startsWith('/finance') ||
    pathname.startsWith('/billing') ||
    pathname.startsWith('/aws-cleaner')
  ) {
    return 'finance';
  }
  if (
    pathname.startsWith('/support') ||
    pathname.startsWith('/handoff') ||
    pathname.startsWith('/inquiries') ||
    pathname.startsWith('/consultations') ||
    pathname.startsWith('/product-queries')
  ) {
    return 'support';
  }
  if (
    pathname === '/overview' ||
    pathname.startsWith('/me/') ||
    pathname === '/profile' ||
    pathname.startsWith('/team')
  ) {
    return 'common';
  }
  return 'admin';
}

function isCollapsedAdminRootActive(itemPath: string, pathname: string): boolean {
  if (itemPath === '/admin') return pathname === '/admin';
  if (itemPath === '/dashboard') {
    return (
      pathname.startsWith('/dashboard') ||
      pathname.startsWith('/leads') ||
      pathname.startsWith('/clients') ||
      pathname.startsWith('/follow-ups') ||
      pathname.startsWith('/tasks') ||
      pathname.startsWith('/daily-progress') ||
      pathname.startsWith('/sales')
    );
  }
  return pathname === itemPath || pathname.startsWith(`${itemPath}/`);
}

export const Sidebar: React.FC<SidebarProps> = ({
  collapsed = false,
  onToggleCollapse,
  mobileOpen = false,
  onCloseMobile,
}) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { profile, signOut } = useAuth();
  const [escalatedTicketsCount, setEscalatedTicketsCount] = useState(0);

  const deptCode = resolveDepartmentCode(profile);
  const orgRole = resolveOrgRole(profile);
  const isAdmin = orgRole === 'admin';
  const roleLabel = profileRoleBadgeLabel(profile);
  const deptLabel = departmentDisplayName(deptCode);
  const homePath = departmentHomePath(deptCode);
  const isExpanded = mobileOpen || !collapsed;
  const canViewTickets = useMemo(() => {
    const granted = resolvePermissions(profile);
    return isAdmin || hasPermission(granted, PERMISSIONS.TICKET_MANAGE);
  }, [profile, isAdmin]);

  useEffect(() => {
    if (!canViewTickets) {
      setEscalatedTicketsCount(0);
      return;
    }

    const loadEscalated = () => {
      cmsService.getEscalatedTicketCount().then(setEscalatedTicketsCount).catch(() => {});
    };

    loadEscalated();
    window.addEventListener('cms-data-updated', loadEscalated);
    window.addEventListener('crm-data-updated', loadEscalated);

    const rtClient = cmsRealtimeClient ?? (isSupabaseConfigured ? supabase : null);
    let channel: ReturnType<NonNullable<typeof rtClient>['channel']> | null = null;
    if (rtClient) {
      channel = rtClient
        .channel('sidebar-escalated-tickets')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'support_tickets' }, loadEscalated)
        .subscribe();
    }

    return () => {
      window.removeEventListener('cms-data-updated', loadEscalated);
      window.removeEventListener('crm-data-updated', loadEscalated);
      if (channel && rtClient) {
        rtClient.removeChannel(channel);
      }
    };
  }, [canViewTickets]);

  const [openSections, setOpenSections] = useState<Record<NavSection, boolean>>(() => {
    const activeSec = inferSectionFromPath(location.pathname);
    return {
      admin: true,
      sales: activeSec === 'sales',
      marketing: activeSec === 'marketing',
      hr: activeSec === 'hr',
      finance: activeSec === 'finance',
      support: activeSec === 'support',
      common: activeSec === 'common',
    };
  });

  useEffect(() => {
    const activeSec = inferSectionFromPath(location.pathname);
    setOpenSections((prev) => (prev[activeSec] ? prev : { ...prev, [activeSec]: true }));
  }, [location.pathname]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseMobile?.();
      }
    };
    if (mobileOpen) {
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileOpen, onCloseMobile]);

  const groupedSections = useMemo(() => {
    const granted = resolvePermissions(profile);
    const items = getVisibleNavItems(granted, {
      isAdmin,
      includeAdminSubItems: isAdmin && isExpanded,
      orgRole,
    });
    const groups = new Map<NavSection, NavItem[]>();

    for (const item of items) {
      const targetSection: NavSection = isAdmin
        ? isExpanded
          ? item.section
          : item.section === 'admin'
            ? 'admin'
            : 'sales'
        : item.section !== 'common'
          ? deptCode
          : item.section;
      const list = groups.get(targetSection) || [];
      list.push(item);
      groups.set(targetSection, list);
    }

    return SECTION_ORDER.filter((sec) => (groups.get(sec)?.length || 0) > 0).map((sec) => ({
      section: sec,
      label: isAdmin
        ? isExpanded
          ? SECTION_LABELS[sec]
          : sec === 'admin'
            ? 'Management'
            : 'Departments'
        : sec === deptCode
          ? deptLabel
          : SECTION_LABELS[sec],
      items: groups.get(sec)!,
    }));
  }, [profile, isAdmin, orgRole, isExpanded, deptCode, deptLabel]);

  const toggleSection = (sec: NavSection) => {
    setOpenSections((prev) => ({ ...prev, [sec]: !prev[sec] }));
  };

  const handleSignOut = async () => {
    onCloseMobile?.();
    await signOut();
    navigate('/login');
  };

  const displayName = profile?.fullName || profile?.full_name || 'User';
  const userInitials = displayName
    .split(' ')
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 md:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Primary navigation"
        className={`fixed left-0 top-0 z-50 md:z-30 flex h-dvh flex-col border-r border-slate-200 bg-white py-3 text-slate-600 transition-[width,transform] duration-200 ease-out ${
          mobileOpen ? 'translate-x-0 w-56 px-3 shadow-xl' : '-translate-x-full md:translate-x-0'
        } ${
          !mobileOpen
            ? isExpanded
              ? 'md:w-56 md:px-2.5'
              : 'md:w-[72px] md:px-2.5'
            : ''
        }`}
      >
        {/* Brand Header & Collapse Toggle */}
        <div
          className={`mb-3 flex shrink-0 items-center ${
            isExpanded ? 'h-10 justify-between px-1' : 'flex-col gap-2'
          }`}
        >
          <NavLink
            to={homePath}
            onClick={onCloseMobile}
            title={isExpanded ? undefined : 'Digo Solution'}
            className={`flex h-9 items-center overflow-hidden rounded-lg transition-colors duration-150 ${
              isExpanded ? 'gap-2.5 justify-start min-w-0' : 'w-9 justify-center'
            }`}
          >
            <img
              src="/logo.png"
              alt="Digo Solution"
              width={32}
              height={32}
              className="h-8 w-8 shrink-0 object-contain"
            />
            {isExpanded && (
              <div className="flex flex-col min-w-0">
                <span className="font-display text-sm font-bold tracking-tight text-slate-900 leading-tight truncate">
                  Digo Solution
                </span>
                <span className="text-[10px] font-medium text-slate-500 truncate">
                  {roleLabel}
                </span>
              </div>
            )}
          </NavLink>

          {onToggleCollapse && !mobileOpen && (
            <button
              type="button"
              onClick={onToggleCollapse}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
              className="hidden md:inline-flex crm-icon-btn h-8 w-8 shrink-0"
            >
              <SidebarSimple weight={collapsed ? 'regular' : 'duotone'} size={17} />
            </button>
          )}

          {mobileOpen && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="crm-icon-btn md:hidden"
            >
              <X weight="bold" size={16} />
            </button>
          )}
        </div>

        {/* Department-Aware Navigation List */}
        <nav className="flex-1 flex flex-col gap-1 overflow-y-auto overflow-x-hidden [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
          {groupedSections.map((group, groupIdx) => {
            const isCollapsible = isAdmin && isExpanded;
            const isSectionOpen = !isCollapsible || openSections[group.section];

            return (
              <div key={group.section} className={groupIdx > 0 && isExpanded ? 'mt-1.5' : ''}>
                {isExpanded ? (
                  isCollapsible ? (
                    <button
                      type="button"
                      onClick={() => toggleSection(group.section)}
                      aria-expanded={isSectionOpen}
                      className="flex h-7 w-full items-center justify-between rounded-md px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400 hover:bg-slate-50 hover:text-slate-600 transition-colors"
                    >
                      <span className="truncate">{group.label}</span>
                      {isSectionOpen ? (
                        <CaretDown aria-hidden="true" weight="bold" size={11} />
                      ) : (
                        <CaretRight aria-hidden="true" weight="bold" size={11} />
                      )}
                    </button>
                  ) : (
                    <div className="flex h-6 items-center px-2.5">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 truncate">
                        {group.label}
                      </span>
                    </div>
                  )
                ) : (
                  groupIdx > 0 && <div className="my-1.5 mx-2 border-t border-slate-100" />
                )}

                {isSectionOpen && (
                  <div className="mt-0.5 flex flex-col gap-0.5">
                    {group.items.map((item) => {
                      const Icon = NAV_ICON_MAP[item.id] || SquaresFour;
                      const linkTo =
                        item.id === 'fin-handoff'
                          ? '/handoff?tab=accounts'
                          : item.id === 'sup-handoff'
                            ? '/handoff?tab=ops'
                            : item.path;

                      return (
                        <NavLink
                          key={item.id}
                          to={linkTo}
                          onClick={onCloseMobile}
                          title={!isExpanded ? item.label : undefined}
                          end={
                            item.path === '/admin' ||
                            item.path === '/marketing' ||
                            item.path === '/hr' ||
                            item.path === '/finance' ||
                            item.path === '/support'
                          }
                          aria-label={item.label}
                          className={({ isActive }) => {
                            const active =
                              isAdmin && !isExpanded && group.section !== 'admin'
                                ? isActive || isCollapsedAdminRootActive(item.path, location.pathname)
                                : item.id === 'fin-handoff'
                                  ? location.pathname === '/handoff' &&
                                    location.search.includes('tab=accounts')
                                  : item.id === 'sup-handoff'
                                    ? location.pathname === '/handoff' &&
                                      !location.search.includes('tab=accounts')
                                    : isActive;

                            return `shrink-0 relative flex h-9 items-center rounded-lg transition-colors duration-150 group/item ${
                              isExpanded ? 'px-2.5 gap-2.5 justify-start' : 'justify-center px-0'
                            } ${
                              active
                                ? 'bg-blue-600 text-white font-semibold'
                                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 font-medium'
                            }`;
                          }}
                        >
                          {({ isActive }) => {
                            const active =
                              isAdmin && !isExpanded && group.section !== 'admin'
                                ? isActive || isCollapsedAdminRootActive(item.path, location.pathname)
                                : item.id === 'fin-handoff'
                                  ? location.pathname === '/handoff' &&
                                    location.search.includes('tab=accounts')
                                  : item.id === 'sup-handoff'
                                    ? location.pathname === '/handoff' &&
                                      !location.search.includes('tab=accounts')
                                    : isActive;

                            return (
                              <>
                                <Icon
                                  aria-hidden="true"
                                  weight={active ? 'fill' : 'duotone'}
                                  className={`h-[18px] w-[18px] shrink-0 transition-colors duration-150 ${
                                    active
                                      ? 'text-white'
                                      : 'text-slate-500 group-hover/item:text-slate-900'
                                  }`}
                                />

                                {isExpanded && (
                                  <span className="truncate text-xs">{item.label}</span>
                                )}

                                {item.id === 'sup-tickets' && escalatedTicketsCount > 0 && (
                                  isExpanded ? (
                                    <span className="ml-auto rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
                                      {escalatedTicketsCount}
                                    </span>
                                  ) : (
                                    <span
                                      aria-label={`${escalatedTicketsCount} escalated tickets`}
                                      className="absolute right-2 top-1.5 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-white"
                                    />
                                  )
                                )}
                              </>
                            );
                          }}
                        </NavLink>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* User Profile Link & Sign Out Footer */}
        <div className="relative mt-auto shrink-0 border-t border-slate-200 pt-2.5">
          {isExpanded ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-1">
                <NavLink
                  to="/profile"
                  onClick={onCloseMobile}
                  title={`Open ${displayName}'s profile`}
                  className={({ isActive }) =>
                    `flex flex-1 min-w-0 items-center gap-2.5 rounded-lg px-1.5 py-1.5 transition-colors duration-150 group/profile ${
                      isActive ? 'bg-blue-50 ring-1 ring-blue-200' : 'hover:bg-slate-100'
                    }`
                  }
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-xs font-semibold text-white">
                    {userInitials}
                  </div>
                  <div className="min-w-0 flex-1 text-left">
                    <div className="truncate text-xs font-semibold text-slate-900 group-hover/profile:text-blue-600">
                      {displayName}
                    </div>
                    <div className="truncate text-[11px] text-slate-500">{roleLabel}</div>
                  </div>
                </NavLink>

                <button
                  type="button"
                  onClick={handleSignOut}
                  title="Sign out"
                  aria-label="Sign out"
                  className="crm-icon-btn h-8 w-8 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                >
                  <SignOut weight="bold" size={16} />
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1.5">
              <NavLink
                to="/profile"
                title={`${displayName} · ${roleLabel}`}
                aria-label={`Open profile for ${displayName} (${roleLabel})`}
                className={({ isActive }) =>
                  `flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-white transition-colors duration-150 ${
                    isActive ? 'bg-blue-600' : 'bg-slate-900 hover:bg-slate-800'
                  }`
                }
              >
                {userInitials}
              </NavLink>

              <button
                type="button"
                onClick={handleSignOut}
                title="Sign out"
                aria-label="Sign out"
                className="crm-icon-btn h-8 w-9 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
              >
                <SignOut weight="bold" size={16} />
              </button>
            </div>
          )}
        </div>
      </aside>
    </>
  );
};
