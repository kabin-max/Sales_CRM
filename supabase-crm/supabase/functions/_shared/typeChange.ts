/**
 * Partner custom fields — type change matrix.
 *
 * When a field has no value, any change is allowed. When it has a value, only
 * conversions that keep the meaning of the data are allowed; everything else is
 * blocked with a reason the UI shows in the preview.
 */
import type { FieldRow, FieldType, FieldValue, OptionRow } from './types.ts';
import {
  OPTION_LABEL_MAX,
  TEXT_MAX,
  decimalsFor,
  isEmptyValue,
  isNumericType,
  isPicklistType,
  isTextualType,
  normalizePhone,
  normalizeUrl,
} from './validators.ts';

export type TypeChangeResult =
  | {
      ok: true;
      value: FieldValue;
      /** For text → picklist: an option to create from the old value; the value then points at it. */
      createOptionFromValue?: string;
      /** Options to drop because the new type is not a picklist. */
      dropOptions: boolean;
      note?: string;
    }
  | { ok: false; reason: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function round(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.sign(value) * Math.round(Math.abs(value) * f) / f;
}

function toTextual(target: FieldType, text: string): TypeChangeResult {
  const dropOptions = false;
  switch (target) {
    case 'text':
      if (text.includes('\n')) return { ok: false, reason: 'The current value has line breaks, which single-line text cannot hold.' };
      if (text.length > TEXT_MAX) return { ok: false, reason: `The current value is longer than ${TEXT_MAX} characters.` };
      return { ok: true, value: text, dropOptions };
    case 'long_text':
      return { ok: true, value: text, dropOptions };
    case 'email':
      return EMAIL_RE.test(text.trim())
        ? { ok: true, value: text.trim().toLowerCase(), dropOptions }
        : { ok: false, reason: 'The current value is not an email address.' };
    case 'phone': {
      const p = normalizePhone(text);
      return p ? { ok: true, value: p, dropOptions } : { ok: false, reason: 'The current value is not a phone number.' };
    }
    case 'url': {
      const u = normalizeUrl(text);
      return u ? { ok: true, value: u, dropOptions } : { ok: false, reason: 'The current value is not a web address.' };
    }
    default:
      return { ok: false, reason: 'Unsupported conversion.' };
  }
}

/**
 * Decides whether `field` (with `value` and `options`) can change to `target`,
 * and what the value becomes.
 */
export function planTypeChange(
  field: Pick<FieldRow, 'field_type' | 'validation'>,
  options: OptionRow[],
  value: FieldValue,
  target: FieldType,
  targetRules = field.validation,
): TypeChangeResult {
  const from = field.field_type;
  const dropOptions = isPicklistType(from) && !isPicklistType(target);
  if (from === target) return { ok: true, value, dropOptions: false };

  const empty = isEmptyValue(from, value) || (from === 'checkbox' && value === false);
  if (empty) {
    const newValue: FieldValue = target === 'checkbox' ? false : target === 'multi_picklist' ? [] : null;
    return { ok: true, value: newValue, dropOptions };
  }

  if (from === 'date' || target === 'date') return { ok: false, reason: 'Dates cannot be converted to or from other types while a value is saved.' };
  if (from === 'checkbox' || target === 'checkbox') return { ok: false, reason: 'Checkboxes cannot be converted to or from other types while a value is saved.' };

  const label = (id: string) => options.find((o) => o.id === id)?.label ?? '';

  // Textual sources
  if (isTextualType(from)) {
    const text = String(value);
    if (isTextualType(target)) return toTextual(target, text);
    if (isNumericType(target)) {
      const n = Number(text.replace(/,/g, '').trim());
      if (!Number.isFinite(n)) return { ok: false, reason: 'The current value is not a number.' };
      return { ok: true, value: round(n, decimalsFor(target, targetRules)), dropOptions: false };
    }
    if (target === 'picklist' && (from === 'text' || from === 'long_text')) {
      if (text.length > OPTION_LABEL_MAX) return { ok: false, reason: `The current value is longer than ${OPTION_LABEL_MAX} characters, the limit for an option.` };
      return { ok: true, value: null, createOptionFromValue: text.trim(), dropOptions: false, note: `"${text.trim()}" becomes an option and stays selected.` };
    }
    return { ok: false, reason: `Cannot convert ${from} to ${target} while a value is saved.` };
  }

  // Numeric sources
  if (isNumericType(from)) {
    const n = value as number;
    if (isNumericType(target)) {
      const rounded = round(n, decimalsFor(target, targetRules));
      return {
        ok: true,
        value: rounded,
        dropOptions: false,
        note: rounded !== n ? `The value is rounded from ${n} to ${rounded}.` : undefined,
      };
    }
    if (target === 'text' || target === 'long_text') return { ok: true, value: String(n), dropOptions: false };
    return { ok: false, reason: `Cannot convert ${from} to ${target} while a value is saved.` };
  }

  // Picklist sources
  if (from === 'picklist') {
    const id = value as string;
    if (target === 'multi_picklist') return { ok: true, value: [id], dropOptions: false };
    if (target === 'text' || target === 'long_text') {
      return toTextual(target, label(id));
    }
    return { ok: false, reason: `Cannot convert a picklist to ${target} while a value is saved.` };
  }
  if (from === 'multi_picklist') {
    const ids = value as string[];
    if (target === 'picklist') {
      if (ids.length > 1) return { ok: false, reason: 'More than one option is selected; a single-choice picklist can hold only one.' };
      return { ok: true, value: ids[0] ?? null, dropOptions: false };
    }
    return { ok: false, reason: `Cannot convert a multi-select picklist to ${target} while a value is saved.` };
  }

  return { ok: false, reason: `Cannot convert ${from} to ${target}.` };
}
