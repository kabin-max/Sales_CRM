/**
 * Employee handover: the Sales/CRM part (clients, deals, leads, meetings,
 * follow-ups and tasks).
 *
 * Two backends, same rules:
 *   - Supabase: the SECURITY DEFINER RPCs in migration 033_employee_handover.sql.
 *   - Local DB (dev/tests): implemented here on top of loadLocalDb/saveLocalDb.
 *
 * Only an Admin, or a Team Lead for someone in their own department, may hand
 * over an employee's work. Records only move if they still belong to the
 * departing employee, and every move is written to the ownership history so
 * the record can show "Owned by <old employee> until <date>".
 */
import { supabase, isSupabaseConfigured } from '../supabase';
import { appendAudit, appendLeadActivity, getCurrentActorId, loadLocalDb, saveLocalDb } from '../crmStore';
import { resolveDepartmentCode, resolveOrgRole } from '../rbac';
import type { CrmDatabaseState } from '../seedData';
import type {
  Activity,
  EmployeeHandover,
  HandoverItem,
  HandoverItemKind,
  OwnershipHistoryEntry,
  Profile,
} from '@/types/crm';

/** The latest handover of one record: who held it before, and until when. */
export interface HandoverMark {
  record_id: string;
  from_user_id: string;
  from_user_name: string;
  to_user_id: string;
  owned_until: string;
}

/** Undo is allowed for this long after a handover. */
export const HANDOVER_UNDO_WINDOW_MS = 24 * 60 * 60 * 1000;

export type HandoverCategory =
  | 'clients'
  | 'deals'
  | 'leads'
  | 'meetings'
  | 'follow_ups'
  | 'tasks'
  | 'projects'
  | 'dm_tasks'
  | 'contents'
  | 'tickets';

/** One record the departing employee still owns. */
export interface HandoverInventoryItem {
  source: HandoverItem['source'];
  kind: HandoverItemKind;
  category: HandoverCategory;
  record_id: string;
  label: string;
  detail?: string | null;
  /** Client or lead the record belongs to (used to keep related work together). */
  parent_id?: string | null;
  due_at?: string | null;
}

/** Read-only history that becomes visible to the new owner with the records. */
export interface HandoverHistoryCounts {
  notes: number;
  communications: number;
}

export interface CrmInventory {
  items: HandoverInventoryItem[];
  history: HandoverHistoryCounts;
}

export interface CrmAssignment {
  kind: Extract<HandoverItemKind, 'client' | 'deal' | 'lead' | 'activity'>;
  record_id: string;
  to_user_id: string;
}

export interface ApplyCrmHandoverInput {
  fromUserId: string;
  assignments: CrmAssignment[];
  /** Marketing / support records already moved by the caller, recorded with this handover. */
  externalItems: HandoverItem[];
  reason: string;
  draftClientIntro: boolean;
}

const ACTIVE_LEAD_STATUSES = new Set(['new', 'contacted', 'qualified']);

function newId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function displayName(p: Profile | undefined | null): string {
  return (p?.full_name || p?.fullName || p?.email || 'Former employee').trim();
}

/** Lets open screens (client list, pipeline, tasks) reload after records change hands. */
function notifyDataChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('crm-data-updated'));
}

function rpcError(error: { message?: string } | null): Error {
  return new Error(error?.message || 'Request failed.');
}

/** True for an activity that is still upcoming or open work. */
export function isOpenActivity(a: Activity, nowMs = Date.now()): boolean {
  if (a.is_deleted || a.completed_at) return false;
  if (a.is_task) return true;
  return a.type === 'meeting' && new Date(a.occurred_at).getTime() > nowMs;
}

function activityCategory(a: Activity): HandoverCategory {
  if (a.type === 'meeting') return 'meetings';
  if (a.type === 'follow_up') return 'follow_ups';
  return 'tasks';
}

// ---------------------------------------------------------------------------
// Local rules
// ---------------------------------------------------------------------------

function requireLocalActor(db: CrmDatabaseState, actorId: string): Profile {
  const actor = db.profiles.find((p) => p.id === actorId);
  if (!actor) throw new Error('UNAUTHORIZED: Active CRM session required.');
  if (actor.status !== 'active') throw new Error('ACCOUNT_DEACTIVATED: Your account has been deactivated.');
  return actor;
}

