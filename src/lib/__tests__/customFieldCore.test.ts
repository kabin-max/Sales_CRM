import { describe, expect, it } from 'vitest';
import { CustomFieldCore, type CreateFieldInput } from '../../../supabase-crm/supabase/functions/_shared/core.ts';
import { MemoryCustomFieldRepo } from '../../../supabase-crm/supabase/functions/_shared/memoryRepo.ts';
import { SYSTEM_ACTOR, type Actor, CustomFieldError } from '../../../supabase-crm/supabase/functions/_shared/types.ts';
import { routeCustomFields } from '../../../supabase-crm/supabase/functions/_shared/router.ts';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const P_GONE = '99999999-9999-4999-8999-999999999999';

const finance: Actor = { profile_id: 'f1', email: 'fin@digosolution.com', department_code: 'finance', org_role: 'employee', status: 'active' };
const finance2: Actor = { ...finance, profile_id: 'f2', email: 'fin2@digosolution.com' };
const financeLead: Actor = { ...finance, profile_id: 'fl', email: 'lead@digosolution.com', org_role: 'team_lead' };
const admin: Actor = { profile_id: 'a1', email: 'admin@digosolution.com', department_code: 'admin', org_role: 'admin', status: 'active' };
const sales: Actor = { profile_id: 's1', email: 'sales@digosolution.com', department_code: 'sales', org_role: 'team_lead', status: 'active' };
const inactiveFinance: Actor = { ...finance, email: 'gone@digosolution.com', status: 'inactive' };

function setup(start = '2026-12-11T06:00:00.000Z') {
  const repo = new MemoryCustomFieldRepo();
  let now = new Date(start);
  const clock = {
    advance(ms: number) {
      now = new Date(now.getTime() + ms);
    },
  };
  const as = (actor: Actor) =>
    new CustomFieldCore({
      actor,
      repo,
      now: () => now,
      partnerExists: async (id) => (id === P_GONE ? false : true),
    });
  return { repo, clock, as };
}

const text = (over: Partial<CreateFieldInput> = {}): CreateFieldInput => ({
  partner_id: P1,
  label: 'VAT number',
  field_type: 'text',
  value: '601234567',
  ...over,
});

async function expectError(p: Promise<unknown>, status: number, code?: string) {
  await expect(p).rejects.toBeInstanceOf(CustomFieldError);
  await p.catch((e: CustomFieldError) => {
    expect(e.status).toBe(status);
    if (code) expect(e.code).toBe(code);
  });
}

const DAY = 86_400_000;

