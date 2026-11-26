import React, { useState, useEffect, useMemo } from 'react';
import {
  Users,
  Plus,
  MagnifyingGlass,
  Phone,
  EnvelopeSimple,
  Buildings,
  ShieldCheck,
  Funnel,
  CheckCircle,
} from '@phosphor-icons/react';
import { crmStore } from '../lib/crmStore';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Client, Deal, Profile, LEAD_SOURCES, UserRole } from '../types/crm';
import { CreateClientModal } from '../components/clients/CreateClientModal';
import { ClientDrawer } from '../components/clients/ClientDrawer';

export const ClientsPage: React.FC = () => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();

  const [clients, setClients] = useState<Client[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSource, setSelectedSource] = useState<string>('all');
  const [selectedOwnerId, setSelectedOwnerId] = useState<string>('all');

  // Modals
  const [isCreateClientOpen, setIsCreateClientOpen] = useState(false);
  const [selectedClientForDrawer, setSelectedClientForDrawer] = useState<Client | null>(null);

  const isAdmin = profile?.role === UserRole.ADMIN;

  const loadData = async () => {
    try {
      setLoading(true);
      const [allClients, allDeals, allProfiles] = await Promise.all([
        crmStore.getClients(),
        crmStore.getDeals(),
        crmStore.getProfiles(),
      ]);
      setClients(allClients);
      setDeals(allDeals);
      setProfiles(allProfiles);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load client directory';
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();

    const handleUpdate = () => loadData();
    window.addEventListener('crm-data-updated', handleUpdate);
    return () => window.removeEventListener('crm-data-updated', handleUpdate);
  }, []);

  const profileMap = useMemo(() => {
    return new Map(profiles.map((p) => [p.id, p]));
  }, [profiles]);

  // Count deals per client
  const dealCountByClient = useMemo(() => {
    const map = new Map<string, number>();
    deals.forEach((d) => {
      const cId = d.clientId ?? d.client_id;
      if (cId) {
        map.set(cId, (map.get(cId) || 0) + 1);
      }
    });
    return map;
  }, [deals]);

  const filteredClients = useMemo(() => {
    return clients.filter((client) => {
      if (selectedSource !== 'all' && (client.leadSource || client.source) !== selectedSource) {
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
        const matchesName = clientName.toLowerCase().includes(q);
        const matchesCompany = clientCompany.toLowerCase().includes(q);
        const matchesPhone = clientPhone.includes(q);
        const matchesEmail = clientEmail.toLowerCase().includes(q);
        if (!matchesName && !matchesCompany && !matchesPhone && !matchesEmail) {
          return false;
        }
      }
      return true;
    });
  }, [clients, selectedSource, selectedOwnerId, searchQuery]);

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-hidden">
      {/* Top Banner: Metrics & Controls */}
      <div className="border-b border-slate-200 bg-white px-6 py-4 shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="heading-3 text-slate-900 flex items-center gap-2">
              <Users weight="bold" className="text-emerald-600" />
              <span>Clients & Lead Directory</span>
            </h1>
            <p className="caption-5 text-slate-700 mt-0.5">
              100% company-owned accounts with real-time Nepal phone de-duplication
            </p>
          </div>

          <div className="flex items-center gap-6 divide-x divide-slate-100">
            <div className="text-right">
              <span className="caption-5 text-slate-700 uppercase tracking-wider">Total Client Records</span>
              <div className="font-mono text-base font-bold text-slate-900">{clients.length}</div>
            </div>
            <div className="pl-6 text-right">
              <span className="caption-5 text-slate-700 uppercase tracking-wider">Active Deals Linked</span>
              <div className="font-mono text-base font-bold text-blue-600">{deals.length}</div>
            </div>
          </div>
        </div>

        {/* Action & Filter Toolbar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex items-center gap-2 flex-1 max-w-xl">
            {/* Search */}
            <div className="relative flex-1">
              <MagnifyingGlass weight="bold" className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by client name, company, phone, or email..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>

            {/* Lead Source Filter */}
            <select
              value={selectedSource}
              onChange={(e) => setSelectedSource(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
            >
              <option value="all">All Lead Sources</option>
              {LEAD_SOURCES.map((source) => (
                <option key={source} value={source}>
                  {source}
                </option>
              ))}
            </select>

            {/* Owner Filter */}
            <select
              value={selectedOwnerId}
              onChange={(e) => setSelectedOwnerId(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
            >
              <option value="all">All Owners</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.fullName} {p.id === user?.id ? '(You)' : ''}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={() => setIsCreateClientOpen(true)}
            className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 transition-colors"
          >
            <Plus weight="bold" size={14} />
            <span>Add Client Account</span>
          </button>
        </div>
      </div>

      {/* Table Container */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
          {loading ? (
            <div className="p-12 text-center text-xs text-slate-500">Loading client directory...</div>
          ) : filteredClients.length === 0 ? (
            <div className="p-12 text-center text-xs text-slate-700">
              No clients match the selected search or filter criteria.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase text-slate-700">
                <tr>
                  <th className="px-4 py-3">Client Name & Organization</th>
                  <th className="px-4 py-3">Phone (Normalized)</th>
                  <th className="px-4 py-3">Email Address</th>
                  <th className="px-4 py-3">Lead Source</th>
                  <th className="px-4 py-3">Assigned Owner</th>
                  <th className="px-4 py-3">Linked Deals</th>
                  <th className="px-4 py-3">Last Contacted</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredClients.map((client) => {
                  const owner = profileMap.get(client.ownerId ?? client.owner_id ?? '');
                  const dealCount = dealCountByClient.get(client.id) || 0;

                  return (
                    <tr
                      key={client.id}
                      onClick={() => setSelectedClientForDrawer(client)}
                      className="hover:bg-blue-50/40 cursor-pointer transition-colors"
                    >
                      <td className="px-4 py-3.5">
                        <div className="font-bold text-slate-900">{client.name || client.contact_name || 'Unnamed Client'}</div>
                        {(client.company || client.company_name) && (
                          <div className="text-[11px] text-slate-700 flex items-center gap-1 mt-0.5">
                            <Buildings weight="duotone" size={12} className="text-slate-400" />
                            <span>{client.company || client.company_name}</span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 font-mono font-medium text-slate-800">
                        {client.phone}
                      </td>
                      <td className="px-4 py-3.5 text-slate-600">
                        {client.email || <span className="text-slate-700">None</span>}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {client.leadSource || client.source || 'Organic'}
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="inline-flex items-center gap-1.5 text-slate-700">
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-800 text-[10px] text-white">
                            {owner?.fullName?.slice(0, 1) || owner?.full_name?.slice(0, 1) || 'U'}
                          </span>
                          <span className="font-medium text-slate-900">{owner?.fullName || owner?.full_name || 'Assigned'}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        <span className="font-mono font-bold text-blue-600">{dealCount} deals</span>
                      </td>
                      <td className="px-4 py-3.5 font-mono text-slate-500">
                        {(client.lastContactedAt || client.last_contacted_at)
                          ? new Date(client.lastContactedAt || client.last_contacted_at || '').toLocaleDateString()
                          : 'Not contacted'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Drawers & Modals */}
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
        onClose={() => setSelectedClientForDrawer(null)}
        onClientUpdated={() => {
          loadData();
          if (selectedClientForDrawer) {
            crmStore.getClientById(selectedClientForDrawer.id).then(setSelectedClientForDrawer);
          }
        }}
      />
    </div>
  );
};