/** Admin: anyone but themselves. Team Lead: employees in their own department. */
export function canManageHandoverFor(actor: Profile, target: Profile): boolean {
  if (actor.id === target.id) return false;
  const actorRole = resolveOrgRole(actor);
  if (actorRole === 'admin') return true;
  if (actorRole !== 'team_lead') return false;
  if (resolveOrgRole(target) !== 'employee') return false;
  return resolveDepartmentCode(actor) === resolveDepartmentCode(target);
}

function requireManagedEmployee(db: CrmDatabaseState, actor: Profile, userId: string): Profile {
  const target = db.profiles.find((p) => p.id === userId);
  if (!target) throw new Error('Employee not found.');
  if (!canManageHandoverFor(actor, target)) {
    throw new Error('FORBIDDEN: Team Leads can only hand over work for employees in their own team.');
  }
  return target;
}

/** A receiver must be a current (active or invited) member of the departing employee's team. */
export function isValidReceiver(from: Profile, to: Profile): boolean {
  if (to.id === from.id) return false;
  if (to.status !== 'active' && to.status !== 'invited') return false;
  if (resolveDepartmentCode(to) === 'admin') return false;
  return resolveDepartmentCode(to) === resolveDepartmentCode(from);
}

function localInventory(db: CrmDatabaseState, fromUserId: string): CrmInventory {
  const items: HandoverInventoryItem[] = [];
  const nowMs = Date.now();
  const clientById = new Map(db.clients.map((c) => [c.id, c]));
  const leadById = new Map((db.leads || []).map((l) => [l.id, l]));

  const ownedClientIds = new Set<string>();
  for (const c of db.clients) {
    if (c.is_deleted || c.owner_id !== fromUserId) continue;
    ownedClientIds.add(c.id);
    items.push({
      source: 'crm',
      kind: 'client',
      category: 'clients',
      record_id: c.id,
      label: c.company_name || c.contact_name || 'Client',
      detail: c.contact_name || c.email || null,
    });
  }

  const ownedLeadIds = new Set<string>();
  for (const l of db.leads || []) {
    if (l.is_deleted || l.owner_id !== fromUserId || !ACTIVE_LEAD_STATUSES.has(l.status)) continue;
    ownedLeadIds.add(l.id);
    items.push({
      source: 'crm',
      kind: 'lead',
      category: 'leads',
      record_id: l.id,
      label: l.company_name || l.name || 'Lead',
      detail: l.name || null,
    });
  }

  for (const a of db.activities) {
    if (a.user_id !== fromUserId || !isOpenActivity(a, nowMs)) continue;
    const parent = a.client_id ? clientById.get(a.client_id) : a.lead_id ? leadById.get(a.lead_id) : undefined;
    const parentLabel = parent
      ? ('company_name' in parent && parent.company_name) || ('name' in parent && parent.name) || ''
      : '';
    items.push({
      source: 'crm',
      kind: 'activity',
      category: activityCategory(a),
      record_id: a.id,
      label: a.summary || a.title || 'Task',
      detail: parentLabel || null,
      parent_id: a.client_id || a.lead_id || null,
      due_at: a.due_at || a.occurred_at || null,
    });
  }

  let notes = 0;
  let communications = 0;
  for (const a of db.activities) {
    if (a.is_deleted || isOpenActivity(a, nowMs)) continue;
    const related =
      (a.client_id && ownedClientIds.has(a.client_id)) || (a.lead_id && ownedLeadIds.has(a.lead_id));
    if (!related) continue;
    if (a.type === 'note') notes += 1;
    else communications += 1;
  }
  notes += (db.leadNotes || []).filter((n) => ownedLeadIds.has(n.lead_id)).length;

  return { items, history: { notes, communications } };
}

function introMessage(clientName: string, contactName: string, fromName: string, toName: string): string {
  return [
    `Hi ${contactName || clientName},`,
    '',
    `I'm ${toName}, and I'll be your new point of contact at Digo Solution, taking over from ${fromName}.`,
    'Everything you have discussed with us so far is with me, so nothing needs to be repeated.',
    'Feel free to reach out any time; I look forward to working with you.',
    '',
    `Best regards,`,
    toName,
  ].join('\n');
}

function countItems(items: HandoverItem[]): EmployeeHandover['counts'] {
  const counts: EmployeeHandover['counts'] = {};
  for (const item of items) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
  return counts;
}

