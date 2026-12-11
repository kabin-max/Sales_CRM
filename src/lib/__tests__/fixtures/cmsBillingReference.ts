// @ts-nocheck -- verbatim JavaScript from Digo CMS, kept as-is.
/**
 * REFERENCE ONLY, for parity tests. Not used by the app.
 *
 * Verbatim copies from Digo-CMS/src/pages/BillingManagement.jsx (read-only source):
 *  - calculateTotal / handleBillingChange: lines 275-306
 *  - invoice HTML template inside handleGenerateInvoice: lines 348-439
 *
 * Only the wrappers are new: handleBillingChange is turned into a pure function
 * that replays form edits, and the template is wrapped in a function that takes
 * the values the CMS reads from its React state (`bill`, `selectedPartner`) and
 * the date string it would print.
 */

// ---- BillingManagement.jsx 275-288 (verbatim) ----
const calculateTotal = (form) => {
  const qty = parseFloat(form.quantity) || 0;
  const price = parseFloat(form.unit_price) || 0;
  const sub = qty * price;
  let discAmount = 0;
  const rate = parseFloat(form.discount_rate) || 0;
  if (form.discount_type === 'percentage') {
    discAmount = sub * (rate / 100);
  } else {
    discAmount = rate;
  }
  const vat = (sub - discAmount) * 0.13;
  return sub + vat - discAmount;
};

// ---- BillingManagement.jsx 290-306, body of the setBillingForm updater (verbatim) ----
function applyBillingChange(prev, name, value) {
  const updated = { ...prev, [name]: value };
  if (['quantity', 'unit_price'].includes(name)) {
    updated.subtotal = (parseFloat(updated.quantity) || 0) * (parseFloat(updated.unit_price) || 0);
  }
  if (['quantity', 'unit_price', 'discount_rate', 'discount_type'].includes(name)) {
    const sub = (parseFloat(updated.quantity) || 0) * (parseFloat(updated.unit_price) || 0);
    const rate = parseFloat(updated.discount_rate) || 0;
    updated.discount = updated.discount_type === 'percentage' ? sub * (rate / 100) : rate;
    updated.vat_amount = ((sub - updated.discount) * 0.13).toFixed(2);
    updated.total = calculateTotal(updated);
  }
  return updated;
}

/** CMS initial form (BillingManagement.jsx 27-44). */
export const CMS_EMPTY_FORM = {
  id: null,
  billing_type: 'monthly',
  service_description: '',
  quantity: 1,
  unit_price: 0,
  subtotal: 0,
  vat_amount: 0,
  discount: 0,
  discount_type: 'percentage',
  discount_rate: 0,
  total: 0,
  billing_frequency: 'monthly',
  billing_start_date: '',
  billing_due_date: '',
  payment_status: 'pending',
  notes: '',
};

/**
 * What the CMS saves for a bill typed into its form in the usual order
 * (discount type, discount rate, quantity, unit price), as each input fires onChange.
 */
export function cmsSavedBill(input: { quantity: number; unit_price: number; discount_type: string; discount_rate: number }) {
  let form = { ...CMS_EMPTY_FORM };
  form = applyBillingChange(form, 'discount_type', input.discount_type);
  form = applyBillingChange(form, 'discount_rate', String(input.discount_rate));
  form = applyBillingChange(form, 'quantity', String(input.quantity));
  form = applyBillingChange(form, 'unit_price', String(input.unit_price));
  return form;
}

/** The figures the CMS shows on screen and on the invoice: parseFloat(x || 0).toFixed(2). */
export function cmsDisplayedAmounts(bill) {
  return {
    subtotal: parseFloat(bill.subtotal || 0).toFixed(2),
    discount: parseFloat(bill.discount || 0).toFixed(2),
    vat_amount: parseFloat(bill.vat_amount || 0).toFixed(2),
    total: parseFloat(bill.total || 0).toFixed(2),
  };
}

export { calculateTotal };

