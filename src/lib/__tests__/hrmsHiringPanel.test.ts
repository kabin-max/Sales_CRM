/**
 * Interviews and hiring belong to department team leads (plus HR and admins),
 * and a job opening's recruiter / hiring manager flow to its candidates.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { MemoryMailer } from '../../../supabase/functions/_shared/hrms/mailer';
import { isHiringPanelEligible } from '../../../supabase/functions/_shared/hrms/policy';
import { __setHrActorForTests, __setHrTransportForTests, memoryFileStore } from '../hrms/client';
import { hrApi } from '../hrms/api';
import { getVisibleNavItems } from '../rbac/navConfig';
import { canOpenRecruitment } from '../../pages/hr/recruitment/RecruitmentLayout';
import type { DirectoryProfile } from '../../../supabase/functions/_shared/hrms/types';

const NOW = new Date('2026-12-13T06:00:00Z');
const LATER = '2026-12-20';
const PDF = btoa('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

const people: DirectoryProfile[] = [
  { id: 'admin-1', email: 'admin@digosolution.com', full_name: 'Admin', department_code: 'admin', org_role: 'admin', status: 'active', job_title: 'CEO', manager_id: null },
  { id: 'hr-lead', email: 'g@digosolution.com', full_name: 'Gita HR Lead', department_code: 'hr', org_role: 'team_lead', status: 'active', job_title: 'HR Manager', manager_id: null },
  { id: 'hr-emp', email: 'h@digosolution.com', full_name: 'Hari Recruiter', department_code: 'hr', org_role: 'employee', status: 'active', job_title: 'Recruiter', manager_id: 'hr-lead' },
  { id: 'hr-emp2', email: 'r@digosolution.com', full_name: 'Rita Recruiter', department_code: 'hr', org_role: 'employee', status: 'active', job_title: 'Recruiter', manager_id: 'hr-lead' },
  { id: 'sup-lead', email: 'm@digosolution.com', full_name: 'Maya Support Lead', department_code: 'support', org_role: 'team_lead', status: 'active', job_title: 'Support Lead', manager_id: null },
  { id: 'sales-lead', email: 's@digosolution.com', full_name: 'Sam Sales Lead', department_code: 'sales', org_role: 'team_lead', status: 'active', job_title: 'Sales Lead', manager_id: null },
  { id: 'sup-emp', email: 'n@digosolution.com', full_name: 'Nabin Support', department_code: 'support', org_role: 'employee', status: 'active', job_title: 'Engineer', manager_id: 'sup-lead' },
];

const as = (id: string) => {
  const p = people.find((x) => x.id === id)!;
  __setHrActorForTests({ id: p.id, email: p.email, full_name: p.full_name, role: p.department_code as never, department_code: p.department_code as never, org_role: p.org_role, status: 'active' });
};

beforeEach(() => {
  const repo = new MemoryHrRepo();
  repo.setDirectory(people);
  let seq = 0;
  __setHrTransportForTests('memory', { repo, mailer: new MemoryMailer(), files: memoryFileStore(), now: () => NOW, randomHex: (n) => (++seq).toString(16).padStart(n * 2, 'a') });
});

async function openJob(extra: Record<string, unknown> = {}) {
  as('hr-lead');
  const dept = await hrApi.saveDepartment(null, { name: 'Support', status: 'active' });
  const body = {
    title: 'Support Engineer',
    department_id: dept.id,
    description: 'Help customers.',
    employment_type: 'full_time',
    positions: 1,
    deadline: LATER,
    work_arrangement: 'onsite',
    hiring_manager_id: 'sup-lead',
    recruiter_id: 'hr-emp',
    ...extra,
  };
  const job = await hrApi.saveJob(null, body);
  await hrApi.jobStatus(job.id, 'publish');
  return { job, body };
}

async function apply(careerId: string, email: string) {
  await hrApi.apply({
    career_id: careerId,
    full_name: email.split('@')[0],
    email,
    phone: '+977 9800000000',
    address: 'Kathmandu',
    education: 'BSc',
    experience: '2 years',
    skills: 'Support',
    cover_letter: 'Hello',
    consent: true,
    cv: { name: 'cv.pdf', type: 'application/pdf', data: PDF },
  });
}

describe('hiring panel: team leads only', () => {
  it('knows who is eligible', () => {
    const by = (id: string) => people.find((p) => p.id === id)!;
    expect(isHiringPanelEligible(by('sup-lead'))).toBe(true);
    expect(isHiringPanelEligible(by('hr-emp'))).toBe(true);
    expect(isHiringPanelEligible(by('admin-1'))).toBe(true);
    expect(isHiringPanelEligible(by('sup-emp'))).toBe(false);
  });

  it('refuses a regular employee as hiring manager or interviewer, and flags eligible people for the pickers', async () => {
    const { job, body } = await openJob();
    await expect(hrApi.saveJob(job.id, { ...body, hiring_manager_id: 'sup-emp', version: job.version })).rejects.toMatchObject({
      status: 422,
      message: expect.stringMatching(/team lead/),
    });
    await apply(job.id, 'a@example.com');
    const [app] = await hrApi.applications();
    await expect(hrApi.action(app.id, { action: 'assign_hiring_manager', hiring_manager_id: 'sup-emp' })).rejects.toMatchObject({ status: 422 });
    await hrApi.action(app.id, { action: 'start_screening' });
    await hrApi.action(app.id, { action: 'screen', decision: 'suitable', notes: 'ok' });
    await hrApi.action(app.id, { action: 'shortlist' });
    const slot = { application_id: app.id, interview_type: 'technical', date: LATER, start_time: '10:00', end_time: '11:00', mode: 'online', meeting_url: 'https://meet.example.com/x' };
    await expect(hrApi.schedule({ ...slot, interviewer_ids: ['sup-emp'] })).rejects.toMatchObject({ status: 422 });
    const iv = await hrApi.schedule({ ...slot, interviewer_ids: ['sales-lead'] });
    expect(iv.interviewer_ids).toEqual(['sales-lead']);

    const panel = Object.fromEntries((await hrApi.people()).map((p) => [p.id, p.hiring_panel]));
    expect(panel).toMatchObject({ 'sup-lead': true, 'sales-lead': true, 'hr-emp': true, 'admin-1': true, 'sup-emp': false });
  });

  it('shows "Interviews & Hiring" to team leads only, and keeps regular employees out of recruitment', () => {
    const ids = (orgRole: 'employee' | 'team_lead') => getVisibleNavItems(new Set<string>(['leave.apply']), { orgRole, isAdmin: false }).map((i) => i.id);
    expect(ids('team_lead')).toContain('common-hiring');
    expect(ids('employee')).not.toContain('common-hiring');

    const me = (can: Partial<Record<'manage_recruitment' | 'administer_hr' | 'final_approve' | 'finance' | 'admin', boolean>>) => ({
      profile_id: 'x',
      email: 'x',
      name: 'x',
      roles: [],
      can: { manage_recruitment: false, administer_hr: false, final_approve: false, finance: false, admin: false, ...can },
    });
    expect(canOpenRecruitment(me({}), false)).toBe(false);
    expect(canOpenRecruitment(me({}), true)).toBe(true);
    expect(canOpenRecruitment(me({ manage_recruitment: true }), false)).toBe(true);
    expect(canOpenRecruitment(me({ final_approve: true }), false)).toBe(true);
  });
});

describe('job opening assignments flow to candidates', () => {
  it('copies the job recruiter and hiring manager, follows later job changes, and keeps manual reassignments', async () => {
    const { job, body } = await openJob();
    await apply(job.id, 'a@example.com');
    await apply(job.id, 'b@example.com');
    as('hr-lead');
    let apps = await hrApi.applications();
    for (const a of apps) {
      expect(a).toMatchObject({ recruiter_id: 'hr-emp', recruiter_name: 'Hari Recruiter', hiring_manager_id: 'sup-lead', hiring_manager_name: 'Maya Support Lead', recruiter_from_job: true, hiring_manager_from_job: true });
    }
    // Candidate B gets its own hiring manager.
    const b = apps.find((a) => a.email === 'b@example.com')!;
    await hrApi.action(b.id, { action: 'assign_hiring_manager', hiring_manager_id: 'sales-lead' });

    // The job changes both people.
    const current = (await hrApi.jobs()).find((j) => j.id === job.id)!;
    await hrApi.saveJob(job.id, { ...body, recruiter_id: 'hr-emp2', hiring_manager_id: 'hr-lead', version: current.version });

    apps = await hrApi.applications();
    const a2 = apps.find((a) => a.email === 'a@example.com')!;
    const b2 = apps.find((a) => a.email === 'b@example.com')!;
    expect(a2).toMatchObject({ recruiter_id: 'hr-emp2', hiring_manager_id: 'hr-lead', recruiter_from_job: true, hiring_manager_from_job: true });
    expect(b2).toMatchObject({ recruiter_id: 'hr-emp2', hiring_manager_id: 'sales-lead', hiring_manager_from_job: false });

    const detail = await hrApi.application(a2.id);
    expect(detail.events.some((e) => /Hiring manager updated from the job opening: Gita HR Lead/.test(e.summary))).toBe(true);
    as('hr-emp2');
    expect((await hrApi.notifications()).some((n) => n.type === 'hr.application.assigned')).toBe(true);
  });

  it('fills candidates with no owner when the job gets one, and never clears an owner when the job drops one', async () => {
    const { job, body } = await openJob({ hiring_manager_id: null, recruiter_id: null });
    await apply(job.id, 'a@example.com');
    as('hr-lead');
    let [a] = await hrApi.applications();
    expect(a).toMatchObject({ recruiter_id: null, hiring_manager_id: null });
    let current = (await hrApi.jobs()).find((j) => j.id === job.id)!;
    await hrApi.saveJob(job.id, { ...body, hiring_manager_id: 'sup-lead', recruiter_id: 'hr-emp', version: current.version });
    [a] = await hrApi.applications();
    expect(a).toMatchObject({ recruiter_id: 'hr-emp', hiring_manager_id: 'sup-lead' });
    current = (await hrApi.jobs()).find((j) => j.id === job.id)!;
    await hrApi.saveJob(job.id, { ...body, hiring_manager_id: null, recruiter_id: null, version: current.version });
    [a] = await hrApi.applications();
    expect(a).toMatchObject({ recruiter_id: 'hr-emp', hiring_manager_id: 'sup-lead', recruiter_from_job: false });
  });
});
