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

export function getKathmanduDateString(date: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kathmandu',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date);
}

export function getCurrentMonthStartString(date: Date = new Date()): string {
  const dayStr = getKathmanduDateString(date);
  return `${dayStr.slice(0, 7)}-01`;
}

export function formatShortDate(isoOrDate?: string | null): string {
  if (!isoOrDate) return 'Not set';
  const parsed = isoOrDate.length === 10 ? new Date(`${isoOrDate}T00:00:00`) : new Date(isoOrDate);
  if (Number.isNaN(parsed.getTime())) return 'Not set';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(parsed);
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return 'Never';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'Never';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kathmandu',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(parsed);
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