function withNames(db: CrmDatabaseState, h: EmployeeHandover): EmployeeHandover {
  const byId = new Map(db.profiles.map((p) => [p.id, p]));
  return {
    ...structuredClone(h),
    from_user_name: displayName(byId.get(h.from_user_id)),
    performed_by_name: displayName(byId.get(h.performed_by)),
  };
}

function localApply(db: CrmDatabaseState, actor: Profile, input: ApplyCrmHandoverInput): EmployeeHandover {
  const from = requireManagedEmployee(db, actor, input.fromUserId);
  const profileById = new Map(db.profiles.map((p) => [p.id, p]));
  const nowIso = new Date().toISOString();
  const handoverId = newId('hov');
  const moved: HandoverItem[] = [];

  const receiver = (toUserId: string): Profile => {
    const to = profileById.get(toUserId);
    if (!to || !isValidReceiver(from, to)) {
      throw new Error('Work can only be handed to an active member of the same team.');
    }
    return to;
  };
  // Validate every receiver before changing anything.
  for (const a of input.assignments) receiver(a.to_user_id);

  const recordHistory = (table: OwnershipHistoryEntry['record_table'], recordId: string, toUserId: string) => {
    db.ownershipHistory.unshift({
      id: newId('own'),
      record_table: table,
      record_id: recordId,
      from_user_id: from.id,
      to_user_id: toUserId,
      owned_until: nowIso,
      handover_id: handoverId,
      created_at: nowIso,
      updated_at: nowIso,
    });
  };

  for (const a of input.assignments) {
    const to = receiver(a.to_user_id);
    if (a.kind === 'client') {
      const c = db.clients.find((x) => x.id === a.record_id && !x.is_deleted);
      if (!c || c.owner_id !== from.id) continue;
      c.owner_id = to.id;
      c.updated_at = nowIso;
      recordHistory('clients', c.id, to.id);
      appendAudit(db, {
        table_name: 'clients',
        record_id: c.id,
        action: 'REASSIGN',
        actor_id: actor.id,
        old_data: { owner_id: from.id },
        new_data: { owner_id: to.id, handover_id: handoverId },
      });
      moved.push({
        source: 'crm',
        kind: 'client',
        record_id: c.id,
        label: c.company_name || c.contact_name || 'Client',
        from_user_id: from.id,
        to_user_id: to.id,
      });
    } else if (a.kind === 'lead') {
      const l = (db.leads || []).find((x) => x.id === a.record_id && !x.is_deleted);
      if (!l || l.owner_id !== from.id) continue;
      l.owner_id = to.id;
      l.updated_at = nowIso;
      recordHistory('leads', l.id, to.id);
      appendLeadActivity(db, {
        leadId: l.id,
        actorId: actor.id,
        type: 'reassigned',
        body: `Handed over from ${displayName(from)} to ${displayName(to)}`,
        metadata: { from: from.id, to: to.id, handover_id: handoverId },
        createdAt: nowIso,
      });
      appendAudit(db, {
        table_name: 'leads',
        record_id: l.id,
        action: 'REASSIGN',
        actor_id: actor.id,
        old_data: { owner_id: from.id },
        new_data: { owner_id: to.id, handover_id: handoverId },
      });
      moved.push({
        source: 'crm',
        kind: 'lead',
        record_id: l.id,
        label: l.company_name || l.name || 'Lead',
        from_user_id: from.id,
        to_user_id: to.id,
      });
    } else if (a.kind === 'activity') {
      const act = db.activities.find((x) => x.id === a.record_id);
      if (!act || act.user_id !== from.id || !isOpenActivity(act)) continue;
      act.user_id = to.id;
      act.updated_at = nowIso;
      recordHistory('activities', act.id, to.id);
      appendAudit(db, {
        table_name: 'activities',
        record_id: act.id,
        action: 'REASSIGN',
        actor_id: actor.id,
        old_data: { user_id: from.id },
        new_data: { user_id: to.id, handover_id: handoverId },
      });
      moved.push({
        source: 'crm',
        kind: 'activity',
        record_id: act.id,
        label: act.summary || 'Task',
        from_user_id: from.id,
        to_user_id: to.id,
      });
    }
    // 'deal' exists only in the Supabase backend; the local DB keeps deal data on the client.
  }

  if (input.draftClientIntro) {
    for (const item of moved.filter((m) => m.kind === 'client')) {
      const client = db.clients.find((c) => c.id === item.record_id);
      const to = profileById.get(item.to_user_id);
      if (!client || !to) continue;
      const task: Activity = {
        id: newId('act'),
        client_id: client.id,
        lead_id: null,
        user_id: to.id,
        type: 'email',
        outcome: null,
        summary: `Introduce yourself to ${client.company_name || client.contact_name} as their new point of contact`,
        notes: introMessage(client.company_name, client.contact_name, displayName(from), displayName(to)),
        occurred_at: nowIso,
        is_task: true,
        due_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        completed_at: null,
        is_deleted: false,
        created_at: nowIso,
        updated_at: nowIso,
      };
      db.activities.unshift(task);
      moved.push({
        source: 'crm',
        kind: 'intro_task',
        record_id: task.id,
        label: task.summary,
        from_user_id: from.id,
        to_user_id: to.id,
      });
    }
  }

  const items = [...moved, ...input.externalItems];
  if (items.length === 0) throw new Error('Nothing was handed over: no selected record still belongs to this employee.');

  const handover: EmployeeHandover = {
    id: handoverId,
    from_user_id: from.id,
    performed_by: actor.id,
    department_code: resolveDepartmentCode(from),
    reason: input.reason.trim() || 'Employee handover',
    status: 'completed',
    items,
    recipient_ids: [...new Set(items.map((i) => i.to_user_id))],
    counts: countItems(items),
    draft_client_intro: input.draftClientIntro,
    undo_deadline: new Date(Date.now() + HANDOVER_UNDO_WINDOW_MS).toISOString(),
    created_at: nowIso,
    updated_at: nowIso,
  };
  db.handovers.unshift(handover);
  appendAudit(db, {
    table_name: 'employee_handovers',
    record_id: handover.id,
    action: 'REASSIGN',
    actor_id: actor.id,
    new_data: { from_user_id: from.id, recipient_ids: handover.recipient_ids, counts: handover.counts },
  });
  return handover;
}

