/**
 * Partner billing core: numbering, fiscal year, duplicate protection, access
 * rules and edit locks. Synthetic data only.
 */
import { describe, expect, it } from 'vitest';
import { BillingCore } from '../../../supabase-crm/supabase/functions/_shared/billing/core.ts';
import { MemoryBillingRepo } from '../../../supabase-crm/supabase/functions/_shared/billing/memoryRepo.ts';
import { fiscalYearFor, formatBillNumber, todayInZone } from '../../../supabase-crm/supabase/functions/_shared/billing/fiscalYear.ts';
import { routeBilling } from '../../../supabase-crm/supabase/functions/_shared/billing/router.ts';
import { BillingError } from '../../../supabase-crm/supabase/functions/_shared/billing/types.ts';
import type { Actor } from '../../../supabase-crm/supabase/functions/_shared/types.ts';
import { toBikramSambat } from '@/lib/nepalCalendar';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const PARTNER = { company_name: 'Test Partner Pvt Ltd', email: 'billing@test-partner.invalid' };

const actor = (dept: string, role: Actor['org_role'] = 'employee', email = `${dept}.${role}@digosolution.com`, status = 'active'): Actor => ({
  profile_id: null,
  email,
  department_code: dept,
  org_role: role,
  status,
});

const FIN_EMP = actor('finance', 'employee', 'fin.emp@digosolution.com');
const FIN_EMP_2 = actor('finance', 'employee', 'fin.emp2@digosolution.com');
const FIN_LEAD = actor('finance', 'team_lead');
const ADMIN = actor('admin', 'admin');

// 2026-12-11 12:00 Kathmandu = FY 2083-84
const NOW = new Date('2026-12-11T06:15:00Z');

let keySeq = 0;
const key = () => `test-key-${String(++keySeq).padStart(6, '0')}`;

function core(a: Actor, repo: MemoryBillingRepo, now: Date = NOW) {
  return new BillingCore({ actor: a, repo, now: () => now });
}

const bill = (over: Record<string, unknown> = {}) => ({
  partner_id: P1,
  partner: PARTNER,
  idempotency_key: key(),
  service_description: 'Managed cloud hosting',
  billing_type: 'monthly',
  quantity: 2,
  unit_price: 1000,
  discount_type: 'percentage',
  discount_rate: 10,
  billing_start_date: '2026-12-01',
  billing_due_date: '2026-12-31',
  notes: '',
  ...over,
});

async function expectError(p: Promise<unknown>, status: number, code: string) {
  await expect(p).rejects.toMatchObject({ status, code });
}

describe('fiscal year and bill numbers', () => {
  it('formats numbers as DPB-<fiscal year>-<4 digits>', () => {
    expect(formatBillNumber('2083-84', 1)).toBe('DPB-2083-84-0001');
    expect(formatBillNumber('2083-84', 12345)).toBe('DPB-2083-84-12345');
  });

  it('starts a new fiscal year on Shrawan 1', () => {
    expect(fiscalYearFor('2026-07-16')).toBe('2082-83');
    expect(fiscalYearFor('2026-07-17')).toBe('2083-84');
    expect(fiscalYearFor('2026-12-11')).toBe('2083-84');
  });

  it('agrees with the fiscal year the CRM header shows (nepalCalendar.ts) for every day of 2025-2028', () => {
    const mismatches: string[] = [];
    for (let t = Date.UTC(2025, 0, 1); t <= Date.UTC(2028, 11, 31); t += 86_400_000) {
      const iso = new Date(t).toISOString().slice(0, 10);
      const header = toBikramSambat(new Date(t + 12 * 3_600_000)).fiscalYear; // "FY 2083/84"
      const expected = header.replace('FY ', '').replace('/', '-');
      if (fiscalYearFor(iso) !== expected) mismatches.push(`${iso}: ${fiscalYearFor(iso)} vs ${expected}`);
    }
    expect(mismatches).toEqual([]);
  });

  it('uses the Kathmandu date, not UTC, to pick the bill date', () => {
    // 20:00 UTC on 10 Dec is already 01:45 on 11 Dec in Kathmandu.
    expect(todayInZone(new Date('2026-12-10T20:00:00Z'))).toBe('2026-12-11');
  });

  it('numbers bills in sequence and restarts in a new fiscal year', async () => {
    const repo = new MemoryBillingRepo();
    const a = await core(FIN_EMP, repo, new Date('2026-07-15T06:00:00Z')).create(bill({ service_description: 'A' }));
    const b = await core(FIN_EMP, repo, new Date('2026-07-16T06:00:00Z')).create(bill({ service_description: 'B' }));
    const c = await core(FIN_EMP, repo, new Date('2026-07-17T06:00:00Z')).create(bill({ service_description: 'C' }));
    const d = await core(FIN_EMP, repo, new Date('2026-07-18T06:00:00Z')).create(bill({ service_description: 'D' }));
    expect([a, b, c, d].map((x) => x.bill.bill_number)).toEqual([
      'DPB-2082-83-0001',
      'DPB-2082-83-0002',
      'DPB-2083-84-0001',
      'DPB-2083-84-0002',
    ]);
  });

  it('gives 50 simultaneous creates 50 unique numbers with no gaps', async () => {
    const repo = new MemoryBillingRepo();
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) => core(FIN_EMP, repo).create(bill({ service_description: `Item ${i}` }))),
    );
    const numbers = results.map((r) => r.bill.bill_number).sort();
    expect(new Set(numbers).size).toBe(50);
    expect(numbers[0]).toBe('DPB-2083-84-0001');
    expect(numbers[49]).toBe('DPB-2083-84-0050');
  });
});

