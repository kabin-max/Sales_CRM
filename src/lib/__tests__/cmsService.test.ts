import { beforeEach, describe, expect, it } from 'vitest';
import { cmsService } from '../cmsService';
import { seedCmsTestState } from './testFixtures';
import { generatePartnerInvoicePdf } from '../invoicePdfGenerator';
import { getVisibleNavItems, resolvePermissions } from '../rbac';

// The local CMS store now resolves the signed-in user for writes that take no
// actor (ticket status, takeover, reply), so sign in a Support Team Lead.
function signInSupportLead(): void {
  const lead = {
    id: 'usr-sup-1',
    email: 'support@digo.com.np',
    full_name: 'Support Lead',
    role: 'support',
    department_code: 'support',
    org_role: 'team_lead',
    status: 'active',
  };
  window.localStorage.setItem('digo_sales_crm_db_v5', JSON.stringify({ profiles: [lead] }));
  window.localStorage.setItem('digo_sales_crm_active_user_v1', lead.id);
}

describe('CMS Service, RBAC & Invoice PDF Parity', () => {
  beforeEach(() => {
    seedCmsTestState();
  });

  it('keeps Admin navigation focused on management and department dashboards', () => {
    const adminPerms = resolvePermissions({ role: 'admin', status: 'active' });
    const defaultIds = getVisibleNavItems(adminPerms).map((i) => i.id);
    const expandedIds = getVisibleNavItems(adminPerms, { includeAdminSubItems: true }).map(
      (i) => i.id
    );

    expect(defaultIds).not.toContain('mkt-blogs');
    expect(expandedIds).not.toContain('mkt-blogs');
    expect(expandedIds).not.toContain('fin-aws');
    expect(expandedIds).not.toContain('sup-tickets');
    expect(expandedIds).toContain('admin-sales-dashboard');
    expect(expandedIds).toContain('admin-marketing-dashboard');
    expect(expandedIds).toContain('admin-employees');
  });

  it('enforces blog.publish RBAC gate: blocks marketing direct publish while allowing awaiting_approval and admin publish', async () => {
    const marketingActor = { role: 'marketing' as const, status: 'active' as const };
    const adminActor = { role: 'admin' as const, status: 'active' as const };

    const draftPayload = {
      title: 'Zero-Downtime EKS Migration',
      slug: 'zero-downtime-eks-migration',
      content: '<p>Run blue/green clusters with Weighted Route 53 records.</p>',
      category: 'Cloud Architecture',
      status: 'published' as const,
      featured_image_url: '',
      meta_title: 'Zero-Downtime EKS Migration',
      meta_description: 'Step-by-step EKS cluster upgrade playbook.',
      author_name: 'Sita Sharma',
      show_on_solution: true,
      show_on_academy: false,
    };

    await expect(cmsService.saveBlog(draftPayload, marketingActor)).rejects.toThrow(
      /PERMISSION_DENIED/
    );

    const submitted = await cmsService.saveBlog(
      { ...draftPayload, status: 'awaiting_approval' },
      marketingActor
    );
    expect(submitted.status).toBe('awaiting_approval');

    const published = await cmsService.saveBlog(
      { ...draftPayload, id: submitted.id, status: 'published' },
      adminActor
    );
    expect(published.status).toBe('published');
  });

  it('isolates inquiries by role: support manages all while sales sees only assigned inquiries', async () => {
    // A profile without org_role is an employee; managing every inquiry is the Team Lead's job.
    const supportActor = { id: 'usr-sup-1', role: 'support' as const, org_role: 'team_lead' as const, status: 'active' as const };
    const allInquiries = await cmsService.listInquiries(supportActor);
    expect(allInquiries.length).toBeGreaterThanOrEqual(2);

    const assignedTarget = allInquiries[0];
    await cmsService.updateInquiry(assignedTarget.id, {
      assigned_to: 'usr-sales-rep-9',
      assigned_name: 'Ramesh Thapa',
      status: 'in_progress',
    }, supportActor);

    const salesRepActor = { id: 'usr-sales-rep-9', role: 'sales' as const, status: 'active' as const };
    const salesVisible = await cmsService.listInquiries(salesRepActor);
    expect(salesVisible.length).toBe(1);
    expect(salesVisible[0].id).toBe(assignedTarget.id);

    const otherSalesActor = { id: 'usr-sales-other', role: 'sales' as const, status: 'active' as const };
    const otherVisible = await cmsService.listInquiries(otherSalesActor);
    expect(otherVisible).toEqual([]);
  });

  it('handles support ticket AI takeover, reply workflow, and escalated badge count', async () => {
    signInSupportLead();
    const initialEscalated = await cmsService.getEscalatedTicketCount();
    const tickets = await cmsService.listSupportTickets();
    const escalatedTicket = tickets.find((t) => t.status === 'escalated') ?? tickets[0];
    expect(escalatedTicket).toBeDefined();

    const takeover = await cmsService.takeOverSupportTicketFromAi(
      escalatedTicket,
      'support@digo.com.np'
    );
    expect(takeover.updates.handler_mode).toBe('human');
    expect(takeover.updates.status).toBe('in_progress');
    expect(takeover.systemMessage?.sender_type).toBe('system');

    if (escalatedTicket.status === 'escalated') {
      const updatedEscalatedCount = await cmsService.getEscalatedTicketCount();
      expect(updatedEscalatedCount).toBe(initialEscalated - 1);
    }

    const detailAfterTakeover = await cmsService.getSupportTicketDetail(escalatedTicket.id);
    const replyRes = await cmsService.sendSupportReply({
      ticket: detailAfterTakeover.ticket,
      message: 'We have verified the consolidated payer account limits.',
      actorId: 'usr-sup-1',
      actorEmail: 'support@digo.com.np',
    });
    expect(replyRes.message.sender_type).toBe('admin');
    expect(replyRes.updates.status).toBe('waiting_for_partner');
  });

  it('generates a valid PDF binary starting with %PDF- for partner billing invoices', async () => {
    const { blob, bytes } = await generatePartnerInvoicePdf(
      {
        company_name: 'Himalayan Cloud Systems',
        email: 'billing@himalayancloud.com.np',
      },
      {
        service_description: 'AWS Usage (Nov 2026) - Consolidated Account',
        billing_type: 'monthly',
        quantity: 1,
        unit_price: 1000,
        subtotal: 1000,
        discount: 50,
        discount_type: 'percentage',
        discount_rate: 5,
        vat_amount: 123.5,
        total: 1073.5,
        billing_due_date: '2026-12-20',
        payment_status: 'pending',
      }
    );

    expect(blob.size).toBeGreaterThan(500);
    expect(bytes.length).toBeGreaterThan(500);
    const header = String.fromCharCode(...bytes.slice(0, 5));
    expect(header).toBe('%PDF-');
  });
});