// ---- BillingManagement.jsx 348-439: invoice HTML template (verbatim body) ----
export function cmsInvoiceHtml(bill, selectedPartner, todayString) {
  return `
      <!DOCTYPE html>
      <html>
      <head>
        <title>Invoice</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 40px; color: #333; max-width: 800px; margin: 0 auto; }
          .header { display: flex; justify-content: space-between; border-bottom: 2px solid #E54D35; padding-bottom: 20px; margin-bottom: 30px; }
          .title { color: #60B3E0; font-size: 36px; margin: 0; }
          .info { display: flex; justify-content: space-between; margin-bottom: 40px; }
          .bill-to h3 { color: #E54D35; margin-bottom: 5px; }
          table { border-collapse: collapse; margin-bottom: 30px; width: 100%; }
          th { background: #f8fafc; padding: 12px; text-align: left; border-bottom: 1px solid #cbd5e1; color: #64748b; }
          td { padding: 12px; border-bottom: 1px solid #cbd5e1; }
          .totals { width: 300px; margin-left: auto; }
          .totals-row { display: flex; justify-content: space-between; padding: 8px 0; }
          .grand-total { font-size: 20px; font-weight: bold; color: #E54D35; border-top: 2px solid #cbd5e1; padding-top: 12px; margin-top: 4px; }
          .footer { text-align: center; margin-top: 60px; color: #64748b; font-size: 12px; }
        </style>
      </head>
      <body>
        <div class="header">
          <div>
            <h1 class="title">INVOICE</h1>
            <p style="margin: 5px 0 0 0; color: #64748b;">Date: ${todayString}</p>
            <p style="margin: 5px 0 0 0; color: #64748b;">Due Date: ${bill.billing_due_date || 'N/A'}</p>
          </div>
          <div style="text-align: right">
            <h2 style="margin: 0; color: #333;">Digo Solution Pvt. Ltd.</h2>
            <p style="margin: 5px 0 0 0; color: #64748b;">New Baneshwor, Kathmandu</p>
            <p style="margin: 5px 0 0 0; color: #64748b;">contact@digosolution.com</p>
          </div>
        </div>

        <div class="info">
          <div class="bill-to">
            <p style="margin: 0; color: #64748b; text-transform: uppercase; font-size: 12px; font-weight: bold;">Bill To:</p>
            <h3>${selectedPartner.company_name || 'N/A'}</h3>
            <p style="margin: 0;">${selectedPartner.email || 'N/A'}</p>
          </div>
        </div>

        <table>
          <thead>
            <tr>
              <th>Description</th>
              <th style="text-align: center;">Qty</th>
              <th style="text-align: right;">Unit Price</th>
              <th style="text-align: right;">Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <strong>${bill.service_description || 'Services Rendered'}</strong><br/>
                <span style="font-size: 12px; color: #64748b;">Billing Type: ${bill.billing_type || 'N/A'}</span>
              </td>
              <td style="text-align: center;">${bill.quantity || 1}</td>
              <td style="text-align: right;">Rs. ${parseFloat(bill.unit_price || 0).toFixed(2)}</td>
              <td style="text-align: right;">Rs. ${(parseFloat(bill.quantity || 1) * parseFloat(bill.unit_price || 0)).toFixed(2)}</td>
            </tr>
          </tbody>
        </table>

        <div class="totals">
          <div class="totals-row">
            <span>Subtotal</span>
            <span>Rs. ${parseFloat(bill.subtotal || 0).toFixed(2)}</span>
          </div>
          <div class="totals-row">
            <span>Discount ${bill.discount_type === 'percentage' ? '(' + (bill.discount_rate || 0) + '%)' : ''}</span>
            <span style="color: #10b981;">-Rs. ${parseFloat(bill.discount || 0).toFixed(2)}</span>
          </div>
          <div class="totals-row">
            <span>VAT Amount</span>
            <span>Rs. ${parseFloat(bill.vat_amount || 0).toFixed(2)}</span>
          </div>
          <div class="totals-row grand-total">
            <span>Total Due</span>
            <span>Rs. ${parseFloat(bill.total || 0).toFixed(2)}</span>
          </div>
        </div>

        <div class="footer">
          <p>Thank you for your business!</p>
          <p>Payment Status: <strong>${(bill.payment_status || 'pending').toUpperCase()}</strong></p>
        </div>
      </body>
      </html>
      `;
}
