import React, { useState, useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  MagnifyingGlass,
  CaretDown,
  ArrowsClockwise,
  CalendarBlank,
  List,
  UserCircle,
} from '@phosphor-icons/react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { crmStore } from '../../lib/crmStore';
import { departmentDisplayName, normalizeDepartmentCode } from '../../lib/rbac';
import { toBikramSambat, getKathmanduTodayBs } from '../../lib/nepalCalendar';

interface HeaderProps {
  onOpenCommandPalette: () => void;
  onOpenMobileNav?: () => void;
}

const ROUTE_HEADINGS: Record<string, string> = {
  '/admin': 'Admin Overview',
  '/admin/team': 'Employees & Invites',
  '/admin/permissions': 'Roles & Permissions',
  '/admin/audit-security': 'Audit & Security',
  '/dashboard': 'Sales Dashboard',
  '/leads': 'Leads',
  '/clients': 'Clients',
  '/tasks': 'Follow-ups & Tasks',
  '/handoff': 'Delivery & Billing',
  '/daily-progress': 'Daily Report',
  '/sales/partner-onboarding': 'Partner Onboarding',
  '/marketing': 'Marketing Dashboard',
  '/marketing/blogs': 'Blogs',
  '/marketing/careers': 'Careers',
  '/marketing/partners': 'Partner Listings',
  '/hr': 'HR Dashboard',
  '/hr/applications': 'Job Applications',
  '/hr/leave': 'Leave Approvals',
  '/finance': 'Finance Dashboard',
  '/finance/billing': 'Invoices & Billing',
  '/finance/aws-cleaner': 'AWS Invoice Cleaner',
  '/support': 'Support Dashboard',
  '/support/tickets': 'Support Tickets',
  '/support/inquiries': 'Inquiries',
  '/support/consultations': 'Consultations',
  '/support/product-queries': 'Product Queries',
  '/me/leave': 'My Leave',
  '/me/requests': 'My Requests',
  '/profile': 'My Profile',
};

export const Header: React.FC<HeaderProps> = ({ onOpenCommandPalette, onOpenMobileNav }) => {
  const location = useLocation();
  const { profile } = useAuth();
  const { showToast } = useToast();
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [bsDateInfo, setBsDateInfo] = useState(() =>
    getKathmanduTodayBs ? getKathmanduTodayBs() : toBikramSambat()
  );

  useEffect(() => {
    const interval = setInterval(() => {
      setBsDateInfo(getKathmanduTodayBs());
    }, 60_000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowProfileMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowProfileMenu(false);
    };
    if (showProfileMenu) {
      document.addEventListener('mousedown', handleOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showProfileMenu]);

  const pageHeading = ROUTE_HEADINGS[location.pathname] || 'Workspace';
  const displayName = profile?.fullName || profile?.full_name || 'User';
  const roleLabel = departmentDisplayName(normalizeDepartmentCode(profile?.role));

  return (
    <header className="sticky top-0 z-30 h-14 shrink-0 border-b border-slate-200 bg-white">
      <div className="mx-auto flex h-full w-full max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 min-w-0">
        {/* Left: Mobile Menu Trigger + Route Heading */}
        <div className="flex items-center gap-2.5 sm:gap-3.5 min-w-0">
          {onOpenMobileNav && (
            <button
              type="button"
              onClick={onOpenMobileNav}
              aria-label="Open navigation menu"
              className="crm-icon-btn -ml-1 md:hidden"
            >
              <List weight="bold" size={18} />
            </button>
          )}

          <h1 className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap truncate">
            {pageHeading}
          </h1>
        </div>

        {/* Right: Search, Nepali BS Date & Profile Menu */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="flex h-8 w-8 sm:w-52 lg:w-60 shrink-0 items-center justify-center sm:justify-between rounded-lg border border-slate-200 bg-slate-50 px-0 sm:px-2.5 text-xs text-slate-500 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-700 transition-colors duration-150"
            aria-label="Search workspace (Ctrl+K)"
          >
            <span className="flex items-center gap-2 min-w-0">
              <MagnifyingGlass aria-hidden="true" weight="bold" className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              <span className="hidden sm:inline truncate">Search...</span>
            </span>
            <kbd className="hidden lg:inline-flex items-center rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-500">
              Ctrl K
            </kbd>
          </button>

          <div
            className="hidden md:flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-600"
            title={`${bsDateInfo.fullDateNp} • ${bsDateInfo.fiscalYear}`}
          >
            <CalendarBlank aria-hidden="true" weight="regular" className="h-3.5 w-3.5 text-slate-400 shrink-0" />
            <span className="font-medium tabular-nums text-slate-700 whitespace-nowrap">
              {bsDateInfo.topBarDateEn}
            </span>
          </div>

          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => setShowProfileMenu(!showProfileMenu)}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white pl-1.5 pr-2 hover:bg-slate-50 hover:border-slate-300 transition-colors duration-150"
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

                <button
                  type="button"
                  role="menuitem"
                  onClick={async () => {
                    setShowProfileMenu(false);
                    await crmStore.resetToSeedData();
                    window.dispatchEvent(new CustomEvent('crm-data-updated'));
                    showToast('Sample data reset.', 'info');
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
                >
                  <ArrowsClockwise aria-hidden="true" weight="regular" className="h-4 w-4 text-slate-400 shrink-0" />
                  <span>Reset Sample Data</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
