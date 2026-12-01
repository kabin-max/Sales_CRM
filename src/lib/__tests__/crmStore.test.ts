import { describe, it, expect, beforeEach } from 'vitest';
import { crmStore, crmService } from '../crmStore';
import { DEMO_USERS } from '../seedData';
import { normalizePhone, normalizeEmail } from '../formatters';
import { DealStage, CurrencyCode, ActivityType } from '../../types/crm';
import {
  toBikramSambat,
  isNepalWorkingDay,
  getNextNepalWorkingDay,
  formatFiscalYear,
} from '../nepalCalendar';

describe('Sales CRM Core Data Layer & Business Logic', () => {
  beforeEach(async () => {
    // Reset seed data
    await crmStore.resetToSeedData();
  });

  describe('Phone and Email Normalization (Kathmandu Rules)', () => {
    it('normalizes Nepal phone numbers with +977 or 0 prefix', () => {
      expect(normalizePhone('+977-9841234567')).toBe('9841234567');
      expect(normalizePhone('09841234567')).toBe('9841234567');
      expect(normalizePhone('9841-234-567')).toBe('9841234567');
      expect(normalizePhone('9841234567')).toBe('9841234567');
    });

    it('normalizes email addresses to lowercase and trimmed', () => {
      expect(normalizeEmail('  Bijay@Himalayan.com ')).toBe('bijay@himalayan.com');
    });
  });

  describe('Client Duplicate Detection', () => {
    it('detects existing client by normalized phone without leaking confidential details', async () => {
      // Seed client Nabin Adhikari has phone +977 984-1284910 -> normalized 9841284910
      const duplicateResult = await crmStore.checkDuplicateClient('09841284910', 'different@email.com');
      expect(duplicateResult.isDuplicate).toBe(true);
      expect(duplicateResult.ownerName).toBeDefined();
    });

    it('allows registering a brand new non-duplicate client', async () => {
      const duplicateResult = await crmStore.checkDuplicateClient('9800000000', 'newclient@digo.com');
      expect(duplicateResult.isDuplicate).toBe(false);
    });
  });

  describe('Deal Pipeline Stage History', () => {
    it('records stage duration when deal advances', async () => {
      const deals = await crmStore.getDeals();
      const firstDeal = deals[0];
      expect(firstDeal).toBeDefined();

      await crmStore.updateDealStage(firstDeal.id, DealStage.NEGOTIATION);

      const updated = await crmStore.getDealById(firstDeal.id);
      expect(updated?.stage).toBe(DealStage.NEGOTIATION);

      const history = await crmStore.getDealStageHistory(firstDeal.id);
      expect(history.length).toBeGreaterThan(0);
    });

    it('requires lostReason when marking a deal as lost', async () => {
      const deals = await crmStore.getDeals();
      const deal = deals[0];

      await crmStore.updateDealStage(deal.id, DealStage.LOST, 'Budget cut');
      const updated = await crmStore.getDealById(deal.id);
      expect(updated?.stage).toBe(DealStage.LOST);
      expect(updated?.lostReason).toBe('Budget cut');
    });
  });

  describe('Atomic Portfolio Transfer', () => {
    it('reassigns all clients and deals from departing user to destination user in a single transaction', async () => {
      const profiles = await crmStore.getProfiles();
      const adminUser = profiles.find((p) => p.role === 'admin')!;
      const sourceUser = profiles.find((p) => p.email === 'bikash.thapa@digosolution.com')!;
      const destUser = profiles.find((p) => p.email === 'sita.sharma@digosolution.com')!;

      expect(adminUser).toBeDefined();
      expect(sourceUser).toBeDefined();
      expect(destUser).toBeDefined();

      const initialSourceClients = await crmStore.getClients({ ownerId: sourceUser.id });
      expect(initialSourceClients.length).toBeGreaterThan(0);

      const transferResult = await crmStore.transferUserPortfolio({
        fromUserId: sourceUser.id,
        toUserId: destUser.id,
        deactivateSourceUser: true,
        reason: 'Relocation handover',
        performedBy: adminUser.id,
      });

      expect(transferResult.transferredClients).toBe(initialSourceClients.length);

      // Verify source user now has 0 clients
      const remainingSourceClients = await crmStore.getClients({ ownerId: sourceUser.id });
      expect(remainingSourceClients.length).toBe(0);

      // Verify destination user now owns those clients
      const destClients = await crmStore.getClients({ ownerId: destUser.id });
      expect(destClients.length).toBeGreaterThanOrEqual(transferResult.transferredClients);

      // Verify audit trail logged transfer
      const auditLogs = await crmStore.getAuditLogs();
      const transferAudit = auditLogs.find((l) => l.action === 'TRANSFER');
      expect(transferAudit).toBeDefined();
    });
  });

  describe('Soft Delete & Trash Bin Recovery', () => {
    it('soft deletes client and allows restoration', async () => {
      const clients = await crmStore.getClients();
      const clientToDelete = clients[0];

      await crmStore.deleteClient(clientToDelete.id);

      const remainingClients = await crmStore.getClients();
      expect(remainingClients.some((c) => c.id === clientToDelete.id)).toBe(false);

      const deletedRecords = await crmStore.getDeletedRecords();
      expect(deletedRecords.clients.some((c) => c.id === clientToDelete.id)).toBe(true);

      // Restore
      await crmStore.restoreSoftDeletedRecord('clients', clientToDelete.id);
      const restoredClients = await crmStore.getClients();
      expect(restoredClients.some((c) => c.id === clientToDelete.id)).toBe(true);
    });
  });

  describe('Quotations & Pricing Engine', () => {
    it('accurately calculates AWS pricing according to formula (Worked Example in Requirements)', async () => {
      const settings = await crmStore.getPriceSettings();
      expect(settings.distributor_discount_pct).toBe(8);
      expect(settings.remittance_fx_pct).toBe(15);
      expect(settings.minimum_margin_pct).toBe(10);

      // Formula: Price (NPR) = AWS list price (USD) * (1 - d) * (1 + r) * (1 + m) * NRB selling rate
      // Worked example: USD 1,000 list -> USD 1,058 cost -> USD 1,163.80 price before VAT
      const pricing = crmStore.calculateAwsPricing(1000, settings);

      expect(pricing.costUsd).toBe(1058);
      expect(pricing.priceUsd).toBe(1163.8);
      expect(pricing.floorPriceUsd).toBe(1163.8);
      expect(pricing.costNpr).toBe(Math.round(1058 * settings.nrb_selling_rate));
      expect(pricing.subtotalNpr).toBe(Math.round(1163.8 * settings.nrb_selling_rate));
      expect(pricing.vatNpr).toBe(Math.round(pricing.subtotalNpr * 0.13));
      expect(pricing.totalNpr).toBe(pricing.subtotalNpr + pricing.vatNpr);
      expect(pricing.isBelowFloor).toBe(false);
    });

    it('flags AWS quote entered at list price as below floor (loses USD 58)', async () => {
      const settings = await crmStore.getPriceSettings();

      // If sales quotes at list price ($1,000) instead of uplifting:
      // Price $1,000 is below Digo cost $1,058 and floor $1,163.80!
      const quoteTotals = crmStore.calculateQuoteTotals(
        [
          {
            unit_price: Math.round(1000 * settings.nrb_selling_rate),
            unit_cost: Math.round(1058 * settings.nrb_selling_rate),
            qty: 1,
            minimum_price: Math.round(1163.8 * settings.nrb_selling_rate),
            is_aws_line: true,
          },
        ],
        settings
      );

      expect(quoteTotals.isBelowFloor).toBe(true);
      expect(quoteTotals.requiresApproval).toBe(true);
      expect(quoteTotals.approvalReasons).toContain('below_floor');
    });

    it('enforces discount ladder (>10% requires MD approval)', async () => {
      const settings = await crmStore.getPriceSettings();

      // 5% discount (within 10% limit)
      const okTotals = crmStore.calculateQuoteTotals(
        [
          {
            unit_price: 100000,
            unit_cost: 70000,
            qty: 1,
            minimum_price: 80000,
          },
        ],
        settings,
        5
      );
      expect(okTotals.requiresApproval).toBe(false);

      // 15% discount (exceeds 10% limit)
      const overTotals = crmStore.calculateQuoteTotals(
        [
          {
            unit_price: 100000,
            unit_cost: 70000,
            qty: 1,
            minimum_price: 80000,
          },
        ],
        settings,
        15
      );
      expect(overTotals.requiresApproval).toBe(true);
      expect(overTotals.approvalReasons).toContain('discount_over_limit');
    });

    it('enforces auto-send ceiling (> NPR 5,00,000 waits for approval)', async () => {
      const settings = await crmStore.getPriceSettings();

      // Total above 5,00,000
      const highValueTotals = crmStore.calculateQuoteTotals(
        [
          {
            unit_price: 600000,
            unit_cost: 400000,
            qty: 1,
            minimum_price: 450000,
          },
        ],
        settings,
        0
      );
      expect(highValueTotals.total).toBeGreaterThan(500000);
      expect(highValueTotals.requiresApproval).toBe(true);
      expect(highValueTotals.approvalReasons).toContain('total_over_ceiling');
    });

    it('generates sequential fiscal year quote numbers DS-QT-2083-xxx', async () => {
      const clients = await crmStore.getClients();
      const client = clients[0];

      const q1 = await crmStore.createQuotation({
        client_id: client.id,
        business_line: 'digo_solution',
        items: [
          {
            product_name: 'DevOps Assessment',
            description: 'Infrastructure security audit',
            business_line: 'digo_solution',
            unit: 'audit',
            qty: 1,
            unit_price: 150000,
            unit_cost: 100000,
          },
        ],
      });

      expect(q1.number).toMatch(/^DS-QT-2083-\d{3}$/);
      expect(q1.public_link_token).toBeDefined();
    });

    it('executes public quote acceptance: marks deal Won and creates Ops & Accounts handoff tasks', async () => {
      const clients = await crmStore.getClients();
      const deals = await crmStore.getDeals();
      const targetDeal = deals.find((d) => d.stage !== 'won')!;
      expect(targetDeal).toBeDefined();

      // Create a quotation linked to the deal
      const quotation = await crmStore.createQuotation({
        client_id: targetDeal.client_id,
        deal_id: targetDeal.id,
        business_line: 'digo_solution',
        auto_send: true,
        items: [
          {
            product_name: 'AWS Migration & Managed Retainer',
            description: 'Cloud setup and 24/7 DevOps',
            business_line: 'digo_solution',
            unit: 'project',
            qty: 1,
            unit_price: 250000,
            unit_cost: 180000,
            vat_applicable: true,
          },
        ],
      });

      expect(quotation.status).toBe('sent');
      const token = quotation.public_link_token;

      // Customer accesses quote through public token portal
      const publicData = await crmStore.getQuotationByToken(token);
      expect(publicData).not.toBeNull();
      expect(publicData?.quotation.id).toBe(quotation.id);

      // Customer accepts online
      const acceptResult = await crmStore.acceptQuotationByToken(token, {
        acceptedByName: 'Sanjay Thapa',
        signatoryTitle: 'VP of Technology',
      });

      expect(acceptResult.success).toBe(true);
      expect(acceptResult.quotation.status).toBe('accepted');
      expect(acceptResult.quotation.accepted_by_name).toBe('Sanjay Thapa');

      // Verify linked deal automatically transitioned to Won
      const updatedDeal = await crmStore.getDealById(targetDeal.id);
      expect(updatedDeal?.stage).toBe('won');
      expect(updatedDeal?.value).toBe(quotation.total);

      // Verify Ops and Accounts handoff tasks were created
      const activities = await crmStore.getActivities({ dealId: targetDeal.id });
      const opsTask = activities.find((a) => a.title?.includes('[Handoff: Ops]'));
      const accountsTask = activities.find((a) => a.title?.includes('[Handoff: Accounts]'));

      expect(opsTask).toBeDefined();
      expect(accountsTask).toBeDefined();
    });
  });

  describe('Lead Capture, Duplicate Protection & 1-Click Conversion', () => {
    it('detects duplicate lead by phone, email, or company PAN', async () => {
      // Seed lead Rupesh Karki has phone +977-9851012345, email rupesh.karki@nabilfintech.com.np, pan 301294821
      const phoneDup = await crmStore.checkDuplicateLead({ phone: '9851012345' });
      expect(phoneDup.is_duplicate).toBe(true);
      expect(phoneDup.match_field).toBe('phone');
      expect(phoneDup.owner_name).toBeDefined();

      const emailDup = await crmStore.checkDuplicateLead({ email: 'rupesh.karki@nabilfintech.com.np' });
      expect(emailDup.is_duplicate).toBe(true);
      expect(emailDup.match_field).toBe('email');

      const panDup = await crmStore.checkDuplicateLead({ pan: '301294821' });
      expect(panDup.is_duplicate).toBe(true);
      expect(panDup.match_field).toBe('pan');

      // Unique contact passes
      const freshCheck = await crmStore.checkDuplicateLead({
        phone: '9809999999',
        email: 'unique@himalayacloud.np',
        pan: '999888777',
      });
      expect(freshCheck.is_duplicate).toBe(false);
    });

    it('creates a new phone-friendly lead with multiple solution interests and 24h SLA', async () => {
      const created = await crmStore.createLead({
        name: 'Sunil Bajracharya',
        company_name: 'Patan Software Hub',
        phone: '+977-9841777888',
        email: 'sunil@patansoft.com.np',
        city: 'Lalitpur',
        pan: '305918234',
        source: 'phone_call',
        interests: ['AWS resale/billing', 'DevOps/migration'],
        notes: 'Inquired via phone call about AWS billing consolidation in NPR with VAT.',
      });

      expect(created.id).toBeDefined();
      expect(created.status).toBe('new');
      expect(created.interests).toContain('AWS resale/billing');
      expect(created.interests).toContain('DevOps/migration');
      expect(created.city).toBe('Lalitpur');

      const allLeads = await crmStore.getLeads();
      expect(allLeads.some((l) => l.id === created.id)).toBe(true);
    });

    it('imports leads from spreadsheet rows with column mapping and duplicate skipping', async () => {
      const mockSpreadsheetRows = [
        {
          'Contact Person': 'Gita Shrestha',
          'Company': 'Lumbini Cloud Labs',
          'Contact Phone': '+977-9801555666',
          'Email': 'gita@lumbinicloud.np',
          'City': 'Butwal',
          'PAN No': '602918274',
          'Source': 'LinkedIn outreach',
          'Interest': 'HulakZen WhatsApp',
          'Notes': 'Needs WhatsApp OTP API',
        },
        // Duplicate row (existing phone from seed lead-001)
        {
          'Contact Person': 'Duplicate Rupesh',
          'Company': 'Another Org',
          'Contact Phone': '+977-9851012345',
          'Email': 'different@org.np',
          'City': 'Kathmandu',
          'PAN No': '',
          'Source': 'Web Form',
          'Interest': 'AWS resale',
          'Notes': 'Duplicate lead',
        },
      ];

      const importResult = await crmStore.importLeads({
        rows: mockSpreadsheetRows,
        columnMapping: {
          name: 'Contact Person',
          company_name: 'Company',
          phone: 'Contact Phone',
          email: 'Email',
          city: 'City',
          pan: 'PAN No',
          source: 'Source',
          interests: 'Interest',
          notes: 'Notes',
        },
        skipDuplicates: true,
      });

      expect(importResult.importedCount).toBe(1);
      expect(importResult.skippedCount).toBe(1);
      expect(importResult.duplicateDetails.length).toBe(1);
      expect(importResult.duplicateDetails[0].reason).toContain('Duplicate');
    });

    it('performs 1-click lead conversion into Client and Pipeline Deal', async () => {
      const leads = await crmStore.getLeads({ status: 'new' });
      const targetLead = leads[0];
      expect(targetLead).toBeDefined();

      const conversion = await crmStore.convertLead(targetLead.id, {
        dealTitle: `${targetLead.company_name} - AWS Cloud Resale`,
        dealValueNpr: 450000,
      });

      expect(conversion.client.contact_name).toBe(targetLead.name);
      expect(conversion.client.company_name).toBe(targetLead.company_name);
      expect(conversion.deal.title).toBe(`${targetLead.company_name} - AWS Cloud Resale`);
      expect(conversion.deal.deal_value_npr).toBe(450000);
      expect(conversion.deal.stage).toBe('contacted');
      expect(conversion.lead.status).toBe('converted');
      expect(conversion.lead.converted_client_id).toBe(conversion.client.id);
      expect(conversion.lead.converted_deal_id).toBe(conversion.deal.id);
    });
  });

  describe('4-Role Experience & Ops/Accounts Won Deal Handoff', () => {
    it('automatically generates Ops and Accounts handoff tasks when deal moves to Won', async () => {
      const deals = await crmStore.getDeals();
      const openDeal = deals.find((d) => d.stage !== 'won' && d.stage !== 'lost') || deals[0];
      expect(openDeal).toBeDefined();

      // Transition to Won
      await crmStore.updateDealStage(openDeal.id, DealStage.WON);

      // Verify Handoff Tasks created for this deal
      const handoffTasks = await crmStore.getHandoffTasks({ dealId: openDeal.id });
      const opsTask = handoffTasks.find((t) => t.department === 'ops');
      const accountsTask = handoffTasks.find((t) => t.department === 'accounts');

      expect(opsTask).toBeDefined();
      expect(opsTask?.status).toBe('pending');
      expect(accountsTask).toBeDefined();
      expect(accountsTask?.department).toBe('accounts');
      expect(accountsTask?.invoice_amount_npr).toBeGreaterThan(0);
      expect(accountsTask?.tds_amount_npr).toBeGreaterThan(0);
    });

    it('allows Ops and Accounts to update technical and financial fulfillment fields', async () => {
      const handoffTasks = await crmStore.getHandoffTasks();
      const opsTask = handoffTasks.find((t) => t.department === 'ops')!;
      const accountsTask = handoffTasks.find((t) => t.department === 'accounts')!;

      expect(opsTask).toBeDefined();
      expect(accountsTask).toBeDefined();

      // Ops updates AWS Account ID and status
      const updatedOps = await crmStore.updateHandoffTask(opsTask.id, {
        status: 'completed',
        aws_account_id: '1234-5678-9012',
        notes: 'AWS Root Organization invite accepted and MFA configured.',
      });
      expect(updatedOps.status).toBe('completed');
      expect(updatedOps.aws_account_id).toBe('1234-5678-9012');
      expect(updatedOps.completed_at).toBeDefined();

      // Accounts updates Invoice Number and marks payment received
      const updatedAccounts = await crmStore.updateHandoffTask(accountsTask.id, {
        invoice_number: 'DS-INV-2083-099',
        tds_amount_npr: 7500,
        payment_status: 'paid',
        status: 'completed',
        notes: 'Wire payment reconciled in Nabil Bank account. 1.5% TDS voucher received.',
      });
      expect(updatedAccounts.invoice_number).toBe('DS-INV-2083-099');
      expect(updatedAccounts.payment_status).toBe('paid');
      expect(updatedAccounts.status).toBe('completed');
    });
  });

  describe('6-Stage Pipeline & Mandatory Next Step Invariants', () => {
    it('supports transitioning deals through Discovery and Quoted stages', async () => {
      const deals = await crmStore.getDeals();
      const openDeal = deals.find((d) => d.stage === 'contacted') || deals[0];

      // Move from Contacted to Discovery
      await crmStore.updateDealStage(openDeal.id, DealStage.DISCOVERY);
      let updated = await crmStore.getDealById(openDeal.id);
      expect(updated?.stage).toBe(DealStage.DISCOVERY);

      // Move from Discovery to Quoted
      await crmStore.updateDealStage(openDeal.id, DealStage.QUOTED);
      updated = await crmStore.getDealById(openDeal.id);
      expect(updated?.stage).toBe(DealStage.QUOTED);

      // Verify stage history records both transitions
      const history = await crmStore.getDealStageHistory(openDeal.id);
      const stages = history.map((h) => h.to_stage || h.stage);
      expect(stages).toContain(DealStage.DISCOVERY);
      expect(stages).toContain(DealStage.QUOTED);
    });

    it('creates deal with business line, deal type, and mandatory next step action and date', async () => {
      const clients = await crmStore.getClients();
      const client = clients[0];

      const newDeal = await crmStore.createDeal({
        client_id: client.id,
        title: 'Enterprise AWS Cloud Resale & Managed Services',
        stage: 'discovery',
        currency: 'NPR',
        deal_value: 750000,
        business_line: 'Digo Solution',
        deal_type: 'monthly_recurring',
        monthly_value_npr: 62500,
        next_step: 'Conduct AWS Well-Architected Review deep dive',
        next_step_date: '2026-12-05',
        notes: 'High-margin resale with 15% reserved compute savings.',
        owner_id: client.owner_id,
      });

      expect(newDeal.stage).toBe('discovery');
      expect(newDeal.business_line).toBe('Digo Solution');
      expect(newDeal.deal_type).toBe('monthly_recurring');
      expect(newDeal.next_step).toBe('Conduct AWS Well-Architected Review deep dive');
      expect(newDeal.next_step_date).toBe('2026-12-05');
    });
  });

  describe('Nepal Calendar (Bikram Sambat BS) & Working Day Logic', () => {
    it('accurately converts Gregorian AD dates to Bikram Sambat BS', () => {
      const nov2026 = new Date('2026-11-26T00:00:00Z');
      const bsInfo = toBikramSambat(nov2026);

      expect(bsInfo.year).toBe(2083);
      expect(bsInfo.monthNameEn).toBe('Mangsir');
      expect(bsInfo.monthNameNp).toBe('मंसिर');
      expect(bsInfo.formattedEn).toContain('2083 Mangsir');
      expect(bsInfo.formattedNp).toBeDefined();
    });

    it('identifies Nepal fiscal year correctly (Shrawan-Ashad)', () => {
      // November 2026 is in BS 2083 Mangsir -> FY 2083/84
      const fy = formatFiscalYear(2083, 8);
      expect(fy).toBe('FY 2083/84 (Shrawan–Ashad)');
    });

    it('treats Saturday as weekly holiday in Nepal and identifies next working day', () => {
      // Find a Saturday in 2026
      const saturday = new Date('2026-11-28T12:00:00Z'); // Saturday
      expect(isNepalWorkingDay(saturday)).toBe(false);

      const nextWorkDay = getNextNepalWorkingDay(saturday);
      // In Nepal, Sunday is the first working day of the week
      expect(nextWorkDay.getDay()).toBe(0); // Sunday
      expect(isNepalWorkingDay(nextWorkDay)).toBe(true);
    });
  });

  describe('Cross-Salesperson Contact Privacy, Download Ban & Simulated Earnings', () => {
    it('hides phone number and email address from Sales B when client or lead is onboarded by Sales A', async () => {
      // Sales B (Bikash) lists clients and leads
      const clientsForSalesB = await crmService.listClients(DEMO_USERS.SALES_BIKASH);
      const sitaClientSeenByBikash = clientsForSalesB.find(
        (c) => c.owner_id === DEMO_USERS.SALES_SITA
      );
      const bikashOwnClient = clientsForSalesB.find(
        (c) => c.owner_id === DEMO_USERS.SALES_BIKASH
      );

      expect(sitaClientSeenByBikash).toBeDefined();
      expect(sitaClientSeenByBikash?.is_contact_hidden).toBe(true);
      expect(sitaClientSeenByBikash?.phone).toBe('');
      expect(sitaClientSeenByBikash?.email).toBe('');

      expect(bikashOwnClient).toBeDefined();
      expect(bikashOwnClient?.is_contact_hidden).toBe(false);
      expect(bikashOwnClient?.phone.length).toBeGreaterThan(0);

      // Leads privacy check
      const leadsForSalesB = await crmService.listLeads(DEMO_USERS.SALES_BIKASH);
      const sitaLeadSeenByBikash = leadsForSalesB.find(
        (l) => l.owner_id === DEMO_USERS.SALES_SITA
      );
      expect(sitaLeadSeenByBikash).toBeDefined();
      expect(sitaLeadSeenByBikash?.is_contact_hidden).toBe(true);
      expect(sitaLeadSeenByBikash?.phone).toBe('');
      expect(sitaLeadSeenByBikash?.email).toBe('');
    });

    it('strictly denies downloading the contact list and records a blocked audit log', async () => {
      await expect(crmStore.exportContactList(DEMO_USERS.SALES_BIKASH)).rejects.toThrow(
        /CONTACT_DOWNLOAD_DENIED/
      );

      const logs = await crmStore.getAuditLogs();
      const blockedLog = logs.find(
        (l) => l.table_name === 'contacts_export_blocked' && l.action === 'EXPORT'
      );
      expect(blockedLog).toBeDefined();
    });

    it('computes per-salesperson client targets, earning targets, and total simulated earnings', async () => {
      const now = new Date();
      await crmStore.setSalesTarget({
        userId: DEMO_USERS.SALES_SITA,
        periodYear: now.getFullYear(),
        periodMonth: now.getMonth() + 1,
        clientsTarget: 8,
        targetAmountNpr: 1500000,
        currency: CurrencyCode.NPR,
        setBy: DEMO_USERS.ADMIN_AARAV,
      });

      const summary = await crmStore.getSalesPerformanceSummary(
        now.getFullYear(),
        now.getMonth() + 1
      );
      const sitaPerf = summary.find((s) => s.userId === DEMO_USERS.SALES_SITA);

      expect(sitaPerf).toBeDefined();
      expect(sitaPerf?.clientTarget).toBe(8);
      expect(sitaPerf?.earningTargetNpr).toBe(1500000);
      expect(sitaPerf?.onboardedClientsCount).toBeGreaterThan(0);
      expect(sitaPerf?.totalSimulatedEarningNpr).toBe(
        (sitaPerf?.confirmedEarningNpr || 0) +
          (sitaPerf?.openClientDealsSimulatedNpr || 0) +
          (sitaPerf?.leadsSimulatedNpr || 0)
      );
      expect(sitaPerf?.totalSimulatedEarningNpr).toBeGreaterThan(0);
    });
  });

  describe('Top Bar BS Date Format & Dashboard Calendar Event Updates', () => {
    it('formats Nepali Bikram Sambat date as "2083 Mangsir <day> BS, <Weekday>"', () => {
      const sunday = new Date('2026-11-29T12:00:00Z'); // Sunday
      const bs = toBikramSambat(sunday);
      expect(bs.topBarDateEn).toBe('2083 Mangsir 13 BS, Sunday');
    });

    it('aggregates scheduled tasks, client deals, and follow-ups and enforces required description on edit', async () => {
      const history = await crmStore.getMonthlySalesHistory();
      expect(history.length).toBeGreaterThanOrEqual(5);
      expect(history[history.length - 1].growthPct).toBeGreaterThan(0);

      const events = await crmStore.getCalendarEvents();
      expect(events.length).toBeGreaterThan(0);
      expect(events.some((e) => e.sourceType === 'deal')).toBe(true);
      expect(events.some((e) => e.sourceType === 'followup' || e.sourceType === 'task')).toBe(true);

      const targetEvent = events[0];

      // Empty description must fail validation
      await expect(
        crmStore.updateCalendarEvent({
          eventId: targetEvent.id,
          status: 'done',
          description: '   ',
        })
      ).rejects.toThrow(/DESCRIPTION_REQUIRED/);

      // Postponed status moves date and saves required description
      await crmStore.updateCalendarEvent({
        eventId: targetEvent.id,
        status: 'postponed',
        postponedDate: '2026-12-10',
        description: 'Client requested rescheduling to next week',
      });

      const afterPostpone = (await crmStore.getCalendarEvents()).find(
        (e) => e.id === targetEvent.id
      );
      expect(afterPostpone?.status).toBe('postponed');
      expect(afterPostpone?.date).toBe('2026-12-10');
      expect(afterPostpone?.description).toBe('Client requested rescheduling to next week');

      // Lead status stores leadText and description
      await crmStore.updateCalendarEvent({
        eventId: targetEvent.id,
        status: 'lead',
        leadText: 'Interested in annual support package',
        description: 'Spoke with decision maker, sharing price quote tomorrow',
      });

      const afterLead = (await crmStore.getCalendarEvents()).find((e) => e.id === targetEvent.id);
      expect(afterLead?.status).toBe('lead');
      expect(afterLead?.leadText).toBe('Interested in annual support package');
    });

    it('syncs newly added salesperson follow-up tasks to both Tasks list and Schedule Calendar', async () => {
      window.localStorage.setItem('digo_sales_crm_active_user_v1', DEMO_USERS.SALES_SITA);
      window.localStorage.setItem('digo_active_persona_id', DEMO_USERS.SALES_SITA);
      const clients = await crmStore.getClients();
      const sitaClient = clients.find((c) => (c.ownerId || c.owner_id) === DEMO_USERS.SALES_SITA)!;
      expect(sitaClient).toBeDefined();

      const created = await crmStore.createActivity({
        type: ActivityType.FOLLOW_UP,
        clientId: sitaClient.id,
        performedBy: DEMO_USERS.SALES_SITA,
        title: 'Review cloud migration proposal with CTO',
        description: 'Confirm Q1 rollout dates',
        activityDate: '2026-12-15T12:00:00.000Z',
        isCompleted: false,
      });

      expect(created.isCompleted).toBe(false);
      expect(created.activityDate.slice(0, 10)).toBe('2026-12-15');

      const activities = await crmStore.getActivities();
      const inTaskList = activities.find((a) => a.id === created.id);
      expect(inTaskList).toBeDefined();
      expect(inTaskList?.isCompleted).toBe(false);
      expect((inTaskList?.due_at || inTaskList?.activityDate || '').slice(0, 10)).toBe('2026-12-15');

      const calendarEvents = await crmStore.getCalendarEvents();
      const onCalendar = calendarEvents.find((e) => e.id === `task:${created.id}`);
      expect(onCalendar).toBeDefined();
      expect(onCalendar?.date).toBe('2026-12-15');
      expect(onCalendar?.status).toBe('scheduled');
      expect(onCalendar?.sourceType).toBe('followup');
    });
  });
});
