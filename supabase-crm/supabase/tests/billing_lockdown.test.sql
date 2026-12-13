-- pgTAP checks for partner billing in the DEDICATED CRM project.
-- Run: npx supabase test db --workdir supabase-crm
begin;
select plan(11);

select ok(not has_schema_privilege('anon', 'crm_billing', 'USAGE'), 'anon has no access to crm_billing');
select ok(not has_schema_privilege('authenticated', 'crm_billing', 'USAGE'), 'authenticated has no access to crm_billing');
select ok(not has_table_privilege('anon', 'crm_billing.partner_bills', 'SELECT'), 'anon cannot read bills');

-- A valid manual bill: 2 x 1000, 10% discount -> 2000 - 200 + 234 = 2034
insert into crm_billing.partner_bills (
  id, bill_number, fiscal_year, seq, partner_id, partner_snapshot, billing_type, billing_frequency,
  service_description, quantity, unit_price, discount_type, discount_rate, subtotal, discount,
  vat_rate, vat_amount, total, issued_on, idempotency_key, created_by_email)
values (
  '00000000-0000-4000-8000-0000000000b1', 'DPB-2083-84-0001', '2083-84', 1,
  '11111111-1111-4111-8111-111111111111', '{"company_name":"Test Partner Pvt Ltd","email":"billing@test.invalid"}',
  'monthly', 'monthly', 'Cloud hosting', 2, 1000, 'percentage', 10, 2000, 200, 0.13, 234, 2034,
  '2026-12-11', 'test-key-0001', 't@x');
select pass('a correct manual bill is accepted');

select throws_ok(
  $$insert into crm_billing.partner_bills (bill_number, fiscal_year, seq, partner_id, partner_snapshot, billing_type,
      billing_frequency, service_description, quantity, unit_price, discount_type, discount_rate, subtotal, discount,
      vat_rate, vat_amount, total, issued_on, idempotency_key, created_by_email)
    values ('DPB-2083-84-0002', '2083-84', 2, '11111111-1111-4111-8111-111111111111', '{}', 'monthly', 'monthly', 'X',
      1, 100, 'flat', 0, 100, 0, 0.13, 13, 999, '2026-12-11', 'test-key-0002', 't@x')$$,
  null, 'a manual bill whose total does not follow the CMS formula is rejected');
select throws_ok(
  $$insert into crm_billing.partner_bills (bill_number, fiscal_year, seq, partner_id, partner_snapshot, billing_type,
      billing_frequency, service_description, quantity, unit_price, discount_type, discount_rate, subtotal, discount,
      vat_rate, vat_amount, total, issued_on, idempotency_key, created_by_email)
    values ('DPB-2083-84-0001', '2083-84', 1, '11111111-1111-4111-8111-111111111111', '{}', 'monthly', 'monthly', 'X',
      1, 100, 'flat', 0, 100, 0, 0.13, 13, 113, '2026-12-11', 'test-key-0003', 't@x')$$,
  '23505', null, 'a bill number cannot be used twice');
select throws_ok(
  $$insert into crm_billing.partner_bills (bill_number, fiscal_year, seq, partner_id, partner_snapshot, billing_type,
      billing_frequency, service_description, quantity, unit_price, discount_type, discount_rate, subtotal, discount,
      vat_rate, vat_amount, total, issued_on, idempotency_key, created_by_email)
    values ('DPB-2083-84-0009', '2083-84', 9, '11111111-1111-4111-8111-111111111111', '{}', 'monthly', 'monthly', 'X',
      1, 100, 'flat', 0, 100, 0, 0.13, 13, 113, '2026-12-11', 'test-key-0001', 't@x')$$,
  '23505', null, 'an idempotency key cannot be used twice');
select throws_ok(
  $$update crm_billing.partner_bills set bill_number = 'DPB-2083-84-0005', seq = 5 where id = '00000000-0000-4000-8000-0000000000b1'$$,
  null, 'a bill number cannot be changed');
select throws_ok(
  $$delete from crm_billing.partner_bills where id = '00000000-0000-4000-8000-0000000000b1'$$,
  null, 'bills cannot be deleted');

insert into crm_billing.billing_audit_log (actor_email, action, bill_id, partner_id, bill_number)
values ('t@x', 'bill.create', '00000000-0000-4000-8000-0000000000b1', '11111111-1111-4111-8111-111111111111', 'DPB-2083-84-0001');
select throws_ok($$update crm_billing.billing_audit_log set actor_email = 'x'$$, null, 'audit rows cannot be changed');
select throws_ok($$delete from crm_billing.billing_audit_log$$, null, 'audit rows cannot be deleted');

select * from finish();
rollback;
