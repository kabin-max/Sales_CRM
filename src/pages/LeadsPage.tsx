import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  MagnifyingGlass,
  Plus,
  UploadSimple,
  CheckCircle,
  WhatsappLogo,
  CircleNotch,
  X,
  LockKey,
  ArrowUpRight,
  DotsThree,
  Globe,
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

const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  new: 'New',
  contacted: 'Spoken To',
  qualified: 'Interested',
  converted: 'Onboarded',
  disqualified: 'Not Interested',
};

const getStatusBadgeMeta = (
  status: LeadStatus,
  breached: boolean
): { label: string; className: string } => {
  if (status === 'converted') {
    return { label: 'Onboarded', className: 'crm-badge-emerald' };
  }
  if (breached) {
    return { label: 'Overdue (>24h)', className: 'crm-badge-rose' };
  }
  switch (status) {
    case 'new':
      return { label: 'Waiting Call', className: 'crm-badge-amber' };
    case 'contacted':
      return { label: 'Spoken To', className: 'crm-badge-blue' };
    case 'qualified':
      return { label: 'Interested', className: 'crm-badge-blue' };
    case 'disqualified':
      return { label: 'Not Interested', className: 'crm-badge-neutral' };
    default:
      return { label: status, className: 'crm-badge-neutral' };
  }
};

