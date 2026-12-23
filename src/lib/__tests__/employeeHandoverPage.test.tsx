import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Client, Profile } from '@/types/crm';

const authState: { profile: Profile | null } = { profile: null };
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: authState.profile, profile: authState.profile }),
}));
vi.mock('../../context/AuthContext', () => ({
  useAuth: () => ({ user: authState.profile, profile: authState.profile }),
}));

import { EmployeeHandoverPage } from '@/pages/team/EmployeeHandoverPage';
import { HandoverBadge, resetHandoverMarks } from '@/components/handover/HandoverBadge';
import { crmHandover } from '@/lib/handover/crmHandover';
import { ToastProvider } from '@/context/ToastContext';
import { crmStore, loadLocalDb, saveLocalDb, setAuthenticatedActorProfile } from '@/lib/crmStore';
import { createEmptyDatabaseState } from '@/lib/seedData';

const NOW = new Date().toISOString();
const person = (id: string, orgRole: Profile['org_role']): Profile => ({
  id,
  email: `${id}@digosolution.com`,
  full_name: id === 'lead' ? 'Tara Lead' : id === 'leaver' ? 'Lee Leaver' : 'Asha Receiver',
  role: 'sales',
  department_code: 'sales',
  org_role: orgRole,
  status: 'active',
  created_at: NOW,
  updated_at: NOW,
});

let root: Root | null = null;
let container: HTMLDivElement;

async function flush() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

function select(label: string, value: string) {
  const el = container.querySelector(`select[aria-label="${label}"]`) as HTMLSelectElement;
  expect(el).toBeTruthy();
  act(() => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function clickButton(text: string) {
  const btn = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
  expect(btn, `button "${text}"`).toBeTruthy();
  act(() => {
    btn!.click();
  });
}

describe('Employee Handover page', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await crmStore.resetLocalDb();
    const db = createEmptyDatabaseState();
    db.profiles = [person('lead', 'team_lead'), person('leaver', 'employee'), person('asha', 'employee')];
    db.clients = [
      {
        id: 'c1',
        owner_id: 'leaver',
        contact_name: 'Ram',
        company_name: 'Himal Traders',
        phone: '9800000000',
        phone_normalized: null,
        email: 'ram@example.com',
        email_normalized: null,
        is_deleted: false,
        created_at: NOW,
        updated_at: NOW,
      } as unknown as Client,
    ];
    saveLocalDb(db);
    authState.profile = db.profiles[0];
    setAuthenticatedActorProfile(db.profiles[0]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container.remove();
  });

  it('shows the employee’s work and hands it over', async () => {
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/team/handover?employee=leaver']}>
          <ToastProvider>
            <EmployeeHandoverPage />
          </ToastProvider>
        </MemoryRouter>
      );
    });
    await flush();

    expect(container.textContent).toContain('Lee Leaver');
    expect(container.textContent).toContain('Himal Traders');
    // The departing employee is not offered as a receiver.
    const options = [...container.querySelectorAll('select[aria-label="Receiver for all items"] option')].map(
      (o) => o.textContent
    );
    expect(options).toContain('Asha Receiver');
    expect(options).not.toContain('Lee Leaver');

    select('Receiver for all items', 'asha');
    clickButton('Assign all');
    expect(container.textContent).toContain('1 of 1 item assigned');
    clickButton('Review handover');
    expect(container.textContent).toContain('Confirm handover');
    await act(async () => {
      [...container.querySelectorAll('button')].find((b) => b.textContent === 'Hand over')!.click();
    });
    await flush();

    const db = loadLocalDb();
    expect(db.clients[0].owner_id).toBe('asha');
    expect(db.handovers).toHaveLength(1);
    expect(container.textContent).toContain('Nothing open is assigned to Lee Leaver');
  });
  it('marks handed-over records with an H for their new owner only', async () => {
    resetHandoverMarks();
    const h = await crmHandover.apply(authState.profile!, {
      fromUserId: 'leaver',
      assignments: [{ kind: 'client', record_id: 'c1', to_user_id: 'asha' }],
      externalItems: [],
      reason: 'Leaving',
      draftClientIntro: false,
    });
    await act(async () => {
      root!.render(
        <>
          <HandoverBadge table="clients" recordId="c1" ownerId="asha" />
          <span id="old-owner">
            <HandoverBadge table="clients" recordId="c1" ownerId="leaver" />
          </span>
        </>
      );
    });
    await flush();

    const badge = container.querySelector('[data-testid="handover-badge-c1"]');
    expect(badge?.textContent).toBe('H');
    expect(badge?.getAttribute('aria-label')).toMatch(/^Handed over from Lee Leaver on /);
    expect(container.querySelectorAll('[data-testid="handover-badge-c1"]')).toHaveLength(1);
    expect(container.querySelector('#old-owner')?.textContent).toBe('');

    // Undo takes the mark away (the undo refreshes open screens).
    await act(async () => {
      await crmHandover.undo(authState.profile!, h.id);
    });
    await flush();
    expect(container.querySelector('[data-testid="handover-badge-c1"]')).toBeNull();
  });
});
