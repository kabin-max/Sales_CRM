import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Article,
  ArrowsLeftRight,
  Briefcase,
  CalendarCheck,
  CaretDown,
  ChartBar,
  ChatCircleText,
  CheckSquare,
  ClipboardText,
  Clock,
  EnvelopeSimple,
  FileText,
  Handshake,
  House,
  IdentificationCard,
  Kanban,
  Lifebuoy,
  ListChecks,
  MegaphoneSimple,
  PaperPlaneTilt,
  PushPin,
  Question,
  Receipt,
  ShieldCheck,
  SidebarSimple,
  SignOut,
  SquaresFour,
  Target,
  UserPlus,
  Users,
  UsersThree,
  Wallet,
  X,
  type IconProps,
} from '@phosphor-icons/react';
import { useAuth } from '../../context/AuthContext';
import { cmsService } from '../../lib/cmsService';
import { supabase, isSupabaseConfigured, cmsRealtimeClient } from '../../lib/supabase';
import {
  PERMISSIONS,
  buildNavSections,
  departmentHomePath,
  findActiveNavItem,
  findSection,
  hasPermission,
  navItemHref,
  navItemsFor,
  profileRoleBadgeLabel,
  resolveNavViewer,
  type NavItem,
  type NavSectionModel,
} from '../../lib/rbac';
import { readJson, writeJson } from '../../lib/browserPrefs';
import { preloadPage } from '@/lib/lazyPage';

interface SidebarProps {
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  /** Tablet: the expanded sidebar floats over the page instead of pushing it. */
  overlay?: boolean;
}

type IconComponent = React.ComponentType<IconProps>;

const NAV_ICON_MAP: Record<string, IconComponent> = {
  'admin-overview': ShieldCheck,
  'admin-employees': Users,
  'admin-audit': FileText,
  'admin-sales-dashboard': SquaresFour,
  'admin-marketing-dashboard': SquaresFour,
  'admin-hr-dashboard': SquaresFour,
  'admin-finance-dashboard': SquaresFour,
  'admin-support-dashboard': SquaresFour,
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
  'admin-hr-applications': FileText,
  'admin-hr-recruitment': UserPlus,
  'admin-hr-jobs': Briefcase,
  'admin-hr-applicants': IdentificationCard,
  'admin-hr-directory': UsersThree,
  'admin-hr-attendance': Clock,
  'admin-hr-payroll': Wallet,
  'admin-hr-performance': Target,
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
  'mkt-dashboard': SquaresFour,
  'mkt-blogs': Article,
  'mkt-careers': Briefcase,
  'mkt-partners': Handshake,
  'mkt-projects': Kanban,
  'mkt-tasks': ListChecks,
  'mkt-social': MegaphoneSimple,
  'mkt-team': UsersThree,
  'hr-dashboard': SquaresFour,
  'hr-applications': UserPlus,
  'hr-leave': CalendarCheck,
  'hr-directory': UsersThree,
  'hr-attendance': Clock,
  'hr-payroll': Wallet,
  'hr-performance': Target,
  'hr-analytics': ChartBar,
  'fin-dashboard': SquaresFour,
  'fin-handoff': ClipboardText,
  'fin-invoices': Receipt,
  'fin-aws': FileText,
  'fin-partner-fields': ListChecks,
  'fin-payroll': Wallet,
  'sup-dashboard': SquaresFour,
  'sup-handoff': ClipboardText,
  'sup-tickets': Lifebuoy,
  'sup-inquiries': ChatCircleText,
  'sup-consultations': CalendarCheck,
  'sup-queries': Question,
  'workspace-overview': House,
  'common-leave': CalendarCheck,
  'common-attendance': Clock,
  'common-payslips': Wallet,
  'common-performance': ChartBar,
  'common-requests': PaperPlaneTilt,
  'common-hiring': ClipboardText,
  'team-lead-workspace': Users,
  'team-handover': ArrowsLeftRight,
  'admin-handover': ArrowsLeftRight,
};

/** Admin sections shown as one icon each when the sidebar is collapsed. */
const SECTION_ICONS: Record<string, IconComponent> = {
  sales: Handshake,
  marketing: MegaphoneSimple,
  hr: UsersThree,
  finance: Receipt,
  support: Lifebuoy,
  common: CalendarCheck,
};

