import React from 'react';
import type { FieldType, FieldValue } from '@/lib/customFields/fieldTypes';

export interface ValueInputOption {
  id: string;
  label: string;
  is_active: boolean;
}

interface Props {
  id: string;
  type: FieldType;
  value: FieldValue;
  onChange: (value: FieldValue) => void;
  options?: ValueInputOption[];
  /** Option ids already saved; inactive ones stay selectable only if already chosen. */
  savedOptionIds?: string[];
  currencyCode?: string | null;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  autoFocus?: boolean;
  onEnter?: () => void;
  onEscape?: () => void;
}

/** One input per field type, styled with the existing crm-* classes. */
export const CustomFieldValueInput: React.FC<Props> = ({
  id,
  type,
  value,
  onChange,
  options = [],
  savedOptionIds = [],
  currencyCode,
  disabled,
  invalid,
  describedBy,
  autoFocus,
  onEnter,
  onEscape,
}) => {
  const common = {
    id,
    disabled,
    autoFocus,
    'aria-invalid': invalid || undefined,
    'aria-describedby': describedBy,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && onEnter && type !== 'long_text') {
        e.preventDefault();
        onEnter();
      }
      if (e.key === 'Escape' && onEscape) {
        e.preventDefault();
        onEscape();
      }
    },
  };
  const choosable = (o: ValueInputOption) => o.is_active || savedOptionIds.includes(o.id);
  const str = typeof value === 'string' ? value : value === null || value === undefined ? '' : String(value);

  switch (type) {
    case 'long_text':
      return <textarea {...common} className="crm-input h-auto min-h-[88px] py-2" value={str} onChange={(e) => onChange(e.target.value)} />;
    case 'number':
    case 'currency':
    case 'percent':
      return (
        <div className="relative">
          {type === 'currency' && (
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-500">
              {currencyCode ?? 'NPR'}
            </span>
          )}
          <input
            {...common}
            type="text"
            inputMode="decimal"
            className={`crm-input ${type === 'currency' ? 'pl-12' : ''} ${type === 'percent' ? 'pr-8' : ''}`}
            value={str}
            onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
          />
          {type === 'percent' && (
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">%</span>
          )}
        </div>
      );
    case 'date':
      return <input {...common} type="date" className="crm-input" value={str} onChange={(e) => onChange(e.target.value || null)} />;
    case 'checkbox':
      return (
        <label className="inline-flex items-center gap-2 text-sm text-slate-700">
          <input
            {...common}
            type="checkbox"
            className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            checked={value === true}
            onChange={(e) => onChange(e.target.checked)}
          />
          {value === true ? 'Yes' : 'No'}
        </label>
      );
    case 'picklist':
      return (
        <select {...common} className="crm-select" value={str} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">—</option>
          {options.filter(choosable).map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
              {o.is_active ? '' : ' (inactive)'}
            </option>
          ))}
        </select>
      );
    case 'multi_picklist': {
      const selected = Array.isArray(value) ? value : [];
      return (
        <fieldset id={id} aria-describedby={describedBy} className="flex flex-wrap gap-1.5" disabled={disabled}>
          {options.filter(choosable).map((o) => {
            const on = selected.includes(o.id);
            return (
              <label
                key={o.id}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors ${
                  on ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                }`}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={on}
                  onChange={() => onChange(on ? selected.filter((x) => x !== o.id) : [...selected, o.id])}
                />
                {o.label}
                {!o.is_active && <span className="text-slate-400">(inactive)</span>}
              </label>
            );
          })}
        </fieldset>
      );
    }
    case 'email':
      return <input {...common} type="email" className="crm-input" value={str} onChange={(e) => onChange(e.target.value)} />;
    case 'phone':
      return <input {...common} type="tel" className="crm-input" value={str} onChange={(e) => onChange(e.target.value)} />;
    case 'url':
      return <input {...common} type="url" className="crm-input" placeholder="https://" value={str} onChange={(e) => onChange(e.target.value)} />;
    default:
      return <input {...common} type="text" className="crm-input" value={str} onChange={(e) => onChange(e.target.value)} />;
  }
};
