import {
  CalendarBlank,
  CheckSquare,
  CurrencyCircleDollar,
  EnvelopeSimple,
  Hash,
  LinkSimple,
  ListBullets,
  ListChecks,
  Percent,
  Phone,
  TextAa,
  TextAlignLeft,
  type Icon,
} from '@phosphor-icons/react';
import type { FieldType, FieldValue, FieldView } from '../../../supabase-crm/supabase/functions/_shared/types.ts';
import { FIELD_TYPES } from '../../../supabase-crm/supabase/functions/_shared/types.ts';
import { formatValue, isEmptyValue, suggestApiKey } from '../../../supabase-crm/supabase/functions/_shared/validators.ts';

export { FIELD_TYPES, isEmptyValue, suggestApiKey };
export type { FieldType, FieldValue, FieldView };

export const FIELD_TYPE_META: Record<FieldType, { label: string; hint: string; icon: Icon }> = {
  text: { label: 'Text', hint: 'One line, up to 255 characters', icon: TextAa },
  long_text: { label: 'Long text', hint: 'Several lines, up to 32,000 characters', icon: TextAlignLeft },
  number: { label: 'Number', hint: 'Whole or decimal number', icon: Hash },
  currency: { label: 'Currency', hint: 'Amount in NPR or USD', icon: CurrencyCircleDollar },
  percent: { label: 'Percent', hint: 'For example 12.5%', icon: Percent },
  date: { label: 'Date', hint: 'A calendar date', icon: CalendarBlank },
  checkbox: { label: 'Checkbox', hint: 'Yes or no', icon: CheckSquare },
  picklist: { label: 'Picklist', hint: 'Choose one option', icon: ListBullets },
  multi_picklist: { label: 'Multi-select', hint: 'Choose several options', icon: ListChecks },
  email: { label: 'Email', hint: 'An email address', icon: EnvelopeSimple },
  phone: { label: 'Phone', hint: 'A phone number', icon: Phone },
  url: { label: 'Web address', hint: 'Starts with http:// or https://', icon: LinkSimple },
};

/** Display string for a field's value ("—" when empty). */
export function displayValue(field: Pick<FieldView, 'field_type' | 'currency_code' | 'options'>, value: FieldValue): string {
  const text = formatValue(field, field.options, value);
  return text === '' ? '—' : text;
}
