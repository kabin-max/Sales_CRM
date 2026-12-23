import { describe, expect, it } from 'vitest';
import type { Profile } from '@/types/crm';
import {
  buildBreadcrumbs,
  buildNavSections,
  findActiveNavItem,
  getQuickActions,
  navItemsFor,
  resolveNavViewer,
} from '@/lib/rbac';

const viewer = (role: string, org_role: Profile['org_role'], status: Profile['status'] = 'active') =>
  resolveNavViewer({ role, department_code: role, org_role, status } as Profile);

const DEPTS = ['sales', 'marketing', 'hr', 'finance', 'support'];
const VIEWERS = [
  ['admin', viewer('admin', 'admin')] as const,
  ...DEPTS.flatMap((d) => [
    [`${d} lead`, viewer(d, 'team_lead')] as const,
    [`${d} employee`, viewer(d, 'employee')] as const,
  ]),
];

const activeId = (v: ReturnType<typeof viewer>, path: string, search = '') =>
  findActiveNavItem(navItemsFor(v), path, search)?.id;

describe('navigation model', () => {
  it.each(VIEWERS)('%s: every permitted item appears in exactly one section, and nothing else does', (_label, v) => {
    const shown = buildNavSections(v).flatMap((s) => s.groups.flatMap((g) => g.items.map((i) => i.id)));
    expect([...shown].sort()).toEqual(navItemsFor(v).map((i) => i.id).sort());
    expect(new Set(shown).size).toBe(shown.length);
  });

  it.each(VIEWERS)('%s: opening a sidebar page highlights that page', (_label, v) => {
    for (const item of navItemsFor(v)) expect(activeId(v, item.path), item.path).toBe(item.id);
  });

  it('highlights one entry for nested, shared and drill-down pages', () => {
    const admin = viewer('admin', 'admin');
    expect(activeId(admin, '/hr/recruitment/jobs')).toBe('admin-hr-jobs');
    expect(activeId(admin, '/hr/recruitment/settings')).toBe('admin-hr-recruitment');
    expect(activeId(admin, '/leads/pipeline/abc')).toBe('admin-sales-leads');
    expect(activeId(admin, '/handoff', '?tab=accounts')).toBe('admin-finance-accounts-handoffs');
    expect(activeId(admin, '/handoff', '?tab=ops')).toBe('admin-support-ops-handoffs');
    expect(activeId(admin, '/admin/team-lead-view/hr')).toBe('admin-hr-dashboard');
    expect(activeId(viewer('sales', 'employee'), '/tasks')).toBe('sales-tasks');
    expect(activeId(viewer('finance', 'employee'), '/finance/partner-fields')).toBe('fin-partner-fields');
    expect(activeId(viewer('sales', 'team_lead'), '/hr/recruitment/approvals')).toBe('common-hiring');
    expect(activeId(viewer('sales', 'employee'), '/profile')).toBeUndefined();
  });

  it('builds breadcrumbs that lead back to the list a record came from', () => {
    const lead = viewer('support', 'team_lead');
    expect(buildBreadcrumbs(lead, '/support/tickets/1', '', 'Support Ticket Thread')).toEqual([
      { label: 'Support', to: '/support' },
      { label: 'Tickets', to: '/support/tickets' },
    ]);
    expect(buildBreadcrumbs(viewer('sales', 'employee'), '/tasks', '', 'Follow-ups & Tasks').map((c) => c.label)).toEqual(['Sales']);
    // A dashboard does not link to itself.
    expect(buildBreadcrumbs(viewer('admin', 'admin'), '/admin/hr/dashboard', '', 'HR')[0]).toEqual({
      label: 'Human Resources',
      to: undefined,
    });
  });

  it('offers only the quick actions each role may use', () => {
    const ids = (v: ReturnType<typeof viewer>) => getQuickActions(v).map((a) => a.id);
    expect(ids(viewer('sales', 'employee'))).toEqual(['new-lead', 'new-client', 'new-follow-up', 'daily-report', 'apply-leave']);
    expect(ids(viewer('support', 'employee'))).toEqual(['apply-leave']);
    expect(ids(viewer('marketing', 'employee'))).not.toContain('new-project');
    expect(ids(viewer('marketing', 'team_lead'))).toContain('new-project');
    const admin = ids(viewer('admin', 'admin'));
    expect(admin).toContain('new-employee');
    // Admin is read-only on the pipeline board and does not apply for leave here.
    expect(admin).not.toContain('new-lead');
    expect(admin).not.toContain('apply-leave');
    for (const d of DEPTS) expect(ids(viewer(d, 'team_lead'))).not.toContain('new-employee');
  });

  it('gives a deactivated profile no navigation and no quick actions', () => {
    const inactive = viewer('sales', 'employee', 'deactivated');
    expect(buildNavSections(inactive)).toEqual([]);
    expect(getQuickActions(inactive)).toEqual([]);
  });
});
