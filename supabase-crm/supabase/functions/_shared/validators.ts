/**
 * Partner custom fields — value parsing, validation rules and type helpers.
 * Pure functions; `now` and `timeZone` are always passed in.
 */
import {
  CURRENCY_CODES,
  CustomFieldError,
  FIELD_TYPES,
  type CurrencyCode,
  type FieldRow,
  type FieldType,
  type FieldValue,
  type OptionRow,
  type ValidationRules,
  type ValueRow,
} from './types.ts';

export const DEFAULT_TIME_ZONE = 'Asia/Kathmandu';
export const TEXT_MAX = 255;
export const LONG_TEXT_MAX = 32000;
export const LABEL_MAX = 80;
export const HELP_TEXT_MAX = 500;
export const REGEX_MAX = 200;
export const MAX_OPTIONS = 200;
export const OPTION_LABEL_MAX = 120;
/** numeric(20,6) → at most 14 integer digits. */
export const NUMBER_ABS_MAX = 1e14;
export const API_KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;

const NUMERIC_TYPES: FieldType[] = ['number', 'currency', 'percent'];
const TEXTUAL_TYPES: FieldType[] = ['text', 'long_text', 'email', 'phone', 'url'];

export const isNumericType = (t: FieldType) => NUMERIC_TYPES.includes(t);
export const isTextualType = (t: FieldType) => TEXTUAL_TYPES.includes(t);
export const isPicklistType = (t: FieldType) => t === 'picklist' || t === 'multi_picklist';

export function isFieldType(value: unknown): value is FieldType {
  return typeof value === 'string' && (FIELD_TYPES as readonly string[]).includes(value);
}

export function isCurrencyCode(value: unknown): value is CurrencyCode {
  return typeof value === 'string' && (CURRENCY_CODES as readonly string[]).includes(value);
}

export function bad(message: string, field?: string, code = 'VALIDATION_FAILED'): CustomFieldError {
  return new CustomFieldError(400, code, message, field ? { field } : undefined);
}

/** "Credit Limit (NPR)" → "credit_limit_npr" */
export function suggestApiKey(label: string): string {
  const base = label
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^[^a-z]+/, '');
  return (base || 'field').slice(0, 40).replace(/_+$/, '') || 'field';
}