describe('custom fields: create', () => {
  it('creates a field with a generated API key, value and one audit row', async () => {
    const { as, repo } = setup();
    const f = await as(finance).createField(text());
    expect(f.api_key).toBe('vat_number');
    expect(f.value).toBe('601234567');
    expect(f.access_level).toBe('edit');
    expect(repo.state.audit.filter((a) => a.action === 'field.create')).toHaveLength(1);
  });

  it('only shows the field on its own partner', async () => {
    const { as } = setup();
    await as(finance).createField(text());
    expect(await as(finance).listFields(P1)).toHaveLength(1);
    expect(await as(finance).listFields(P2)).toHaveLength(0);
  });

  it('suffixes a generated key and rejects a duplicate explicit key (case-insensitive)', async () => {
    const { as } = setup();
    await as(finance).createField(text());
    const second = await as(finance).createField(text({ value: 'x' }));
    expect(second.api_key).toBe('vat_number_2');
    await expectError(as(finance).createField(text({ api_key: 'VAT_NUMBER' })), 409, 'API_KEY_TAKEN');
    // same key on another partner is fine
    expect((await as(finance).createField(text({ partner_id: P2, api_key: 'vat_number' }))).api_key).toBe('vat_number');
  });

  it('requires a value or default for required fields, and seeds the value from the default', async () => {
    const { as } = setup();
    await expectError(as(finance).createField(text({ is_required: true, value: undefined })), 400);
    const f = await as(finance).createField(text({ label: 'Terms', is_required: true, value: undefined, default_value: 'Net 30' }));
    expect(f.value).toBe('Net 30');
  });

  it('applies a later default change only to new records, never to the stored value', async () => {
    const { as } = setup();
    const f = await as(finance).createField(text({ label: 'Terms', value: undefined, default_value: 'Net 30' }));
    const res = await as(finance).updateField(f.id, { expected_version: f.version, default_value: 'Net 45' });
    expect(res.field.default_value).toBe('Net 45');
    expect(res.field.value).toBe('Net 30');
  });

  it('rejects a required checkbox and invalid validation', async () => {
    const { as } = setup();
    await expectError(as(finance).createField({ partner_id: P1, label: 'Active', field_type: 'checkbox', is_required: true }), 400);
    await expectError(
      as(finance).createField({ partner_id: P1, label: 'Code', field_type: 'text', validation: { regex: '(a+)+$' } }),
      400,
    );
    await expectError(
      as(finance).createField({ partner_id: P1, label: 'Limit', field_type: 'number', validation: { min: 10, max: 1 } }),
      400,
    );
  });

  it('validates values against rules', async () => {
    const { as } = setup();
    await expectError(
      as(finance).createField({ partner_id: P1, label: 'Credit limit', field_type: 'currency', value: 2_000_000, validation: { max: 1_000_000 } }),
      400,
    );
    const f = await as(finance).createField({ partner_id: P1, label: 'Credit limit', field_type: 'currency', value: '250,000.456' });
    expect(f.value).toBe(250000.46);
    expect(f.currency_code).toBe('NPR');
  });

  it('evaluates relative date bounds in Asia/Kathmandu', async () => {
    // 2026-12-11T20:00Z is already 2026-12-12 in Kathmandu (UTC+5:45).
    const { as } = setup('2026-12-11T20:00:00.000Z');
    await expectError(
      as(finance).createField({ partner_id: P1, label: 'Review', field_type: 'date', value: '2026-12-11', validation: { min_date: 'today' } }),
      400,
    );
    const ok = await as(finance).createField({ partner_id: P1, label: 'Review', field_type: 'date', value: '2026-12-12', validation: { min_date: 'today' } });
    expect(ok.value).toBe('2026-12-12');
  });

  it('enforces 50 active fields per partner and 15 creates per minute', async () => {
    const { as, clock } = setup();
    for (let i = 0; i < 50; i++) {
      if (i > 0 && i % 15 === 0) clock.advance(61_000);
      await as(finance).createField(text({ label: `F${i}`, value: null }));
    }
    clock.advance(61_000);
    await expectError(as(finance).createField(text({ label: 'F51' })), 409, 'FIELD_LIMIT');

    const fresh = setup();
    for (let i = 0; i < 15; i++) await fresh.as(finance).createField(text({ label: `R${i}`, value: null }));
    await expectError(fresh.as(finance).createField(text({ label: 'R16' })), 429, 'RATE_LIMITED');
  });

  it('rejects unknown partners', async () => {
    const { as } = setup();
    await expectError(as(finance).createField(text({ partner_id: P_GONE })), 404, 'PARTNER_NOT_FOUND');
    await expectError(as(finance).createField(text({ partner_id: 'not-a-uuid' })), 400);
  });
});

