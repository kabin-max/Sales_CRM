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
      (row) => {
        const r = row.raw as { service_description?: string; bill_number?: string; origin?: string };
        const tag = r.origin === 'crm' ? r.bill_number : 'Digo CMS, read-only';
        return [tag, r.service_description].filter(Boolean).join(': ');
      }),
    textColumn('total', 'Total',
      (row) => {
        const r = row.raw as { total?: number; currency?: string };
        return r.currency === 'USD' ? `USD ${Number(r.total || 0).toFixed(2)}` : formatMoney(r.total);
      },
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
  searchPlaceholder: 'Search partner, service, bill number…',
  // CRM bills (dedicated CRM project) plus earlier Digo CMS bills, which are read-only here.
  loadRows: async () => {
    const [{ cmsService }, { createBillingClient }, map] = await Promise.all([
      import('@/lib/cmsService'),
      import('@/lib/partnerBilling/client'),
      buildOwnerMap(),
    ]);
    const partners = await cmsService.listPartnerProfiles();
    const names = new Map(partners.map((p) => [p.id, p.company_name]));
    const rows: AdminRecord[] = [];
    let crmBills: Awaited<ReturnType<ReturnType<typeof createBillingClient>['list']>> = [];
    try {
      crmBills = await createBillingClient(null).list();
    } catch {
      // Billing API unavailable: still list the CMS bills.
    }
    for (const bill of crmBills) {
      const company = names.get(bill.partner_id) || bill.partner_snapshot.company_name;
      rows.push({
        id: bill.id,
        raw: { ...bill, company_name: company, origin: 'crm' },
        ...ownerFields(map.get(bill.partner_id)),
        status: bill.payment_status,
        source: bill.billing_type,
        date: bill.created_at,
        searchText: [company, bill.bill_number, bill.service_description, bill.payment_status].join(' '),
      });
    }
    for (const partner of partners) {
      for (const bill of partner.partner_billing || []) {
        rows.push({
          id: bill.id,
          raw: { ...bill, company_name: partner.company_name, origin: 'cms' },
          ...ownerFields(map.get(partner.id)),
          status: bill.payment_status,
          source: bill.billing_type,
          date: bill.created_at,
          searchText: [partner.company_name, bill.service_description, bill.payment_status, 'digo cms'].join(' '),
        });
      }
    }
    return rows;
  },
  // Only CRM bills can change status; Digo CMS bills are read-only. No partner is emailed.
  actions: [
    {
      id: 'mark-paid',
      label: 'Mark Paid',
      successMessage: 'Bill marked paid',
      isVisible: (row) => (row.raw as { origin?: string }).origin === 'crm' && row.status !== 'paid',
      run: async (row) => {
        const { createBillingClient } = await import('@/lib/partnerBilling/client');
        const bill = row.raw as { version?: number };
        await createBillingClient(null).setStatus(row.id, 'paid', Number(bill.version));
      },
    },
    {
      id: 'mark-pending',
      label: 'Mark Pending',
      successMessage: 'Bill marked pending',
      isVisible: (row) => (row.raw as { origin?: string }).origin === 'crm' && row.status !== 'pending',
      run: async (row) => {
        const { createBillingClient } = await import('@/lib/partnerBilling/client');
        const bill = row.raw as { version?: number };
        await createBillingClient(null).setStatus(row.id, 'pending', Number(bill.version));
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