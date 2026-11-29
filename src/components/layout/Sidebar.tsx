import React, { useState, useRef, useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import {
  SquaresFour,
  Kanban,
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
} from '@phosphor-icons/react';
import { useAuth } from '../../context/AuthContext';
import { UserRole } from '../../types/crm';

interface SidebarProps {
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = () => {
  const { user, profile, impersonatePersona, personaList } = useAuth();
  const [isHovered, setIsHovered] = useState(false);
  const [showPersonaMenu, setShowPersonaMenu] = useState(false);
  const personaMenuRef = useRef<HTMLDivElement>(null);

  const isAdmin = profile?.role === UserRole.ADMIN;

  // Close persona menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (personaMenuRef.current && !personaMenuRef.current.contains(event.target as Node)) {
        setShowPersonaMenu(false);
      }
    };
    if (showPersonaMenu) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showPersonaMenu]);

  const navItems = [
    { name: 'Dashboard', path: '/dashboard', icon: SquaresFour, badge: null },
    { name: 'Leads', path: '/leads', icon: UserPlus, badge: null },
    { name: 'Deals', path: '/pipeline', icon: Kanban, badge: null },
    { name: 'Clients', path: '/clients', icon: Users, badge: null },
    { name: 'Price Quotes', path: '/quotations', icon: FileText, badge: null },
    { name: 'Follow-ups & Tasks', path: '/tasks', icon: CheckSquare, badge: null },
    { name: 'Delivery & Billing', path: '/handoff', icon: ClipboardText, badge: null },
    { name: 'Daily Report', path: '/daily-progress', icon: ChartBar, badge: null },
    { name: 'Sales Team & Targets', path: '/admin/team', icon: ShieldCheck, badge: null },
  ];

  const adminItems = [
    { name: 'History & Backup', path: '/admin/audit-security', icon: LockKey, badge: 'Manager' },
  ];

  const roleLabel =
    profile?.role === UserRole.ADMIN
      ? 'Manager (Admin)'
      : profile?.role === UserRole.OPS
      ? 'Delivery Team'
      : profile?.role === UserRole.ACCOUNTS
      ? 'Accounts & Billing'
      : 'Sales Person';

  const userInitials = (profile?.fullName || profile?.full_name || 'DU')
    .split(' ')
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <aside
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => {
        setIsHovered(false);
        setShowPersonaMenu(false);
      }}
      className={`fixed left-0 top-0 h-screen flex flex-col py-4 z-50 bg-white border-r border-slate-200 text-slate-600 transition-all duration-300 ease-in-out ${
        isHovered ? 'w-72 px-4 shadow-2xl shadow-slate-900/10' : 'w-[72px] px-2.5 shadow-sm'
      }`}
    >
      {/* Brand Header */}
      <NavLink
        to="/dashboard"
        className={`flex items-center mb-6 px-1 transition-all duration-300 overflow-hidden cursor-pointer ${
          isHovered ? 'gap-3 justify-start' : 'justify-center'
        }`}
      >
        <img
          src="/logo.png"
          alt="Digo Logo"
          className="w-10 h-10 object-contain shrink-0 transition-transform duration-300 hover:scale-105"
        />
        <div
          className={`flex flex-col whitespace-nowrap transition-all duration-300 ${
            isHovered
              ? 'opacity-100 max-w-[200px] translate-x-0'
              : 'opacity-0 max-w-0 -translate-x-3 pointer-events-none'
          }`}
        >
          <h1 className="text-base font-extrabold text-slate-900 tracking-tight leading-tight">
            Digo Solution
          </h1>
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
            Sales &amp; Client Portal
          </p>
        </div>
      </NavLink>

      {/* Navigation List */}
      <nav className="flex-1 flex flex-col gap-1.5 overflow-y-auto overflow-x-hidden [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
        {/* Section Heading */}
        <div
          className={`px-2 mb-1 transition-all duration-300 overflow-hidden ${
            isHovered ? 'opacity-100 max-h-6' : 'opacity-0 max-h-0 pointer-events-none'
          }`}
        >
          <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest whitespace-nowrap">
            Main Menu
          </p>
        </div>

        {navItems.map((item) => (
          <NavLink
            key={item.path}
            to={item.path}
            title={!isHovered ? item.name : undefined}
            className={({ isActive }) =>
              `relative flex items-center h-11 transition-all duration-200 rounded-xl group/item ${
                isHovered ? 'px-3 gap-3.5 justify-start' : 'justify-center px-0'
              } ${
                isActive
                  ? 'bg-blue-600 text-white shadow-md shadow-blue-500/25 font-semibold'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`
            }
          >
            {({ isActive }) => (
              <>
                <item.icon
                  weight={isActive ? 'fill' : 'duotone'}
                  className={`text-[22px] h-[22px] w-[22px] shrink-0 transition-transform duration-200 ${
                    isActive ? 'scale-105 text-white' : 'group-hover/item:scale-110 text-slate-500 group-hover/item:text-slate-900'
                  }`}
                />

                <span
                  className={`whitespace-nowrap text-sm font-medium transition-all duration-300 ${
                    isHovered
                      ? 'opacity-100 max-w-[200px] translate-x-0'
                      : 'opacity-0 max-w-0 -translate-x-2 pointer-events-none'
                  }`}
                >
                  {item.name}
                </span>

                {/* Floating tooltip when collapsed and hovered */}
                {!isHovered && (
                  <span className="absolute left-full ml-3 px-2.5 py-1 bg-slate-900 text-white text-xs font-medium rounded-lg shadow-xl border border-slate-700 whitespace-nowrap opacity-0 group-hover/item:opacity-100 transition-opacity duration-200 pointer-events-none z-50">
                    {item.name}
                  </span>
                )}
              </>
            )}
          </NavLink>
        ))}

        {/* Admin Section */}
        {isAdmin && (
          <>
            <div
              className={`px-2 mt-4 mb-1 transition-all duration-300 overflow-hidden ${
                isHovered ? 'opacity-100 max-h-6' : 'opacity-0 max-h-0 pointer-events-none'
              }`}
            >
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest whitespace-nowrap">
                Admin Governance
              </p>
            </div>

            {adminItems.map((item) => (
              <NavLink
                key={item.path}
                to={item.path}
                title={!isHovered ? item.name : undefined}
                className={({ isActive }) =>
                  `relative flex items-center h-11 transition-all duration-200 rounded-xl group/item ${
                    isHovered ? 'px-3 gap-3.5 justify-start' : 'justify-center px-0'
                  } ${
                    isActive
                      ? 'bg-blue-600 text-white shadow-md shadow-blue-500/25 font-semibold'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <item.icon
                      weight={isActive ? 'fill' : 'duotone'}
                      className={`text-[22px] h-[22px] w-[22px] shrink-0 transition-transform duration-200 ${
                        isActive ? 'scale-105 text-white' : 'group-hover/item:scale-110 text-slate-500 group-hover/item:text-slate-900'
                      }`}
                    />

                    <span
                      className={`whitespace-nowrap text-sm font-medium transition-all duration-300 ${
                        isHovered
                          ? 'opacity-100 max-w-[200px] translate-x-0'
                          : 'opacity-0 max-w-0 -translate-x-2 pointer-events-none'
                      }`}
                    >
                      {item.name}
                    </span>

                    {isHovered && (
                      <span className="ml-auto rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        Admin
                      </span>
                    )}

                    {!isHovered && (
                      <span className="absolute left-full ml-3 px-2.5 py-1 bg-slate-900 text-white text-xs font-medium rounded-lg shadow-xl border border-slate-700 whitespace-nowrap opacity-0 group-hover/item:opacity-100 transition-opacity duration-200 pointer-events-none z-50">
                        {item.name} (Admin)
                      </span>
                    )}
                  </>
                )}
              </NavLink>
            ))}
          </>
        )}
      </nav>

      {/* User & Persona Switcher Footer */}
      <div ref={personaMenuRef} className="mt-auto pt-3 border-t border-slate-200 flex flex-col relative">
        {/* Expanded Persona Switcher */}
        {isHovered ? (
          <div className="flex flex-col gap-2">
            <button
              onClick={() => setShowPersonaMenu(!showPersonaMenu)}
              className="w-full flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100/90 px-3 py-2 text-xs font-medium text-slate-700 transition-all duration-150 cursor-pointer"
              title="Switch Team Member View"
            >
              <div className="flex items-center gap-2 truncate">
                <UserSwitch weight="bold" className="h-4 w-4 text-blue-600 shrink-0" />
                <span className="truncate">View As: {(profile?.fullName || profile?.full_name || 'User').split(' ')[0]}</span>
              </div>
              <span className="text-[10px] font-bold rounded-md bg-white border border-slate-200 px-1.5 py-0.5 text-slate-700 shadow-2xs">
                Change
              </span>
            </button>

            {/* Current User Card */}
            <div className="flex items-center gap-3 px-1 py-1">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 font-bold text-xs text-white shadow-sm">
                {userInitials}
              </div>
              <div className="flex flex-col truncate">
                <span className="text-xs font-bold text-slate-900 truncate">
                  {profile?.fullName || profile?.full_name || 'Active User'}
                </span>
                <span className="text-[11px] font-medium text-slate-500 truncate">
                  {roleLabel}
                </span>
              </div>
            </div>
          </div>
        ) : (
          /* Collapsed User Avatar with Tooltip and Click Switch */
          <div className="flex justify-center relative group/user">
            <button
              onClick={() => setShowPersonaMenu(!showPersonaMenu)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 font-bold text-xs text-white shadow-sm hover:ring-2 hover:ring-blue-500 transition-all cursor-pointer"
              title={`Active: ${profile?.fullName || 'User'} (${roleLabel})`}
            >
              {userInitials}
            </button>

            <span className="absolute left-full ml-3 px-2.5 py-1.5 bg-slate-900 text-white text-xs font-medium rounded-lg shadow-xl border border-slate-700 whitespace-nowrap opacity-0 group-hover/user:opacity-100 transition-opacity duration-200 pointer-events-none z-50">
              {profile?.fullName || 'User'} • {roleLabel} (Click to switch)
            </span>
          </div>
        )}

        {/* Persona Switch Menu Popover */}
        {showPersonaMenu && (
          <div
            className={`absolute z-[60] rounded-xl border border-slate-200 bg-white p-2 shadow-2xl ${
              isHovered
                ? 'bottom-full mb-2 left-0 right-0'
                : 'left-full bottom-0 ml-3 w-64'
            }`}
          >
            <div className="px-2 py-1.5 text-xs font-semibold text-slate-700 border-b border-slate-100 mb-1 flex items-center justify-between">
              <span>Switch Team View</span>
              <span className="text-[10px] text-slate-400 font-normal">Preview</span>
            </div>
            <div className="space-y-1">
              {personaList.map((p) => {
                const isCurrent = user?.id === p.id;
                return (
                  <button
                    key={p.id}
                    onClick={() => {
                      impersonatePersona(p.id);
                      setShowPersonaMenu(false);
                    }}
                    className={`w-full flex items-center justify-between rounded-lg px-2.5 py-2 text-xs text-left transition-colors cursor-pointer ${
                      isCurrent
                        ? 'bg-blue-50 font-semibold text-blue-700'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="truncate pr-2">
                      <div className="font-medium text-slate-900">{p.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {p.role === UserRole.ADMIN
                          ? 'Manager (Admin)'
                          : p.role === UserRole.OPS
                          ? 'Delivery Team'
                          : p.role === UserRole.ACCOUNTS
                          ? 'Accounts & Billing'
                          : 'Sales Person'}
                      </div>
                    </div>
                    {isCurrent && <CheckCircle weight="fill" className="h-4 w-4 text-blue-600 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
