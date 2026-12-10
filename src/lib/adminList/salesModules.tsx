import React from 'react';
import type { AdminRecord } from './types';
import { dateColumn, ownerColumn, personColumn, statusColumn, textColumn } from './columnBuilders';
import { createModuleConfig, ownerOptionsFor, buildOwnerMap } from './moduleFactory';
import { ownerFields } from './records';
import { crmStore } from '@/lib/crmStore';
import { formatMoney } from './helpers';
import { loadAdminSalesSnapshot, ADMIN_SALES_LINKS } from './adminSalesQueries';
import { LEAD_SOURCE_LABELS } from '@/types/crm';
import { formatKathmanduDateTime, getFollowUpDueStatus } from '@/lib/formatters';

const FOLLOW_UP_TYPE_LABELS: Record<string, string> = {
  call: 'Phone Call',
  meeting: 'Meeting',
  email: 'Email',
  note: 'Note / WhatsApp',
  follow_up: 'Scheduled Follow-up',
};

export const salesClientsConfig = createModuleConfig({
  id: 'sales-clients',
  title: 'All Sales Clients',
  description: 'All client records across the Sales team, including owner, city, services and source lead.',
  route: '/admin/sales/clients',
  label: 'clients',
  columns: [
    personColumn('client', 'Client & Company',
      (row) => (row.raw as { contact_name?: string }).contact_name || '—',
      (row) => {
        const client = row.raw as { company_name?: string; email?: string };
        return client.company_name || client.email;
      }),
    textColumn('contact', 'Contact',
      (row) => {
        const client = row.raw as { phone?: string; email?: string };
        return (
          <div className="space-y-0.5">
            <div className="font-mono text-xs text-slate-800">{client.phone || '—'}</div>
            <div className="truncate text-[11px] text-slate-500">{client.email || '—'}</div>
          </div>
        );
      }),
    textColumn('cityServices', 'City & Services',
      (row) => {
        const client = row.raw as { city?: string; address?: string; services?: string[]; tags?: string[] };
        const services = client.services && client.services.length > 0 ? client.services : client.tags || [];
        return (
          <div>
            <div className="text-xs text-slate-700">{client.city || client.address || '—'}</div>
            <div className="mt-0.5 flex flex-wrap gap-1">
              {services.slice(0, 3).map((service) => (
                <span key={service} className="crm-badge crm-badge-neutral">{service}</span>
              ))}
            </div>
          </div>
        );
      }),
    textColumn('sourceLead', 'Source & Source Lead',
      (row) => {
        const client = row.raw as { source?: string; source_lead_id?: string | null };
        return (
          <div>
            <span className="crm-badge crm-badge-neutral">
              {LEAD_SOURCE_LABELS[client.source as keyof typeof LEAD_SOURCE_LABELS] || client.source || 'Direct'}
            </span>
            {client.source_lead_id && (
              <a
                href={`/leads/pipeline/${client.source_lead_id}`}
                className="mt-0.5 block text-[11px] font-medium text-blue-600 hover:underline"
              >
                Source Lead →
              </a>
            )}
          </div>
        );
      }),
    ownerColumn(),
    statusColumn(),
    dateColumn(),
  ],
  sourceOptions: [
    { value: 'all', label: 'All sources' },
    ...Object.entries(LEAD_SOURCE_LABELS).map(([value, label]) => ({ value, label })),
  ],
  searchPlaceholder: 'Search client, company, phone, email…',
  loadOwnerOptions: ownerOptionsFor('sales'),
  loadRows: async () => {
    const map = await buildOwnerMap();
    const snapshot = await loadAdminSalesSnapshot();
    return snapshot.clients.map((client) => ({
      id: client.id,
      raw: client,
      ...ownerFields(map.get(client.owner_id)),
      status: client.is_deleted ? 'deleted' : 'active',
      source: client.source,
      date: client.created_at,
      searchText: [
        client.contact_name,
        client.company_name,
        client.email,
        client.phone,
        client.city,
        (client.services || []).join(' '),
      ].join(' '),
    }));
  },
});

