import { beforeEach, describe, expect, it } from 'vitest';
import { crmService, crmStore, setAuthenticatedActorProfile } from '@/lib/crmStore';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

function setActor(userId: string) {
  window.localStorage.setItem('digo_sales_crm_active_user_v1', userId);
  const db = crmStore.loadLocalDb();
  const profile = db.profiles.find((p) => p.id === userId);
  if (!profile) throw new Error(`Missing test profile ${userId}`);
  setAuthenticatedActorProfile(profile);
}

describe('Backend enforcement: HR hire requests and HR-only leave', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await seedCrmTestState();
  });

  it('allows an HR employee (not just HR Team Lead) to submit and list hire requests', async () => {
    const db = crmStore.loadLocalDb();
    const hr = db.profiles.find((p) => p.id === TEST_USERS.HR_PRAKASH)!;
    hr.org_role = 'employee';
    crmStore.saveLocalDb(db);
    setActor(hr.id);

    const req = await crmService.createEmailProvisioningRequest(hr.id, {
      fullName: 'New HR Hire',
      requestedCompanyEmail: 'newhire@digosolution.com',
      personalEmail: 'newhire@example.com',
      departmentCode: 'sales',
    });
    expect(req.status).toBe('pending');

    const requests = await crmService.listEmailProvisioningRequests(hr.id);
    expect(requests.some((r) => r.id === req.id)).toBe(true);
  });

  it('blocks non-HR employees from submitting or listing hire requests', async () => {
    setActor(TEST_USERS.SALES_SITA);
    await expect(
      crmService.createEmailProvisioningRequest(TEST_USERS.SALES_SITA, {
        fullName: 'Unauthorized Hire',
        requestedCompanyEmail: 'unauthorized@digosolution.com',
        personalEmail: 'unauthorized@example.com',
        departmentCode: 'sales',
      }),
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(
      crmService.listEmailProvisioningRequests(TEST_USERS.SALES_SITA),
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('blocks Sales Team Leads and other non-HR roles from approving leave', async () => {
    setActor(TEST_USERS.SALES_SITA);
    const leave = await crmStore.createWorkspaceLeaveRequest({
      type: 'Annual Leave',
      startDate: '2026-12-20',
      endDate: '2026-12-20',
      reason: 'Family event',
    });

    setActor(TEST_USERS.SALES_RAMESH);
    await expect(crmStore.decideWorkspaceLeaveRequest(leave.id, 'approved')).rejects.toThrow(
      /FORBIDDEN/,
    );

    setActor(TEST_USERS.MARKETING_AAYUSHA);
    await expect(crmStore.decideWorkspaceLeaveRequest(leave.id, 'approved')).rejects.toThrow(
      /FORBIDDEN/,
    );
  });

  it('allows an HR employee to see all leave requests for approval', async () => {
    setActor(TEST_USERS.SALES_SITA);
    await crmStore.createWorkspaceLeaveRequest({
      type: 'Annual Leave',
      startDate: '2026-12-20',
      endDate: '2026-12-20',
      reason: 'Family event',
    });

    setActor(TEST_USERS.SALES_BIKASH);
    await crmStore.createWorkspaceLeaveRequest({
      type: 'Sick Leave',
      startDate: '2026-12-21',
      endDate: '2026-12-21',
      reason: 'Medical appointment',
    });

    const db = crmStore.loadLocalDb();
    const hr = db.profiles.find((p) => p.id === TEST_USERS.HR_PRAKASH)!;
    hr.org_role = 'employee';
    crmStore.saveLocalDb(db);
    setActor(hr.id);

    const queue = await crmStore.getWorkspaceLeaveRequests();
    expect(queue.length).toBeGreaterThanOrEqual(2);
  });

  it('allows an HR employee to approve leave for another department', async () => {
    setActor(TEST_USERS.SALES_SITA);
    const leave = await crmStore.createWorkspaceLeaveRequest({
      type: 'Annual Leave',
      startDate: '2026-12-20',
      endDate: '2026-12-21',
      reason: 'Family event',
    });

    const db = crmStore.loadLocalDb();
    const hr = db.profiles.find((p) => p.id === TEST_USERS.HR_PRAKASH)!;
    hr.org_role = 'employee';
    crmStore.saveLocalDb(db);
    setActor(hr.id);

    const decided = await crmStore.decideWorkspaceLeaveRequest(leave.id, 'approved');
    expect(decided.status).toBe('approved');
    expect(decided.decidedBy).toBe(hr.id);
  });

  it('blocks HR from approving their own leave request', async () => {
    const db = crmStore.loadLocalDb();
    const hr = db.profiles.find((p) => p.id === TEST_USERS.HR_PRAKASH)!;
    hr.org_role = 'employee';
    crmStore.saveLocalDb(db);
    setActor(hr.id);

    const leave = await crmStore.createWorkspaceLeaveRequest({
      type: 'Sick Leave',
      startDate: '2026-12-22',
      endDate: '2026-12-22',
      reason: 'Medical appointment',
    });

    await expect(crmStore.decideWorkspaceLeaveRequest(leave.id, 'approved')).rejects.toThrow(
      /FORBIDDEN/,
    );
  });
});