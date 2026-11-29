import React, { useState, useEffect } from 'react';
import {
  X,
  Users,
  Phone,
  EnvelopeSimple,
  Buildings,
  MapPin,
  CalendarBlank,
  Handshake,
  PhoneCall,
  Plus,
  Clock,
  CheckCircle,
  LockKey,
} from '@phosphor-icons/react';
import { Client, Deal, Activity, Profile, UserRole } from '../../types/crm';
import { crmStore } from '../../lib/crmStore';
import { useAuth } from '../../context/AuthContext';
import { formatCurrency, formatDurationDays } from '../../lib/formatters';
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
        const found = profiles.find((p) => p.id === client.ownerId);
        setOwner(found || null);
      });
    }
  }, [client]);

  if (!client) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-slate-900/40 backdrop-blur-2xs animate-in fade-in duration-150">
      <div className="absolute inset-y-0 right-0 flex max-w-full pl-10">
        <div className="w-screen max-w-xl border-l border-slate-200 bg-white shadow-2xl flex flex-col">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50/70">
            <div className="flex items-center gap-3 truncate">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                <Users weight="bold" size={24} />
              </div>
              <div className="truncate">
                <h2 className="text-base font-bold text-slate-900 truncate">{client.name}</h2>
                <div className="text-xs text-slate-600 truncate">
                  {client.company ? `${client.company} • ` : ''}
                  Owner: <span className="font-semibold text-slate-800">{owner?.fullName || owner?.full_name || 'Assigned'}</span>
                </div>
              </div>
            </div>
            <button
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200 hover:text-slate-600 transition-colors"
            >
              <X weight="bold" size={18} />
            </button>
          </div>

          {/* Quick Contact & Action Bar */}
          {(() => {
            const ownerId = client.ownerId || client.owner_id;
            const isHiddenContact = Boolean(
              client.is_contact_hidden ||
                (profile?.role !== UserRole.ADMIN && ownerId && ownerId !== user?.id)
            );

            return (
              <div className="border-b border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-2">
                {isHiddenContact ? (
                  <div className="flex items-center gap-1.5 rounded-lg border border-amber-200/80 bg-amber-50/80 px-3 py-1.5 text-xs font-medium text-amber-900">
                    <LockKey weight="fill" size={14} className="text-amber-600 shrink-0" />
                    <span>
                      Phone number and email are private to{' '}
                      <strong>{owner?.fullName || owner?.full_name || 'the onboarding sales person'}</strong>
                    </span>
                  </div>
                ) : (
                  <div className="flex items-center gap-4 text-xs">
                    <a
                      href={`tel:${client.phone}`}
                      className="flex items-center gap-1.5 font-mono font-medium text-blue-600 hover:underline"
                    >
                      <Phone weight="bold" size={14} />
                      <span>{client.phone}</span>
                    </a>
                    {client.email && (
                      <a
                        href={`mailto:${client.email}`}
                        className="flex items-center gap-1.5 text-slate-600 hover:text-slate-900 truncate max-w-48"
                      >
                        <EnvelopeSimple weight="bold" size={14} />
                        <span className="truncate">{client.email}</span>
                      </a>
                    )}
                  </div>
                )}

                {!isHiddenContact && (
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setIsLogActivityOpen(true)}
                      className="flex items-center gap-1 rounded-xl bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
                    >
                      <PhoneCall weight="bold" size={12} />
                      <span>Log Call</span>
                    </button>
                    <button
                      onClick={() => setIsCreateDealOpen(true)}
                      className="flex items-center gap-1 rounded-xl bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors"
                    >
                      <Plus weight="bold" size={12} />
                      <span>Add Deal</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Scrollable 360 View */}
          <div className="flex-1 overflow-y-auto p-6 space-y-6">
            {/* Account Details Card */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/50 p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">Account Profile</h4>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-slate-700 block text-[11px]">Lead Source</span>
                  <span className="font-semibold text-slate-900">{client.leadSource || 'Organic'}</span>
                </div>
                <div>
                  <span className="text-slate-700 block text-[11px]">City / Location</span>
                  <span className="font-semibold text-slate-900">{client.address || 'Kathmandu, Nepal'}</span>
                </div>
                <div>
                  <span className="text-slate-700 block text-[11px]">Last Contacted</span>
                  <span className="font-semibold text-slate-900">
                    {client.lastContactedAt ? new Date(client.lastContactedAt).toLocaleDateString() : 'Never'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-700 block text-[11px]">Account Created</span>
                  <span className="font-semibold text-slate-900">
                    {new Date(client.createdAt || client.created_at).toLocaleDateString()}
                  </span>
                </div>
              </div>

              {client.notes && (
                <div className="pt-2 border-t border-slate-200/60 text-xs text-slate-700 leading-relaxed">
                  <span className="font-semibold text-slate-900 block mb-1">Internal Notes:</span>
                  {client.notes}
                </div>
              )}
            </div>

            {/* Linked Opportunities (Deals) */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <Handshake weight="bold" className="text-blue-600" />
                  <span>Linked Deals ({deals.length})</span>
                </h4>
              </div>

              <div className="space-y-2">
                {deals.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-700">
                    No active deals associated with this client.
                  </div>
                ) : (
                  deals.map((deal) => (
                    <div
                      key={deal.id}
                      className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-3 shadow-2xs hover:border-slate-300 transition-all"
                    >
                      <div>
                        <div className="text-xs font-bold text-slate-900">{deal.title}</div>
                        <div className="text-[11px] text-slate-700 capitalize mt-0.5">
                          Stage: {deal.stage.replace('_', ' ')}
                        </div>
                      </div>
                      <div className="font-mono text-xs font-bold text-slate-900">
                        {formatCurrency(deal.value || deal.deal_value || 0, deal.currency)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Activity History Timeline */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-3 flex items-center gap-1.5">
                <Clock weight="bold" className="text-purple-600" />
                <span>Interaction Timeline ({activities.length})</span>
              </h4>

              <div className="space-y-2.5">
                {activities.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-700">
                    No calls or interactions recorded yet. Click "Log Call" above to record client engagement.
                  </div>
                ) : (
                  activities.map((act) => (
                    <div
                      key={act.id}
                      className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs"
                    >
                      <div className="flex items-center justify-between text-xs mb-1">
                        <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-600">
                            {act.type}
                          </span>
                          {act.title}
                        </span>
                        <span className="text-[11px] font-mono text-slate-700">
                          {new Date(act.activityDate || act.occurred_at || act.created_at).toLocaleDateString()}
                        </span>
                      </div>
                      {act.description && (
                        <p className="text-xs text-slate-600 mt-1 leading-relaxed">{act.description}</p>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Child Modals */}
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
