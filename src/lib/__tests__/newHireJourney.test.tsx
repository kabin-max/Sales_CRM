/**
 * New hire journey, for every department: CV -> selection -> offer -> onboarding
 * -> company email from Admin -> own department -> department work -> attendance,
 * leave, overtime stipend and payslip.
 *
 * Two stores take part: the HRMS repo and crmStore. In Supabase both use the
 * same `email_provisioning_requests` / `profiles` tables; locally they do not.
 * `shareRequestWithAdmin` / `shareResultWithHr` stand in for those shared tables.
 * The dev server's real bridge between the two stores: hrmsDevEmailRequests.test.ts.
 */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityType, type HandoffTask, type Profile } from '@/types/crm';
import type { DmProject, DmTask, SocialContent } from '@/types/marketing';

const auth = vi.hoisted(() => ({ profile: null as unknown }));
vi.mock('@/context/AuthContext', () => {
  const value = () => ({
    user: auth.profile, profile: auth.profile, isLoading: false, loading: false, authError: null,
    signOut: async () => {}, clearAuthError: () => {}, refreshCurrentUser: async () => {},
  });
  return { AuthProvider: ({ children }: { children: unknown }) => children, useAuth: value, useOptionalAuth: value };
});

import { App } from '../../App';
import { preloadAllPages } from '@/lib/lazyPage';
import { ToastProvider } from '@/context/ToastContext';
import { crmService, crmStore, setAuthenticatedActorProfile } from '@/lib/crmStore';
import { cmsService, loadCmsDb } from '@/lib/cmsService';
import { dmService, resetLocalDmState, __setDmServerUnavailableForTests } from '@/lib/marketing/dmService';
import { __setBillingTransportForTests, createBillingClient } from '@/lib/partnerBilling/client';
import { getVisibleNavItems, resolvePermissions } from '@/lib/rbac';
import { MemoryBillingRepo } from '../../../supabase-crm/supabase/functions/_shared/billing/memoryRepo.ts';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { MemoryMailer } from '../../../supabase/functions/_shared/hrms/mailer';
import { HrContext } from '../../../supabase/functions/_shared/hrms/context';
import { runScheduled } from '../../../supabase/functions/_shared/hrms/router';
import { SYSTEM_ACTOR, type DirectoryProfile } from '../../../supabase/functions/_shared/hrms/types';
import { __setHrActorForTests, __setHrTransportForTests, memoryFileStore } from '../hrms/client';
import { hrApi } from '../hrms/api';
import { seedCmsTestState, seedCrmTestState, TEST_USERS } from './testFixtures';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ADMIN = TEST_USERS.ADMIN_AARAV;
const HR_LEAD = TEST_USERS.HR_PRAKASH;
const RECRUITER = 'aaaa1111-0000-4000-8000-000000000001';
const FIN_LEAD = TEST_USERS.ACCOUNTS_SARITA;
const LEADS = {
  sales: TEST_USERS.SALES_RAMESH,
  marketing: TEST_USERS.MARKETING_AAYUSHA,
  hr: HR_LEAD,
  finance: FIN_LEAD,
  support: TEST_USERS.OPS_NITESH,
} as const;
type Dept = keyof typeof LEADS;
const DEPTS = Object.keys(LEADS) as Dept[];
const HOME: Record<Dept, string> = { sales: '/dashboard', marketing: '/marketing', hr: '/hr', finance: '/finance', support: '/support' };
const FOREIGN: Record<Dept, string> = { sales: '/finance/billing', marketing: '/leads', hr: '/leads', finance: '/support/tickets', support: '/marketing/projects' };

/** Items of another section an employee sees on purpose (shared inquiries, payroll). */
const SHARED_ITEMS: Partial<Record<Dept, string[]>> = {
  sales: ['sup-inquiries', 'sup-consultations'],
};

const PDF = btoa('%PDF-1.4\n%%EOF');
const PNG = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a) + 'img');
const PAYROLL = {
  currency: 'NPR', fiscal_year: '2083/84', scheme: 'none', working_days_basis: 26, overtime_multiplier: 1.5,
  tax_slabs_single: [{ up_to: null, rate: 0 }], tax_slabs_married: [{ up_to: null, rate: 0 }], validate_now: true,
};
const SALARY = { effective_from: '2026-11-01', basic_salary: 41600, overtime_hourly_rate: 300 };

let repo: MemoryHrRepo;
let mailer: MemoryMailer;
let seq = 0;

const at = (iso: string) => vi.setSystemTime(new Date(iso));
/** Nepal wall clock -> instant. */
const npt = (date: string, time: string) => at(new Date(`${date}T${time}:00+05:45`).toISOString());
const status = (p: Promise<unknown>, code: number) => expect(p).rejects.toMatchObject({ status: code });
const crmProfile = (id: string) => crmStore.loadLocalDb().profiles.find((p) => p.id === id)!;

function as(id: string): Profile {
  const p = crmProfile(id);
  auth.profile = p;
  setAuthenticatedActorProfile(p);
  __setHrActorForTests(p);
  return p;
}

/** public.profiles is one table in Supabase; HR-owned columns already set stay. */
function syncDirectory(): void {
  const prev = new Map(repo.snapshot().directory.map((p) => [p.id, p]));
  repo.setDirectory(crmStore.loadLocalDb().profiles.map((p): DirectoryProfile => ({
    id: p.id, email: p.email, full_name: p.full_name, department_code: p.department_code!, org_role: p.org_role!,
    status: p.status, phone: p.phone ?? null, job_title: p.job_title ?? null,
    manager_id: prev.get(p.id)?.manager_id ?? p.manager_id ?? null,
    joined_on: prev.get(p.id)?.joined_on ?? p.joined_on ?? null,
  })));
}
const patchDirectory = (id: string, patch: Partial<DirectoryProfile>) =>
  repo.setDirectory(repo.snapshot().directory.map((p) => (p.id === id ? { ...p, ...patch } : p)));

