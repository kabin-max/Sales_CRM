/**
 * HRMS — Monthly Payslip PDF generator (pdf-lib: pure JS, runs in Deno/Node/browser).
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { Payslip } from './types.ts';

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 48;

function safe(font: PDFFont, text: string): string {
  let out = '';
  for (const ch of text.replace(/\r/g, '')) {
    if (ch === '\n') {
      out += ch;
      continue;
    }
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      out += '?';
    }
  }
  return out;
}

function money(currency: string, n: number): string {
  return `${currency} ${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const METHOD_LABELS: Record<string, string> = { bank_transfer: 'Bank transfer', cheque: 'Cheque', cash: 'Cash', other: 'Other' };

/** Calendar date in Nepal (UTC+05:45). */
function nepalDate(iso: string): string {
  return new Date(new Date(iso).getTime() + 345 * 60_000).toISOString().slice(0, 10);
}

export interface PayslipPdfInput {
  company_name: string;
  employee_name: string;
  employee_code: string;
  employee_email: string;
  department_name: string;
  designation_name: string;
  payslip: Payslip;
}

export async function renderPayslipPdf(input: PayslipPdfInput): Promise<Uint8Array> {
  const { payslip: p } = input;
  const periodLabel = `${MONTHS[(p.month - 1) % 12] ?? p.month} ${p.year}`;
  const doc = await PDFDocument.create();
  doc.setTitle(`Payslip — ${input.employee_name} — ${periodLabel}`);
  doc.setAuthor(input.company_name);
  doc.setSubject(p.payslip_code);

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page: PDFPage = doc.addPage(A4);
  let y = A4[1] - MARGIN;

  const drawText = (txt: string, x: number, size = 10, isBold = false, color: [number, number, number] = [0.12, 0.16, 0.22]) => {
    const f = isBold ? bold : font;
    page.drawText(safe(f, txt), { x, y: y - size, size, font: f, color: rgb(...color) });
  };
  const rule = () => {
    page.drawLine({ start: { x: MARGIN, y: y - 4 }, end: { x: A4[0] - MARGIN, y: y - 4 }, thickness: 0.7, color: rgb(0.82, 0.85, 0.89) });
    y -= 14;
  };
  const kv = (l1: string, v1: string, l2: string, v2: string) => {
    drawText(l1, MARGIN, 9, true, [0.35, 0.4, 0.48]);
    drawText(v1, MARGIN + 100, 9.5, false);
    drawText(l2, MARGIN + 265, 9, true, [0.35, 0.4, 0.48]);
    drawText(v2, MARGIN + 365, 9.5, false);
    y -= 16;
  };
  const lineItem = (label: string, amount: number, isBold = false) => {
    drawText(label, MARGIN + 4, 10, isBold);
    const val = money(p.currency, amount);
    const f = isBold ? bold : font;
    const w = f.widthOfTextAtSize(safe(f, val), 10);
    page.drawText(safe(f, val), { x: A4[0] - MARGIN - w, y: y - 10, size: 10, font: f, color: rgb(0.12, 0.16, 0.22) });
    y -= 17;
  };

  drawText(input.company_name, MARGIN, 16, true, [0.06, 0.09, 0.16]);
  const titleRight = `PAYSLIP — ${periodLabel.toUpperCase()}`;
  const trw = bold.widthOfTextAtSize(safe(bold, titleRight), 11);
  page.drawText(safe(bold, titleRight), { x: A4[0] - MARGIN - trw, y: y - 14, size: 11, font: bold, color: rgb(0.15, 0.39, 0.92) });
  y -= 24;
  drawText(`Ref: ${p.payslip_code}    Status: ${p.status.toUpperCase()}${p.payment_reference ? `    Payment Ref: ${p.payment_reference}` : ''}`, MARGIN, 8.5, false, [0.4, 0.45, 0.52]);
  y -= 14;
  rule();

  kv('Employee:', input.employee_name, 'Employee ID:', input.employee_code);
  kv('Email:', input.employee_email, 'Department:', input.department_name);
  kv('Designation:', input.designation_name, 'Pay Period:', periodLabel);
  y -= 4;
  rule();

  drawText('Attendance & Leave Summary', MARGIN, 10.5, true, [0.06, 0.09, 0.16]);
  y -= 18;
  kv('Working Days:', String(p.working_days), 'Present Days:', String(p.present_days));
  kv('Paid Leave:', String(p.paid_leave_days), 'Unpaid Leave / Abs:', `${p.unpaid_leave_days} / ${p.absent_days}`);
  kv('Overtime Hours:', String(p.overtime_hours), 'Currency:', p.currency);
  y -= 4;
  rule();

  drawText('Earnings', MARGIN, 11, true, [0.06, 0.09, 0.16]);
  y -= 18;
  lineItem('Basic Salary', p.basic_salary);
  if (p.house_rent_allowance > 0) lineItem('House Rent Allowance', p.house_rent_allowance);
  if (p.transport_allowance > 0) lineItem('Transport Allowance', p.transport_allowance);
  for (const a of p.other_allowances ?? []) {
    if (Number(a.amount) > 0) lineItem(a.name, Number(a.amount));
  }
  if (p.overtime_pay > 0) lineItem(`Overtime Pay (${p.overtime_hours} hrs)`, p.overtime_pay);
  if (p.bonus > 0) lineItem('Bonus', p.bonus);
  if (p.incentive > 0) lineItem('Incentive', p.incentive);
  rule();
  lineItem('Gross Salary', p.gross_salary, true);
  y -= 8;

  drawText('Deductions', MARGIN, 11, true, [0.06, 0.09, 0.16]);
  y -= 18;
  if (p.ssf_employee > 0) lineItem('Social Security Fund (SSF — Employee)', p.ssf_employee);
  if (p.income_tax > 0) lineItem('Income Tax (TDS)', p.income_tax);
  if (p.unpaid_leave_deduction > 0) lineItem('Unpaid Leave / Absence Deduction', p.unpaid_leave_deduction);
  for (const d of p.other_deductions ?? []) {
    if (Number(d.amount) > 0) lineItem(d.name, Number(d.amount));
  }
  rule();
  lineItem('Total Deductions', p.total_deductions, true);
  y -= 10;

  page.drawRectangle({ x: MARGIN, y: y - 30, width: A4[0] - MARGIN * 2, height: 32, color: rgb(0.94, 0.97, 1) });
  y -= 8;
  lineItem('NET PAYABLE SALARY', p.net_salary, true);
  y -= 14;

  // Where the money goes.
  if (y < MARGIN + 170) {
    page = doc.addPage(A4);
    y = A4[1] - MARGIN;
  }
  const isPaid = p.status === 'paid';
  const ssfEmployee = Number(p.ssf_employee);
  const ssfEmployer = Number(p.ssf_employer);
  drawText('Payment Distribution', MARGIN, 11, true, [0.06, 0.09, 0.16]);
  y -= 18;
  const account = [p.paid_bank_name, p.paid_account_last4 ? `account ending ${p.paid_account_last4}` : null].filter(Boolean).join(', ');
  lineItem(isPaid ? `Salary paid to employee${account ? ` (${account})` : ''}` : 'Salary to employee (payment pending)', p.net_salary);
  if (ssfEmployee + ssfEmployer > 0) {
    lineItem('Social Security Fund - your contribution', ssfEmployee);
    lineItem('Social Security Fund - employer contribution (paid on top of salary)', ssfEmployer);
    lineItem('Total to Social Security Fund', ssfEmployee + ssfEmployer, true);
  }
  if (p.income_tax > 0) lineItem('Income tax (TDS)', p.income_tax);
  if (isPaid) {
    y -= 4;
    kv('Payment Date:', p.paid_at ? nepalDate(p.paid_at) : '-', 'Method:', METHOD_LABELS[p.payment_method ?? ''] ?? '-');
    kv('Payment Ref:', p.payment_reference ?? '-', '', '');
  }
  y -= 6;
  drawText('This is a system-generated payslip from Digo Solution HRMS.', MARGIN, 8.5, false, [0.45, 0.5, 0.56]);

  return doc.save();
}
