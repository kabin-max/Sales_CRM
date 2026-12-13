// @vitest-environment node
/**
 * Parity with Digo CMS, using the same synthetic sample data in both:
 *  1. amounts: CRM calc.ts vs the verbatim CMS calculateTotal/handleBillingChange;
 *  2. bill format: text of the CRM PDF vs the verbatim CMS invoice HTML template.
 * No real partner data; nothing is sent anywhere.
 */
import { describe, expect, it } from 'vitest';
import { computeBillAmounts } from '../../../supabase-crm/supabase/functions/_shared/billing/calc.ts';
import { generatePartnerInvoicePdf } from '@/lib/invoicePdfGenerator';
import { cmsDisplayedAmounts, cmsInvoiceHtml, cmsSavedBill } from './fixtures/cmsBillingReference';

type Case = { quantity: number; unit_price: number; discount_type: 'percentage' | 'flat'; discount_rate: number };

// Deterministic pseudo-random sample data (mulberry32).
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const EDGE_CASES: Case[] = [
  { quantity: 1, unit_price: 0, discount_type: 'percentage', discount_rate: 0 },
  { quantity: 1, unit_price: 1000, discount_type: 'percentage', discount_rate: 0 },
  { quantity: 1, unit_price: 1000, discount_type: 'percentage', discount_rate: 100 },
  { quantity: 2, unit_price: 1000, discount_type: 'percentage', discount_rate: 10 },
  { quantity: 3, unit_price: 333.33, discount_type: 'percentage', discount_rate: 12.5 },
  { quantity: 1, unit_price: 0.01, discount_type: 'percentage', discount_rate: 0 },
  { quantity: 1, unit_price: 1.05, discount_type: 'percentage', discount_rate: 0 },
  { quantity: 7, unit_price: 0.15, discount_type: 'percentage', discount_rate: 33.33 },
  { quantity: 1, unit_price: 5000, discount_type: 'flat', discount_rate: 500 },
  { quantity: 1, unit_price: 5000, discount_type: 'flat', discount_rate: 5000 },
  { quantity: 12, unit_price: 2499.99, discount_type: 'flat', discount_rate: 0.01 },
  { quantity: 1000, unit_price: 99999.99, discount_type: 'percentage', discount_rate: 25 },
  { quantity: 1, unit_price: 123456789.12, discount_type: 'flat', discount_rate: 1000000 },
  { quantity: 5, unit_price: 19.99, discount_type: 'percentage', discount_rate: 15 },
  { quantity: 1, unit_price: 100, discount_type: 'percentage', discount_rate: 0.5 },
];

function randomCases(n: number): Case[] {
  const r = rng(20261211);
  const out: Case[] = [];
  for (let i = 0; i < n; i++) {
    const quantity = 1 + Math.floor(r() * 50);
    const unit_price = Math.round(r() * 250_000) / 100;
    const percentage = r() < 0.6;
    const discount_rate = percentage
      ? Math.round(r() * 10_000) / 100
      : Math.round(r() * quantity * unit_price * 100) / 100;
    out.push({ quantity, unit_price, discount_type: percentage ? 'percentage' : 'flat', discount_rate });
  }
  return out;
}

const CASES = [...EDGE_CASES, ...randomCases(60)];

const fmt = (n: number) => n.toFixed(2);

describe('amount parity with Digo CMS', () => {
  it(`matches the CMS for ${CASES.length} sample bills (subtotal, discount, VAT, total to 2 dp)`, () => {
    const mismatches: string[] = [];
    for (const c of CASES) {
      const cms = cmsDisplayedAmounts(cmsSavedBill(c));
      const crm = computeBillAmounts(c);
      const crmShown = { subtotal: fmt(crm.subtotal), discount: fmt(crm.discount), vat_amount: fmt(crm.vat_amount), total: fmt(crm.total) };
      if (JSON.stringify(cms) !== JSON.stringify(crmShown)) mismatches.push(`${JSON.stringify(c)} cms=${JSON.stringify(cms)} crm=${JSON.stringify(crmShown)}`);
    }
    expect(mismatches).toEqual([]);
  });

  it('uses the CMS order of operations: discount before 13% VAT', () => {
    // 2 x 1000 = 2000; 10% = 200; VAT 13% of 1800 = 234; total 2034
    expect(computeBillAmounts({ quantity: 2, unit_price: 1000, discount_type: 'percentage', discount_rate: 10 })).toEqual({
      subtotal: 2000,
      discount: 200,
      vat_amount: 234,
      total: 2034,
    });
  });
});

