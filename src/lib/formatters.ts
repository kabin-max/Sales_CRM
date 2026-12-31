import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { CurrencyCode } from '@/types/crm';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function normalizeEmail(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizePhone(raw?: string | null): string | null {
  if (!raw) return null;
  let digits = raw.replace(/[^0-9]/g, '');
  if (!digits) return null;

  if (/^00977[0-9]{9,10}$/.test(digits)) {
    digits = digits.slice(5);
  } else if (/^977[0-9]{9,10}$/.test(digits)) {
    digits = digits.slice(3);
  } else if (/^0[0-9]{9,10}$/.test(digits)) {
    digits = digits.slice(1);
  }

  return digits.length >= 7 ? digits : null;
}

export function formatNpr(amount: number): string {
  const rounded = Math.round(amount || 0);
  return `NPR ${rounded.toLocaleString('en-IN')}`;
}

export function formatCurrency(amount: number, currency: CurrencyCode): string {
  if (currency === 'USD') {
    return `USD ${(amount || 0).toLocaleString('en-US', {
      minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return formatNpr(amount);
}

// Creating an Intl formatter costs far more than using one, and lists format
// thousands of dates, so each formatter is created once.
const KATHMANDU_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kathmandu',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const KATHMANDU_DATE_TIME = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Kathmandu',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const KATHMANDU_TIME = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Kathmandu',
  hour: 'numeric',
  minute: '2-digit',
});
const SHORT_DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export function getKathmanduDateString(date: Date = new Date()): string {
  return KATHMANDU_DAY.format(date);
}

/**
 * Builds a full ISO-8601 timestamp for a Kathmandu calendar date + time.
 * Nepal is UTC+05:45 year-round, so explicit offsets prevent late-night
 * follow-ups from shifting to the wrong UTC day.
 */
export function buildKathmanduDateTimeIso(
  dateStr: string,
  timeStr: string = '10:00',
): string {
  const date = (dateStr || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Select a valid follow-up date (YYYY-MM-DD).');
  }
  const time = (timeStr || '').trim();
  if (!/^\d{2}:\d{2}$/.test(time)) {
    throw new Error('Select a valid follow-up time (HH:mm).');
  }
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    throw new Error('Select a valid follow-up time (HH:mm).');
  }
  // Reject impossible calendar dates such as month 13 or day 40.
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    throw new Error('Select a valid follow-up date (YYYY-MM-DD).');
  }
  return `${date}T${time}:00+05:45`;
}

export function formatKathmanduDateTime(iso?: string | null): string {
  if (!iso) return 'Not set';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Not set';
  return KATHMANDU_DATE_TIME.format(parsed);
}

export function formatKathmanduTime(iso?: string | null): string {
  if (!iso) return '';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '';
  return KATHMANDU_TIME.format(parsed);
}

export type FollowUpDueStatus = 'completed' | 'overdue' | 'today' | 'upcoming';

/**
 * Canonical due-status classifier used by Leads, Tasks/Follow-ups, and the
 * Admin Sales dashboard so their counts stay identical.
 *
 * Date boundaries are evaluated in Kathmandu time. Legacy date-only tasks
 * (midnight/noon UTC sentinels) are classified by calendar date, while tasks
 * with an explicit time are overdue once that instant passes.
 */
export function getFollowUpDueStatus(
  activity: {
    is_task?: boolean;
    completed_at?: string | null;
    due_at?: string | null;
    activityDate?: string | null;
    occurred_at?: string | null;
  },
  now: Date = new Date(),
): FollowUpDueStatus {
  if (activity.is_task === false) return 'completed';
  if (activity.completed_at) return 'completed';

  const dueIso = activity.due_at || activity.activityDate || activity.occurred_at || null;
  if (!dueIso) return 'upcoming';
  const due = new Date(dueIso);
  if (Number.isNaN(due.getTime())) return 'upcoming';

  const todayKey = getKathmanduDateString(now);
  const dueKey = getKathmanduDateString(due);
  if (dueKey < todayKey) return 'overdue';
  if (dueKey > todayKey) return 'upcoming';

  // Same Kathmandu day: respect explicit time-of-day.
  const isLegacyDateOnly = /T(00|12):00:00(?:\.000)?(?:Z|[+-]\d\d:\d\d)?$/.test(dueIso);
  if (!isLegacyDateOnly && due.getTime() < now.getTime()) return 'overdue';
  return 'today';
}

export function getCurrentMonthStartString(date: Date = new Date()): string {
  const dayStr = getKathmanduDateString(date);
  return `${dayStr.slice(0, 7)}-01`;
}

export function formatShortDate(isoOrDate?: string | null): string {
  if (!isoOrDate) return 'Not set';
  const parsed = isoOrDate.length === 10 ? new Date(`${isoOrDate}T00:00:00`) : new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) return 'Not set';
  return SHORT_DATE.format(parsed);
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return 'Never';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Never';
  return KATHMANDU_DATE_TIME.format(parsed);
}

export function formatDurationSeconds(seconds?: number | null): string {
  if (seconds === null || seconds === undefined || seconds <= 0) return 'Initial entry';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

export function formatDurationDays(dateString?: string | null): string {
  if (!dateString) return '0 days';
  const diffMs = Math.abs(Date.now() - new Date(dateString).getTime());
  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'DG';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
