import type { AdminRecord } from './types';
import { dateColumn, ownerColumn, personColumn, statusColumn, textColumn } from './columnBuilders';
import { createModuleConfig, ownerOptionsFor, buildOwnerMap } from './moduleFactory';
import { ownerFields } from './records';
import { crmStore } from '@/lib/crmStore';

export const salesPartnersConfig = createModuleConfig({
  id: 'sales-partners',
  title: 'Partners & Bills',
  description: 'All onboarded partner profiles and their associated partner bills.',
  route: '/admin/sales/partners',
  label: 'partners',
  columns: [
    personColumn('partner', 'Partner',
      (row) => (row.raw as { company_name?: string }).company_name || '—',
      (row) => (row.raw as { email?: string }).email),
    textColumn('bills', 'Bills',
      (row) => (row.raw as { partner_billing?: unknown[] }).partner_billing?.length ?? 0,
      (row) => (row.raw as { partner_billing?: unknown[] }).partner_billing?.length ?? 0),
    statusColumn(),
    dateColumn(),
  ],
  statusOptions: [
    { value: 'all', label: 'All statuses' },
    { value: 'incomplete', label: 'Incomplete' },
    { value: 'in_progress', label: 'In Progress' },
    { value: 'submitted', label: 'Submitted' },
    { value: 'approved', label: 'Approved' },
  ],
  searchPlaceholder: 'Search partner, email…',
  loadRows: async () => {
    const { cmsService } = await import('@/lib/cmsService');
    const partners = await cmsService.listPartnerProfiles();
    return partners.map((partner) => ({
      id: partner.id,
      raw: partner,
      ownerId: null,
      ownerName: 'Partner',
      ownerEmail: partner.email || '',
      ownerDepartment: 'Sales',
      status: partner.onboarding_status,
      source: 'partner',
      date: partner.created_at,
      searchText: [partner.company_name, partner.email].join(' '),
    }));
  },
});

export const salesInquiriesConfig = createModuleConfig({
  id: 'sales-inquiries',
  title: 'Sales Inquiries',
  description: 'Website and product inquiries assigned to Sales team members, with assignee and status.',
  route: '/admin/sales/inquiries',
  label: 'inquiries',
  columns: [
    personColumn('inquiry', 'Inquiry',
      (row) => (row.raw as { name?: string }).name || '—',
      (row) => {
        const inquiry = row.raw as { subject?: string; company?: string; email?: string };
        return inquiry.subject || inquiry.company || inquiry.email;
      }),
    ownerColumn(),
    statusColumn(),
    dateColumn(),
  ],
  statusOptions: [
    { value: 'all', label: 'All statuses' },
    { value: 'new', label: 'New' },
    { value: 'assigned', label: 'Assigned' },
    { value: 'in_progress', label: 'In Progress' },
    { value: 'resolved', label: 'Resolved' },
  ],
  searchPlaceholder: 'Search name, email, subject, message…',
  loadRows: async () => {
    const [{ cmsService }, map] = await Promise.all([
      import('@/lib/cmsService'),
      buildOwnerMap(),
    ]);
    const inquiries = await cmsService.listInquiries();
    return inquiries
      .filter((inquiry) => {
        const owner = map.get(inquiry.assigned_to || '');
        return owner?.department_code === 'sales' || owner?.role === 'sales' || !inquiry.assigned_to;
      })
      .map((inquiry) => ({
        id: inquiry.id,
        raw: inquiry,
        ...ownerFields(map.get(inquiry.assigned_to || '')),
        status: inquiry.status,
        source: 'website',
        date: inquiry.created_at,
        searchText: [inquiry.name, inquiry.email, inquiry.subject, inquiry.message].join(' '),
      }));
  },
});