function linkFrom(subject: string, kind: 'offer' | 'onboarding'): string {
  const m = [...mailer.sent].reverse().find((x) => x.subject.startsWith(subject))!;
  return new RegExp(`/${kind}/([a-f0-9]{64})`).exec(m.text)![1];
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  npt('2026-10-05', '10:00');
  window.localStorage.clear();
  await seedCrmTestState();
  seedCmsTestState();
  resetLocalDmState();
  __setDmServerUnavailableForTests(true);
  const db = crmStore.loadLocalDb();
  const set = (id: string, dept: string, org_role: Profile['org_role']) =>
    Object.assign(db.profiles.find((p) => p.id === id)!, { role: dept, department_code: dept, org_role });
  set(ADMIN, 'admin', 'admin');
  for (const d of DEPTS) set(LEADS[d], d, 'team_lead');
  set(TEST_USERS.SALES_SITA, 'sales', 'employee');
  set(TEST_USERS.SALES_BIKASH, 'sales', 'employee');
  db.profiles.push({ ...structuredClone(db.profiles.find((p) => p.id === HR_LEAD)!), id: RECRUITER, email: 'recruiter@digosolution.com', full_name: 'Rec Ruiter', org_role: 'employee' });
  crmStore.saveLocalDb(db);

  repo = new MemoryHrRepo();
  mailer = new MemoryMailer();
  seq = 0;
  __setHrTransportForTests('memory', { repo, mailer, files: memoryFileStore(), now: () => new Date(), randomHex: (n) => (++seq).toString(16).padStart(n * 2, 'a') });
  for (const code of ['admin', ...DEPTS]) await repo.insert('departments', { id: `dept-${code}`, code, name: code });
  syncDirectory();
});

afterEach(() => {
  auth.profile = null;
  setAuthenticatedActorProfile(null);
  __setHrActorForTests(null);
  __setHrTransportForTests(null);
  __setBillingTransportForTests(null);
  vi.useRealTimers();
});

// ---- journey steps -----------------------------------------------------------

const emailFor = (dept: Dept) => `asha.${dept}@digosolution.com`;

/** Steps 1-3: CV to accepted offer. */
async function acceptedOffer(dept: Dept, joining = '2026-11-02'): Promise<string> {
  const lead = LEADS[dept];
  as(HR_LEAD);
  const org = await hrApi.saveDepartment(null, { name: `Org ${dept}`, workspace_department_code: dept, head_profile_id: lead });
  const des = await hrApi.saveDesignation(null, { name: `${dept} associate`, department_id: org.id, reporting_level: 'employee' });
  const job = await hrApi.saveJob(null, { title: `${dept} associate`, department_id: org.id, designation_id: des.id, description: 'Work.', employment_type: 'full_time', positions: 1, work_arrangement: 'onsite', hiring_manager_id: lead });
  await hrApi.jobStatus(job.id, 'publish');
  const application = {
    career_id: job.id, full_name: `Asha ${dept}`, email: `asha.${dept}@example.com`, phone: '+977 9800000010', address: 'Lalitpur', education: 'BBA',
    experience: '2 years', skills: 'Teamwork', cover_letter: 'Hello', consent: true, cv: { name: 'cv.pdf', type: 'application/pdf', data: PDF },
  };
  await status(hrApi.apply({ ...application, consent: false }), 422);
  await hrApi.apply(application);
  await status(hrApi.apply(application), 409);

  as(RECRUITER);
  const apps = await hrApi.applications();
  expect(apps).toHaveLength(1);
  const appId = apps[0].id;
  await hrApi.action(appId, { action: 'start_screening' });
  await hrApi.action(appId, { action: 'screen', decision: 'suitable', notes: 'Good CV' });
  await hrApi.action(appId, { action: 'shortlist' });
  const iv = await hrApi.schedule({ application_id: appId, interview_type: 'technical', date: '2026-10-06', start_time: '14:00', end_time: '15:00', mode: 'offline', location: 'HQ', interviewer_ids: [lead] });
  npt('2026-10-06', '15:30');
  as(lead);
  const five = { technical_knowledge: 5, problem_solving: 5, practical_skills: 5, relevant_experience: 5, communication: 5, overall_suitability: 5 };
  await hrApi.evaluate(iv.id, { scores: five, feedback: 'f', strengths: 's', weaknesses: 'w', recommendation: 'select' });
  const sel = await hrApi.hmDecision(appId, { decision: 'recommend_select', justification: 'Best', proposed_compensation: { currency: 'NPR', basic_salary: 41600, allowances: [], notes: null } });
  expect(sel.application.pipeline_status).toBe('selected');

  as(RECRUITER);
  const offer = await hrApi.createOffer(appId, { ...(await hrApi.offerDefaults(appId)), joining_date: joining, expiry_date: '2026-10-25', signatory_name: 'HR' });
  await hrApi.offerWorkflow(offer.id, { action: 'submit' });
  await status(hrApi.offerWorkflow(offer.id, { action: 'approve' }), 403);
  as(ADMIN);
  await hrApi.offerWorkflow(offer.id, { action: 'approve' });
  as(RECRUITER);
  await hrApi.offerWorkflow(offer.id, { action: 'send' });
  await hrApi.respondOffer(linkFrom('Offer of employment', 'offer'), { response: 'accepted', full_name: `Asha ${dept}` });
  return appId;
}

interface EmailRequest { id: string; full_name: string; requested_company_email: string | null; personal_email: string; department_code: Dept; job_title: string; phone: string | null; status: string }