/** Enough for every page of most people; the rest load on hover or focus. */
const PRELOADED_PAGES = 14;

const TICKET_ITEM_IDS = new Set(['sup-tickets', 'admin-support-tickets']);

const asStringArray = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
const asRecord = (v: unknown): Record<string, boolean> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, boolean>) : {};

interface NavRowProps {
  item: NavItem;
  active: boolean;
  expanded: boolean;
  badge: number;
  pinned?: boolean;
  onTogglePin?: (id: string) => void;
  onNavigate?: () => void;
}

const NavRow: React.FC<NavRowProps> = ({ item, active, expanded, badge, pinned, onTogglePin, onNavigate }) => {
  const Icon = NAV_ICON_MAP[item.id] || SquaresFour;
  const preload = () => void preloadPage(navItemHref(item));
  return (
    <div className="group/item relative shrink-0">
      <Link
        to={navItemHref(item)}
        onClick={onNavigate}
        onPointerEnter={preload}
        onFocus={preload}
        title={expanded ? undefined : item.label}
        aria-label={badge > 0 ? `${item.label}, ${badge} escalated` : item.label}
        aria-current={active ? 'page' : undefined}
        className={`relative flex h-10 items-center rounded-lg transition-colors duration-150 ${expanded ? 'md:h-8' : 'md:h-9'} ${
          expanded ? `gap-2.5 pl-2.5 ${onTogglePin ? 'pr-8' : 'pr-2.5'}` : 'justify-center'
        } ${
          active
            ? 'bg-blue-600 font-semibold text-white'
            : 'font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900'
        }`}
      >
        <Icon
          aria-hidden="true"
          weight={active ? 'fill' : 'duotone'}
          className={`h-[18px] w-[18px] shrink-0 ${active ? 'text-white' : 'text-slate-500 group-hover/item:text-slate-900'}`}
        />
        {expanded && <span className="truncate text-[13px]">{item.label}</span>}
        {badge > 0 &&
          (expanded ? (
            <span className="ml-auto rounded-full bg-rose-500 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white tabular-nums">
              {badge}
            </span>
          ) : (
            <span aria-hidden="true" className="absolute right-2 top-1.5 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-white" />
          ))}
      </Link>
      {expanded && onTogglePin && (
        <button
          type="button"
          onClick={() => onTogglePin(item.id)}
          aria-pressed={Boolean(pinned)}
          aria-label={pinned ? `Unpin ${item.label}` : `Pin ${item.label} to the top`}
          title={pinned ? 'Unpin' : 'Pin to the top'}
          className={`absolute right-1 top-1 flex h-8 w-8 md:h-6 md:w-6 items-center justify-center rounded-md transition-opacity focus-visible:opacity-100 md:opacity-0 md:group-hover/item:opacity-100 ${
            active ? 'text-white hover:bg-white/20' : 'text-slate-400 hover:bg-slate-200 hover:text-slate-700'
          }`}
        >
          <PushPin aria-hidden="true" weight={pinned ? 'fill' : 'regular'} size={13} />
        </button>
      )}
    </div>
  );
};

