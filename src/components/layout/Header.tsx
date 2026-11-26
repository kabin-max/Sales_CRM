import React, { useState, useEffect } from 'react';
import {
  MagnifyingGlass,
  Plus,
  SignOut,
  CaretDown,
  PhoneCall,
  Handshake,
  UserPlus,
  CurrencyCircleDollar,
  Globe,
  FileText,
} from '@phosphor-icons/react';
import { useAuth } from '../../context/AuthContext';
import { crmStore } from '../../lib/crmStore';

interface HeaderProps {
  onOpenCommandPalette: () => void;
  onOpenNewDealModal?: () => void;
  onOpenNewClientModal?: () => void;
  onOpenLogCallModal?: () => void;
  onOpenNewQuoteModal?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  onOpenCommandPalette,
  onOpenNewDealModal,
  onOpenNewClientModal,
  onOpenLogCallModal,
  onOpenNewQuoteModal,
}) => {
  const { profile, signOut } = useAuth();
  const [kathmanduTime, setKathmanduTime] = useState<string>('');
  const [exchangeRate, setExchangeRate] = useState<number>(136.5);
  const [showQuickAddMenu, setShowQuickAddMenu] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);

  // Live Kathmandu Clock
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const nptFormatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Kathmandu',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      });
      setKathmanduTime(nptFormatter.format(now));
    };

    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  // Fetch settings exchange rate
  useEffect(() => {
    crmStore.getCrmSettings().then((settings) => {
      if (settings?.usdToNprRate) {
        setExchangeRate(settings.usdToNprRate);
      }
    });
  }, []);

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 bg-white/95 px-6 backdrop-blur-md">
      {/* Left: Global Search Trigger */}
      <div className="flex items-center gap-4">
        <button
          onClick={onOpenCommandPalette}
          className="flex h-10 w-72 items-center justify-between rounded-xl border border-slate-200 bg-slate-50/75 px-3 text-sm text-slate-500 hover:border-slate-300 hover:bg-slate-100/70 transition-all focus:outline-none focus:ring-2 focus:ring-blue-500/20"
        >
          <div className="flex items-center gap-2">
            <MagnifyingGlass weight="bold" className="h-4 w-4 text-slate-400" />
            <span className="text-xs font-normal">Search clients, deals, tasks...</span>
          </div>
          <kbd className="hidden sm:inline-flex items-center gap-0.5 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-mono font-medium text-slate-700 shadow-2xs">
            Ctrl K
          </kbd>
        </button>
      </div>

      {/* Right: Kathmandu Time, FX Rate, Quick Action, Profile */}
      <div className="flex items-center gap-3">
        {/* Real-time Kathmandu Clock */}
        <div className="hidden lg:flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600">
          <Globe weight="bold" className="h-3.5 w-3.5 text-blue-600" />
          <span className="font-semibold text-slate-700">Kathmandu (NPT):</span>
          <span className="font-mono font-medium text-slate-900">{kathmanduTime || '--:--:--'}</span>
        </div>

        {/* Currency FX Rate */}
        <div className="hidden md:flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600">
          <CurrencyCircleDollar weight="bold" className="h-3.5 w-3.5 text-emerald-600" />
          <span className="text-slate-500">1 USD =</span>
          <span className="font-mono font-semibold text-slate-900">Rs. {exchangeRate.toFixed(2)}</span>
        </div>

        {/* Quick Add Menu */}
        <div className="relative">
          <button
            onClick={() => setShowQuickAddMenu(!showQuickAddMenu)}
            className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 transition-all"
          >
            <Plus weight="bold" className="h-3.5 w-3.5" />
            <span>Quick Create</span>
            <CaretDown weight="bold" size={10} />
          </button>

          {showQuickAddMenu && (
            <div className="absolute right-0 mt-2 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl z-50">
              <button
                onClick={() => {
                  setShowQuickAddMenu(false);
                  onOpenNewDealModal?.();
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 hover:bg-blue-50 hover:text-blue-700 transition-colors"
              >
                <Handshake weight="duotone" className="h-4 w-4 text-blue-600" />
                <span>New Deal</span>
              </button>
              <button
                onClick={() => {
                  setShowQuickAddMenu(false);
                  onOpenNewClientModal?.();
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 hover:bg-blue-50 hover:text-blue-700 transition-colors"
              >
                <UserPlus weight="duotone" className="h-4 w-4 text-emerald-600" />
                <span>New Client Account</span>
              </button>
              <button
                onClick={() => {
                  setShowQuickAddMenu(false);
                  onOpenNewQuoteModal?.();
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 hover:bg-blue-50 hover:text-blue-700 transition-colors"
              >
                <FileText weight="duotone" className="h-4 w-4 text-[#17466E]" />
                <span>New Quotation</span>
              </button>
              <button
                onClick={() => {
                  setShowQuickAddMenu(false);
                  onOpenLogCallModal?.();
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 hover:bg-blue-50 hover:text-blue-700 transition-colors"
              >
                <PhoneCall weight="duotone" className="h-4 w-4 text-purple-600" />
                <span>Log Sales Call / Activity</span>
              </button>
            </div>
          )}
        </div>

        {/* User Dropdown */}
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
                onClick={() => {
                  setShowProfileMenu(false);
                  signOut();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 transition-colors mt-1"
              >
                <SignOut weight="bold" className="h-4 w-4" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
