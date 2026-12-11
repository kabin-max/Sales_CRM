import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '@/types/crm';
import type { CmsPartnerProfile } from '@/types/cms';

const authState: { profile: Profile | null } = { profile: null };

vi.mock('@/context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAuth: () => ({ user: authState.profile, profile: authState.profile, isLoading: false, loading: false }),
}));

// Synthetic partners only. One has an older bill from Digo CMS (read-only here).
const PARTNERS: CmsPartnerProfile[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    company_name: 'Acme Traders Test',
    email: 'billing@acme.invalid',
    onboarding_status: 'approved',
    agreement_status: 'approved',
    created_at: '2026-01-01T00:00:00Z',
    partner_billing: [
      {
        id: 'cms-bill-1',
        partner_id: '11111111-1111-4111-8111-111111111111',
        billing_type: 'monthly',
        service_description: 'Hosting (billed in Digo CMS)',
        quantity: 1,
        unit_price: 500,
        subtotal: 500,
        vat_amount: 65,
        discount: 0,
        discount_type: 'flat',
        discount_rate: 0,
        total: 565,
        payment_status: 'overdue',
        invoice_pdf_url: 'https://example.invalid/storage/v1/object/public/partner-documents/invoices/x.pdf',
        created_at: '2026-10-01T00:00:00Z',
      },
    ],
  } as unknown as CmsPartnerProfile,
  {
    id: '22222222-2222-4222-8222-222222222222',
    company_name: 'Bright Imports Test',
    email: 'accounts@bright.invalid',
    onboarding_status: 'in_progress',
    agreement_status: 'pending',
    created_at: '2026-02-01T00:00:00Z',
    partner_billing: [],
  } as unknown as CmsPartnerProfile,
];

vi.mock('@/lib/cmsService', () => ({
  cmsService: {
    listPartnerProfiles: vi.fn(async () => PARTNERS),
    getUnpaidFollowupDays: vi.fn(async () => 7),
    openPartnerDocument: vi.fn(async () => undefined),
  },
}));
vi.mock('@/lib/crmStore', () => ({ crmStore: { getHandoffTasks: vi.fn(async () => []) } }));

import { ToastProvider } from '@/context/ToastContext';
import { BillingPage } from '@/pages/finance/BillingPage';
import { __setBillingTransportForTests } from '@/lib/partnerBilling/client';
import { MemoryBillingRepo } from '../../../supabase-crm/supabase/functions/_shared/billing/memoryRepo.ts';

const profile = (over: Partial<Profile>): Profile =>
  ({
    id: 'u1',
    email: 'fin@digosolution.com',
    full_name: 'Finance User',
    role: 'finance',
    department_code: 'finance',
    org_role: 'employee',
    status: 'active',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...over,
  }) as Profile;

let container: HTMLDivElement;
let root: Root;
let repo: MemoryBillingRepo;

const flush = async () => {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};

function setValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}

const button = (text: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent?.trim().includes(text)) as HTMLButtonElement | undefined;
const rows = () => [...container.querySelectorAll('tbody tr')].map((r) => r.textContent ?? '');
const $ = <T extends Element>(sel: string) => container.querySelector(sel) as T;

async function click(el: Element | undefined) {
  expect(el).toBeTruthy();
  await act(async () => {
    (el as HTMLElement).click();
  });
  await flush();
}

async function render() {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <ToastProvider>
          <BillingPage />
        </ToastProvider>
      </MemoryRouter>,
    );
  });
  await flush();
}

async function fillBill(desc: string) {
  await act(async () => {
    setValue($<HTMLInputElement>('#bill-desc'), desc);
    setValue($<HTMLInputElement>('#bill-qty'), '2');
    setValue($<HTMLInputElement>('#bill-price'), '1000');
    setValue($<HTMLInputElement>('#bill-disc-rate'), '10');
  });
}

