import React, { useState, useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { CommandPalette } from './CommandPalette';
import { CreateDealModal } from '../deals/CreateDealModal';
import { CreateClientModal } from '../clients/CreateClientModal';
import { LogActivityModal } from '../activities/LogActivityModal';
import { CreateQuoteModal } from '../quotes/CreateQuoteModal';

export const AppLayout: React.FC = () => {
  const [collapsed, setCollapsed] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);

  // Global quick modals state
  const [isNewDealOpen, setIsNewDealOpen] = useState(false);
  const [isNewClientOpen, setIsNewClientOpen] = useState(false);
  const [isLogCallOpen, setIsLogCallOpen] = useState(false);
  const [isNewQuoteOpen, setIsNewQuoteOpen] = useState(false);

  useEffect(() => {
    const handleOpenCmd = () => setIsCommandPaletteOpen(true);
    window.addEventListener('open-command-palette', handleOpenCmd);
    return () => window.removeEventListener('open-command-palette', handleOpenCmd);
  }, []);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50 text-slate-900 font-sans antialiased">
      {/* Sidebar Navigation */}
      <Sidebar collapsed={collapsed} onToggleCollapse={() => setCollapsed(!collapsed)} />

      {/* Main Workspace Area */}
      <div className="flex flex-1 flex-col overflow-hidden min-w-0">
        <Header
          onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
          onOpenNewDealModal={() => setIsNewDealOpen(true)}
          onOpenNewClientModal={() => setIsNewClientOpen(true)}
          onOpenLogCallModal={() => setIsLogCallOpen(true)}
          onOpenNewQuoteModal={() => setIsNewQuoteOpen(true)}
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

      {/* Global Quick Action Modals */}
      <CreateDealModal
        isOpen={isNewDealOpen}
        onClose={() => setIsNewDealOpen(false)}
        onCreated={() => {
          setIsNewDealOpen(false);
          window.dispatchEvent(new CustomEvent('crm-data-updated'));
        }}
      />

      <CreateClientModal
        isOpen={isNewClientOpen}
        onClose={() => setIsNewClientOpen(false)}
        onCreated={() => {
          setIsNewClientOpen(false);
          window.dispatchEvent(new CustomEvent('crm-data-updated'));
        }}
      />

      <LogActivityModal
        isOpen={isLogCallOpen}
        onClose={() => setIsLogCallOpen(false)}
        onLogged={() => {
          setIsLogCallOpen(false);
          window.dispatchEvent(new CustomEvent('crm-data-updated'));
        }}
      />

      <CreateQuoteModal
        isOpen={isNewQuoteOpen}
        onClose={() => setIsNewQuoteOpen(false)}
        onCreated={() => {
          setIsNewQuoteOpen(false);
          window.dispatchEvent(new CustomEvent('crm-data-updated'));
        }}
      />
    </div>
  );
};
