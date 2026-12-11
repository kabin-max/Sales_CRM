import { describe, expect, it } from 'vitest';
import { matchesDateRange } from '@/lib/adminList/utils';

describe('admin list date filters use the Kathmandu calendar day', () => {
  it('counts a record created at 02:00 NPT on the NPT date, not the UTC date', () => {
    // 2026-12-10T20:15Z is 2026-12-11 02:00 in Kathmandu (UTC+05:45).
    const createdAt = '2026-12-10T20:15:00.000Z';
    expect(matchesDateRange(createdAt, '2026-12-11', '2026-12-11')).toBe(true);
    expect(matchesDateRange(createdAt, '2026-12-10', '2026-12-10')).toBe(false);
  });

  it('keeps plain dates as they are', () => {
    expect(matchesDateRange('2026-12-11', '2026-12-11', '2026-12-11')).toBe(true);
    expect(matchesDateRange('2026-12-11', '2026-12-12', undefined)).toBe(false);
  });

  it('treats a missing date as matching only when no range is set', () => {
    expect(matchesDateRange(null)).toBe(true);
    expect(matchesDateRange(null, '2026-12-01')).toBe(false);
  });
});
