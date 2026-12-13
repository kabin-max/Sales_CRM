/**
 * Partner bill PDF: a pdf-lib port of the Digo CMS invoice template
 * (Digo-CMS/src/pages/BillingManagement.jsx 341-483, rendered there with html2pdf).
 *
 * Same sections, wording and colours as the CMS: "INVOICE", Date, Due Date,
 * company block, BILL TO, one line item (description + "Billing Type"), Qty,
 * Unit Price, Amount, Subtotal, Discount (rate% for percentage), VAT Amount,
 * Total Due, "Thank you for your business!", Payment Status.
 *
 * Adapted for CRM bills:
 *  - a "Bill No." line (the CMS has no bill numbers);
 *  - "Date" is the stored bill date when given (the CMS prints the day the PDF is made);
 *  - long descriptions wrap instead of being cut off;
 *  - USD bills (from the AWS Invoice Cleaner) are labelled USD instead of Rs.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import type { CmsPartnerBill, CmsPartnerProfile } from '@/types/cms';

type BillFields = Pick<
  CmsPartnerBill,
  | 'service_description'
  | 'billing_type'
  | 'quantity'
  | 'unit_price'
  | 'subtotal'
  | 'discount'
  | 'discount_type'
  | 'discount_rate'
  | 'vat_amount'
  | 'total'
  | 'payment_status'
> & { billing_due_date?: string | null };

export interface InvoicePdfExtras {
  bill_number?: string | null;
  /** YYYY-MM-DD; defaults to today, as in the CMS. */
  bill_date?: string | null;
  currency?: 'NPR' | 'USD';
}

/** Standard PDF fonts only cover WinAnsi; anything else becomes "?" instead of failing. */
function encodable(font: PDFFont, s: string): string {
  let out = '';
  for (const ch of s) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      out += '?';
    }
  }
  return out;
}

function wrap(font: PDFFont, text: string, size: number, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  const push = (l: string) => lines.push(l);
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      line = candidate;
      continue;
    }
    if (line) push(line);
    // A single word longer than the column is split by characters.
    let rest = word;
    while (font.widthOfTextAtSize(rest, size) > maxWidth) {
      let cut = rest.length - 1;
      while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > maxWidth) cut--;
      push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    line = rest;
  }
  if (line) push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 1 && font.widthOfTextAtSize(`${last}...`, size) > maxWidth) last = last.slice(0, -1);
    kept[maxLines - 1] = `${last}...`;
    return kept;
  }
  return lines.length ? lines : [''];
}

const num = (v: unknown, fallback = 0) => {
  const x = typeof v === 'string' ? parseFloat(v) : Number(v);
  return Number.isFinite(x) ? x : fallback;
};

