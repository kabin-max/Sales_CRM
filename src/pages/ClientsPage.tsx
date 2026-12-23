import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Plus,
  MagnifyingGlass,
  LockKey,
  X,
  ArrowUpRight,
  DotsThree,
} from '@phosphor-icons/react';
import { crmStore } from '../lib/crmStore';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  PERMISSIONS,
  canViewDepartmentRecords,
  hasPermission,
  resolveDepartmentCode,
  resolveOrgRole,
  resolvePermissions,
} from '../lib/rbac';
import { Client, Profile, LEAD_SOURCE_LABELS, UserRole } from '../types/crm';
import { formatNpr } from '../lib/formatters';
import { CreateClientModal } from '../components/clients/CreateClientModal';
import { ClientDrawer } from '../components/clients/ClientDrawer';
import { HandoverBadge } from '../components/handover/HandoverBadge';
import { logLoadError } from '../lib/logLoadError';
import { useOpenFromQuery } from '@/lib/useOpenFromQuery';

/** Clients hold either a lead source code or the wording from the client form. */
const sourceLabel = (value: string): string =>
  LEAD_SOURCE_LABELS[value as keyof typeof LEAD_SOURCE_LABELS] || value.replace(/_/g, ' ') || 'Direct';
const clientSource = (client: Client): string => sourceLabel(String(client.leadSource || client.source || ''));

