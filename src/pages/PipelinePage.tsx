import React, { useState, useEffect, useMemo } from 'react';
import {
  DndContext,
  closestCorners,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
  useDroppable,
} from '@dnd-kit/core';
import {
  Kanban as KanbanIcon,
  Table as TableIcon,
  Plus,
  MagnifyingGlass,
  Funnel,
  CaretDown,
  Handshake,
  Clock,
  ArrowRight,
  CurrencyCircleDollar,
  BuildingOffice,
  User,
  CheckCircle,
} from '@phosphor-icons/react';
import { crmStore } from '../lib/crmStore';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import {
  Deal,
  Client,
  Profile,
  DealStage,
  CurrencyCode,
  DEAL_STAGES,
  STAGE_MAP,
  UserRole,
} from '../types/crm';
import { formatCurrency, formatDurationDays } from '../lib/formatters';
import { CreateDealModal } from '../components/deals/CreateDealModal';
import { DealDrawer } from '../components/deals/DealDrawer';
import { LostReasonModal } from '../components/deals/LostReasonModal';
import { SalesPerformanceStrip } from '../components/dashboard/SalesPerformanceStrip';

export const PipelinePage: React.FC = () => {
  const { user, profile } = useAuth();
  const { showToast } = useToast();

  const [deals, setDeals] = useState<Deal[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);

  // View state: 'kanban' | 'monday-table'
  const [viewMode, setViewMode] = useState<'kanban' | 'monday-table'>('kanban');

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedOwnerId, setSelectedOwnerId] = useState<string>('all');
  const [currencyFilter, setCurrencyFilter] = useState<'all' | CurrencyCode>('all');

  // Modals & Drawers
  const [isCreateDealOpen, setIsCreateDealOpen] = useState(false);
  const [selectedDealForDrawer, setSelectedDealForDrawer] = useState<Deal | null>(null);
  const [lostDealCandidate, setLostDealCandidate] = useState<{ id: string; title: string } | null>(
    null
  );

  const isAdmin = profile?.role === UserRole.ADMIN;

  const loadData = async () => {
    try {
      setLoading(true);
      const [allDeals, allClients, allProfiles] = await Promise.all([
        crmStore.getDeals(),
        crmStore.getClients(),
        crmStore.getProfiles(),
      ]);
      setDeals(allDeals);
      setClients(allClients);
      setProfiles(allProfiles);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load pipeline';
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

  // DnD Sensors
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 5,
      },
    })
  );

  const clientMap = useMemo(() => {
    return new Map(clients.map((c) => [c.id, c]));
  }, [clients]);

  const profileMap = useMemo(() => {
    return new Map(profiles.map((p) => [p.id, p]));
  }, [profiles]);

  // Filtered deals
  const filteredDeals = useMemo(() => {
    return deals.filter((deal) => {
      // Owner filter
      if (selectedOwnerId !== 'all' && deal.ownerId !== selectedOwnerId) {
        return false;
      }
      // Currency filter
      if (currencyFilter !== 'all' && deal.currency !== currencyFilter) {
        return false;
      }
      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const client = clientMap.get(deal.clientId || deal.client_id);
        const matchesTitle = deal.title.toLowerCase().includes(q);
        const matchesClient = (client?.name || client?.contact_name || '').toLowerCase().includes(q);
        const matchesCompany = (client?.company || client?.company_name || '').toLowerCase().includes(q);
        if (!matchesTitle && !matchesClient && !matchesCompany) {
          return false;
        }
      }
      return true;
    });
  }, [deals, selectedOwnerId, currencyFilter, searchQuery, clientMap]);

  // Aggregate Metrics
  const metrics = useMemo(() => {
    let totalNpr = 0;
    let weightedNpr = 0;
    let wonNpr = 0;
    let activeCount = 0;

    const weights: Record<DealStage, number> = {
      [DealStage.NEW]: 0.1,
      [DealStage.CONTACTED]: 0.2,
      [DealStage.DISCOVERY]: 0.4,
      [DealStage.QUOTED]: 0.6,
      [DealStage.NEGOTIATION]: 0.8,
      [DealStage.WON]: 1.0,
      [DealStage.LOST]: 0.0,
    };

    filteredDeals.forEach((d) => {
      const val = d.value !== undefined ? d.value : d.deal_value;
      const nprVal = d.currency === CurrencyCode.USD ? val * 136.5 : val;
      if (d.stage !== DealStage.LOST) {
        totalNpr += nprVal;
        weightedNpr += nprVal * (weights[d.stage] || 0.5);
        activeCount++;
      }
      if (d.stage === DealStage.WON) {
        wonNpr += nprVal;
      }
    });

    return { totalNpr, weightedNpr, wonNpr, activeCount };
  }, [filteredDeals]);

  // Drag End Handler
  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over) return;

    const dealId = String(active.id);
    const targetStage = String(over.id) as DealStage;

    const currentDeal = deals.find((d) => d.id === dealId);
    if (!currentDeal || currentDeal.stage === targetStage) return;

    // Check if moving to Lost -> prompt lost reason modal
    if (targetStage === DealStage.LOST) {
      setLostDealCandidate({ id: dealId, title: currentDeal.title });
      return;
    }

    try {
      await crmStore.updateDealStage(dealId, targetStage);
      showToast(`Deal moved to ${STAGE_MAP[targetStage]?.label || targetStage}`, 'success');
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Stage update failed';
      showToast(message, 'error');
    }
  };

  const handleConfirmLost = async (reason: string) => {
    if (!lostDealCandidate) return;
    try {
      await crmStore.updateDealStage(lostDealCandidate.id, DealStage.LOST, reason);
      showToast('Deal marked as lost with analytics reason', 'info');
      setLostDealCandidate(null);
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to mark lost';
      showToast(message, 'error');
    }
  };

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-hidden">
      {/* Top Banner: Metrics Summary */}
      <div className="border-b border-slate-200 bg-white px-6 py-4 shadow-2xs">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <p className="caption-5 text-slate-600">
            Track all ongoing sales, monthly targets, and expected earnings
          </p>

          {/* Quick Metrics */}
          <div className="flex flex-wrap items-center gap-4 sm:gap-6 sm:divide-x sm:divide-slate-100">
            <div className="text-left sm:text-right">
              <span className="caption-5 text-slate-700 uppercase tracking-wider">Total Open Deals</span>
              <div className="font-mono text-base font-bold text-slate-900">
                {formatCurrency(metrics.totalNpr, CurrencyCode.NPR)}
              </div>
            </div>
            <div className="sm:pl-6 text-left sm:text-right">
              <span className="caption-5 text-slate-700 uppercase tracking-wider">Expected Earnings</span>
              <div className="font-mono text-base font-bold text-blue-600">
                {formatCurrency(metrics.weightedNpr, CurrencyCode.NPR)}
              </div>
            </div>
            <div className="sm:pl-6 text-left sm:text-right">
              <span className="caption-5 text-slate-700 uppercase tracking-wider">Confirmed Sales (Won)</span>
              <div className="font-mono text-base font-bold text-emerald-600">
                {formatCurrency(metrics.wonNpr, CurrencyCode.NPR)}
              </div>
            </div>
          </div>
        </div>

        {/* Action & Filter Toolbar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex items-center gap-2 flex-1 max-w-md">
            {/* Search */}
            <div className="relative flex-1">
              <MagnifyingGlass weight="bold" className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search deals or clients..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-9 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>

            {/* Owner Filter */}
            <select
              value={selectedOwnerId}
              onChange={(e) => setSelectedOwnerId(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
            >
              <option value="all">All Team Members</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.fullName} {p.id === user?.id ? '(You)' : ''}
                </option>
              ))}
            </select>

            {/* Currency Filter */}
            <select
              value={currencyFilter}
              onChange={(e) => setCurrencyFilter(e.target.value as 'all' | CurrencyCode)}
              className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
            >
              <option value="all">All Currencies</option>
              <option value={CurrencyCode.NPR}>NPR (Rs.) Only</option>
              <option value={CurrencyCode.USD}>USD ($) Only</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            {/* View Mode Toggle */}
            <div className="flex items-center rounded-xl border border-slate-200 bg-slate-100 p-0.5">
              <button
                onClick={() => setViewMode('kanban')}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
                  viewMode === 'kanban'
                    ? 'bg-white text-blue-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <KanbanIcon weight="bold" size={14} />
                <span>Board View</span>
              </button>
              <button
                onClick={() => setViewMode('monday-table')}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
                  viewMode === 'monday-table'
                    ? 'bg-white text-blue-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <TableIcon weight="bold" size={14} />
                <span>List View</span>
              </button>
            </div>

            {/* Create Deal Button */}
            <button
              onClick={() => setIsCreateDealOpen(true)}
              className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 transition-colors"
            >
              <Plus weight="bold" size={14} />
              <span>New Deal</span>
            </button>
          </div>
        </div>
      </div>

      {/* Per-Salesperson Targets & Simulated Earnings */}
      <div className="px-6 pt-4 shrink-0">
        <SalesPerformanceStrip compact />
      </div>

      {/* Main Content View */}
      <div className="flex-1 overflow-x-auto overflow-y-hidden p-6">
        {loading ? (
          <div className="flex h-full items-center justify-center">
            <span className="text-xs font-medium text-slate-500">Loading pipeline board...</span>
          </div>
        ) : viewMode === 'kanban' ? (
          /* Kanban Drag-and-Drop Board */
          <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={handleDragEnd}>
            <div className="flex h-full gap-4 items-stretch pb-4">
              {DEAL_STAGES.map((stage) => {
                const stageDeals = filteredDeals.filter((d) => d.stage === stage.id);
                const stageSumNpr = stageDeals.reduce((sum, d) => {
                  const val = d.value !== undefined ? d.value : d.deal_value;
                  return sum + (d.currency === CurrencyCode.USD ? val * 136.5 : val);
                }, 0);

                return (
                  <KanbanColumn
                    key={stage.id}
                    stageId={stage.id}
                    label={stage.label}
                    colorClass={stage.color}
                    deals={stageDeals}
                    totalValueNpr={stageSumNpr}
                    clientMap={clientMap}
                    profileMap={profileMap}
                    onSelectDeal={(d) => setSelectedDealForDrawer(d)}
                  />
                );
              })}
            </div>
          </DndContext>
        ) : (
          /* Monday-style Grouped Table View */
          <div className="h-full overflow-y-auto space-y-6 pb-8">
            {DEAL_STAGES.map((stage) => {
              const stageDeals = filteredDeals.filter((d) => d.stage === stage.id);
              const stageSumNpr = stageDeals.reduce((sum, d) => {
                const val = d.value !== undefined ? d.value : d.deal_value;
                return sum + (d.currency === CurrencyCode.USD ? val * 136.5 : val);
              }, 0);

              return (
                <div key={stage.id} className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-2xs">
                  {/* Stage Group Header */}
                  <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-4 py-3">
                    <div className="flex items-center gap-3">
                      <span className={`h-3 w-3 rounded-full ${stage.color}`}></span>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">
                        {stage.label} ({stageDeals.length})
                      </h3>
                    </div>
                    <div className="font-mono text-xs font-bold text-slate-700">
                      Total: {formatCurrency(stageSumNpr, CurrencyCode.NPR)}
                    </div>
                  </div>

                  {/* Table Rows */}
                  {stageDeals.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-700">No deals in this stage.</div>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-100 bg-slate-50/40 text-[11px] font-semibold uppercase text-slate-700">
                        <tr>
                          <th className="px-4 py-2.5">Deal Opportunity</th>
                          <th className="px-4 py-2.5">Client & Company</th>
                          <th className="px-4 py-2.5">Value</th>
                          <th className="px-4 py-2.5">Owner</th>
                          <th className="px-4 py-2.5">Time in Stage</th>
                          <th className="px-4 py-2.5">Expected Close</th>
                          <th className="px-4 py-2.5 text-right">Quick Move</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {stageDeals.map((deal) => {
                          const client = clientMap.get(deal.clientId || deal.client_id);
                          const owner = profileMap.get(deal.ownerId || deal.owner_id);

                          return (
                            <tr
                              key={deal.id}
                              onClick={() => setSelectedDealForDrawer(deal)}
                              className="hover:bg-blue-50/40 cursor-pointer transition-colors"
                            >
                              <td className="px-4 py-3 font-semibold text-slate-900">
                                {deal.title}
                              </td>
                              <td className="px-4 py-3 text-slate-600">
                                <span className="font-medium text-slate-800">{client?.name || client?.contact_name || '--'}</span>
                                {(client?.company || client?.company_name) && <span className="text-slate-700"> ({client?.company || client?.company_name})</span>}
                              </td>
                              <td className="px-4 py-3 font-mono font-bold text-slate-900">
                                {formatCurrency(deal.value !== undefined ? deal.value : deal.deal_value, deal.currency)}
                              </td>
                              <td className="px-4 py-3 text-slate-600">
                                <span className="inline-flex items-center gap-1.5">
                                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-800 text-[10px] text-white">
                                    {(owner?.fullName || owner?.full_name || 'U').slice(0, 1)}
                                  </span>
                                  <span>{owner?.fullName || owner?.full_name || 'Assigned'}</span>
                                </span>
                              </td>
                              <td className="px-4 py-3 font-mono text-slate-500">
                                {formatDurationDays(deal.stageEnteredAt || deal.created_at)}
                              </td>
                              <td className="px-4 py-3 text-slate-500">
                                {deal.expectedCloseDate || deal.expected_close_date
                                  ? new Date(deal.expectedCloseDate || deal.expected_close_date || '').toLocaleDateString()
                                  : '--'}
                              </td>
                              <td
                                className="px-4 py-3 text-right"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <select
                                  value={deal.stage}
                                  onChange={async (e) => {
                                    const next = e.target.value as DealStage;
                                    if (next === DealStage.LOST) {
                                      setLostDealCandidate({ id: deal.id, title: deal.title });
                                    } else {
                                      await crmStore.updateDealStage(deal.id, next);
                                      showToast('Deal updated', 'success');
                                      loadData();
                                    }
                                  }}
                                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 focus:border-blue-500 focus:outline-none"
                                >
                                  {DEAL_STAGES.map((s) => (
                                    <option key={s.id} value={s.id}>
                                      {s.label}
                                    </option>
                                  ))}
                                </select>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modals & Drawers */}
      <CreateDealModal
        isOpen={isCreateDealOpen}
        onClose={() => setIsCreateDealOpen(false)}
        onCreated={() => {
          setIsCreateDealOpen(false);
          loadData();
        }}
      />

      <DealDrawer
        deal={selectedDealForDrawer}
        onClose={() => setSelectedDealForDrawer(null)}
        onDealUpdated={() => {
          loadData();
          if (selectedDealForDrawer) {
            crmStore.getDealById(selectedDealForDrawer.id).then(setSelectedDealForDrawer);
          }
        }}
      />

      <LostReasonModal
        isOpen={!!lostDealCandidate}
        dealTitle={lostDealCandidate?.title || ''}
        onClose={() => setLostDealCandidate(null)}
        onConfirm={handleConfirmLost}
      />
    </div>
  );
};

// Kanban Column Component
interface KanbanColumnProps {
  stageId: DealStage;
  label: string;
  colorClass: string;
  deals: Deal[];
  totalValueNpr: number;
  clientMap: Map<string, Client>;
  profileMap: Map<string, Profile>;
  onSelectDeal: (deal: Deal) => void;
}

const KanbanColumn: React.FC<KanbanColumnProps> = ({
  stageId,
  label,
  colorClass,
  deals,
  totalValueNpr,
  clientMap,
  profileMap,
  onSelectDeal,
}) => {
  const { setNodeRef, isOver } = useDroppable({
    id: stageId,
  });

  return (
    <div
      ref={setNodeRef}
      className={`flex h-full w-80 shrink-0 flex-col rounded-2xl border transition-colors ${
        isOver
          ? 'border-blue-500 bg-blue-50/30'
          : 'border-slate-200/90 bg-slate-100/60'
      }`}
    >
      {/* Column Header */}
      <div className="flex items-center justify-between border-b border-slate-200/70 p-3.5 bg-white/70 rounded-t-2xl">
        <div className="flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${colorClass}`}></span>
          <span className="text-xs font-bold uppercase tracking-wider text-slate-800">
            {label}
          </span>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
            {deals.length}
          </span>
        </div>
        <div className="font-mono text-xs font-bold text-slate-600">
          {formatCurrency(totalValueNpr, CurrencyCode.NPR)}
        </div>
      </div>

      {/* Cards Scrollable Area */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {deals.map((deal) => {
          const client = clientMap.get(deal.clientId || deal.client_id);
          const owner = profileMap.get(deal.ownerId || deal.owner_id);

          return (
            <div
              key={deal.id}
              onClick={() => onSelectDeal(deal)}
              className="group relative cursor-pointer rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs hover:border-blue-400 hover:shadow-xs transition-all active:scale-[0.99]"
            >
              <div className="text-xs font-bold text-slate-900 group-hover:text-blue-600 transition-colors line-clamp-2">
                {deal.title}
              </div>

              <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500 truncate">
                <span className="font-medium text-slate-700">{client?.name || client?.contact_name || 'Client'}</span>
                {(client?.company || client?.company_name) && <span>• {client?.company || client?.company_name}</span>}
              </div>

              {(deal.next_step || deal.nextStep) && (
                <div className="mt-2 flex items-center gap-1.5 rounded-md bg-amber-50/90 px-2 py-1 text-[11px] font-medium text-amber-900 border border-amber-200/60">
                  <Clock weight="bold" className="h-3 w-3 shrink-0 text-amber-600" />
                  <span className="truncate flex-1">
                    {deal.next_step || deal.nextStep}
                  </span>
                  {(deal.next_step_date || deal.nextStepDate) && (
                    <span className="font-mono text-[10px] text-amber-700 shrink-0 font-semibold">
                      {new Date(deal.next_step_date || deal.nextStepDate || '').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                    </span>
                  )}
                </div>
              )}

              <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5">
                <span className="font-mono text-xs font-bold text-slate-900">
                  {formatCurrency(deal.value !== undefined ? deal.value : deal.deal_value, deal.currency)}
                </span>

                <div className="flex items-center gap-2">
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-mono text-slate-600" title="Days in current stage">
                    {formatDurationDays(deal.stageEnteredAt || deal.created_at)}
                  </span>
                  <div
                    className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-800 text-[10px] font-semibold text-white"
                    title={owner?.fullName || owner?.full_name || 'Assigned Rep'}
                  >
                    {(owner?.fullName || owner?.full_name || 'U').slice(0, 1)}
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {deals.length === 0 && (
          <div className="flex flex-1 min-h-[140px] items-center justify-center rounded-xl border border-dashed border-slate-300/80 bg-slate-50/50 text-xs font-medium text-slate-400">
            Drop deal here
          </div>
        )}
      </div>
    </div>
  );
};
