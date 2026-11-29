import React, { useState, useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { CommandPalette } from './CommandPalette';
import { AiDailyBriefingModal } from '../dashboard/AiDailyBriefingModal';

export const AppLayout: React.FC = () => {
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isAiBriefingOpen, setIsAiBriefingOpen] = useState(false);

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
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50 text-slate-900 font-sans antialiased">
      {/* Sidebar Navigation */}
      <Sidebar />

      {/* Main Workspace Area (offset by 72px for collapsed sidebar, matching Digo-CMS layout) */}
      <div className="flex-1 ml-[72px] flex flex-col h-screen overflow-hidden min-w-0 transition-all duration-300">
        <Header
          onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        />

        <main id="main-content" className="flex-1 overflow-y-auto min-w-0">
          <Outlet />
        </main>
      </div>

      {/* Global Command Palette */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
      />

      {/* Global AI Briefing Modal */}
      <AiDailyBriefingModal
        isOpen={isAiBriefingOpen}
        onClose={() => setIsAiBriefingOpen(false)}
      />
    </div>
  );
};
