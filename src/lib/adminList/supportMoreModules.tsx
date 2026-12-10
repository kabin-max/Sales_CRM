import type { AdminRecord } from './types';
import { dateColumn, ownerColumn, personColumn, statusColumn } from './columnBuilders';
import { createModuleConfig, ownerOptionsFor, buildOwnerMap } from './moduleFactory';
import { ownerFields } from './records';

export const supportConsultationsConfig = createModuleConfig({
  id: 'support-consultations',
  title: 'Consultations & Product Queries',
  description: 'All consultations and product queries across the support team.',
  route: '/admin/support/consultations',
  label: 'consultations',
  columns: [
    personColumn('request', 'Request',
      (row) => (row.raw as { full_name?: string }).full_name || '—',
      (row) => {
        const item = row.raw as { subject?: string; selected_plan?: string; email?: string };
        return item.subject || item.selected_plan || item.email;
      }),
    personColumn('kind', 'Type',
      (row) => (row.raw as { selected_plan?: string }).selected_plan ? 'Product Query' : 'Consultation'),
    ownerColumn(),
    statusColumn(),
    dateColumn(),
  ],
  statusOptions: [
    { value: 'all', label: 'All statuses' },
    { value: 'new', label: 'New' },
    { value: 'contacted', label: 'Contacted' },
    { value: 'scheduled', label: 'Scheduled' },
    { value: 'completed', label: 'Completed' },
    { value: 'answered', label: 'Answered' },
    { value: 'closed', label: 'Closed' },
    { value: 'canceled', label: 'Canceled' },
  ],
  sourceOptions: [
    { value: 'all', label: 'All types' },
    { value: 'consultation', label: 'Consultation' },
    { value: 'product_query', label: 'Product Query' },
  ],
  searchPlaceholder: 'Search name, email, subject, plan…',
  loadOwnerOptions: ownerOptionsFor('support'),
  loadRows: async () => {
    const [{ cmsService }, map] = await Promise.all([
      import('@/lib/cmsService'),
      buildOwnerMap(),
    ]);
    const [consultations, productQueries] = await Promise.all([
      cmsService.listConsultations(),
      cmsService.listProductQueries(),
    ]);
    const rows: AdminRecord[] = consultations.map((item) => ({
      id: item.id,
      raw: item,
      ...ownerFields(map.get(item.assigned_to || '')),
      status: item.status,
      source: 'consultation',
      date: item.created_at,
      searchText: [item.full_name, item.email, item.subject, item.service].join(' '),
    }));
    for (const item of productQueries) {
      rows.push({
        id: item.id,
        raw: item,
        ...ownerFields(map.get(item.assigned_to || '')),
        status: item.status,
        source: 'product_query',
        date: item.created_at,
        searchText: [item.full_name, item.email, item.selected_plan, item.description].join(' '),
      });
    }
    return rows;
  },
});

export const supportOpsHandoffsConfig = createModuleConfig({
  id: 'support-ops-handoffs',
  title: 'Operations Handoffs',
  description: 'All operations handoffs across the support and delivery teams.',
  route: '/admin/support/ops-handoffs',
  label: 'operations handoffs',
  columns: [
    personColumn('handoff', 'Handoff',
      (row) => (row.raw as { title?: string }).title || '—',
      (row) => (row.raw as { company_name?: string }).company_name),
    ownerColumn(),
    statusColumn(),
    dateColumn(),
  ],
  statusOptions: [
    { value: 'all', label: 'All statuses' },
    { value: 'pending', label: 'Pending' },
    { value: 'in_progress', label: 'In Progress' },
    { value: 'completed', label: 'Completed' },
    { value: 'blocked', label: 'Blocked' },
  ],
  searchPlaceholder: 'Search handoff, client, deal…',
  loadRows: async () => {
    const [{ crmStore }, map] = await Promise.all([
      import('@/lib/crmStore'),
      buildOwnerMap(),
    ]);
    const handoffs = await crmStore.getAdminHandoffTasks({ department: 'ops' });
    return handoffs.map((handoff) => ({
      id: handoff.id,
      raw: handoff,
      ...ownerFields(map.get(handoff.assigned_to || '')),
      status: handoff.status,
      source: handoff.task_type,
      date: handoff.due_date || handoff.created_at,
      searchText: [handoff.title, handoff.client_name, handoff.company_name, handoff.deal_title].join(' '),
    }));
  },
});