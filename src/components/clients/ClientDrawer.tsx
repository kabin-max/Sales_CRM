import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { X, Phone, EnvelopeSimple, Plus, LockKey } from '@phosphor-icons/react';
import { Client, Deal, Activity, Profile, LEAD_SOURCE_LABELS } from '../../types/crm';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { formatCurrency, formatKathmanduDateTime } from '../../lib/formatters';
import { canViewDepartmentRecords } from '../../lib/rbac';
import { LogActivityModal } from '../activities/LogActivityModal';
import { CreateDealModal } from '../deals/CreateDealModal';

interface ClientDrawerProps {
  client: Client | null;
  onClose: () => void;
  onClientUpdated: () => void;
}

export const ClientDrawer: React.FC<ClientDrawerProps> = ({
  client,
  onClose,
  onClientUpdated,
}) => {
  const { user, profile } = useAuth();
  const [deals, setDeals] = useState<Deal[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [owner, setOwner] = useState<Profile | null>(null);

  const [isLogActivityOpen, setIsLogActivityOpen] = useState(false);
  const [isCreateDealOpen, setIsCreateDealOpen] = useState(false);

  useEffect(() => {
    if (client) {
      crmStore.getDeals({ clientId: client.id }).then(setDeals);
      crmStore.getActivities({ clientId: client.id }).then(setActivities);
      crmStore.getProfiles().then((profiles) => {
        const found = profiles.find((p) => p.id === (client.ownerId || client.owner_id));
        setOwner(found || null);
      });
    }
  }, [client]);

  useEffect(() => {
    if (!client || isLogActivityOpen || isCreateDealOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [client, isLogActivityOpen, isCreateDealOpen, onClose]);

  if (!client) return null;

  const ownerId = client.ownerId || client.owner_id;
  const ownerName = owner?.fullName || owner?.full_name || 'Assigned';
  const canManageDepartment = canViewDepartmentRecords(profile, 'sales');
  const isHiddenContact = Boolean(
    client.is_contact_hidden ||
      (!canManageDepartment && ownerId && ownerId !== user?.id)
  );

  return (
    <div
      className="fixed inset-0 z-50 overflow-hidden bg-slate-900/45"
      onClick={onClose}
    >
      <div className="absolute inset-y-0 right-0 flex max-w-full pl-10">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="client-drawer-title"
          className="w-screen max-w-xl border-l border-slate-200 bg-white shadow-2xl flex flex-col"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div className="min-w-0">
              <h2 id="client-drawer-title" className="text-base font-semibold text-slate-900 truncate">
                {client.name || client.contact_name}
              </h2>
              <div className="mt-0.5 text-xs text-slate-500 truncate">
                {(client.company || client.company_name) ? `${client.company || client.company_name} · ` : ''}
                Owner: <span className="font-medium text-slate-700">{ownerName}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close client details"
              className="crm-icon-btn"
            >
              <X weight="bold" size={16} />
            </button>
          </div>

          {/* Contact & Actions Bar */}
          <div className="border-b border-slate-100 bg-slate-50/50 px-5 py-3 flex flex-wrap items-center justify-between gap-2.5">
            {isHiddenContact ? (
              <div className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600">
                <LockKey aria-hidden="true" weight="fill" size={13} className="text-slate-400 shrink-0" />
                <span>Contact private to <strong>{ownerName}</strong></span>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3.5 text-xs">
                {client.phone && (
                  <a
                    href={`tel:${client.phone}`}
                    className="inline-flex items-center gap-1.5 font-mono font-medium tabular-nums text-blue-600 hover:underline"
                  >
                    <Phone aria-hidden="true" weight="bold" size={13} />
                    <span>{client.phone}</span>
                  </a>
                )}
                {client.email && (
                  <a
                    href={`mailto:${client.email}`}
                    className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 truncate max-w-52"
                  >
                    <EnvelopeSimple aria-hidden="true" weight="bold" size={13} />
                    <span className="truncate">{client.email}</span>
                  </a>
                )}
              </div>
            )}

            {!isHiddenContact && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsLogActivityOpen(true)}
                  className="crm-btn-secondary h-8"
                >
                  Log Activity
                </button>
                <button
                  type="button"
                  onClick={() => setIsCreateDealOpen(true)}
                  className="crm-btn-primary h-8"
                >
                  <Plus aria-hidden="true" weight="bold" size={13} />
                  <span>Add Deal</span>
                </button>
              </div>
            )}
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {/* Account Profile */}
            <div className="crm-card p-4 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Account Details
              </h3>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-[11px] text-slate-500 block">Source</span>
                  <span className="font-medium text-slate-900">
                    {LEAD_SOURCE_LABELS[client.source] || client.leadSource || client.source || 'Direct'}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">City</span>
                  <span className="font-medium text-slate-900">
                    {client.city || client.address || 'Kathmandu'}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Last Contacted</span>
                  <span className="font-medium tabular-nums text-slate-900">
                    {client.lastContactedAt || client.last_contacted_at
                      ? new Date((client.lastContactedAt || client.last_contacted_at)!).toLocaleDateString()
                      : 'Never'}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Created</span>
                  <span className="font-medium tabular-nums text-slate-900">
                    {new Date(client.createdAt || client.created_at).toLocaleDateString()}
                  </span>
                </div>
              </div>

              {((client.services && client.services.length > 0) ||
                (client.tags && client.tags.length > 0)) && (
                <div className="flex flex-wrap gap-1">
                  {(client.services && client.services.length > 0
                    ? client.services
                    : client.tags
                  ).map((service) => (
                    <span key={service} className="crm-badge crm-badge-neutral">
                      {service}
                    </span>
                  ))}
                </div>
              )}

              {client.source_lead_id && (
                <div className="pt-1">
                  <Link
                    to={`/leads/pipeline/${client.source_lead_id}`}
                    className="crm-badge crm-badge-blue hover:opacity-85"
                  >
                    Source Lead: {client.source_lead_id}
                  </Link>
                </div>
              )}

              {client.notes && (
                <div className="pt-2.5 border-t border-slate-100 text-xs text-slate-600 leading-relaxed">
                  <span className="text-[11px] font-medium text-slate-500 block mb-0.5">Notes</span>
                  {client.notes}
                </div>
              )}
            </div>

            {/* Linked Deals */}
            <div className="crm-card overflow-hidden">
              <div className="crm-section-header">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Deals ({deals.length})
                </h3>
              </div>

              {deals.length === 0 ? (
                <div className="p-5 text-center text-xs text-slate-500">
                  No deals linked to this client yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {deals.map((deal) => (
                    <div
                      key={deal.id}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{deal.title}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500 capitalize">
                          {deal.stage.replace('_', ' ')}
                        </div>
                      </div>
                      <div className="font-mono font-semibold tabular-nums text-slate-900 shrink-0">
                        {formatCurrency(deal.value || deal.deal_value || 0, deal.currency)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Activity Timeline */}
            <div className="crm-card overflow-hidden">
              <div className="crm-section-header">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Activity ({activities.length})
                </h3>
              </div>

              {activities.length === 0 ? (
                <div className="p-5 text-center text-xs text-slate-500">
                  No calls or interactions logged yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {activities.map((act) => (
                    <div key={act.id} className="px-4 py-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-900 flex items-center gap-1.5 min-w-0">
                          <span className="crm-badge crm-badge-neutral uppercase text-[10px]">
                            {act.type}
                          </span>
                          <span className="truncate">{act.title}</span>
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                          {new Date(act.activityDate || act.occurred_at || act.created_at).toLocaleDateString()}
                        </span>
                      </div>
                      {act.description && (
                        <p className="mt-1 text-xs text-slate-600 leading-relaxed">{act.description}</p>
                      )}
                      {act.lead_id && (
                        <div className="mt-1 text-[11px] text-blue-600">
                          From lead {act.lead_id}
                          {act.is_task && !act.completed_at
                            ? ` · open follow-up (${formatKathmanduDateTime(act.due_at)})`
                            : ''}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <LogActivityModal
            isOpen={isLogActivityOpen}
            onClose={() => setIsLogActivityOpen(false)}
            defaultClientId={client.id}
            onLogged={() => {
              setIsLogActivityOpen(false);
              crmStore.getActivities({ clientId: client.id }).then(setActivities);
              onClientUpdated();
            }}
          />

          <CreateDealModal
            isOpen={isCreateDealOpen}
            onClose={() => setIsCreateDealOpen(false)}
            defaultClientId={client.id}
            onCreated={() => {
              setIsCreateDealOpen(false);
              crmStore.getDeals({ clientId: client.id }).then(setDeals);
              onClientUpdated();
            }}
          />
        </div>
      </div>
    </div>
  );
};
