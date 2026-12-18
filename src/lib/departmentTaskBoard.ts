import type { Activity, Client, DepartmentCode, HandoffTask, Lead, Profile } from '@/types/crm';
import type {
  CmsBlogPost,
  CmsCareerApplication,
  CmsConsultation,
  CmsInquiry,
  CmsProductQuery,
  CmsSupportTicket,
} from '@/types/cms';
import { getKathmanduDateString } from './formatters';
import { normalizeDepartmentCode } from './rbac';

/**
 * Read-only "tracked tasks" for a department, used by the Admin's view of a
 * Team Lead dashboard. Each department tracks work differently, so this maps
 * every assignable work item onto one shape:
 *   Sales      – follow-up tasks (activities)
 *   Support    – delivery handoffs, tickets, inquiries, consultations, product queries
 *   Finance    – billing handoffs
 *   Marketing  – blog posts (by author)
 *   HR         – job applications
 */

export type TrackedTaskState = 'open' | 'overdue' | 'done';

export interface TrackedTaskDetail {
  label: string;
  value: string;
}

export interface TrackedTask {
  id: string;
  sourceLabel: string;
  title: string;
  assigneeId: string | null;
  assigneeName: string;
  status: string;
  state: TrackedTaskState;
  dueDate: string | null;
  createdAt: string;
  details: TrackedTaskDetail[];
}

export interface DepartmentTaskSources {
  activities?: Activity[];
  leads?: Lead[];
  clients?: Client[];
  handoffs?: HandoffTask[];
  tickets?: CmsSupportTicket[];
  inquiries?: CmsInquiry[];
  consultations?: CmsConsultation[];
  productQueries?: CmsProductQuery[];
  blogs?: CmsBlogPost[];
  applications?: CmsCareerApplication[];
}

type OperationalDepartment = Exclude<DepartmentCode, 'admin'>;

/** Which data each department's board needs, so the page loads only that. */
export const DEPARTMENT_TASK_SOURCES: Record<OperationalDepartment, (keyof DepartmentTaskSources)[]> = {
  sales: ['activities', 'leads', 'clients'],
  support: ['handoffs', 'tickets', 'inquiries', 'consultations', 'productQueries'],
  finance: ['handoffs'],
  marketing: ['blogs'],
  hr: ['applications'],
};

const DONE_STATUSES = new Set([
  'done',
  'completed',
  'resolved',
  'closed',
  'answered',
  'published',
  'hired',
  'rejected',
  'cancelled',
  'canceled',
]);

function label(value?: string | null): string {
  if (!value) return '—';
  return value.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function dateOnly(value?: string | null): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value.slice(0, 10) : getKathmanduDateString(parsed);
}

function stateFor(status: string, dueDate: string | null, today: string): TrackedTaskState {
  if (DONE_STATUSES.has(status.toLowerCase())) return 'done';
  if (dueDate && dueDate < today) return 'overdue';
  return 'open';
}

function compactDetails(details: Array<[string, string | number | null | undefined]>): TrackedTaskDetail[] {
  return details
    .filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== '')
    .map(([key, value]) => ({ label: key, value: String(value) }));
}

/** Active (and inactive) members of a department, for assignee matching. */
export function departmentMembers(profiles: readonly Profile[], dept: OperationalDepartment): Profile[] {
  return profiles.filter((p) => normalizeDepartmentCode(p.department_code ?? p.role) === dept);
}

/**
 * Builds the department's tracked tasks from already-loaded data. Items whose
 * assignee is not in the department are dropped, except unassigned queue
 * items (handoffs, tickets…) which are shown as "Unassigned".
 */
