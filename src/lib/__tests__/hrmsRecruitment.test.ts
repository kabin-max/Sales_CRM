/**
 * HRMS recruitment — end to end through the real router, core and permission
 * rules (in-process memory transport), plus the security properties the
 * workflow depends on.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { MemoryMailer } from '../../../supabase/functions/_shared/hrms/mailer';
import { TABLES } from '../../../supabase/functions/_shared/hrms/repo';
import { TRANSITIONS } from '../../../supabase/functions/_shared/hrms/pipeline';
import { __setHrActorForTests, __setHrTransportForTests, HrClientError, memoryFileStore } from '../hrms/client';
import { hrApi } from '../hrms/api';
import type { DirectoryProfile } from '../../../supabase/functions/_shared/hrms/types';

const NOW = new Date('2026-12-13T06:00:00Z'); // 11:45 Nepal time
const TODAY = '2026-12-13';
const LATER = '2026-12-20';

const people: DirectoryProfile[] = [
  { id: 'admin-1', email: 'admin@digosolution.com', full_name: 'Admin Approver', department_code: 'admin', org_role: 'admin', status: 'active', job_title: 'CEO', manager_id: null },
  { id: 'hr-lead', email: 'g@digosolution.com', full_name: 'Gita HR Lead', department_code: 'hr', org_role: 'team_lead', status: 'active', job_title: 'HR Manager', manager_id: null },
  { id: 'hr-emp', email: 'h@digosolution.com', full_name: 'Hari Recruiter', department_code: 'hr', org_role: 'employee', status: 'active', job_title: 'Recruiter', manager_id: 'hr-lead' },
  { id: 'eng-1', email: 'n@digosolution.com', full_name: 'Nabin Engineer', department_code: 'support', org_role: 'team_lead', status: 'active', job_title: 'Senior Engineer', manager_id: null },
  { id: 'mgr-1', email: 'm@digosolution.com', full_name: 'Maya Eng Manager', department_code: 'support', org_role: 'team_lead', status: 'active', job_title: 'Engineering Manager', manager_id: null },
  { id: 'sales-1', email: 'b@digosolution.com', full_name: 'Bina Sales', department_code: 'sales', org_role: 'employee', status: 'active', job_title: 'Sales Executive', manager_id: null },
];

const as = (id: string) => {
  const p = people.find((x) => x.id === id)!;
  __setHrActorForTests({ id: p.id, email: p.email, full_name: p.full_name, role: p.department_code as never, department_code: p.department_code as never, org_role: p.org_role, status: 'active' });
};

const PDF = btoa('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

let repo: MemoryHrRepo;
let mailer: MemoryMailer;
let tokenSeq = 0;

beforeEach(() => {
  repo = new MemoryHrRepo();
  repo.setDirectory(people);
  mailer = new MemoryMailer();
  tokenSeq = 0;
  __setHrTransportForTests('memory', {
    repo,
    mailer,
    files: memoryFileStore(),
    now: () => NOW,
    randomHex: (n) => (++tokenSeq).toString(16).padStart(n * 2, 'a'),
  });
});

async function setupOpening() {
  as('hr-lead');
  const dept = await hrApi.saveDepartment(null, { name: 'Software Development', status: 'active' });
  const des = await hrApi.saveDesignation(null, { name: 'Software Engineer', department_id: dept.id, reporting_level: 'employee', required_skills: ['TypeScript'] });
  const job = await hrApi.saveJob(null, {
    title: 'Software Engineer',
    department_id: dept.id,
    designation_id: des.id,
    description: 'Build our products.',
    responsibilities: 'Ship features.',
    qualifications: 'BSc CSIT or equivalent.',
    skills: ['TypeScript', 'React'],
    experience_min_years: 2,
    experience_max_years: 5,
    employment_type: 'full_time',
    positions: 2,
    deadline: LATER,
    work_arrangement: 'hybrid',
    location: 'Kathmandu',
    salary_min: 80000,
    salary_max: 120000,
    salary_currency: 'NPR',
    salary_visible: false,
    hiring_manager_id: 'mgr-1',
    questions: [{ label: 'Notice period (days)?', type: 'number', required: true }],
  });
  return { dept, des, job };
}

function application(careerId: string, questionId: string, overrides: Record<string, unknown> = {}) {
  return {
    career_id: careerId,
    full_name: 'Sita Sharma',
    email: 'Sita@Example.com',
    phone: '+977 9800000000',
    address: 'Lalitpur, Nepal',
    education: 'BSc CSIT, Tribhuvan University',
    experience: '3 years at a SaaS company',
    skills: 'TypeScript, React, Node',
    linkedin_url: 'https://linkedin.com/in/sita',
    cover_letter: 'I would love to join.',
    consent: true,
    answers: { [questionId]: '30' },
    cv: { name: 'Sita CV.pdf', type: 'application/pdf', data: PDF },
    ...overrides,
  };
}

describe('HRMS recruitment — full workflow', () => {
  it('runs vacancy → application → screening → interview → evaluation → recommendation → approval → offer → acceptance', async () => {
    // 1. HR creates a Software Engineer vacancy (draft, not public yet)
    const { job } = await setupOpening();
    expect(job.job_code).toMatch(/^JOB-2026-\d{4}$/);
    expect(job.job_status).toBe('draft');
    expect(job.is_active).toBe(false);
    expect(await hrApi.publicJobs()).toHaveLength(0);

    // 2. Publishing makes it visible on the careers page (no internal fields)
    await hrApi.jobStatus(job.id, 'publish');
    const pub = await hrApi.publicJobs();
    expect(pub.map((j) => j.title)).toEqual(['Software Engineer']);
    expect(pub[0]).not.toHaveProperty('hiring_manager_id');
    expect(pub[0]).not.toHaveProperty('salary_min');
    expect(pub[0].salary_range).toBeNull(); // salary hidden

    // 3. Candidate applies with a CV
    const qid = pub[0].questions[0].id;
    const res = await hrApi.apply(application(job.id, qid));
    expect(res.application_code).toMatch(/^APP-2026-\d{5}$/);
    expect(mailer.sent.map((m) => m.subject)).toContain('We received your application for Software Engineer');

    // 4. Candidate appears in HR's dashboard as Applied; HR is notified
    as('hr-emp');
    const list = await hrApi.applications();
    expect(list).toHaveLength(1);
    expect(list[0].pipeline_status).toBe('applied');
    expect(list[0].email).toBe('sita@example.com');
    const dash = await hrApi.dashboard();
    expect(dash.by_status.applied).toBe(1);
    const notes = await hrApi.notifications();
    expect(notes.some((n) => n.type === 'hr.application.new')).toBe(true);
    const appId = list[0].id;
    expect((await hrApi.cvLink(appId)).url).toContain('memory://cv/');

    // 5. HR screens and shortlists
    let d = await hrApi.action(appId, { action: 'start_screening' });
    expect(d.application.pipeline_status).toBe('under_screening');
    await expect(hrApi.action(appId, { action: 'shortlist' })).rejects.toMatchObject({ code: 'SCREENING_REQUIRED' });
    d = await hrApi.action(appId, { action: 'screen', decision: 'suitable', notes: 'Strong React background; meets experience.', criteria: { education: 'meets', experience: 'meets' } });
    d = await hrApi.action(appId, { action: 'shortlist' });
    expect(d.application.pipeline_status).toBe('shortlisted');

    // 6. HR schedules a technical interview with an interviewer
    const iv = await hrApi.schedule({
      application_id: appId,
      interview_type: 'technical',
      date: TODAY,
      start_time: '14:00',
      end_time: '15:00',
      mode: 'online',
      meeting_url: 'https://meet.google.com/abc-defg-hij',
      interviewer_ids: ['eng-1'],
      instructions: 'Bring a laptop.',
    });
    expect(iv.round_no).toBe(1);
    expect(iv.round_name).toBe('Technical Interview');
    expect((await hrApi.application(appId)).application.pipeline_status).toBe('interview_scheduled');
    const invite = mailer.sent.find((m) => m.to === 'sita@example.com' && m.subject.startsWith('Interview invitation'));
    expect(invite?.text).toContain('https://meet.google.com/abc-defg-hij');
    expect(invite?.text).toContain('2:00 PM – 3:00 PM');

    // 7. Interviewer is notified, sees only what they need, and evaluates
    as('eng-1');
    expect((await hrApi.notifications()).some((n) => n.type === 'hr.interview.assigned')).toBe(true);
    const ivView = await hrApi.application(appId);
    expect(ivView.access).toBe('interviewer');
    expect(ivView.application).not.toHaveProperty('screening');
    expect(ivView.job?.salary_min).toBeNull();
    expect(ivView.events).toEqual([]);
    expect(await hrApi.interviews({ mine: true })).toHaveLength(1);
    await hrApi.evaluate(iv.id, {
      scores: { technical_knowledge: 5, problem_solving: 4, practical_skills: 4, relevant_experience: 4, communication: 4, overall_suitability: 5 },
      feedback: 'Solid fundamentals.',
      strengths: 'React, testing',
      weaknesses: 'Limited AWS',
      recommendation: 'select',
    });
    await expect(hrApi.evaluate(iv.id, { scores: {}, feedback: 'x', strengths: 'x', weaknesses: 'x', recommendation: 'select' })).rejects.toMatchObject({ code: 'ALREADY_EVALUATED' });

    // An interviewer's "select" does NOT select: it waits for the hiring manager.
    as('hr-emp');
    d = await hrApi.application(appId);
    expect(d.application.pipeline_status).toBe('pending_evaluation');
    expect(d.evaluations[0].overall_score).toBeCloseTo(4.33, 2);

    // 8–9. Hiring manager reviews and selects — final, no separate approval
    as('mgr-1');
    const q = await hrApi.approvals();
    expect(q.hiring_manager.map((x) => x.id)).toEqual([appId]);
    d = await hrApi.hmDecision(appId, { decision: 'recommend_select', justification: 'Best candidate this round.', proposed_compensation: { currency: 'NPR', basic_salary: 95000, allowances: [], notes: null } });
    expect(d.application.pipeline_status).toBe('selected');
    expect(d.decisions.map((x) => x.stage)).toEqual(expect.arrayContaining(['hiring_manager', 'final_approval']));
    as('admin-1');
    expect((await hrApi.approvals()).final_approval).toEqual([]);

    // 10. HR prepares the offer (pre-filled), it is approved, then sent with a PDF
    as('hr-emp');
    const defaults = await hrApi.offerDefaults(appId);
    expect(defaults.basic_salary).toBe(95000);
    expect(defaults.reporting_manager).toBe('Maya Eng Manager');
    const offer = await hrApi.createOffer(appId, { ...defaults, joining_date: '2027-01-05', expiry_date: LATER, signatory_name: 'Gita HR Lead' });
    expect(offer.offer_code).toMatch(/^OFF-2026-\d{4}$/);
    const preview = await hrApi.offerPreview(offer.id);
    expect(atob(preview.data).startsWith('%PDF')).toBe(true);
    await hrApi.offerWorkflow(offer.id, { action: 'submit' });
    await expect(hrApi.offerWorkflow(offer.id, { action: 'send' })).rejects.toMatchObject({ status: 409 }); // not approved yet
    as('admin-1');
    await hrApi.offerWorkflow(offer.id, { action: 'approve', comments: 'OK' });
    as('hr-emp');
    const sent = await hrApi.offerWorkflow(offer.id, { action: 'send' });
    expect(sent.status).toBe('sent');
    expect(sent).not.toHaveProperty('response_token_hash');
    const offerMail = mailer.sent.find((m) => m.subject.startsWith('Offer of employment'));
    expect(offerMail?.attachments?.[0].filename).toBe(`${offer.offer_code}.pdf`);
    const link = /\/offer\/([a-f0-9]{64})/.exec(offerMail!.text)![1];

    // 11. Candidate accepts through the secure link → Offer Accepted
    const view = await hrApi.publicOffer(link);
    expect(view.details.basic_salary).toBe(95000);
    await expect(hrApi.respondOffer(link, { response: 'accepted', full_name: 'Someone Else' })).rejects.toMatchObject({ status: 422 });
    expect((await hrApi.respondOffer(link, { response: 'accepted', full_name: 'sita sharma' })).status).toBe('accepted');
    await expect(hrApi.respondOffer(link, { response: 'declined', full_name: 'Sita Sharma' })).rejects.toMatchObject({ code: 'OFFER_NOT_OPEN' });
    d = await hrApi.application(appId);
    expect(d.application.pipeline_status).toBe('offer_accepted');
    expect(mailer.sent.some((m) => m.subject === 'Welcome to Digo Solution!')).toBe(true);

    // Every status change is on the timeline with who/why
    const statusEvents = d.events.filter((e) => e.kind === 'status').map((e) => e.to_status);
    expect(statusEvents).toEqual([
      'applied', 'under_screening', 'shortlisted', 'interview_scheduled', 'interview_completed', 'pending_evaluation',
      'recommended', 'pending_final_approval', 'selected', 'offer_sent', 'offer_accepted',
    ]);
    expect(d.events.every((e) => e.actor_email && e.created_at)).toBe(true);
    expect(d.emails.length).toBeGreaterThanOrEqual(4);
  });

  it('prevents duplicate applications for the same opening but allows other openings', async () => {
    const { job, dept } = await setupOpening();
    await hrApi.jobStatus(job.id, 'publish');
    const second = await hrApi.saveJob(null, { title: 'QA Engineer', department_id: dept.id, description: 'Test things.', employment_type: 'full_time', positions: 1, work_arrangement: 'onsite' });
    await hrApi.jobStatus(second.id, 'publish');
    const qid = job.questions[0].id;
    await hrApi.apply(application(job.id, qid));
    await expect(hrApi.apply(application(job.id, qid, { email: 'SITA@example.com' }))).rejects.toMatchObject({ code: 'DUPLICATE_APPLICATION' });
    await hrApi.apply(application(second.id, qid, { answers: {} }));
    as('hr-emp');
    const apps = await hrApi.applications();
    expect(apps).toHaveLength(2);
    expect(new Set(apps.map((a) => a.candidate_id)).size).toBe(1); // one candidate, two applications
  });

  it('validates the application form and the CV by content, and refuses closed or expired openings', async () => {
    const { job } = await setupOpening();
    const qid = job.questions[0].id;
    await expect(hrApi.apply(application(job.id, qid))).rejects.toMatchObject({ code: 'JOB_CLOSED' }); // still a draft
    as('hr-lead');
    await hrApi.jobStatus(job.id, 'publish');
    await expect(hrApi.apply(application(job.id, qid, { email: 'not-an-email', cover_letter: '' }))).rejects.toMatchObject({ status: 422 });
    await expect(hrApi.apply(application(job.id, qid, { answers: {} }))).rejects.toMatchObject({ status: 422 });
    const exe = btoa('MZ\x90\x00fake');
    await expect(hrApi.apply(application(job.id, qid, { cv: { name: 'cv.pdf', type: 'application/pdf', data: exe } }))).rejects.toMatchObject({ status: 422 });
    await expect(hrApi.apply(application(job.id, qid, { cv: { name: 'cv.exe', type: 'application/x-msdownload', data: exe } }))).rejects.toMatchObject({ status: 422 });
    await expect(hrApi.apply(application(job.id, qid, { website: 'spam' }))).rejects.toMatchObject({ status: 400 }); // honeypot
    as('hr-lead');
    await hrApi.jobStatus(job.id, 'close');
    expect(await hrApi.publicJobs()).toHaveLength(0);
  });

  it('enforces roles on the server: who may screen, decide, approve and see what', async () => {
    const { job } = await setupOpening();
    await hrApi.jobStatus(job.id, 'publish');
    await hrApi.apply(application(job.id, job.questions[0].id));

    as('sales-1'); // an ordinary employee
    expect(await hrApi.applications()).toEqual([]);
    await expect(hrApi.jobs()).resolves.toEqual([]);
    await expect(hrApi.saveJob(null, { title: 'x' })).rejects.toMatchObject({ status: 403 });
    as('hr-emp');
    const appId = (await hrApi.applications())[0].id;
    as('sales-1');
    await expect(hrApi.application(appId)).rejects.toMatchObject({ status: 404 });
    await expect(hrApi.cvLink(appId)).rejects.toMatchObject({ status: 404 });
    await expect(hrApi.action(appId, { action: 'start_screening' })).rejects.toMatchObject({ status: 403 });

    // the hiring manager cannot act before evaluations are in; recruiters cannot act as hiring manager
    as('hr-emp');
    await hrApi.action(appId, { action: 'start_screening' });
    await hrApi.action(appId, { action: 'screen', decision: 'suitable', notes: 'ok' });
    await hrApi.action(appId, { action: 'shortlist' });
    as('mgr-1');
    await expect(hrApi.hmDecision(appId, { decision: 'recommend_select', justification: 'x' })).rejects.toMatchObject({ status: 409 });
    as('hr-emp');
    const iv = await hrApi.schedule({ application_id: appId, interview_type: 'hr', date: TODAY, start_time: '10:00', end_time: '10:30', mode: 'offline', location: 'Head office', interviewer_ids: ['hr-lead'] });
    // only the assigned interviewer may evaluate
    await expect(
      hrApi.evaluate(iv.id, { scores: {}, feedback: 'x', strengths: 'x', weaknesses: 'x', recommendation: 'select' }),
    ).rejects.toMatchObject({ status: 403 });
    // double-booking the interviewer is refused
    await expect(
      hrApi.schedule({ application_id: appId, interview_type: 'technical', date: TODAY, start_time: '10:15', end_time: '11:00', mode: 'online', meeting_url: 'https://meet.example.com/x', interviewer_ids: ['hr-lead'] }),
    ).rejects.toMatchObject({ code: 'INTERVIEWER_BUSY' });
  });

  it('never puts internal reasons or feedback in candidate emails', async () => {
    const { job } = await setupOpening();
    await hrApi.jobStatus(job.id, 'publish');
    await hrApi.apply(application(job.id, job.questions[0].id));
    as('hr-emp');
    const appId = (await hrApi.applications())[0].id;
    const secret = 'CONFIDENTIAL: failed reference check with previous employer';
    await hrApi.action(appId, { action: 'reject', reason: secret });
    await expect(hrApi.action(appId, { action: 'reject' })).rejects.toBeInstanceOf(HrClientError);
    const preview = await hrApi.previewEmail(appId, { template_key: 'rejection' });
    expect(preview.text).not.toContain('CONFIDENTIAL');
    // even an HR-edited message cannot reference internal fields
    await expect(hrApi.sendEmail(appId, { template_key: 'rejection', subject: 'Update', body: 'Reason: {{rejection_reason}}' })).rejects.toMatchObject({ status: 422 });
    const msg = await hrApi.sendEmail(appId, { template_key: 'rejection' });
    expect(msg.status).toBe('sent');
    for (const m of mailer.sent) expect(`${m.subject}\n${m.text}\n${m.html}`).not.toContain('CONFIDENTIAL');
    const d = await hrApi.application(appId);
    expect(d.application.rejection_reason).toBe(secret); // kept internally
    expect(d.emails.some((e) => e.template_key === 'rejection')).toBe(true);
  });

  it('supports hold/resume, multiple rounds, cancellation and stale-edit protection', async () => {
    const { job } = await setupOpening();
    await hrApi.jobStatus(job.id, 'publish');
    await hrApi.apply(application(job.id, job.questions[0].id));
    as('hr-emp');
    const appId = (await hrApi.applications())[0].id;
    let d = await hrApi.action(appId, { action: 'start_screening' });
    const staleVersion = d.application.version!;
    await hrApi.action(appId, { action: 'hold', reason: 'Waiting for budget' });
    await expect(hrApi.action(appId, { action: 'note', reason: 'x', version: staleVersion })).rejects.toMatchObject({ code: 'STALE_VERSION' });
    d = await hrApi.action(appId, { action: 'resume' });
    expect(d.application.pipeline_status).toBe('under_screening');
    await hrApi.action(appId, { action: 'screen', decision: 'suitable', notes: 'ok' });
    await hrApi.action(appId, { action: 'shortlist' });
    const r1 = await hrApi.schedule({ application_id: appId, interview_type: 'hr', date: LATER, start_time: '10:00', end_time: '10:30', mode: 'offline', location: 'HQ', interviewer_ids: ['hr-lead'] });
    const r2 = await hrApi.schedule({ application_id: appId, interview_type: 'technical', date: LATER, start_time: '11:00', end_time: '12:00', mode: 'online', meeting_url: 'https://meet.example.com/y', interviewer_ids: ['eng-1'] });
    expect(r2.round_no).toBe(2);
    await hrApi.reschedule(r1.id, { date: LATER, start_time: '13:00', end_time: '13:30', mode: 'offline', location: 'HQ', reason: 'Clash' });
    expect(mailer.sent.some((m) => m.subject.startsWith('Updated interview schedule'))).toBe(true);
    await hrApi.cancelInterview(r1.id, { reason: 'Not needed', notify_candidate: true });
    await hrApi.cancelInterview(r2.id, { reason: 'Role on hold', notify_candidate: false });
    d = await hrApi.application(appId);
    expect(d.application.pipeline_status).toBe('shortlisted'); // nothing left scheduled
  });
});

describe('HRMS schema and status machine stay in step with the database', () => {
  const sql = fs.readFileSync(path.resolve(__dirname, '../../../supabase/migrations/027_hrms_recruitment.sql'), 'utf8');

  it('the SQL transition graph equals pipeline.ts TRANSITIONS', () => {
    const body = sql.slice(sql.indexOf('FUNCTION public.hr_pipeline_transition_allowed'), sql.indexOf('CREATE OR REPLACE FUNCTION public.tg_career_applications_transition'));
    const pairs = [...body.matchAll(/\('([a-z_]+)','([a-z_]+)'\)/g)].map((m) => `${m[1]}>${m[2]}`).sort();
    const expected = Object.entries(TRANSITIONS).flatMap(([from, tos]) => tos.map((to) => `${from}>${to}`)).sort();
    expect(pairs).toEqual(expected);
  });

  it('every registry column exists in the migrations', () => {
    const all = fs
      .readdirSync(path.resolve(__dirname, '../../../supabase/migrations'))
      .filter((f) => f.endsWith('.sql'))
      .map((f) => fs.readFileSync(path.resolve(__dirname, '../../../supabase/migrations', f), 'utf8'))
      .join('\n');
    const legacyCareers = ['id', 'created_at', 'title', 'department', 'location', 'type', 'description', 'requirements', 'benefits', 'is_active', 'salary_range', 'application_link', 'updated_by'];
    const legacyApps = ['id', 'career_id', 'full_name', 'email', 'phone', 'cv_url', 'status', 'created_at'];
    for (const [table, spec] of Object.entries(TABLES)) {
      for (const col of spec.columns) {
        if (table === 'careers' && legacyCareers.includes(col)) continue;
        if (table === 'career_applications' && legacyApps.includes(col)) continue;
        expect(all, `${table}.${col}`).toMatch(new RegExp(`\\b${col}\\b\\s+(uuid|text|integer|bigint|boolean|jsonb|date|timestamptz|numeric)`));
      }
    }
  });
});

describe('HRMS Amazon SES mailer', () => {
  it('signs SES v2 requests with AWS4-HMAC-SHA256 and encodes MIME + PDF attachments', async () => {
    const { createMailer } = await import('../../../supabase/functions/_shared/hrms/mailer');
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    const mailerImpl = createMailer({
      from: 'Digo Solution Careers <careers@digosolution.com>',
      ses: { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'secret-example', region: 'ap-southeast-1', configurationSet: 'digo-ses' },
      now: () => new Date('2026-12-14T06:00:00Z'),
      fetch: async (url, init) => {
        capturedUrl = url;
        capturedInit = init;
        return new Response(JSON.stringify({ MessageId: 'ses-1' }), { status: 200 });
      },
    });
    const res = await mailerImpl.send({
      to: 'candidate@example.com',
      subject: 'Offer of employment',
      text: 'Hello candidate',
      html: '<p>Hello candidate</p>',
      attachments: [{ filename: 'offer.pdf', content: new TextEncoder().encode('%PDF-1.4') }],
    });
    expect(res).toEqual({ status: 'sent', provider: 'ses' });
    expect(capturedUrl).toBe('https://email.ap-southeast-1.amazonaws.com/v2/email/outbound-emails');
    const hdrs = capturedInit?.headers as Record<string, string>;
    expect(hdrs.Authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\/20261214\/ap-southeast-1\/ses\/aws4_request/);
    expect(hdrs['X-Amz-Date']).toBe('20261214T060000Z');
    const body = JSON.parse(String(capturedInit?.body));
    expect(body.ConfigurationSetName).toBe('digo-ses');
    const mime = atob(body.Content.Raw.Data);
    expect(mime).toContain('Subject: Offer of employment');
    expect(mime).toContain('filename="offer.pdf"');
  });
});
