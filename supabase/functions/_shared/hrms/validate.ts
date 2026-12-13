/**
 * HRMS — input validation. Collects every field error, then throws one 422
 * so forms can show all messages at once.
 */
import { invalid } from './types.ts';

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const PHONE_RE = /^[+()\d\s-]{7,20}$/;

type Raw = Record<string, unknown>;

export function asRecord(body: unknown): Raw {
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Raw) : {};
}

export class Fields {
  readonly errors: Record<string, string> = {};
  constructor(private readonly src: Raw) {}

  has(key: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.src, key) && this.src[key] !== undefined;
  }

  private fail(key: string, msg: string): null {
    if (!this.errors[key]) this.errors[key] = msg;
    return null;
  }

  /** Trimmed text. Empty → null (or an error when required). */
  text(key: string, opts: { required?: boolean; max?: number; min?: number; label?: string } = {}): string | null {
    const label = opts.label ?? 'This field';
    const v = this.src[key];
    if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) {
      return opts.required ? this.fail(key, `${label} is required.`) : null;
    }
    if (typeof v !== 'string' && typeof v !== 'number') return this.fail(key, `${label} must be text.`);
    const s = String(v).trim();
    if (opts.min && s.length < opts.min) return this.fail(key, `${label} must be at least ${opts.min} characters.`);
    if (s.length > (opts.max ?? 5000)) return this.fail(key, `${label} must be at most ${opts.max ?? 5000} characters.`);
    return s;
  }

  requiredText(key: string, label: string, max?: number): string {
    return this.text(key, { required: true, label, max }) ?? '';
  }

  email(key: string, opts: { required?: boolean; label?: string } = {}): string | null {
    const s = this.text(key, { required: opts.required, max: 254, label: opts.label ?? 'Email' });
    if (s === null) return null;
    if (!EMAIL_RE.test(s)) return this.fail(key, 'Enter a valid email address.');
    return s.toLowerCase();
  }

  phone(key: string, opts: { required?: boolean } = {}): string | null {
    const s = this.text(key, { required: opts.required, max: 20, label: 'Phone number' });
    if (s === null) return null;
    if (!PHONE_RE.test(s) || s.replace(/\D/g, '').length < 7) return this.fail(key, 'Enter a valid phone number.');
    return s;
  }

  url(key: string, opts: { required?: boolean; label?: string } = {}): string | null {
    const s = this.text(key, { required: opts.required, max: 500, label: opts.label ?? 'Link' });
    if (s === null) return null;
    try {
      const u = new URL(s);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('protocol');
      return u.toString();
    } catch {
      return this.fail(key, 'Enter a full link starting with https://');
    }
  }

  date(key: string, opts: { required?: boolean; label?: string } = {}): string | null {
    const s = this.text(key, { required: opts.required, max: 10, label: opts.label ?? 'Date' });
    if (s === null) return null;
    if (!DATE_RE.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) return this.fail(key, 'Enter a valid date.');
    return s;
  }

  time(key: string, opts: { required?: boolean; label?: string } = {}): string | null {
    const s = this.text(key, { required: opts.required, max: 5, label: opts.label ?? 'Time' });
    if (s === null) return null;
    if (!TIME_RE.test(s)) return this.fail(key, 'Enter a time as HH:MM.');
    return s;
  }

  number(key: string, opts: { required?: boolean; min?: number; max?: number; int?: boolean; label?: string } = {}): number | null {
    const label = opts.label ?? 'This value';
    const v = this.src[key];
    if (v === undefined || v === null || v === '') return opts.required ? this.fail(key, `${label} is required.`) : null;
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isFinite(n)) return this.fail(key, `${label} must be a number.`);
    if (opts.int && !Number.isInteger(n)) return this.fail(key, `${label} must be a whole number.`);
    if (opts.min !== undefined && n < opts.min) return this.fail(key, `${label} must be at least ${opts.min}.`);
    if (opts.max !== undefined && n > opts.max) return this.fail(key, `${label} must be at most ${opts.max}.`);
    return n;
  }

  bool(key: string, fallback = false): boolean {
    const v = this.src[key];
    if (v === undefined || v === null) return fallback;
    return v === true || v === 'true' || v === 1;
  }

  oneOf<T extends string>(key: string, allowed: readonly T[], opts: { required?: boolean; label?: string } = {}): T | null {
    const v = this.src[key];
    if (v === undefined || v === null || v === '') {
      return opts.required ? this.fail(key, `${opts.label ?? 'A choice'} is required.`) : null;
    }
    if (typeof v !== 'string' || !allowed.includes(v as T)) return this.fail(key, `Choose a valid ${opts.label?.toLowerCase() ?? 'option'}.`);
    return v as T;
  }

  stringList(key: string, opts: { max?: number; itemMax?: number; required?: boolean; label?: string } = {}): string[] {
    const v = this.src[key];
    let list: unknown[] = [];
    if (Array.isArray(v)) list = v;
    else if (typeof v === 'string') list = v.split(',');
    const out = [...new Set(list.map((x) => String(x ?? '').trim()).filter(Boolean))];
    if (opts.required && out.length === 0) this.fail(key, `${opts.label ?? 'At least one value'} is required.`);
    if (out.length > (opts.max ?? 50)) this.fail(key, `At most ${opts.max ?? 50} values.`);
    if (out.some((s) => s.length > (opts.itemMax ?? 80))) this.fail(key, `Each value must be at most ${opts.itemMax ?? 80} characters.`);
    return out;
  }

  idList(key: string, opts: { required?: boolean; label?: string } = {}): string[] {
    const out = this.stringList(key, { max: 20, itemMax: 64, required: opts.required, label: opts.label });
    if (out.some((s) => !/^[A-Za-z0-9_-]{1,64}$/.test(s))) this.fail(key, 'Invalid selection.');
    return out;
  }

  raw(key: string): unknown {
    return this.src[key];
  }

  addError(key: string, msg: string): void {
    this.fail(key, msg);
  }

  done(): void {
    if (Object.keys(this.errors).length > 0) throw invalid(this.errors);
  }
}

export function fields(body: unknown): Fields {
  return new Fields(asRecord(body));
}
