import type { AdminRecord } from './types';
import { dateColumn, ownerColumn, personColumn, statusColumn, textColumn } from './columnBuilders';
import { createModuleConfig, buildOwnerMap } from './moduleFactory';
import { ownerFields } from './records';
import { formatMoney } from './helpers';

export const financeBillingConfig = createModuleConfig({
  id: 'finance-billing',
  title: 'All Partner Bills',
  description: 'All partner bills with payment status and totals.',
  route: '/admin/finance/billing',
  label: 'partner bills',
  columns: [
    personColumn('partner', 'Partner',
      (row) => (row.raw as { company_name?: string }).company_name || '—',
      (row) => (row.raw as { service_description?: string }).service_description),
    textColumn('total', 'Total',
      (row) => formatMoney((row.raw as { total?: number }).total),
      (row) => (row.raw as { total?: number }).total),
    ownerColumn(),
    statusColumn('Payment'),
    dateColumn(),
  ],
  statusOptions: [
    { value: 'all', label: 'All statuses' },
    { value: 'pending', label: 'Pending' },
    { value: 'paid', label: 'Paid' },
    { value: 'overdue', label: 'Overdue' },
  ],
  sourceOptions: [
    { value: 'all', label: 'All types' },
    { value: 'monthly', label: 'Monthly' },
    { value: 'annual', label: 'Annual' },
    { value: 'one_time', label: 'One Time' },
  ],
  searchPlaceholder: 'Search partner, service, invoice…',
  loadRows: async () => {
    const [{ cmsService }, map] = await Promise.all([
      import('@/lib/cmsService'),
      buildOwnerMap(),
    ]);
    const partners = await cmsService.listPartnerProfiles();
    const rows: AdminRecord[] = [];
    for (const partner of partners) {
      for (const bill of partner.partner_billing || []) {
        rows.push({
          id: bill.id,
          raw: { ...bill, company_name: partner.company_name },
          ...ownerFields(map.get(partner.id)),
          status: bill.payment_status,
          source: bill.billing_type,
          date: bill.created_at,
          searchText: [partner.company_name, bill.service_description, bill.payment_status].join(' '),
        });
      }
    }
    return rows;
  },
  actions: [
    {
      id: 'mark-paid',
      label: 'Mark Paid',
      isVisible: (row) => row.status !== 'paid',
      run: async (row) => {
        const { cmsService } = await import('@/lib/cmsService');
        const bill = row.raw as { partner_id?: string };
        if (!bill.partner_id) throw new Error('Partner id is missing for this bill.');
        await cmsService.updatePartnerBillStatus(bill.partner_id, row.id, 'paid');
      },
    },
    {
      id: 'mark-pending',
      label: 'Mark Pending',
      isVisible: (row) => row.status !== 'pending',
      run: async (row) => {
        const { cmsService } = await import('@/lib/cmsService');
        const bill = row.raw as { partner_id?: string };
        if (!bill.partner_id) throw new Error('Partner id is missing for this bill.');
        await cmsService.updatePartnerBillStatus(bill.partner_id, row.id, 'pending');
      },
    },
  ],
});

export const financeAccountsHandoffsConfig = createModuleConfig({
  id: 'finance-accounts-handoffs',
  title: 'Accounts Handoffs',
  description: 'All CRM accounts delivery handoffs.',
  route: '/admin/finance/accounts-handoffs',
  label: 'accounts handoffs',
  columns: [
    personColumn('handoff', 'Handoff',
      (row) => (row.raw as { title?: string }).title || '—',
      (row) => {
        const handoff = row.raw as { company_name?: string; invoice_number?: string };
        return handoff.company_name || handoff.invoice_number;
      }),
    textColumn('amount', 'Amount',
      (row) => formatMoney((row.raw as { invoice_amount_npr?: number }).invoice_amount_npr),
      (row) => (row.raw as { invoice_amount_npr?: number }).invoice_amount_npr),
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
  searchPlaceholder: 'Search handoff, client, invoice…',
  loadRows: async () => {
    const [{ crmStore }, map] = await Promise.all([
      import('@/lib/crmStore'),
      buildOwnerMap(),
    ]);
    const handoffs = await crmStore.getAdminHandoffTasks({ department: 'accounts' });
    return handoffs.map((handoff) => ({
      id: handoff.id,
      raw: handoff,
      ...ownerFields(map.get(handoff.assigned_to || '')),
      status: handoff.status,
      source: handoff.payment_status || handoff.task_type,
      date: handoff.due_date || handoff.created_at,
      searchText: [
        handoff.title,
        handoff.client_name,
        handoff.company_name,
        handoff.invoice_number,
      ].join(' '),
    }));
  },
});