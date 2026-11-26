import React, { useState } from 'react';
import { NavLink } from 'react-router-dom';
import {
  Kanban,
  Users,
  CheckSquare,
  ChartBar,
  ShieldCheck,
  LockKey,
  CaretLeft,
  CaretRight,
  UserSwitch,
  CheckCircle,
  BuildingOffice,
  FileText,
  UserPlus,
  ClipboardText,
} from '@phosphor-icons/react';
import { useAuth } from '../../context/AuthContext';
import { UserRole } from '../../types/crm';

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ collapsed, onToggleCollapse }) => {
  const { user, profile, impersonatePersona, personaList } = useAuth();
  const [showPersonaMenu, setShowPersonaMenu] = useState(false);

  const isAdmin = profile?.role === UserRole.ADMIN;

  const navItems = [
    { name: 'Leads', path: '/leads', icon: UserPlus, badge: null },
    { name: 'Pipeline', path: '/pipeline', icon: Kanban, badge: null },
    { name: 'Clients', path: '/clients', icon: Users, badge: null },
    { name: 'Quotations', path: '/quotations', icon: FileText, badge: null },
    { name: 'Tasks', path: '/tasks', icon: CheckSquare, badge: null },
    { name: 'Handoff Tasks', path: '/handoff', icon: ClipboardText, badge: null },
    { name: 'Daily Progress', path: '/daily-progress', icon: ChartBar, badge: null },
  ];

  const adminItems = [
    { name: 'Team & Targets', path: '/admin/team', icon: ShieldCheck, badge: 'Admin' },
    { name: 'Audit & Security', path: '/admin/audit-security', icon: LockKey, badge: 'Admin' },
  ];

  return (
    <aside
      className={`relative flex flex-col border-r border-slate-200 bg-white transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] z-30 select-none ${
        collapsed ? 'w-20' : 'w-64'
      }`}
    >
      {/* Brand Header */}
      <div className="flex h-16 items-center justify-between px-4 border-b border-slate-100">
        <NavLink to="/pipeline" className="flex items-center gap-3 overflow-hidden">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm shadow-blue-500/20">
            <BuildingOffice weight="bold" className="h-5 w-5" />
          </div>
          {!collapsed && (
            <div className="flex flex-col truncate">
              <span className="text-base font-bold tracking-tight text-slate-900">
                DIGO <span className="text-blue-600 font-semibold">CRM</span>
              </span>
              <span className="caption-5 text-slate-700">Company Revenue</span>
            </div>
          )}
        </NavLink>

        <button
          onClick={onToggleCollapse}
          className="flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <CaretRight weight="bold" size={14} /> : <CaretLeft weight="bold" size={14} />}
        </button>
      </div>

      {/* Navigation Links */}
      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
        <div>
          {!collapsed && (
            <div className="px-3 pb-2 text-[11px] font-semibold tracking-wider text-slate-700 uppercase">
              Sales Workspace
            </div>
          )}
          <nav className="space-y-1">
            {navItems.map((item) => (
              <NavLink
                key={item.path}
                to={item.path}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all ${
                    isActive
                      ? 'bg-blue-50 text-blue-700 font-semibold shadow-xs'
                      : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                  } ${collapsed ? 'justify-center px-0' : ''}`
                }
                title={collapsed ? item.name : undefined}
              >
                <item.icon weight="duotone" className="h-5 w-5 shrink-0" />
                {!collapsed && <span className="truncate">{item.name}</span>}
              </NavLink>
            ))}
          </nav>
        </div>

        {/* Admin Navigation */}
        {isAdmin && (
          <div>
            {!collapsed && (
              <div className="px-3 pb-2 text-[11px] font-semibold tracking-wider text-slate-700 uppercase">
                Admin Governance
              </div>
            )}
            <nav className="space-y-1">
              {adminItems.map((item) => (
                <NavLink
                  key={item.path}
                  to={item.path}
                  className={({ isActive }) =>
                    `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all ${
                      isActive
                        ? 'bg-blue-50 text-blue-700 font-semibold shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                    } ${collapsed ? 'justify-center px-0' : ''}`
                  }
                  title={collapsed ? item.name : undefined}
                >
                  <item.icon weight="duotone" className="h-5 w-5 shrink-0" />
                  {!collapsed && (
                    <div className="flex flex-1 items-center justify-between overflow-hidden">
                      <span className="truncate">{item.name}</span>
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        Admin
                      </span>
                    </div>
                  )}
                </NavLink>
              ))}
            </nav>
          </div>
        )}
      </div>

      {/* Demo Persona Switcher & User Profile */}
      <div className="border-t border-slate-200 p-3 bg-slate-50/50">
        {/* Quick Demo Switcher */}
        <div className="relative mb-2">
          <button
            onClick={() => setShowPersonaMenu(!showPersonaMenu)}
            className={`w-full flex items-center justify-between rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 transition-colors ${
              collapsed ? 'justify-center px-0' : ''
            }`}
            title="Switch Demo Persona"
          >
            <div className="flex items-center gap-2 truncate">
              <UserSwitch weight="bold" className="h-4 w-4 text-blue-600 shrink-0" />
              {!collapsed && <span className="truncate">Persona: {(profile?.fullName || profile?.full_name || 'User').split(' ')[0]}</span>}
            </div>
            {!collapsed && (
              <span className="text-[10px] font-semibold rounded bg-slate-100 px-1 py-0.5 text-slate-600">
                Switch
              </span>
            )}
          </button>

          {showPersonaMenu && (
            <div
              className={`absolute bottom-full mb-2 z-50 rounded-xl border border-slate-200 bg-white p-2 shadow-xl ${
                collapsed ? 'left-0 w-64' : 'left-0 right-0'
              }`}
            >
              <div className="px-2 py-1.5 text-xs font-semibold text-slate-700 border-b border-slate-100 mb-1">
                Select Persona (Role Testing)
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
                      className={`w-full flex items-center justify-between rounded-lg px-2.5 py-2 text-xs text-left transition-colors ${
                        isCurrent
                          ? 'bg-blue-50 font-semibold text-blue-700'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="truncate">
                        <div className="font-medium text-slate-900">{p.name}</div>
                        <div className="text-[11px] text-slate-700">
                          {p.role === UserRole.ADMIN
                            ? 'Company Admin (MD)'
                            : p.role === UserRole.OPS
                            ? 'Ops & Tech Delivery'
                            : p.role === UserRole.ACCOUNTS
                            ? 'Accounts & Finance (CA)'
                            : 'Sales Representative'}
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

        {/* Current User Card */}
        <div className={`flex items-center gap-3 rounded-lg p-1.5 ${collapsed ? 'justify-center' : ''}`}>
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 font-medium text-xs text-white">
            {(profile?.fullName || profile?.full_name || 'DU')
              .split(' ')
              .map((n) => n[0])
              .join('')
              .slice(0, 2)
              .toUpperCase()}
          </div>
          {!collapsed && (
            <div className="flex flex-col truncate">
              <span className="text-xs font-semibold text-slate-900 truncate">
                {profile?.fullName || profile?.full_name || 'Active User'}
              </span>
              <span className="text-[11px] text-slate-700 truncate">
                {profile?.role === UserRole.ADMIN
                  ? 'Company Admin (MD)'
                  : profile?.role === UserRole.OPS
                  ? 'Ops & Tech Delivery'
                  : profile?.role === UserRole.ACCOUNTS
                  ? 'Accounts & Finance'
                  : 'Sales Representative'}
              </span>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};