export function buildDepartmentTasks(
  dept: OperationalDepartment,
  members: readonly Profile[],
  sources: DepartmentTaskSources,
  today: string = getKathmanduDateString()
): TrackedTask[] {
  const byId = new Map(members.map((m) => [m.id, m]));
  const byEmail = new Map(
    members.filter((m) => m.email).map((m) => [m.email.trim().toLowerCase(), m])
  );
  const resolve = (id?: string | null, email?: string | null): Profile | null =>
    (id && byId.get(id)) || (email && byEmail.get(email.trim().toLowerCase())) || null;
  const nameOf = (p: Profile | null, fallback = 'Unassigned') =>
    p ? p.full_name || p.fullName || p.email : fallback;

  const tasks: TrackedTask[] = [];
  const push = (
    task: Omit<TrackedTask, 'state' | 'assigneeName'> & { assignee: Profile | null },
    keepUnassigned: boolean
  ) => {
    if (!task.assignee && (task.assigneeId || !keepUnassigned)) return;
    const { assignee, ...rest } = task;
    tasks.push({
      ...rest,
      assigneeId: assignee?.id ?? null,
      assigneeName: nameOf(assignee),
      state: stateFor(rest.status, rest.dueDate, today),
    });
  };

  if (dept === 'sales') {
    const leadName = new Map((sources.leads || []).map((l) => [l.id, `${l.name} · ${l.company_name}`]));
    const clientName = new Map(
      (sources.clients || []).map((c) => [c.id, c.company_name || c.contact_name])
    );
    for (const a of sources.activities || []) {
      if (!a.is_task || a.is_deleted) continue;
      const due = dateOnly(a.due_at);
      push(
        {
          id: `activity:${a.id}`,
          sourceLabel: 'Follow-up',
          title: a.summary,
          assignee: resolve(a.user_id),
          assigneeId: a.user_id,
          status: a.completed_at ? 'completed' : 'open',
          dueDate: due,
          createdAt: a.created_at,
          details: compactDetails([
            ['Type', label(a.type)],
            ['Lead', a.lead_id ? leadName.get(a.lead_id) : null],
            ['Client', a.client_id ? clientName.get(a.client_id) : null],
            ['Due', due],
            ['Notes', a.notes],
            ['Outcome', a.outcome],
            ['Completed', dateOnly(a.completed_at)],
          ]),
        },
        false
      );
    }
  }

  if (dept === 'support' || dept === 'finance') {
    const queue = dept === 'support' ? 'ops' : 'accounts';
    for (const h of sources.handoffs || []) {
      if (h.department !== queue) continue;
      const due = dateOnly(h.due_date);
      push(
        {
          id: `handoff:${h.id}`,
          sourceLabel: dept === 'support' ? 'Delivery handoff' : 'Billing handoff',
          title: h.title,
          assignee: resolve(h.assigned_to),
          assigneeId: h.assigned_to ?? null,
          status: h.status,
          dueDate: due,
          createdAt: h.created_at,
          details: compactDetails([
            ['Client', h.company_name || h.client_name],
            ['Task type', label(h.task_type)],
            ['Business line', h.business_line],
            ['Description', h.description],
            ['Due', due],
            ['Value (NPR)', h.value_npr ? h.value_npr.toLocaleString() : null],
            ['Invoice', h.invoice_number],
            ['Payment', label(h.payment_status)],
            ['Notes', h.notes],
            ['Completed', dateOnly(h.completed_at)],
          ]),
        },
        true
      );
    }
  }

  if (dept === 'support') {
    for (const t of sources.tickets || []) {
      push(
        {
          id: `ticket:${t.id}`,
          sourceLabel: 'Support ticket',
          title: `${t.ticket_number} · ${t.subject}`,
          assignee: resolve(t.assigned_to, t.assigned_admin_email),
          assigneeId: t.assigned_to ?? (t.assigned_admin_email ? t.assigned_admin_email : null),
          status: t.status,
          dueDate: null,
          createdAt: t.created_at,
          details: compactDetails([
            ['Partner', t.partner_profiles?.company_name],
            ['Category', label(t.category)],
            ['Priority', label(t.priority)],
            ['Handled by', t.handler_mode === 'ai' ? 'AI assistant' : 'Support team'],
            ['Escalation', t.escalation_reason],
            ['Last message', dateOnly(t.last_message_at)],
            ['Resolved', dateOnly(t.resolved_at)],
          ]),
        },
        true
      );
    }
    const assignedItem = (
      kind: string,
      id: string,
      title: string,
      item: { assigned_to?: string | null; assigned_email?: string | null; status?: string; created_at: string },
      details: Array<[string, string | null | undefined]>
    ) =>
      push(
        {
          id: `${kind}:${id}`,
          sourceLabel: label(kind),
          title,
          assignee: resolve(item.assigned_to, item.assigned_email),
          assigneeId: item.assigned_to ?? item.assigned_email ?? null,
          status: item.status || 'new',
          dueDate: null,
          createdAt: item.created_at,
          details: compactDetails(details),
        },
        true
      );
    for (const q of sources.inquiries || []) {
      assignedItem('inquiry', q.id, q.subject || `Inquiry from ${q.name}`, q, [
        ['From', `${q.name} (${q.email})`],
        ['Company', q.company],
        ['Message', q.message],
        ['Transfer note', q.transfer_reason],
      ]);
    }
    for (const c of sources.consultations || []) {
      assignedItem('consultation', c.id, c.subject || `Consultation with ${c.full_name}`, c, [
        ['From', `${c.full_name} (${c.email})`],
        ['Service', c.service],
      ]);
    }
    for (const pq of sources.productQueries || []) {
      assignedItem('product_query', pq.id, `Product query from ${pq.full_name}`, pq, [
        ['From', `${pq.full_name} (${pq.email})`],
      ]);
    }
  }

  if (dept === 'marketing') {
    for (const b of sources.blogs || []) {
      push(
        {
          id: `blog:${b.id}`,
          sourceLabel: 'Blog post',
          title: b.title,
          assignee: resolve(b.author_id, b.author_email),
          assigneeId: b.author_id ?? b.author_email ?? null,
          status: b.status,
          dueDate: null,
          createdAt: b.created_at,
          details: compactDetails([
            ['Author', b.author_name],
            ['Status', label(b.status)],
            ['Last updated', dateOnly(b.updated_at)],
          ]),
        },
        false
      );
    }
  }

  if (dept === 'hr') {
    for (const app of sources.applications || []) {
      push(
        {
          id: `application:${app.id}`,
          sourceLabel: 'Job application',
          title: `${app.full_name}${app.careers?.title ? ` · ${app.careers.title}` : ''}`,
          assignee: resolve(app.assigned_to, app.assigned_email),
          assigneeId: app.assigned_to ?? app.assigned_email ?? null,
          status: app.status || 'new',
          dueDate: null,
          createdAt: app.created_at,
          details: compactDetails([
            ['Applicant', `${app.full_name} (${app.email})`],
            ['Role', app.careers?.title],
            ['Stage', label(app.status || 'new')],
          ]),
        },
        true
      );
    }
  }

  const stateOrder: Record<TrackedTaskState, number> = { overdue: 0, open: 1, done: 2 };
  return tasks.sort(
    (a, b) =>
      stateOrder[a.state] - stateOrder[b.state] ||
      (a.dueDate || '9999').localeCompare(b.dueDate || '9999') ||
      b.createdAt.localeCompare(a.createdAt)
  );
}