// ---- Dates ------------------------------------------------------------------

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const RELATIVE_RE = /^today(?:([+-])(\d{1,4})d)?$/;

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function todayIn(now: Date, timeZone = DEFAULT_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Resolves an absolute or relative (today±Nd) bound to YYYY-MM-DD. */
export function resolveDateBound(bound: string, now: Date, timeZone = DEFAULT_TIME_ZONE): string {
  const rel = RELATIVE_RE.exec(bound.trim());
  if (rel) {
    const today = todayIn(now, timeZone);
    if (!rel[1]) return today;
    return addDays(today, (rel[1] === '-' ? -1 : 1) * Number(rel[2]));
  }
  return bound;
}

function isValidDateBound(bound: string): boolean {
  return RELATIVE_RE.test(bound.trim()) || isValidIsoDate(bound);
}

// ---- Regex safety -----------------------------------------------------------

/**
 * Rejects patterns likely to cause catastrophic backtracking, e.g. (a+)+, (a*)*, (a|a)+.
 * This is a heuristic on top of a length cap; values are also length-capped.
 */
export function isSafeRegex(pattern: string): boolean {
  if (pattern.length > REGEX_MAX) return false;
  try {
    new RegExp(pattern);
  } catch {
    return false;
  }
  // Group containing a quantifier, itself followed by a quantifier.
  if (/\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)\s*[+*{?]/.test(pattern)) return false;
  // Quantified group with alternation, e.g. (a|aa)+
  if (/\((?:[^()\\]|\\.)*\|(?:[^()\\]|\\.)*\)\s*[+*{]/.test(pattern)) return false;
  // Backreferences
  if (/\\[1-9]/.test(pattern)) return false;
  return true;
}

// ---- Validation rules -------------------------------------------------------

const RULE_KEYS_BY_TYPE: Record<FieldType, (keyof ValidationRules)[]> = {
  text: ['min_length', 'max_length', 'regex', 'regex_message'],
  long_text: ['min_length', 'max_length', 'regex', 'regex_message'],
  email: [],
  phone: [],
  url: [],
  number: ['min', 'max', 'decimals'],
  currency: ['min', 'max', 'decimals'],
  percent: ['min', 'max', 'decimals'],
  date: ['min_date', 'max_date'],
  checkbox: [],
  picklist: [],
  multi_picklist: ['min_selected', 'max_selected'],
};

function intInRange(v: unknown, min: number, max: number, name: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw bad(`${name} must be a whole number between ${min} and ${max}.`, `validation.${name}`);
  }
  return v;
}

/** Validates and normalises validation rules for a field type. Unknown/unsupported keys are rejected. */
export function normalizeRules(type: FieldType, raw: unknown): ValidationRules {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw bad('Validation rules must be an object.', 'validation');
  const allowed = RULE_KEYS_BY_TYPE[type];
  const out: ValidationRules = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value === undefined || value === null || value === '') continue;
    if (!allowed.includes(key as keyof ValidationRules)) {
      throw bad(`"${key}" is not a validation option for ${type} fields.`, `validation.${key}`);
    }
    const cap = type === 'long_text' ? LONG_TEXT_MAX : TEXT_MAX;
    switch (key) {
      case 'min_length':
        out.min_length = intInRange(value, 0, cap, key);
        break;
      case 'max_length':
        out.max_length = intInRange(value, 1, cap, key);
        break;
      case 'regex':
        if (typeof value !== 'string' || !isSafeRegex(value)) {
          throw bad(
            `Pattern must be a valid regular expression of at most ${REGEX_MAX} characters, without nested repeats or backreferences.`,
            'validation.regex',
          );
        }
        out.regex = value;
        break;
      case 'regex_message':
        if (typeof value !== 'string' || value.length > 200) throw bad('Pattern message must be at most 200 characters.', 'validation.regex_message');
        out.regex_message = value;
        break;
      case 'min':
      case 'max':
        if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) >= NUMBER_ABS_MAX) {
          throw bad(`${key === 'min' ? 'Minimum' : 'Maximum'} must be a number.`, `validation.${key}`);
        }
        out[key] = value;
        break;
      case 'decimals':
        out.decimals = intInRange(value, 0, 6, key);
        break;
      case 'min_date':
      case 'max_date':
        if (typeof value !== 'string' || !isValidDateBound(value)) {
          throw bad('Dates must be YYYY-MM-DD, today, or today±Nd (for example today+30d).', `validation.${key}`);
        }
        out[key] = value.trim();
        break;
      case 'min_selected':
      case 'max_selected':
        out[key] = intInRange(value, key === 'min_selected' ? 0 : 1, 200, key);
        break;
    }
  }
  if (out.min_length !== undefined && out.max_length !== undefined && out.min_length > out.max_length) {
    throw bad('Minimum length cannot be greater than maximum length.', 'validation.min_length');
  }
  if (out.min !== undefined && out.max !== undefined && out.min > out.max) {
    throw bad('Minimum cannot be greater than maximum.', 'validation.min');
  }
  if (
    out.min_date && out.max_date && isValidIsoDate(out.min_date) && isValidIsoDate(out.max_date) &&
    out.min_date > out.max_date
  ) {
    throw bad('Earliest date cannot be after latest date.', 'validation.min_date');
  }
  if (out.min_selected !== undefined && out.max_selected !== undefined && out.min_selected > out.max_selected) {
    throw bad('Minimum selections cannot be greater than maximum selections.', 'validation.min_selected');
  }
  return out;
}

export function decimalsFor(type: FieldType, rules: ValidationRules): number {
  if (rules.decimals !== undefined) return rules.decimals;
  return type === 'currency' ? 2 : 6;
}

function round(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.sign(value) * Math.round(Math.abs(value) * f) / f;
}

// ---- Value parsing ----------------------------------------------------------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizePhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^\+?[\d\s\-().]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return (trimmed.startsWith('+') ? '+' : '') + digits;
}

