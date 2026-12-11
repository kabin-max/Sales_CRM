/**
 * Partner billing — input parsing. Same fields and limits as the CMS bill form
 * (Digo-CMS/src/pages/BillingManagement.jsx 701-785): description required,
 * quantity a whole number ≥ 1, unit price ≥ 0 in steps of 0.01, discount ≥ 0.
 *
 * Stricter than the CMS (plan decisions):
 *  - a percentage discount cannot exceed 100%, and a flat discount cannot
 *    exceed the subtotal (the CMS would produce a negative bill);
 *  - the due date cannot be before the start date.
 */
import {
  BILLING_TYPES,
  BillingError,
  DISCOUNT_TYPES,
  PAYMENT_STATUSES,
  type BillingType,
  type DiscountType,
  type PartnerSnapshot,
  type PaymentStatus,
} from './types.ts';
import { isIsoDate } from './fiscalYear.ts';

export const LIMITS = {
  description: 500,
  notes: 2000,
  quantity: 1_000_000,
  unitPrice: 10_000_000_000,
  /** Keeps cent arithmetic exact in JavaScript and inside numeric(16,2). */
  subtotal: 1_000_000_000_000,
  companyName: 200,
  email: 254,
  idempotencyKey: 100,
} as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class FieldErrors {
  readonly errors: Record<string, string> = {};
  add(field: string, message: string): void {
    if (!this.errors[field]) this.errors[field] = message;
  }
  throwIfAny(): void {
    if (Object.keys(this.errors).length) {
      throw new BillingError(422, 'VALIDATION', 'Check the highlighted fields.', { fields: this.errors });
    }
  }
}

type Obj = Record<string, unknown>;

export function asObject(body: unknown): Obj {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BillingError(400, 'BAD_REQUEST', 'The request body must be a JSON object.');
  }
  return body as Obj;
}

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}

/** Partner ids from the shared project are UUIDs; dev/test fixtures use short ids. */
export function isPartnerId(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);
}

export function text(o: Obj, key: string, errs: FieldErrors, opts: { required?: boolean; max: number; label: string }): string | null {
  const raw = o[key];
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) {
    if (opts.required) errs.add(key, `${opts.label} is required.`);
    return null;
  }
  if (typeof raw !== 'string') {
    errs.add(key, `${opts.label} must be text.`);
    return null;
  }
  const v = raw.trim();
  if (v.length > opts.max) errs.add(key, `${opts.label} must be ${opts.max} characters or fewer.`);
  return v;
}

function decimals(n: number): number {
  const s = String(n);
  if (s.includes('e')) return 99;
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
}

export function amount(
  o: Obj,
  key: string,
  errs: FieldErrors,
  opts: { label: string; min: number; max: number; integer?: boolean; maxDecimals?: number; fallback?: number },
): number {
  const raw = o[key] ?? opts.fallback;
  const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    errs.add(key, `${opts.label} must be a number.`);
    return 0;
  }
  if (opts.integer && !Number.isInteger(n)) errs.add(key, `${opts.label} must be a whole number.`);
  if (!opts.integer && opts.maxDecimals !== undefined && decimals(n) > opts.maxDecimals) {
    errs.add(key, `${opts.label} can have at most ${opts.maxDecimals} decimal places.`);
  }
  if (n < opts.min) errs.add(key, `${opts.label} must be at least ${opts.min}.`);
  if (n > opts.max) errs.add(key, `${opts.label} must be at most ${opts.max.toLocaleString('en-US')}.`);
  return n;
}

export function oneOf<T extends string>(o: Obj, key: string, allowed: readonly T[], errs: FieldErrors, label: string, fallback?: T): T {
  const raw = o[key] ?? fallback;
  if (typeof raw === 'string' && (allowed as readonly string[]).includes(raw)) return raw as T;
  errs.add(key, `${label} must be one of: ${allowed.join(', ')}.`);
  return (fallback ?? allowed[0]) as T;
}