/** Step 4: onboarding up to (and including) "Complete & request account". */
async function onboard(dept: Dept, companyEmail: string | null = emailFor(dept), joining?: string) {
  const appId = await acceptedOffer(dept, joining);
  const defaults = await hrApi.onboardingDefaults(appId);
  expect(defaults).toMatchObject({ workspace_department_code: dept, manager_id: LEADS[dept] });
  const onb = await hrApi.startOnboarding(appId, { ...defaults, requested_company_email: companyEmail });
  const token = linkFrom('Complete your onboarding', 'onboarding');
  await hrApi.savePublicOnboarding(token, {
    date_of_birth: '1999-05-10', gender: 'female', marital_status: 'single', permanent_address: 'Lalitpur', current_address: 'Kathmandu', personal_phone: '+977 9800000011',
    emergency_contact_name: 'Hari', emergency_contact_relation: 'Father', emergency_contact_phone: '+977 9800000012', citizenship_no: '27-01-76-04567',
    citizenship_issue_district: 'Lalitpur', pan_no: '987654321', bank_name: 'Nabil', bank_branch: 'Pulchowk', bank_account_name: 'Asha', bank_account_no: '001122334455',
  });
  for (const t of ['citizenship', 'bank_document', 'academic']) await hrApi.uploadOnboardingDocument(token, t, { name: `${t}.pdf`, type: 'application/pdf', data: PDF });
  await hrApi.uploadOnboardingDocument(token, 'photo', { name: 'p.png', type: 'image/png', data: PNG });
  await hrApi.submitOnboarding(token);
  as(HR_LEAD);
  await status(hrApi.onboardingAction(onb.id, 'complete'), 409); // not verified yet
  for (const d of (await hrApi.onboarding(onb.id)).documents) await hrApi.reviewOnboardingDocument(d.id, { decision: 'verified' });
  await hrApi.onboardingAction(onb.id, 'verify');
  const done = await hrApi.onboardingAction(onb.id, 'complete');
  return { appId, onbId: onb.id, done };
}

const hrRequests = () => repo.list<EmailRequest>('email_provisioning_requests');

/** Stand-in for the shared Supabase table: HRMS request -> Admin's queue. */
function shareRequestWithAdmin(r: EmailRequest): void {
  const db = crmStore.loadLocalDb();
  db.emailProvisioningRequests.push({ ...r, department_id: r.department_code, org_role: 'employee', requested_by: HR_LEAD, updated_at: new Date().toISOString() } as never);
  crmStore.saveLocalDb(db);
}
/** Stand-in for the shared Supabase table: Admin's result -> HRMS. */
async function shareResultWithHr(id: string): Promise<void> {
  const r = crmStore.loadLocalDb().emailProvisioningRequests.find((x) => x.id === id)!;
  await repo.update('email_provisioning_requests', id, { status: r.status, provisioned_email: r.provisioned_email, provisioned_user_id: r.provisioned_user_id });
  syncDirectory();
}

const provisionInput = (r: EmailRequest) => ({
  requestId: r.id, companyEmail: r.requested_company_email!, password: 'Temp-Pass-12345', fullName: r.full_name,
  personalEmail: r.personal_email, departmentCode: r.department_code, jobTitle: r.job_title, phone: r.phone ?? undefined,
});
const system = () => new HrContext({ actor: SYSTEM_ACTOR, repo, files: memoryFileStore(), mailer, now: () => new Date() });

/** Steps 1-5, returning the new employee's id. */
async function hire(dept: Dept): Promise<string> {
  await onboard(dept);
  const [r] = await hrRequests();
  shareRequestWithAdmin(r);
  npt('2026-11-02', '08:00');
  as(ADMIN);
  const res = await crmStore.provisionEmployeeEmail(provisionInput(r));
  await shareResultWithHr(r.id);
  expect((await runScheduled(system())).accounts_linked).toBe(1);
  return res.userId;
}

let landed = '';
const Probe: React.FC = () => {
  landed = useLocation().pathname;
  return null;
};
async function open(path: string): Promise<{ landed: string; hrefs: string[] }> {
  const el = document.createElement('div');
  document.body.appendChild(el);
  let root: Root;
  await act(async () => {
    root = createRoot(el);
    root.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[path]}><ToastProvider><App /><Probe /></ToastProvider></MemoryRouter>
      </QueryClientProvider>,
    );
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  const hrefs = [...el.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')!);
  await act(async () => root.unmount());
  el.remove();
  return { landed, hrefs };
}

beforeAll(async () => {
  await preloadAllPages();
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  window.matchMedia ??= (() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false })) as never;
  (globalThis as Record<string, unknown>).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  (globalThis as Record<string, unknown>).IntersectionObserver ??= class { observe() {} unobserve() {} disconnect() {} };
}, 120_000);

// ---- the journey, per department ----------------------------------------------

