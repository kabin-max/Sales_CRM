import { beforeEach, describe, expect, it } from 'vitest';
import type { Profile } from '@/types/crm';
import { cmsService } from '../cmsService';
import {
  canAssignThisInquiry,
  evaluateInquiryAssignment,
  inquiryAssigneeOptions,
} from '../inquiryAssignment';
import { validateTeamLeadInquiryAssignment } from '../../../server/cmsBridge';
import { seedCmsTestState } from './testFixtures';

const person = (
  id: string,
  role: Profile['role'],
  org_role: Profile['org_role'] = 'employee',
  status: Profile['status'] = 'active'
): Profile =>
  ({
    id,
    email: `${id}@digo.com.np`,
    full_name: id,
    fullName: id,
    role,
    department_code: role,
    org_role,
    status,
  }) as unknown as Profile;

const supportTl = person('sup-tl', 'support', 'team_lead');
const supportRep = person('sup-rep', 'support');
const salesTl = person('sales-tl', 'sales', 'team_lead');
const salesRep = person('sales-rep', 'sales');
const hrTl = person('hr-tl', 'hr', 'team_lead');
const admin = person('admin-1', 'admin', 'admin');
const directory = [supportTl, supportRep, salesTl, salesRep, hrTl, admin];

describe('inquiry assignment rules', () => {
  it('lets a team lead assign within their own department without a reason', () => {
    expect(evaluateInquiryAssignment(supportTl, supportRep).kind).toBe('department');
    expect(evaluateInquiryAssignment(salesTl, salesRep).kind).toBe('department');
  });

  it('requires a reason to transfer to another inquiry department team lead', () => {
    expect(() => evaluateInquiryAssignment(supportTl, salesTl)).toThrow(/reason is required/);
    expect(() => evaluateInquiryAssignment(supportTl, salesTl, '   ')).toThrow(/reason is required/);
    const decision = evaluateInquiryAssignment(supportTl, salesTl, 'Pricing request');
    expect(decision).toMatchObject({ kind: 'transfer', fromDepartment: 'support', toDepartment: 'sales' });
  });

  it('blocks assigning to another department employee or a non-inquiry team lead', () => {
    expect(() => evaluateInquiryAssignment(supportTl, salesRep, 'x')).toThrow(/FORBIDDEN/);
    expect(() => evaluateInquiryAssignment(supportTl, hrTl, 'x')).toThrow(/FORBIDDEN/);
  });

  it('blocks employees and inactive targets, and only manage team leads may unassign', () => {
    expect(() => evaluateInquiryAssignment(salesRep, salesRep)).toThrow(/FORBIDDEN/);
    expect(() =>
      evaluateInquiryAssignment(supportTl, person('gone', 'support', 'employee', 'inactive' as Profile['status']))
    ).toThrow(/active users/);
    expect(evaluateInquiryAssignment(supportTl, null).kind).toBe('unassign');
    expect(() => evaluateInquiryAssignment(salesTl, null)).toThrow(/FORBIDDEN/);
  });

  it('lets admins assign anyone without a reason', () => {
    expect(evaluateInquiryAssignment(admin, hrTl).kind).toBe('admin');
  });

  it('scopes a sales team lead to inquiries held by their own team', () => {
    expect(canAssignThisInquiry(salesTl, { assigned_to: salesRep.id }, directory)).toBe(true);
    expect(canAssignThisInquiry(salesTl, { assigned_to: supportRep.id }, directory)).toBe(false);
    expect(canAssignThisInquiry(supportTl, { assigned_to: salesRep.id }, directory)).toBe(true);
  });

  it('offers own-department members plus the other inquiry team leads', () => {
    const options = inquiryAssigneeOptions(supportTl, directory);
    expect(options.ownDepartment.map((p) => p.id).sort()).toEqual(['sup-rep', 'sup-tl']);
    expect(options.otherTeamLeads.map((p) => p.id)).toEqual(['sales-tl']);
  });
});

describe('inquiry transfer through the service', () => {
  beforeEach(() => {
    seedCmsTestState();
  });

  it('stores the reason, and the receiving team lead can hand it to their rep', async () => {
    const [inquiry] = await cmsService.listInquiries(supportTl, { profiles: directory });
    expect(inquiry).toBeDefined();

    await expect(
      cmsService.assignInquiry(inquiry, { target: salesTl, profiles: directory }, supportTl)
    ).rejects.toThrow(/reason is required/);

    const written = await cmsService.assignInquiry(
      inquiry,
      { target: salesTl, reason: 'Customer wants a quote', profiles: directory },
      supportTl
    );
    expect(written).toMatchObject({
      assigned_to: salesTl.id,
      transfer_reason: 'Customer wants a quote',
      transferred_by: supportTl.id,
      transferred_from_department: 'support',
    });

    const salesTlView = await cmsService.listInquiries(salesTl, { profiles: directory });
    const received = salesTlView.find((i) => i.id === inquiry.id);
    expect(received?.transfer_reason).toBe('Customer wants a quote');

    await cmsService.assignInquiry(received!, { target: salesRep, profiles: directory }, salesTl);
    const afterHandoff = await cmsService.listInquiries(salesTl, { profiles: directory });
    expect(afterHandoff.find((i) => i.id === inquiry.id)?.assigned_to).toBe(salesRep.id);
    expect((await cmsService.listInquiries(salesRep)).map((i) => i.id)).toEqual([inquiry.id]);
  });
});

describe('bridge team-lead inquiry check', () => {
  const actor = {
    id: 'sup-tl',
    email: 'sup-tl@digo.com.np',
    fullName: 'sup-tl',
    departmentCode: 'support',
    orgRole: 'team_lead' as const,
    status: 'active',
  };
  const rows = directory as unknown as Array<Record<string, unknown>>;

  it('mirrors the client rules', () => {
    expect(validateTeamLeadInquiryAssignment({ assigned_to: 'sup-rep' }, actor, rows)).toBeNull();
    expect(validateTeamLeadInquiryAssignment({ assigned_to: 'sales-tl' }, actor, rows)).toMatch(/reason/);
    expect(
      validateTeamLeadInquiryAssignment({ assigned_to: 'sales-tl', transfer_reason: 'quote' }, actor, rows)
    ).toBeNull();
    expect(validateTeamLeadInquiryAssignment({ assigned_to: 'sales-rep', transfer_reason: 'x' }, actor, rows)).toMatch(
      /FORBIDDEN/
    );
    expect(
      validateTeamLeadInquiryAssignment({ assigned_to: null }, { ...actor, departmentCode: 'sales' }, rows)
    ).toMatch(/FORBIDDEN/);
  });
});