describe('Invoices & Billing page', () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    repo = new MemoryBillingRepo();
    __setBillingTransportForTests('memory', repo, () => new Date('2026-12-11T06:00:00Z'));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    __setBillingTransportForTests(null);
  });

  it('searches and filters the partner list', async () => {
    authState.profile = profile({});
    await render();
    expect(rows()).toHaveLength(2);

    await act(async () => setValue($<HTMLInputElement>('input[type="search"]'), 'bright'));
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain('Bright Imports Test');

    await act(async () => setValue($<HTMLInputElement>('input[type="search"]'), ''));
    await act(async () => setValue($<HTMLSelectElement>('select[aria-label="Filter by bill state"]'), 'attention'));
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain('Acme Traders Test');
    expect(rows()[0]).toContain('1 unpaid');

    await act(async () => setValue($<HTMLSelectElement>('select[aria-label="Filter by bill state"]'), 'all'));
    await act(async () => setValue($<HTMLSelectElement>('select[aria-label="Filter by onboarding status"]'), 'in_progress'));
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toContain('Bright Imports Test');
  });

  it('lets a finance employee create a numbered bill with the CMS totals, and warns about a duplicate', async () => {
    authState.profile = profile({});
    await render();
    await click(button('Open bills for Acme Traders Test') ?? [...container.querySelectorAll('button')].find((b) => b.getAttribute('aria-label')?.includes('Acme')));

    // The CMS bill is shown, read-only, with its stored PDF.
    expect(container.textContent).toContain('From Digo CMS, read-only');
    expect(button('Open CMS PDF')).toBeTruthy();
    expect(button('Edit')).toBeUndefined();

    await click(button('New bill'));
    await fillBill('Managed cloud hosting');
    expect($('[data-testid="bill-total"]').textContent).toBe('Rs. 2034.00');
    // Employees cannot pick a status; new bills start as pending.
    expect(container.querySelector('select#bill-status')).toBeNull();

    await click(button('Create bill'));
    expect(container.textContent).toContain('DPB-2083-84-0001');
    expect(repo.snapshot().bills[0]).toMatchObject({ total: 2034, created_by_email: 'fin@digosolution.com', payment_status: 'pending' });
    // Own pending bill: editable. No status control for employees.
    expect(button('Edit')).toBeTruthy();
    expect(container.querySelector('select[aria-label^="Payment status"]')).toBeNull();

    // Same bill again: warned, then created only when confirmed.
    await click(button('New bill'));
    await fillBill('Managed cloud hosting');
    await click(button('Create bill'));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('DPB-2083-84-0001');
    expect(repo.snapshot().bills).toHaveLength(1);
    await click(button('Create anyway'));
    expect(container.textContent).toContain('DPB-2083-84-0002');
    expect(repo.snapshot().bills).toHaveLength(2);
  });

  it('shows field errors from the server next to the fields', async () => {
    authState.profile = profile({});
    await render();
    await click([...container.querySelectorAll('button')].find((b) => b.getAttribute('aria-label')?.includes('Bright')));
    await click(button('New bill'));
    await click(button('Create bill'));
    expect($('#bill-service_description-error')?.textContent).toContain('required');
    expect($<HTMLInputElement>('#bill-desc').getAttribute('aria-invalid')).toBe('true');
    expect(repo.snapshot().bills).toHaveLength(0);
  });

  it('lets a finance team lead change the status', async () => {
    authState.profile = profile({ email: 'lead@digosolution.com', org_role: 'team_lead' });
    await render();
    await click([...container.querySelectorAll('button')].find((b) => b.getAttribute('aria-label')?.includes('Bright')));
    await click(button('New bill'));
    await fillBill('Support plan');
    await click(button('Create bill'));
    const status = $<HTMLSelectElement>('select[aria-label="Payment status for DPB-2083-84-0001"]');
    await act(async () => setValue(status, 'paid'));
    await flush();
    expect(repo.snapshot().bills[0].payment_status).toBe('paid');
    // Paid bills are locked.
    expect(button('Edit')).toBeUndefined();
  });

  it('gives other departments no way to create bills', async () => {
    authState.profile = profile({ email: 'sales@digosolution.com', role: 'sales', department_code: 'sales', org_role: 'team_lead' });
    await render();
    await click([...container.querySelectorAll('button')].find((b) => b.getAttribute('aria-label')?.includes('Acme')));
    expect(button('New bill')).toBeUndefined();
    expect(repo.snapshot().bills).toHaveLength(0);
  });
});
