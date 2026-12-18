import { beforeEach, describe, expect, it } from 'vitest';
import { crmService, loadLocalDb, saveLocalDb } from '@/lib/crmStore';
import { buildDepartmentTasks, departmentMembers } from '@/lib/departmentTaskBoard';
import {
  currentWeekStart,
  formatWeekRange,
  isWeekStart,
  shiftWeek,
  weekEndFor,
  weekStartFor,
} from '@/lib/weeklyReportWeek';
import type { Activity, HandoffTask } from '@/types/crm';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

const SALES_LEAD = TEST_USERS.SALES_RAMESH; // promoted to Team Lead below
const MARKETING_LEAD = TEST_USERS.MARKETING_AAYUSHA; // promoted to Team Lead below
const ADMIN = TEST_USERS.ADMIN_AARAV;
const EMPLOYEE = TEST_USERS.SALES_SITA;

const REPORT = {
  work_completed: 'Closed three onboarding deals and cleared the follow-up backlog.',
  pending_items: 'Two quotes waiting on MD approval.',
  comments: 'Need one more rep in January.',
};

describe('weekly report weeks', () => {
  it('uses Sunday–Saturday weeks', () => {
    expect(weekStartFor('2026-12-18')).toBe('2026-12-13'); // Friday → Sunday
    expect(weekStartFor('2026-12-13')).toBe('2026-12-13');
    expect(weekEndFor('2026-12-13')).toBe('2026-12-19');
    expect(shiftWeek('2026-12-13', -1)).toBe('2026-12-06');
    expect(isWeekStart('2026-12-13')).toBe(true);
    expect(isWeekStart('2026-12-14')).toBe(false);
    expect(formatWeekRange('2026-12-27')).toBe('Dec 27 – Jan 2, 2027');
  });
});

describe('weekly reports', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await seedCrmTestState();
    const db = loadLocalDb();
    for (const id of [SALES_LEAD, MARKETING_LEAD]) {
      db.profiles.find((p) => p.id === id)!.org_role = 'team_lead';
    }
    saveLocalDb(db);
  });

  it('lets a Team Lead submit and revise their own department only', async () => {
    const created = await crmService.submitWeeklyReport(SALES_LEAD, REPORT);
    expect(created.department_code).toBe('sales');
    expect(created.week_start).toBe(currentWeekStart());
    expect(created.week_end).toBe(weekEndFor(currentWeekStart()));

    const revised = await crmService.submitWeeklyReport(SALES_LEAD, {
      ...REPORT,
      comments: 'Updated after Friday stand-up.',
    });
    expect(revised.id).toBe(created.id);
    expect(loadLocalDb().weeklyReports).toHaveLength(1);
  });

  it('refuses Admins and employees as submitters', async () => {
    await expect(crmService.submitWeeklyReport(ADMIN, REPORT)).rejects.toThrow(/FORBIDDEN/);
    await expect(crmService.submitWeeklyReport(EMPLOYEE, REPORT)).rejects.toThrow(/FORBIDDEN/);
  });

  it('accepts only this week or last week, with a real summary', async () => {
    const thisWeek = currentWeekStart();
    await crmService.submitWeeklyReport(SALES_LEAD, { ...REPORT, week_start: shiftWeek(thisWeek, -1) });
    await expect(
      crmService.submitWeeklyReport(SALES_LEAD, { ...REPORT, week_start: shiftWeek(thisWeek, -2) })
    ).rejects.toThrow(/REPORT_LOCKED/);
    await expect(
      crmService.submitWeeklyReport(SALES_LEAD, { ...REPORT, week_start: shiftWeek(thisWeek, 1) })
    ).rejects.toThrow(/REPORT_LOCKED/);
    await expect(
      crmService.submitWeeklyReport(SALES_LEAD, { ...REPORT, week_start: '2026-12-15' })
    ).rejects.toThrow(/Sunday/);
    await expect(
      crmService.submitWeeklyReport(SALES_LEAD, { ...REPORT, work_completed: 'done' })
    ).rejects.toThrow(/VALIDATION/);
  });

  it('shows Admin every department, submitted or pending', async () => {
    await crmService.submitWeeklyReport(SALES_LEAD, REPORT);
    const rows = await crmService.getWeeklyReportStatus(ADMIN);
    expect(rows.map((r) => r.department_code).sort()).toEqual(
      ['finance', 'hr', 'marketing', 'sales', 'support'].sort()
    );
    const sales = rows.find((r) => r.department_code === 'sales')!;
    expect(sales.report?.work_completed).toBe(REPORT.work_completed);
    expect(sales.team_lead_id).toBe(SALES_LEAD);
    const marketing = rows.find((r) => r.department_code === 'marketing')!;
    expect(marketing.report).toBeNull();
    expect(marketing.team_lead_id).toBe(MARKETING_LEAD);
  });

  it("keeps Team Leads out of other departments' reports", async () => {
    await crmService.submitWeeklyReport(SALES_LEAD, REPORT);
    await crmService.submitWeeklyReport(MARKETING_LEAD, REPORT);
    const own = await crmService.listWeeklyReports(MARKETING_LEAD);
    expect(own.map((r) => r.department_code)).toEqual(['marketing']);
    await expect(
      crmService.listWeeklyReports(MARKETING_LEAD, { department: 'sales' })
    ).rejects.toThrow(/FORBIDDEN/);
    await expect(crmService.listWeeklyReports(EMPLOYEE)).rejects.toThrow(/FORBIDDEN/);
    expect(await crmService.listWeeklyReports(ADMIN)).toHaveLength(2);
  });
});

describe('department task board', () => {
  const profile = (id: string, dept: 'sales' | 'support', email = `${id}@digo.test`) =>
    ({ id, email, full_name: id, role: dept, department_code: dept, status: 'active' }) as never;

  it('keeps Sales follow-ups owned by department members and flags overdue', () => {
    const members = departmentMembers([profile('rep', 'sales'), profile('ops', 'support')], 'sales');
    const task = (id: string, user: string, due: string, done = false) =>
      ({
        id,
        user_id: user,
        type: 'call',
        summary: id,
        is_task: true,
        due_at: due,
        completed_at: done ? due : null,
        created_at: '2026-12-01T00:00:00Z',
      }) as Activity;
    const tasks = buildDepartmentTasks(
      'sales',
      members,
      {
        activities: [
          task('late', 'rep', '2026-12-10'),
          task('soon', 'rep', '2026-12-20'),
          task('finished', 'rep', '2026-12-05', true),
          task('outsider', 'ops', '2026-12-20'),
        ],
      },
      '2026-12-18'
    );
    expect(tasks.map((t) => [t.title, t.state])).toEqual([
      ['late', 'overdue'],
      ['soon', 'open'],
      ['finished', 'done'],
    ]);
  });

  it('shows unassigned Support handoffs but drops other queues', () => {
    const members = departmentMembers([profile('ops', 'support')], 'support');
    const handoff = (id: string, department: 'ops' | 'accounts', assigned: string | null) =>
      ({
        id,
        department,
        title: id,
        status: 'pending',
        assigned_to: assigned,
        due_date: '2026-12-25',
        created_at: '2026-12-01T00:00:00Z',
      }) as unknown as HandoffTask;
    const tasks = buildDepartmentTasks(
      'support',
      members,
      { handoffs: [handoff('mine', 'ops', 'ops'), handoff('queue', 'ops', null), handoff('billing', 'accounts', null)] },
      '2026-12-18'
    );
    expect(tasks.map((t) => [t.title, t.assigneeName]).sort()).toEqual([
      ['mine', 'ops'],
      ['queue', 'Unassigned'],
    ]);
  });
});