describe.each(DEPTS)('new hire in %s', (dept) => {
  it('CV to linked account: one request, Admin only, right department, role and manager', async () => {
    const { onbId, done } = await onboard(dept);
    expect(done.status).toBe('account_requested');
    const requests = await hrRequests();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ department_code: dept, requested_company_email: emailFor(dept), status: 'pending' });
    as(ADMIN);
    expect((await hrApi.notifications()).filter((n) => n.type === 'hr.onboarding.account')).toHaveLength(1);

    shareRequestWithAdmin(requests[0]);
    for (const id of new Set([HR_LEAD, RECRUITER, LEADS[dept]])) {
      as(id);
      await expect(crmStore.provisionEmployeeEmail(provisionInput(requests[0]))).rejects.toThrow(/FORBIDDEN/);
    }
    as(ADMIN);
    expect((await crmStore.getAdminEmailProvisioningRequests('pending')).map((r) => r.id)).toEqual([requests[0].id]);
    const res = await crmStore.provisionEmployeeEmail(provisionInput(requests[0]));
    expect(res.profile).toMatchObject({ department_code: dept, role: dept, org_role: 'employee', status: 'active' });
    await expect(crmStore.provisionEmployeeEmail(provisionInput(requests[0]))).rejects.toThrow(/already/);

    await shareResultWithHr(requests[0].id);
    expect((await runScheduled(system())).accounts_linked).toBe(1);
    expect((await runScheduled(system())).accounts_linked).toBe(0);
    as(HR_LEAD);
    expect((await hrApi.onboarding(onbId)).onboarding).toMatchObject({ status: 'completed', profile_id: res.userId });
    expect((await hrApi.employee(res.userId)).manager?.id).toBe(LEADS[dept]);
    expect(await repo.list('hr_employee_records', { profile_id: res.userId })).toHaveLength(1);
  });

  it('lands on the own department, with its sidebar, and is kept out of others', async () => {
    const me = as(await hire(dept));
    const home = await open('/');
    expect(home.landed).toBe(HOME[dept]);
    const nav = getVisibleNavItems(resolvePermissions(me), { isAdmin: false, orgRole: 'employee' });
    expect(nav.some((n) => n.section === dept)).toBe(true);
    const foreign = nav.filter((n) => n.section !== dept && n.section !== 'common').map((n) => n.id);
    expect(foreign).toEqual(SHARED_ITEMS[dept] ?? []);
    for (const item of nav) expect((await open(item.path)).landed, item.path).toBe(item.path.split('?')[0]);
    for (const path of [FOREIGN[dept], '/team', '/admin/team']) expect((await open(path)).landed, path).not.toBe(path);
  }, 60_000);

  it('attendance, leave, overtime stipend and payslip', async () => {
    const id = await hire(dept);
    const lead = LEADS[dept];
    as(HR_LEAD);
    await hrApi.savePayrollConfig(PAYROLL);
    await hrApi.saveSalaryStructure(id, SALARY);

    as(id);
    npt('2026-11-03', '10:00');
    await hrApi.checkIn({ work_mode: 'office' });
    await status(hrApi.checkIn({ work_mode: 'office' }), 409);
    npt('2026-11-03', '19:00');
    expect((await hrApi.checkOut({})).worked_minutes).toBe(540);

    const unpaid = (await hrApi.leaveTypes()).find((t) => t.code === 'unpaid')!;
    const leave = await hrApi.applyLeave({ leave_type_id: unpaid.id, start_date: '2026-11-04', end_date: '2026-11-04', reason: 'Family' });
    await status(hrApi.decideLeave(leave.id, { decision: 'approve' }), 403);
    if (lead !== HR_LEAD) {
      as(lead);
      await hrApi.decideLeave(leave.id, { decision: 'approve' });
    }
    as(HR_LEAD);
    expect((await hrApi.decideLeave(leave.id, { decision: 'approve' })).status).toBe('approved');

    as(id);
    await status(hrApi.requestOvertime({ month: '2026-11' }), 409); // month still open
    npt('2026-12-01', '10:00');
    const req = await hrApi.requestOvertime({ month: '2026-11' });
    expect(req).toMatchObject({ status: 'pending_team_lead', overtime_minutes: 180, amount: 900 });
    as(lead);
    expect((await hrApi.overtimeRequests()).find((r) => r.id === req.id)).toMatchObject({ can_review: true, amount: lead === HR_LEAD ? 900 : null });
    await hrApi.decideOvertime(req.id, { decision: 'approve' });
    as(HR_LEAD);
    expect((await hrApi.decideOvertime(req.id, { decision: 'approve' })).status).toBe('approved');
    const { run, payslips } = await hrApi.generatePayrollRun({ year: 2026, month: 11 });
    expect(payslips.find((s) => s.profile_id === id)).toMatchObject({ overtime_pay: 900, present_days: 1, unpaid_leave_days: 1 });
    await hrApi.advancePayrollRun(run.id, { action: 'hr_verify' });
    await status(hrApi.advancePayrollRun(run.id, { action: 'finance_approve' }), 403);
    as(FIN_LEAD);
    await hrApi.advancePayrollRun(run.id, { action: 'finance_approve' });
    await hrApi.advancePayrollRun(run.id, { action: 'mark_paid', payment_reference: 'REF-1' });
    as(id);
    expect(await hrApi.myPayslips()).toHaveLength(1);
    expect((await hrApi.overtimeRequests({ mine: true }))[0]).toMatchObject({ paid: true, amount: 900 });
  });
});

// ---- department work as the new hire --------------------------------------------

