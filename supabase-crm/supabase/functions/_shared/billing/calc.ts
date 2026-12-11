/**
 * Partner billing — amount calculation, copied from Digo CMS and adapted.
 *
 * Source (read-only): Digo-CMS/src/pages/BillingManagement.jsx 275-306
 * (`calculateTotal` and `handleBillingChange`):
 *
 *   sub      = qty * unit_price
 *   discount = percentage ? sub * rate / 100 : rate        (applied BEFORE VAT)
 *   vat      = (sub - discount) * 0.13
 *   total    = sub + vat - discount
 *
 * Adaptation: the CMS stores unrounded floats (vat_amount as a 2-dp string) and
 * shows every amount with `.toFixed(2)`. Here each amount is computed exactly as
 * the CMS does and then stored as the CMS displays it, `Number(x.toFixed(2))`,
 * so a CRM bill shows the same figures as the CMS for the same inputs.
 */
import { VAT_RATE, type DiscountType } from './types.ts';

export interface AmountInput {
  quantity: number;
  unit_price: number;
  discount_type: DiscountType;
  discount_rate: number;
}

export interface Amounts {
  subtotal: number;
  discount: number;
  vat_amount: number;
  total: number;
}

/** The CMS's display rounding. */
export const toCents = (n: number): number => Number(n.toFixed(2));

export function computeBillAmounts(input: AmountInput): Amounts {
  const qty = Number(input.quantity) || 0;
  const price = Number(input.unit_price) || 0;
  const sub = qty * price;
  const rate = Number(input.discount_rate) || 0;
  const discount = input.discount_type === 'percentage' ? sub * (rate / 100) : rate;
  const vat = (sub - discount) * VAT_RATE;
  const total = sub + vat - discount;
  return { subtotal: toCents(sub), discount: toCents(discount), vat_amount: toCents(vat), total: toCents(total) };
}

/** Same check the database enforces (crm_billing.partner_bills amounts_consistent). */
export function amountsAreConsistent(a: Amounts): boolean {
  return (
    Math.abs(a.vat_amount - (a.subtotal - a.discount) * VAT_RATE) <= 0.011 &&
    Math.abs(a.total - (a.subtotal - a.discount + a.vat_amount)) <= 0.021
  );
}