function localUndo(db: CrmDatabaseState, actor: Profile, handoverId: string): EmployeeHandover {
  const h = db.handovers.find((x) => x.id === handoverId);
  if (!h) throw new Error('Handover not found.');
  const from = requireManagedEmployee(db, actor, h.from_user_id);
  if (h.status !== 'completed') throw new Error('This handover has already been undone.');
  if (Date.now() > new Date(h.undo_deadline).getTime()) {
    throw new Error('The undo window for this handover has passed.');
  }
  const nowIso = new Date().toISOString();

  for (const item of h.items) {
    if (item.source !== 'crm') continue;
    if (item.kind === 'client') {
      const c = db.clients.find((x) => x.id === item.record_id);
      if (c && c.owner_id === item.to_user_id) {
        c.owner_id = item.from_user_id;
        c.updated_at = nowIso;
      }
    } else if (item.kind === 'lead') {
      const l = (db.leads || []).find((x) => x.id === item.record_id);
      if (l && l.owner_id === item.to_user_id) {
        l.owner_id = item.from_user_id;
        l.updated_at = nowIso;
        appendLeadActivity(db, {
          leadId: l.id,
          actorId: actor.id,
          type: 'reassigned',
          body: 'Handover undone',
          metadata: { from: item.to_user_id, to: item.from_user_id, handover_id: h.id },
          createdAt: nowIso,
        });
      }
    } else if (item.kind === 'activity') {
      const a = db.activities.find((x) => x.id === item.record_id);
      if (a && a.user_id === item.to_user_id && !a.completed_at) {
        a.user_id = item.from_user_id;
        a.updated_at = nowIso;
      }
    } else if (item.kind === 'intro_task') {
      const a = db.activities.find((x) => x.id === item.record_id);
      if (a && !a.completed_at && !a.is_deleted) {
        a.is_deleted = true;
        a.deleted_at = nowIso;
        a.deleted_by = actor.id;
        a.updated_at = nowIso;
      }
    }
  }
  // Kept, marked undone: the undo then reaches other browsers through the dev sync.
  for (const e of db.ownershipHistory) {
    if (e.handover_id === h.id && !e.undone_at) {
      e.undone_at = nowIso;
      e.updated_at = nowIso;
    }
  }

  // A handover that also deactivated the employee gives them their account back,
  // but only when the person undoing (or an Admin) did that deactivation: a Team
  // Lead must not reverse an Admin's deactivation through undo.
  if (
    from.status === 'deactivated' &&
    from.deactivated_by &&
    from.deactivated_at &&
    from.deactivated_at >= h.created_at &&
    (resolveOrgRole(actor) === 'admin' || from.deactivated_by === actor.id)
  ) {
    from.status = 'active';
    from.deactivated_at = null;
    from.deactivated_by = null;
    from.updated_at = nowIso;
  }

  h.status = 'undone';
  h.undone_at = nowIso;
  h.undone_by = actor.id;
  h.updated_at = nowIso;
  appendAudit(db, {
    table_name: 'employee_handovers',
    record_id: h.id,
    action: 'RESTORE',
    actor_id: actor.id,
    new_data: { status: 'undone' },
  });
  return h;
}