describe('department features as the new hire', () => {
  it('sales: lead -> follow-up -> client, daily report, incentive via Team Lead and HR', async () => {
    const id = await hire('sales');
    as(id);
    const input = { name: 'Buyer', company_name: 'Buyer Pvt', phone: '+977-9811111111', email: 'buyer@lead.test', city: 'Kathmandu', source: 'website' as const, interests: ['AWS resale/billing' as const] };
    await expect(crmStore.createLead({ ...input, name: '', phone: '' })).rejects.toThrow();
    const lead = await crmStore.createLead(input);
    expect(lead.owner_id).toBe(id);
    await expect(crmStore.updateLead('lead-002', { notes: 'x' })).rejects.toThrow(/FORBIDDEN/);
    await crmStore.transitionLeadStatus(lead.id, 'contacted');
    const fu = await crmStore.scheduleFollowUp({ leadId: lead.id, type: ActivityType.CALL, notes: 'call', dueAt: '2026-11-03T05:00:00Z' });
    await crmStore.completeActivity(fu.id, 'done');
    await crmStore.transitionLeadStatus(lead.id, 'qualified');
    const { client } = await crmStore.convertLead(lead.id, { valueNpr: 100000 });
    expect(crmStore.loadLocalDb().clients.find((c) => c.id === client.id)!.owner_id).toBe(id);
    const log = await crmStore.saveDailyProgressLog({ userId: id, logDate: '2026-11-02', callsCount: 0, meetingsCount: 0, highlights: 'First day report' });
    expect(log.user_id).toBe(id);

    await expect(crmStore.createIncentiveRequest({ requestedAmountNpr: 5000 })).rejects.toThrow(/TARGET_NOT_MET/);
    const db = crmStore.loadLocalDb();
    db.targets.push({ id: 't-new', user_id: id, period_month: '2026-11-01', revenue_target_npr: 50000, clients_target: 1, daily_calls_target: 1, daily_meetings_target: 1, created_at: '', updated_at: '' } as never);
    crmStore.saveLocalDb(db);
    const inc = await crmStore.createIncentiveRequest({ requestedAmountNpr: 5000 });
    await expect(crmStore.reviewIncentiveRequest(inc.id, { action: 'forward_to_hr' })).rejects.toThrow(/FORBIDDEN/);
    as(LEADS.marketing);
    await expect(crmStore.reviewIncentiveRequest(inc.id, { action: 'forward_to_hr' })).rejects.toThrow(/FORBIDDEN/);
    as(LEADS.sales);
    await crmStore.reviewIncentiveRequest(inc.id, { action: 'forward_to_hr' });
    as(HR_LEAD);
    expect((await crmStore.reviewIncentiveRequest(inc.id, { action: 'approve' })).status).toBe('approved');
  });

  it('marketing: task through review, social approval, blog publishing', async () => {
    const me = as(await hire('marketing'));
    const lead = crmProfile(LEADS.marketing);
    const project = await dmService.execute<DmProject>(lead, { type: 'project.create', input: { name: 'Launch', member_ids: [me.id] } });
    const task = await dmService.execute<DmTask>(lead, { type: 'task.create', input: { project_id: project.id, title: 'Copy', assignee_id: me.id } });
    await expect(dmService.execute(lead, { type: 'task.create', input: { project_id: project.id, title: '' } })).rejects.toThrow();
    expect((await dmService.getSnapshot(me)).tasks.map((t) => t.id)).toEqual([task.id]);
    await dmService.execute(me, { type: 'task.move', id: task.id, status: 'in_progress' });
    await dmService.execute(me, { type: 'task.move', id: task.id, status: 'in_review' });
    await expect(dmService.execute(me, { type: 'task.review', id: task.id, decision: 'approve' })).rejects.toThrow();
    expect((await dmService.execute<DmTask>(lead, { type: 'task.review', id: task.id, decision: 'approve' })).status).toBe('completed');

    const post = await dmService.execute<SocialContent>(me, { type: 'content.create', input: { title: 'Post', brand: 'Digo', platform: 'facebook', caption: 'Hi' } });
    for (const s of ['planned', 'content_creation', 'internal_review'] as const) await dmService.execute(me, { type: 'content.move', id: post.id, status: s });
    expect((await dmService.execute<SocialContent>(lead, { type: 'content.review', id: post.id, decision: 'approve' })).status).toBe('approved');

    const blog = { title: 'Post', slug: 'new-hire-post', content: '<p>x</p>', category: 'Cloud', status: 'published' as const, featured_image_url: '', author_name: 'A', show_on_solution: true, show_on_academy: false };
    await expect(cmsService.saveBlog(blog, me)).rejects.toThrow(/PERMISSION_DENIED/);
    const draft = await cmsService.saveBlog({ ...blog, status: 'awaiting_approval' }, me);
    as(lead.id);
    expect((await cmsService.saveBlog({ ...draft, status: 'published' }, lead, { existingStatus: 'awaiting_approval' })).status).toBe('published');
    await expect(dmService.getSnapshot(crmProfile(TEST_USERS.SALES_SITA))).rejects.toThrow(/Marketing/);
  });

  it('hr: the new hire can recruit and decide leave, but not run HR administration', async () => {
    const id = await hire('hr');
    as(id);
    expect((await hrApi.applications()).length).toBe(1);
    expect((await hrApi.employees({})).items.length).toBeGreaterThan(5);
    await status(hrApi.payrollRuns(), 403);
    await status(hrApi.savePayrollConfig(PAYROLL), 403);
    await status(hrApi.manualAttendance({ profile_id: id, work_date: '2026-11-02', check_in_time: '10:00', check_out_time: '20:00', reason: 'self' }), 403);
    as(TEST_USERS.SALES_SITA);
    await status(hrApi.applications().then((a) => (a.length ? a : Promise.reject({ status: 403 }))), 403);
    const type = (await hrApi.leaveTypes()).find((t) => t.code === 'unpaid')!;
    const leave = await hrApi.applyLeave({ leave_type_id: type.id, start_date: '2026-11-05', end_date: '2026-11-05', reason: 'x' });
    as(id);
    expect((await hrApi.decideLeave(leave.id, { decision: 'approve' })).status).toBe('approved');
  });

  it('finance: billing handoff from Sales and partner bills', async () => {
    const id = await hire('finance');
    const sales = TEST_USERS.SALES_SITA;
    await crmService.updateLead(sales, 'lead-001', { status: 'contacted' });
    await crmService.updateLead(sales, 'lead-001', { status: 'qualified' });
    const { client } = await crmService.convertLeadToClient(sales, 'lead-001', { valueNpr: 200000 });
    const [task] = await crmService.listHandoffTasks(FIN_LEAD, { clientId: client.id, department: 'accounts' });
    await expect(crmService.assignHandoffTask(id, task.id, id)).rejects.toThrow();
    await crmService.assignHandoffTask(FIN_LEAD, task.id, id);
    expect((await crmService.updateHandoffTask(id, task.id, { invoice_number: 'INV-1', payment_status: 'invoiced', status: 'completed' })).status).toBe('completed');

    __setBillingTransportForTests('memory', new MemoryBillingRepo(), () => new Date());
    const P = '11111111-1111-4111-8111-111111111111';
    const bill = { partner_id: P, partner: { company_name: 'Partner', email: 'p@partner.invalid' }, idempotency_key: 'journey-key-000001', service_description: 'Hosting', billing_type: 'monthly', quantity: 2, unit_price: 1000, discount_type: 'percentage', discount_rate: 0, billing_start_date: '2026-11-01', billing_due_date: '2026-11-30', notes: '' };
    const mine = createBillingClient(crmProfile(id));
    await expect(mine.create({ ...bill, quantity: -1 } as never)).rejects.toBeTruthy();
    const b = await mine.create(bill as never);
    const edited = await mine.update(b.id, { quantity: 3 } as never, b.version);
    await status(mine.setStatus(b.id, 'paid', edited.version), 403);
    expect((await createBillingClient(crmProfile(FIN_LEAD)).setStatus(b.id, 'paid', edited.version)).payment_status).toBe('paid');
    await status(createBillingClient(crmProfile(sales)).list(), 403);
  });

  it('support: ticket, inquiry and ops handoff, assigned by the Team Lead', async () => {
    const me = as(await hire('support'));
    const lead = crmProfile(LEADS.support);
    expect(await cmsService.listSupportTickets(me)).toEqual([]);
    as(lead.id);
    await cmsService.assignSupportTicket('tck-test-1042', { assignedEmail: me.email, assignedTo: me.id, assignedName: me.full_name }, lead);
    await cmsService.assignInquiry(loadCmsDb().inquiries[0], { target: me, profiles: crmStore.loadLocalDb().profiles }, lead);
    as(me.id);
    const [ticket] = await cmsService.listSupportTickets(me);
    await cmsService.sendSupportReply({ ticket, message: 'On it', actorId: me.id, actorEmail: me.email });
    expect((await cmsService.updateSupportTicketStatus(ticket, 'closed', me.email)).updates.status).toBe('closed');
    expect(await cmsService.listInquiries(me)).toHaveLength(1);

    as(TEST_USERS.SALES_SITA);
    const handoff = await crmStore.createHandoffTask({
      client_id: 'cli-101', client_name: 'N', company_name: 'C', value_npr: 1, business_line: 'Digo Solution', department: 'ops', task_type: 'aws_account_setup',
      title: 'Setup', description: 'd', status: 'pending', assigned_to: null, assigned_name: null, due_date: '2026-11-05',
    } as Omit<HandoffTask, 'id' | 'created_at' | 'updated_at'>);
    as(lead.id);
    await crmStore.assignHandoffTask(handoff.id, me.id);
    as(me.id);
    expect((await crmStore.updateHandoffTask(handoff.id, { status: 'completed' })).status).toBe('completed');
  });
});

