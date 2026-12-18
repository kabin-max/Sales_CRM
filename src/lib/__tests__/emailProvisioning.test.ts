import { beforeEach, describe, expect, it } from 'vitest';
import { crmService, generateSecurePassword } from '../crmStore';
import { TEST_USERS, seedCrmTestState } from './testFixtures';

describe('HR -> Admin Employee Email Provisioning Workflow', () => {
  beforeEach(async () => {
    await seedCrmTestState();
  });

  it('allows HR to submit Employee Name, New Company Email, and Personal Email and Admin to provision with random password and welcome mail', async () => {
    // 1. HR submits a request for a new hire with all 3 required fields
    const req = await crmService.createEmailProvisioningRequest(TEST_USERS.HR_PRAKASH, {
      fullName: 'Nabin Adhikari',
      requestedCompanyEmail: 'nabin.adhikari@digosolution.com',
      personalEmail: 'nabin.adhikari@gmail.com',
      departmentCode: 'marketing',
      jobTitle: 'Content Strategist',
      phone: '+977 9801234567',
      notes: 'Joining Monday',
    });

    expect(req.status).toBe('pending');
    expect(req.department_code).toBe('marketing');
    expect(req.requested_company_email).toBe('nabin.adhikari@digosolution.com');
    expect(req.personal_email).toBe('nabin.adhikari@gmail.com');

    // 2. Admin sees the pending request with HR's requested company email & personal email
    const pendingForAdmin = await crmService.listEmailProvisioningRequests(TEST_USERS.ADMIN_AARAV, 'pending');
    const adminRow = pendingForAdmin.find((r) => r.id === req.id);
    expect(adminRow).toBeDefined();
    expect(adminRow?.requested_company_email).toBe('nabin.adhikari@digosolution.com');

    // 3. Admin generates a random password and provisions the company email
    const tempPassword = generateSecurePassword(14);
    expect(tempPassword.length).toBeGreaterThanOrEqual(14);

    const result = await crmService.provisionEmployeeEmail(TEST_USERS.ADMIN_AARAV, {
      requestId: req.id,
      companyEmail: adminRow!.requested_company_email!,
      password: tempPassword,
      fullName: req.full_name,
      personalEmail: req.personal_email,
      departmentCode: req.department_code,
      jobTitle: req.job_title ?? undefined,
      phone: req.phone ?? undefined,
    });

    expect(result.companyEmail).toBe('nabin.adhikari@digosolution.com');
    expect(result.personalEmail).toBe('nabin.adhikari@gmail.com');
    expect(result.departmentCode).toBe('marketing');
    expect(result.welcomeEmailStatus).toBe('not_sent');
    expect(result.profile.status).toBe('active');
    expect(result.profile.role).toBe('marketing');

    // 4. Request is marked provisioned & employee appears in directory
    const allRequests = await crmService.listEmailProvisioningRequests(TEST_USERS.ADMIN_AARAV);
    const updatedReq = allRequests.find((r) => r.id === req.id);
    expect(updatedReq?.status).toBe('provisioned');
    expect(updatedReq?.provisioned_email).toBe('nabin.adhikari@digosolution.com');
    expect(updatedReq?.welcome_email_status).toBe('not_sent');

    const profiles = await crmService.listProfiles(TEST_USERS.ADMIN_AARAV);
    expect(profiles.some((p) => p.email === 'nabin.adhikari@digosolution.com' && p.role === 'marketing')).toBe(true);
  });

  it('forbids non-HR/non-Admin users from creating or listing email requests', async () => {
    await expect(
      crmService.createEmailProvisioningRequest(TEST_USERS.SALES_SITA, {
        fullName: 'Unauthorized Hire',
        requestedCompanyEmail: 'unauth@digosolution.com',
        personalEmail: 'unauth@gmail.com',
        departmentCode: 'sales',
      })
    ).rejects.toThrow(/FORBIDDEN/);

    await expect(
      crmService.listEmailProvisioningRequests(TEST_USERS.SALES_SITA)
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('forbids HR from provisioning company email accounts directly (Admin only)', async () => {
    const req = await crmService.createEmailProvisioningRequest(TEST_USERS.HR_PRAKASH, {
      fullName: 'Kiran Thapa',
      requestedCompanyEmail: 'kiran.thapa@digosolution.com',
      personalEmail: 'kiran.thapa@gmail.com',
      departmentCode: 'support',
    });

    await expect(
      crmService.provisionEmployeeEmail(TEST_USERS.HR_PRAKASH, {
        requestId: req.id,
        companyEmail: 'kiran.thapa@digosolution.com',
        password: generateSecurePassword(14),
        fullName: req.full_name,
        personalEmail: req.personal_email,
        departmentCode: 'support',
      })
    ).rejects.toThrow(/FORBIDDEN/);
  });

  it('enforces company email domain on both HR request and Admin provisioning, and rejects duplicates or weak passwords', async () => {
    await expect(
      crmService.createEmailProvisioningRequest(TEST_USERS.HR_PRAKASH, {
        fullName: 'Bad Domain Hire',
        requestedCompanyEmail: 'bad@gmail.com',
        personalEmail: 'bad@gmail.com',
        departmentCode: 'sales',
      })
    ).rejects.toThrow(/DOMAIN_NOT_ALLOWED/);

    await expect(
      crmService.provisionEmployeeEmail(TEST_USERS.ADMIN_AARAV, {
        companyEmail: 'someone@gmail.com',
        password: generateSecurePassword(14),
        fullName: 'External User',
        personalEmail: 'someone@gmail.com',
        departmentCode: 'sales',
      })
    ).rejects.toThrow(/DOMAIN_NOT_ALLOWED/);

    await expect(
      crmService.provisionEmployeeEmail(TEST_USERS.ADMIN_AARAV, {
        companyEmail: 'sita.sharma@digosolution.com',
        password: generateSecurePassword(14),
        fullName: 'Duplicate Sita',
        personalEmail: 'sita.personal@gmail.com',
        departmentCode: 'sales',
      })
    ).rejects.toThrow(/already registered/i);

    await expect(
      crmService.provisionEmployeeEmail(TEST_USERS.ADMIN_AARAV, {
        companyEmail: 'new.person@digosolution.com',
        password: 'short',
        fullName: 'New Person',
        personalEmail: 'new.person@gmail.com',
        departmentCode: 'sales',
      })
    ).rejects.toThrow(/at least 10 characters/i);
  });

  it('supports rejecting and cancelling pending requests', async () => {
    const req1 = await crmService.createEmailProvisioningRequest(TEST_USERS.HR_PRAKASH, {
      fullName: 'Reject Candidate',
      requestedCompanyEmail: 'reject.me@digosolution.com',
      personalEmail: 'reject.me@gmail.com',
      departmentCode: 'finance',
    });
    const rejected = await crmService.rejectEmailProvisioningRequest(
      TEST_USERS.ADMIN_AARAV,
      req1.id,
      'Offer withdrawn'
    );
    expect(rejected.status).toBe('rejected');
    expect(rejected.rejection_reason).toBe('Offer withdrawn');

    const req2 = await crmService.createEmailProvisioningRequest(TEST_USERS.HR_PRAKASH, {
      fullName: 'Cancel Candidate',
      requestedCompanyEmail: 'cancel.me@digosolution.com',
      personalEmail: 'cancel.me@gmail.com',
      departmentCode: 'hr',
    });
    const cancelled = await crmService.cancelEmailProvisioningRequest(TEST_USERS.HR_PRAKASH, req2.id);
    expect(cancelled.status).toBe('cancelled');
  });

  it('allows Admin to add a team user directly with or without personal email, and forbids non-Admins', async () => {
    const addedWithoutPersonal = await crmService.addTeamUser(TEST_USERS.ADMIN_AARAV, {
      fullName: 'Roshni Gurung',
      companyEmail: 'roshni.gurung@digosolution.com',
      password: generateSecurePassword(14),
      departmentCode: 'finance',
      jobTitle: 'Finance Analyst',
    });

    expect(addedWithoutPersonal.companyEmail).toBe('roshni.gurung@digosolution.com');
    expect(addedWithoutPersonal.departmentCode).toBe('finance');
    expect(addedWithoutPersonal.welcomeEmailStatus).toBe('not_sent');
    expect(addedWithoutPersonal.profile.status).toBe('active');

    const addedWithPersonal = await crmService.addTeamUser(TEST_USERS.ADMIN_AARAV, {
      fullName: 'Suman Rai',
      companyEmail: 'suman.rai@digosolution.com',
      password: generateSecurePassword(14),
      departmentCode: 'sales',
      personalEmail: 'suman.personal@gmail.com',
    });
    expect(addedWithPersonal.welcomeEmailStatus).toBe('not_sent');

    await expect(
      crmService.addTeamUser(TEST_USERS.HR_PRAKASH, {
        fullName: 'Unauthorized Add',
        companyEmail: 'unauth.add@digosolution.com',
        password: generateSecurePassword(14),
        departmentCode: 'sales',
      })
    ).rejects.toThrow(/FORBIDDEN/);
  });
});
