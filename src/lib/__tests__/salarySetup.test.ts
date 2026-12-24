/** HR has 7 days from the joining date to collect bank information and set the salary. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { hrApi } from '@/lib/hrms/api';
import { __setHrActorForTests, __setHrTransportForTests, memoryFileStore } from '@/lib/hrms/client';
import { HrContext } from '../../../supabase/functions/_shared/hrms/context';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { MemoryMailer } from '../../../supabase/functions/_shared/hrms/mailer';
import { sendSalarySetupReminders } from '../../../supabase/functions/_shared/hrms/salarySetup';
import { SYSTEM_ACTOR, type DirectoryProfile } from '../../../supabase/functions/_shared/hrms/types';
import type { Profile } from '@/types/crm';

const person = (id: string, dept: string, role: string, joined: string | null = null): DirectoryProfile =>
  ({ id, email: `${id}@digosolution.com`, full_name: id, department_code: dept, org_role: role, status: 'active', job_title: 'Staff', manager_id: null, joined_on: joined }) as DirectoryProfile;
const people = [
  person('boss', 'admin', 'admin'),
  person('hr-lead', 'hr', 'team_lead'),
  person('hr-emp', 'hr', 'employee'),
  person('fin-emp', 'finance', 'employee'),
  person('new', 'sales', 'employee', '2026-12-01'),
  person('old', 'sales', 'employee', '2024-01-01'),
];
const as = (id: string) => __setHrActorForTests(people.find((p) => p.id === id) as unknown as Profile);
const PDF = btoa('%PDF-1.4\n%%EOF');

let repo: MemoryHrRepo;
let today: string;
const now = () => new Date(`${today}T06:00:00Z`);
const remind = () => sendSalarySetupReminders(new HrContext({ actor: SYSTEM_ACTOR, repo, files: memoryFileStore(), mailer: new MemoryMailer(), now }));
const notes = async (user: string) => (await repo.list<{ type: string; title: string; body: string }>('notifications', { user_id: user })).filter((n) => n.type.startsWith('hr.salary_setup'));
const row = async (id: string) => (await hrApi.salarySetup()).find((r) => r.profile_id === id);

beforeEach(() => {
  today = '2026-12-02';
  repo = new MemoryHrRepo();
  repo.setDirectory(people);
  __setHrTransportForTests('memory', { repo, mailer: new MemoryMailer(), files: memoryFileStore(), now });
});
afterEach(() => {
  __setHrActorForTests(null);
  __setHrTransportForTests(null);
});

it('lists what is missing until HR has everything, then drops the employee', async () => {
  as('hr-lead');
  expect(await row('new')).toMatchObject({ due_on: '2026-12-08', overdue: false, missing: ['salary', 'bank_details', 'bank_document'] });
  expect((await row('old'))!.missing).toEqual(['salary', 'bank_details']);
  expect(await row('boss')).toBeUndefined();

  await hrApi.updateEmployeeSensitive('new', { bank_name: 'Nabil Bank', bank_account_name: 'New', bank_account_no: '001122334455' });
  await hrApi.uploadEmployeeDocument('new', { title: 'Cheque', doc_type: 'bank_document', sensitive: true, file: { name: 'c.pdf', type: 'application/pdf', data: PDF } });
  expect((await row('new'))!.missing).toEqual(['salary']);
  today = '2026-12-09';
  expect((await row('new'))!.overdue).toBe(true);
  await hrApi.saveSalaryStructure('new', { effective_from: '2026-12-01', currency: 'NPR', basic_salary: 50000 });
  expect(await row('new')).toBeUndefined();
  expect(await remind()).toBe(0);
});

it('reminds HR once at each stage and brings in the administrator when late', async () => {
  for (const [day, expected] of [['2026-12-02', 1], ['2026-12-03', 0], ['2026-12-06', 1], ['2026-12-08', 0], ['2026-12-09', 1], ['2026-12-10', 0]] as const) {
    today = day;
    expect(await remind(), day).toBe(expected);
  }
  expect((await notes('hr-lead')).map((n) => n.type)).toEqual(['hr.salary_setup.open', 'hr.salary_setup.due_soon', 'hr.salary_setup.overdue']);
  expect((await notes('hr-lead'))[0]).toMatchObject({ title: 'Set up salary by 2026-12-08: new', body: 'Still needed: salary, bank details, bank document' });
  expect((await notes('boss')).map((n) => n.type)).toEqual(['hr.salary_setup.overdue']);
  expect(await notes('new')).toEqual([]);
});

it('lets Finance follow the list without offer pay, and nobody else', async () => {
  as('fin-emp');
  expect((await row('new'))!.offer).toBeNull();
  for (const id of ['hr-emp', 'new']) {
    as(id);
    await expect(hrApi.salarySetup()).rejects.toMatchObject({ status: 403 });
  }
});