export const LeadsPage: React.FC = () => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [leads, setLeads] = useState<Lead[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | LeadStatus>(() => {
    const p = searchParams.get('status');
    return p === 'new' || p === 'contacted' || p === 'qualified' || p === 'converted' || p === 'disqualified'
      ? p
      : 'all';
  });
  const [overdueOnly, setOverdueOnly] = useState<boolean>(() => searchParams.get('overdue') === '1');
  const [interestFilter, setInterestFilter] = useState<'all' | LeadInterest>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | LeadSource>('all');

  useEffect(() => {
    const p = searchParams.get('status');
    const nextStatus: 'all' | LeadStatus =
      p === 'new' || p === 'contacted' || p === 'qualified' || p === 'converted' || p === 'disqualified'
        ? p
        : 'all';
    setStatusFilter(nextStatus);
    setOverdueOnly(searchParams.get('overdue') === '1');
  }, [searchParams]);

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isWebhookOpen, setIsWebhookOpen] = useState(false);
  const [showActionsMenu, setShowActionsMenu] = useState(false);
  const actionsMenuRef = useRef<HTMLDivElement>(null);

  const [leadToConvert, setLeadToConvert] = useState<Lead | null>(null);
  const [convertDealTitle, setConvertDealTitle] = useState('');
  const [convertDealValue, setConvertDealValue] = useState<number>(250000);
  const [converting, setConverting] = useState(false);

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
  }, [user?.id]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(e.target as Node)) {
        setShowActionsMenu(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowActionsMenu(false);
        if (leadToConvert && !converting) setLeadToConvert(null);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [leadToConvert, converting]);

  const profileMap = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  const is24hSlaBreached = (lead: Lead) => {
    if (lead.status !== 'new') return false;
    const createdTime = new Date(lead.created_at).getTime();
    const hoursElapsed = (Date.now() - createdTime) / (1000 * 60 * 60);
    return hoursElapsed > 24;
  };

  const kpis = useMemo(() => {
    const total = leads.length;
    const newLeads = leads.filter((l) => l.status === 'new').length;
    const breached = leads.filter(is24hSlaBreached).length;
    const converted = leads.filter((l) => l.status === 'converted').length;
    const conversionRate = total > 0 ? Math.round((converted / total) * 100) : 0;
    return { total, newLeads, breached, converted, conversionRate };
  }, [leads]);

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    statusFilter !== 'all' ||
    overdueOnly ||
    interestFilter !== 'all' ||
    sourceFilter !== 'all';

  const clearFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
    setOverdueOnly(false);
    setInterestFilter('all');
    setSourceFilter('all');
    setSearchParams({});
  };

  const filteredLeads = useMemo(() => {
    return leads.filter((lead) => {
      if (overdueOnly && !is24hSlaBreached(lead)) return false;
      if (statusFilter !== 'all' && lead.status !== statusFilter) return false;
      if (interestFilter !== 'all' && !lead.interests.includes(interestFilter)) return false;
      if (sourceFilter !== 'all' && lead.source !== sourceFilter) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          lead.name.toLowerCase().includes(q) ||
          lead.company_name.toLowerCase().includes(q) ||
          lead.phone.includes(q) ||
          lead.email.toLowerCase().includes(q) ||
          (lead.pan?.toLowerCase().includes(q) || false) ||
          lead.city.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [leads, statusFilter, overdueOnly, interestFilter, sourceFilter, searchQuery]);

  const handleOpenConvert = (lead: Lead) => {
    setLeadToConvert(lead);
    setConvertDealTitle(`${lead.company_name} - ${lead.interests[0] || 'Solution Engagement'}`);
    setConvertDealValue(250000);
  };

  const handleExecuteConvert = async () => {
    if (!leadToConvert) return;
    setConverting(true);
    try {
      const res = await crmStore.convertLead(leadToConvert.id, {
        dealTitle: convertDealTitle.trim() || undefined,
        dealValueNpr: Number(convertDealValue) || 250000,
        currency: 'NPR',
      });

      showToast(`Converted "${res.client.company_name}" to client & deal.`, 'success');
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

  const handleUpdateStatus = async (leadId: string, newStatus: LeadStatus) => {
    try {
      await crmStore.updateLead(leadId, { status: newStatus });
      showToast(`Status updated to ${LEAD_STATUS_LABELS[newStatus]}`, 'success');
      window.dispatchEvent(new CustomEvent('crm-data-updated'));
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to update status';
      showToast(message, 'error');
    }
  };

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
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <button
          type="button"
          onClick={() => {
            setStatusFilter('all');
            setOverdueOnly(false);
            setSearchParams({});
          }}
          className={`crm-kpi-card ${statusFilter === 'all' && !overdueOnly ? 'crm-kpi-card-active' : ''}`}
        >
          <span className="crm-kpi-label">All Leads</span>
          <div className="mt-2 flex items-baseline justify-between gap-2 w-full">
            <span className="crm-kpi-value">{kpis.total}</span>
            <span className="text-xs font-medium text-blue-600">View all</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            if (statusFilter === 'new' && !overdueOnly) {
              setStatusFilter('all');
              setSearchParams({});
            } else {
              setStatusFilter('new');
              setOverdueOnly(false);
              setSearchParams({ status: 'new' });
            }
          }}
          className={`crm-kpi-card ${statusFilter === 'new' && !overdueOnly ? 'crm-kpi-card-active' : ''}`}
        >
          <span className="crm-kpi-label">Waiting Call</span>
          <div className="mt-2 flex items-baseline justify-between gap-2 w-full">
            <span className="crm-kpi-value">{kpis.newLeads}</span>
            <span className="text-xs font-medium text-slate-500">
              {statusFilter === 'new' && !overdueOnly ? 'Filtered' : 'Filter'}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            if (overdueOnly) {
              setOverdueOnly(false);
              setSearchParams({});
            } else {
              setStatusFilter('all');
              setOverdueOnly(true);
              setSearchParams({ overdue: '1' });
            }
          }}
          className={`crm-kpi-card ${overdueOnly ? 'crm-kpi-card-active' : ''}`}
        >
          <span className="crm-kpi-label">Overdue (&gt;24h)</span>
          <div className="mt-2 flex items-baseline justify-between gap-2 w-full">
            <span
              className={`crm-kpi-value ${kpis.breached > 0 ? 'text-rose-600' : 'text-slate-900'}`}
            >
              {kpis.breached}
            </span>
            <span className="text-xs font-medium text-slate-500">
              {overdueOnly ? 'Filtered' : 'Filter'}
            </span>
          </div>
        </button>

        <Link to="/clients" className="crm-kpi-card group">
          <span className="crm-kpi-label">Onboarded</span>
          <div className="mt-2 flex items-baseline justify-between gap-2 w-full">
            <span className="crm-kpi-value">{kpis.converted}</span>
            <span className="inline-flex items-center gap-0.5 text-xs font-medium tabular-nums text-emerald-700 group-hover:text-blue-600">
              {kpis.conversionRate}% <ArrowUpRight aria-hidden="true" weight="bold" size={12} />
            </span>
          </div>
        </Link>
      </div>

      {/* Toolbar & Table Card */}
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
                aria-label="Search leads"
                placeholder="Search name, company, or city..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="crm-input w-full pl-8 pr-8"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="Clear search"
                >
                  <X weight="bold" className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | LeadStatus)}
              aria-label="Filter by status"
              className="crm-select"
            >
              <option value="all">All Statuses</option>
              <option value="new">New</option>
              <option value="contacted">Spoken To</option>
              <option value="qualified">Interested</option>
              <option value="converted">Onboarded</option>
              <option value="disqualified">Not Interested</option>
            </select>

            <select
              value={interestFilter}
              onChange={(e) => setInterestFilter(e.target.value as 'all' | LeadInterest)}
              aria-label="Filter by service"
              className="crm-select"
            >
              <option value="all">All Services</option>
              {LEAD_INTERESTS.map((int) => (
                <option key={int} value={int}>
                  {int}
                </option>
              ))}
            </select>

            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value as 'all' | LeadSource)}
              aria-label="Filter by source"
              className="crm-select"
            >
              <option value="all">All Sources</option>
              {Object.entries(LEAD_SOURCE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>

            {hasActiveFilters && (
              <button type="button" onClick={clearFilters} className="crm-btn-ghost">
                Reset
              </button>
            )}
          </div>

          {/* Single Primary CTA + Overflow Menu for Secondary Actions */}
          <div className="flex items-center gap-2 shrink-0">
            <div ref={actionsMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setShowActionsMenu((prev) => !prev)}
                aria-label="More lead actions"
                aria-expanded={showActionsMenu}
                aria-haspopup="menu"
                className="crm-btn-secondary px-2.5"
              >
                <DotsThree aria-hidden="true" weight="bold" size={18} />
                <span className="hidden sm:inline">More</span>
              </button>

              {showActionsMenu && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-48 rounded-xl border border-slate-200 bg-white p-1 shadow-lg z-30"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowActionsMenu(false);
                      setIsImportOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <UploadSimple aria-hidden="true" size={14} className="text-slate-400" />
                    <span>Import from Excel</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowActionsMenu(false);
                      setIsWebhookOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Globe aria-hidden="true" size={14} className="text-slate-400" />
                    <span>Add Website Inquiry</span>
                  </button>

                  {profile?.role === UserRole.ADMIN && (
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
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setIsCreateOpen(true)}
              className="crm-btn-primary"
            >
              <Plus aria-hidden="true" weight="bold" className="h-3.5 w-3.5" />
              <span>Add Lead</span>
            </button>
          </div>
        </div>

        {/* Table Content */}
        {loading ? (
          <div className="p-4 space-y-2.5">
            <div className="h-10 crm-skeleton" />
            <div className="h-10 crm-skeleton" />
            <div className="h-10 crm-skeleton" />
            <div className="h-10 crm-skeleton" />
          </div>
        ) : filteredLeads.length === 0 ? (
          <div className="crm-empty">
            <h3 className="text-sm font-semibold text-slate-900">No leads found</h3>
            <p className="mt-1 max-w-xs text-xs text-slate-500">
              {hasActiveFilters
                ? 'No leads match your current filters.'
                : 'Add a lead to start tracking customer inquiries.'}
            </p>
            {hasActiveFilters ? (
              <button type="button" onClick={clearFilters} className="crm-btn-secondary mt-3">
                Clear filters
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setIsCreateOpen(true)}
                className="crm-btn-primary mt-3"
              >
                <Plus aria-hidden="true" weight="bold" size={13} />
                <span>Add Lead</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Lead &amp; Company</th>
                  <th>Contact</th>
                  <th>Services</th>
                  <th>Status</th>
                  <th>Owner</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredLeads.map((lead) => {
                  const breached = is24hSlaBreached(lead);
                  const statusMeta = getStatusBadgeMeta(lead.status, breached);
                  const owner = profileMap.get(lead.owner_id);
                  const ownerName = owner?.full_name || 'Unassigned';
                  const ownerFirstName = (owner?.full_name || 'Team').split(' ')[0];
                  const isHiddenContact = Boolean(
                    lead.is_contact_hidden ||
                      (profile?.role !== UserRole.ADMIN &&
                        lead.owner_id &&
                        lead.owner_id !== user?.id)
                  );
                  const canManageLead =
                    profile?.role === UserRole.ADMIN ||
                    !lead.owner_id ||
                    lead.owner_id === user?.id;
                  const cleanPhone = (lead.phone || '').replace(/[^0-9]/g, '');

                  return (
                    <tr key={lead.id}>
                      <td>
                        <div className="font-semibold text-slate-900">{lead.name}</div>
                        <div className="mt-0.5 truncate max-w-[230px] text-xs text-slate-500">
                          {lead.company_name}
                          {lead.city ? ` · ${lead.city}` : ''}
                        </div>
                      </td>

                      <td>
                        {isHiddenContact ? (
                          <span className="crm-badge crm-badge-neutral">
                            <LockKey aria-hidden="true" weight="fill" className="h-3 w-3 text-slate-400" />
                            <span>Private ({ownerFirstName})</span>
                          </span>
                        ) : (
                          <div className="space-y-0.5">
                            {lead.phone && (
                              <div className="flex items-center gap-1.5">
                                <a
                                  href={`tel:${lead.phone}`}
                                  className="font-mono font-medium tabular-nums text-slate-800 hover:text-blue-600"
                                >
                                  {lead.phone}
                                </a>
                                <a
                                  href={`https://wa.me/${cleanPhone}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  aria-label={`Chat with ${lead.name} on WhatsApp`}
                                  className="text-emerald-600 hover:text-emerald-700"
                                >
                                  <WhatsappLogo aria-hidden="true" weight="fill" className="h-3.5 w-3.5" />
                                </a>
                              </div>
                            )}
                            {lead.email && (
                              <a
                                href={`mailto:${lead.email}`}
                                className="block truncate max-w-[180px] text-[11px] text-slate-500 hover:text-blue-600"
                              >
                                {lead.email}
                              </a>
                            )}
                          </div>
                        )}
                      </td>

                      <td>
                        <div className="flex flex-wrap items-center gap-1">
                          {lead.interests.slice(0, 2).map((int) => (
                            <span key={int} className="crm-badge crm-badge-neutral">
                              {int}
                            </span>
                          ))}
                          {lead.interests.length > 2 && (
                            <span className="crm-badge crm-badge-neutral">
                              +{lead.interests.length - 2}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {LEAD_SOURCE_LABELS[lead.source] || lead.source}
                        </div>
                      </td>

                      <td>
                        <span className={`crm-badge ${statusMeta.className}`}>
                          {statusMeta.label}
                        </span>
                        <div className="mt-0.5 text-[11px] tabular-nums text-slate-400">
                          {new Date(lead.created_at).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                          })}
                        </div>
                      </td>

                      <td className="font-medium text-slate-700 whitespace-nowrap">
                        {ownerName}
                      </td>

                      <td className="text-right">
                        {lead.status !== 'converted' ? (
                          canManageLead ? (
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <select
                                value={lead.status}
                                onChange={(e) =>
                                  handleUpdateStatus(lead.id, e.target.value as LeadStatus)
                                }
                                aria-label={`Status for ${lead.name}`}
                                className="crm-select h-7 px-2 text-[11px]"
                              >
                                <option value="new">New</option>
                                <option value="contacted">Spoken To</option>
                                <option value="qualified">Interested</option>
                                <option value="disqualified">Not Interested</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => handleOpenConvert(lead)}
                                className="crm-btn-secondary h-7 px-2.5 text-[11px] font-semibold text-blue-600 hover:text-blue-700"
                              >
                                Convert
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400 whitespace-nowrap">
                              {ownerFirstName}
                            </span>
                          )
                        ) : (
                          <span className="inline-flex items-center justify-end gap-1 text-xs font-medium text-emerald-700">
                            <CheckCircle aria-hidden="true" weight="fill" className="h-3.5 w-3.5" />
                            <span>Client</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Convert Lead Modal */}
      {leadToConvert && (
        <div className="crm-modal-backdrop" onClick={() => !converting && setLeadToConvert(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="convert-lead-title"
            className="crm-modal max-w-md"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="crm-modal-header">
              <div>
                <h3 id="convert-lead-title" className="text-sm font-semibold text-slate-900">
                  Convert Lead to Client
                </h3>
                <p className="text-xs text-slate-500">
                  {leadToConvert.name} · {leadToConvert.company_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLeadToConvert(null)}
                disabled={converting}
                aria-label="Close modal"
                className="crm-icon-btn"
              >
                <X weight="bold" className="h-4 w-4" />
              </button>
            </div>

            <div className="crm-modal-body space-y-3.5">
              <div>
                <label htmlFor="convert-deal-title" className="crm-label">Deal Title</label>
                <input
                  id="convert-deal-title"
                  type="text"
                  value={convertDealTitle}
                  onChange={(e) => setConvertDealTitle(e.target.value)}
                  className="crm-input w-full"
                />
              </div>

              <div>
                <label htmlFor="convert-deal-val" className="crm-label">Estimated Value (NPR)</label>
                <input
                  id="convert-deal-val"
                  type="number"
                  step="5000"
                  value={convertDealValue}
                  onChange={(e) => setConvertDealValue(Number(e.target.value))}
                  className="crm-input w-full font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="crm-modal-footer">
              <button
                type="button"
                onClick={() => setLeadToConvert(null)}
                disabled={converting}
                className="crm-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecuteConvert}
                disabled={converting}
                className="crm-btn-primary"
              >
                {converting && (
                  <CircleNotch aria-hidden="true" weight="bold" className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>{converting ? 'Converting...' : 'Convert Lead'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <CreateLeadModal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        onCreated={loadData}
      />

      <ImportLeadsModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onImported={loadData}
      />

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