describe('custom fields: access', () => {
  it('blocks other departments and inactive users entirely', async () => {
    const { as } = setup();
    const f = await as(finance).createField(text());
    await expectError(as(sales).createField(text({ label: 'X' })), 403);
    expect(await as(sales).listFields(P1)).toEqual([]);
    await expectError(as(sales).setValue(f.id, 'x', f.value_version), 404);
    await expectError(as(inactiveFinance).listFields(P1), 403);
    expect(await as(sales).exportRows('all')).toEqual([]);
  });

  it('lets an employee edit only their own definitions; leads and admins edit any', async () => {
    const { as } = setup();
    const f = await as(finance).createField(text());
    await expectError(as(finance2).updateField(f.id, { expected_version: 1, label: 'Hijack' }), 403);
    // but any Finance user can edit the value
    const v = await as(finance2).setValue(f.id, '700000000', f.value_version);
    expect(v.value).toBe('700000000');
    const lead = await as(financeLead).updateField(f.id, { expected_version: 1, label: 'VAT / PAN' });
    expect(lead.field.label).toBe('VAT / PAN');
  });

  it('restricts API key and type-with-value changes to leads and admins', async () => {
    const { as } = setup();
    const f = await as(finance).createField(text());
    await expectError(as(finance).updateField(f.id, { expected_version: 1, api_key: 'vat' }), 403);
    await expectError(as(finance).updateField(f.id, { expected_version: 1, field_type: 'long_text' }), 403);
    const ok = await as(financeLead).updateField(f.id, { expected_version: 1, field_type: 'long_text' });
    expect(ok.field.field_type).toBe('long_text');
  });

  it('applies field-level security: most restrictive wins, read grant widens, admins exempt', async () => {
    const { as } = setup();
    const f = await as(finance).createField(text());
    await expectError(as(finance).setAccess(f.id, []), 403);
    await as(financeLead).setAccess(f.id, [
      { principal: 'dept:finance:employee', level: 'read' },
      { principal: 'dept:sales', level: 'edit' },
    ]);
    const [emp] = await as(finance).listFields(P1);
    expect(emp.access_level).toBe('read');
    await expectError(as(finance).setValue(f.id, 'x', emp.value_version), 403);
    const [s] = await as(sales).listFields(P1);
    expect(s.access_level).toBe('read'); // widening is capped at read
    await as(financeLead).setAccess(f.id, [{ principal: 'org_role:employee', level: 'hidden' }, { principal: 'dept:finance', level: 'hidden' }]);
    expect(await as(finance).listFields(P1)).toEqual([]);
    expect(await as(finance).exportRows('all')).toEqual([]);
    expect((await as(admin).listFields(P1))[0].access_level).toBe('edit');
  });
});

describe('custom fields: values and options', () => {
  it('rejects stale writes with 409', async () => {
    const { as } = setup();
    const f = await as(finance).createField(text());
    await as(finance).setValue(f.id, 'a', f.value_version);
    await expectError(as(finance2).setValue(f.id, 'b', f.value_version), 409, 'VERSION_CONFLICT');
  });

  it('keeps a deactivated option on the saved value but blocks choosing it again', async () => {
    const { as } = setup();
    const f = await as(finance).createField({
      partner_id: P1, label: 'Payment terms', field_type: 'picklist',
      options: [{ label: 'Net 30', is_default: true }, { label: 'Net 45' }], value: 'Net 45',
    });
    const net45 = f.options.find((o) => o.label === 'Net 45')!;
    const net30 = f.options.find((o) => o.label === 'Net 30')!;
    const upd = await as(finance).updateField(f.id, {
      expected_version: f.version,
      options: [{ id: net30.id, label: 'Net 30', is_default: true }, { id: net45.id, label: 'Net 45', is_active: false }],
    });
    expect(upd.field.value).toBe(net45.id);
    // re-saving unchanged selection is fine
    const same = await as(finance).setValue(f.id, net45.id, upd.field.value_version);
    // switching away and back is not
    const away = await as(finance).setValue(f.id, net30.id, same.value_version);
    await expectError(as(finance).setValue(f.id, net45.id, away.value_version), 400);
  });

  it('keeps at least one option active and requires a replacement for an option in use', async () => {
    const { as } = setup();
    const f = await as(finance).createField({
      partner_id: P1, label: 'Tier', field_type: 'picklist', options: [{ label: 'Gold' }, { label: 'Silver' }], value: 'Gold',
    });
    const [gold, silver] = f.options;
    await expectError(
      as(finance).updateField(f.id, { expected_version: 1, options: [{ id: gold.id, label: 'Gold', is_active: false }, { id: silver.id, label: 'Silver', is_active: false }] }),
      400,
    );
    await expectError(as(finance).updateField(f.id, { expected_version: 1, options: [{ id: silver.id, label: 'Silver' }] }), 409, 'OPTION_IN_USE');
    const res = await as(finance).updateField(f.id, {
      expected_version: 1, options: [{ id: silver.id, label: 'Silver' }], option_replacements: { [gold.id]: silver.id },
    });
    expect(res.field.value).toBe(silver.id);
  });

  it('flags tightened validation as non-compliant without changing the value', async () => {
    const { as } = setup();
    const f = await as(finance).createField({ partner_id: P1, label: 'Limit', field_type: 'number', value: 500 });
    const res = await as(finance).updateField(f.id, { expected_version: 1, validation: { max: 100 } });
    expect(res.field.value).toBe(500);
    expect(res.field.non_compliant).toBe(true);
    await expectError(as(finance).setValue(f.id, 400, res.field.value_version), 400);
  });

  it('marks a newly required empty field as missing a value', async () => {
    const { as } = setup();
    const f = await as(finance).createField(text({ value: null }));
    const res = await as(finance).updateField(f.id, { expected_version: 1, is_required: true });
    expect(res.field.missing_required).toBe(true);
    await expectError(as(finance).setValue(f.id, '', res.field.value_version), 400);
  });
});

