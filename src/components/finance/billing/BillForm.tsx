import React, { useMemo, useState } from 'react';
import { Warning } from '@phosphor-icons/react';
import { computeBillAmounts } from '../../../../supabase-crm/supabase/functions/_shared/billing/calc.ts';
import type { BillFormInput, PaymentStatus } from '@/lib/partnerBilling/client';
import { money } from '@/lib/partnerBilling/view';
import { FormAlert } from '@/components/common/FormAlert';

/** Form state keeps numbers as typed text so partial input ("1.", "") is not lost. */
export interface BillFormValues {
  service_description: string;
  billing_type: 'monthly' | 'annual' | 'one_time';
  payment_status: PaymentStatus;
  quantity: string;
  unit_price: string;
  discount_type: 'percentage' | 'flat';
  discount_rate: string;
  billing_start_date: string;
  billing_due_date: string;
  notes: string;
}

/** Same defaults as the Digo CMS bill form. */
export const EMPTY_BILL_VALUES: BillFormValues = {
  service_description: '',
  billing_type: 'monthly',
  payment_status: 'pending',
  quantity: '1',
  unit_price: '0',
  discount_type: 'percentage',
  discount_rate: '0',
  billing_start_date: '',
  billing_due_date: '',
  notes: '',
};

export function toBillInput(v: BillFormValues): BillFormInput {
  return {
    service_description: v.service_description,
    billing_type: v.billing_type,
    quantity: Number(v.quantity),
    unit_price: Number(v.unit_price),
    discount_type: v.discount_type,
    discount_rate: v.discount_rate.trim() === '' ? 0 : Number(v.discount_rate),
    billing_start_date: v.billing_start_date,
    billing_due_date: v.billing_due_date,
    notes: v.notes,
  };
}

/** Fields that show their own message next to the input. */
const INLINE_ERROR_FIELDS = [
  'service_description',
  'payment_status',
  'quantity',
  'unit_price',
  'discount_rate',
  'billing_start_date',
  'billing_due_date',
  'notes',
];

function errorSummary(fieldErrors: Record<string, string>): string | null {
  const keys = Object.keys(fieldErrors);
  if (!keys.length) return null;
  const other = keys.filter((k) => !INLINE_ERROR_FIELDS.includes(k)).map((k) => fieldErrors[k]);
  return ['Not saved.', other.length < keys.length ? 'Check the highlighted fields.' : '', ...other].filter(Boolean).join(' ');
}

interface BillFormProps {
  mode: 'create' | 'edit';
  billNumber?: string | null;
  initial: BillFormValues;
  currency: 'NPR' | 'USD';
  /** Create only: finance team leads and admins may create a bill that is not pending. */
  canSetStatus: boolean;
  /** AWS invoice bills: amounts come from the AWS invoice and cannot change. */
  amountsLocked?: boolean;
  saving: boolean;
  fieldErrors: Record<string, string>;
  duplicateOf: string | null;
  onSubmit: (values: BillFormValues, confirmDuplicate: boolean) => void;
  onCancel?: () => void;
}

