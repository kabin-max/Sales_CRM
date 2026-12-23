/**
 * Employee handover: moves a departing employee's work to one or more team
 * members across the three places work lives.
 *
 *   - CRM (clients, deals, leads, meetings, follow-ups, tasks): crmHandover
 *   - Digital Marketing (projects, tasks, content): dmService `handover.reassign`
 *   - Support tickets: cmsService.assignSupportTicket
 *
 * The CRM step runs last and writes the single handover record (with the
 * marketing and support items that already moved), so the history and undo
 * cover all three. If the CRM step fails, the marketing and support moves are
 * reverted before the error is shown.
 */
import { crmStore } from '../crmStore';
import { cmsService } from '../cmsService';
import { dmService } from '../marketing/dmService';
import { DM_OPEN_CONTENT_STATUSES, type DmHandoverItemInput } from '../marketing/dmDomain';
import { resolveDepartmentCode, resolveOrgRole } from '../rbac';
import type { EmployeeHandover, HandoverItem, Profile } from '@/types/crm';
import type { CmsSupportTicket } from '@/types/cms';
import type { DmSnapshot } from '@/types/marketing';
import {
  crmHandover,
  canManageHandoverFor,
  isValidReceiver,
  type CrmAssignment,
  type HandoverCategory,
  type HandoverHistoryCounts,
  type HandoverInventoryItem,
} from './crmHandover';

export { HANDOVER_UNDO_WINDOW_MS } from './crmHandover';
export type { HandoverCategory, HandoverInventoryItem } from './crmHandover';

export const HANDOVER_CATEGORY_LABELS: Record<HandoverCategory, string> = {
  clients: 'Clients',
  deals: 'Open deals',
  leads: 'Leads',
  meetings: 'Meetings',
  follow_ups: 'Follow-ups',
  tasks: 'Sales tasks',
  projects: 'Projects',
  dm_tasks: 'Project tasks',
  contents: 'Social content',
  tickets: 'Support tickets',
};

export const HANDOVER_CATEGORY_ORDER: HandoverCategory[] = [
  'clients',
  'deals',
  'leads',
  'meetings',
  'follow_ups',
  'tasks',
  'projects',
  'dm_tasks',
  'contents',
  'tickets',
];

const CLOSED_TICKET_STATUSES = new Set(['resolved', 'closed']);

export interface HandoverSummary {
  employee: Profile;
  items: HandoverInventoryItem[];
  counts: Partial<Record<HandoverCategory, number>>;
  history: HandoverHistoryCounts;
  /** Modules that could not be read (e.g. no access); their work is not listed. */
  warnings: string[];
}

/** Record key used for assignment maps: `<kind>:<record id>`. */
export function itemKey(item: Pick<HandoverInventoryItem, 'kind' | 'record_id'>): string {
  return `${item.kind}:${item.record_id}`;
}

export function employeeName(p: Pick<Profile, 'full_name' | 'email'> & { fullName?: string }): string {
  return (p.full_name || p.fullName || p.email || 'Employee').trim();
}

export function isLeaving(p: Profile): boolean {
  return p.status === 'active' && Boolean(p.leaving_marked_at);
}

/** Employees this actor may hand over: Admin → everyone else, Team Lead → own-team employees. */
export function manageableEmployees(actor: Profile, profiles: Profile[]): Profile[] {
  return profiles
    .filter((p) => resolveDepartmentCode(p) !== 'admin' && canManageHandoverFor(actor, p))
    .sort((a, b) => employeeName(a).localeCompare(employeeName(b)));
}

/** Team members who can receive the departing employee's work. */
export function receiversFor(from: Profile, profiles: Profile[]): Profile[] {
  return profiles
    .filter((p) => isValidReceiver(from, p))
    .sort((a, b) => employeeName(a).localeCompare(employeeName(b)));
}

