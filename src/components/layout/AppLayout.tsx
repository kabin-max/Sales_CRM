import React, { useState, useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { CommandPalette } from './CommandPalette';
import { AiDailyBriefingModal } from '../dashboard/AiDailyBriefingModal';

export const AppLayout: React.FC = () => {
  const location = useLocation();
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isAiBriefingOpen, setIsAiBriefingOpen] = useState(false);
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);

  useEffect(() => {
    setIsMobileNavOpen(false);
  }, [location.pathname]);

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
        mobileOpen={isMobileNavOpen}
        onCloseMobile={() => setIsMobileNavOpen(false)}
      />

      <div className="flex-1 ml-0 md:ml-[72px] flex flex-col h-dvh overflow-hidden min-w-0">
        <Header
          onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
          onOpenMobileNav={() => setIsMobileNavOpen(true)}
        />

        <main id="main-content" className="flex-1 overflow-y-auto overflow-x-clip min-w-0">
          <Outlet />
        </main>
      </div>

      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
      />

      <AiDailyBriefingModal
        isOpen={isAiBriefingOpen}
        onClose={() => setIsAiBriefingOpen(false)}
      />
    </div>
  );
};