export const BillForm: React.FC<BillFormProps> = ({
  mode,
  billNumber,
  initial,
  currency,
  canSetStatus,
  amountsLocked = false,
  saving,
  fieldErrors,
  duplicateOf,
  onSubmit,
  onCancel,
}) => {
  const [values, setValues] = useState<BillFormValues>(initial);
  const set = <K extends keyof BillFormValues>(key: K, value: BillFormValues[K]) => setValues((prev) => ({ ...prev, [key]: value }));
  const amounts = useMemo(() => computeBillAmounts(toBillInput(values)), [values]);
  const unit = currency === 'USD' ? 'USD' : 'Rs.';

  const err = (key: string) =>
    fieldErrors[key] ? (
      <p id={`bill-${key}-error`} className="mt-1 text-[11px] text-rose-600">
        {fieldErrors[key]}
      </p>
    ) : null;
  const aria = (key: string) =>
    fieldErrors[key] ? { 'aria-invalid': true, 'aria-describedby': `bill-${key}-error` } : {};

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit(values, false);
  };

  return (
    <form onSubmit={submit} noValidate className="mx-auto max-w-2xl rounded-xl border border-slate-200 bg-slate-50/70 p-5 space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="text-sm font-semibold text-slate-900">{mode === 'edit' ? 'Edit bill' : 'New bill'}</h4>
        <span className="font-mono text-[11px] text-slate-500">
          {billNumber ?? 'Bill number is assigned when you create the bill'}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          <label className="crm-label" htmlFor="bill-desc">Service description *</label>
          <input
            id="bill-desc"
            type="text"
            maxLength={500}
            value={values.service_description}
            onChange={(e) => set('service_description', e.target.value)}
            className="crm-input w-full"
            {...aria('service_description')}
          />
          {err('service_description')}
        </div>

        <div>
          <label className="crm-label" htmlFor="bill-type">Billing type</label>
          <select
            id="bill-type"
            value={values.billing_type}
            disabled={amountsLocked}
            onChange={(e) => set('billing_type', e.target.value as BillFormValues['billing_type'])}
            className="crm-select w-full"
          >
            <option value="monthly">Monthly</option>
            <option value="annual">Annual</option>
            <option value="one_time">One time</option>
          </select>
        </div>

        <div>
          <label className="crm-label" htmlFor="bill-status">Payment status</label>
          {mode === 'create' && canSetStatus ? (
            <select
              id="bill-status"
              value={values.payment_status}
              onChange={(e) => set('payment_status', e.target.value as PaymentStatus)}
              className="crm-select w-full"
              {...aria('payment_status')}
            >
              <option value="pending">Pending</option>
              <option value="paid">Paid</option>
              <option value="overdue">Overdue</option>
            </select>
          ) : (
            <p id="bill-status" className="flex h-9 items-center text-xs text-slate-600">
              {mode === 'create' ? 'Pending' : 'Change the status from the bill list'}
            </p>
          )}
          {err('payment_status')}
        </div>

        <div>
          <label className="crm-label" htmlFor="bill-qty">Quantity</label>
          <input
            id="bill-qty"
            type="number"
            min={1}
            step={1}
            disabled={amountsLocked}
            value={values.quantity}
            onChange={(e) => set('quantity', e.target.value)}
            className="crm-input w-full"
            {...aria('quantity')}
          />
          {err('quantity')}
        </div>

        <div>
          <label className="crm-label" htmlFor="bill-price">Unit price ({unit})</label>
          <input
            id="bill-price"
            type="number"
            min={0}
            step={0.01}
            disabled={amountsLocked}
            value={values.unit_price}
            onChange={(e) => set('unit_price', e.target.value)}
            className="crm-input w-full"
            {...aria('unit_price')}
          />
          {err('unit_price')}
        </div>

        <div>
          <label className="crm-label" htmlFor="bill-disc-type">Discount type</label>
          <select
            id="bill-disc-type"
            value={values.discount_type}
            disabled={amountsLocked}
            onChange={(e) => set('discount_type', e.target.value as BillFormValues['discount_type'])}
            className="crm-select w-full"
          >
            <option value="flat">Flat amount ({unit})</option>
            <option value="percentage">Percentage (%)</option>
          </select>
        </div>

        <div>
          <label className="crm-label" htmlFor="bill-disc-rate">
            {values.discount_type === 'percentage' ? 'Discount (%)' : `Discount (${unit})`}
          </label>
          <input
            id="bill-disc-rate"
            type="number"
            min={0}
            max={values.discount_type === 'percentage' ? 100 : undefined}
            step={0.01}
            disabled={amountsLocked}
            value={values.discount_rate}
            onChange={(e) => set('discount_rate', e.target.value)}
            className="crm-input w-full"
            {...aria('discount_rate')}
          />
          {err('discount_rate')}
        </div>

        <div className="sm:col-span-2 rounded-lg border border-slate-200 bg-white p-3.5 space-y-1 text-xs" aria-live="polite">
          <div className="flex justify-between text-slate-600">
            <span>Subtotal</span>
            <span className="font-mono tabular-nums" data-testid="bill-subtotal">{money(amounts.subtotal, currency)}</span>
          </div>
          <div className="flex justify-between text-emerald-700">
            <span>Discount{values.discount_type === 'percentage' ? ` (${Number(values.discount_rate) || 0}%)` : ''}</span>
            <span className="font-mono tabular-nums">-{money(amounts.discount, currency)}</span>
          </div>
          <div className="flex justify-between text-slate-600">
            <span>VAT (13%)</span>
            <span className="font-mono tabular-nums">+{money(amounts.vat_amount, currency)}</span>
          </div>
          <div className="flex justify-between border-t border-slate-100 pt-2 text-sm font-bold text-slate-900">
            <span>Total due</span>
            <span className="font-mono tabular-nums text-blue-700" data-testid="bill-total">{money(amounts.total, currency)}</span>
          </div>
          {amountsLocked && (
            <p className="pt-1 text-[11px] text-slate-500">Amounts come from the AWS invoice and cannot be changed here.</p>
          )}
        </div>

        <div>
          <label className="crm-label" htmlFor="bill-start">Start date</label>
          <input
            id="bill-start"
            type="date"
            value={values.billing_start_date}
            onChange={(e) => set('billing_start_date', e.target.value)}
            className="crm-input w-full"
            {...aria('billing_start_date')}
          />
          {err('billing_start_date')}
        </div>

        <div>
          <label className="crm-label" htmlFor="bill-due">Due date</label>
          <input
            id="bill-due"
            type="date"
            value={values.billing_due_date}
            onChange={(e) => set('billing_due_date', e.target.value)}
            className="crm-input w-full"
            {...aria('billing_due_date')}
          />
          {err('billing_due_date')}
        </div>

        <div className="sm:col-span-2">
          <label className="crm-label" htmlFor="bill-notes">Notes (optional)</label>
          <textarea
            id="bill-notes"
            rows={2}
            maxLength={2000}
            value={values.notes}
            onChange={(e) => set('notes', e.target.value)}
            className="crm-textarea"
            {...aria('notes')}
          />
          {err('notes')}
        </div>
      </div>

      {/* Beside the buttons, so the result of a save is visible without scrolling. */}
      {duplicateOf && (
        <div role="alert" className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 sm:flex-row sm:items-center sm:justify-between">
          <span className="flex items-start gap-2">
            <Warning weight="fill" size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              This looks like bill <strong className="font-mono">{duplicateOf}</strong>, which already exists for this partner.
            </span>
          </span>
          <button type="button" disabled={saving} onClick={() => onSubmit(values, true)} className="crm-btn-secondary h-8 shrink-0">
            Create anyway
          </button>
        </div>
      )}

      <FormAlert message={errorSummary(fieldErrors)} />

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <p className="text-[11px] text-slate-500">Saved in the CRM only. The partner is not emailed.</p>
        <div className="flex gap-2">
          {onCancel && (
            <button type="button" onClick={onCancel} className="crm-btn-secondary">
              Cancel
            </button>
          )}
          <button type="submit" disabled={saving} className="crm-btn-primary">
            {saving ? 'Saving...' : mode === 'edit' ? 'Save changes' : 'Create bill'}
          </button>
        </div>
      </div>
    </form>
  );
};
