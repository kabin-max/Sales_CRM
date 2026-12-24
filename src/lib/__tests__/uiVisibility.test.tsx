/** Shared UI behaviour behind the 24 December 2026 visibility report (UI-01, 02, 05, 10, 13, 17, 21, 24, 27, 29). */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  current: { id: 'u1', role: 'sales', department_code: 'sales', org_role: 'employee', status: 'active' } as Record<string, unknown>,
}));
const upsertDepartmentTarget = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: auth.current, profile: auth.current }),
  useOptionalAuth: () => ({ user: auth.current, profile: auth.current }),
}));
vi.mock('@/lib/crmStore', () => ({ crmStore: { upsertDepartmentTarget } }));

import { ToastProvider } from '@/context/ToastContext';
import { ActionMenu, placeMenu } from '@/components/common/ActionMenu';
import { Field, FormError, Modal } from '@/pages/hr/recruitment/ui';
import { AdminListPage } from '@/components/admin/AdminListPage';
import { AdminTargetModal } from '@/components/admin/AdminTargetModal';
import { AdminGuard } from '@/components/auth/AdminGuard';
import { TaskFormModal } from '@/components/marketing/DmForms';
import { CustomFieldDrawer } from '@/components/finance/customFields/CustomFieldDrawer';
import type { AdminModuleConfig } from '@/lib/adminList/types';
import type { CustomFieldClient, FieldView } from '@/lib/customFields/client';
import type { DmProject } from '@/types/marketing';

