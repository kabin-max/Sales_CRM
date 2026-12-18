import { getKathmanduDateString } from './formatters';

/**
 * Weekly reports follow the Nepal working week: Sunday to Saturday, with
 * dates taken in Kathmandu time.
 */

function addDays(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Sunday (YYYY-MM-DD) of the week containing `dateKey`. */
export function weekStartFor(dateKey: string): string {
  const day = new Date(`${dateKey}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(dateKey, -day);
}

/** Saturday (YYYY-MM-DD) of the week starting on `weekStart`. */
export function weekEndFor(weekStart: string): string {
  return addDays(weekStart, 6);
}

/** Sunday of the current Kathmandu week. */
export function currentWeekStart(now: Date = new Date()): string {
  return weekStartFor(getKathmanduDateString(now));
}

/** Sunday of the week `weeks` before `weekStart`. */
export function shiftWeek(weekStart: string, weeks: number): string {
  return addDays(weekStart, weeks * 7);
}

/** True when `dateKey` is a valid YYYY-MM-DD that falls on a Sunday. */
export function isWeekStart(dateKey: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return false;
  const date = new Date(`${dateKey}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.getUTCDay() === 0;
}

/** e.g. "Dec 13 – Dec 19, 2026". */
export function formatWeekRange(weekStart: string): string {
  const fmt = (key: string, withYear: boolean) =>
    new Date(`${key}T12:00:00Z`).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      ...(withYear ? { year: 'numeric' } : {}),
      timeZone: 'UTC',
    });
  return `${fmt(weekStart, false)} – ${fmt(weekEndFor(weekStart), true)}`;
}