export const salesFollowUpsConfig = createModuleConfig({
  id: 'sales-follow-ups',
  title: 'All Sales Follow-ups',
  description: 'Every follow-up task across the Sales team with assignee, due status, and owner.',
  route: '/admin/sales/follow-ups',
  label: 'follow-ups',
  columns: [
    personColumn('task', 'Follow-up & Note',
      (row) => (row.raw as { summary?: string }).summary || '—',
      (row) => {
        const activity = row.raw as { notes?: string; outcome?: string };
        return activity.notes || activity.outcome || undefined;
      }),
    textColumn('target', 'Target (Lead / Client)',
      (row) => {
        const activity = row.raw as { lead_id?: string; client_id?: string };
        if (activity.lead_id) {
          return <span className="crm-badge crm-badge-amber">Lead · {activity.lead_id}</span>;
        }
        return <span className="crm-badge crm-badge-neutral">Client · {activity.client_id || '—'}</span>;
      }),
    textColumn('type', 'Type',
      (row) => {
        const type = (row.raw as { type?: string }).type || '';
        return FOLLOW_UP_TYPE_LABELS[type] || type;
      }),
    ownerColumn(),
    statusColumn(),
    textColumn('due', 'Due Date & Time',
      (row) => {
        const activity = row.raw as { due_at?: string };
        return formatKathmanduDateTime(activity.due_at);
      },
      (row) => (row.raw as { due_at?: string }).due_at),
  ],
  statusOptions: [
    { value: 'all', label: 'All statuses' },
    { value: 'overdue', label: 'Overdue' },
    { value: 'today', label: 'Due Today' },
    { value: 'upcoming', label: 'Upcoming' },
    { value: 'completed', label: 'Completed' },
  ],
  sourceOptions: [
    { value: 'all', label: 'All types' },
    { value: 'call', label: 'Phone Call' },
    { value: 'meeting', label: 'Meeting' },
    { value: 'email', label: 'Email' },
    { value: 'follow_up', label: 'Scheduled Follow-up' },
    { value: 'note', label: 'Note / WhatsApp' },
  ],
  searchPlaceholder: 'Search follow-up, note, type…',
  loadOwnerOptions: ownerOptionsFor('sales'),
  loadRows: async () => {
    const map = await buildOwnerMap();
    const snapshot = await loadAdminSalesSnapshot();
    return snapshot.followUps.map((activity) => ({
      id: activity.id,
      raw: activity,
      ...ownerFields(map.get(activity.user_id)),
      status: getFollowUpDueStatus(activity),
      source: activity.type,
      date: activity.due_at || activity.occurred_at || activity.created_at,
      searchText: [activity.summary, activity.notes, activity.outcome, activity.type].join(' '),
    }));
  },
});

export const salesDealsConfig = createModuleConfig({
  id: 'sales-deals',
  title: 'All Sales Deals',
  description: 'All deals with value, stage, expected close date, and owner across the Sales team.',
  route: '/admin/sales/deals',
  label: 'deals',
  columns: [
    personColumn('deal', 'Deal',
      (row) => (row.raw as { title?: string }).title || '—',
      (row) => (row.raw as { business_line?: string }).business_line),
    textColumn('value', 'Value',
      (row) => {
        const deal = row.raw as { deal_value_npr?: number; deal_value?: number };
        return formatMoney(deal.deal_value_npr ?? deal.deal_value ?? 0);
      },
      (row) => {
        const deal = row.raw as { deal_value_npr?: number; deal_value?: number };
        return deal.deal_value_npr ?? deal.deal_value ?? 0;
      }),
    ownerColumn(),
    statusColumn('Stage'),
    dateColumn(),
  ],
  statusOptions: [
    { value: 'all', label: 'All stages' },
    { value: 'new', label: 'New' },
    { value: 'contacted', label: 'Contacted' },
    { value: 'discovery', label: 'Discovery' },
    { value: 'quoted', label: 'Quoted' },
    { value: 'negotiation', label: 'Negotiation' },
    { value: 'won', label: 'Won' },
    { value: 'lost', label: 'Lost' },
  ],
  sourceOptions: [
    { value: 'all', label: 'All business lines' },
    { value: 'Digo Solution', label: 'Digo Solution' },
    { value: 'Digo Academy', label: 'Digo Academy' },
    { value: 'HulakZen', label: 'HulakZen' },
  ],
  searchPlaceholder: 'Search deal, business line, stage…',
  loadOwnerOptions: ownerOptionsFor('sales'),
  sortValue: (row, key) => {
    if (key === 'value') {
      const deal = row.raw as { deal_value_npr?: number; deal_value?: number };
      return Number(deal.deal_value_npr ?? deal.deal_value ?? 0);
    }
    if (key === 'owner') return row.ownerName;
    if (key === 'status') return row.status;
    if (key === 'date') return row.date;
    return row.searchText;
  },
  loadRows: async () => {
    const map = await buildOwnerMap();
    const deals = await crmStore.getAdminDeals();
    return deals.map((deal) => ({
      id: deal.id,
      raw: deal,
      ...ownerFields(map.get(deal.owner_id)),
      status: deal.stage,
      source: deal.business_line || '',
      date: deal.created_at,
      searchText: [deal.title, deal.business_line, deal.stage].join(' '),
    }));
  },
});