export const ClientsPage: React.FC = () => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [clients, setClients] = useState<Client[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSource, setSelectedSource] = useState<string>('all');
  const [selectedOwnerId, setSelectedOwnerId] = useState<string>(() =>
    searchParams.get('owner') === 'mine' && user?.id ? user.id : 'all'
  );

  const [isCreateClientOpen, setIsCreateClientOpen] = useState(false);
  const [selectedClientForDrawer, setSelectedClientForDrawer] = useState<Client | null>(null);
  const [showActionsMenu, setShowActionsMenu] = useState(false);
  const actionsMenuRef = useRef<HTMLDivElement>(null);

  const isAdmin = resolveOrgRole(profile) === 'admin';
  const canManageDepartment = canViewDepartmentRecords(profile, 'sales');
  // Finance can view clients for invoicing but only Sales (or Admin) creates them.
  const canCreateClient = isAdmin || resolveDepartmentCode(profile) === 'sales';
  const canViewSalesDashboard =
    isAdmin || hasPermission(resolvePermissions(profile), PERMISSIONS.LEAD_MANAGE, 'any');

  useOpenFromQuery(() => setIsCreateClientOpen(true), canCreateClient);

  const loadData = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const [allClients, allProfiles] = await Promise.all([
        crmStore.getClients(),
        crmStore.getProfiles(),
      ]);
      setClients(allClients);
      setProfiles(allProfiles);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load clients';
      setLoadError(message);
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSelectedOwnerId(searchParams.get('owner') === 'mine' && user?.id ? user.id : 'all');
  }, [searchParams, user?.id]);

  useEffect(() => {
    const clientId = searchParams.get('clientId');
    if (clientId) {
      const match = clients.find((client) => client.id === clientId);
      if (match) setSelectedClientForDrawer(match);
    }
  }, [searchParams, user?.id, clients]);

  useEffect(() => {
    const source = searchParams.get('source');
    if (source) setSelectedSource(source === 'all' ? 'all' : sourceLabel(source));
  }, [searchParams]);

  useEffect(() => {
    loadData();
    const handleUpdate = () => loadData();
    window.addEventListener('crm-data-updated', handleUpdate);
    return () => window.removeEventListener('crm-data-updated', handleUpdate);
  }, [user?.id]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(e.target as Node)) {
        setShowActionsMenu(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowActionsMenu(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  // Colleagues' clients have their details hidden from a Sales rep; their
  // values stay hidden too, so the total covers only what the viewer can see.
  const isClientHidden = (client: Client) => {
    const ownerId = client.ownerId ?? client.owner_id;
    return Boolean(
      client.is_contact_hidden || (!canManageDepartment && ownerId && ownerId !== user?.id)
    );
  };
  // Finance invoices every client, so it sees values even where contacts are private.
  const seesAllValues = resolveDepartmentCode(profile) === 'finance';
  const onboardedValueNpr = clients
    .filter((c) => seesAllValues || !isClientHidden(c))
    .reduce((sum, c) => sum + (Number(c.onboarded_value_npr) || 0), 0);

  const myClientsCount = useMemo(
    () => clients.filter((c) => (c.ownerId ?? c.owner_id) === user?.id).length,
    [clients, user?.id]
  );

  const hasActiveFilters =
    searchQuery.trim().length > 0 || selectedSource !== 'all' || selectedOwnerId !== 'all';

  const clearFilters = () => {
    setSearchQuery('');
    setSelectedSource('all');
    setSelectedOwnerId('all');
    setSearchParams({});
  };

  // Only sources that clients really have, so no choice leads to an empty list.
  const sourceOptions = useMemo(() => {
    const labels = new Set(clients.map(clientSource));
    if (selectedSource !== 'all') labels.add(selectedSource);
    return [...labels].sort((a, b) => a.localeCompare(b));
  }, [clients, selectedSource]);

  const filteredClients = useMemo(() => {
    return clients.filter((client) => {
      if (selectedSource !== 'all' && clientSource(client) !== selectedSource) {
        return false;
      }
      const ownerId = client.ownerId ?? client.owner_id;
      if (selectedOwnerId !== 'all' && ownerId !== selectedOwnerId) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const clientName = client.name || client.contact_name || '';
        const clientCompany = client.company || client.company_name || '';
        const clientPhone = client.phone || '';
        const clientEmail = client.email || '';
        if (
          !clientName.toLowerCase().includes(q) &&
          !clientCompany.toLowerCase().includes(q) &&
          !clientPhone.includes(q) &&
          !clientEmail.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [clients, selectedSource, selectedOwnerId, searchQuery]);

  const handleDownloadContacts = async () => {
    try {
      await crmStore.exportContactList(user?.id);
    } catch {
      showToast(
        'Contact list downloads are disabled to protect client privacy.',
        'error'
      );
    }
  };

  return (
    <div className="crm-page">
      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => {
            setSelectedOwnerId('all');
            setSearchParams({});
          }}
          className={`crm-kpi-card ${selectedOwnerId === 'all' ? 'crm-kpi-card-active' : ''}`}
        >
          <span className="crm-kpi-label">All Clients</span>
          <div className="mt-2 flex items-baseline justify-between gap-2 w-full">
            <span className="crm-kpi-value">{clients.length}</span>
            <span className="text-xs font-medium text-blue-600">View all</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            if (user?.id && selectedOwnerId === user.id) {
              setSelectedOwnerId('all');
              setSearchParams({});
            } else if (user?.id) {
              setSelectedOwnerId(user.id);
              setSearchParams({ owner: 'mine' });
            }
          }}
          className={`crm-kpi-card ${user?.id && selectedOwnerId === user.id ? 'crm-kpi-card-active' : ''}`}
        >
          <span className="crm-kpi-label">My Clients</span>
          <div className="mt-2 flex items-baseline justify-between gap-2 w-full">
            <span className="crm-kpi-value">{myClientsCount}</span>
            <span className="text-xs font-medium text-slate-500">
              {user?.id && selectedOwnerId === user.id ? 'Filtered' : 'Filter'}
            </span>
          </div>
        </button>

        {canViewSalesDashboard ? (
          <Link to="/dashboard" className="crm-kpi-card group">
            <span className="crm-kpi-label">Onboarded Value</span>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 w-full">
              <span className="crm-kpi-value">{formatNpr(onboardedValueNpr)}</span>
              <span className="inline-flex items-center gap-0.5 text-xs font-medium text-blue-600">
                Dashboard <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
              </span>
            </div>
          </Link>
        ) : (
          <div className="crm-kpi-card">
            <span className="crm-kpi-label">Onboarded Value</span>
            <div className="mt-2 flex items-baseline justify-between gap-2 w-full">
              <span className="crm-kpi-value">{formatNpr(onboardedValueNpr)}</span>
              <span className="text-xs text-slate-500">{seesAllValues ? 'All clients' : 'Your clients'}</span>
            </div>
          </div>
        )}
      </div>

      {loadError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-rose-700">{loadError}</span>
          <button type="button" onClick={loadData} className="crm-btn-secondary h-8 text-xs">
            Retry
          </button>
        </div>
      )}

      {/* Toolbar & Clients Table */}
      <div className="crm-card overflow-visible">
        <div className="crm-toolbar">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-60">
              <MagnifyingGlass
                aria-hidden="true"
                weight="bold"
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search clients"
                placeholder="Search client or company..."
                className="crm-input w-full pl-8 pr-8"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X weight="bold" className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <select
              value={selectedSource}
              onChange={(e) => setSelectedSource(e.target.value)}
              aria-label="Filter by source"
              className="crm-select"
            >
              <option value="all">All Sources</option>
              {sourceOptions.map((label) => (
                <option key={label} value={label}>
                  {label}
                </option>
              ))}
            </select>

            {(canManageDepartment ||
              profile?.role === UserRole.ACCOUNTS ||
              profile?.role === UserRole.FINANCE) && (
              <select
                value={selectedOwnerId}
                onChange={(e) => setSelectedOwnerId(e.target.value)}
                aria-label="Filter by owner"
                className="crm-select"
              >
                <option value="all">All Owners</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.fullName || p.full_name} {p.id === user?.id ? '(You)' : ''}
                  </option>
                ))}
              </select>
            )}

            {hasActiveFilters && (
              <button type="button" onClick={clearFilters} className="crm-btn-ghost">
                Reset
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isAdmin && (
              <div ref={actionsMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setShowActionsMenu((prev) => !prev)}
                  aria-label="More client actions"
                  aria-expanded={showActionsMenu}
                  aria-haspopup="menu"
                  className="crm-btn-secondary px-2.5"
                >
                  <DotsThree aria-hidden="true" weight="bold" size={18} />
                </button>

                {showActionsMenu && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-1.5 w-44 rounded-xl border border-slate-200 bg-white p-1 shadow-lg z-30"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowActionsMenu(false);
                        handleDownloadContacts();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-600 hover:bg-slate-50"
                    >
                      <LockKey aria-hidden="true" size={14} className="text-slate-400" />
                      <span>Export Contacts</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {canCreateClient && (
              <button
                type="button"
                onClick={() => setIsCreateClientOpen(true)}
                className="crm-btn-primary"
              >
                <Plus aria-hidden="true" weight="bold" size={14} />
                <span>Add Client</span>
              </button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="p-4 space-y-2.5">
            <div className="h-10 crm-skeleton" />
            <div className="h-10 crm-skeleton" />
            <div className="h-10 crm-skeleton" />
            <div className="h-10 crm-skeleton" />
          </div>
        ) : filteredClients.length === 0 ? (
          <div className="crm-empty">
            <h3 className="text-sm font-semibold text-slate-900">No clients found</h3>
            <p className="mt-1 max-w-xs text-xs text-slate-500">
              {hasActiveFilters
                ? 'No clients match your current filters.'
                : canCreateClient
                  ? 'Add a client or convert an open lead to get started.'
                  : 'Clients appear here once Sales onboards them.'}
            </p>
            {hasActiveFilters ? (
              <button type="button" onClick={clearFilters} className="crm-btn-secondary mt-3">
                Clear filters
              </button>
            ) : canCreateClient ? (
              <button
                type="button"
                onClick={() => setIsCreateClientOpen(true)}
                className="crm-btn-primary mt-3"
              >
                <Plus aria-hidden="true" weight="bold" size={13} />
                <span>Add Client</span>
              </button>
            ) : null}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Client &amp; Company</th>
                  <th>Contact</th>
                  <th>City &amp; Services</th>
                  <th>Source / Source Lead</th>
                  <th>Owner</th>
                  <th className="text-right">Value</th>
                  <th className="text-right">Last Contacted</th>
                </tr>
              </thead>
              <tbody>
                {filteredClients.map((client) => {
                  const clientOwnerId = client.ownerId ?? client.owner_id ?? '';
                  const owner = profileMap.get(clientOwnerId);
                  const ownerName = owner?.fullName || owner?.full_name || 'Assigned';
                  const ownerFirstName = ownerName.split(' ')[0];
                  const isHiddenContact = isClientHidden(client);
                  const lastContact = client.lastContactedAt || client.last_contacted_at;

                  return (
                    <tr
                      key={client.id}
                      onClick={() => setSelectedClientForDrawer(client)}
                      className="cursor-pointer"
                    >
                      <td>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedClientForDrawer(client);
                          }}
                          className="text-left font-semibold text-slate-900 hover:text-blue-600 focus:outline-none"
                        >
                          {client.name || client.contact_name || 'Unnamed Client'}
                        </button>
                        <HandoverBadge table="clients" recordId={client.id} ownerId={clientOwnerId} className="ml-1.5 align-middle" />
                        {(client.company || client.company_name) && (
                          <div className="mt-0.5 truncate max-w-[230px] text-xs text-slate-500">
                            {client.company || client.company_name}
                          </div>
                        )}
                      </td>

                      <td>
                        {isHiddenContact ? (
                          <span className="crm-badge crm-badge-neutral">
                            <LockKey aria-hidden="true" weight="fill" size={11} className="text-slate-400" />
                            <span>Private ({ownerFirstName})</span>
                          </span>
                        ) : (
                          <div className="space-y-0.5">
                            <div className="font-mono font-medium tabular-nums text-slate-800">
                              {client.phone || '—'}
                            </div>
                            <div className="truncate max-w-[190px] text-[11px] text-slate-500">
                              {client.email || '—'}
                            </div>
                          </div>
                        )}
                      </td>

                      <td>
                        <div className="text-xs text-slate-700">{client.city || client.address || '—'}</div>
                        <div className="mt-0.5 flex flex-wrap gap-1">
                          {(client.services && client.services.length > 0
                            ? client.services
                            : client.tags || []
                          ).slice(0, 3).map((service) => (
                            <span key={service} className="crm-badge crm-badge-neutral">
                              {service}
                            </span>
                          ))}
                        </div>
                      </td>

                      <td>
                        <span className="crm-badge crm-badge-neutral">
                          {clientSource(client)}
                        </span>
                        {client.source_lead_id && (
                          <Link
                            to={`/leads/pipeline/${client.source_lead_id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="mt-0.5 block text-[11px] font-medium text-blue-600 hover:underline"
                          >
                            Source Lead
                          </Link>
                        )}
                      </td>

                      <td className="font-medium text-slate-700 whitespace-nowrap">
                        {ownerName}
                      </td>

                      <td className="text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                        {isHiddenContact && !seesAllValues ? '—' : formatNpr(Number(client.onboarded_value_npr) || 0)}
                      </td>

                      <td className="text-right tabular-nums text-slate-500 whitespace-nowrap">
                        {lastContact
                          ? new Date(lastContact).toLocaleDateString('en-US', {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })
                          : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <CreateClientModal
        isOpen={isCreateClientOpen}
        onClose={() => setIsCreateClientOpen(false)}
        onCreated={() => {
          setIsCreateClientOpen(false);
          loadData();
        }}
      />

      <ClientDrawer
        client={selectedClientForDrawer}
        onClose={() => {
          setSelectedClientForDrawer(null);
          // Drop the deep-link param, or the next data refresh reopens the drawer.
          if (searchParams.has('clientId')) {
            const next = new URLSearchParams(searchParams);
            next.delete('clientId');
            setSearchParams(next, { replace: true });
          }
        }}
        onClientUpdated={() => {
          loadData();
          if (selectedClientForDrawer) {
            crmStore.getClientById(selectedClientForDrawer.id).then(setSelectedClientForDrawer).catch(logLoadError('client by id'));
          }
        }}
      />
    </div>
  );
};
