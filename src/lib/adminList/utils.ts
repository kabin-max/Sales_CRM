import type { AdminListQuery, AdminListResult, AdminListSummaryCard } from './types';
import { getKathmanduDateString } from '@/lib/formatters';

export function paginate<T>(
  rows: T[],
  query: AdminListQuery,
  summary: AdminListSummaryCard[] = []
): AdminListResult<T> {
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(totalPages, Math.max(1, Number(query.page) || 1));
  const start = (page - 1) * pageSize;
  return {
    rows: rows.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    summary,
  };
}

export function normalizeText(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

export function matchesSearch(haystack: unknown, query?: string): boolean {
  const q = normalizeText(query);
  if (!q) return true;
  return normalizeText(haystack).includes(q);
}

export function matchesDateRange(
  value: string | null | undefined,
  dateFrom?: string,
  dateTo?: string
): boolean {
  if (!value) return !dateFrom && !dateTo;
  const raw = String(value);
  // Timestamps are compared by their Kathmandu calendar day (a UTC slice puts
  // 00:00–05:45 NPT records on the previous day); plain dates are used as-is.
  const parsed = raw.length > 10 ? new Date(raw) : null;
  const day =
    parsed && !Number.isNaN(parsed.getTime()) ? getKathmanduDateString(parsed) : raw.slice(0, 10);
  if (dateFrom && day < dateFrom) return false;
  if (dateTo && day > dateTo) return false;
  return true;
}

export function sortBy<T>(
  rows: T[],
  getValue: (row: T, key: string) => string | number,
  key?: string,
  dir: 'asc' | 'desc' = 'desc'
): T[] {
  if (!key) return rows;
  const factor = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = getValue(a, key);
    const bv = getValue(b, key);
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * factor;
    return String(av).localeCompare(String(bv)) * factor;
  });
}

export function uniqueOptions<T>(
  rows: T[],
  getValue: (row: T) => string | null | undefined
): Array<{ value: string; label: string }> {
  const seen = new Map<string, string>();
  for (const row of rows) {
    const value = String(getValue(row) ?? '').trim();
    if (value && !seen.has(value)) seen.set(value, value);
  }
  return Array.from(seen.entries())
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([value, label]) => ({ value, label }));
}

export function downloadCsv(filename: string, rows: Array<Record<string, unknown>>): void {
  if (typeof window === 'undefined') return;
  const headers = Array.from(
    rows.reduce((set, row) => {
      Object.keys(row).forEach((key) => set.add(key));
      return set;
    }, new Set<string>())
  );
  const escape = (value: unknown): string => {
    const text = String(value ?? '');
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [
    headers.join(','),
    ...rows.map((row) => headers.map((header) => escape(row[header])).join(',')),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}