export function optionalDate(o: Obj, key: string, errs: FieldErrors, label: string): string | null {
  const raw = o[key];
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string' || !isIsoDate(raw)) {
    errs.add(key, `${label} must be a date (YYYY-MM-DD).`);
    return null;
  }
  return raw;
}

export interface BillFieldsInput {
  billing_type: BillingType;
  service_description: string;
  quantity: number;
  unit_price: number;
  discount_type: DiscountType;
  discount_rate: number;
  billing_start_date: string | null;
  billing_due_date: string | null;
  notes: string | null;
}

/** Parses the editable bill fields. Missing keys fall back to `base` (for edits) or CMS defaults. */
export function parseBillFields(o: Obj, errs: FieldErrors, base?: Partial<BillFieldsInput>): BillFieldsInput {
  const merged: Obj = { ...base, ...o };
  const out: BillFieldsInput = {
    service_description: text(merged, 'service_description', errs, { required: true, max: LIMITS.description, label: 'Service description' }) ?? '',
    billing_type: oneOf(merged, 'billing_type', BILLING_TYPES, errs, 'Billing type', 'monthly'),
    quantity: amount(merged, 'quantity', errs, { label: 'Quantity', min: 1, max: LIMITS.quantity, integer: true, fallback: 1 }),
    unit_price: amount(merged, 'unit_price', errs, { label: 'Unit price', min: 0, max: LIMITS.unitPrice, maxDecimals: 2, fallback: 0 }),
    discount_type: oneOf(merged, 'discount_type', DISCOUNT_TYPES, errs, 'Discount type', 'percentage'),
    discount_rate: amount(merged, 'discount_rate', errs, { label: 'Discount', min: 0, max: LIMITS.unitPrice, maxDecimals: 2, fallback: 0 }),
    billing_start_date: optionalDate(merged, 'billing_start_date', errs, 'Start date'),
    billing_due_date: optionalDate(merged, 'billing_due_date', errs, 'Due date'),
    notes: text(merged, 'notes', errs, { max: LIMITS.notes, label: 'Notes' }),
  };
  if (out.quantity * out.unit_price > LIMITS.subtotal) {
    errs.add('unit_price', 'The bill is too large. Split it into smaller bills.');
  }
  if (out.discount_type === 'percentage' && out.discount_rate > 100) {
    errs.add('discount_rate', 'A percentage discount cannot be more than 100%.');
  }
  if (out.discount_type === 'flat' && out.discount_rate > out.quantity * out.unit_price + 1e-9) {
    errs.add('discount_rate', 'A flat discount cannot be more than the subtotal.');
  }
  if (out.billing_start_date && out.billing_due_date && out.billing_due_date < out.billing_start_date) {
    errs.add('billing_due_date', 'The due date cannot be before the start date.');
  }
  return out;
}

export function parseStatus(o: Obj, errs: FieldErrors, fallback?: PaymentStatus): PaymentStatus {
  return oneOf(o, 'payment_status', PAYMENT_STATUSES, errs, 'Payment status', fallback);
}

export function parseSnapshot(raw: unknown, errs: FieldErrors): PartnerSnapshot {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Obj) : {};
  return {
    company_name: text(o, 'company_name', errs, { required: true, max: LIMITS.companyName, label: 'Partner name' }) ?? '',
    email: text(o, 'email', errs, { max: LIMITS.email, label: 'Partner email' }) ?? '',
  };
}

export function parseIdempotencyKey(o: Obj, errs: FieldErrors): string {
  const raw = o.idempotency_key;
  if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(raw)) {
    errs.add('idempotency_key', 'A request key (8-100 letters, digits, - or _) is required.');
    return '';
  }
  return raw;
}

export function expectedVersion(o: Obj): number {
  const v = o.expected_version;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
    throw new BillingError(400, 'BAD_REQUEST', 'expected_version is required. Reload the bill and try again.');
  }
  return v;
}
