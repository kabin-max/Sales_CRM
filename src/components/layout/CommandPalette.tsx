import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Buildings, MagnifyingGlass, Plus, UserPlus, X, type IconProps } from '@phosphor-icons/react';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import type { Client, Lead } from '../../types/crm';
import {
  PERMISSIONS,
  buildNavSections,
  getQuickActions,
  hasPermission,
  navItemHref,
  resolveNavViewer,
} from '../../lib/rbac';
import { logLoadError } from '../../lib/logLoadError';

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
}

interface Result {
  key: string;
  title: string;
  detail?: string;
  path: string;
  icon: React.ComponentType<IconProps>;
}

const has = (q: string, ...values: Array<string | null | undefined>) =>
  values.some((v) => (v || '').toLowerCase().includes(q));

export const CommandPalette: React.FC<CommandPaletteProps> = ({ isOpen, onClose }) => {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const [clients, setClients] = useState<Client[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);

  const viewer = useMemo(() => resolveNavViewer(profile), [profile]);
  const canSearchLeads = hasPermission(viewer.granted, PERMISSIONS.LEAD_MANAGE);
  const canSearchClients = hasPermission(viewer.granted, [PERMISSIONS.LEAD_MANAGE, PERMISSIONS.CLIENT_VIEW_ALL]);

  useEffect(() => {
    if (!isOpen) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    setQuery('');
    setSelected(0);
    setClients([]);
    setLeads([]);
    let active = true;
    if (canSearchClients) {
      crmStore.getClients().then((rows) => active && setClients(rows)).catch(logLoadError('clients'));
    }
    if (canSearchLeads) {
      crmStore.getLeads().then((rows) => active && setLeads(rows)).catch(logLoadError('leads'));
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => {
      active = false;
      window.clearTimeout(timer);
      previouslyFocused?.focus?.();
    };
  }, [isOpen, canSearchClients, canSearchLeads]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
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

  const groups = useMemo<Array<{ label: string; results: Result[] }>>(() => {
    if (!isOpen) return [];
    const q = query.trim().toLowerCase();

    const pages: Result[] = buildNavSections(viewer).flatMap((section) =>
      section.groups.flatMap((group) =>
        group.items
          .filter((item) => !q || has(q, item.label, section.label, group.label))
          .map((item) => ({
            key: `page:${item.id}`,
            title: item.label,
            detail: section.label,
            path: navItemHref(item),
            icon: ArrowRight,
          })),
      ),
    );
    if (!q || has(q, 'My Profile')) {
      pages.push({ key: 'page:profile', title: 'My Profile', detail: 'My Workspace', path: '/profile', icon: ArrowRight });
    }
    const actions: Result[] = getQuickActions(viewer)
      .filter((a) => !q || has(q, a.label))
      .map((a) => ({ key: `action:${a.id}`, title: a.label, path: a.path, icon: Plus }));

    // Records only once something is typed: an unfiltered list is just noise.
    const clientResults: Result[] = !q
      ? []
      : clients
          .filter((c) =>
            has(q, c.name, c.contact_name, c.company, c.company_name, c.is_contact_hidden ? '' : c.phone),
          )
          .slice(0, 5)
          .map((c) => ({
            key: `client:${c.id}`,
            title: c.name || c.contact_name || 'Unnamed client',
            detail: [c.company || c.company_name, c.is_contact_hidden ? 'Private contact' : c.phone].filter(Boolean).join(' · '),
            path: `/clients?clientId=${encodeURIComponent(c.id)}`,
            icon: Buildings,
          }));
    const leadResults: Result[] = !q
      ? []
      : leads
          .filter((l) => l.status !== 'converted' && has(q, l.name, l.company_name, l.is_contact_hidden ? '' : l.phone))
          .slice(0, 5)
          .map((l) => ({
            key: `lead:${l.id}`,
            title: l.name || l.company_name || 'Unnamed lead',
            detail: [l.company_name, l.is_contact_hidden ? 'Private contact' : l.phone].filter(Boolean).join(' · '),
            path: `/leads/pipeline/${encodeURIComponent(l.id)}`,
            icon: UserPlus,
          }));

    return [
      { label: 'Leads', results: leadResults },
      { label: 'Clients', results: clientResults },
      { label: 'Quick actions', results: actions },
      { label: 'Pages', results: pages },
    ].filter((g) => g.results.length > 0);
  }, [isOpen, query, viewer, clients, leads]);

  const flat = groups.flatMap((g) => g.results);
  const current = Math.min(selected, Math.max(0, flat.length - 1));

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [current, query]);

  if (!isOpen) return null;

  const open = (result: Result | undefined) => {
    if (!result) return;
    onClose();
    navigate(result.path);
  };

  const onInputKey = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || flat.length === 0) return;
    if (e.key === 'ArrowDown') setSelected((current + 1) % flat.length);
    else if (e.key === 'ArrowUp') setSelected((current - 1 + flat.length) % flat.length);
    else if (e.key === 'Enter') open(flat[current]);
    else return;
    e.preventDefault();
  };

  let index = -1;
  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-slate-900/45 p-3 pt-4 sm:p-4 sm:pt-20"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search workspace"
        className="relative flex max-h-[calc(100dvh-2rem)] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl sm:max-h-[min(34rem,calc(100dvh-6rem))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center border-b border-slate-100 px-4 py-2.5">
          <MagnifyingGlass aria-hidden="true" weight="bold" className="mr-2.5 h-4 w-4 shrink-0 text-slate-400" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-results"
            aria-activedescendant={flat[current] ? `cp-${current}` : undefined}
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(0);
            }}
            onKeyDown={onInputKey}
            aria-label={canSearchClients ? 'Search pages, actions and clients' : 'Search pages and actions'}
            placeholder={
              canSearchLeads
                ? 'Search pages, leads or clients...'
                : canSearchClients
                  ? 'Search pages or clients...'
                  : 'Search pages...'
            }
            className="min-w-0 flex-1 bg-transparent text-base text-slate-900 placeholder:text-slate-400 focus:outline-none sm:text-sm"
          />
          <button type="button" onClick={onClose} aria-label="Close search" className="crm-icon-btn">
            <X weight="bold" size={15} />
          </button>
        </div>

        <div ref={listRef} id="command-palette-results" role="listbox" aria-label="Results" className="min-h-0 flex-1 space-y-3 overflow-y-auto p-2">
          {flat.length === 0 && (
            <div className="py-8 text-center text-[13px] text-slate-500">Nothing matches “{query.trim()}”.</div>
          )}
          {groups.map((group) => (
            <div key={group.label} role="group" aria-label={group.label}>
              <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{group.label}</div>
              {group.results.map((result) => {
                index += 1;
                const i = index;
                const isSelected = i === current;
                const Icon = result.icon;
                return (
                  <button
                    key={result.key}
                    id={`cp-${i}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    tabIndex={-1}
                    onClick={() => open(result)}
                    onMouseMove={() => i !== current && setSelected(i)}
                    className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-[13px] ${
                      isSelected ? 'bg-blue-50 text-blue-700' : 'text-slate-700'
                    }`}
                  >
                    <Icon aria-hidden="true" weight="bold" size={13} className={isSelected ? 'text-blue-600' : 'text-slate-400'} />
                    <span className="truncate font-medium">{result.title}</span>
                    {result.detail && (
                      <span className="ml-auto max-w-[55%] shrink-0 truncate text-xs text-slate-500">{result.detail}</span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        <div className="hidden shrink-0 items-center gap-4 border-t border-slate-100 bg-slate-50/70 px-4 py-2 text-xs text-slate-500 sm:flex">
          <span><kbd className="font-mono font-medium text-slate-700">↑ ↓</kbd> to move</span>
          <span><kbd className="font-mono font-medium text-slate-700">Enter</kbd> to open</span>
          <span><kbd className="font-mono font-medium text-slate-700">Esc</kbd> to close</span>
        </div>
      </div>
    </div>
  );
};
