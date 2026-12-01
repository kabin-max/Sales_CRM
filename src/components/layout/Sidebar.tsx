import React, { useState, useRef, useEffect, useMemo } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  SquaresFour,
  Users,
  CheckSquare,
  ChartBar,
  ShieldCheck,
  LockKey,
  UserSwitch,
  CheckCircle,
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
  X,
  type IconProps,
} from '@phosphor-icons/react';
import { useAuth } from '../../context/AuthContext';
import {
  departmentDisplayName,
  departmentHomePath,
  getVisibleNavItems,
  normalizeDepartmentCode,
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
  'hr-dashboard': Users,
  'hr-applications': Briefcase,
  'hr-leave': CalendarCheck,
  'fin-dashboard': Receipt,
  'fin-handoff': ClipboardText,
  'fin-invoices': Receipt,
  'fin-aws': FileText,
  'sup-dashboard': Lifebuoy,
  'sup-handoff': ClipboardText,
  'sup-tickets': Lifebuoy,
  'sup-inquiries': ChatCircleText,
  'sup-consultations': CalendarCheck,
  'sup-queries': Question,
  'common-leave': CalendarCheck,
  'common-requests': PaperPlaneTilt,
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

export const Sidebar: React.FC<SidebarProps> = ({ mobileOpen = false, onCloseMobile }) => {
  const navigate = useNavigate();
  const { user, profile, impersonatePersona, personaList } = useAuth();
  const [isHovered, setIsHovered] = useState(false);
  const [isFocusedWithin, setIsFocusedWithin] = useState(false);
  const [showPersonaMenu, setShowPersonaMenu] = useState(false);
  const personaMenuRef = useRef<HTMLDivElement>(null);

  const deptCode = normalizeDepartmentCode(profile?.role);
  const isAdmin = deptCode === 'admin';
  const roleLabel = departmentDisplayName(deptCode);
  const homePath = departmentHomePath(deptCode);
  const isExpanded = isHovered || isFocusedWithin || mobileOpen;

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (personaMenuRef.current && !personaMenuRef.current.contains(event.target as Node)) {
        setShowPersonaMenu(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowPersonaMenu(false);
        onCloseMobile?.();
      }
    };
    if (showPersonaMenu || mobileOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showPersonaMenu, mobileOpen, onCloseMobile]);

  const groupedSections = useMemo(() => {
    const granted = resolvePermissions(profile);
    const items = getVisibleNavItems(granted, { isAdmin });
    const groups = new Map<NavSection, NavItem[]>();

    for (const item of items) {
      const targetSection: NavSection = isAdmin
        ? item.section === 'admin'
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
        ? sec === 'admin'
          ? 'Management'
          : 'Department Dashboards'
        : sec === deptCode
          ? roleLabel
          : SECTION_LABELS[sec],
      items: groups.get(sec)!,
    }));
  }, [profile, isAdmin, deptCode, roleLabel]);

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
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => {
          setIsHovered(false);
          setShowPersonaMenu(false);
        }}
        onFocusCapture={() => setIsFocusedWithin(true)}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsFocusedWithin(false);
            setShowPersonaMenu(false);
          }
        }}
        aria-label="Primary navigation"
        className={`fixed left-0 top-0 z-40 flex h-dvh flex-col border-r border-slate-200 bg-white py-3 text-slate-600 transition-transform md:transition-[width,padding,box-shadow] duration-150 ease-out ${
          mobileOpen ? 'translate-x-0 w-64 px-3.5 shadow-xl' : '-translate-x-full md:translate-x-0'
        } ${
          !mobileOpen
            ? isExpanded
              ? 'md:w-64 md:px-3.5 md:shadow-xl md:shadow-slate-900/10'
              : 'md:w-[72px] md:px-2.5'
            : ''
        }`}
      >
        {/* Brand Header */}
        <div className="mb-4 flex h-10 shrink-0 items-center justify-between px-1">
          <NavLink
            to={homePath}
            onClick={onCloseMobile}
            className={`flex h-10 items-center overflow-hidden rounded-lg transition-colors duration-150 ${
              isExpanded ? 'gap-2.5 justify-start' : 'w-full justify-center'
            }`}
          >
            <img
              src="/logo.png"
              alt="Digo Solution"
              width={32}
              height={32}
              className="h-8 w-8 shrink-0 object-contain"
            />
            <div
              className={`flex flex-col whitespace-nowrap transition-opacity duration-150 ${
                isExpanded ? 'opacity-100' : 'opacity-0 w-0 pointer-events-none'
              }`}
            >
              <span className="font-display text-sm font-bold tracking-tight text-slate-900 leading-tight">
                Digo Solution
              </span>
              <span className="text-[10px] font-medium text-slate-500">
                {roleLabel}
              </span>
            </div>
          </NavLink>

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
        <nav className="flex-1 flex flex-col gap-0.5 overflow-y-auto overflow-x-hidden [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
          {groupedSections.map((group, groupIdx) => (
            <React.Fragment key={group.section}>
              <div
                className={`shrink-0 flex items-center px-2.5 overflow-hidden transition-all duration-150 ${
                  isExpanded
                    ? `${groupIdx > 0 ? 'mt-3' : ''} mb-1 h-6 opacity-100`
                    : 'h-0 my-0 opacity-0 pointer-events-none'
                }`}
              >
                <span className="block text-[10px] font-semibold uppercase tracking-wider leading-none text-slate-400 whitespace-nowrap">
                  {group.label}
                </span>
              </div>

              {group.items.map((item) => {
                const Icon = NAV_ICON_MAP[item.id] || SquaresFour;
                return (
                  <NavLink
                    key={item.id}
                    to={item.path}
                    onClick={onCloseMobile}
                    end={
                      item.path === '/admin' ||
                      item.path === '/marketing' ||
                      item.path === '/hr' ||
                      item.path === '/finance' ||
                      item.path === '/support'
                    }
                    aria-label={item.label}
                    className={({ isActive }) =>
                      `shrink-0 relative flex h-9 items-center rounded-lg transition-colors duration-150 group/item ${
                        isExpanded ? 'px-2.5 gap-2.5 justify-start' : 'justify-center px-0'
                      } ${
                        isActive
                          ? 'bg-blue-600 text-white font-semibold'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 font-medium'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Icon
                          aria-hidden="true"
                          weight={isActive ? 'fill' : 'duotone'}
                          className={`h-[18px] w-[18px] shrink-0 transition-colors duration-150 ${
                            isActive ? 'text-white' : 'text-slate-500 group-hover/item:text-slate-900'
                          }`}
                        />

                        <span
                          className={`whitespace-nowrap text-xs transition-opacity duration-150 ${
                            isExpanded
                              ? 'opacity-100 truncate'
                              : 'opacity-0 w-0 overflow-hidden pointer-events-none'
                          }`}
                        >
                          {item.label}
                        </span>

                        {isExpanded && group.section === 'admin' && (
                          <span
                            className={`ml-auto rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              isActive ? 'bg-white/20 text-white' : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            Admin
                          </span>
                        )}

                        {!isExpanded && (
                          <span className="pointer-events-none absolute left-full ml-2.5 z-50 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-xs font-medium text-white opacity-0 shadow-md transition-opacity duration-150 group-hover/item:opacity-100">
                            {item.label}
                          </span>
                        )}
                      </>
                    )}
                  </NavLink>
                );
              })}
            </React.Fragment>
          ))}
        </nav>

        {/* User Profile Link & View-As Switcher Footer */}
        <div ref={personaMenuRef} className="relative mt-auto shrink-0 border-t border-slate-200 pt-2.5">
          {isExpanded ? (
            <div className="flex flex-col gap-2">
              {!import.meta.env.PROD && (
                <button
                  type="button"
                  onClick={() => setShowPersonaMenu(!showPersonaMenu)}
                  className="flex h-9 w-full items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors duration-150"
                >
                  <span className="flex items-center gap-2 truncate">
                    <UserSwitch aria-hidden="true" weight="bold" className="h-4 w-4 text-blue-600 shrink-0" />
                    <span className="truncate">View As: {displayName.split(' ')[0]}</span>
                  </span>
                  <span className="text-[11px] font-medium text-blue-600">Switch</span>
                </button>
              )}

              <NavLink
                to="/profile"
                onClick={onCloseMobile}
                title={`Open ${displayName}'s profile`}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 rounded-lg px-1.5 py-1.5 transition-colors duration-150 group/profile ${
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
            </div>
          ) : (
            <div className="relative flex justify-center group/user">
              <NavLink
                to="/profile"
                aria-label={`Open profile for ${displayName} (${roleLabel})`}
                className={({ isActive }) =>
                  `flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold text-white transition-colors duration-150 ${
                    isActive ? 'bg-blue-600' : 'bg-slate-900 hover:bg-slate-800'
                  }`
                }
              >
                {userInitials}
              </NavLink>

              <span className="pointer-events-none absolute left-full ml-2.5 z-50 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-xs font-medium text-white opacity-0 shadow-md transition-opacity duration-150 group-hover/user:opacity-100">
                {displayName} · {roleLabel}
              </span>
            </div>
          )}

          {showPersonaMenu && !import.meta.env.PROD && (
            <div
              aria-label="Switch department view"
              className={`absolute z-50 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl ${
                isExpanded ? 'bottom-full mb-2 left-0 right-0' : 'left-full bottom-0 ml-2.5 w-60'
              }`}
            >
              <div className="mb-1 border-b border-slate-100 px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                View As
              </div>
              <div className="max-h-72 overflow-y-auto space-y-0.5">
                {personaList.map((p) => {
                  const isCurrent = user?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        impersonatePersona(p.id);
                        setShowPersonaMenu(false);
                        onCloseMobile?.();
                        navigate(departmentHomePath(p.role));
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors duration-150 ${
                        isCurrent
                          ? 'bg-blue-50 font-semibold text-blue-700'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="truncate font-medium text-slate-900">{p.name}</div>
                        <div className="truncate text-[11px] text-slate-500">
                          {departmentDisplayName(p.role)}
                        </div>
                      </div>
                      {isCurrent && (
                        <CheckCircle aria-hidden="true" weight="fill" className="h-4 w-4 shrink-0 text-blue-600" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
};
