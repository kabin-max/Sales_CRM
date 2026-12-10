import { beforeEach, describe, expect, it } from 'vitest';
import { crmService, crmStore, setAuthenticatedActorProfile } from '@/lib/crmStore';
import {
  ALL_PERMISSION_CODES,
  PERMISSIONS,
  canViewDepartmentRecords,
  resolveOrgRole,
  resolvePermissions,
} from '@/lib/rbac/permissions';
import { getVisibleNavItems } from '@/lib/rbac/navConfig';
import { getAdminModuleConfig } from '@/lib/adminList/registry';
import { loadAdminSalesSnapshot } from '@/lib/adminList/adminSalesQueries';
import { loadAdminDepartmentDashboard } from '@/lib/adminDepartmentDashboardService';
import { currentPeriodStart } from '@/lib/adminDepartments';
import { ActivityType, CurrencyCode, DealStage, type Profile } from '@/types/crm';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';

function setSessionActor(profile: Profile) {
  window.localStorage.setItem(SESSION_KEY, profile.id);
  setAuthenticatedActorProfile(profile);
}

describe('QA Audit: Sales Employee + Sales Team Lead + Admin', () => {
  let adminProfile: Profile;
  let salesLeadProfile: Profile;
  let salesEmpBProfile: Profile;
  let salesEmpCProfile: Profile;
  let mktEmpProfile: Profile;

  beforeEach(async () => {
    window.localStorage.clear();
    await seedCrmTestState();

    const db = crmStore.loadLocalDb();
    const nowIso = new Date().toISOString();

    adminProfile = db.profiles.find((p) => p.id === TEST_USERS.ADMIN_AARAV)!;
    salesEmpBProfile = db.profiles.find((p) => p.id === TEST_USERS.SALES_SITA)!;
    salesEmpBProfile.department_code = 'sales';
    salesEmpBProfile.org_role = 'employee';

    salesEmpCProfile = db.profiles.find((p) => p.id === TEST_USERS.SALES_BIKASH)!;
    salesEmpCProfile.department_code = 'sales';
    salesEmpCProfile.org_role = 'employee';

    salesLeadProfile = db.profiles.find((p) => p.id === TEST_USERS.SALES_RAMESH)!;
    salesLeadProfile.department_code = 'sales';
    salesLeadProfile.org_role = 'team_lead';

    mktEmpProfile = db.profiles.find((p) => p.id === TEST_USERS.MARKETING_AAYUSHA)!;
    mktEmpProfile.department_code = 'marketing';
    mktEmpProfile.org_role = 'employee';

    db.profiles = db.profiles.map((p) => ({ ...p, updated_at: nowIso }));
    crmStore.saveLocalDb(db);
  });

  it('1. RBAC Permissions & Sidebar Navigation check across Employee, Team Lead, Admin', () => {
    const empPerms = resolvePermissions(salesEmpBProfile);
    expect(empPerms.has(PERMISSIONS.LEAD_MANAGE)).toBe(true);
    expect(empPerms.has(PERMISSIONS.INCENTIVE_VIEW)).toBe(true);
    expect(empPerms.has(PERMISSIONS.INVOICE_VIEW_OWN_CLIENTS)).toBe(true);
    expect(empPerms.has(PERMISSIONS.INQUIRY_VIEW_ASSIGNED)).toBe(true);
    expect(empPerms.has(PERMISSIONS.PARTNER_ONBOARDING_MANAGE)).toBe(false);
    expect(empPerms.has(PERMISSIONS.TARGET_MANAGE)).toBe(false);
    expect(empPerms.has(PERMISSIONS.LEAVE_APPROVE)).toBe(false);
    expect(empPerms.has(PERMISSIONS.CLIENT_VIEW_ALL)).toBe(false);
    expect(empPerms.has(PERMISSIONS.EMPLOYEE_MANAGE)).toBe(false);
    expect(empPerms.has(PERMISSIONS.AUDIT_VIEW)).toBe(false);

    const leadPerms = resolvePermissions(salesLeadProfile);
    expect(leadPerms.has(PERMISSIONS.LEAD_MANAGE)).toBe(true);
    expect(leadPerms.has(PERMISSIONS.PARTNER_ONBOARDING_MANAGE)).toBe(true);
    expect(leadPerms.has(PERMISSIONS.TARGET_MANAGE)).toBe(true);
    // Team Leads may view and comment on leave, but only HR may approve it.
    expect(leadPerms.has(PERMISSIONS.LEAVE_APPROVE)).toBe(false);
    expect(leadPerms.has(PERMISSIONS.LEAVE_COMMENT)).toBe(true);
    expect(leadPerms.has(PERMISSIONS.EMPLOYEE_MANAGE)).toBe(false);
    expect(leadPerms.has(PERMISSIONS.PERMISSION_MANAGE)).toBe(false);
    expect(leadPerms.has(PERMISSIONS.AUDIT_VIEW)).toBe(false);

    // Department-wide visibility helper: Admin everywhere, Team Lead own dept only.
    expect(canViewDepartmentRecords(adminProfile, 'sales')).toBe(true);
    expect(canViewDepartmentRecords(adminProfile, 'marketing')).toBe(true);
    expect(canViewDepartmentRecords(salesLeadProfile, 'sales')).toBe(true);
    expect(canViewDepartmentRecords(salesLeadProfile, 'marketing')).toBe(false);
    expect(canViewDepartmentRecords(salesEmpBProfile, 'sales')).toBe(false);

    const adminPerms = resolvePermissions(adminProfile);
    for (const code of ALL_PERMISSION_CODES) {
      expect(adminPerms.has(code)).toBe(true);
    }

    const empNav = getVisibleNavItems(empPerms, { isAdmin: false, orgRole: 'employee' });
    const empPaths = empNav.map((n) => n.path);
    expect(empPaths).toContain('/dashboard');
    expect(empPaths).toContain('/leads/pipeline');
    expect(empPaths).toContain('/clients');
    expect(empPaths).not.toContain('/sales/partner-onboarding');
    expect(empPaths).not.toContain('/team');
    expect(empPaths.some((p) => p.startsWith('/admin'))).toBe(false);
    // Audit check: does sup-inquiries (/support/inquiries) appear in Sales sidebar?
    const hasSupportInquiriesInEmpNav = empPaths.includes('/support/inquiries');
    console.log('[QA_AUDIT] Sales Employee sidebar paths:', empPaths);
    console.log('[QA_AUDIT] Sales Employee has /support/inquiries in sidebar:', hasSupportInquiriesInEmpNav);

    const leadNav = getVisibleNavItems(leadPerms, { isAdmin: false, orgRole: 'team_lead' });
    const leadPaths = leadNav.map((n) => n.path);
    expect(leadPaths).toContain('/sales/partner-onboarding');
    expect(leadPaths).toContain('/team');
    expect(leadPaths.some((p) => p.startsWith('/admin'))).toBe(false);
    console.log('[QA_AUDIT] Sales Team Lead sidebar paths:', leadPaths);

    const adminNav = getVisibleNavItems(adminPerms, { isAdmin: true, orgRole: 'admin' });
    const adminPaths = adminNav.map((n) => n.path);
    expect(adminPaths).toContain('/admin');
    expect(adminPaths).toContain('/admin/team');
    expect(adminPaths).toContain('/admin/sales/dashboard');
    expect(adminPaths).toContain('/admin/sales/leads');
    expect(adminPaths).not.toContain('/dashboard');
    expect(adminPaths).not.toContain('/team');
  });

  it('2. Sales Employee workflows, cross-rep isolation, conversion, and security blocks', async () => {
    setSessionActor(salesEmpBProfile);

    // Create lead as Employee B
    const createdLead = await crmStore.createLead({
      name: 'QA Lead Bina',
      company_name: 'QA Enterprise Pvt Ltd',
      phone: '+977-9801234567',
      email: 'qalead@qaenterprise.np',
      city: 'Kathmandu',
      source: 'website',
      interests: ['AWS resale/billing'],
    });
    expect(createdLead.status).toBe('new');
    expect(createdLead.owner_id).toBe(salesEmpBProfile.id);

    // Schedule follow-ups on the lead
    const tomorrowIso = new Date(Date.now() + 86400000).toISOString();
    const callTask = await crmStore.scheduleFollowUp({
      leadId: createdLead.id,
      type: ActivityType.CALL,
      notes: 'Initial discovery call',
      dueAt: tomorrowIso,
    });
    expect(callTask.lead_id).toBe(createdLead.id);
    expect(callTask.is_task).toBe(true);

    // Transition statuses and reject direct converted stamp
    const contacted = await crmStore.updateLead(createdLead.id, { status: 'contacted' });
    expect(contacted.status).toBe('contacted');
    expect(contacted.first_contacted_at).toBeTruthy();
    const qualified = await crmStore.updateLead(createdLead.id, { status: 'qualified' });
    expect(qualified.status).toBe('qualified');
    await expect(
      crmStore.updateLead(createdLead.id, { status: 'converted' })
    ).rejects.toThrow(/USE_CONVERT_ACTION/);

    // Cross-rep isolation as Employee C
    setSessionActor(salesEmpCProfile);
    const empCLeads = await crmStore.getLeads();
    const empCClients = await crmStore.getClients();
    const empCDeals = await crmStore.getDeals();
    const empCActs = await crmStore.getActivities();
    expect(empCLeads.some((l) => l.owner_id === salesEmpBProfile.id)).toBe(false);
    expect(empCClients.some((c) => c.owner_id === salesEmpBProfile.id)).toBe(false);
    expect(empCDeals.some((d) => d.owner_id === salesEmpBProfile.id)).toBe(false);
    expect(empCActs.some((a) => a.user_id === salesEmpBProfile.id)).toBe(false);

    await expect(crmStore.updateLead(createdLead.id, { status: 'disqualified' })).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.convertLead(createdLead.id)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.completeActivity(callTask.id, 'hijack')).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.rescheduleActivity(callTask.id, tomorrowIso)).rejects.toThrow(/FORBIDDEN/);

    // Switch back to Employee B for conversion & idempotency
    setSessionActor(salesEmpBProfile);
    const [conv1, conv2] = await Promise.all([
      crmStore.convertLead(createdLead.id, {
        dealTitle: 'QA Enterprise AWS Deal',
        dealValueNpr: 350000,
        currency: 'NPR',
      }),
      crmStore.convertLead(createdLead.id, {
        dealTitle: 'QA Enterprise AWS Deal',
        dealValueNpr: 350000,
        currency: 'NPR',
      }),
    ]);
    expect(conv1.client.id).toBe(conv2.client.id);
    expect(conv1.client.source_lead_id).toBe(createdLead.id);
    // Check sequential idempotent conversion (note: concurrent Promise.all shares inFlightConversions)
    const conv3 = await crmStore.convertLead(createdLead.id, {
      dealTitle: 'QA Enterprise AWS Deal',
      dealValueNpr: 350000,
      currency: 'NPR',
    });
    expect(conv3.client.id).toBe(conv1.client.id);
    expect(conv3.alreadyConverted).toBe(true);

    // Check open follow-up moved to client
    const bActsAfter = await crmStore.getActivities();
    const movedTask = bActsAfter.find((a) => a.id === callTask.id)!;
    expect(movedTask.client_id).toBe(conv1.client.id);
    expect(movedTask.isCompleted).toBe(false);

    // Check disqualified lead conversion behavior
    const disqLead = await crmStore.createLead({
      name: 'Disq Lead',
      company_name: 'Disq Co',
      phone: '+977-9807654321',
      email: 'disq@co.np',
      city: 'Lalitpur',
      source: 'referral',
      interests: ['AWS resale/billing'],
    });
    await crmStore.updateLead(disqLead.id, { status: 'disqualified' });
    let disqConvertBlocked = false;
    try {
      await crmStore.convertLead(disqLead.id);
    } catch {
      disqConvertBlocked = true;
    }
    console.log('[QA_AUDIT] Disqualified lead conversion blocked:', disqConvertBlocked);

    // Security blocks for Employee B
    await expect(crmStore.getAdminLeads()).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.getAdminClients()).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.getAdminDeals()).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.getAdminActivities()).rejects.toThrow(/FORBIDDEN/);
    await expect(
      crmStore.setSalesTarget({
        userId: salesEmpBProfile.id,
        periodYear: 2026,
        periodMonth: 12,
        targetAmountNpr: 500000,
        clientsTarget: 5,
        currency: CurrencyCode.NPR,
        setBy: salesEmpBProfile.id,
      })
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(
      crmService.upsertDepartmentTarget(salesEmpBProfile.id, {
        department_code: 'sales',
        period_type: 'month',
        period_start: currentPeriodStart('month'),
        metric: 'revenue_npr',
        target_value: 1000000,
      })
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.getAuditLogs()).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.exportContactList(salesEmpBProfile.id)).rejects.toThrow(/CONTACT_DOWNLOAD_DENIED/);

    const leaveB = await crmStore.createWorkspaceLeaveRequest({
      type: 'Sick Leave',
      startDate: '2026-12-10',
      endDate: '2026-12-10',
      reason: 'Medical checkup',
    });
    const reqB = await crmStore.createWorkspaceInternalRequest({
      type: 'access',
      subject: 'Need AWS Billing Console read access',
    });
    await expect(crmStore.decideWorkspaceLeaveRequest(leaveB.id, 'approved')).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.updateWorkspaceInternalRequestStatus(reqB.id, 'approved')).rejects.toThrow(/FORBIDDEN/);
  });

  it('3. Sales Team Lead capabilities, cross-dept boundaries, and self-approval checks', async () => {
    // Seed a leave + internal request from Employee B and from Team Lead A
    setSessionActor(salesEmpBProfile);
    const leaveB = await crmStore.createWorkspaceLeaveRequest({
      type: 'Annual Leave',
      startDate: '2026-12-15',
      endDate: '2026-12-15',
      reason: 'Family event',
    });
    const reqB = await crmStore.createWorkspaceInternalRequest({
      type: 'equipment',
      subject: 'External monitor request',
    });

    setSessionActor(mktEmpProfile);
    const leaveMkt = await crmStore.createWorkspaceLeaveRequest({
      type: 'Annual Leave',
      startDate: '2026-12-16',
      endDate: '2026-12-16',
      reason: 'Personal',
    });

    setSessionActor(salesLeadProfile);
    const leaveLead = await crmStore.createWorkspaceLeaveRequest({
      type: 'Annual Leave',
      startDate: '2026-12-18',
      endDate: '2026-12-18',
      reason: 'Break',
    });
    const reqLead = await crmStore.createWorkspaceInternalRequest({
      type: 'other',
      subject: 'Team Lead self-request test',
    });

    // Team visibility in store
    const teamLeads = await crmStore.getLeads();
    const teamClients = await crmStore.getClients();
    const teamDeals = await crmStore.getDeals();
    const teamActs = await crmStore.getActivities();
    expect(teamLeads.some((l) => l.owner_id === salesEmpBProfile.id)).toBe(true);
    expect(teamLeads.some((l) => l.owner_id === salesEmpCProfile.id)).toBe(true);
    const bClient = teamClients.find((c) => c.owner_id === salesEmpBProfile.id)!;
    expect(bClient.is_contact_hidden).toBeFalsy();
    expect(bClient.phone).not.toBe('');
    expect(teamDeals.some((d) => d.owner_id === salesEmpBProfile.id)).toBe(true);
    expect(teamActs.some((a) => a.user_id === salesEmpBProfile.id)).toBe(true);

    // Team Lead gets FULL department detail: no masked contacts on any team lead/client
    const teamLeadContacts = teamLeads.filter((l) => l.owner_id === salesEmpBProfile.id);
    expect(teamLeadContacts.length).toBeGreaterThan(0);
    for (const lead of teamLeadContacts) {
      expect(lead.is_contact_hidden).toBeFalsy();
      expect(lead.phone).not.toBe('');
      expect(lead.email).not.toBe('');
    }
    expect(bClient.is_contact_hidden).toBeFalsy();
    expect(bClient.phone).not.toBe('');
    expect(bClient.email).not.toBe('');

    // Cross-department isolation is preserved: Marketing records never appear
    expect(teamLeads.every((l) => l.owner_id !== mktEmpProfile.id)).toBe(true);
    expect(teamClients.every((c) => c.owner_id !== mktEmpProfile.id)).toBe(true);

    // Employee B still only sees their own records (no team-wide access)
    setSessionActor(salesEmpBProfile);
    const employeeLeads = await crmStore.getLeads();
    const employeeClients = await crmStore.getClients();
    expect(employeeLeads.every((l) => l.owner_id === salesEmpBProfile.id)).toBe(true);
    expect(employeeClients.every((c) => c.owner_id === salesEmpBProfile.id)).toBe(true);
    setSessionActor(salesLeadProfile);

    // Team Lead can update subordinate lead & set target for Sales rep, blocked for Marketing rep
    await crmStore.updateLead('lead-001', { status: 'contacted' });
    await crmStore.setSalesTarget({
      userId: salesEmpBProfile.id,
      periodYear: 2026,
      periodMonth: 12,
      targetAmountNpr: 1200000,
      clientsTarget: 6,
      currency: CurrencyCode.NPR,
      setBy: salesLeadProfile.id,
    });
    await expect(
      crmStore.setSalesTarget({
        userId: mktEmpProfile.id,
        periodYear: 2026,
        periodMonth: 12,
        targetAmountNpr: 500000,
        clientsTarget: 2,
        currency: CurrencyCode.NPR,
        setBy: salesLeadProfile.id,
      })
    ).rejects.toThrow(/FORBIDDEN/);

    // Approve Employee B leave & request; block Marketing leave; check self-approval
    // Only HR can approve leave now, so the Sales Team Lead must be blocked.
    await expect(crmStore.decideWorkspaceLeaveRequest(leaveB.id, 'approved')).rejects.toThrow(/FORBIDDEN/);
    const approvedReq = await crmStore.updateWorkspaceInternalRequestStatus(reqB.id, 'approved');
    expect(approvedReq.status).toBe('approved');
    await expect(crmStore.decideWorkspaceLeaveRequest(leaveMkt.id, 'approved')).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.decideWorkspaceLeaveRequest(leaveLead.id, 'approved')).rejects.toThrow(/FORBIDDEN/);

    // Check whether updateWorkspaceInternalRequestStatus blocks self-approval
    let selfInternalReqBlocked = false;
    try {
      await crmStore.updateWorkspaceInternalRequestStatus(reqLead.id, 'approved');
    } catch {
      selfInternalReqBlocked = true;
    }
    console.log('[QA_AUDIT] Team Lead self-approval blocked for internal requests:', selfInternalReqBlocked);

    // Admin boundaries for Team Lead
    await expect(crmStore.getAdminLeads()).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.getAdminClients()).rejects.toThrow(/FORBIDDEN/);
    await expect(crmStore.getAuditLogs()).rejects.toThrow(/FORBIDDEN/);
    await expect(
      crmService.upsertDepartmentTarget(salesLeadProfile.id, {
        department_code: 'sales',
        period_type: 'month',
        period_start: currentPeriodStart('month'),
        metric: 'revenue_npr',
        target_value: 2000000,
      })
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('4. Admin capabilities, cross-surface parity & edge-case checks', async () => {
    // Seed daily log for Employee B + non-task activity + deleted lead
    setSessionActor(salesEmpBProfile);
    const todayStr = new Date().toISOString().slice(0, 10);
    await crmStore.saveDailyProgressLog({
      userId: salesEmpBProfile.id,
      logDate: todayStr,
      callsCount: 7,
      meetingsCount: 2,
      dealsMovedCount: 1,
      highlights: 'QA Daily Log',
    });
    await crmStore.createActivity({
      type: ActivityType.NOTE,
      clientId: 'cli-101',
      performedBy: salesEmpBProfile.id,
      title: 'Non-task call note',
      isCompleted: true,
    });
    const toDeleteLead = await crmStore.createLead({
      name: 'Soft Deleted Lead',
      company_name: 'Trash Co',
      phone: '+977-9809998887',
      email: 'trash@co.np',
      city: 'Kathmandu',
      source: 'cold_call',
      interests: ['AWS resale/billing'],
    });

    // Team Lead sets monthly sales target via SetTargetModal API & deletes lead
    setSessionActor(salesLeadProfile);
    await crmStore.deleteLead(toDeleteLead.id);
    await crmStore.setSalesTarget({
      userId: salesEmpBProfile.id,
      periodYear: new Date().getFullYear(),
      periodMonth: new Date().getMonth() + 1,
      targetAmountNpr: 1500000,
      clientsTarget: 8,
      currency: CurrencyCode.NPR,
      setBy: salesLeadProfile.id,
    });

    // Switch to Admin
    setSessionActor(adminProfile);
    const snapshot = await loadAdminSalesSnapshot();
    const adminDash = await loadAdminDepartmentDashboard({
      slug: 'sales',
      periodType: 'month',
      periodStart: currentPeriodStart('month'),
    });

    // Check 1: Does AdminDepartmentDashboard load dailyLogs for Sales?
    const dailyCallsTarget = adminDash.targets.find((t) => t.metric === 'daily_calls');
    const dailyMeetingsTarget = adminDash.targets.find((t) => t.metric === 'daily_meetings');
    console.log('[QA_AUDIT] Admin Sales Dashboard daily_calls actual:', dailyCallsTarget?.actualValue);
    console.log('[QA_AUDIT] Admin Sales Dashboard daily_meetings actual:', dailyMeetingsTarget?.actualValue);

    // Check 2: Does SetTargetModal target (1500000) sync to Admin Sales Dashboard?
    const sitaRow = adminDash.employees.find((e) => e.profile.id === salesEmpBProfile.id);
    console.log('[QA_AUDIT] Admin Sales Dashboard Sita revenue_npr target:', sitaRow?.targetValues.revenue_npr);
    console.log('[QA_AUDIT] Admin Sales Dashboard Sita clients_onboarded target:', sitaRow?.targetValues.clients_onboarded);

    // Check 3: Follow-ups list parity vs snapshot
    const followUpsModule = await getAdminModuleConfig('sales-follow-ups')!.load({ page: 1, pageSize: 100 });
    console.log('[QA_AUDIT] Admin followUps snapshot count vs module total:', {
      snapshotFollowUps: snapshot.followUps.length,
      moduleRowsTotal: followUpsModule.total,
    });

    // Check 4: Does transferUserPortfolio transfer leads?
    const sitaLeadsBefore = (await crmStore.getAdminLeads()).filter((l) => l.owner_id === salesEmpBProfile.id).length;
    await crmStore.transferUserPortfolio({
      fromUserId: salesEmpBProfile.id,
      toUserId: salesEmpCProfile.id,
      deactivateSourceUser: false,
      reason: 'QA transfer test',
      performedBy: adminProfile.id,
    });
    const sitaLeadsAfter = (await crmStore.getAdminLeads()).filter((l) => l.owner_id === salesEmpBProfile.id).length;
    console.log('[QA_AUDIT] Leads transferred by transferUserPortfolio:', {
      before: sitaLeadsBefore,
      after: sitaLeadsAfter,
    });

    // Check 5: Does getDeletedRecords expose soft-deleted leads?
    const deleted = await crmStore.getDeletedRecords();
    console.log('[QA_AUDIT] Deleted record keys:', Object.keys(deleted));

    // Check 6: Admin dashboard KPI links
    console.log('[QA_AUDIT] Admin Sales Dashboard KPI links:', adminDash.kpis.map((k) => ({ key: k.key, to: k.to })));

    expect(resolveOrgRole(adminProfile)).toBe('admin');
  });
});