export async function generatePartnerInvoicePdf(
  partner: Pick<CmsPartnerProfile, 'company_name' | 'email'>,
  bill: BillFields,
  extras: InvoicePdfExtras = {},
): Promise<{ blob: Blob; bytes: Uint8Array }> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]); // A4 portrait
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const cur = extras.currency === 'USD' ? 'USD' : 'Rs.';
  const money = (v: number) => `${cur} ${v.toFixed(2)}`;

  // CMS template colours: title #60B3E0, accent #E54D35, muted #64748b, text #333, rules #cbd5e1.
  const sky = rgb(0x60 / 255, 0xb3 / 255, 0xe0 / 255);
  const coral = rgb(0xe5 / 255, 0x4d / 255, 0x35 / 255);
  const ink = rgb(0x33 / 255, 0x33 / 255, 0x33 / 255);
  const muted = rgb(0x64 / 255, 0x74 / 255, 0x8b / 255);
  const lineGray = rgb(0xcb / 255, 0xd5 / 255, 0xe1 / 255);
  const bgLight = rgb(0xf8 / 255, 0xfa / 255, 0xfc / 255);
  const green = rgb(0x10 / 255, 0xb9 / 255, 0x81 / 255);

  const left = 48;
  const right = 547;
  const rightText = (text: string, x: number, y: number, size: number, font: PDFFont, color = ink) => {
    const t = encodable(font, text);
    page.drawText(t, { x: x - font.widthOfTextAtSize(t, size), y, size, font, color });
  };
  const draw = (text: string, x: number, y: number, size: number, font: PDFFont, color = ink) =>
    page.drawText(encodable(font, text), { x, y, size, font, color });

  let y = 785;

  // Header, left block (drawn first, matching the CMS reading order)
  const headerTop = y;
  draw('INVOICE', left, y, 28, fontBold, sky);
  y -= 28;
  if (extras.bill_number) {
    draw(`Bill No.: ${extras.bill_number}`, left, y, 10, fontBold, ink);
    y -= 14;
  }
  draw(`Date: ${extras.bill_date || new Date().toLocaleDateString()}`, left, y, 10, fontRegular, muted);
  draw(`Due Date: ${bill.billing_due_date || 'N/A'}`, left, y - 14, 10, fontRegular, muted);
  // Header, company block (right-aligned, as in the CMS)
  rightText('Digo Solution Pvt. Ltd.', right, headerTop + 6, 13, fontBold, ink);
  rightText('New Baneshwor, Kathmandu', right, headerTop - 10, 9.5, fontRegular, muted);
  rightText('contact@digosolution.com', right, headerTop - 23, 9.5, fontRegular, muted);

  y -= 28;
  page.drawLine({ start: { x: left, y }, end: { x: right, y }, thickness: 1.5, color: coral });

  // Bill To
  y -= 28;
  draw('BILL TO:', left, y, 9, fontBold, muted);
  y -= 16;
  draw(partner.company_name || 'N/A', left, y, 13, fontBold, coral);
  y -= 15;
  draw(partner.email || 'N/A', left, y, 10, fontRegular, ink);

  // Table header
  y -= 36;
  page.drawRectangle({ x: left, y: y - 6, width: right - left, height: 24, color: bgLight });
  page.drawLine({ start: { x: left, y: y - 6 }, end: { x: right, y: y - 6 }, thickness: 0.75, color: lineGray });
  draw('Description', left + 8, y + 2, 9.5, fontBold, muted);
  draw('Qty', 318, y + 2, 9.5, fontBold, muted);
  rightText('Unit Price', 462, y + 2, 9.5, fontBold, muted);
  rightText('Amount', right - 8, y + 2, 9.5, fontBold, muted);

  // Line item
  y -= 26;
  const qty = num(bill.quantity, 1) || 1;
  const unitPrice = num(bill.unit_price);
  const descLines = wrap(fontBold, encodable(fontBold, bill.service_description || 'Services Rendered'), 10.5, 250, 4);
  // Drawn in the CMS reading order: description, billing type, qty, unit price, amount.
  const rowTop = y;
  for (const [i, line] of descLines.entries()) draw(line, left + 8, y - i * 13, 10.5, fontBold, ink);
  y -= (descLines.length - 1) * 13 + 13;
  draw(`Billing Type: ${bill.billing_type || 'N/A'}`, left + 8, y, 8.5, fontRegular, muted);
  draw(String(qty), 322, rowTop, 10, fontRegular, ink);
  rightText(money(unitPrice), 462, rowTop, 10, fontRegular, ink);
  rightText(money(qty * unitPrice), right - 8, rowTop, 10, fontRegular, ink);

  y -= 14;
  page.drawLine({ start: { x: left, y }, end: { x: right, y }, thickness: 0.75, color: lineGray });

  // Totals (300pt wide box on the right, as in the CMS)
  const totalsLeft = right - 300 + 60;
  y -= 26;
  draw('Subtotal', totalsLeft, y, 10, fontRegular, ink);
  rightText(money(num(bill.subtotal)), right, y, 10, fontRegular, ink);

  y -= 18;
  const discLabel = bill.discount_type === 'percentage' ? `Discount (${bill.discount_rate || 0}%)` : 'Discount';
  draw(discLabel, totalsLeft, y, 10, fontRegular, ink);
  rightText(`-${money(num(bill.discount))}`, right, y, 10, fontRegular, green);

  y -= 18;
  draw('VAT Amount', totalsLeft, y, 10, fontRegular, ink);
  rightText(money(num(bill.vat_amount)), right, y, 10, fontRegular, ink);

  y -= 12;
  page.drawLine({ start: { x: totalsLeft, y }, end: { x: right, y }, thickness: 1.5, color: lineGray });

  y -= 20;
  draw('Total Due', totalsLeft, y, 14, fontBold, coral);
  rightText(money(num(bill.total)), right, y, 14, fontBold, coral);

  // Footer
  const thanks = 'Thank you for your business!';
  draw(thanks, (595.28 - fontRegular.widthOfTextAtSize(thanks, 9)) / 2, 95, 9, fontRegular, muted);
  const status = `Payment Status: ${(bill.payment_status || 'pending').toUpperCase()}`;
  draw(status, (595.28 - fontBold.widthOfTextAtSize(status, 9)) / 2, 80, 9, fontBold, muted);

  const bytes = await doc.save();
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  return { blob, bytes };
}