// ---- hand-off gaps ----------------------------------------------------------------

describe('hand-off between HR and Admin', () => {
  it('keeps the agreed joining date, so days before it are not deducted as absence', async () => {
    await onboard('sales', emailFor('sales'), '2026-11-16');
    const [r] = await hrRequests();
    shareRequestWithAdmin(r);
    npt('2026-11-02', '09:00'); // account ready two weeks early
    as(ADMIN);
    const { userId } = await crmStore.provisionEmployeeEmail(provisionInput(r));
    await shareResultWithHr(r.id);
    await runScheduled(system());
    as(HR_LEAD);
    await hrApi.savePayrollConfig(PAYROLL);
    await hrApi.saveSalaryStructure(userId, SALARY);
    npt('2026-11-15', '12:00');
    const { payslips } = await hrApi.generatePayrollRun({ year: 2026, month: 11 });
    expect(payslips.find((s) => s.profile_id === userId)!.absent_days).toBe(0);
  });

  it('HR can correct the company email after Admin rejects the request', async () => {
    const { onbId } = await onboard('sales');
    const [r] = await hrRequests();
    await repo.update('email_provisioning_requests', r.id, { status: 'rejected' });
    as(HR_LEAD);
    await hrApi.updateOnboarding(onbId, { requested_company_email: 'asha.new@digosolution.com' });
    // The scheduled job hands it back to HR and tells them, once.
    await repo.update('email_provisioning_requests', r.id, { rejection_reason: 'Name taken' });
    await runScheduled(system());
    await runScheduled(system());
    const d = await hrApi.onboarding(onbId);
    expect(d).toMatchObject({ onboarding: { status: 'verified' }, email_request: { status: 'rejected', rejection_reason: 'Name taken' } });
    expect((await hrApi.notifications()).filter((n) => n.type === 'hr.onboarding.account_rejected')).toHaveLength(1);
    expect(await hrApi.onboardingAction(onbId, 'complete')).toMatchObject({ status: 'account_requested' });
    expect((await hrRequests()).filter((x) => x.status === 'pending')).toMatchObject([{ requested_company_email: 'asha.new@digosolution.com' }]);
  });

  it("does not attach the hire to a different employee's account with the same email", async () => {
    await expect(onboard('sales', 'sita.sharma@digosolution.com')).rejects.toMatchObject({ status: 409, code: 'ACCOUNT_EXISTS' });
    const [o] = await hrApi.onboardingList();
    expect(o.status).toBe('verified');
    expect(o.profile_id ?? null).toBeNull(); // nothing was linked
    // The same person after all: HR says so.
    expect(await hrApi.onboardingAction(o.id, 'complete', { link_existing: true })).toMatchObject({ status: 'completed', profile_id: TEST_USERS.SALES_SITA });
  });

  it('does not complete onboarding on a deactivated account', async () => {
    const db = crmStore.loadLocalDb();
    db.profiles.find((p) => p.id === TEST_USERS.SALES_BIKASH)!.status = 'deactivated';
    crmStore.saveLocalDb(db);
    syncDirectory();
    await expect(onboard('sales', crmProfile(TEST_USERS.SALES_BIKASH).email)).rejects.toMatchObject({ status: 409, code: 'ACCOUNT_INACTIVE' });
  });

  it('refuses a company email outside the company domain when HR enters it', async () => {
    const appId = await acceptedOffer('sales');
    await status(hrApi.startOnboarding(appId, { ...(await hrApi.onboardingDefaults(appId)), requested_company_email: 'asha@gmail.com' }), 422);
  });
});

