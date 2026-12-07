import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { CmsPartnerBill, CmsPartnerProfile } from '@/types/cms';

export async function generatePartnerInvoicePdf(
  partner: Pick<CmsPartnerProfile, 'company_name' | 'email'>,
  bill: Pick<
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
    | 'billing_due_date'
    | 'payment_status'
  >
): Promise<{ blob: Blob; bytes: Uint8Array }> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]); // A4 portrait
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const navy = rgb(0.09, 0.27, 0.43);
  const sky = rgb(0.18, 0.61, 0.84);
  const coral = rgb(0.9, 0.3, 0.21);
  const slate900 = rgb(0.06, 0.09, 0.16);
  const slate500 = rgb(0.39, 0.45, 0.55);
  const lineGray = rgb(0.8, 0.84, 0.88);
  const bgLight = rgb(0.97, 0.98, 0.99);

  const left = 48;
  const right = 547;
  let y = 785;

  // Header
  page.drawText('INVOICE', { x: left, y, size: 28, font: fontBold, color: sky });
  page.drawText('Digo Solution Pvt. Ltd.', {
    x: 375,
    y: y + 6,
    size: 13,
    font: fontBold,
    color: navy,
  });
  page.drawText('New Baneshwor, Kathmandu', {
    x: 375,
    y: y - 10,
    size: 9.5,
    font: fontRegular,
    color: slate500,
  });
  page.drawText('contact@digosolution.com', {
    x: 375,
    y: y - 23,
    size: 9.5,
    font: fontRegular,
    color: slate500,
  });

  y -= 28;
  page.drawText(`Date: ${new Date().toLocaleDateString()}`, {
    x: left,
    y,
    size: 10,
    font: fontRegular,
    color: slate500,
  });
  page.drawText(`Due Date: ${bill.billing_due_date || 'N/A'}`, {
    x: left,
    y: y - 14,
    size: 10,
    font: fontRegular,
    color: slate500,
  });

  y -= 28;
  page.drawLine({
    start: { x: left, y },
    end: { x: right, y },
    thickness: 1.5,
    color: coral,
  });

  // Bill To
  y -= 28;
  page.drawText('BILL TO:', { x: left, y, size: 9, font: fontBold, color: slate500 });
  y -= 16;
  page.drawText(partner.company_name || 'N/A', {
    x: left,
    y,
    size: 13,
    font: fontBold,
    color: coral,
  });
  y -= 15;
  page.drawText(partner.email || 'N/A', {
    x: left,
    y,
    size: 10,
    font: fontRegular,
    color: slate900,
  });

  // Table Header
  y -= 36;
  page.drawRectangle({
    x: left,
    y: y - 6,
    width: right - left,
    height: 24,
    color: bgLight,
  });
  page.drawText('Description', { x: left + 8, y: y + 2, size: 9.5, font: fontBold, color: slate500 });
  page.drawText('Qty', { x: 325, y: y + 2, size: 9.5, font: fontBold, color: slate500 });
  page.drawText('Unit Price', { x: 380, y: y + 2, size: 9.5, font: fontBold, color: slate500 });
  page.drawText('Amount', { x: 472, y: y + 2, size: 9.5, font: fontBold, color: slate500 });

  // Line Item Row
  y -= 26;
  const desc = (bill.service_description || 'Services Rendered').slice(0, 52);
  const qty = Number(bill.quantity) || 1;
  const unitPrice = Number(bill.unit_price) || 0;
  const lineAmount = qty * unitPrice;

  page.drawText(desc, { x: left + 8, y, size: 10.5, font: fontBold, color: slate900 });
  page.drawText(`Billing Type: ${bill.billing_type || 'N/A'}`, {
    x: left + 8,
    y: y - 13,
    size: 8.5,
    font: fontRegular,
    color: slate500,
  });
  page.drawText(String(qty), { x: 330, y, size: 10, font: fontRegular, color: slate900 });
  page.drawText(`Rs. ${unitPrice.toFixed(2)}`, {
    x: 380,
    y,
    size: 10,
    font: fontRegular,
    color: slate900,
  });
  page.drawText(`Rs. ${lineAmount.toFixed(2)}`, {
    x: 472,
    y,
    size: 10,
    font: fontRegular,
    color: slate900,
  });

  y -= 26;
  page.drawLine({
    start: { x: left, y },
    end: { x: right, y },
    thickness: 0.75,
    color: lineGray,
  });

  // Totals Block
  const totalsLeft = 330;
  const subtotal = Number(bill.subtotal) || 0;
  const discount = Number(bill.discount) || 0;
  const vatAmount = Number(bill.vat_amount) || 0;
  const total = Number(bill.total) || 0;

  y -= 26;
  page.drawText('Subtotal', { x: totalsLeft, y, size: 10, font: fontRegular, color: slate500 });
  page.drawText(`Rs. ${subtotal.toFixed(2)}`, {
    x: 460,
    y,
    size: 10,
    font: fontRegular,
    color: slate900,
  });

  y -= 18;
  const discLabel =
    bill.discount_type === 'percentage' ? `Discount (${bill.discount_rate || 0}%)` : 'Discount';
  page.drawText(discLabel, { x: totalsLeft, y, size: 10, font: fontRegular, color: slate500 });
  page.drawText(`-Rs. ${discount.toFixed(2)}`, {
    x: 460,
    y,
    size: 10,
    font: fontRegular,
    color: rgb(0.06, 0.65, 0.45),
  });

  y -= 18;
  page.drawText('VAT (13%)', { x: totalsLeft, y, size: 10, font: fontRegular, color: slate500 });
  page.drawText(`Rs. ${vatAmount.toFixed(2)}`, {
    x: 460,
    y,
    size: 10,
    font: fontRegular,
    color: slate900,
  });

  y -= 12;
  page.drawLine({
    start: { x: totalsLeft, y },
    end: { x: right, y },
    thickness: 1.2,
    color: lineGray,
  });

  y -= 20;
  page.drawText('Total Due', { x: totalsLeft, y, size: 13, font: fontBold, color: coral });
  page.drawText(`Rs. ${total.toFixed(2)}`, {
    x: 452,
    y,
    size: 13,
    font: fontBold,
    color: coral,
  });

  // Footer
  page.drawText('Thank you for your business!', {
    x: 230,
    y: 95,
    size: 10,
    font: fontRegular,
    color: slate500,
  });
  page.drawText(`Payment Status: ${(bill.payment_status || 'pending').toUpperCase()}`, {
    x: 220,
    y: 78,
    size: 10,
    font: fontBold,
    color: slate900,
  });

  const bytes = await doc.save();
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  return { blob, bytes };
}
