import type { AdminRecord } from './types';
import { dateColumn, ownerColumn, personColumn, statusColumn, textColumn } from './columnBuilders';
import { createModuleConfig, ownerOptionsFor, buildOwnerMap } from './moduleFactory';
import { ownerFields } from './records';

export const supportTicketsConfig = createModuleConfig({
  id: 'support-tickets',
  title: 'All Support Tickets',
  description: 'All support tickets, including escalated ones, with assignee and priority.',
  route: '/admin/support/tickets',
  label: 'tickets',
  columns: [
    personColumn('ticket', 'Ticket',
      (row) => {
        const ticket = row.raw as { ticket_number?: string; subject?: string };
        return `${ticket.ticket_number || ''} · ${ticket.subject || ''}`;
      },
      (row) => (row.raw as { partner_profiles?: { company_name?: string } }).partner_profiles?.company_name),
    textColumn('priority', 'Priority',
      (row) => (row.raw as { priority?: string }).priority || '—',
      (row) => (row.raw as { priority?: string }).priority),
    ownerColumn(),
    statusColumn(),
    dateColumn(),
  ],
  statusOptions: [
    { value: 'all', label: 'All statuses' },
    { value: 'open', label: 'Open' },
    { value: 'ai_responded', label: 'AI Responded' },
    { value: 'escalated', label: 'Escalated' },
    { value: 'in_progress', label: 'In Progress' },
    { value: 'waiting_for_partner', label: 'Waiting Partner' },
    { value: 'resolved', label: 'Resolved' },
    { value: 'closed', label: 'Closed' },
  ],
  sourceOptions: [
    { value: 'all', label: 'All categories' },
    { value: 'billing_and_invoice', label: 'Billing & Invoice' },
    { value: 'aws_technical', label: 'AWS Technical' },
    { value: 'account_and_kyc', label: 'Account & KYC' },
    { value: 'credits_and_discounts', label: 'Credits & Discounts' },
    { value: 'agreement', label: 'Partner Agreement' },
    { value: 'general', label: 'General' },
  ],
  searchPlaceholder: 'Search ticket, subject, partner…',
  loadOwnerOptions: ownerOptionsFor('support'),
  loadRows: async () => {
    const [{ cmsService }, map] = await Promise.all([
      import('@/lib/cmsService'),
      buildOwnerMap(),
    ]);
    const tickets = await cmsService.listSupportTickets();
    return tickets.map((ticket) => ({
      id: ticket.id,
      raw: ticket,
      ...ownerFields(map.get(ticket.assigned_to || '')),
      status: ticket.status,
      source: ticket.category,
      date: ticket.created_at,
      searchText: [
        ticket.ticket_number,
        ticket.subject,
        ticket.partner_profiles?.company_name,
        ticket.partner_profiles?.email,
        ticket.assigned_name,
      ].join(' '),
    }));
  },
});

export const supportInquiriesConfig = createModuleConfig({
  id: 'support-inquiries',
  title: 'All Inquiries',
  description: 'All website and product inquiries, with assignee and status.',
  route: '/admin/support/inquiries',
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
    return inquiries.map((inquiry) => ({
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