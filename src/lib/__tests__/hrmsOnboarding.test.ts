/**
 * HRMS onboarding — accepted offer → new hire's secure link → HR review →
 * company-account request in the existing new-hire path → linked employee.
 * Also: sensitive data is masked, HR-admin only, logged; no duplicate employee.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { MemoryMailer } from '../../../supabase/functions/_shared/hrms/mailer';
import { __setHrActorForTests, __setHrTransportForTests, memoryFileStore } from '../hrms/client';
import { hrApi } from '../hrms/api';
import type { DirectoryProfile } from '../../../supabase/functions/_shared/hrms/types';

const NOW = new Date('2026-12-13T06:00:00Z');
const LATER = '2026-12-20';
const people: DirectoryProfile[] = [
  { id: 'admin-1', email: 'admin@digosolution.com', full_name: 'Admin Approver', department_code: 'admin', org_role: 'admin', status: 'active', job_title: 'CEO', manager_id: null },
  { id: 'hr-lead', email: 'g@digosolution.com', full_name: 'Gita HR Lead', department_code: 'hr', org_role: 'team_lead', status: 'active', job_title: 'HR Manager', manager_id: null },
  { id: 'hr-emp', email: 'h@digosolution.com', full_name: 'Hari Recruiter', department_code: 'hr', org_role: 'employee', status: 'active', job_title: 'Recruiter', manager_id: 'hr-lead' },
  { id: 'eng-1', email: 'n@digosolution.com', full_name: 'Nabin Engineer', department_code: 'support', org_role: 'team_lead', status: 'active', job_title: 'Senior Engineer', manager_id: null },
  { id: 'mgr-1', email: 'm@digosolution.com', full_name: 'Maya Eng Manager', department_code: 'support', org_role: 'team_lead', status: 'active', job_title: 'Engineering Manager', manager_id: null },
];
const as = (id: string) => {
  const p = people.find((x) => x.id === id)!;
  __setHrActorForTests({ id: p.id, email: p.email, full_name: p.full_name, role: p.department_code as never, department_code: p.department_code as never, org_role: p.org_role, status: 'active' });
};
const PDF = btoa('%PDF-1.4\n%%EOF');
const PNG = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) + 'data');

let repo: MemoryHrRepo;
let mailer: MemoryMailer;
let seq = 0;

beforeEach(async () => {
  repo = new MemoryHrRepo();
  repo.setDirectory(people);
  for (const code of ['admin', 'marketing', 'hr', 'sales', 'finance', 'support']) await repo.insert('departments', { id: `dept-${code}`, code, name: code });
  mailer = new MemoryMailer();
  seq = 0;
  __setHrTransportForTests('memory', { repo, mailer, files: memoryFileStore(), now: () => NOW, randomHex: (n) => (++seq).toString(16).padStart(n * 2, 'b') });
});

const linkFrom = (subjectStart: string, kind: 'offer' | 'onboarding') => {
  const m = [...mailer.sent].reverse().find((x) => x.subject.startsWith(subjectStart))!;
  return new RegExp(`/${kind}/([a-f0-9]{64})`).exec(m.text)![1];
};

/** Runs recruitment until the candidate has accepted the offer. */
async function acceptedCandidate(): Promise<string> {
  as('hr-lead');
  const dept = await hrApi.saveDepartment(null, { name: 'Software Development', workspace_department_code: 'support' } as never);
  const job = await hrApi.saveJob(null, { title: 'Software Engineer', department_id: dept.id, description: 'Build.', employment_type: 'full_time', positions: 1, work_arrangement: 'onsite', hiring_manager_id: 'mgr-1' });
  await hrApi.jobStatus(job.id, 'publish');
  await hrApi.apply({
    career_id: job.id, full_name: 'Sita Sharma', email: 'sita@example.com', phone: '+977 9800000000', address: 'Lalitpur', education: 'BSc',
    experience: '3y', skills: 'TS', cover_letter: 'Hi', consent: true, cv: { name: 'cv.pdf', type: 'application/pdf', data: PDF },
  });
  as('hr-emp');
  const appId = (await hrApi.applications())[0].id;
  await hrApi.action(appId, { action: 'start_screening' });
  await hrApi.action(appId, { action: 'screen', decision: 'suitable', notes: 'ok' });
  await hrApi.action(appId, { action: 'shortlist' });
  const iv = await hrApi.schedule({ application_id: appId, interview_type: 'technical', date: '2026-12-13', start_time: '09:00', end_time: '10:00', mode: 'offline', location: 'HQ', interviewer_ids: ['eng-1'] });
  as('eng-1');
  await hrApi.evaluate(iv.id, { scores: { technical_knowledge: 4, problem_solving: 4, practical_skills: 4, relevant_experience: 4, communication: 4, overall_suitability: 4 }, feedback: 'f', strengths: 's', weaknesses: 'w', recommendation: 'select' });
  as('mgr-1');
  await hrApi.hmDecision(appId, { decision: 'recommend_select', justification: 'yes', proposed_compensation: { currency: 'NPR', basic_salary: 90000, allowances: [], notes: null } });
  as('hr-emp');
  const defaults = await hrApi.offerDefaults(appId);
  const offer = await hrApi.createOffer(appId, { ...defaults, joining_date: '2027-01-05', expiry_date: LATER, signatory_name: 'Gita' });
  await hrApi.offerWorkflow(offer.id, { action: 'submit' });
  as('admin-1');
  await hrApi.offerWorkflow(offer.id, { action: 'approve' });
  as('hr-emp');
  await hrApi.offerWorkflow(offer.id, { action: 'send' });
  await hrApi.respondOffer(linkFrom('Offer of employment', 'offer'), { response: 'accepted', full_name: 'Sita Sharma' });
  return appId;
}