export function normalizeUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function isEmptyValue(type: FieldType, value: FieldValue): boolean {
  if (value === null || value === undefined) return true;
  if (type === 'checkbox') return false;
  if (Array.isArray(value)) return value.length === 0;
  return typeof value === 'string' && value.trim() === '';
}

export function emptyValueFor(type: FieldType): FieldValue {
  if (type === 'checkbox') return false;
  if (type === 'multi_picklist') return [];
  return null;
}

/**
 * Parses a raw input into the canonical value for the type (format only, no rules).
 * Picklist inputs must be option ids belonging to `options`.
 */
export function parseValue(
  field: Pick<FieldRow, 'field_type' | 'validation' | 'label'>,
  options: OptionRow[],
  raw: unknown,
): FieldValue {
  const t = field.field_type;
  const name = field.label;
  if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '' && t !== 'checkbox')) {
    return emptyValueFor(t);
  }
  switch (t) {
    case 'text':
    case 'long_text': {
      if (typeof raw !== 'string') throw bad(`${name} must be text.`, 'value');
      const v = raw.replace(/\r\n/g, '\n');
      const cap = t === 'text' ? TEXT_MAX : LONG_TEXT_MAX;
      if (t === 'text' && v.includes('\n')) throw bad(`${name} must be a single line.`, 'value');
      if (v.length > cap) throw bad(`${name} must be ${cap.toLocaleString('en-US')} characters or fewer.`, 'value');
      return t === 'text' ? v.trim() : v;
    }
    case 'email': {
      if (typeof raw !== 'string' || !EMAIL_RE.test(raw.trim()) || raw.length > TEXT_MAX) {
        throw bad(`${name} must be an email address, for example name@company.com.`, 'value');
      }
      return raw.trim().toLowerCase();
    }
    case 'phone': {
      const v = typeof raw === 'string' ? normalizePhone(raw) : null;
      if (!v) throw bad(`${name} must be a phone number with 7 to 15 digits.`, 'value');
      return v;
    }
    case 'url': {
      const v = typeof raw === 'string' ? normalizeUrl(raw) : null;
      if (!v || v.length > TEXT_MAX * 4) throw bad(`${name} must be a web address starting with http:// or https://.`, 'value');
      return v;
    }
    case 'number':
    case 'currency':
    case 'percent': {
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.replace(/,/g, '').trim()) : NaN;
      if (!Number.isFinite(n)) throw bad(`${name} must be a number.`, 'value');
      if (Math.abs(n) >= NUMBER_ABS_MAX) throw bad(`${name} is too large.`, 'value');
      return round(n, decimalsFor(t, field.validation));
    }
    case 'date': {
      if (typeof raw !== 'string' || !isValidIsoDate(raw.trim())) throw bad(`${name} must be a date (YYYY-MM-DD).`, 'value');
      return raw.trim();
    }
    case 'checkbox': {
      if (typeof raw === 'boolean') return raw;
      if (raw === 'true') return true;
      if (raw === 'false') return false;
      throw bad(`${name} must be checked or unchecked.`, 'value');
    }
    case 'picklist': {
      if (typeof raw !== 'string' || !options.some((o) => o.id === raw)) throw bad(`Choose one of the options for ${name}.`, 'value');
      return raw;
    }
    case 'multi_picklist': {
      if (!Array.isArray(raw) || raw.some((id) => typeof id !== 'string' || !options.some((o) => o.id === id))) {
        throw bad(`Choose from the options for ${name}.`, 'value');
      }
      return [...new Set(raw as string[])];
    }
  }
}

/**
 * Checks a parsed value against the field's rules (not "required").
 * Returns a user-facing message, or null when the value complies.
 */
