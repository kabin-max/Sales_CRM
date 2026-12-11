import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '@/types/crm';

const authState: { profile: Profile | null } = { profile: null };

vi.mock('@/context/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAuth: () => ({ user: authState.profile, profile: authState.profile, isLoading: false, loading: false }),
}));

import { ToastProvider } from '@/context/ToastContext';
import { PartnerCustomFieldsTab } from '@/components/finance/customFields/PartnerCustomFieldsTab';
import { __setCustomFieldTransportForTests } from '@/lib/customFields/client';
import { MemoryCustomFieldRepo } from '../../../supabase-crm/supabase/functions/_shared/memoryRepo.ts';

const P1 = { id: '11111111-1111-4111-8111-111111111111', company_name: 'Acme Traders' };
const P2 = { id: '22222222-2222-4222-8222-222222222222', company_name: 'Bright Imports' };

const profile = (over: Partial<Profile>): Profile => ({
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
} as Profile);

let container: HTMLDivElement;
let root: Root;

const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};

function setValue(el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}

const byText = (text: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent?.trim().includes(text)) as HTMLButtonElement | undefined;

async function render() {
  await act(async () => {
    root.render(
      <ToastProvider>
        <PartnerCustomFieldsTab partner={P1} partners={[P1, P2]} />
      </ToastProvider>,
    );
  });
  await flush();
}

describe('PartnerCustomFieldsTab', () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    __setCustomFieldTransportForTests('memory', new MemoryCustomFieldRepo());
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    __setCustomFieldTransportForTests(null);
  });

  it('lets Finance add a field and edit its value inline', async () => {
    authState.profile = profile({});
    await render();
    expect(container.textContent).toContain('No custom fields yet');

    await act(async () => byText('Add field')!.click());
    const label = document.getElementById('cf-label') as HTMLInputElement;
    await act(async () => setValue(label, 'Credit limit'));
    expect((document.querySelector('[aria-label="API key"]') as HTMLInputElement).value).toBe('credit_limit');
    await act(async () => setValue(document.getElementById('cf-type') as HTMLSelectElement, 'currency'));
    await act(async () => setValue(document.getElementById('cf-value') as HTMLInputElement, '250000'));
    await act(async () => byText('Create field')!.click());
    await flush();

    expect(document.getElementById('cf-label')).toBeNull(); // drawer closed
    expect(container.textContent).toContain('Credit limit');
    expect(container.textContent).toContain('NPR 250,000');

    await act(async () => (container.querySelector('[aria-label="Edit value of Credit limit"]') as HTMLButtonElement).click());
    const inline = container.querySelector('input[inputmode="decimal"]') as HTMLInputElement;
    await act(async () => setValue(inline, '300000'));
    await act(async () => byText('Save')!.click());
    await flush();
    expect(container.textContent).toContain('NPR 300,000');
  });

  it('shows the server error next to the field', async () => {
    authState.profile = profile({});
    await render();
    await act(async () => byText('Add field')!.click());
    await act(async () => byText('Create field')!.click());
    await flush();
    expect(document.body.textContent).toContain('Enter a field name.');
  });

  it('does not offer Add field to other departments', async () => {
    authState.profile = profile({ email: 'sales@digosolution.com', role: 'sales', department_code: 'sales', org_role: 'team_lead' });
    await render();
    expect(byText('Add field')).toBeUndefined();
    expect(container.textContent).toContain('There are no custom fields you can see');
  });
});
