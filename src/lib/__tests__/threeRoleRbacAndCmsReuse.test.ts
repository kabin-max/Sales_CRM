import { beforeEach, describe, expect, it } from 'vitest';
import { crmStore } from '../crmStore';
import { cmsService, loadCmsDb, saveCmsDb } from '../cmsService';
import {
  PERMISSIONS,
  getVisibleNavItems,
  profileRoleBadgeLabel,
  resolveOrgRole,
  resolvePermissions,
} from '../rbac';
import { CurrencyCode, UserStatus, type Profile } from '@/types/crm';
import { TEST_USERS, seedCmsTestState, seedCrmTestState } from './testFixtures';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';

function setActivePersona(userId: string) {
  window.localStorage.setItem(SESSION_KEY, userId);
}

describe('Three-Role Hierarchy (Admin · Team Lead · Employee) & Digo-CMS Reuse', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await seedCrmTestState();
    seedCmsTestState();
  });

  it('resolves org_role, badge labels, and /team nav visibility accurately across the three roles', () => {
    const adminProfile = {
      role: 'admin' as const,
      org_role: 'admin' as const,
      status: 'active' as const,
    };
    const salesLeadProfile = {
      role: 'sales' as const,
      org_role: 'team_lead' as const,
      status: 'active' as const,
    };
    const salesEmpProfile = {
      role: 'sales' as const,
      org_role: 'employee' as const,
      status: 'active' as const,
    };

    expect(resolveOrgRole(adminProfile)).toBe('admin');
    expect(resolveOrgRole(salesLeadProfile)).toBe('team_lead');
    expect(resolveOrgRole(salesEmpProfile)).toBe('employee');
    expect(resolveOrgRole({ role: 'sales' })).toBe('employee');

    expect(profileRoleBadgeLabel(adminProfile)).toBe('Admin');
    expect(profileRoleBadgeLabel(salesLeadProfile)).toBe('Sales · Team Lead');
    expect(profileRoleBadgeLabel(salesEmpProfile)).toBe('Sales · Employee');

    const leadNav = getVisibleNavItems(resolvePermissions(salesLeadProfile), {
      orgRole: 'team_lead',
    }).map((i) => i.path);
    expect(leadNav).toContain('/team');
    expect(leadNav).toContain('/dashboard');
    expect(leadNav).not.toContain('/admin');

    const empNav = getVisibleNavItems(resolvePermissions(salesEmpProfile), {
      orgRole: 'employee',
    }).map((i) => i.path);
    expect(empNav).not.toContain('/team');
    expect(empNav).not.toContain('/admin');
    expect(empNav).toContain('/me/leave');
  });

  it('allows Admin to add employees, assign a single Team Lead per department (demoting prior lead), deactivate users, and inspect all departments', async () => {
    setActivePersona(TEST_USERS.ADMIN_AARAV);

    const added = await crmStore.addTeamUser({
      fullName: 'Kiran Adhikari',
      companyEmail: 'kiran@digosolution.com',
      password: 'TempPassword!99',
      departmentCode: 'sales',
      orgRole: 'employee',
      jobTitle: 'Account Executive',
    });
    expect(added.orgRole).toBe('employee');

    // Promote Sita to Sales Team Lead
    await crmStore.assignDepartmentTeamLead('sales', TEST_USERS.SALES_SITA);
    let profiles = await crmStore.getProfiles();
    let sita = profiles.find((p) => p.id === TEST_USERS.SALES_SITA)!;
    expect(resolveOrgRole(sita)).toBe('team_lead');

    // Promote Bikash to Sales Team Lead -> Sita is automatically demoted back to employee
    await crmStore.assignDepartmentTeamLead('sales', TEST_USERS.SALES_BIKASH);
    profiles = await crmStore.getProfiles();
    sita = profiles.find((p) => p.id === TEST_USERS.SALES_SITA)!;
    const bikash = profiles.find((p) => p.id === TEST_USERS.SALES_BIKASH)!;
    expect(resolveOrgRole(bikash)).toBe('team_lead');
    expect(resolveOrgRole(sita)).toBe('employee');

    // Edit role & department + deactivate / reactivate
    await crmStore.updateEmployeeRoleAndDepartment(added.userId, {
      departmentCode: 'support',
      orgRole: 'employee',
      jobTitle: 'Support Specialist',
    });
    const deactivated = await crmStore.setUserActiveStatus(added.userId, false);
    expect(deactivated.status).toBe(UserStatus.DEACTIVATED);
    const reactivated = await crmStore.setUserActiveStatus(added.userId, true);
    expect(reactivated.status).toBe(UserStatus.ACTIVE);

    // All-Department Progress Overview
    const overview = await crmStore.getAllDepartmentsProgressOverview();
    expect(overview.map((d) => d.code)).toEqual([
      'marketing',
      'hr',
      'sales',
      'finance',
      'support',
    ]);
    const salesDeptSummary = overview.find((d) => d.code === 'sales')!;
    expect(salesDeptSummary.teamLead?.id).toBe(TEST_USERS.SALES_BIKASH);
    expect(salesDeptSummary.activeCount).toBeGreaterThanOrEqual(3);
  });

  it('scopes Team Lead controls to own department and blocks cross-department or Employee target setting', async () => {
    setActivePersona(TEST_USERS.ADMIN_AARAV);
    await crmStore.assignDepartmentTeamLead('sales', TEST_USERS.SALES_BIKASH);

    // Switch to Sales Team Lead (Bikash)
    setActivePersona(TEST_USERS.SALES_BIKASH);
    const savedTarget = await crmStore.setSalesTarget({
      userId: TEST_USERS.SALES_SITA,
      periodYear: 2026,
      periodMonth: 12,
      clientsTarget: 8,
      targetAmountNpr: 1500000,
      currency: CurrencyCode.NPR,
      setBy: TEST_USERS.SALES_BIKASH,
    });
    expect(savedTarget.clients_target).toBe(8);

    // Cross-department target setting for Marketing employee is forbidden
    await expect(
      crmStore.setSalesTarget({
        userId: TEST_USERS.MARKETING_AAYUSHA,
        periodYear: 2026,
        periodMonth: 12,
        clientsTarget: 3,
        targetAmountNpr: 500000,
        currency: CurrencyCode.NPR,
        setBy: TEST_USERS.SALES_BIKASH,
      })
    ).rejects.toThrow(/FORBIDDEN/);

    // Sales Employee cannot set targets for anyone
    setActivePersona(TEST_USERS.SALES_SITA);
    await expect(
      crmStore.setSalesTarget({
        userId: TEST_USERS.SALES_RAMESH,
        periodYear: 2026,
        periodMonth: 12,
        clientsTarget: 4,
        targetAmountNpr: 600000,
        currency: CurrencyCode.NPR,
        setBy: TEST_USERS.SALES_SITA,
      })
    ).rejects.toThrow();
  });

  it('enforces Employee isolation and Team Lead assignment across reused Digo-CMS modules', async () => {
    const supportLead = {
      id: TEST_USERS.OPS_NITESH,
      email: 'nitesh@digosolution.com',
      full_name: 'Er. Nitesh Regmi',
      role: 'ops' as const,
      org_role: 'team_lead' as const,
      status: 'active' as const,
    };
    const supportEmployee = {
      id: 'emp-sup-99',
      email: 'emp.sup@digosolution.com',
      full_name: 'Support Rep',
      role: 'support' as const,
      org_role: 'employee' as const,
      status: 'active' as const,
    };
    const hrLead = {
      id: TEST_USERS.HR_PRAKASH,
      email: 'prakash@digosolution.com',
      full_name: 'Prakash HR',
      role: 'hr' as const,
      org_role: 'team_lead' as const,
      status: 'active' as const,
    };
    const hrEmployee = {
      id: 'emp-hr-99',
      email: 'emp.hr@digosolution.com',
      full_name: 'HR Rep',
      role: 'hr' as const,
      org_role: 'employee' as const,
      status: 'active' as const,
    };

    const cmsDb = loadCmsDb();
    cmsDb.careerApplications.push({
      id: 'app-test-1',
      career_id: 'car-test-1',
      full_name: 'Applicant One',
      email: 'applicant@example.com',
      phone: '+9779800000000',
      cv_url: 'https://example.com/cv.pdf',
      status: 'New',
      assigned_to: null,
      created_at: new Date().toISOString(),
      careers: { title: 'Cloud Engineer' },
    });
    saveCmsDb(cmsDb);

    // Unassigned employee sees zero support/HR queue items initially
    expect(await cmsService.listSupportTickets(supportEmployee)).toEqual([]);
    expect(await cmsService.listConsultations(supportEmployee)).toEqual([]);
    expect(await cmsService.listProductQueries(supportEmployee)).toEqual([]);
    expect(await cmsService.listCareerApplications(undefined, hrEmployee)).toEqual([]);

    // Team Leads can inspect queues & assign individual items
    const tickets = await cmsService.listSupportTickets(supportLead);
    const apps = await cmsService.listCareerApplications(undefined, hrLead);
    expect(tickets.length).toBeGreaterThan(0);
    expect(apps.length).toBeGreaterThan(0);

    await cmsService.assignSupportTicket(
      tickets[0].id,
      {
        assignedTo: supportEmployee.id,
        assignedName: supportEmployee.full_name,
        assignedEmail: supportEmployee.email,
      },
      supportLead
    );
    await cmsService.assignCareerApplication(
      apps[0].id,
      {
        assignedTo: hrEmployee.id,
        assignedName: hrEmployee.full_name,
        assignedEmail: hrEmployee.email,
      },
      hrLead
    );

    const visibleTicketsForEmp = await cmsService.listSupportTickets(supportEmployee);
    expect(visibleTicketsForEmp.map((t) => t.id)).toEqual([tickets[0].id]);

    const visibleAppsForEmp = await cmsService.listCareerApplications(undefined, hrEmployee);
    expect(visibleAppsForEmp.map((a) => a.id)).toEqual([apps[0].id]);

    // Employees cannot delete, reassign, or direct-publish blogs
    await expect(
      cmsService.assignSupportTicket(
        tickets[0].id,
        { assignedTo: null, assignedEmail: null, assignedName: null },
        supportEmployee
      )
    ).rejects.toThrow(/FORBIDDEN/);

    const mktEmployee = {
      id: 'emp-mkt-99',
      email: 'emp.mkt@digosolution.com',
      full_name: 'Marketing Rep',
      role: 'marketing' as const,
      org_role: 'employee' as const,
      status: 'active' as const,
    };
    const mktLead = {
      id: TEST_USERS.MARKETING_AAYUSHA,
      email: 'aayusha@digosolution.com',
      full_name: 'Aayusha Marketing',
      role: 'marketing' as const,
      org_role: 'team_lead' as const,
      status: 'active' as const,
    };

    expect(resolvePermissions(mktLead).has(PERMISSIONS.TARGET_MANAGE)).toBe(true);

    await expect(
      cmsService.saveBlog(
        {
          title: 'Employee Direct Publish Test',
          slug: 'employee-direct-publish-test',
          content: '<p>Draft body</p>',
          category: 'Product Updates',
          status: 'published',
          featured_image_url: '',
          meta_title: 'Meta',
          meta_description: 'Desc',
          author_name: 'Marketing Rep',
          show_on_solution: true,
          show_on_academy: false,
        },
        mktEmployee
      )
    ).rejects.toThrow(/PERMISSION_DENIED/);

    const empDraft = await cmsService.saveBlog(
      {
        title: 'Employee Own Draft',
        slug: 'employee-own-draft',
        content: '<p>Draft body</p>',
        category: 'Product Updates',
        status: 'draft',
        featured_image_url: '',
        meta_title: 'Meta',
        meta_description: 'Desc',
        author_name: 'Marketing Rep',
        author_id: mktEmployee.id,
        author_email: mktEmployee.email,
        show_on_solution: true,
        show_on_academy: false,
      },
      mktEmployee
    );
    expect(empDraft.status).toBe('draft');

    // Employee sees only their own blog draft, and cannot delete
    const empBlogs = await cmsService.listBlogs(mktEmployee);
    expect(empBlogs.map((b) => b.id)).toEqual([empDraft.id]);
    await expect(cmsService.deleteBlog(empDraft.id, mktEmployee)).rejects.toThrow(/FORBIDDEN/);

    // Marketing Team Lead can publish
    const leadPublished = await cmsService.saveBlog(
      {
        id: empDraft.id,
        title: 'Employee Own Draft',
        slug: 'employee-own-draft',
        content: '<p>Published body</p>',
        category: 'Product Updates',
        status: 'published',
        featured_image_url: '',
        meta_title: 'Meta',
        meta_description: 'Desc',
        author_name: 'Marketing Rep',
        show_on_solution: true,
        show_on_academy: false,
      },
      mktLead
    );
    expect(leadPublished.status).toBe('published');
  });
});