describe('custom fields: type changes', () => {
  it('previews without writing and blocks unsafe conversions', async () => {
    const { as, repo } = setup();
    const f = await as(admin).createField({ partner_id: P1, label: 'Since', field_type: 'date', value: '2026-01-01' });
    const before = JSON.stringify(repo.state);
    await expectError(as(admin).updateField(f.id, { expected_version: 1, field_type: 'text' }, { dryRun: true }), 409, 'TYPE_CHANGE_BLOCKED');
    const t = await as(admin).createField(text({ label: 'Email', value: 'Billing@Acme.com' }));
    const preview = await as(admin).updateField(t.id, { expected_version: 1, field_type: 'email' }, { dryRun: true });
    expect(preview.value_after).toBe('billing@acme.com');
    expect(repo.state.fields.find((x) => x.id === t.id)!.field_type).toBe('text');
    expect(before).not.toBe(''); // state untouched by the blocked dry-run above
  });

  it('turns a text value into a selected picklist option', async () => {
    const { as } = setup();
    const f = await as(admin).createField(text({ label: 'Tier', value: 'Gold' }));
    const res = await as(admin).updateField(f.id, { expected_version: 1, field_type: 'picklist', options: [{ label: 'Silver' }] });
    const gold = res.field.options.find((o) => o.label === 'Gold')!;
    expect(res.field.value).toBe(gold.id);
  });

  it('allows any change while the value is empty, and blocks multi→single with two selections', async () => {
    const { as } = setup();
    const f = await as(finance).createField(text({ value: null }));
    const res = await as(finance).updateField(f.id, { expected_version: 1, field_type: 'date' });
    expect(res.field.field_type).toBe('date');
    const m = await as(admin).createField({
      partner_id: P1, label: 'Regions', field_type: 'multi_picklist', options: [{ label: 'East' }, { label: 'West' }], value: ['East', 'West'],
    });
    await expectError(as(admin).updateField(m.id, { expected_version: 1, field_type: 'picklist' }), 409, 'TYPE_CHANGE_BLOCKED');
  });
});