describe('duplicate protection', () => {
  it('returns the same bill when the same submission is sent twice', async () => {
    const repo = new MemoryBillingRepo();
    const input = bill();
    const [first, second] = await Promise.all([core(FIN_EMP, repo).create(input), core(FIN_EMP, repo).create(input)]);
    expect(first.bill.id).toBe(second.bill.id);
    expect([first.created, second.created].sort()).toEqual([false, true]);
    expect(repo.snapshot().bills).toHaveLength(1);
    expect(repo.snapshot().counters['2083-84']).toBe(1);
  });

  it('refuses to reuse a submission key for a different partner', async () => {
    const repo = new MemoryBillingRepo();
    const input = bill();
    await core(FIN_EMP, repo).create(input);
    await expectError(core(FIN_EMP, repo).create({ ...input, partner_id: P2 }), 409, 'IDEMPOTENCY_KEY_REUSED');
  });

  it('warns about a bill that looks like an existing one, and allows it when confirmed', async () => {
    const repo = new MemoryBillingRepo();
    const first = await core(FIN_EMP, repo).create(bill());
    const err = await core(FIN_EMP, repo).create(bill({ service_description: '  managed CLOUD hosting ' })).catch((e) => e);
    expect(err).toBeInstanceOf(BillingError);
    expect(err).toMatchObject({ status: 409, code: 'DUPLICATE_SUSPECTED', details: { bill_number: first.bill.bill_number } });
    const confirmed = await core(FIN_EMP, repo).create(bill({ confirm_duplicate: true }));
    expect(confirmed.bill.bill_number).toBe('DPB-2083-84-0002');
  });

  it('does not flag a different month, amount or partner as a duplicate', async () => {
    const repo = new MemoryBillingRepo();
    await core(FIN_EMP, repo).create(bill());
    await core(FIN_EMP, repo).create(bill({ billing_start_date: '2027-01-01', billing_due_date: '2027-01-31' }));
    await core(FIN_EMP, repo).create(bill({ quantity: 3 }));
    await core(FIN_EMP, repo).create(bill({ partner_id: P2 }));
    expect(repo.snapshot().bills).toHaveLength(4);
  });

  it('flags the same AWS invoice billed twice to one partner', async () => {
    const repo = new MemoryBillingRepo();
    const aws = { invoice_number: '2901087001', billing_period: 'October 1 - October 31, 2026', subtotal: 120.5, tax: 15.67, grand_total: 136.17 };
    await core(FIN_EMP, repo).create({ partner_id: P1, partner: PARTNER, idempotency_key: key(), source: 'aws_invoice', aws });
    await expectError(
      core(FIN_EMP, repo, new Date('2027-02-01T06:00:00Z')).create({ partner_id: P1, partner: PARTNER, idempotency_key: key(), source: 'aws_invoice', aws }),
      409,
      'DUPLICATE_SUSPECTED',
    );
  });
});