// ---------------------------------------------------------------------------
// Public API (both backends)
// ---------------------------------------------------------------------------

export const crmHandover = {
  async getInventory(actor: Profile, fromUserId: string): Promise<CrmInventory> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('crm_handover_inventory', { p_user: fromUserId });
      if (error) throw rpcError(error);
      return data as CrmInventory;
    }
    const db = loadLocalDb();
    requireManagedEmployee(db, requireLocalActor(db, actor.id), fromUserId);
    return localInventory(db, fromUserId);
  },

  async apply(actor: Profile, input: ApplyCrmHandoverInput): Promise<EmployeeHandover> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('crm_apply_handover', {
        p_from: input.fromUserId,
        p_assignments: input.assignments,
        p_external_items: input.externalItems,
        p_reason: input.reason,
        p_draft_client_intro: input.draftClientIntro,
      });
      if (error) throw rpcError(error);
      notifyDataChanged();
      return data as EmployeeHandover;
    }
    const db = loadLocalDb();
    const handover = localApply(db, requireLocalActor(db, actor.id), input);
    saveLocalDb(db);
    notifyDataChanged();
    return withNames(db, handover);
  },

  /** Reverts the CRM records; the returned handover lists the marketing/support items to revert. */
  async undo(actor: Profile, handoverId: string): Promise<EmployeeHandover> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('crm_undo_handover', { p_handover: handoverId });
      if (error) throw rpcError(error);
      notifyDataChanged();
      return data as EmployeeHandover;
    }
    const db = loadLocalDb();
    const handover = localUndo(db, requireLocalActor(db, actor.id), handoverId);
    saveLocalDb(db);
    notifyDataChanged();
    return withNames(db, handover);
  },

  async list(actor: Profile): Promise<EmployeeHandover[]> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('crm_list_handovers');
      if (error) throw rpcError(error);
      return (data || []) as EmployeeHandover[];
    }
    const db = loadLocalDb();
    const me = requireLocalActor(db, actor.id);
    const role = resolveOrgRole(me);
    const dept = resolveDepartmentCode(me);
    return db.handovers
      .filter((h) => {
        if (role === 'admin') return true;
        if (role === 'team_lead' && h.department_code === dept) return true;
        return h.recipient_ids.includes(me.id);
      })
      .map((h) => withNames(db, h));
  },

  async setLeaving(actor: Profile, userId: string, leaving: boolean, note?: string): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.rpc('crm_set_employee_leaving', {
        p_user: userId,
        p_leaving: leaving,
        p_note: note ?? null,
      });
      if (error) throw rpcError(error);
      return;
    }
    const db = loadLocalDb();
    const me = requireLocalActor(db, actor.id);
    const target = requireManagedEmployee(db, me, userId);
    const nowIso = new Date().toISOString();
    target.leaving_marked_at = leaving ? nowIso : null;
    target.leaving_marked_by = leaving ? me.id : null;
    target.leaving_note = leaving ? note?.trim() || null : null;
    target.updated_at = nowIso;
    appendAudit(db, {
      table_name: 'profiles',
      record_id: target.id,
      action: 'UPDATE',
      actor_id: me.id,
      new_data: { leaving_marked_at: target.leaving_marked_at, leaving_note: target.leaving_note },
    });
    saveLocalDb(db);
  },

  /**
   * Deactivates a departing employee. Refuses while CRM work is still assigned
   * to them, unless `force` is set (the Team Lead has seen the warning).
   */
  async deactivate(actor: Profile, userId: string, force: boolean): Promise<void> {
    if (isSupabaseConfigured && supabase) {
      const { error } = await supabase.rpc('crm_handover_deactivate', { p_user: userId, p_force: force });
      if (error) throw rpcError(error);
      return;
    }
    const db = loadLocalDb();
    const me = requireLocalActor(db, actor.id);
    const target = requireManagedEmployee(db, me, userId);
    const remaining = localInventory(db, userId).items.length;
    if (remaining > 0 && !force) {
      throw new Error(`HANDOVER_INCOMPLETE: ${remaining} item(s) are still assigned to this employee.`);
    }
    const nowIso = new Date().toISOString();
    target.status = 'deactivated';
    target.deactivated_at = nowIso;
    target.deactivated_by = me.id;
    target.updated_at = nowIso;
    appendAudit(db, {
      table_name: 'profiles',
      record_id: target.id,
      action: 'UPDATE',
      actor_id: me.id,
      new_data: { status: 'deactivated', unassigned_items: remaining },
    });
    saveLocalDb(db);
  },

  /**
   * The most recent handover of every record in a table, keyed by record id.
   * Screens compare `to_user_id` with the record's current owner to mark
   * records that came to that owner in a handover.
   */
  async handoverMarks(recordTable: OwnershipHistoryEntry['record_table']): Promise<Map<string, HandoverMark>> {
    let entries: OwnershipHistoryEntry[];
    let nameOf: (id: string) => string;
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('record_ownership_history')
        .select('id, record_table, record_id, from_user_id, to_user_id, owned_until, handover_id, created_at')
        .eq('record_table', recordTable)
        .order('owned_until', { ascending: false });
      if (error) throw rpcError(error);
      entries = (data || []) as OwnershipHistoryEntry[];
      const ids = [...new Set(entries.map((e) => e.from_user_id))];
      const names = new Map<string, string>();
      if (ids.length > 0) {
        const res = await supabase.from('profiles').select('id, full_name, email').in('id', ids);
        for (const p of (res.data || []) as Profile[]) names.set(p.id, displayName(p));
      }
      nameOf = (id) => names.get(id) || 'Former employee';
    } else {
      const db = loadLocalDb();
      const byId = new Map(db.profiles.map((p) => [p.id, p]));
      entries = db.ownershipHistory.filter((e) => e.record_table === recordTable && !e.undone_at);
      nameOf = (id) => displayName(byId.get(id));
    }
    const marks = new Map<string, HandoverMark>();
    for (const e of entries) {
      const prev = marks.get(e.record_id);
      if (prev && prev.owned_until >= e.owned_until) continue;
      marks.set(e.record_id, {
        record_id: e.record_id,
        from_user_id: e.from_user_id,
        from_user_name: nameOf(e.from_user_id),
        to_user_id: e.to_user_id,
        owned_until: e.owned_until,
      });
    }
    return marks;
  },

  async ownershipHistory(
    recordTable: OwnershipHistoryEntry['record_table'],
    recordId: string
  ): Promise<OwnershipHistoryEntry[]> {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase.rpc('crm_ownership_history', {
        p_table: recordTable,
        p_record: recordId,
      });
      if (error) throw rpcError(error);
      return (data || []) as OwnershipHistoryEntry[];
    }
    const db = loadLocalDb();
    const byId = new Map(db.profiles.map((p) => [p.id, p]));
    // Same rule as can_view_ownership_row (migration 034): Admin, the previous
    // or new owner, or a Team Lead of either owner's department.
    const actor = byId.get(getCurrentActorId());
    if (!actor || actor.status !== 'active') return [];
    const actorRole = resolveOrgRole(actor);
    const actorDept = resolveDepartmentCode(actor);
    const canView = (e: OwnershipHistoryEntry) =>
      actorRole === 'admin' ||
      actor.id === e.from_user_id ||
      actor.id === e.to_user_id ||
      (actorRole === 'team_lead' &&
        [e.from_user_id, e.to_user_id].some((id) => {
          const p = byId.get(id);
          return Boolean(p) && resolveDepartmentCode(p!) === actorDept;
        }));
    return db.ownershipHistory
      .filter((e) => e.record_table === recordTable && e.record_id === recordId && !e.undone_at && canView(e))
      .map((e) => ({
        ...e,
        from_user_name: displayName(byId.get(e.from_user_id)),
        to_user_name: displayName(byId.get(e.to_user_id)),
      }));
  },
};
