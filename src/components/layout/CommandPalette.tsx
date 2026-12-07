import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { MagnifyingGlass, X, ArrowRight } from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { Client, Deal } from '../../types/crm';
import { formatCurrency } from '../../lib/formatters';
import {
  PERMISSIONS,
  getVisibleNavItems,
  hasPermission,
  resolveOrgRole,
  resolvePermissions,
} from '../../lib/rbac';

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
  const { profile } = useAuth();
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [deals, setDeals] = useState<Deal[]>([]);
  const [clients, setClients] = useState<Client[]>([]);

  const granted = resolvePermissions(profile);
  const canSearchDeals = hasPermission(granted, PERMISSIONS.LEAD_MANAGE);
  const canSearchClients = hasPermission(granted, [
    PERMISSIONS.LEAD_MANAGE,
    PERMISSIONS.CLIENT_VIEW_ALL,
  ]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      if (canSearchDeals) {
        crmStore.getDeals().then(setDeals);
      } else {
        setDeals([]);
      }
      if (canSearchClients) {
        crmStore.getClients().then(setClients);
      } else {
        setClients([]);
      }
      setTimeout(() => inputRef.current?.focus(), 40);
    }
  }, [isOpen, canSearchDeals, canSearchClients]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        if (isOpen) onClose();
        else window.dispatchEvent(new CustomEvent('open-command-palette'));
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

  const navigationShortcuts = getVisibleNavItems(granted, {
    includeAdminSubItems: true,
    orgRole: resolveOrgRole(profile),
  })
    .map((item) => ({
      title: item.label,
      path:
        item.id === 'fin-handoff'
          ? '/handoff?tab=accounts'
          : item.id === 'sup-handoff'
            ? '/handoff?tab=ops'
            : item.path,
    }))
    .filter((item) => item.title.toLowerCase().includes(query.toLowerCase()));

  const hasResults =
    filteredDeals.length > 0 || filteredClients.length > 0 || navigationShortcuts.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/45 pt-16 sm:pt-20 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search workspace"
        className="relative w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center border-b border-slate-100 px-4 py-2.5">
          <MagnifyingGlass aria-hidden="true" weight="bold" className="h-4 w-4 text-slate-400 mr-2.5 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search deals, clients, or pages"
            placeholder="Search deals, clients, or pages..."
            className="flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="crm-icon-btn"
          >
            <X weight="bold" size={15} />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2 space-y-3">
          {!hasResults ? (
            <div className="py-8 text-center text-xs text-slate-500">
              No matching deals, clients, or pages.
            </div>
          ) : (
            <>
              {filteredDeals.length > 0 && (
                <div>
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Deals
                  </div>
                  <div className="space-y-0.5">
                    {filteredDeals.map((deal) => (
                      <button
                        key={deal.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          if (onSelectDeal) onSelectDeal(deal);
                          else navigate('/dashboard');
                        }}
                        className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-xs hover:bg-slate-50 transition-colors text-left"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{deal.title}</div>
                          <div className="text-[11px] text-slate-500 capitalize">
                            {deal.stage.replace('_', ' ')}
                          </div>
                        </div>
                        <span className="font-mono font-semibold tabular-nums text-slate-900 shrink-0">
                          {formatCurrency(deal.value ?? deal.deal_value ?? 0, deal.currency)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {filteredClients.length > 0 && (
                <div>
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Clients
                  </div>
                  <div className="space-y-0.5">
                    {filteredClients.map((client) => (
                      <button
                        key={client.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          if (onSelectClient) onSelectClient(client);
                          else navigate('/clients');
                        }}
                        className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-xs hover:bg-slate-50 transition-colors text-left"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{client.name}</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {client.company ? `${client.company} · ` : ''}
                            {client.is_contact_hidden ? 'Private contact' : client.phone}
                          </div>
                        </div>
                        <ArrowRight aria-hidden="true" weight="bold" size={12} className="text-slate-400 shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {navigationShortcuts.length > 0 && (
                <div>
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Pages
                  </div>
                  <div className="space-y-0.5">
                    {navigationShortcuts.map((item) => (
                      <button
                        key={item.path}
                        type="button"
                        onClick={() => {
                          onClose();
                          navigate(item.path);
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs hover:bg-slate-50 transition-colors text-left"
                      >
                        <span className="font-medium text-slate-700">{item.title}</span>
                        <ArrowRight aria-hidden="true" weight="bold" size={12} className="text-slate-400" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-end border-t border-slate-100 bg-slate-50/70 px-4 py-1.5 text-[11px] text-slate-500">
          <span>
            Press <kbd className="font-mono font-medium text-slate-700">Esc</kbd> to close
          </span>
        </div>
      </div>
    </div>
  );
};
