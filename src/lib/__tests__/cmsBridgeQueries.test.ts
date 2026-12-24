import { afterEach, describe, expect, it, vi } from 'vitest';
import { isSafeSelectString, withLiveEmployeeIds } from '../../../server/cmsBridge';

vi.mock('../supabase', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../supabase')>()),
  isCmsBridgeEnabled: true,
}));
import { cmsService } from '../cmsService';
import { supportAssignees } from '../supportAssignment';
import type { Profile } from '@/types/crm';

const LEAD = { id: 'u1', email: 'lead@digosolution.com', full_name: 'Lead', role: 'support', department_code: 'support', org_role: 'team_lead', status: 'active' } as const;

/** Answers like the CMS bridge, including its rule against embedded selects. */
function stubBridge(tables: Record<string, unknown[]>) {
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { table: string; select?: string };
    if (!isSafeSelectString(body.select ?? '*')) return Response.json({ error: 'INVALID_SELECT' }, { status: 400 });
    return Response.json({ data: tables[body.table] ?? [] });
  });
  vi.stubGlobal('fetch', fetchMock);
}

describe('lists read through the CMS bridge', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('loads partner tickets with their messages and company', async () => {
    const at = '2026-12-24T06:00:00Z';
    stubBridge({
      support_tickets: [{ id: 't1', partner_id: 'p1', subject: 'Help', status: 'new', last_message_at: at, created_at: at }],
      support_ticket_messages: [{ id: 'm1', ticket_id: 't1', sender_type: 'partner', sender_name: 'Asha', created_at: at }],
      partner_profiles: [{ id: 'p1', company_name: 'Khalti', email: 'a@khalti.com' }],
    });
    const [ticket] = await cmsService.listSupportTickets(LEAD);
    expect(ticket).toMatchObject({ id: 't1', message_count: 1, last_sender_type: 'partner', partner_profiles: { company_name: 'Khalti' } });
  });

  it('loads job applications with the job title', async () => {
    stubBridge({ career_applications: [{ id: 'a1', career_id: 'c1' }], careers: [{ id: 'c1', title: 'DevOps Engineer' }] });
    const [application] = await cmsService.listCareerApplications(undefined, { ...LEAD, role: 'hr', department_code: 'hr' });
    expect(application.careers?.title).toBe('DevOps Engineer');
  });
});

describe('assigning support records', () => {
  const LIVE_ID = 'da1f6b70-8675-422e-8c1a-95f4ba010c0e';
  const LOCAL_UUID = 'e07079ab-d571-437a-a5c1-e094314fdb75';
  const local = [
    { id: 'dev-seed-n', email: 'N@digosolution.com' },
    { id: 'dev-seed-m', email: 'm@digosolution.com' },
    { id: LOCAL_UUID, email: 'kaka@digosolution.com' },
  ];
  const find = async (email: string) => (email === 'n@digosolution.com' ? LIVE_ID : null);

  it('saves the live id of the same employee, never a local one', async () => {
    const payload = { assigned_to: 'dev-seed-n', assigned_name: 'Nisha Test' };
    expect(await withLiveEmployeeIds(payload, local, find)).toEqual({ assigned_to: LIVE_ID, assigned_name: 'Nisha Test' });
    expect(payload.assigned_to).toBe('dev-seed-n');
    expect(await withLiveEmployeeIds({ sender_id: 'dev-seed-n', message: 'Hi' }, local, find)).toEqual({ sender_id: LIVE_ID, message: 'Hi' });
    // No live account: saved without an id instead of failing
    for (const id of ['dev-seed-m', LOCAL_UUID, 'usr-unknown']) {
      expect(await withLiveEmployeeIds({ assigned_to: id }, local, find)).toEqual({ assigned_to: null });
    }
  });

  it('leaves live ids, unassigning and other fields alone', async () => {
    for (const payload of [{ assigned_to: LIVE_ID }, { assigned_to: null }, { status: 'closed' }]) {
      expect(await withLiveEmployeeIds(payload, local, find)).toEqual(payload);
    }
  });

  it('offers only Support and Admin, plus whoever is already assigned', () => {
    const person = (id: string, dept: string, status = 'active') => ({ id, email: `${id}@x.com`, role: dept, department_code: dept, status }) as unknown as Profile;
    const people = [person('sup', 'support'), person('adm', 'admin'), person('hr', 'hr'), person('left', 'support', 'deactivated')];
    expect(supportAssignees(people).map((p) => p.id)).toEqual(['sup', 'adm']);
    expect(supportAssignees(people, 'hr@x.com').map((p) => p.id)).toEqual(['sup', 'adm', 'hr']);
  });
});