// ---- trying to break the overtime stipend --------------------------------------------

describe('overtime stipend edge cases', () => {
  const EMP = TEST_USERS.SALES_SITA;
  const LEAD = LEADS.sales;
  const day = (work_date: string, hours: number, profile_id: string = EMP, work_mode = 'office') =>
    repo.insert<{ id: string }>('hr_attendance_records', {
      profile_id, work_date, work_mode, status: 'present', source: 'portal_checkin', check_in_at: `${work_date}T03:15:00Z`,
      check_out_at: new Date(Date.parse(`${work_date}T03:15:00Z`) + hours * 3_600_000).toISOString(),
      worked_minutes: Math.round(hours * 60), late_minutes: 0, early_leave_minutes: 0, overtime_minutes: 0,
    });
  const ask = async (month = '2026-11', who: string = EMP) => {
    as(who);
    return (await hrApi.requestOvertime({ month })).id;
  };
  const approve = async (who: string, id: string) => {
    as(who);
    return (await hrApi.decideOvertime(id, { decision: 'approve' })).status;
  };
  const slipOf = async (year: number, month: number) => {
    as(HR_LEAD);
    return (await hrApi.generatePayrollRun({ year, month })).payslips.find((s) => s.profile_id === EMP)!;
  };

  beforeEach(async () => {
    npt('2026-12-02', '10:00');
    as(HR_LEAD);
    await hrApi.savePayrollConfig(PAYROLL);
    await hrApi.saveSalaryStructure(EMP, SALARY);
    await day('2026-11-02', 9);
  });

  it('counts one minute over the limit and nothing at exactly 6 hours', async () => {
    await day('2026-10-01', 6);
    await day('2026-10-02', 6 + 1 / 60);
    await day('2026-10-05', 12, EMP, 'field');
    as(EMP);
    expect(await hrApi.overtimePreview('2026-10')).toMatchObject({ overtime_minutes: 1, days: [{ date: '2026-10-02' }] });
  });

  it('year boundary: December opens at Nepal midnight on 1 January and is paid by the January run', async () => {
    await day('2026-12-31', 8);
    await day('2027-01-01', 12);
    at('2026-12-31T18:14:59Z');
    as(EMP);
    await status(hrApi.requestOvertime({ month: '2026-12' }), 409);
    at('2026-12-31T18:15:00Z');
    const id = await ask('2026-12');
    await approve(LEAD, id);
    await approve(HR_LEAD, id);
    expect(await slipOf(2027, 1)).toMatchObject({ overtime_hours: 2, overtime_pay: 600 });
  });

  it('two late months are paid together, once', async () => {
    await day('2026-10-05', 7);
    for (const m of ['2026-10', '2026-11']) {
      const id = await ask(m);
      await approve(LEAD, id);
      await approve(HR_LEAD, id);
    }
    expect((await slipOf(2026, 11)).overtime_pay).toBe(1200);
    expect((await slipOf(2026, 12)).overtime_pay).toBe(0);
  });

  it('a correction approved during review changes the figures; one that removes the overtime stops approval', async () => {
    const id = await ask();
    const correct = async (out: string) => {
      as(EMP);
      const c = await hrApi.submitCorrection({ work_date: '2026-11-02', requested_check_in: '09:00', requested_check_out: out, reason: 'Wrong time' });
      as(HR_LEAD);
      await hrApi.decideCorrection(c.id, { decision: 'approve' });
    };
    await correct('16:00');
    expect((await hrApi.overtimeRequests())[0].amount).toBe(300);
    await approve(LEAD, id);
    await correct('15:00');
    as(HR_LEAD);
    await status(hrApi.decideOvertime(id, { decision: 'approve' }), 409);
    expect((await hrApi.decideOvertime(id, { decision: 'reject', note: 'No overtime left' })).status).toBe('rejected');
  });

  it('stays frozen after approval, whatever changes later', async () => {
    const id = await ask();
    await approve(LEAD, id);
    await approve(HR_LEAD, id);
    await hrApi.saveSalaryStructure(EMP, { ...SALARY, overtime_hourly_rate: 999 });
    await hrApi.manualAttendance({ profile_id: EMP, work_date: '2026-11-02', check_in_time: '09:00', check_out_time: '10:00', reason: 'late fix' });
    expect((await slipOf(2026, 11)).overtime_pay).toBe(900);
  });

  it('follows the employee to the new department during review', async () => {
    const id = await ask();
    patchDirectory(EMP, { department_code: 'support' });
    as(LEAD);
    await status(hrApi.decideOvertime(id, { decision: 'approve' }), 403);
    expect(await approve(LEADS.support, id)).toBe('pending_hr');
  });

  it('a new Team Lead takes over an open request', async () => {
    const id = await ask();
    patchDirectory(LEAD, { status: 'deactivated' });
    patchDirectory(TEST_USERS.SALES_BIKASH, { org_role: 'team_lead' });
    expect(await approve(TEST_USERS.SALES_BIKASH, id)).toBe('pending_hr');
  });

  it('cannot be approved twice at one stage, nor by the employee', async () => {
    const id = await ask();
    as(EMP);
    await status(hrApi.decideOvertime(id, { decision: 'approve' }), 403);
    await approve(LEAD, id);
    as(LEAD);
    await status(hrApi.decideOvertime(id, { decision: 'approve' }), 403);
    await approve(HR_LEAD, id);
    await status(hrApi.decideOvertime(id, { decision: 'approve' }), 409);
  });

  it('cancel and regenerate, also after finance approval, pays the stipend once', async () => {
    const id = await ask();
    await approve(LEAD, id);
    await approve(HR_LEAD, id);
    const { run } = await hrApi.generatePayrollRun({ year: 2026, month: 11 });
    await hrApi.advancePayrollRun(run.id, { action: 'hr_verify' });
    as(FIN_LEAD);
    await hrApi.advancePayrollRun(run.id, { action: 'finance_approve' });
    as(HR_LEAD);
    await hrApi.advancePayrollRun(run.id, { action: 'cancel' });
    expect((await slipOf(2026, 11)).overtime_pay).toBe(900);
    expect((await slipOf(2026, 12)).overtime_pay).toBe(0);
  });

  // Behaviour to confirm with the business, not asserted as right:
  it('POLICY: a raise during review reprices last month at the new rate', async () => {
    const id = await ask();
    await approve(LEAD, id);
    as(HR_LEAD);
    await hrApi.saveSalaryStructure(EMP, { ...SALARY, effective_from: '2026-12-01', overtime_hourly_rate: 600 });
    await approve(HR_LEAD, id);
    expect((await hrApi.overtimeRequests())[0].amount).toBe(1800);
  });
  it('POLICY: a new limit applies to requests already sent', async () => {
    await ask();
    as(HR_LEAD);
    await hrApi.saveAttendanceSettings({ work_start_time: '10:00', work_end_time: '18:00', stipend_after_hours: 8 });
    expect((await hrApi.overtimeRequests())[0].overtime_minutes).toBe(60);
  });
  it('POLICY: for an HR employee the HR lead gives both approvals', async () => {
    await day('2026-11-02', 9, RECRUITER);
    as(HR_LEAD);
    await hrApi.saveSalaryStructure(RECRUITER, SALARY);
    const id = await ask('2026-11', RECRUITER);
    expect([await approve(HR_LEAD, id), await approve(HR_LEAD, id)]).toEqual(['pending_hr', 'approved']);
  });

  it('goes to HR when the Team Lead leaves and nobody replaces them', async () => {
    const id = await ask();
    patchDirectory(LEAD, { status: 'deactivated' });
    expect(await approve(HR_LEAD, id)).toBe('approved');
  });

  it('is not paid twice when HR types the hours into an existing draft payslip', async () => {
    const nov = await slipOf(2026, 11);
    const id = await ask();
    await approve(LEAD, id);
    await approve(HR_LEAD, id);
    const typed = (await hrApi.adjustPayslip(nov.id, { overtime_hours: 3 }).catch(() => null))?.payslips.find((s) => s.id === nov.id)?.overtime_pay ?? 0;
    expect(typed + (await slipOf(2026, 12)).overtime_pay).toBe(900);
  });

  it('is not shown as paid when HR removed it from the payslip', async () => {
    const id = await ask();
    await approve(LEAD, id);
    await approve(HR_LEAD, id);
    const nov = await slipOf(2026, 11);
    await hrApi.adjustPayslip(nov.id, { overtime_hours: 0 });
    await hrApi.advancePayrollRun(nov.run_id, { action: 'hr_verify' });
    as(FIN_LEAD);
    await hrApi.advancePayrollRun(nov.run_id, { action: 'finance_approve' });
    await hrApi.advancePayrollRun(nov.run_id, { action: 'mark_paid', payment_reference: 'R' });
    as(EMP);
    expect((await hrApi.overtimeRequests({ mine: true }))[0].paid).toBe(false);
  });

  it('is still paid when the employee leaves after approval', async () => {
    const id = await ask();
    await approve(LEAD, id);
    await approve(HR_LEAD, id);
    await hrApi.saveSalaryStructure(TEST_USERS.SALES_BIKASH, SALARY);
    patchDirectory(EMP, { status: 'deactivated' });
    const slip = await slipOf(2026, 12);
    expect(slip).toMatchObject({ basic_salary: 0, overtime_pay: 900, gross_salary: 900 });
    // Adjusting it must not bring the monthly salary back.
    const adjusted = await hrApi.adjustPayslip(slip.id, { bonus: 100 });
    expect(adjusted.payslips.find((s) => s.id === slip.id)).toMatchObject({ basic_salary: 0, gross_salary: 1000 });
  });

  it('counts an office shift that ends after midnight', async () => {
    as(EMP);
    npt('2026-12-03', '16:00');
    await hrApi.checkIn({ work_mode: 'office' });
    npt('2026-12-04', '00:30');
    expect((await hrApi.attendanceRecords({ mine: true })).open_shift?.work_date).toBe('2026-12-03');
    expect(await hrApi.checkOut({})).toMatchObject({ work_date: '2026-12-03', worked_minutes: 510, early_leave_minutes: 0 });
    npt('2027-01-02', '10:00');
    expect((await hrApi.overtimePreview('2026-12')).days).toEqual([{ date: '2026-12-03', limit_hours: 6, worked_minutes: 510, overtime_minutes: 150 }]);
  });

  it('accepts a next-morning time in a correction, but not a mistyped one or a forgotten check-out', async () => {
    as(EMP);
    await status(hrApi.submitCorrection({ work_date: '2026-12-01', requested_check_in: '10:00', requested_check_out: '09:00', reason: 'typo' }), 422);
    const c = await hrApi.submitCorrection({ work_date: '2026-12-01', requested_check_in: '16:00', requested_check_out: '00:30', reason: 'Late release' });
    as(HR_LEAD);
    await hrApi.decideCorrection(c.id, { decision: 'approve' });
    as(EMP);
    expect((await hrApi.attendanceRecords({ mine: true })).records.find((r) => r.work_date === '2026-12-01')).toMatchObject({ worked_minutes: 510 });
    npt('2026-12-03', '10:00');
    await hrApi.checkIn({ work_mode: 'office' });
    npt('2026-12-04', '09:55');
    await status(hrApi.checkOut({}), 409);
  });
});
