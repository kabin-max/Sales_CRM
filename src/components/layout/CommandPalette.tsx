import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  MagnifyingGlass,
  Handshake,
  Users,
  CheckSquare,
  ChartBar,
  ShieldCheck,
  LockKey,
  X,
  ArrowRight,
} from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { Client, Deal } from '../../types/crm';
import { formatCurrency } from '../../lib/formatters';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectDeal?: (deal: Deal) => void;
  onSelectClient?: (client: Client) => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  onSelectDeal,
  onSelectClient,
}) => {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [deals, setDeals] = useState<Deal[]>([]);
  const [clients, setClients] = useState<Client[]>([]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      crmStore.getDeals().then(setDeals);
      crmStore.getClients().then(setClients);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  // Keyboard shortcut listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        if (isOpen) onClose();
        else {
          // Open
          const event = new CustomEvent('open-command-palette');
          window.dispatchEvent(event);
        }
      } else if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const filteredDeals = query.trim()
    ? deals.filter((d) => d.title.toLowerCase().includes(query.toLowerCase())).slice(0, 5)
    : deals.slice(0, 3);

  const filteredClients = query.trim()
    ? clients
        .filter(
          (c) =>
            (c.name || c.contact_name || '').toLowerCase().includes(query.toLowerCase()) ||
            (c.company || c.company_name || '').toLowerCase().includes(query.toLowerCase()) ||
            (c.phone || '').includes(query)
        )
        .slice(0, 5)
    : clients.slice(0, 3);

  const navigationShortcuts = [
    { title: 'Go to Dashboard', path: '/dashboard', icon: ChartBar },
    { title: 'Go to Deals & Sales Board', path: '/pipeline', icon: Handshake },
    { title: 'Go to Clients List', path: '/clients', icon: Users },
    { title: 'Go to Follow-ups & Tasks', path: '/tasks', icon: CheckSquare },
    { title: 'Go to Daily Report & Targets', path: '/daily-progress', icon: ChartBar },
    { title: 'Go to Sales Team & Targets', path: '/admin/team', icon: ShieldCheck },
    { title: 'Go to Activity History & Backup', path: '/admin/audit-security', icon: LockKey },
  ].filter((item) => item.title.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-20 bg-slate-900/50 backdrop-blur-xs p-4 animate-in fade-in duration-150">
      <div
        className="relative w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden transition-all"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Box */}
        <div className="flex items-center border-b border-slate-200 px-4 py-3">
          <MagnifyingGlass weight="bold" className="h-5 w-5 text-slate-400 mr-3 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search deals, clients, phone numbers or routes..."
            className="flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
          >
            <X weight="bold" size={16} />
          </button>
        </div>

        {/* Results Container */}
        <div className="max-h-96 overflow-y-auto p-3 space-y-4">
          {/* Deals section */}
          {filteredDeals.length > 0 && (
            <div>
              <div className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                Deals ({filteredDeals.length})
              </div>
              <div className="space-y-1">
                {filteredDeals.map((deal) => (
                  <button
                    key={deal.id}
                    onClick={() => {
                      onClose();
                      if (onSelectDeal) onSelectDeal(deal);
                      else navigate('/pipeline');
                    }}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs hover:bg-slate-50 transition-colors text-left"
                  >
                    <div className="flex items-center gap-2.5 truncate">
                      <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-50 text-blue-600 shrink-0">
                        <Handshake weight="bold" size={14} />
                      </div>
                      <div className="truncate">
                        <div className="font-semibold text-slate-900 truncate">{deal.title}</div>
                        <div className="text-[11px] text-slate-700 capitalize">Stage: {deal.stage.replace('_', ' ')}</div>
                      </div>
                    </div>
                    <div className="font-mono font-semibold text-slate-900 shrink-0 ml-3">
                      {formatCurrency(deal.value ?? deal.deal_value ?? 0, deal.currency)}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Clients section */}
          {filteredClients.length > 0 && (
            <div>
              <div className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                Clients ({filteredClients.length})
              </div>
              <div className="space-y-1">
                {filteredClients.map((client) => (
                  <button
                    key={client.id}
                    onClick={() => {
                      onClose();
                      if (onSelectClient) onSelectClient(client);
                      else navigate('/clients');
                    }}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs hover:bg-slate-50 transition-colors text-left"
                  >
                    <div className="flex items-center gap-2.5 truncate">
                      <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 shrink-0">
                        <Users weight="bold" size={14} />
                      </div>
                      <div className="truncate">
                        <div className="font-semibold text-slate-900 truncate">{client.name}</div>
                        <div className="text-[11px] text-slate-700">
                          {client.company ? `${client.company} • ` : ''}
                          {client.is_contact_hidden ? 'Private contact' : client.phone}
                        </div>
                      </div>
                    </div>
                    <ArrowRight weight="bold" size={12} className="text-slate-400 shrink-0 ml-2" />
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Navigation Shortcuts */}
          {navigationShortcuts.length > 0 && (
            <div>
              <div className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                Navigation
              </div>
              <div className="space-y-1">
                {navigationShortcuts.map((item) => (
                  <button
                    key={item.path}
                    onClick={() => {
                      onClose();
                      navigate(item.path);
                    }}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs hover:bg-slate-50 transition-colors text-left"
                  >
                    <div className="flex items-center gap-2.5">
                      <item.icon weight="duotone" className="h-4 w-4 text-slate-500" />
                      <span className="font-medium text-slate-700">{item.title}</span>
                    </div>
                    <ArrowRight weight="bold" size={12} className="text-slate-400" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer info */}
        <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50 px-4 py-2 text-[11px] text-slate-700">
          <div>Press <kbd className="font-mono font-semibold text-slate-600">Esc</kbd> to exit</div>
          <div>Digo Company CRM Directory</div>
        </div>
      </div>
    </div>
  );
};