function marketingItems(snapshot: DmSnapshot, userId: string): HandoverInventoryItem[] {
  const items: HandoverInventoryItem[] = [];
  const projectName = new Map(snapshot.projects.map((p) => [p.id, p.name]));
  for (const p of snapshot.projects) {
    if (p.status === 'completed' || p.status === 'cancelled') continue;
    const isOwner = p.owner_id === userId;
    if (!isOwner && !p.member_ids.includes(userId)) continue;
    const others = p.member_ids.filter((id) => id !== userId).length;
    items.push({
      source: 'marketing',
      kind: 'project',
      category: 'projects',
      record_id: p.id,
      label: p.name,
      detail: `${isOwner ? 'Owner' : 'Team member'}${others ? ` · shared with ${others} other${others > 1 ? 's' : ''}` : ''}`,
      due_at: p.due_date,
    });
  }
  for (const t of snapshot.tasks) {
    if (t.assignee_id !== userId || t.status === 'completed') continue;
    items.push({
      source: 'marketing',
      kind: 'dm_task',
      category: 'dm_tasks',
      record_id: t.id,
      label: `${t.key} ${t.title}`,
      detail: projectName.get(t.project_id) ?? null,
      parent_id: t.project_id,
      due_at: t.due_date,
    });
  }
  for (const c of snapshot.contents) {
    if (c.creator_id !== userId || !DM_OPEN_CONTENT_STATUSES.includes(c.status)) continue;
    items.push({
      source: 'marketing',
      kind: 'content',
      category: 'contents',
      record_id: c.id,
      label: c.title,
      detail: c.status.replace(/_/g, ' '),
      parent_id: c.project_id,
      due_at: c.planned_publish_at,
    });
  }
  return items;
}

function isTicketHeldBy(t: CmsSupportTicket, user: Pick<Profile, 'id' | 'email'>): boolean {
  if (CLOSED_TICKET_STATUSES.has(t.status)) return false;
  if (t.assigned_to) return t.assigned_to === user.id;
  const email = (user.email || '').toLowerCase();
  return Boolean(email) && (t.assigned_admin_email || '').toLowerCase() === email;
}

function ticketItems(tickets: CmsSupportTicket[], employee: Profile): HandoverInventoryItem[] {
  return tickets
    .filter((t) => isTicketHeldBy(t, employee))
    .map((t) => ({
      source: 'support' as const,
      kind: 'ticket' as const,
      category: 'tickets' as const,
      record_id: t.id,
      label: `${t.ticket_number} ${t.subject}`,
      detail: t.status.replace(/_/g, ' '),
    }));
}

/** Can this actor run the marketing part (Lead Marketer or Admin)? */
function canRunMarketing(actor: Profile): boolean {
  const role = resolveOrgRole(actor);
  return role === 'admin' || (role === 'team_lead' && resolveDepartmentCode(actor) === 'marketing');
}

