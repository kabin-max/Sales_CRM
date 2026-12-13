import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_PERMISSION_CODES } from '@/lib/rbac';
import { effectiveAccess, resolveCustomFieldPermissions } from '../../../supabase-crm/supabase/functions/_shared/policy.ts';
import { planTypeChange } from '../../../supabase-crm/supabase/functions/_shared/typeChange.ts';
import {
  checkRules,
  isSafeRegex,
  normalizePhone,
  normalizeRules,
  parseValue,
  resolveDateBound,
  suggestApiKey,
} from '../../../supabase-crm/supabase/functions/_shared/validators.ts';
import type { Actor, FieldType, OptionRow } from '../../../supabase-crm/supabase/functions/_shared/types.ts';

const root = process.cwd();
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

describe('custom fields never touch the shared Digo database', () => {
  it('no shared-project migration mentions the feature', () => {
    const dir = resolve(root, 'supabase/migrations');
    for (const name of readdirSync(dir)) {
      const sql = read(`supabase/migrations/${name}`).toLowerCase();
      expect(sql, name).not.toMatch(/crm_fields|custom_field|partner_field/);
    }
  });

  it('feature permission codes stay out of the shared PERMISSIONS list', () => {
    expect(ALL_PERMISSION_CODES.some((c) => String(c).startsWith('partner_field.'))).toBe(false);
  });

  it('partner lookup only issues GET requests', () => {
    const src = read('supabase-crm/supabase/functions/_shared/partnerLookup.ts');
    const methods = [...src.matchAll(/method:\s*'([A-Z]+)'/g)].map((m) => m[1]);
    expect(methods).toEqual(['GET']);
    expect(src).not.toMatch(/\b(insert|update|upsert|delete|rpc)\b\s*\(/i);
  });

  it('CRM-project migrations only create objects in the CRM-owned schemas (crm_fields, crm_billing)', () => {
    const dir = resolve(root, 'supabase-crm/supabase/migrations');
    for (const name of readdirSync(dir)) {
      const sql = read(`supabase-crm/supabase/migrations/${name}`)
        .replace(/--.*$/gm, '')
        .toLowerCase();
      for (const m of sql.matchAll(/create\s+(?:or\s+replace\s+)?(?:constraint\s+)?(?:unique\s+)?(table|function|index|trigger|schema)\s+(?:if\s+not\s+exists\s+)?([a-z0-9_."]+)/g)) {
        const [, kind, name2] = m;
        if (kind === 'index' || kind === 'trigger') continue; // named in-schema by the ON clause
        expect(/^(crm_fields|crm_billing)\b/.test(name2), `${name}: ${kind} ${name2}`).toBe(true);
      }
      expect(sql).not.toMatch(/\bpublic\.(profiles|partner_profiles|partner_)/);
    }
  });
});

describe('policy matrix', () => {
  const a = (department_code: string, org_role: Actor['org_role'], status = 'active'): Actor => ({
    profile_id: null, email: `${department_code}-${org_role}@x.com`, department_code, org_role, status,
  });
  it.each([
    ['admin', 'admin', [true, true, true, true, true]],
    ['sales', 'admin', [true, true, true, true, true]],
    ['finance', 'team_lead', [true, true, true, true, false]],
    ['finance', 'employee', [true, true, true, false, false]],
    ['accounts', 'employee', [true, true, true, false, false]],
    ['sales', 'team_lead', [false, false, false, false, false]],
    ['support', 'employee', [false, false, false, false, false]],
    ['hr', 'team_lead', [false, false, false, false, false]],
    ['marketing', 'employee', [false, false, false, false, false]],
  ] as const)('%s / %s', (dept, role, expected) => {
    const p = resolveCustomFieldPermissions(a(dept, role));
    expect([p.view, p.value_edit, p.create, p.manage, p.erase]).toEqual(expected);
  });

  it('inactive users get nothing, even admins', () => {
    const p = resolveCustomFieldPermissions(a('admin', 'admin', 'inactive'));
    expect(Object.values(p).every((v) => v === false)).toBe(true);
  });

  it('FLS: most restrictive override wins for Finance', () => {
    const fin = a('finance', 'employee');
    const perms = resolveCustomFieldPermissions(fin);
    expect(effectiveAccess(fin, perms, [])).toBe('edit');
    expect(effectiveAccess(fin, perms, [{ field_id: 'f', principal: 'dept:finance', level: 'read' }])).toBe('read');
    expect(
      effectiveAccess(fin, perms, [
        { field_id: 'f', principal: 'dept:finance', level: 'edit' },
        { field_id: 'f', principal: 'org_role:employee', level: 'hidden' },
      ]),
    ).toBe('hidden');
    // Override for another role does not apply.
    expect(effectiveAccess(fin, perms, [{ field_id: 'f', principal: 'dept:finance:team_lead', level: 'hidden' }])).toBe('edit');
  });
});

describe('validators', () => {
  it('suggests API keys', () => {
    expect(suggestApiKey('Credit Limit (NPR)')).toBe('credit_limit_npr');
    expect(suggestApiKey('2024 target')).toBe('target');
    expect(suggestApiKey('—')).toBe('field');
  });

  it('rejects risky regexes', () => {
    for (const bad of ['(a+)+', '(a*)*b', '(a|aa)+', '(\\d+)*x', '(.)\\1', 'x'.repeat(201), '([a-z]']) {
      expect(isSafeRegex(bad), bad).toBe(false);
    }
    for (const ok of ['^[A-Z]{2}\\d{6}$', '^\\d{9}$', '^(NP|IN)-\\d+$']) expect(isSafeRegex(ok), ok).toBe(true);
  });

  it('rejects rules that do not fit the type', () => {
    expect(() => normalizeRules('text', { min: 1 })).toThrow();
    expect(() => normalizeRules('number', { decimals: 7 })).toThrow();
    expect(() => normalizeRules('date', { min_date: 'tomorrow' })).toThrow();
    expect(normalizeRules('date', { min_date: 'today-7d', max_date: '2027-01-01' })).toEqual({ min_date: 'today-7d', max_date: '2027-01-01' });
  });

  it('parses and normalises values per type', () => {
    const f = (field_type: FieldType, validation = {}) => ({ field_type, validation, label: 'Field' });
    expect(parseValue(f('email'), [], ' Billing@Acme.COM ')).toBe('billing@acme.com');
    expect(parseValue(f('url'), [], 'https://acme.com/x')).toBe('https://acme.com/x');
    expect(() => parseValue(f('url'), [], 'javascript:alert(1)')).toThrow();
    expect(parseValue(f('phone'), [], '+977 (1) 555-1234')).toBe('+97715551234');
    expect(normalizePhone('12')).toBeNull();
    expect(parseValue(f('percent', { decimals: 1 }), [], '12.36')).toBe(12.4);
    expect(() => parseValue(f('date'), [], '2026-02-30')).toThrow();
    expect(parseValue(f('checkbox'), [], 'false')).toBe(false);
    expect(() => parseValue(f('text'), [], 'a\nb')).toThrow();
    expect(parseValue(f('multi_picklist'), [{ id: 'o1' } as OptionRow], ['o1', 'o1'])).toEqual(['o1']);
  });

  it('resolves relative dates in Kathmandu time', () => {
    const now = new Date('2026-12-31T18:30:00Z'); // 2027-01-01 00:15 in Kathmandu
    expect(resolveDateBound('today', now)).toBe('2027-01-01');
    expect(resolveDateBound('today+30d', now)).toBe('2027-01-31');
    expect(resolveDateBound('today-1d', now)).toBe('2026-12-31');
    expect(checkRules({ field_type: 'date', validation: { max_date: 'today' }, label: 'Due' }, '2027-01-02', now)).toMatch(/on or before/);
  });
});

describe('type change matrix', () => {
  const opts: OptionRow[] = [
    { id: 'o1', field_id: 'f', label: 'Gold', sort_order: 0, is_active: true, is_default: false, created_at: '' },
    { id: 'o2', field_id: 'f', label: 'Silver', sort_order: 1, is_active: true, is_default: false, created_at: '' },
  ];
  const plan = (from: FieldType, value: unknown, to: FieldType) =>
    planTypeChange({ field_type: from, validation: {} }, opts, value as never, to);

  it.each([
    ['text', 'hello', 'long_text', true],
    ['long_text', 'a\nb', 'text', false],
    ['text', 'a@b.co', 'email', true],
    ['text', 'not mail', 'email', false],
    ['email', 'a@b.co', 'text', true],
    ['text', '1,250.5', 'number', true],
    ['text', 'abc', 'number', false],
    ['number', 3.14159, 'currency', true],
    ['number', 5, 'text', true],
    ['picklist', 'o1', 'text', true],
    ['picklist', 'o1', 'multi_picklist', true],
    ['multi_picklist', ['o1'], 'picklist', true],
    ['multi_picklist', ['o1', 'o2'], 'picklist', false],
    ['multi_picklist', ['o1'], 'text', false],
    ['date', '2026-01-01', 'text', false],
    ['text', '2026-01-01', 'date', false],
    ['checkbox', true, 'text', false],
    ['number', 1, 'checkbox', false],
  ] as const)('%s(%j) → %s allowed=%s', (from, value, to, ok) => {
    expect(plan(from, value, to).ok).toBe(ok);
  });

  it('allows anything when empty, including an unchecked checkbox', () => {
    expect(plan('date', null, 'number').ok).toBe(true);
    expect(plan('checkbox', false, 'text').ok).toBe(true);
    expect(plan('multi_picklist', [], 'date').ok).toBe(true);
  });

  it('rounds numbers to the target precision and says so', () => {
    const r = plan('number', 3.14159, 'currency');
    expect(r.ok && r.value).toBe(3.14);
    expect(r.ok && r.note).toMatch(/rounded/);
  });
});