export function checkRules(
  field: Pick<FieldRow, 'field_type' | 'validation' | 'label'>,
  value: FieldValue,
  now: Date,
  timeZone = DEFAULT_TIME_ZONE,
): string | null {
  const t = field.field_type;
  const r = field.validation || {};
  const name = field.label;
  if (isEmptyValue(t, value)) return null;
  if ((t === 'text' || t === 'long_text') && typeof value === 'string') {
    if (r.min_length !== undefined && value.length < r.min_length) return `${name} must be at least ${r.min_length} characters.`;
    if (r.max_length !== undefined && value.length > r.max_length) return `${name} must be ${r.max_length} characters or fewer.`;
    if (r.regex && !new RegExp(r.regex).test(value)) return r.regex_message || `${name} is not in the required format.`;
  }
  if (isNumericType(t) && typeof value === 'number') {
    const fmt = (n: number) => n.toLocaleString('en-US');
    if (r.min !== undefined && value < r.min) return `${name} must be ${fmt(r.min)} or more.`;
    if (r.max !== undefined && value > r.max) return `${name} must be ${fmt(r.max)} or less.`;
    const decimals = decimalsFor(t, r);
    if (round(value, decimals) !== value) return `${name} can have at most ${decimals} decimal places.`;
  }
  if (t === 'date' && typeof value === 'string') {
    if (r.min_date && value < resolveDateBound(r.min_date, now, timeZone)) return `${name} must be on or after ${resolveDateBound(r.min_date, now, timeZone)}.`;
    if (r.max_date && value > resolveDateBound(r.max_date, now, timeZone)) return `${name} must be on or before ${resolveDateBound(r.max_date, now, timeZone)}.`;
  }
  if (t === 'multi_picklist' && Array.isArray(value)) {
    if (r.min_selected !== undefined && value.length < r.min_selected) return `Choose at least ${r.min_selected} options for ${name}.`;
    if (r.max_selected !== undefined && value.length > r.max_selected) return `Choose at most ${r.max_selected} options for ${name}.`;
  }
  return null;
}

// ---- Storage mapping --------------------------------------------------------

type ValueColumns = Pick<ValueRow, 'value_text' | 'value_number' | 'value_date' | 'value_bool' | 'value_option_ids'>;

export function valueToColumns(type: FieldType, value: FieldValue): ValueColumns {
  const cols: ValueColumns = { value_text: null, value_number: null, value_date: null, value_bool: null, value_option_ids: null };
  if (type === 'checkbox') {
    cols.value_bool = value === true;
    return cols;
  }
  if (isEmptyValue(type, value)) return cols;
  if (isTextualType(type)) cols.value_text = value as string;
  else if (isNumericType(type)) cols.value_number = value as number;
  else if (type === 'date') cols.value_date = value as string;
  else if (type === 'picklist') cols.value_option_ids = [value as string];
  else if (type === 'multi_picklist') cols.value_option_ids = [...(value as string[])];
  return cols;
}

export function columnsToValue(type: FieldType, row: ValueColumns | null): FieldValue {
  if (!row) return emptyValueFor(type);
  if (type === 'checkbox') return row.value_bool === true;
  if (isTextualType(type)) return row.value_text ?? null;
  if (isNumericType(type)) return row.value_number === null || row.value_number === undefined ? null : Number(row.value_number);
  if (type === 'date') return row.value_date ? String(row.value_date).slice(0, 10) : null;
  if (type === 'picklist') return row.value_option_ids?.[0] ?? null;
  return row.value_option_ids ? [...row.value_option_ids] : [];
}

/** Human-readable value, used by search and exports. */
export function formatValue(
  field: Pick<FieldRow, 'field_type' | 'currency_code'>,
  options: Pick<OptionRow, 'id' | 'label'>[],
  value: FieldValue,
): string {
  const t = field.field_type;
  if (t === 'checkbox') return value === true ? 'Yes' : 'No';
  if (isEmptyValue(t, value)) return '';
  const label = (id: string) => options.find((o) => o.id === id)?.label ?? '';
  if (t === 'picklist') return label(value as string);
  if (t === 'multi_picklist') return (value as string[]).map(label).filter(Boolean).join('; ');
  if (t === 'currency') return `${field.currency_code ?? ''} ${(value as number).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 6 })}`.trim();
  if (t === 'percent') return `${value}%`;
  return String(value);
}
