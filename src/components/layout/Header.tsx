import React, { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import {
  MagnifyingGlass,
  CaretDown,
  ArrowsClockwise,
  CalendarBlank,
} from '@phosphor-icons/react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { crmStore } from '../../lib/crmStore';
import { toBikramSambat, getKathmanduTodayBs } from '../../lib/nepalCalendar';

interface HeaderProps {
  onOpenCommandPalette: () => void;
}

const ROUTE_HEADINGS: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/leads': 'New Inquiries (Leads)',
  '/pipeline': 'Deals & Sales Board',
  '/clients': 'Clients',
  '/quotations': 'Price Quotes',
  '/tasks': 'Follow-ups & Tasks',
  '/handoff': 'Delivery & Billing',
  '/daily-progress': 'Daily Report & Targets',
  '/admin/team': 'Sales Team & Targets',
  '/admin/audit-security': 'Activity History & Backup',
};

export const Header: React.FC<HeaderProps> = ({
  onOpenCommandPalette,
}) => {
  const location = useLocation();
  const { profile } = useAuth();
  const { showToast } = useToast();
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [bsDateInfo, setBsDateInfo] = useState(() =>
    getKathmanduTodayBs ? getKathmanduTodayBs() : toBikramSambat()
  );

  useEffect(() => {
    const interval = setInterval(() => {
      setBsDateInfo(getKathmanduTodayBs());
    }, 60_000);
    return () => clearInterval(interval);
  }, []);

  const pageHeading = ROUTE_HEADINGS[location.pathname] || 'Sales CRM Workspace';

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-6 backdrop-blur-md">
      {/* Left: Route Heading & Global Search Trigger */}
      <div className="flex items-center gap-4 sm:gap-5 min-w-0">
        <h2 className="text-base sm:text-lg font-bold tracking-tight text-slate-900 truncate">
          {pageHeading}
        </h2>

        <span className="hidden md:block h-5 w-px bg-slate-200 shrink-0" aria-hidden="true" />

        <button
          onClick={onOpenCommandPalette}
          className="flex h-10 w-10 sm:w-60 lg:w-72 shrink-0 items-center justify-center sm:justify-between rounded-xl border border-slate-200 bg-slate-50/75 px-0 sm:px-3 text-sm text-slate-500 hover:border-slate-300 hover:bg-slate-100/70 transition-all focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          aria-label="Search clients, deals, tasks"
        >
          <div className="flex items-center gap-2">
            <MagnifyingGlass weight="bold" className="h-4 w-4 text-slate-400" />
            <span className="hidden sm:inline text-xs font-normal truncate">
              Search clients, deals, tasks...
            </span>
          </div>
          <kbd className="hidden lg:inline-flex items-center gap-0.5 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-mono font-medium text-slate-700 shadow-2xs">
            Ctrl K
          </kbd>
        </button>
      </div>

      {/* Right: Full Nepali Date, Status & Profile */}
      <div className="flex items-center gap-3 shrink-0">
        {/* Full Nepali Date (Bikram Sambat) */}
        <div
          className="hidden md:flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-1.5 text-xs text-slate-700"
          title={`${bsDateInfo.fullDateNp} • ${bsDateInfo.fiscalYear}`}
        >
          <CalendarBlank weight="duotone" className="h-4 w-4 text-blue-600 shrink-0" />
          <span className="font-semibold text-slate-800 whitespace-nowrap">
            {bsDateInfo.topBarDateEn}
          </span>
        </div>

        {/* Sample Data Indicator */}
        <div className="hidden xl:flex items-center gap-1.5 rounded-lg border border-amber-200/80 bg-amber-50/70 px-2 py-1 text-xs text-amber-800">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse"></span>
          <span className="font-medium text-[11px]">Sample Data</span>
        </div>

        {/* User Profile */}
        <div className="relative">
          <button
            onClick={() => setShowProfileMenu(!showProfileMenu)}
            className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-1.5 hover:bg-slate-50 transition-colors"
            aria-label="User profile options"
          >
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900 text-xs font-semibold text-white">
              {profile?.fullName?.slice(0, 1).toUpperCase() || profile?.full_name?.slice(0, 1).toUpperCase() || 'U'}
            </div>
            <CaretDown weight="bold" size={12} className="text-slate-400 mr-1" />
          </button>

          {showProfileMenu && (
            <div className="absolute right-0 mt-2 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl z-50">
              <div className="border-b border-slate-100 px-3 py-2">
                <div className="text-xs font-semibold text-slate-900">{profile?.fullName}</div>
                <div className="text-[11px] text-slate-700 truncate">{profile?.email}</div>
                <div className="mt-1 inline-block rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 capitalize">
                  {profile?.role}
                </div>
              </div>
              <button
                onClick={async () => {
                  setShowProfileMenu(false);
                  await crmStore.resetToSeedData();
                  window.dispatchEvent(new CustomEvent('crm-data-updated'));
                  showToast('Sample data reset to fresh records!', 'info');
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-amber-700 hover:bg-amber-50 transition-colors mt-1"
              >
                <ArrowsClockwise weight="bold" className="h-4 w-4" />
                <span>Reset Sample Data</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
