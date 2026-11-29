import React, { useState, useEffect, useMemo } from 'react';
import {
  UserPlus,
  MagnifyingGlass,
  Plus,
  UploadSimple,
  Phone,
  EnvelopeSimple,
  Buildings,
  CheckCircle,
  Clock,
  WarningCircle,
  ArrowRight,
  Handshake,
  Tag,
  Funnel,
  MapPin,
  Sparkle,
  WhatsappLogo,
  ShieldWarning,
  CircleNotch,
  X,
  LockKey,
} from '@phosphor-icons/react';
import { crmStore } from '../lib/crmStore';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  Lead,
  LeadStatus,
  LeadSource,
  LEAD_SOURCE_LABELS,
  LeadInterest,
  LEAD_INTERESTS,
  Profile,
  UserRole,
} from '../types/crm';
import { CreateLeadModal } from '../components/leads/CreateLeadModal';
import { ImportLeadsModal } from '../components/leads/ImportLeadsModal';
import { WebsiteWebhookModal } from '../components/leads/WebsiteWebhookModal';
import { SalesPerformanceStrip } from '../components/dashboard/SalesPerformanceStrip';

export const LeadsPage: React.FC = () => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();

  const [leads, setLeads] = useState<Lead[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | LeadStatus>('all');
  const [interestFilter, setInterestFilter] = useState<'all' | LeadInterest>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | LeadSource>('all');

  // Modals
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isWebhookOpen, setIsWebhookOpen] = useState(false);

  // 1-Click Convert Dialog State
  const [leadToConvert, setLeadToConvert] = useState<Lead | null>(null);
  const [convertDealTitle, setConvertDealTitle] = useState('');
  const [convertDealValue, setConvertDealValue] = useState<number>(250000);
  const [converting, setConverting] = useState(false);

  const isAdmin = profile?.role === UserRole.ADMIN;

  const loadData = async () => {
    try {
      setLoading(true);
      const [leadsData, profilesData] = await Promise.all([
        crmStore.getLeads(),
        crmStore.getProfiles(),
      ]);
      setLeads(leadsData);
      setProfiles(profilesData);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to load leads';
      showToast(msg, 'error');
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

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  // SLA Calculation (24h SLA for new leads)
  const is24hSlaBreached = (lead: Lead) => {
    if (lead.status !== 'new') return false;
    const createdTime = new Date(lead.created_at).getTime();
    const now = Date.now();
    const hoursElapsed = (now - createdTime) / (1000 * 60 * 60);
    return hoursElapsed > 24;
  };

  // KPIs
  const kpis = useMemo(() => {
    const total = leads.length;
    const newLeads = leads.filter((l) => l.status === 'new').length;
    const breached = leads.filter(is24hSlaBreached).length;
    const converted = leads.filter((l) => l.status === 'converted').length;
    const conversionRate = total > 0 ? Math.round((converted / total) * 100) : 0;
    return { total, newLeads, breached, converted, conversionRate };
  }, [leads]);

  // Filtered Leads
  const filteredLeads = useMemo(() => {
    return leads.filter((lead) => {
      if (statusFilter !== 'all' && lead.status !== statusFilter) return false;
      if (interestFilter !== 'all' && !lead.interests.includes(interestFilter)) return false;
      if (sourceFilter !== 'all' && lead.source !== sourceFilter) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesName = lead.name.toLowerCase().includes(q);
        const matchesCompany = lead.company_name.toLowerCase().includes(q);
        const matchesPhone = lead.phone.includes(q);
        const matchesEmail = lead.email.toLowerCase().includes(q);
        const matchesPan = lead.pan?.toLowerCase().includes(q) || false;
        const matchesCity = lead.city.toLowerCase().includes(q);
        return matchesName || matchesCompany || matchesPhone || matchesEmail || matchesPan || matchesCity;
      }
      return true;
    });
  }, [leads, statusFilter, interestFilter, sourceFilter, searchQuery]);

  // Open Convert Dialog
  const handleOpenConvert = (lead: Lead) => {
    setLeadToConvert(lead);
    setConvertDealTitle(`${lead.company_name} - ${lead.interests[0] || 'Solution Engagement'}`);
    setConvertDealValue(250000);
  };

  // Execute 1-Click Conversion
  const handleExecuteConvert = async () => {
    if (!leadToConvert) return;
    setConverting(true);
    try {
      const res = await crmStore.convertLead(leadToConvert.id, {
        dealTitle: convertDealTitle.trim() || undefined,
        dealValueNpr: Number(convertDealValue) || 250000,
        currency: 'NPR',
      });

      showToast(
        `Lead converted into Client "${res.client.company_name}" & Deal "${res.deal.title}"!`,
        'success'
      );
      setLeadToConvert(null);
      window.dispatchEvent(new CustomEvent('crm-data-updated'));
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Conversion failed';
      showToast(message, 'error');
    } finally {
      setConverting(false);
    }
  };

  // Quick Status Update
  const handleUpdateStatus = async (leadId: string, newStatus: LeadStatus) => {
    try {
      await crmStore.updateLead(leadId, { status: newStatus });
      showToast(`Lead status updated to ${newStatus}`, 'success');
      window.dispatchEvent(new CustomEvent('crm-data-updated'));
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to update status';
      showToast(message, 'error');
    }
  };

  return (
    <div className="p-6 space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700 border border-blue-200">
            {leads.length} Total
          </span>
          <p className="text-xs text-slate-600">
            Save customer inquiries from phone calls, website, WhatsApp, and events in seconds.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                await crmStore.exportContactList(user?.id);
              } catch {
                showToast(
                  'Download Denied: Downloading the contact list is strictly not allowed to protect client privacy.',
                  'error'
                );
              }
            }}
            className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50/60 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100/70 transition-colors"
            title="Downloading lead contact lists is strictly restricted"
          >
            <LockKey weight="bold" className="h-4 w-4" />
            <span>Download Contact List</span>
          </button>
          <button
            onClick={() => setIsWebhookOpen(true)}
            className="flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3.5 py-2 text-xs font-semibold text-indigo-800 shadow-2xs hover:bg-indigo-100 transition-colors"
            title="Add a sample inquiry from the website contact form"
          >
            <Sparkle weight="bold" className="h-4 w-4 text-indigo-600" />
            <span>Add Website Inquiry</span>
          </button>
          <button
            onClick={() => setIsImportOpen(true)}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 transition-colors"
          >
            <UploadSimple weight="bold" className="h-4 w-4 text-slate-500" />
            <span>Upload List (Excel)</span>
          </button>
          <button
            onClick={() => setIsCreateOpen(true)}
            className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-blue-500/20 hover:bg-blue-700 active:bg-blue-800 transition-all"
          >
            <Plus weight="bold" className="h-4 w-4" />
            <span>Add New Lead</span>
          </button>
        </div>
      </div>

      {/* Per-Salesperson Targets & Simulated Earnings */}
      <SalesPerformanceStrip compact />

      {/* KPI Stats Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-700">Active Leads</span>
            <UserPlus weight="duotone" className="h-5 w-5 text-blue-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{kpis.total}</div>
          <div className="mt-1 text-[11px] text-slate-600">Open customer inquiries</div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-700">Waiting for First Call</span>
            <Clock weight="duotone" className="h-5 w-5 text-amber-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-600">{kpis.newLeads}</div>
          <div className="mt-1 text-[11px] text-slate-600">Call within 24 hours</div>
        </div>

        <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-4 shadow-2xs">
          <div className="flex items-center justify-between text-rose-600">
            <span className="text-xs font-semibold uppercase tracking-wider text-rose-700">Late Follow-up (&gt;24 hrs)</span>
            <ShieldWarning weight="fill" className="h-5 w-5 text-rose-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-rose-700">{kpis.breached}</div>
          <div className="mt-1 text-[11px] text-rose-600">Needs urgent call today</div>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 shadow-2xs">
          <div className="flex items-center justify-between text-emerald-600">
            <span className="text-xs font-semibold uppercase tracking-wider text-emerald-700">Onboarded as Client</span>
            <Handshake weight="duotone" className="h-5 w-5 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-800">{kpis.converted} ({kpis.conversionRate}%)</div>
          <div className="mt-1 text-[11px] text-emerald-700">Moved to active deals</div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
        {/* Search Input */}
        <div className="relative flex-1 max-w-md">
          <MagnifyingGlass weight="bold" className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            placeholder="Search leads by name, company, phone, email, PAN..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full rounded-lg border border-slate-200 pl-9 pr-3 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 transition-all outline-hidden"
          />
        </div>

        {/* Filter Dropdowns */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | LeadStatus)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-500 outline-hidden"
          >
            <option value="all">All Statuses</option>
            <option value="new">New</option>
            <option value="contacted">Contacted</option>
            <option value="qualified">Qualified</option>
            <option value="converted">Converted</option>
            <option value="disqualified">Disqualified</option>
          </select>

          {/* Interest Filter */}
          <select
            value={interestFilter}
            onChange={(e) => setInterestFilter(e.target.value as 'all' | LeadInterest)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-500 outline-hidden"
          >
            <option value="all">All Interests</option>
            {LEAD_INTERESTS.map((int) => (
              <option key={int} value={int}>
                {int}
              </option>
            ))}
          </select>

          {/* Source Filter */}
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as 'all' | LeadSource)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-500 outline-hidden"
          >
            <option value="all">All Sources</option>
            {Object.entries(LEAD_SOURCE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Leads Table & Mobile Card View */}
      {loading ? (
        <div className="flex h-64 items-center justify-center rounded-xl border border-slate-200 bg-white">
          <CircleNotch weight="bold" className="h-6 w-6 animate-spin text-blue-600" />
        </div>
      ) : filteredLeads.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 text-blue-600 mb-3">
            <UserPlus weight="bold" className="h-6 w-6" />
          </div>
          <h3 className="text-sm font-bold text-slate-900">No leads found</h3>
          <p className="mt-1 text-xs text-slate-500 max-w-sm">
            {searchQuery || statusFilter !== 'all' || interestFilter !== 'all'
              ? 'Try clearing active filters to see all company leads.'
              : 'Add your first customer inquiry using the Quick Add button above.'}
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50/75 text-slate-600 font-semibold uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="px-4 py-3">Lead &amp; Company</th>
                  <th className="px-4 py-3">Contact Details</th>
                  <th className="px-4 py-3">Service Needed &amp; Source</th>
                  <th className="px-4 py-3">Follow-up Status</th>
                  <th className="px-4 py-3">Sales Person</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {filteredLeads.map((lead) => {
                  const breached = is24hSlaBreached(lead);
                  const owner = profileMap.get(lead.owner_id);
                  const ownerFirstName = (owner?.full_name || 'Team').split(' ')[0];
                  const isHiddenContact = Boolean(
                    lead.is_contact_hidden ||
                      (profile?.role !== UserRole.ADMIN && lead.owner_id && lead.owner_id !== user?.id)
                  );
                  const canManageLead =
                    profile?.role === UserRole.ADMIN || !lead.owner_id || lead.owner_id === user?.id;
                  const cleanPhone = (lead.phone || '').replace(/[^0-9]/g, '');

                  return (
                    <tr key={lead.id} className="hover:bg-slate-50/70 transition-colors">
                      {/* Name & Company */}
                      <td className="px-4 py-3.5">
                        <div className="font-bold text-slate-900 flex items-center gap-1.5">
                          <span>{lead.name}</span>
                          {lead.pan && (
                            <span className="text-[10px] rounded bg-slate-100 px-1 py-0.2 font-mono text-slate-600">
                              PAN {lead.pan}
                            </span>
                          )}
                        </div>
                        <div className="text-slate-500 flex items-center gap-1 mt-0.5">
                          <Buildings className="h-3.5 w-3.5 text-slate-400" />
                          <span>{lead.company_name}</span>
                          <span className="text-slate-300">•</span>
                          <span className="flex items-center gap-0.5 text-slate-400">
                            <MapPin className="h-3 w-3" /> {lead.city}
                          </span>
                        </div>
                        {lead.notes && (
                          <div className="text-[11px] text-slate-600 mt-1 line-clamp-1 italic max-w-xs">
                            "{lead.notes}"
                          </div>
                        )}
                      </td>

                      {/* Contact Channels with cross-rep privacy */}
                      <td className="px-4 py-3.5">
                        {isHiddenContact ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-500">
                            <LockKey weight="fill" className="h-3.5 w-3.5 text-slate-400" />
                            Private ({ownerFirstName})
                          </span>
                        ) : (
                          <div className="flex flex-col gap-1">
                            {lead.phone && (
                              <div className="flex items-center gap-2">
                                <a
                                  href={`tel:${lead.phone}`}
                                  className="font-mono text-slate-700 hover:text-blue-600 flex items-center gap-1 transition-colors"
                                  title="Click to call"
                                >
                                  <Phone className="h-3.5 w-3.5 text-blue-600" />
                                  <span>{lead.phone}</span>
                                </a>
                                <a
                                  href={`https://wa.me/${cleanPhone}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-emerald-600 hover:text-emerald-700 p-0.5 rounded hover:bg-emerald-50"
                                  title="Chat on WhatsApp"
                                >
                                  <WhatsappLogo weight="fill" className="h-4 w-4" />
                                </a>
                              </div>
                            )}
                            {lead.email && (
                              <a
                                href={`mailto:${lead.email}`}
                                className="font-mono text-slate-500 hover:text-blue-600 flex items-center gap-1 transition-colors truncate max-w-[180px]"
                              >
                                <EnvelopeSimple className="h-3.5 w-3.5 text-slate-400" />
                                <span className="truncate">{lead.email}</span>
                              </a>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Interests & Source */}
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap gap-1 mb-1">
                          {lead.interests.map((int) => (
                            <span
                              key={int}
                              className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700 border border-blue-200"
                            >
                              {int}
                            </span>
                          ))}
                        </div>
                        <span className="text-[11px] text-slate-500 capitalize">
                          via {LEAD_SOURCE_LABELS[lead.source] || lead.source}
                        </span>
                      </td>

                      {/* Follow-up Status Indicator */}
                      <td className="px-4 py-3.5">
                        {lead.status === 'converted' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                            <CheckCircle weight="fill" className="h-3.5 w-3.5" /> Onboarded
                          </span>
                        ) : breached ? (
                          <div className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-rose-800 animate-pulse">
                            <WarningCircle weight="fill" className="h-3.5 w-3.5" /> Late (&gt;24 hrs)
                          </div>
                        ) : lead.status === 'new' ? (
                          <div className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 border border-amber-200">
                            <Clock weight="fill" className="h-3.5 w-3.5" /> Waiting Call
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 capitalize">
                            {lead.status}
                          </span>
                        )}
                        <div className="text-[10px] text-slate-600 mt-1">
                          {new Date(lead.created_at).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            hour: 'numeric',
                            minute: '2-digit',
                          })}
                        </div>
                      </td>

                      {/* Owner Rep */}
                      <td className="px-4 py-3.5">
                        <span className="font-medium text-slate-800">
                          {owner?.full_name || 'Unassigned'}
                        </span>
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3.5 text-right">
                        {lead.status !== 'converted' ? (
                          canManageLead ? (
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                onClick={() => handleOpenConvert(lead)}
                                className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white shadow-2xs hover:bg-emerald-700 transition-colors"
                                title="Move this lead to Onboarded Clients and create an active Deal"
                              >
                                <Handshake weight="bold" className="h-3.5 w-3.5" />
                                <span>Make Client</span>
                              </button>
                              <select
                                value={lead.status}
                                onChange={(e) => handleUpdateStatus(lead.id, e.target.value as LeadStatus)}
                                className="rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] text-slate-600 hover:border-slate-300 outline-hidden"
                              >
                                <option value="new">New</option>
                                <option value="contacted">Spoken To</option>
                                <option value="qualified">Interested</option>
                                <option value="disqualified">Not Interested</option>
                              </select>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              Handled by {ownerFirstName}
                            </span>
                          )
                        ) : (
                          <span className="text-[11px] text-emerald-700 font-semibold flex items-center justify-end gap-1">
                            <CheckCircle weight="fill" className="h-4 w-4" /> Onboarded
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 1-Click Convert Confirmation Modal */}
      {leadToConvert && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs transition-opacity animate-in fade-in duration-200">
          <div className="relative w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                  <Handshake weight="bold" className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">1-Click Lead Conversion</h3>
                  <p className="text-xs text-slate-500">Converts to Company, Contact &amp; Deal</p>
                </div>
              </div>
              <button
                onClick={() => setLeadToConvert(null)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <X weight="bold" className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 p-3.5 text-xs text-slate-700 space-y-1.5 border border-slate-200">
              <div>
                <span className="text-slate-500">Company:</span>{' '}
                <strong className="text-slate-900">{leadToConvert.company_name}</strong>
              </div>
              <div>
                <span className="text-slate-500">Contact:</span>{' '}
                <span className="text-slate-900">{leadToConvert.name} ({leadToConvert.phone})</span>
              </div>
              <div>
                <span className="text-slate-500">Selected Interest:</span>{' '}
                <span className="text-blue-700 font-semibold">{leadToConvert.interests.join(', ')}</span>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Deal Pipeline Title
                </label>
                <input
                  type="text"
                  value={convertDealTitle}
                  onChange={(e) => setConvertDealTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-500 outline-hidden"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Estimated Deal Value (NPR)
                </label>
                <input
                  type="number"
                  step="5000"
                  value={convertDealValue}
                  onChange={(e) => setConvertDealValue(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 focus:border-blue-500 outline-hidden"
                />
                <span className="text-[10px] text-slate-600 mt-1 block">
                  Will appear in "Contacted" stage on Kanban pipeline
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setLeadToConvert(null)}
                disabled={converting}
                className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecuteConvert}
                disabled={converting}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 transition-colors"
              >
                {converting ? (
                  <>
                    <CircleNotch weight="bold" className="h-4 w-4 animate-spin" />
                    <span>Converting...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle weight="bold" className="h-4 w-4" />
                    <span>Convert Now</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Lead Capture Modal */}
      <CreateLeadModal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        onCreated={loadData}
      />

      {/* Spreadsheet Import Modal */}
      <ImportLeadsModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onImported={loadData}
      />

      {/* Website Webhook Simulation Modal */}
      <WebsiteWebhookModal
        isOpen={isWebhookOpen}
        onClose={() => setIsWebhookOpen(false)}
        onLeadReceived={() => {
          setIsWebhookOpen(false);
          loadData();
        }}
      />
    </div>
  );
};
