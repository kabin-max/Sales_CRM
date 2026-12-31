import React, { Suspense, useState, useEffect } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { BrowserRecordsNotice } from './BrowserRecordsNotice';
import { CommandPalette } from './CommandPalette';
import { AiDailyBriefingModal } from '../dashboard/AiDailyBriefingModal';

const SIDEBAR_COLLAPSED_KEY = 'digo_crm_sidebar_collapsed_v1';

export const AppLayout: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isAiBriefingOpen, setIsAiBriefingOpen] = useState(false);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.localStorage?.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  });

  // Tablets always start with the narrow sidebar; expanding it floats over the
  // page until the next navigation, and does not change the desktop choice.
  const [isTablet, setIsTablet] = useState(false);
  const [isTabletNavOpen, setIsTabletNavOpen] = useState(false);
  useEffect(() => {
    const tablet = window.matchMedia?.('(min-width: 768px) and (max-width: 1023.98px)');
    if (!tablet) return;
    const update = () => {
      setIsTablet(tablet.matches);
      setIsTabletNavOpen(false);
    };
    update();
    tablet.addEventListener?.('change', update);
    return () => tablet.removeEventListener?.('change', update);
  }, []);
  useEffect(() => {
    if (!isTabletNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsTabletNavOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isTabletNavOpen]);

  const handleToggleSidebar = () => {
    if (isTablet) {
      setIsTabletNavOpen((prev) => !prev);
      return;
    }
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage?.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    setIsMobileNavOpen(false);
    setIsTabletNavOpen(false);
  }, [location.pathname]);

  // The mobile menu must not still be open after going to a wide window and back.
  useEffect(() => {
    const wide = window.matchMedia?.('(min-width: 768px)');
    const close = () => setIsMobileNavOpen(false);
    wide?.addEventListener?.('change', close);
    return () => wide?.removeEventListener?.('change', close);
  }, []);

  useEffect(() => {
    const handleOpenCmd = () => setIsCommandPaletteOpen(true);
    const handleOpenAiBriefing = () => setIsAiBriefingOpen(true);

    window.addEventListener('open-command-palette', handleOpenCmd);
    window.addEventListener('open-ai-briefing', handleOpenAiBriefing);

    return () => {
      window.removeEventListener('open-command-palette', handleOpenCmd);
      window.removeEventListener('open-ai-briefing', handleOpenAiBriefing);
    };
  }, []);

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-slate-50 text-slate-900 font-sans antialiased">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-blue-600 focus:px-3 focus:py-1.5 focus:text-xs focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>

      <Sidebar
        collapsed={isTablet ? !isTabletNavOpen : isSidebarCollapsed}
        overlay={isTablet}
        onToggleCollapse={handleToggleSidebar}
        mobileOpen={isMobileNavOpen}
        onCloseMobile={() => setIsMobileNavOpen(false)}
      />

      <div
        className={`flex-1 ml-0 flex flex-col h-dvh overflow-hidden min-w-0 transition-[margin-left] duration-200 ease-out ${
          isSidebarCollapsed ? 'md:ml-[72px]' : 'md:ml-[72px] lg:ml-60'
        }`}
      >
        <Header
          onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
          onOpenMobileNav={() => setIsMobileNavOpen(true)}
        />

        <BrowserRecordsNotice />
        <main id="main-content" className="flex-1 overflow-y-auto overflow-x-clip min-w-0">
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center" role="status" aria-label="Loading page">
                <div className="h-7 w-7 animate-spin rounded-full border-2 border-slate-200 border-t-blue-600" />
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </main>
      </div>

      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
      />

      <AiDailyBriefingModal
        isOpen={isAiBriefingOpen}
        onClose={() => setIsAiBriefingOpen(false)}
        onNavigateToLead={(lead) => navigate(`/leads/pipeline/${lead.id}`)}
        onNavigateToTasks={() => navigate('/follow-ups')}
      />
    </div>
  );
};