async function pdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), disableFontFace: true, verbosity: 0 }).promise;
  const page = await doc.getPage(1);
  const content = await page.getTextContent();
  return (content.items as Array<{ str?: string }>).map((i) => i.str ?? '').join(' ').replace(/\s+/g, ' ').trim();
}

/** Visible text segments of the CMS template, in reading order. */
function htmlSegments(html: string): string[] {
  return html
    .replace(/<head>[\s\S]*?<\/head>/i, '')
    .replace(/<[^>]+>/g, '\n')
    .split('\n')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** Every CMS segment must appear in the CRM text, in the same order (CRM may add lines such as the bill number). */
function missingInOrder(segments: string[], text: string): string[] {
  const hay = text.toLowerCase();
  let cursor = 0;
  const missing: string[] = [];
  for (const seg of segments) {
    const at = hay.indexOf(seg.toLowerCase(), cursor);
    if (at < 0) missing.push(seg);
    else cursor = at + seg.length;
  }
  return missing;
}

const SAMPLE_PARTNER = { company_name: 'Test Partner Pvt Ltd', email: 'billing@test-partner.invalid' };

describe('bill format parity with the Digo CMS invoice', () => {
  const samples = [
    { label: 'percentage discount', c: EDGE_CASES[3], status: 'pending', type: 'monthly', due: '2026-12-31', desc: 'Managed cloud hosting' },
    { label: 'flat discount, paid', c: EDGE_CASES[8], status: 'paid', type: 'annual', due: '', desc: 'Annual support plan' },
    { label: 'overdue, fractional prices', c: EDGE_CASES[4], status: 'overdue', type: 'one_time', due: '2027-01-15', desc: 'Data migration' },
  ];

  for (const s of samples) {
    it(`shows the same sections and figures as the CMS (${s.label})`, async () => {
      const amounts = computeBillAmounts(s.c);
      const bill = {
        ...s.c,
        ...amounts,
        service_description: s.desc,
        billing_type: s.type,
        billing_due_date: s.due || null,
        payment_status: s.status,
      };
      const date = '2026-12-11';
      const cms = htmlSegments(cmsInvoiceHtml({ ...cmsSavedBill(s.c), ...bill, billing_due_date: s.due }, SAMPLE_PARTNER, date));
      const { bytes } = await generatePartnerInvoicePdf(SAMPLE_PARTNER, bill as never, { bill_number: 'DPB-2083-84-0001', bill_date: date });
      const crm = await pdfText(bytes);
      expect(missingInOrder(cms, crm)).toEqual([]);
      expect(crm).toContain('Bill No.: DPB-2083-84-0001');
    });
  }

  it('wraps a long description instead of cutting it off', async () => {
    const desc = 'Managed Kubernetes cluster operations including monitoring, backups, security patching and on-call support';
    const amounts = computeBillAmounts(EDGE_CASES[1]);
    const { bytes } = await generatePartnerInvoicePdf(SAMPLE_PARTNER, {
      ...EDGE_CASES[1],
      ...amounts,
      service_description: desc,
      billing_type: 'monthly',
      payment_status: 'pending',
    } as never);
    expect(await pdfText(bytes)).toContain('on-call support');
  });

  it('labels USD bills from the AWS Invoice Cleaner as USD', async () => {
    const { bytes } = await generatePartnerInvoicePdf(SAMPLE_PARTNER, {
      quantity: 1, unit_price: 120.5, subtotal: 120.5, discount: 0, discount_type: 'flat', discount_rate: 0,
      vat_amount: 15.67, total: 136.17, service_description: 'AWS Usage', billing_type: 'monthly', payment_status: 'pending',
    } as never, { currency: 'USD' });
    const text = await pdfText(bytes);
    expect(text).toContain('USD 136.17');
    expect(text).not.toContain('Rs.');
  });
});
