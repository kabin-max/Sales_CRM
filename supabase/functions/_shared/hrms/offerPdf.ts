/**
 * HRMS — offer letter PDF (pdf-lib: pure JS, so it runs in Deno, Node and the browser).
 * The same function produces the preview HR sees and the file the candidate receives.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { EMPLOYMENT_TYPE_LABELS, type OfferDetails } from './types.ts';
import { formatDateLong } from './format.ts';

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 56;

/** Standard fonts only encode WinAnsi; replace anything else so generation never fails. */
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
  return `${currency} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

class Writer {
  page: PDFPage;
  y: number;
  constructor(
    private readonly doc: PDFDocument,
    private readonly font: PDFFont,
    private readonly bold: PDFFont,
  ) {
    this.page = doc.addPage(A4);
    this.y = A4[1] - MARGIN;
  }

  private ensure(h: number) {
    if (this.y - h < MARGIN) {
      this.page = this.doc.addPage(A4);
      this.y = A4[1] - MARGIN;
    }
  }

  text(text: string, opts: { size?: number; bold?: boolean; color?: [number, number, number]; gap?: number } = {}) {
    const size = opts.size ?? 10.5;
    const font = opts.bold ? this.bold : this.font;
    const width = A4[0] - MARGIN * 2;
    for (const para of safe(font, text).split('\n')) {
      const words = para.split(/\s+/);
      let line = '';
      const lines: string[] = [];
      for (const w of words) {
        const next = line ? `${line} ${w}` : w;
        if (font.widthOfTextAtSize(next, size) > width && line) {
          lines.push(line);
          line = w;
        } else line = next;
      }
      lines.push(line);
      for (const l of lines) {
        this.ensure(size * 1.5);
        this.page.drawText(l, { x: MARGIN, y: this.y - size, size, font, color: rgb(...(opts.color ?? [0.12, 0.16, 0.22])) });
        this.y -= size * 1.5;
      }
    }
    this.y -= opts.gap ?? 4;
  }

  row(label: string, value: string) {
    const size = 10.5;
    this.ensure(size * 1.6);
    this.page.drawText(safe(this.bold, label), { x: MARGIN, y: this.y - size, size, font: this.bold, color: rgb(0.2, 0.25, 0.33) });
    this.page.drawText(safe(this.font, value), { x: MARGIN + 170, y: this.y - size, size, font: this.font, color: rgb(0.12, 0.16, 0.22) });
    this.y -= size * 1.7;
  }

  rule() {
    this.ensure(12);
    this.page.drawLine({ start: { x: MARGIN, y: this.y - 4 }, end: { x: A4[0] - MARGIN, y: this.y - 4 }, thickness: 0.6, color: rgb(0.8, 0.83, 0.87) });
    this.y -= 14;
  }
}

export async function renderOfferPdf(d: OfferDetails, offerCode: string, issuedOn: string, logoPng?: Uint8Array | null): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Offer of Employment — ${d.candidate_name}`);
  doc.setAuthor(d.company_name);
  doc.setSubject(offerCode);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const w = new Writer(doc, font, bold);

  if (logoPng && logoPng.length > 0) {
    try {
      const img = await doc.embedPng(logoPng);
      const scale = 36 / img.height;
      w.page.drawImage(img, { x: MARGIN, y: w.y - 36, width: img.width * scale, height: 36 });
      w.y -= 46;
    } catch {
      /* logo is optional */
    }
  }
  w.text(d.company_name, { size: 16, bold: true, gap: 2 });
  w.text(`Ref: ${offerCode}    Date: ${formatDateLong(issuedOn)}`, { size: 9, color: [0.4, 0.45, 0.5], gap: 10 });
  w.text('OFFER OF EMPLOYMENT', { size: 13, bold: true, gap: 10 });
  w.text(`Dear ${d.candidate_name},`, { gap: 6 });
  w.text(
    `We are pleased to offer you employment with ${d.company_name} as ${d.position} in the ${d.department} department, on the terms set out below.`,
    { gap: 10 },
  );
  w.rule();
  w.row('Position', d.position);
  w.row('Designation', d.designation);
  w.row('Department', d.department);
  w.row('Employment type', EMPLOYMENT_TYPE_LABELS[d.employment_type] ?? d.employment_type);
  w.row('Reporting manager', d.reporting_manager);
  w.row('Joining date', formatDateLong(d.joining_date));
  w.row('Probation period', d.probation_months > 0 ? `${d.probation_months} month${d.probation_months === 1 ? '' : 's'}` : 'None');
  w.row('Working schedule', d.working_schedule);
  w.rule();
  w.text('Compensation (monthly)', { bold: true, size: 11.5, gap: 4 });
  w.row('Basic salary', money(d.currency, d.basic_salary));
  let total = d.basic_salary;
  for (const a of d.allowances) {
    w.row(a.name, money(d.currency, a.amount));
    total += a.amount;
  }
  w.row('Gross monthly', money(d.currency, total));
  w.text('Statutory deductions (income tax, social security) apply as per prevailing Nepal law.', { size: 9, color: [0.4, 0.45, 0.5], gap: 8 });
  if (d.benefits.trim()) {
    w.text('Benefits', { bold: true, size: 11.5, gap: 4 });
    w.text(d.benefits, { gap: 8 });
  }
  w.text('Terms and conditions', { bold: true, size: 11.5, gap: 4 });
  w.text(d.terms, { gap: 8 });
  w.text(
    `This offer is valid until ${formatDateLong(d.expiry_date)}. Please confirm your acceptance before that date using the secure link in the accompanying email, or by returning a signed copy of this letter.`,
    { gap: 22 },
  );
  w.text('Yours sincerely,', { gap: 26 });
  w.text(d.signatory_name, { bold: true, gap: 0 });
  w.text(`${d.signatory_title}, ${d.company_name}`, { gap: 26 });
  w.rule();
  w.text('Acceptance', { bold: true, size: 11.5, gap: 6 });
  w.text(`I, ${d.candidate_name}, accept this offer on the terms above.`, { gap: 22 });
  w.text('Signature: ______________________________        Date: ________________', { gap: 0 });
  return doc.save();
}