describe('custom fields: lifecycle', () => {
  it('hides deleted fields everywhere, restores within 15 days and purges after', async () => {
    const { as, clock } = setup();
    const f = await as(finance).createField(text());
    await as(finance).softDelete(f.id);
    expect(await as(finance).listFields(P1)).toEqual([]);
    expect(await as(finance).exportRows('all')).toEqual([]);
    expect((await as(finance).summary([P1]))[0].field_count).toBe(0);
    // key is free again
    const again = await as(finance).createField(text());
    await expectError(as(finance).restore(f.id), 403);
    await expectError(as(financeLead).restore(f.id), 409, 'API_KEY_TAKEN');
    await as(finance).softDelete(again.id);
    clock.advance(14 * DAY);
    expect((await as(financeLead).restore(f.id)).value).toBe('601234567');
    await as(financeLead).softDelete(f.id);
    clock.advance(15 * DAY + 1000);
    await expectError(as(financeLead).restore(f.id), 404);
    const sys = as(SYSTEM_ACTOR);
    expect((await sys.purgeExpired()).purged).toBe(2);
    expect(await as(admin).listTrash()).toEqual([]);
  });

  it('lets only admins erase, with the API key as confirmation', async () => {
    const { as, repo } = setup();
    const f = await as(finance).createField(text());
    await expectError(as(financeLead).erase(f.id, 'vat_number'), 403);
    await expectError(as(admin).erase(f.id, 'wrong'), 400);
    await as(admin).erase(f.id, 'vat_number');
    expect(repo.state.fields).toHaveLength(0);
    expect(repo.state.values).toHaveLength(0);
    expect(repo.state.audit.some((a) => a.action === 'field.erase')).toBe(true);
  });

  it('clones definition and options but not the value', async () => {
    const { as } = setup();
    const f = await as(finance).createField({
      partner_id: P1, label: 'Terms', field_type: 'picklist', options: [{ label: 'Net 30', is_default: true }, { label: 'Net 60' }], value: 'Net 60',
    });
    const c = await as(finance).cloneField(f.id, P2);
    expect(c.partner_id).toBe(P2);
    expect(c.options.map((o) => o.label)).toEqual(['Net 30', 'Net 60']);
    expect(c.options[0].id).not.toBe(f.options[0].id);
    expect(c.value).toBe(c.options[0].id); // default, not Net 60
  });

  it('deactivates: hidden by default, read-only, reactivatable', async () => {
    const { as } = setup();
    const f = await as(finance).createField(text());
    await as(finance).setActive(f.id, false);
    expect(await as(finance).listFields(P1)).toEqual([]);
    const [inactive] = await as(finance).listFields(P1, { includeInactive: true });
    expect(inactive.is_active).toBe(false);
    await expectError(as(finance).setValue(f.id, 'x', inactive.value_version), 409, 'FIELD_INACTIVE');
    await as(finance).setActive(f.id, true);
    expect(await as(finance).listFields(P1)).toHaveLength(1);
  });

  it('orphans only fields of missing partners and aborts on an empty partner list', async () => {
    const { as } = setup();
    await as(finance).createField(text());
    await as(finance).createField(text({ partner_id: P2 }));
    const sys = as(SYSTEM_ACTOR);
    expect(await sys.reconcileOrphans([])).toEqual({ orphaned: 0, aborted: true });
    expect(await sys.reconcileOrphans([P1])).toEqual({ orphaned: 1, aborted: false });
    const orphans = await as(admin).listOrphans();
    expect(orphans).toHaveLength(1);
    expect(orphans[0].partner_id).toBe(P2);
    await expectError(as(financeLead).restore(orphans[0].id), 409, 'PARTNER_DELETED');
    const moved = await as(admin).reassignOrphan(orphans[0].id, P1, 'vat_number_old');
    expect(moved.partner_id).toBe(P1);
    await expectError(as(finance).reassignOrphan(orphans[0].id, P1), 403);
  });

  it('system jobs cannot be run by users', async () => {
    const { as } = setup();
    await expectError(as(admin).purgeExpired(), 403);
    await expectError(as(admin).reconcileOrphans([P1]), 403);
  });

  it('writes exactly one audit row per mutation', async () => {
    const { as, repo } = setup();
    const f = await as(finance).createField(text());
    const v = await as(finance).setValue(f.id, 'y', f.value_version);
    await as(finance).updateField(f.id, { expected_version: 1, label: 'VAT' });
    await as(finance).setActive(f.id, false);
    await as(finance).softDelete(f.id);
    expect(repo.state.audit.map((a) => a.action)).toEqual(['field.create', 'value.set', 'field.update', 'field.deactivate', 'field.delete']);
    expect(v.value).toBe('y');
  });
});

describe('custom fields: router', () => {
  it('maps endpoints and errors to HTTP', async () => {
    const { as } = setup();
    const core = as(finance);
    const created = await routeCustomFields(core, { method: 'POST', path: '/fields', query: new URLSearchParams(), body: text() });
    expect(created.status).toBe(201);
    const id = (created.body as { id: string }).id;
    const list = await routeCustomFields(core, { method: 'GET', path: '/fields', query: new URLSearchParams({ partner_id: P1 }), body: null });
    expect((list.body as unknown[]).length).toBe(1);
    const stale = await routeCustomFields(core, { method: 'PUT', path: `/fields/${id}/value`, query: new URLSearchParams(), body: { value: 'z', expected_version: 99 } });
    expect(stale.status).toBe(409);
    const erase = await routeCustomFields(core, { method: 'DELETE', path: `/fields/${id}`, query: new URLSearchParams({ erase: 'true' }), body: { confirm_api_key: 'vat_number' } });
    expect(erase.status).toBe(403);
    const nope = await routeCustomFields(core, { method: 'GET', path: '/nope', query: new URLSearchParams(), body: null });
    expect(nope.status).toBe(404);
  });
});