function canRunSupport(actor: Profile): boolean {
  const role = resolveOrgRole(actor);
  return role === 'admin' || (role === 'team_lead' && resolveDepartmentCode(actor) === 'support');
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export interface ExecuteHandoverInput {
  employee: Profile;
  items: HandoverInventoryItem[];
  /** itemKey(item) → receiver id. Items without a receiver stay with the employee. */
  assignments: Record<string, string>;
  profiles: Profile[];
  reason: string;
  draftClientIntro: boolean;
}

export const handoverService = {
  async loadProfiles(): Promise<Profile[]> {
    return (await crmStore.getProfiles()) as Profile[];
  },

  async getSummary(actor: Profile, employee: Profile): Promise<HandoverSummary> {
    const warnings: string[] = [];
    const crm = await crmHandover.getInventory(actor, employee.id);
    const items: HandoverInventoryItem[] = [...crm.items];

    if (canRunMarketing(actor)) {
      try {
        const snapshot = await dmService.getSnapshot(actor);
        items.push(...marketingItems(snapshot, employee.id));
      } catch (err) {
        warnings.push(`Marketing projects could not be loaded: ${errorText(err)}`);
      }
    }
    if (canRunSupport(actor)) {
      try {
        const tickets = await cmsService.listSupportTickets(actor);
        items.push(...ticketItems(tickets, employee));
      } catch (err) {
        warnings.push(`Support tickets could not be loaded: ${errorText(err)}`);
      }
    }

    const counts: HandoverSummary['counts'] = {};
    for (const item of items) counts[item.category] = (counts[item.category] ?? 0) + 1;
    return { employee, items, counts, history: crm.history, warnings };
  },

  async execute(actor: Profile, input: ExecuteHandoverInput): Promise<EmployeeHandover> {
    const { employee } = input;
    const byId = new Map(input.profiles.map((p) => [p.id, p]));
    const chosen = input.items.filter((i) => input.assignments[itemKey(i)]);
    if (chosen.length === 0) throw new Error('Choose who should receive at least one item.');
    for (const item of chosen) {
      const to = byId.get(input.assignments[itemKey(item)]);
      if (!to || !isValidReceiver(employee, to)) {
        throw new Error(`"${item.label}" must go to an active member of ${employeeName(employee)}'s team.`);
      }
    }

    const external: HandoverItem[] = [];
    const toItem = (i: HandoverInventoryItem, extra: Partial<HandoverItem> = {}): HandoverItem => ({
      source: i.source,
      kind: i.kind,
      record_id: i.record_id,
      label: i.label,
      from_user_id: employee.id,
      to_user_id: input.assignments[itemKey(i)],
      ...extra,
    });

    // 1. Marketing (one atomic command).
    const dmChosen = chosen.filter((i) => i.source === 'marketing');
    if (dmChosen.length) {
      const snapshot = await dmService.getSnapshot(actor);
      const projectById = new Map(snapshot.projects.map((p) => [p.id, p]));
      const commandItems: DmHandoverItemInput[] = dmChosen.map((i) => ({
        table: i.kind === 'project' ? 'projects' : i.kind === 'dm_task' ? 'tasks' : 'contents',
        id: i.record_id,
        to_user_id: input.assignments[itemKey(i)],
      }));
      await dmService.execute(actor, { type: 'handover.reassign', from_user_id: employee.id, items: commandItems });
      for (const i of dmChosen) {
        const to = input.assignments[itemKey(i)];
        external.push(
          toItem(i, i.kind === 'project' ? { to_was_member: projectById.get(i.record_id)?.member_ids.includes(to) ?? false } : {})
        );
      }
    }

    // 2. Support tickets.
    const ticketsChosen = chosen.filter((i) => i.source === 'support');
    const movedTickets: HandoverItem[] = [];
    try {
      for (const i of ticketsChosen) {
        const to = byId.get(input.assignments[itemKey(i)]) as Profile;
        await cmsService.assignSupportTicket(
          i.record_id,
          { assignedEmail: to.email, assignedTo: to.id, assignedName: employeeName(to) },
          actor
        );
        movedTickets.push(toItem(i));
      }
    } catch (err) {
      await this.revertExternal(actor, [...external, ...movedTickets], input.profiles).catch(() => undefined);
      throw err;
    }
    external.push(...movedTickets);

    // 3. CRM records + the handover record itself.
    const assignments: CrmAssignment[] = chosen
      .filter((i) => i.source === 'crm')
      .map((i) => ({
        kind: i.kind as CrmAssignment['kind'],
        record_id: i.record_id,
        to_user_id: input.assignments[itemKey(i)],
      }));
    try {
      return await crmHandover.apply(actor, {
        fromUserId: employee.id,
        assignments,
        externalItems: external,
        reason: input.reason,
        draftClientIntro: input.draftClientIntro,
      });
    } catch (err) {
      await this.revertExternal(actor, external, input.profiles).catch(() => undefined);
      throw err;
    }
  },

  /** Moves marketing/support items back to their previous holder where the receiver still holds them. */
  async revertExternal(actor: Profile, items: HandoverItem[], profiles: Profile[]): Promise<string[]> {
    const problems: string[] = [];
    const byId = new Map(profiles.map((p) => [p.id, p]));

    const dmItems = items.filter((i) => i.source === 'marketing');
    if (dmItems.length) {
      try {
        const snapshot = await dmService.getSnapshot(actor);
        const groups = new Map<string, DmHandoverItemInput[]>();
        for (const i of dmItems) {
          // Undo runs the same command in reverse, so it is grouped by the current holder.
          const holder = i.to_user_id;
          const stillHeld =
            i.kind === 'project'
              ? snapshot.projects.some((p) => p.id === i.record_id && (p.owner_id === holder || p.member_ids.includes(holder)))
              : i.kind === 'dm_task'
                ? snapshot.tasks.some((t) => t.id === i.record_id && t.assignee_id === holder)
                : snapshot.contents.some((c) => c.id === i.record_id && c.creator_id === holder);
          if (!stillHeld) {
            problems.push(`"${i.label}" was changed after the handover and was left as it is.`);
            continue;
          }
          const list = groups.get(holder) ?? [];
          list.push({
            table: i.kind === 'project' ? 'projects' : i.kind === 'dm_task' ? 'tasks' : 'contents',
            id: i.record_id,
            to_user_id: i.from_user_id,
            keep_from_member: i.kind === 'project' ? Boolean(i.to_was_member) : undefined,
          });
          groups.set(holder, list);
        }
        for (const [holder, list] of groups) {
          await dmService.execute(actor, { type: 'handover.reassign', from_user_id: holder, items: list });
        }
      } catch (err) {
        problems.push(`Marketing items could not be moved back: ${errorText(err)}`);
      }
    }

    const ticketList = items.filter((i) => i.source === 'support');
    if (ticketList.length) {
      let tickets: CmsSupportTicket[] = [];
      try {
        tickets = await cmsService.listSupportTickets(actor);
      } catch (err) {
        problems.push(`Support tickets could not be loaded: ${errorText(err)}`);
      }
      const ticketById = new Map(tickets.map((t) => [t.id, t]));
      for (const i of ticketList) {
        const t = ticketById.get(i.record_id);
        const holder = byId.get(i.to_user_id);
        const previous = byId.get(i.from_user_id);
        if (!t || !holder || !previous || !isTicketHeldBy(t, holder)) {
          problems.push(`Ticket "${i.label}" was changed after the handover and was left as it is.`);
          continue;
        }
        try {
          await cmsService.assignSupportTicket(
            i.record_id,
            { assignedEmail: previous.email, assignedTo: previous.id, assignedName: employeeName(previous) },
            actor
          );
        } catch (err) {
          problems.push(`Ticket "${i.label}" could not be moved back: ${errorText(err)}`);
        }
      }
    }
    return problems;
  },

  /** Undo within the window. Returns notes about items that could not be moved back. */
  async undo(actor: Profile, handover: EmployeeHandover, profiles: Profile[]): Promise<string[]> {
    const undone = await crmHandover.undo(actor, handover.id);
    const external = (undone.items || handover.items).filter((i) => i.source !== 'crm');
    // The CRM undo may have reactivated the employee; reload so the directory includes them.
    const fresh = external.length ? await this.loadProfiles().catch(() => profiles) : profiles;
    return this.revertExternal(actor, external, fresh);
  },

  list(actor: Profile): Promise<EmployeeHandover[]> {
    return crmHandover.list(actor);
  },

  setLeaving(actor: Profile, employee: Profile, leaving: boolean, note?: string): Promise<void> {
    return crmHandover.setLeaving(actor, employee.id, leaving, note);
  },

  /** Deactivate; `force` confirms the Team Lead accepted the unassigned-items warning. */
  deactivate(actor: Profile, employee: Profile, force: boolean): Promise<void> {
    return crmHandover.deactivate(actor, employee.id, force);
  },

  ownershipHistory: crmHandover.ownershipHistory,
};
