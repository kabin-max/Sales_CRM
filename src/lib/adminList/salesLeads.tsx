import { Link } from 'react-router-dom';
import type { AdminRecord } from './types';
import { dateColumn, ownerColumn, personColumn, statusColumn, textColumn } from './columnBuilders';
import { createModuleConfig, ownerOptionsFor, buildOwnerMap } from './moduleFactory';
import { ownerFields } from './records';
import { ADMIN_SALES_LINKS, loadAdminSalesSnapshot } from './adminSalesQueries';
import { LEAD_SOURCE_LABELS, LEAD_STATUS_LABELS } from '@/types/crm';
import { formatKathmanduDateTime } from '@/lib/formatters';
import { getFollowUpDueStatus } from '@/lib/formatters';

const FOLLOW_UP_TYPE_LABELS: Record<string, string> = {
  call: 'Phone Call',
  meeting: 'Meeting',
  email: 'Email',
  note: 'Note / WhatsApp',
  follow_up: 'Scheduled Follow-up',
};

export const salesLeadsConfig = createModuleConfig({
  id: 'sales-leads',
  title: 'All Sales Leads',
  description: 'Every lead created by the Sales team, with owner, status, source, and filters.',
  route: '/admin/sales/leads',
  label: 'leads',
  columns: [
    personColumn('lead', 'Lead & Company',
      (row) => (row.raw as { name?: string }).name || '—',
      (row) => {
        const lead = row.raw as { company_name?: string; city?: string };
        return [lead.company_name, lead.city].filter(Boolean).join(' · ');
      }),
    textColumn('contact', 'Contact',
      (row) => {
        const lead = row.raw as { phone?: string; email?: string };
        return (
          <div className="space-y-0.5">
            <div className="font-mono text-xs text-slate-800">{lead.phone || '—'}</div>
            <div className="truncate text-[11px] text-slate-500">{lead.email || '—'}</div>
          </div>
        );
      },
      (row) => (row.raw as { phone?: string }).phone),
    textColumn('services', 'Services & Source',
      (row) => {
        const lead = row.raw as { interests?: string[]; source?: string };
        return (
          <div>
            <div className="flex flex-wrap gap-1">
              {(lead.interests || []).slice(0, 2).map((interest) => (
                <span key={interest} className="crm-badge crm-badge-neutral">{interest}</span>
              ))}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              {LEAD_SOURCE_LABELS[lead.source as keyof typeof LEAD_SOURCE_LABELS] || lead.source}
            </div>
          </div>
        );
      }),
    textColumn('nextFollowUp', 'Next Follow-up',
      (row) => {
        const activity = (row.raw as { nextFollowUp?: { type?: string; due_at?: string } }).nextFollowUp;
        if (!activity) return <span className="text-[11px] text-slate-400">No follow-up</span>;
        const status = getFollowUpDueStatus(activity as Parameters<typeof getFollowUpDueStatus>[0]);
        const cls =
          status === 'overdue'
            ? 'crm-badge-rose'
            : status === 'today'
              ? 'crm-badge-amber'
              : 'crm-badge-blue';
        return (
          <div className="space-y-0.5">
            <span className={`crm-badge ${cls}`}>
              {status === 'overdue' ? 'Overdue' : status === 'today' ? 'Today' : 'Upcoming'}
            </span>
            <div className="text-[11px] text-slate-500">
              {formatKathmanduDateTime(activity.due_at)} · {FOLLOW_UP_TYPE_LABELS[activity.type || ''] || activity.type}
            </div>
          </div>
        );
      }),
    ownerColumn(),
    statusColumn(),
    textColumn('clientLink', 'Client Link',
      (row) => {
        const lead = row.raw as { converted_client_id?: string | null; status?: string };
        if (lead.status !== 'converted' || !lead.converted_client_id) {
          return <span className="text-[11px] text-slate-400">—</span>;
        }
        return (
          <Link
            to={`${ADMIN_SALES_LINKS.clients}?id=${lead.converted_client_id}`}
            className="text-xs font-semibold text-blue-600 hover:underline"
          >
            View Client →
          </Link>
        );
      }),
    dateColumn(),
  ],
  statusOptions: [
    { value: 'all', label: 'All statuses' },
    { value: 'new', label: LEAD_STATUS_LABELS.new },
    { value: 'contacted', label: LEAD_STATUS_LABELS.contacted },
    { value: 'qualified', label: LEAD_STATUS_LABELS.qualified },
    { value: 'converted', label: LEAD_STATUS_LABELS.converted },
    { value: 'disqualified', label: LEAD_STATUS_LABELS.disqualified },
  ],
  sourceOptions: [
    { value: 'all', label: 'All sources' },
    ...Object.entries(LEAD_SOURCE_LABELS).map(([value, label]) => ({ value, label })),
  ],
  searchPlaceholder: 'Search lead, company, phone, city…',
  loadOwnerOptions: ownerOptionsFor('sales'),
  loadRows: async () => {
    const map = await buildOwnerMap();
    const snapshot = await loadAdminSalesSnapshot();
    const nextByLead = new Map<string, (typeof snapshot.followUps)[number]>();
    for (const activity of snapshot.followUps) {
      if (!activity.lead_id || activity.completed_at) continue;
      const existing = nextByLead.get(activity.lead_id);
      if (!existing || String(activity.due_at || '') < String(existing.due_at || '')) {
        nextByLead.set(activity.lead_id, activity);
      }
    }
    return snapshot.leads.map((lead) => ({
      id: lead.id,
      raw: { ...lead, nextFollowUp: nextByLead.get(lead.id) },
      ...ownerFields(map.get(lead.owner_id)),
      status: lead.status,
      source: lead.source,
      date: lead.created_at,
      searchText: [lead.name, lead.company_name, lead.email, lead.phone, lead.city].join(' '),
    }));
  },
});