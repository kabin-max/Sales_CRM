-- pgTAP checks for the DEDICATED CRM project. Run: npx supabase test db --workdir supabase-crm
begin;
select plan(12);

-- Browser roles cannot reach anything.
select ok(not has_schema_privilege('anon', 'crm_fields', 'USAGE'), 'anon has no access to crm_fields');
select ok(not has_schema_privilege('authenticated', 'crm_fields', 'USAGE'), 'authenticated has no access to crm_fields');
select ok(not has_table_privilege('anon', 'crm_fields.partner_custom_fields', 'SELECT'), 'anon cannot read fields');
select ok(not has_table_privilege('authenticated', 'crm_fields.partner_custom_field_values', 'SELECT'), 'authenticated cannot read values');
select ok(not has_function_privilege('anon', 'crm_fields.purge_expired_fields()', 'EXECUTE'), 'anon cannot run purge');

-- Fixture
insert into crm_fields.partner_custom_fields (id, partner_id, api_key, label, field_type, created_by_email)
values ('00000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'limit', 'Limit', 'number', 't@x');
insert into crm_fields.partner_custom_fields (id, partner_id, api_key, label, field_type, created_by_email)
values ('00000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'tier', 'Tier', 'picklist', 't@x');
insert into crm_fields.partner_custom_field_options (id, field_id, label)
values ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-000000000002', 'Gold');
set constraints all immediate;

-- Integrity triggers
select throws_ok(
  $$insert into crm_fields.partner_custom_field_values (field_id, partner_id, value_text)
    values ('00000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'abc')$$,
  null, 'number field rejects a text value');
select throws_ok(
  $$insert into crm_fields.partner_custom_field_values (field_id, partner_id, value_number)
    values ('00000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 1)$$,
  null, 'value partner must match its field');
select throws_ok(
  $$update crm_fields.partner_custom_field_options set is_active = false
     where id = '00000000-0000-4000-8000-0000000000a1'$$,
  null, 'picklist keeps one active option');
select throws_ok(
  $$insert into crm_fields.partner_custom_fields (partner_id, api_key, label, field_type, created_by_email)
    values ('11111111-1111-4111-8111-111111111111', 'LIMIT', 'Dup', 'text', 't@x')$$,
  null, 'api key must be lowercase');
select throws_ok(
  $$insert into crm_fields.partner_custom_fields (partner_id, api_key, label, field_type, created_by_email, is_required)
    values ('11111111-1111-4111-8111-111111111111', 'ok_box', 'Box', 'checkbox', 't@x', true)$$,
  null, 'checkbox cannot be required');

-- Append-only audit log
insert into crm_fields.custom_field_audit_log (actor_email, action) values ('t@x', 'field.create');
select throws_ok($$update crm_fields.custom_field_audit_log set actor_email = 'y'$$, null, 'audit log cannot be updated');
select throws_ok($$delete from crm_fields.custom_field_audit_log$$, null, 'audit log cannot be deleted');

select * from finish();
rollback;