let container: HTMLDivElement;
let root: Root;

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
async function render(node: React.ReactNode) {
  await act(async () => {
    root.render(<MemoryRouter><ToastProvider>{node}</ToastProvider></MemoryRouter>);
  });
  await flush();
}
const button = (text: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text || b.getAttribute('aria-label') === text)!;
const click = async (el: Element) => {
  await act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
  await flush();
};
const type = (el: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const toasts = () => document.querySelector('[aria-live="polite"]')!.textContent ?? '';

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  upsertDepartmentTarget.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('placeMenu', () => {
  const menu = { width: 176, height: 200 };
  const phone = { width: 390, height: 844 };
  it('opens below and right-aligned when there is room', () => {
    expect(placeMenu({ top: 100, bottom: 130, right: 380 }, menu, phone)).toEqual({ top: 136, left: 204 });
  });
  it('opens upward near the bottom', () => {
    expect(placeMenu({ top: 780, bottom: 810, right: 380 }, menu, phone).top).toBe(574);
  });
  it('shifts sideways instead of leaving the screen', () => {
    expect(placeMenu({ top: 100, bottom: 130, right: 60 }, menu, phone).left).toBe(8);
  });
  it('stays on screen when it fits neither above nor below', () => {
    const { top } = placeMenu({ top: 120, bottom: 150, right: 380 }, menu, { width: 390, height: 300 });
    expect(top).toBeGreaterThanOrEqual(8);
    expect(top + menu.height).toBeLessThanOrEqual(300);
  });
});

describe('ActionMenu', () => {
  it('renders outside its row, runs the item and closes', async () => {
    const onPick = vi.fn();
    await render(
      <div data-testid="row" style={{ opacity: 0.6 }}>
        <ActionMenu aria-label="Actions" trigger="..." triggerClassName="">
          <button type="button" role="menuitem" onClick={onPick}>Activate User</button>
        </ActionMenu>
      </div>,
    );
    await click(button('Actions'));
    const menu = document.querySelector('[role="menu"]')!;
    expect(menu.closest('[data-testid="row"]')).toBeNull();
    await click(button('Activate User'));
    expect(onPick).toHaveBeenCalledOnce();
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
  it('closes on Escape without closing the pop-up around it', async () => {
    const onClose = vi.fn();
    await render(
      <Modal open title="Box" onClose={onClose}>
        <ActionMenu aria-label="Actions" trigger="..." triggerClassName=""><button role="menuitem">One</button></ActionMenu>
      </Modal>,
    );
    await click(button('Actions'));
    await act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('form errors', () => {
  it('show outside the scrolling body and bring the first field error into view', async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this); };
    const view = (error: string | null) => (
      <Modal open title="Form" onClose={() => undefined} footer={<button>Save</button>}>
        <FormError message={error} />
        <Field label="Name" error={error ? 'Required' : undefined}><input /></Field>
      </Modal>
    );
    await render(view(null));
    await render(view('Check the highlighted fields.'));
    const alert = document.querySelector('[role="alert"]')!;
    expect(alert.textContent).toBe('Check the highlighted fields.');
    expect(alert.closest('.crm-modal-body')).toBeNull();
    expect(alert.closest('.crm-modal')).not.toBeNull();
    expect(scrolled.at(-1)?.textContent).toBe('Required');
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });
});

describe('admin record actions', () => {
  type Row = { id: string; status: string };
  const setup = (run: (db: Row[]) => Promise<void>) => {
    const db: Row[] = [{ id: 'l1', status: 'pending' }];
    const config = {
      id: 'workspace-leave',
      title: 'Leave',
      description: '',
      columns: [{ key: 'status', label: 'Status', render: (r: Row) => `status:${r.status}` }],
      load: async () => ({ rows: db.map((r) => ({ ...r })), total: 1, page: 1, pageSize: 100, summary: [] }),
      actions: [{ id: 'approve', label: 'Approve', successMessage: 'Leave approved', isVisible: (r: Row) => r.status === 'pending', run: () => run(db) }],
    } as unknown as AdminModuleConfig<Row>;
    return <AdminListPage config={config} />;
  };
  it('confirms success and refreshes the open record', async () => {
    await render(setup(async (db) => { db[0].status = 'approved'; }));
    await click(button('View'));
    await click(button('Approve'));
    await flush();
    expect(toasts()).toContain('Leave approved');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('status:approved');
    expect(button('Approve')).toBeUndefined();
  });
  it('reports a failure and keeps the record open', async () => {
    await render(setup(async () => { throw new Error('Server is down'); }));
    await click(button('View'));
    await click(button('Approve'));
    await flush();
    expect(toasts()).toContain('Server is down');
    expect(button('Approve').disabled).toBe(false);
  });
});

describe('typed text and stored values', () => {
  it('Create Task keeps typed text when project data refreshes', async () => {
    const project = (): DmProject => ({ id: 'p1', key: 'SEO', name: 'SEO', member_ids: [], owner_id: null }) as unknown as DmProject;
    const view = () => (
      <TaskFormModal open projects={[project()]} defaultProjectId="p1" members={[]} isLead onClose={() => undefined} onSubmit={async () => true} />
    );
    await render(view());
    await type(document.querySelector<HTMLInputElement>('#dm-task-title')!, 'Half-written title');
    await render(view());
    expect(document.querySelector<HTMLInputElement>('#dm-task-title')!.value).toBe('Half-written title');
  });

  it('a department target needs a value', async () => {
    await render(
      <AdminTargetModal isOpen mode={{ type: 'department', departmentSlug: 'sales' }} periodType="month" periodStart="2026-12-01" onClose={() => undefined} onSaved={() => undefined} />,
    );
    await act(async () => { document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush();
    expect(upsertDepartmentTarget).not.toHaveBeenCalled();
    expect(toasts()).toContain('Enter a target value.');
  });

  const field = { id: 'f1', label: 'Limit', api_key: 'limit', field_type: 'text', version: 3, options: [], validation: {}, access_rules: [], value: null, default_value: null } as unknown as FieldView;
  const saveAfterAccess = async (versionAfterAccess: number) => {
    const update = vi.fn(async () => field);
    const client = { setAccess: async () => ({ ...field, version: versionAfterAccess }), update } as unknown as CustomFieldClient;
    await render(
      <CustomFieldDrawer mode="edit" field={field} partner={{ id: 'p', company_name: 'Acme' }} client={client} canManage onClose={() => undefined} onSaved={() => undefined} />,
    );
    await click(button('Save access'));
    await act(async () => { document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    await flush();
    return (update.mock.calls[0] as unknown as [string, { expected_version: number }])[1].expected_version;
  };
  it('saving a field after saving its access uses the new version', async () => {
    expect(await saveAfterAccess(4)).toBe(4);
  });
  it("still detects another person's change made before the access save", async () => {
    expect(await saveAfterAccess(5)).toBe(3);
  });
});

describe('AdminGuard', () => {
  it('says why the user was redirected', async () => {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/admin/team']}>
          <ToastProvider>
            <Routes>
              <Route path="/admin/team" element={<AdminGuard>secret</AdminGuard>} />
              <Route path="*" element={<p>home</p>} />
            </Routes>
          </ToastProvider>
        </MemoryRouter>,
      );
    });
    expect(container.textContent).toContain('home');
    expect(container.textContent).not.toContain('secret');
    expect(toasts()).toContain("You don't have access to that page");
  });
});
