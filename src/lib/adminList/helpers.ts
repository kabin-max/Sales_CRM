import type { Profile } from '@/types/crm';
import { LEAD_STATUS_LABELS } from '@/types/crm';
import { departmentDisplayName, normalizeDepartmentCode } from '@/lib/rbac';

export function normalizeCode(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

export function normalizeProfile(profile: Profile): Profile {
  return {
    ...profile,
    fullName: profile.full_name || profile.fullName || profile.email,
  };
}

export function profileLabel(profile: Profile): string {
  return `${profile.full_name || profile.fullName || profile.email} · ${profile.email}`;
}

export function profileDepartment(profile?: Profile | null): string {
  return profile ? departmentDisplayName(normalizeDepartmentCode(profile.department_code ?? profile.role)) : 'Unassigned';
}

export function ownerLabel(profile?: Profile | null): string {
  return profile ? profileLabel(profile) : 'Unassigned';
}

export function ownerEmail(profile?: Profile | null): string {
  return profile?.email || '';
}

export function ownerName(profile?: Profile | null): string {
  return profile?.full_name || profile?.fullName || profile?.email || 'Unassigned';
}

export function statusBadgeClass(status: string): string {
  const value = normalizeCode(status);
  if (
    [
      'active',
      'approved',
      'paid',
      'published',
      'resolved',
      'closed',
      'completed',
      'won',
      'answered',
      'onboarded',
    ].includes(value)
  ) {
    return 'crm-badge-emerald';
  }
  if (
    [
      'pending',
      'new',
      'waiting_call',
      'open',
      'draft',
      'in_progress',
      'assigned',
      'contacted',
      'qualified',
      'scheduled',
      'awaiting_approval',
      'invoiced',
      'partially_paid',
      'unbilled',
      'due_today',
      'today',
    ].includes(value)
  ) {
    return value === 'due_today' || value === 'today' ? 'crm-badge-amber' : 'crm-badge-amber';
  }
  if (
    ['rejected', 'deactivated', 'overdue', 'escalated', 'lost', 'blocked', 'cancelled', 'canceled'].includes(
      value,
    )
  ) {
    return 'crm-badge-rose';
  }
  if (['upcoming', 'interested'].includes(value)) {
    return 'crm-badge-blue';
  }
  return 'crm-badge-neutral';
}

export function formatDate(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function formatMoney(value?: number | null): string {
  return `NPR ${Math.round(Number(value) || 0).toLocaleString()}`;
}

export function formatStatus(value?: string | null): string {
  const raw = String(value || 'unknown');
  if (raw in LEAD_STATUS_LABELS) {
    return LEAD_STATUS_LABELS[raw as keyof typeof LEAD_STATUS_LABELS];
  }
  const followUpLabels: Record<string, string> = {
    overdue: 'Overdue',
    today: 'Due Today',
    upcoming: 'Upcoming',
    completed: 'Completed',
    open: 'Open',
    logged: 'Logged',
  };
  if (followUpLabels[raw]) return followUpLabels[raw];
  const text = raw.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function byId<T extends { id: string }>(rows: readonly T[]): Map<string, T> {
  return new Map(rows.map((row) => [row.id, row]));
}

export function profileForOwner(
  profiles: Map<string, Profile>,
  ownerId?: string | null,
  assignedEmail?: string | null
): Profile | undefined {
  if (ownerId && profiles.has(ownerId)) return profiles.get(ownerId);
  if (assignedEmail) {
    const email = normalizeCode(assignedEmail);
    return Array.from(profiles.values()).find((profile) => normalizeCode(profile.email) === email);
  }
  return undefined;
}

export function ownerFields(profile?: Profile | null) {
  return {
    ownerId: profile?.id ?? null,
    ownerName: ownerName(profile),
    ownerEmail: ownerEmail(profile),
  };
}