const PERSONAL = {
  date_of_birth: '1998-04-02', gender: 'female', marital_status: 'single', permanent_address: 'Lalitpur-3', current_address: 'Kathmandu',
  personal_phone: '+977 9800000001', emergency_contact_name: 'Ram Sharma', emergency_contact_relation: 'Father', emergency_contact_phone: '+977 9800000002',
};
const SENSITIVE = {
  citizenship_no: '27-01-75-01234', citizenship_issue_district: 'Lalitpur', pan_no: '123456789',
  bank_name: 'Nabil Bank', bank_branch: 'Pulchowk', bank_account_name: 'Sita Sharma', bank_account_no: '0123456789012',
};

describe('HRMS onboarding', () => {
  it('takes an accepted candidate to a linked employee without creating anyone twice', async () => {
    const appId = await acceptedCandidate();
    as('hr-emp');

    // HR starts onboarding with defaults from the offer and job
    const d = await hrApi.onboardingDefaults(appId);
    expect(d).toMatchObject({ joining_date: '2027-01-05', workspace_department_code: 'support', manager_id: 'mgr-1' });
    const started = await hrApi.startOnboarding(appId, { ...d, requested_company_email: 'sita.sharma@digosolution.com' });
    expect(started.onboarding_code).toMatch(/^ONB-2026-\d{4}$/);
    expect(started).not.toHaveProperty('token_hash');
    await expect(hrApi.startOnboarding(appId, d)).rejects.toMatchObject({ code: 'ONBOARDING_EXISTS' });
    const token = linkFrom('Complete your onboarding', 'onboarding');

    // Offer and onboarding links reach the candidate only, never the staff-visible history
    const saved = await repo.list<{ subject: string; body_text: string }>('hr_email_messages', { application_id: appId });
    expect(saved.some((e) => e.body_text.includes('/onboarding/[link removed]'))).toBe(true);
    expect(saved.some((e) => e.body_text.includes('/offer/[link removed]'))).toBe(true);
    expect(JSON.stringify(saved)).not.toMatch(/[a-f0-9]{64}/i);
    const detail = await hrApi.application(appId);
    expect(detail.emails.length).toBeGreaterThan(0);
    for (const e of detail.emails) expect(e).not.toHaveProperty('body_text');

    // The new hire fills in the form through the secure link
    let pub = await hrApi.publicOnboarding(token);
    expect(pub.editable).toBe(true);
    expect(pub.missing.length).toBeGreaterThan(5);
    await expect(hrApi.submitOnboarding(token)).rejects.toMatchObject({ code: 'INCOMPLETE' });
    await expect(hrApi.savePublicOnboarding(token, { pan_no: '12AB' })).rejects.toMatchObject({ status: 422 });
    pub = await hrApi.savePublicOnboarding(token, { ...PERSONAL, ...SENSITIVE });
    // identifiers never come back over the link
    expect(JSON.stringify(pub)).not.toContain('123456789');
    expect(JSON.stringify(pub)).not.toContain('27-01-75-01234');
    expect(pub.sensitive_on_file.pan_no).toBe(true);
    // a blank value keeps what is on file
    pub = await hrApi.savePublicOnboarding(token, { pan_no: '' });
    expect(pub.sensitive_on_file.pan_no).toBe(true);

    await expect(hrApi.uploadOnboardingDocument(token, 'photo', { name: 'x.exe', type: 'application/x-msdownload', data: btoa('MZ') })).rejects.toMatchObject({ status: 422 });
    await expect(hrApi.uploadOnboardingDocument(token, 'photo', { name: 'fake.png', type: 'image/png', data: PDF })).rejects.toMatchObject({ status: 422 });
    for (const t of ['citizenship', 'bank_document', 'academic']) await hrApi.uploadOnboardingDocument(token, t, { name: `${t}.pdf`, type: 'application/pdf', data: PDF });
    pub = await hrApi.uploadOnboardingDocument(token, 'photo', { name: 'me.png', type: 'image/png', data: PNG });
    expect(pub.missing).toEqual([]);
    pub = await hrApi.submitOnboarding(token);
    expect(pub.status).toBe('submitted');
    expect(pub.editable).toBe(false);
    await expect(hrApi.savePublicOnboarding(token, PERSONAL)).rejects.toMatchObject({ code: 'NOT_EDITABLE' });

    // HR reviews. Sensitive values are masked; identity documents need an HR admin.
    const id = started.id;
    let det = await hrApi.onboarding(id);
    expect(det.sensitive.pan_no).toBe('•••••6789');
    expect(det.sensitive.bank_account_no).toMatch(/^•+9012$/);
    expect(JSON.stringify(det)).not.toContain('0123456789012');
    expect(det.documents.every((x) => !('file_path' in x && x.file_path))).toBe(true);
    expect(det.can.reveal_sensitive).toBe(false);
    await expect(hrApi.revealSensitive(id, 'payroll setup')).rejects.toMatchObject({ status: 403 });
    const citizenship = det.documents.find((x) => x.doc_type === 'citizenship')!;
    await expect(hrApi.onboardingDocumentLink(citizenship.id)).rejects.toMatchObject({ status: 403 });
    const photo = det.documents.find((x) => x.doc_type === 'photo')!;
    expect((await hrApi.onboardingDocumentLink(photo.id)).url).toContain('memory://onboarding/');

    // Reject one document → changes requested → the new hire re-uploads
    await hrApi.reviewOnboardingDocument(photo.id, { decision: 'rejected', note: 'Photo is blurry' });
    await hrApi.onboardingAction(id, 'request-changes', { note: 'Please upload a clearer photo.' });
    const missingMail = mailer.sent.at(-1)!;
    expect(missingMail.subject).toContain('Action needed');
    expect(missingMail.text).toContain('Photo is blurry');
    await expect(hrApi.publicOnboarding(token)).rejects.toMatchObject({ status: 404 }); // old link replaced
    const token2 = linkFrom('Action needed', 'onboarding');
    pub = await hrApi.publicOnboarding(token2);
    expect(pub.changes_note).toBe('Please upload a clearer photo.');
    await hrApi.uploadOnboardingDocument(token2, 'photo', { name: 'me2.png', type: 'image/png', data: PNG });
    await hrApi.submitOnboarding(token2);

    // HR admin verifies identity documents and can reveal details with a logged purpose
    as('hr-lead');
    det = await hrApi.onboarding(id);
    await expect(hrApi.onboardingAction(id, 'verify')).rejects.toMatchObject({ code: 'ONBOARDING_INCOMPLETE' });
    for (const doc of det.documents.filter((x) => x.is_current)) await hrApi.reviewOnboardingDocument(doc.id, { decision: 'verified' });
    const revealed = await hrApi.revealSensitive(id, 'Verify against citizenship certificate');
    expect(revealed.citizenship_no).toBe('27-01-75-01234');
    const log = await hrApi.sensitiveAccessLog(id);
    expect(log[0]).toMatchObject({ accessed_by_email: 'g@digosolution.com', purpose: 'Verify against citizenship certificate' });
    await hrApi.onboardingDocumentLink(det.documents.find((x) => x.doc_type === 'citizenship' && x.is_current)!.id);
    expect((await hrApi.sensitiveAccessLog(id)).length).toBe(2);
    await hrApi.onboardingAction(id, 'verify');

    // Complete: the application becomes Hired and ONE company-account request is filed
    let o = await hrApi.onboardingAction(id, 'complete');
    expect(o.status).toBe('account_requested');
    expect((await hrApi.application(appId)).application.pipeline_status).toBe('hired');
    const requests = await repo.list<{ id: string; personal_email: string; department_code: string; job_title: string }>('email_provisioning_requests');
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ personal_email: 'sita@example.com', department_code: 'support' });
    as('admin-1');
    expect((await hrApi.notifications()).some((n) => n.type === 'hr.onboarding.account')).toBe(true);

    // The admin provisions the account (existing flow) → scheduled run links it once
    repo.setDirectory([...people, { id: 'sita-1', email: 'sita.sharma@digosolution.com', full_name: 'Sita Sharma', department_code: 'support', org_role: 'employee', status: 'active', job_title: null, manager_id: null }]);
    await repo.update('email_provisioning_requests', requests[0].id, { status: 'provisioned', provisioned_email: 'sita.sharma@digosolution.com', provisioned_user_id: 'sita-1' });
    const { HrContext } = await import('../../../supabase/functions/_shared/hrms/context');
    const { runScheduled } = await import('../../../supabase/functions/_shared/hrms/router');
    const { SYSTEM_ACTOR } = await import('../../../supabase/functions/_shared/hrms/types');
    const sys = new HrContext({ actor: SYSTEM_ACTOR, repo, files: memoryFileStore(), mailer, now: () => NOW });
    expect((await runScheduled(sys)).accounts_linked).toBe(1);
    expect((await runScheduled(sys)).accounts_linked).toBe(0);
    // Bank details and document came with the onboarding; the salary is left for HR, starting from the offer.
    as('hr-lead');
    expect((await hrApi.salarySetup()).find((r) => r.profile_id === 'sita-1')).toMatchObject({
      joined_on: '2027-01-05', due_on: '2027-01-12', overdue: false, missing: ['salary'], offer: { basic_salary: 90000 },
    });
    as('hr-emp');
    det = await hrApi.onboarding(id);
    expect(det.onboarding).toMatchObject({ status: 'completed', profile_id: 'sita-1' });
    const sita = (await repo.profiles()).find((p) => p.id === 'sita-1')!;
    expect(sita).toMatchObject({ manager_id: 'mgr-1', job_title: expect.any(String) });
    expect(mailer.sent.at(-1)!.subject).toBe('Your onboarding is complete');
    o = det.onboarding;
    await expect(hrApi.onboardingAction(id, 'complete')).rejects.toMatchObject({ status: 409 });
    expect(await repo.list('email_provisioning_requests')).toHaveLength(1);
  });

  it('links an existing account instead of requesting a second one', async () => {
    const appId = await acceptedCandidate();
    repo.setDirectory([...people, { id: 'existing', email: 'sita@digosolution.com', full_name: 'Sita', department_code: 'support', org_role: 'employee', status: 'active', job_title: 'Intern', manager_id: null }]);
    as('hr-emp');
    const o = await hrApi.startOnboarding(appId, { ...(await hrApi.onboardingDefaults(appId)), requested_company_email: 'sita@digosolution.com' });
    const token = linkFrom('Complete your onboarding', 'onboarding');
    await hrApi.savePublicOnboarding(token, { ...PERSONAL, ...SENSITIVE });
    for (const t of ['citizenship', 'bank_document', 'academic', 'photo']) await hrApi.uploadOnboardingDocument(token, t, { name: `${t}.pdf`, type: 'application/pdf', data: PDF });
    await hrApi.submitOnboarding(token);
    as('hr-lead');
    for (const doc of (await hrApi.onboarding(o.id)).documents) await hrApi.reviewOnboardingDocument(doc.id, { decision: 'verified' });
    await hrApi.onboardingAction(o.id, 'verify');
    const done = await hrApi.onboardingAction(o.id, 'complete', { link_existing: true });
    expect(done).toMatchObject({ status: 'completed', profile_id: 'existing' });
    expect(await repo.list('email_provisioning_requests')).toHaveLength(0);
    // existing values are not overwritten
    expect((await repo.profiles()).find((p) => p.id === 'existing')!.job_title).toBe('Intern');
  });

  it('keeps onboarding for HR: other employees cannot see or act', async () => {
    const appId = await acceptedCandidate();
    as('hr-emp');
    const o = await hrApi.startOnboarding(appId, await hrApi.onboardingDefaults(appId));
    as('eng-1');
    await expect(hrApi.onboarding(o.id)).rejects.toMatchObject({ status: 403 });
    await expect(hrApi.onboardingList()).rejects.toMatchObject({ status: 403 });
    as('mgr-1');
    await expect(hrApi.onboardingAction(o.id, 'verify')).rejects.toMatchObject({ status: 403 });
    as('hr-emp');
    await expect(hrApi.onboardingAction(o.id, 'cancel', { reason: 'x' })).rejects.toMatchObject({ status: 403 });
    as('hr-lead');
    await hrApi.onboardingAction(o.id, 'cancel', { reason: 'Candidate changed plans' });
    const token = linkFrom('Complete your onboarding', 'onboarding');
    await expect(hrApi.publicOnboarding(token)).rejects.toMatchObject({ status: 404 });
  });
});