export const Sidebar: React.FC<SidebarProps> = ({
  collapsed = false,
  onToggleCollapse,
  mobileOpen = false,
  onCloseMobile,
  overlay = false,
}) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { profile, signOut } = useAuth();
  const [escalatedTicketsCount, setEscalatedTicketsCount] = useState(0);
  const navRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const viewer = useMemo(() => resolveNavViewer(profile), [profile]);
  const roleLabel = profileRoleBadgeLabel(profile);
  const homePath = departmentHomePath(viewer.department);
  const isExpanded = mobileOpen || !collapsed;
  const canViewTickets = viewer.isAdmin || hasPermission(viewer.granted, PERMISSIONS.TICKET_MANAGE);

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

  const items = useMemo(() => navItemsFor(viewer), [viewer]);
  const sections = useMemo(() => buildNavSections(viewer, items), [viewer, items]);
  // Once the first page has settled, fetch the code of the pages this person
  // can open, one at a time, so opening one does not wait for a download.
  useEffect(() => {
    let stopped = false;
    const timer = window.setTimeout(async () => {
      for (const item of items.slice(0, PRELOADED_PAGES)) {
        if (stopped) return;
        await preloadPage(navItemHref(item));
      }
    }, 2000);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [items]);
  const activeItem = findActiveNavItem(items, location.pathname, location.search);
  const activeSectionKey = findSection(sections, activeItem?.id)?.key;

  // Pinned pages and open sections are remembered per person, in this browser.
  const pinsKey = `digo_crm_nav_pins_v1:${profile?.id ?? ''}`;
  const sectionsKey = `digo_crm_nav_sections_v1:${profile?.id ?? ''}`;
  const [pins, setPins] = useState<string[]>([]);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setPins(asStringArray(readJson(pinsKey)));
    setOpenSections(asRecord(readJson(sectionsKey)));
  }, [pinsKey, sectionsKey]);

  const togglePin = useCallback(
    (id: string) => {
      const next = pins.includes(id) ? pins.filter((p) => p !== id) : [...pins, id];
      setPins(next);
      writeJson(pinsKey, next);
    },
    [pins, pinsKey],
  );
  const pinnedItems = pins.map((id) => items.find((i) => i.id === id)).filter((i): i is NavItem => Boolean(i));

  // Employees have one short list, so it starts open. Admin has every
  // department, so only Management and the current department start open.
  const isSectionOpen = (key: string) => openSections[key] ?? (!viewer.isAdmin || key === 'admin' || key === activeSectionKey);
  const setSectionOpen = (key: string, open: boolean) => {
    const next = { ...openSections, [key]: open };
    setOpenSections(next);
    writeJson(sectionsKey, next);
  };

  // Going to a page in a closed section opens it, so the current page is always visible.
  useEffect(() => {
    if (!activeSectionKey) return;
    setOpenSections((prev) => (prev[activeSectionKey] === false ? { ...prev, [activeSectionKey]: true } : prev));
  }, [activeSectionKey, location.pathname]);

  useEffect(() => {
    navRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [activeItem?.id, isExpanded]);

  useEffect(() => {
    if (!mobileOpen) return;
    closeButtonRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseMobile?.();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen, onCloseMobile]);

  // Collapsed Admin sidebar: one icon per department opens its pages beside it.
  const [flyout, setFlyout] = useState<{ key: string; top: number } | null>(null);
  const flyoutRef = useRef<HTMLDivElement>(null);
  const flyoutTriggerRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => setFlyout(null), [location.pathname, location.search, isExpanded]);
  useEffect(() => {
    if (!flyout) return;
    flyoutRef.current?.querySelector('a')?.focus();
    const onPointer = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!flyoutRef.current?.contains(target) && !flyoutTriggerRef.current?.contains(target)) setFlyout(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setFlyout(null);
      flyoutTriggerRef.current?.focus();
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [flyout]);
  const flyoutSection = flyout ? sections.find((s) => s.key === flyout.key) : undefined;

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

  const badgeFor = (item: NavItem) => (TICKET_ITEM_IDS.has(item.id) ? escalatedTicketsCount : 0);
  const renderItem = (item: NavItem, expanded: boolean, pinnable = expanded) => (
    <NavRow
      key={item.id}
      item={item}
      active={item.id === activeItem?.id}
      expanded={expanded}
      badge={badgeFor(item)}
      pinned={pins.includes(item.id)}
      onTogglePin={pinnable ? togglePin : undefined}
      onNavigate={onCloseMobile}
    />
  );
  const renderGroups = (section: NavSectionModel, pinnable: boolean) =>
    section.groups.map((group) => (
      <div key={group.label ?? 'main'} className="flex flex-col gap-0.5">
        {group.label && (
          <div className="px-2.5 pb-0.5 pt-2 text-[11px] font-medium text-slate-400">{group.label}</div>
        )}
        {group.items.map((item) => renderItem(item, true, pinnable))}
      </div>
    ));

  return (
    <>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 bg-slate-900/40 md:hidden" onClick={onCloseMobile} aria-hidden="true" />
      )}
      {overlay && !collapsed && !mobileOpen && (
        <div
          className="fixed inset-0 z-40 hidden bg-slate-900/30 md:block"
          onClick={onToggleCollapse}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Primary navigation"
        className={`fixed left-0 top-0 z-50 flex h-dvh flex-col border-r border-slate-200 bg-white py-3 text-slate-600 transition-[width,transform,visibility] duration-200 ease-out ${
          mobileOpen
            ? 'w-72 max-w-[85vw] translate-x-0 px-3 shadow-xl'
            : `-translate-x-full max-md:invisible md:translate-x-0 md:px-2.5 ${isExpanded ? 'md:w-60' : 'md:w-[72px]'} ${
                overlay && isExpanded ? 'md:shadow-xl' : 'md:z-30'
              }`
        }`}
      >
        {/* Brand & collapse toggle */}
        <div className={`mb-2 flex shrink-0 items-center ${isExpanded ? 'h-10 justify-between px-1' : 'flex-col gap-2'}`}>
          <Link
            to={homePath}
            onClick={onCloseMobile}
            aria-label="Digo Solution home"
            title={isExpanded ? undefined : 'Home'}
            className={`flex h-9 items-center overflow-hidden rounded-lg ${
              isExpanded ? 'min-w-0 justify-start gap-2.5' : 'w-9 justify-center'
            }`}
          >
            <img src="/logo.png" alt="" width={32} height={32} className="h-8 w-8 shrink-0 object-contain" />
            {isExpanded && (
              <span className="truncate font-display text-sm font-bold tracking-tight text-slate-900">Digo Solution</span>
            )}
          </Link>

          {onToggleCollapse && !mobileOpen && (
            <button
              type="button"
              onClick={onToggleCollapse}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
              className="crm-icon-btn hidden h-8 w-8 shrink-0 md:inline-flex"
            >
              <SidebarSimple weight={collapsed ? 'regular' : 'duotone'} size={17} />
            </button>
          )}

          {mobileOpen && (
            <button
              ref={closeButtonRef}
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="crm-icon-btn h-10 w-10 md:hidden"
            >
              <X weight="bold" size={16} />
            </button>
          )}
        </div>

        <nav ref={navRef} aria-label="Pages" className="flex flex-1 flex-col gap-1 overflow-y-auto overflow-x-hidden pb-2 [scrollbar-width:thin]">
          {isExpanded ? (
            <>
              {pinnedItems.length > 0 && (
                <div className="mb-1 border-b border-slate-100 pb-2">
                  <div className="flex h-7 items-center px-2.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Pinned
                  </div>
                  <div className="flex flex-col gap-0.5">{pinnedItems.map((item) => renderItem(item, true))}</div>
                </div>
              )}
              {sections.map((section) => {
                // The first two links need no heading to explain them.
                if (section.key === 'home') {
                  const homeItems = section.groups.flatMap((g) => g.items).filter((i) => !pinnedItems.includes(i));
                  return homeItems.length > 0 ? (
                    <div key={section.key} className="mb-1 flex flex-col gap-0.5">
                      {homeItems.map((item) => renderItem(item, true))}
                    </div>
                  ) : null;
                }
                const open = isSectionOpen(section.key);
                const panelId = `nav-section-${section.key.replace(/\W+/g, '-')}`;
                return (
                  <div key={section.key}>
                    <button
                      type="button"
                      onClick={() => setSectionOpen(section.key, !open)}
                      aria-expanded={open}
                      aria-controls={panelId}
                      className={`flex h-10 w-full items-center justify-between rounded-md px-2.5 md:h-7 text-[11px] font-semibold uppercase tracking-wide transition-colors hover:bg-slate-50 hover:text-slate-900 ${
                        section.key === activeSectionKey ? 'text-slate-900' : 'text-slate-500'
                      }`}
                    >
                      <span className="truncate">{section.label}</span>
                      <CaretDown
                        aria-hidden="true"
                        weight="bold"
                        size={11}
                        className={`transition-transform duration-150 ${open ? '' : '-rotate-90'}`}
                      />
                    </button>
                    <div id={panelId} hidden={!open} className="mb-1">
                      {open &&
                        renderGroups(
                          // A pinned page is already at the top: listing it twice would highlight it twice.
                          {
                            ...section,
                            groups: section.groups
                              .map((g) => ({ ...g, items: g.items.filter((i) => !pinnedItems.includes(i)) }))
                              .filter((g) => g.items.length > 0),
                          },
                          true,
                        )}
                    </div>
                  </div>
                );
              })}
            </>
          ) : (
            sections.map((section, index) => {
              const SectionIcon = SECTION_ICONS[section.key];
              if (!viewer.isAdmin || !SectionIcon) {
                return (
                  <div
                    key={section.key}
                    className={`flex flex-col gap-0.5 ${index > 0 ? 'mt-1 border-t border-slate-100 pt-2' : ''}`}
                  >
                    {section.groups.flatMap((g) => g.items).map((item) => renderItem(item, false))}
                  </div>
                );
              }
              const isCurrent = section.key === activeSectionKey;
              return (
                <button
                  key={section.key}
                  type="button"
                  title={section.label}
                  aria-label={section.label}
                  aria-haspopup="true"
                  aria-expanded={flyout?.key === section.key}
                  onClick={(e) => {
                    flyoutTriggerRef.current = e.currentTarget;
                    const { top } = e.currentTarget.getBoundingClientRect();
                    setFlyout((prev) => (prev?.key === section.key ? null : { key: section.key, top }));
                  }}
                  className={`relative flex h-9 shrink-0 items-center justify-center rounded-lg transition-colors ${
                    isCurrent
                      ? 'bg-blue-600 text-white'
                      : flyout?.key === section.key
                        ? 'bg-slate-100 text-slate-900'
                        : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <SectionIcon aria-hidden="true" weight={isCurrent ? 'fill' : 'duotone'} size={18} />
                  {section.key === 'support' && escalatedTicketsCount > 0 && (
                    <span aria-hidden="true" className="absolute right-2 top-1.5 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-white" />
                  )}
                </button>
              );
            })
          )}
        </nav>

        {/* Profile & sign out */}
        <div
          className={`mt-auto flex shrink-0 items-center gap-1 border-t border-slate-200 pt-2.5 ${isExpanded ? '' : 'flex-col'}`}
        >
          <NavLink
            to="/profile"
            onClick={onCloseMobile}
            title={`${displayName} · ${roleLabel}`}
            aria-label={`Open profile for ${displayName} (${roleLabel})`}
            className={({ isActive }) =>
              `flex min-w-0 items-center gap-2.5 rounded-lg p-1.5 transition-colors ${isExpanded ? 'flex-1' : ''} ${
                isActive ? 'bg-blue-50 ring-1 ring-blue-200' : 'hover:bg-slate-100'
              }`
            }
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-xs font-semibold text-white">
              {userInitials}
            </span>
            {isExpanded && (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold text-slate-900">{displayName}</span>
                <span className="block truncate text-[11px] text-slate-500">{roleLabel}</span>
              </span>
            )}
          </NavLink>
          <button
            type="button"
            onClick={handleSignOut}
            title="Sign out"
            aria-label="Sign out"
            className="crm-icon-btn h-9 w-9 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
          >
            <SignOut weight="bold" size={16} />
          </button>
        </div>
      </aside>

      {flyout && flyoutSection && (
        <div
          ref={flyoutRef}
          role="group"
          aria-label={`${flyoutSection.label} pages`}
          style={{ top: `min(${flyout.top}px, max(8px, calc(100dvh - ${flyoutHeight(flyoutSection)}px)))` }}
          className="fixed left-[76px] z-50 max-h-[calc(100dvh-16px)] w-60 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-xl"
        >
          <div className="px-2.5 py-1 text-xs font-semibold text-slate-900">{flyoutSection.label}</div>
          {renderGroups(flyoutSection, false)}
        </div>
      )}
    </>
  );
};

/** Approximate panel height, used only to keep it on screen. */
function flyoutHeight(section: NavSectionModel): number {
  const rows = section.groups.reduce((n, g) => n + g.items.length, 0);
  const headings = section.groups.filter((g) => g.label).length;
  return rows * 34 + headings * 28 + 56;
}