describe('bill contents', () => {
  it('stores the CMS amounts, NPR, 13% VAT and the Kathmandu bill date', async () => {
    const { bill: b } = await core(FIN_EMP, new MemoryBillingRepo()).create(bill());
    expect(b).toMatchObject({
      subtotal: 2000, discount: 200, vat_amount: 234, total: 2034, vat_rate: 0.13, currency: 'NPR',
      issued_on: '2026-12-11', fiscal_year: '2083-84', payment_status: 'pending', billing_frequency: 'monthly',
      partner_snapshot: PARTNER, created_by_email: FIN_EMP.email, version: 1, source: 'manual',
    });
  });

  it('creates an AWS invoice bill the way the CMS cleaner does, labelled USD', async () => {
    const { bill: b } = await core(FIN_LEAD, new MemoryBillingRepo()).create({
      partner_id: P1, partner: PARTNER, idempotency_key: key(), source: 'aws_invoice',
      aws: { invoice_number: '2901087001', billing_period: 'October 1 - October 31, 2026', subtotal: 120.5, tax: 15.67, grand_total: 136.17, credits_removed: 4, discounts_removed: 1.5 },
    });
    expect(b).toMatchObject({
      service_description: 'AWS Usage (October 1 - October 31, 2026) - Inv #2901087001 (Cleaned AWS Invoice)',
      quantity: 1, unit_price: 120.5, subtotal: 120.5, discount: 0, vat_amount: 15.67, total: 136.17, vat_rate: null,
      currency: 'USD', billing_start_date: '2026-12-11', billing_due_date: '2026-12-26', payment_status: 'pending',
    });
    expect(b.notes).toContain('Credits excluded: -USD 4.00, Discounts excluded: -USD 1.50');
  });

  it('rejects invalid input with a message per field', async () => {
    const err = await core(FIN_EMP, new MemoryBillingRepo())
      .create(bill({ service_description: ' ', quantity: 1.5, unit_price: 10.123, billing_type: 'weekly', billing_due_date: '2026-11-01' }))
      .catch((e) => e);
    expect(err).toMatchObject({ status: 422, code: 'VALIDATION' });
    expect(Object.keys(err.details.fields).sort()).toEqual(['billing_due_date', 'billing_type', 'quantity', 'service_description', 'unit_price']);
  });

  it('rejects discounts that would make a bill negative (the CMS allowed them)', async () => {
    const repo = new MemoryBillingRepo();
    await expectError(core(FIN_EMP, repo).create(bill({ discount_type: 'percentage', discount_rate: 101 })), 422, 'VALIDATION');
    await expectError(core(FIN_EMP, repo).create(bill({ discount_type: 'flat', discount_rate: 2000.01 })), 422, 'VALIDATION');
    const ok = await core(FIN_EMP, repo).create(bill({ discount_type: 'flat', discount_rate: 2000 }));
    expect(ok.bill.total).toBe(0);
  });

  it('uses the partner name and email from the shared project when it can read them', async () => {
    const repo = new MemoryBillingRepo();
    const withLookup = new BillingCore({
      actor: FIN_EMP, repo, now: () => NOW,
      getPartner: async (id) => (id === P1 ? { company_name: 'Real Name Ltd', email: 'real@x.invalid' } : null),
    });
    const { bill: b } = await withLookup.create(bill({ partner: { company_name: 'Spoofed', email: 'spoof@x.invalid' } }));
    expect(b.partner_snapshot).toEqual({ company_name: 'Real Name Ltd', email: 'real@x.invalid' });
    await expectError(withLookup.create(bill({ partner_id: P2 })), 404, 'PARTNER_NOT_FOUND');
  });
});

