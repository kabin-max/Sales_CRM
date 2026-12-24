/**
 * HRMS — Complete 23-step End-to-End Enterprise Test + Security & Compliance checks
 * covering Phases 1–10:
 *   Careers -> Application -> Screening -> Shortlist -> Interview -> Evaluation ->
 *   HM Recommendation -> Final Approval -> Offer -> Onboarding -> Employee Profile ->
 *   Org Hierarchy -> Portal Attendance -> Leave -> Nepal SSF Payroll -> Finance Pay ->
 *   Payslip PDF -> Goals/KPIs -> Performance Review & Appraisal -> PIP -> Analytics.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { MemoryMailer } from '../../../supabase/functions/_shared/hrms/mailer';
import { HrContext } from '../../../supabase/functions/_shared/hrms/context';
import { runScheduled } from '../../../supabase/functions/_shared/hrms/router';
import { SYSTEM_ACTOR, type DirectoryProfile } from '../../../supabase/functions/_shared/hrms/types';
import { __setHrActorForTests, __setHrTransportForTests, memoryFileStore } from '../hrms/client';
import { hrApi } from '../hrms/api';

let currentNow = new Date('2026-12-01T04:15:00Z'); // 10:00 AM Nepal Time (UTC+05:45)
const LATER = '2026-12-20';
const PDF = btoa('%PDF-1.4\n%%EOF');
const PNG = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) + 'img');

const basePeople: DirectoryProfile[] = [
  { id: 'admin-1', email: 'admin@digosolution.com', full_name: 'Aarav CEO', department_code: 'admin', org_role: 'admin', status: 'active', job_title: 'CEO', manager_id: null },
  { id: 'hr-lead', email: 'gita@digosolution.com', full_name: 'Gita HR Admin', department_code: 'hr', org_role: 'team_lead', status: 'active', job_title: 'HR Manager', manager_id: 'admin-1' },
  { id: 'hr-emp', email: 'hari@digosolution.com', full_name: 'Hari Recruiter', department_code: 'hr', org_role: 'employee', status: 'active', job_title: 'HR Officer', manager_id: 'hr-lead' },
  { id: 'fin-1', email: 'sarita@digosolution.com', full_name: 'Sarita Finance', department_code: 'finance', org_role: 'team_lead', status: 'active', job_title: 'Finance Lead', manager_id: 'admin-1' },
  { id: 'mgr-1', email: 'maya@digosolution.com', full_name: 'Maya Eng Manager', department_code: 'support', org_role: 'team_lead', status: 'active', job_title: 'Engineering Manager', manager_id: 'admin-1' },
  { id: 'eng-1', email: 'nabin@digosolution.com', full_name: 'Nabin Engineer', department_code: 'support', org_role: 'employee', status: 'active', job_title: 'Senior Engineer', manager_id: 'mgr-1' },
];

let repo: MemoryHrRepo;
let mailer: MemoryMailer;
let seq = 0;

function as(id: string) {
  const p = repo.snapshot().directory.find((x) => x.id === id)!;
  __setHrActorForTests({
    id: p.id,
    email: p.email,
    full_name: p.full_name,
    role: p.department_code as never,
    department_code: p.department_code as never,
    org_role: p.org_role,
    status: 'active',
  });
}

function linkFrom(subjectStart: string, kind: 'offer' | 'onboarding'): string {
  const m = [...mailer.sent].reverse().find((x) => x.subject.startsWith(subjectStart))!;
  return new RegExp(`/${kind}/([a-f0-9]{64})`).exec(m.text)![1];
}

beforeEach(async () => {
  currentNow = new Date('2026-12-01T04:15:00Z'); // 2026-12-01 10:00 Nepal Time
  repo = new MemoryHrRepo();
  repo.setDirectory(basePeople);
  for (const code of ['admin', 'marketing', 'hr', 'sales', 'finance', 'support']) {
    await repo.insert('departments', { id: `dept-${code}`, code, name: code });
  }
  mailer = new MemoryMailer();
  seq = 0;
  __setHrTransportForTests('memory', {
    repo,
    mailer,
    files: memoryFileStore(),
    now: () => currentNow,
    randomHex: (n) => (++seq).toString(16).padStart(n * 2, 'a'),
  });
});

describe('Digo Solution Enterprise HRMS (23-step E2E + security)', () => {
  it('runs the full 23-step journey from Software Engineer vacancy to payslip and performance appraisal', async () => {
    // 1–2: HR creates & publishes Software Engineer vacancy -> visible on public careers
    as('hr-lead');
    const dept = await hrApi.saveDepartment(null, { name: 'Software Development', workspace_department_code: 'support', head_profile_id: 'mgr-1' });
    const desig = await hrApi.saveDesignation(null, { name: 'Software Engineer', department_id: dept.id, reporting_level: 'employee', required_skills: ['TypeScript', 'PostgreSQL'] });
    const job = await hrApi.saveJob(null, {
      title: 'Software Engineer',
      department_id: dept.id,
      designation_id: desig.id,
      description: 'Build enterprise web systems.',
      employment_type: 'full_time',
      positions: 1,
      work_arrangement: 'onsite',
      hiring_manager_id: 'mgr-1',
    });
    await hrApi.jobStatus(job.id, 'publish');
    expect((await hrApi.publicJobs()).some((j) => j.id === job.id)).toBe(true);

    // 3–4: Candidate applies with CV -> immediately visible in HR dashboard
    await hrApi.apply({
      career_id: job.id,
      full_name: 'Sita Sharma',
      email: 'sita@example.com',
      phone: '+977 9800000010',
      address: 'Lalitpur',
      education: 'BSc CSIT',
      experience: '3 years',
      skills: 'TypeScript, React, Postgres',
      cover_letter: 'Excited to join Digo Solution.',
      consent: true,
      cv: { name: 'sita-cv.pdf', type: 'application/pdf', data: PDF },
    });
    as('hr-emp');
    const apps = await hrApi.applications();
    expect(apps).toHaveLength(1);
    const appId = apps[0].id;

    // 5–7: HR screens & shortlists -> schedules technical interview -> interviewer evaluates
    await hrApi.action(appId, { action: 'start_screening' });
    await hrApi.action(appId, { action: 'screen', decision: 'suitable', notes: 'Strong TS background' });
    await hrApi.action(appId, { action: 'shortlist' });
    const iv = await hrApi.schedule({
      application_id: appId,
      interview_type: 'technical',
      date: '2026-12-01',
      start_time: '14:00',
      end_time: '15:00',
      mode: 'online',
      meeting_url: 'https://meet.example.com/tech-1',
      // Interviews belong to department team leads, not regular employees.
      interviewer_ids: ['mgr-1'],
    });
    as('mgr-1');
    await hrApi.evaluate(iv.id, {
      scores: { technical_knowledge: 5, problem_solving: 5, practical_skills: 4, relevant_experience: 4, communication: 5, overall_suitability: 5 },
      feedback: 'Excellent systems thinking',
      strengths: 'Clean architecture',
      weaknesses: 'None major',
      recommendation: 'select',
    });

    // 8–9: Hiring Manager selects — final, no separate management approval
    as('mgr-1');
    const sel = await hrApi.hmDecision(appId, {
      decision: 'recommend_select',
      justification: 'Top technical score',
      proposed_compensation: { currency: 'NPR', basic_salary: 60000, allowances: [{ name: 'House Rent Allowance', amount: 15000 }], notes: null },
    });
    expect(sel.application.pipeline_status).toBe('selected');

    // 10–11: HR sends offer letter -> candidate accepts
    as('hr-emp');
    const offDefaults = await hrApi.offerDefaults(appId);
    const offer = await hrApi.createOffer(appId, { ...offDefaults, joining_date: '2026-12-01', expiry_date: LATER, signatory_name: 'Gita HR Admin' });
    await hrApi.offerWorkflow(offer.id, { action: 'submit' });
    as('admin-1');
    await hrApi.offerWorkflow(offer.id, { action: 'approve' });
    as('hr-emp');
    await hrApi.offerWorkflow(offer.id, { action: 'send' });
    await hrApi.respondOffer(linkFrom('Offer of employment', 'offer'), { response: 'accepted', full_name: 'Sita Sharma' });

    // 12–15: Onboarding -> candidate uploads citizenship, PAN, bank -> HR verifies & completes -> links existing profile without duplication
    const onbDefaults = await hrApi.onboardingDefaults(appId);
    const onb = await hrApi.startOnboarding(appId, { ...onbDefaults, requested_company_email: 'sita.sharma@digosolution.com' });
    const onbToken = linkFrom('Complete your onboarding', 'onboarding');
    await hrApi.savePublicOnboarding(onbToken, {
      date_of_birth: '1999-05-10',
      gender: 'female',
      marital_status: 'single',
      permanent_address: 'Lalitpur-5',
      current_address: 'Kathmandu',
      personal_phone: '+977 9800000011',
      emergency_contact_name: 'Hari Sharma',
      emergency_contact_relation: 'Father',
      emergency_contact_phone: '+977 9800000012',
      citizenship_no: '27-01-76-04567',
      citizenship_issue_district: 'Lalitpur',
      pan_no: '987654321',
      bank_name: 'Nabil Bank',
      bank_branch: 'Pulchowk',
      bank_account_name: 'Sita Sharma',
      bank_account_no: '001122334455',
    });
    for (const dt of ['citizenship', 'bank_document', 'academic']) {
      await hrApi.uploadOnboardingDocument(onbToken, dt, { name: `${dt}.pdf`, type: 'application/pdf', data: PDF });
    }
    await hrApi.uploadOnboardingDocument(onbToken, 'photo', { name: 'photo.png', type: 'image/png', data: PNG });
    await hrApi.submitOnboarding(onbToken);

    as('hr-lead');
    const onbDet = await hrApi.onboarding(onb.id);
    for (const doc of onbDet.documents) {
      await hrApi.reviewOnboardingDocument(doc.id, { decision: 'verified' });
    }
    await hrApi.onboardingAction(onb.id, 'verify');
    await hrApi.onboardingAction(onb.id, 'complete');
    const emailReqs = await repo.list<{ id: string }>('email_provisioning_requests');
    expect(emailReqs).toHaveLength(1);

    // Admin provisions Sita's account -> scheduled job links profile once + creates centralized hr_employee_records
    const sitaId = 'sita-emp-1';
    repo.setDirectory([
      ...basePeople,
      { id: sitaId, email: 'sita.sharma@digosolution.com', full_name: 'Sita Sharma', department_code: 'support', org_role: 'employee', status: 'active', job_title: null, manager_id: null, joined_on: null },
    ]);
    await repo.update('email_provisioning_requests', emailReqs[0].id, { status: 'provisioned', provisioned_email: 'sita.sharma@digosolution.com', provisioned_user_id: sitaId });
    const sys = new HrContext({ actor: SYSTEM_ACTOR, repo, files: memoryFileStore(), mailer, now: () => currentNow });
    expect((await runScheduled(sys)).accounts_linked).toBe(1);

    // 16: HR verifies centralized 11-tab Employee Profile, Org Hierarchy & updates employment details
    as('hr-lead');
    const dirList = await hrApi.employees({ q: 'Sita' });
    expect(dirList.items).toHaveLength(1);
    const sitaEmp = await hrApi.employee(sitaId);
    expect(sitaEmp.department?.id).toBe(dept.id);
    expect(sitaEmp.designation?.id).toBe(desig.id);
    expect(sitaEmp.manager?.id).toBe('mgr-1');
    expect(sitaEmp.sensitive?.pan_no).toBe('•••••4321');
    const tree = await hrApi.orgHierarchy();
    expect(tree.total_active).toBe(7);

    await hrApi.updateEmployee(sitaId, { work_location: 'Kathmandu HQ', work_arrangement: 'hybrid', reason: 'Confirm workspace setup' });
    await hrApi.saveEmployeeTraining(sitaId, null, { title: 'Security & Compliance Onboarding', category: 'compliance', status: 'completed', issued_on: '2026-12-01' });

    // 17: Sita checks in & out via Portal (10:00 AM -> 7:00 PM Nepal = 9 hours -> 1h overtime!)
    as(sitaId);
    currentNow = new Date('2026-12-01T04:15:00Z'); // 10:00 NPT
    const recIn = await hrApi.checkIn({ work_mode: 'office' });
    expect(recIn.source).toBe('portal_checkin');
    currentNow = new Date('2026-12-01T13:15:00Z'); // 19:00 NPT (9 hours)
    const recOut = await hrApi.checkOut({});
    expect(recOut.worked_minutes).toBe(540);
    expect(recOut.overtime_minutes).toBe(60);

    // 18–19: Sita applies for 1 day of unpaid leave on Dec 2 -> Manager approves -> HR verifies -> connected to attendance
    const leaveTypes = await hrApi.leaveTypes();
    const unpaidType = leaveTypes.find((t) => t.code === 'unpaid')!;
    const leaveReq = await hrApi.applyLeave({ leave_type_id: unpaidType.id, start_date: '2026-12-02', end_date: '2026-12-02', reason: 'Personal appointment' });
    as('mgr-1');
    const afterMgr = await hrApi.decideLeave(leaveReq.id, { decision: 'approve', note: 'Approved by manager' });
    expect(afterMgr.status).toBe('pending');
    expect(afterMgr.manager_status).toBe('approved');
    as('hr-lead');
    const afterHr = await hrApi.decideLeave(leaveReq.id, { decision: 'approve', note: 'Verified by HR' });
    expect(afterHr.status).toBe('approved');

    // Verify Sita's centralized profile shows both attendance and leave history
    const sitaProfileAfter = await hrApi.employee(sitaId);
    expect(sitaProfileAfter.attendance.recent.some((a) => a.work_date === '2026-12-01' && a.source === 'portal_checkin')).toBe(true);
    expect(sitaProfileAfter.attendance.recent.some((a) => a.work_date === '2026-12-02' && a.status === 'on_leave')).toBe(true);
    expect(sitaProfileAfter.leave.requests).toHaveLength(1);

    // 20–22: Configure & validate Nepal SSF + tax slabs, set Sita's salary, run payroll -> HR verify -> Finance approve & pay -> Sita downloads payslip
    await hrApi.saveSalaryStructure(sitaId, {
      effective_from: '2026-12-01',
      currency: 'NPR',
      basic_salary: 60000,
      house_rent_allowance: 15000,
      transport_allowance: 5000,
      revision_reason: 'Initial appointment salary',
    });

    // Attempting payroll before validating tax/SSF config MUST fail
    await expect(hrApi.generatePayrollRun({ year: 2026, month: 12 })).rejects.toMatchObject({ code: 'PAYROLL_CONFIG_UNVALIDATED' });

    await hrApi.savePayrollConfig({
      currency: 'NPR',
      fiscal_year: '2083/84',
      scheme: 'ssf',
      ssf_employee_rate: 11,
      ssf_employer_rate: 20,
      ssf_apply_on: 'basic',
      working_days_basis: 26,
      overtime_multiplier: 1.5,
      tax_slabs_single: [{ up_to: 500000, rate: 1 }, { up_to: 700000, rate: 10 }, { up_to: null, rate: 20 }],
      tax_slabs_married: [{ up_to: 600000, rate: 1 }, { up_to: 800000, rate: 10 }, { up_to: null, rate: 20 }],
      validate_now: true,
      validation_note: 'Validated against Nepal IRD & SSF schedule',
    });

    const draftRun = await hrApi.generatePayrollRun({ year: 2026, month: 12 });
    expect(draftRun.run.currency).toBe('NPR');
    expect(draftRun.payslips).toHaveLength(1);
    const sitaSlip = draftRun.payslips[0];
    expect(sitaSlip.present_days).toBe(1);
    expect(sitaSlip.unpaid_leave_days).toBe(1);
    expect(sitaSlip.absent_days).toBe(0); // Dec 2 is unpaid leave, NOT double-counted as absent!
    expect(sitaSlip.ssf_employee).toBe(6600); // 11% of 60,000 basic
    expect(sitaSlip.ssf_employer).toBe(12000); // 20% of 60,000 basic
    // Overtime is paid only through an approved stipend request (hrmsOvertime.test.ts).
    expect(sitaSlip.overtime_hours).toBe(0);
    expect(sitaSlip.overtime_pay).toBe(0);

    // HR verifies -> Finance approves -> Finance marks paid
    await hrApi.advancePayrollRun(draftRun.run.id, { action: 'hr_verify' });
    // HR cannot approve or mark paid
    await expect(hrApi.advancePayrollRun(draftRun.run.id, { action: 'finance_approve' })).rejects.toMatchObject({ status: 403 });
    as('fin-1');
    await hrApi.advancePayrollRun(draftRun.run.id, { action: 'finance_approve' });
    const paidRun = await hrApi.advancePayrollRun(draftRun.run.id, { action: 'mark_paid', payment_reference: 'NIBL-2026-12-01', payment_method: 'bank_transfer' });
    expect(paidRun.run.status).toBe('paid');

    // Sita sees & downloads her PDF payslip
    as(sitaId);
    const mySlips = await hrApi.myPayslips();
    expect(mySlips).toHaveLength(1);
    const pdfRes = await hrApi.payslipPdf(mySlips[0].id);
    expect(pdfRes.url).toContain('memory://payslips/');

    // 23: Manager assigns Goal/KPI, launches Review Cycle -> Self -> Manager -> HR -> Management Approval
    as('mgr-1');
    const goal = await hrApi.createGoal({
      scope: 'individual',
      profile_id: sitaId,
      title: 'Deliver HR Analytics Dashboard',
      kpi_name: 'Feature delivery & zero P1 bugs',
      target_value: 100,
      unit: '%',
      start_date: '2026-12-01',
      due_date: '2026-12-31',
    });
    as(sitaId);
    const updatedGoal = await hrApi.updateGoal(goal.id, { actual_value: 100 });
    expect(updatedGoal.progress_pct).toBe(100);
    expect(updatedGoal.status).toBe('completed');

    as('hr-lead');
    const { cycle } = await hrApi.createReviewCycle({
      name: 'Q4 2026 Review',
      cycle_type: 'quarterly',
      period_start: '2026-10-01',
      period_end: '2026-12-31',
      due_date: '2026-12-20',
      open_now: true,
    });
    as(sitaId);
    const myRevs = await hrApi.performanceReviews({ mine: true });
    const sitaRev = myRevs.find((r) => r.cycle_id === cycle.id)!;
    await hrApi.actOnReview(sitaRev.id, { stage: 'self', self_rating: 4.5, self_assessment: 'Delivered all Q4 sprint goals.' });

    as('mgr-1');
    await hrApi.actOnReview(sitaRev.id, { stage: 'manager', manager_rating: 4.8, manager_feedback: 'Outstanding ramp-up', salary_revision_recommended: true, recommended_salary_pct: 10 });

    as('hr-lead');
    await hrApi.actOnReview(sitaRev.id, { stage: 'hr', final_rating: 4.8, hr_notes: 'Confidential HR calibration: top quartile' });
    // Before management completion, employee must NOT see internal HR calibration notes
    as(sitaId);
    expect((await hrApi.performanceReviews({ mine: true })).find((r) => r.id === sitaRev.id)!.hr_notes).toBeNull();

    as('admin-1');
    const completedRev = await hrApi.actOnReview(sitaRev.id, { stage: 'approve', approval_notes: 'Approved 10% increment', final_rating: 4.8 });
    expect(completedRev.status).toBe('completed');

    // Enterprise Analytics reflects everything across modules
    as('hr-lead');
    const analytics = await hrApi.analytics();
    expect(analytics.headcount.total_active).toBe(7);
    expect(analytics.recruitment.hired).toBe(1);
    expect(analytics.payroll.ytd_net_disbursed).toBeGreaterThan(0);
    expect(analytics.performance.completed_goals).toBe(1);
    expect(analytics.performance.reviews_completed).toBe(1);
  });

  it('enforces attendance integrity, correction approvals, and security boundaries', async () => {
    // 1. Never fabricate attendance: with no check-in, dashboard marks employee absent (never present)
    as('hr-lead');
    const dash = await hrApi.attendanceDashboard('2026-12-01');
    const engRow = dash.rows.find((r) => r.profile_id === 'eng-1')!;
    expect(engRow.effective_status).toBe('absent');

    // 2. Manual attendance is HR-Admin only and always writes an append-only audit log
    as('eng-1');
    await expect(hrApi.manualAttendance({ profile_id: 'eng-1', work_date: '2026-12-01', check_in_time: '10:00', check_out_time: '18:00', reason: 'self' })).rejects.toMatchObject({ status: 403 });

    // 3. Employee submits correction -> cannot self-approve -> manager approves -> HR verifies -> audit log created
    const cor = await hrApi.submitCorrection({ work_date: '2026-12-01', requested_check_in: '10:05', requested_check_out: '18:10', requested_work_mode: 'remote', reason: 'Forgot to click check-in while on client call' });
    await expect(hrApi.decideCorrection(cor.id, { decision: 'approve' })).rejects.toMatchObject({ status: 403 });
    as('mgr-1');
    const mgrApproved = await hrApi.decideCorrection(cor.id, { decision: 'approve', note: 'Confirmed on call' });
    expect(mgrApproved.status).toBe('pending_hr');
    as('hr-lead');
    const hrApproved = await hrApi.decideCorrection(cor.id, { decision: 'approve', note: 'Verified' });
    expect(hrApproved.status).toBe('approved');

    const audit = await hrApi.attendanceAudit('eng-1');
    expect(audit).toHaveLength(1);
    expect(audit[0].action).toBe('correction_approved');

    // 4. Performance confidentiality: another employee cannot view Maya/Nabin's PIP or reviews
    as('mgr-1');
    const pip = await hrApi.createPip({
      profile_id: 'eng-1',
      gaps: 'Missed two sprint deadlines',
      objectives: [{ text: 'Deliver sprint tasks on schedule', target: '100% on-time for 4 weeks', done: false }],
      start_date: '2026-12-01',
      end_date: '2026-12-31',
    });
    expect(pip.status).toBe('active');
    as('hr-emp'); // regular HR officer without hr_admin cannot read confidential PIPs or reveal sensitive info
    await expect(hrApi.pips({ profile_id: 'eng-1' })).rejects.toMatchObject({ status: 403 });
    await expect(hrApi.revealEmployeeSensitive('eng-1', 'curious')).rejects.toMatchObject({ status: 403 });
  });
});
