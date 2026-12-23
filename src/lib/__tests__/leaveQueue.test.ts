import { beforeEach, describe, expect, it } from 'vitest';
import { crmStore } from '../crmStore';
import { __setHrActorForTests, __setHrTransportForTests, memoryFileStore } from '../hrms/client';
import { hrApi } from '../hrms/api';
import { decideLeaveRequest, loadLeaveQueue } from '../leaveQueue';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { MemoryMailer } from '../../../supabase/functions/_shared/hrms/mailer';
import { seedCrmTestState, TEST_USERS } from './testFixtures';

const SESSION_KEY = 'digo_sales_crm_active_user_v1';

describe('leave queue and HR departments', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await seedCrmTestState();
    __setHrTransportForTests('memory', { repo: new MemoryHrRepo(), mailer: new MemoryMailer(), files: memoryFileStore() });
    __setHrActorForTests({ id: TEST_USERS.ADMIN_AARAV, email: 'admin@digosolution.com', role: 'admin', department_code: 'admin', org_role: 'admin', status: 'active', full_name: 'Admin' });
  });

  it('shows requests from both stores and sends a decision back to the right one', async () => {
    window.localStorage.setItem(SESSION_KEY, TEST_USERS.SALES_SITA);
    const earlier = await crmStore.createWorkspaceLeaveRequest({ startDate: '2026-12-28', endDate: '2026-12-28', reason: 'Family event' });
    window.localStorage.setItem(SESSION_KEY, TEST_USERS.ADMIN_AARAV);
    expect((await loadLeaveQueue()).find((r) => r.id === earlier.id)?.status).toBe('pending');
    await decideLeaveRequest(earlier.id, 'approved');
    expect((await loadLeaveQueue()).find((r) => r.id === earlier.id)?.status).toBe('approved');
    await expect(decideLeaveRequest('not-a-request', 'approved')).rejects.toThrow();
  });

  it('starts with the five departments, once, and files employees under theirs', async () => {
    expect(await hrApi.departments()).toHaveLength(5);
    expect(await hrApi.departments()).toHaveLength(5);
    const { departments } = await hrApi.employees({});
    expect(departments.map((d) => d.name)).toEqual(['Digital Marketing', 'Finance', 'Human Resources', 'Sales', 'Support']);
    const sales = departments.find((d) => d.name === 'Sales')!;
    const { items } = await hrApi.employees({ department_id: sales.id });
    expect(items.every((i) => i.workspace_department_code === 'sales')).toBe(true);
  });
});