describe('access rules (enforced in the core, so the API cannot be bypassed)', () => {
  const others = [actor('sales'), actor('sales', 'team_lead'), actor('support'), actor('hr', 'team_lead'), actor('marketing'), actor('finance', 'team_lead', 'x@d.com', 'inactive')];

  it.each(others.map((a) => [`${a.department_code} ${a.org_role} ${a.status}`, a] as const))('%s cannot view or create bills', async (_label, a) => {
    const repo = new MemoryBillingRepo();
    await expectError(core(a, repo).list(), 403, 'FORBIDDEN');
    await expectError(core(a, repo).create(bill()), 403, 'FORBIDDEN');
    expect(repo.snapshot().bills).toHaveLength(0);
  });

  it('reports each role’s permissions', () => {
    const repo = new MemoryBillingRepo();
    expect(core(FIN_EMP, repo).me().permissions).toEqual({ view: true, create: true, edit_any: false, edit_own_pending: true, change_status: false });
    expect(core(FIN_LEAD, repo).me().permissions).toEqual({ view: true, create: true, edit_any: true, edit_own_pending: true, change_status: true });
    expect(core(ADMIN, repo).me().permissions.change_status).toBe(true);
    expect(core(actor('sales'), repo).me().permissions.view).toBe(false);
  });

  it('lets a finance employee edit only their own pending bills', async () => {
    const repo = new MemoryBillingRepo();
    const mine = (await core(FIN_EMP, repo).create(bill())).bill;
    const theirs = (await core(FIN_EMP_2, repo).create(bill({ service_description: 'Other' }))).bill;

    const edited = await core(FIN_EMP, repo).update(mine.id, { quantity: 3, expected_version: 1 });
    expect(edited).toMatchObject({ quantity: 3, subtotal: 3000, discount: 300, vat_amount: 351, total: 3051, version: 2, bill_number: mine.bill_number });

    await expectError(core(FIN_EMP, repo).update(theirs.id, { quantity: 3, expected_version: 1 }), 403, 'FORBIDDEN');
    await core(FIN_LEAD, repo).setStatus(mine.id, { payment_status: 'overdue', expected_version: 2 });
    await expectError(core(FIN_EMP, repo).update(mine.id, { quantity: 4, expected_version: 3 }), 403, 'FORBIDDEN');
  });

  it('only lets team leads and admins change status, or create a bill that is not pending', async () => {
    const repo = new MemoryBillingRepo();
    const b = (await core(FIN_EMP, repo).create(bill())).bill;
    await expectError(core(FIN_EMP, repo).setStatus(b.id, { payment_status: 'paid', expected_version: 1 }), 403, 'FORBIDDEN');
    await expectError(core(FIN_EMP, repo).create(bill({ service_description: 'X', payment_status: 'paid' })), 422, 'VALIDATION');
    const paid = await core(FIN_LEAD, repo).setStatus(b.id, { payment_status: 'paid', expected_version: 1 });
    expect(paid).toMatchObject({ payment_status: 'paid', version: 2 });
    const created = await core(ADMIN, repo).create(bill({ service_description: 'Y', payment_status: 'paid' }));
    expect(created.bill.payment_status).toBe('paid');
  });

  it('locks paid bills against edits, even for admins, until the status changes', async () => {
    const repo = new MemoryBillingRepo();
    const b = (await core(FIN_LEAD, repo).create(bill())).bill;
    await core(FIN_LEAD, repo).setStatus(b.id, { payment_status: 'paid', expected_version: 1 });
    await expectError(core(ADMIN, repo).update(b.id, { quantity: 9, expected_version: 2 }), 403, 'FORBIDDEN');
    await core(ADMIN, repo).setStatus(b.id, { payment_status: 'pending', expected_version: 2 });
    expect((await core(ADMIN, repo).update(b.id, { quantity: 9, expected_version: 3 })).quantity).toBe(9);
  });

  it('refuses an edit based on an old version', async () => {
    const repo = new MemoryBillingRepo();
    const b = (await core(FIN_LEAD, repo).create(bill())).bill;
    await core(FIN_LEAD, repo).update(b.id, { notes: 'first', expected_version: 1 });
    await expectError(core(FIN_LEAD, repo).update(b.id, { notes: 'second', expected_version: 1 }), 409, 'VERSION_CONFLICT');
    await expectError(core(FIN_LEAD, repo).setStatus(b.id, { payment_status: 'paid', expected_version: 1 }), 409, 'VERSION_CONFLICT');
  });

  it('keeps AWS invoice amounts fixed but allows wording and date edits', async () => {
    const repo = new MemoryBillingRepo();
    const b = (await core(FIN_LEAD, repo).create({
      partner_id: P1, partner: PARTNER, idempotency_key: key(), source: 'aws_invoice',
      aws: { invoice_number: 'INV-1', billing_period: 'Nov 2026', subtotal: 100, tax: 13, grand_total: 113 },
    })).bill;
    await expectError(core(FIN_LEAD, repo).update(b.id, { unit_price: 1, expected_version: 1 }), 422, 'VALIDATION');
    const edited = await core(FIN_LEAD, repo).update(b.id, { notes: 'Checked', billing_due_date: '2027-01-15', expected_version: 1 });
    expect(edited).toMatchObject({ notes: 'Checked', total: 113, vat_amount: 13 });
  });

  it('records every change in the audit log', async () => {
    const repo = new MemoryBillingRepo();
    const b = (await core(FIN_LEAD, repo).create(bill())).bill;
    await core(FIN_LEAD, repo).update(b.id, { notes: 'n', expected_version: 1 });
    await core(FIN_LEAD, repo).setStatus(b.id, { payment_status: 'paid', expected_version: 2 });
    const audit = await core(FIN_LEAD, repo).listAudit({ billId: b.id });
    expect(audit.map((a) => a.action).sort()).toEqual(['bill.create', 'bill.status', 'bill.update']);
    expect(audit.every((a) => a.bill_number === b.bill_number && a.actor_email === FIN_LEAD.email)).toBe(true);
  });
});

describe('routes', () => {
  it('returns 201 for a new bill and 200 with replayed=true for a retry', async () => {
    const repo = new MemoryBillingRepo();
    const input = bill();
    const first = await routeBilling(core(FIN_EMP, repo), { method: 'POST', path: '/bills', query: new URLSearchParams(), body: input });
    const again = await routeBilling(core(FIN_EMP, repo), { method: 'POST', path: '/bills', query: new URLSearchParams(), body: input });
    expect(first.status).toBe(201);
    expect(again).toMatchObject({ status: 200, body: { replayed: true } });
  });

  it('has no delete route: bills are never deleted', async () => {
    const repo = new MemoryBillingRepo();
    const b = (await core(ADMIN, repo).create(bill())).bill;
    await expect(routeBilling(core(ADMIN, repo), { method: 'DELETE', path: `/bills/${b.id}`, query: new URLSearchParams(), body: null })).rejects.toMatchObject({ status: 404 });
  });
});
