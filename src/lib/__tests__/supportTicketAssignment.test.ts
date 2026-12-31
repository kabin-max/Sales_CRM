import { afterEach, describe, expect, it, vi } from 'vitest';
import { assignmentTimeFor } from '../../../server/cmsBridge';

vi.mock('../supabase', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../supabase')>()),
  isCmsBridgeEnabled: true,
}));
import { cmsService } from '../cmsService';
import type { CmsSupportTicket } from '@/types/cms';

const person = (id: string, org_role: 'team_lead' | 'employee') =>
  ({ id, email: `${id}@digosolution.com`, full_name: id, role: 'support', department_code: 'support', org_role, status: 'active' }) as const;
const LEAD = person('m', 'team_lead');
const EMP = person('n', 'employee');

const ticket = (over: Partial<CmsSupportTicket> = {}) =>
  ({
    id: 't1', ticket_number: 'TCK-1', subject: 'Help', status: 'in_progress', handler_mode: 'human',
    assigned_to: EMP.id, assigned_name: EMP.full_name, assigned_admin_email: EMP.email,
    last_message_at: new Date().toISOString(), created_at: new Date().toISOString(), ...over,
  }) as CmsSupportTicket;

const ASSIGNMENT_FIELDS = ['assigned_to', 'assigned_name', 'assigned_email', 'assigned_admin_email'];

/** Records every request to the bridge; queries answer with `rows`. */
function stubBridge(rows: unknown[] = []) {
  const ticketUpdates: Array<Record<string, unknown>> = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (body.action === 'mutate' && body.table === 'support_tickets') ticketUpdates.push(body.payload);
    return Response.json({ data: body.action === 'query' ? (body.table === 'support_tickets' ? rows : []) : { id: 'x' } });
  }));
  return ticketUpdates;
}

const assignmentSent = (payload: Record<string, unknown>) => ASSIGNMENT_FIELDS.filter((f) => f in payload);

describe('support ticket assignment', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('replying and changing the status never send assignment fields', async () => {
    const sent = stubBridge();
    // The email differs from the agent, as left behind by an earlier Lead reply.
    const t = ticket({ assigned_admin_email: LEAD.email });
    await cmsService.updateSupportTicketStatus(t, 'resolved');
    await cmsService.sendSupportReply({ ticket: t, message: 'On it', actorId: LEAD.id });
    expect(sent).toHaveLength(2);
    expect(sent.flatMap(assignmentSent)).toEqual([]);
  });

  it('taking over moves every assignment field to the Lead', async () => {
    const sent = stubBridge();
    await cmsService.takeOverSupportTicketFromAi(ticket(), LEAD);
    expect(sent[0]).toMatchObject({ assigned_to: LEAD.id, assigned_name: LEAD.full_name, assigned_admin_email: LEAD.email });
  });

  it('an employee taking over their own ticket sends no assignment fields', async () => {
    const sent = stubBridge();
    await cmsService.takeOverSupportTicketFromAi(ticket({ handler_mode: 'ai' }), EMP);
    expect(sent.flatMap(assignmentSent)).toEqual([]);
  });

  it('records the time only for a new agent chosen by someone else', () => {
    const now = '2026-12-31T10:00:00Z';
    const before = { assigned_to: 'n', assigned_at: '2026-12-30T10:00:00Z' };
    expect(assignmentTimeFor({}, 'n', 'm', now)).toBe(now);
    expect(assignmentTimeFor(before, 'o', 'm', now)).toBe(now);
    expect(assignmentTimeFor(before, 'n', 'm', now)).toBe(before.assigned_at);
    expect(assignmentTimeFor(before, 'm', 'm', now)).toBeNull();
    expect(assignmentTimeFor(before, null, 'm', now)).toBeNull();
  });

  it('tells the employee about recent, open tickets given to them', async () => {
    const recent = new Date().toISOString();
    stubBridge([
      ticket({ id: 'new', assigned_at: recent }),
      ticket({ id: 'closed', assigned_at: recent, status: 'closed' }),
      ticket({ id: 'old', assigned_at: new Date(Date.now() - 8 * 86_400_000).toISOString() }),
      ticket({ id: 'untimed' }),
    ]);
    const items = await cmsService.getNotifications(EMP);
    expect(items.filter((i) => i.id.startsWith('tck-assigned-')).map((i) => i.path)).toEqual(['/support/tickets/new']);
  });
});
