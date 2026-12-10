import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { crmStore } from '@/lib/crmStore';
import type { AdminRecord } from '@/lib/adminList/types';
import type { Activity, Client, Lead, Profile } from '@/types/crm';
import { LEAD_SOURCE_LABELS } from '@/types/crm';
import { formatKathmanduDateTime, getFollowUpDueStatus } from '@/lib/formatters';
import { useToast } from '@/context/ToastContext';

type SalesRow = AdminRecord & { raw: Record<string, unknown> };

function ReassignSelect({
  label,
  currentOwnerId,
  onChange,
}: {
  label: string;
  currentOwnerId?: string | null;
  onChange: (ownerId: string) => Promise<void>;
}) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [saving, setSaving] = useState(false);
  const { showToast } = useToast();

  useEffect(() => {
    crmStore
      .getAdminProfiles()
      .then((rows) =>
        setProfiles(
          rows.filter(
            (profile) =>
              profile.status === 'active' &&
              (profile.department_code === 'sales' || profile.role === 'sales'),
          ),
        ),
      )
      .catch(() => setProfiles([]));
  }, []);

  return (
    <label className="block text-xs">
      <span className="mb-1 block font-semibold text-slate-600">{label}</span>
      <select
        value={currentOwnerId || ''}
        disabled={saving}
        onChange={async (event) => {
          const next = event.target.value;
          if (!next || next === currentOwnerId) return;
          try {
            setSaving(true);
            await onChange(next);
            showToast('Owner reassigned', 'success');
          } catch (error) {
            showToast(error instanceof Error ? error.message : 'Reassign failed', 'error');
          } finally {
            setSaving(false);
          }
        }}
        className="crm-select w-full"
      >
        <option value="">Select Sales owner...</option>
        {profiles.map((profile) => (
          <option key={profile.id} value={profile.id}>
            {profile.full_name || profile.email}
          </option>
        ))}
      </select>
    </label>
  );
}

export function SalesLeadDetail({ row }: { row: SalesRow }) {
  const lead = row.raw as unknown as Lead & { nextFollowUp?: Activity | null };
  const [activities, setActivities] = useState<Activity[]>([]);

  useEffect(() => {
    crmStore
      .getAdminActivities({ leadId: lead.id })
      .then(setActivities)
      .catch(() => setActivities([]));
  }, [lead.id]);

  const openFollowUps = useMemo(
    () => activities.filter((activity) => activity.is_task && !activity.completed_at),
    [activities],
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 text-xs">
        <div>
          <span className="block text-[11px] text-slate-500">Contact</span>
          <div className="font-mono">{lead.phone || '—'}</div>
          <div className="text-slate-500">{lead.email || '—'}</div>
        </div>
        <div>
          <span className="block text-[11px] text-slate-500">City / PAN</span>
          <div>{lead.city || '—'}</div>
          <div className="text-slate-500">{lead.pan || '—'}</div>
        </div>
        <div>
          <span className="block text-[11px] text-slate-500">Source</span>
          <div>{LEAD_SOURCE_LABELS[lead.source] || lead.source}</div>
        </div>
        <div>
          <span className="block text-[11px] text-slate-500">Status</span>
          <div>{lead.status}</div>
        </div>
      </div>

      <div className="flex flex-wrap gap-1">
        {(lead.interests || []).map((interest) => (
          <span key={interest} className="crm-badge crm-badge-neutral">
            {interest}
          </span>
        ))}
      </div>

      {lead.converted_client_id && (
        <Link
          to={`/admin/sales/clients?clientId=${lead.converted_client_id}`}
          className="crm-badge crm-badge-blue"
        >
          View Converted Client →
        </Link>
      )}

      <ReassignSelect
        label="Reassign Lead Owner"
        currentOwnerId={lead.owner_id}
        onChange={async (ownerId) => {
          await crmStore.reassignLeadOwner(lead.id, ownerId);
        }}
      />

      <div className="crm-card overflow-hidden">
        <div className="crm-section-header">
          <span className="text-xs font-semibold text-slate-800">
            Follow-ups ({openFollowUps.length} open)
          </span>
        </div>
        {activities.length === 0 ? (
          <div className="p-4 text-xs text-slate-500">No follow-ups scheduled for this lead.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {activities.map((activity) => (
              <div key={activity.id} className="px-4 py-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-slate-900">{activity.summary}</span>
                  <span className="crm-badge crm-badge-neutral">
                    {getFollowUpDueStatus(activity)}
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  {activity.type} · {formatKathmanduDateTime(activity.due_at)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function SalesClientDetail({ row }: { row: SalesRow }) {
  const client = row.raw as unknown as Client;
  const [deals, setDeals] = useState<Awaited<ReturnType<typeof crmStore.getAdminDeals>>>([]);

  useEffect(() => {
    crmStore
      .getAdminDeals()
      .then((rows) => setDeals(rows.filter((deal) => deal.client_id === client.id)))
      .catch(() => setDeals([]));
  }, [client.id]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 text-xs">
        <div>
          <span className="block text-[11px] text-slate-500">Contact</span>
          <div className="font-mono">{client.phone || '—'}</div>
          <div className="text-slate-500">{client.email || '—'}</div>
        </div>
        <div>
          <span className="block text-[11px] text-slate-500">City</span>
          <div>{client.city || client.address || '—'}</div>
        </div>
        <div>
          <span className="block text-[11px] text-slate-500">Source</span>
          <div>{LEAD_SOURCE_LABELS[client.source] || client.source}</div>
        </div>
        <div>
          <span className="block text-[11px] text-slate-500">Source Lead</span>
          <div>{client.source_lead_id || '—'}</div>
        </div>
      </div>

      <div className="flex flex-wrap gap-1">
        {(client.services || client.tags || []).map((service) => (
          <span key={service} className="crm-badge crm-badge-neutral">
            {service}
          </span>
        ))}
      </div>

      {client.source_lead_id && (
        <Link to={`/leads/pipeline/${client.source_lead_id}`} className="crm-badge crm-badge-blue">
          Open Source Lead →
        </Link>
      )}

      <ReassignSelect
        label="Reassign Client Owner"
        currentOwnerId={client.owner_id}
        onChange={async (ownerId) => {
          await crmStore.reassignClientOwner(client.id, ownerId);
        }}
      />

      <div className="crm-card overflow-hidden">
        <div className="crm-section-header">
          <span className="text-xs font-semibold text-slate-800">Deals ({deals.length})</span>
        </div>
        {deals.length === 0 ? (
          <div className="p-4 text-xs text-slate-500">No deals linked to this client.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {deals.map((deal) => (
              <div key={deal.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                <div>
                  <div className="font-semibold text-slate-900">{deal.title}</div>
                  <div className="capitalize text-slate-500">{deal.stage}</div>
                </div>
                <span className="font-mono font-semibold">
                  NPR {Math.round(deal.deal_value_npr || deal.deal_value || 0).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
