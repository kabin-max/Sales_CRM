/**
 * Partner billing — Nepal fiscal year and bill numbers.
 *
 * Dependency-free copy of the year/month part of toBikramSambat in
 * src/lib/nepalCalendar.ts (anchor: Baishakh 1, 2083 BS = 14 April 2026 AD), so
 * bill numbers agree with the fiscal year the CRM header shows. A parity test
 * (partnerBillingCore.test.ts) keeps the two in step.
 *
 * The fiscal year runs Shrawan 1 (month 4) to the end of Ashadh (month 3).
 */
import { BILL_NUMBER_PREFIX } from './types.ts';

const BS_MONTH_DAYS = [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30];
const ANCHOR_UTC = Date.UTC(2026, 3, 14);
const DAY_MS = 86_400_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDate(value: string): boolean {
  const m = ISO_DATE_RE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
}

/** BS year and month (1-12) for a Gregorian calendar date (YYYY-MM-DD). */
export function bsYearMonth(isoDate: string): { year: number; month: number } {
  if (!isIsoDate(isoDate)) throw new Error(`Invalid date: ${isoDate}`);
  const [y, m, d] = isoDate.split('-').map(Number);
  // Noon UTC of that calendar date, as getKathmanduTodayBs does.
  const t = Date.UTC(y, m - 1, d, 12, 0, 0);
  let remaining = Math.floor((t - ANCHOR_UTC) / DAY_MS);
  let year = 2083;
  if (remaining < 0) {
    const back = Math.ceil(Math.abs(remaining) / 365.25);
    year -= back;
    remaining += Math.round(back * 365.25);
  } else {
    const forward = Math.floor(remaining / 365.25);
    year += forward;
    remaining -= Math.round(forward * 365.25);
  }
  let monthIndex = 0;
  while (monthIndex < 12 && remaining >= BS_MONTH_DAYS[monthIndex]) {
    remaining -= BS_MONTH_DAYS[monthIndex];
    monthIndex++;
  }
  if (monthIndex >= 12) {
    year += 1;
    monthIndex = 0;
  }
  return { year, month: monthIndex + 1 };
}

/** '2083-84' for any date from Shrawan 1, 2083 to the end of Ashadh 2084. */
export function fiscalYearFor(isoDate: string): string {
  const { year, month } = bsYearMonth(isoDate);
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

/** DPB-2083-84-0001. Four digits minimum; grows past 9999 without breaking order within a year. */
export function formatBillNumber(fiscalYear: string, seq: number): string {
  return `${BILL_NUMBER_PREFIX}-${fiscalYear}-${String(seq).padStart(4, '0')}`;
}

/** Today's calendar date in Asia/Kathmandu (or the given zone), YYYY-MM-DD. */
export function todayInZone(now: Date = new Date(), timeZone = 'Asia/Kathmandu'): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
