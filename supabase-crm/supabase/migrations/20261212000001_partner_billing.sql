-- =============================================================================
-- Partner billing — DEDICATED CRM Supabase project ONLY.
--
-- NEVER run this against the shared Digo CMS / Partner Portal project.
-- Use: npm run crm-db:push  (guards the linked project ref first).
--
-- Bills created in the Sales CRM live here. The CMS-owned table
-- public.partner_billing in the shared project is only ever READ by the CRM.
-- partner_id is a soft reference to partner_profiles.id (different database,
-- so there is deliberately no foreign key).
-- The schema is NOT exposed through the Data API; only the partner-billing
-- Edge Function, connecting with SUPABASE_DB_URL, reads or writes it.
-- =============================================================================

create extension if not exists pgcrypto;

create schema if not exists crm_billing;

-- ---------------------------------------------------------------------------
-- Bill numbers: one counter per Nepal fiscal year (e.g. '2083-84').
-- The next number is taken inside the insert transaction, so numbers are
-- unique and gap-free within a year.
-- ---------------------------------------------------------------------------
create table if not exists crm_billing.bill_number_counters (
  fiscal_year text primary key check (fiscal_year ~ '^\d{4}-\d{2}$'),
  last_seq    integer not null check (last_seq >= 0)
);

-- ---------------------------------------------------------------------------
-- Bills (fields follow Digo-CMS BillingManagement.jsx)
-- ---------------------------------------------------------------------------
create table if not exists crm_billing.partner_bills (
  id                    uuid primary key default gen_random_uuid(),
  bill_number           text not null unique check (bill_number ~ '^DPB-\d{4}-\d{2}-\d{4,}$'),
  fiscal_year           text not null check (fiscal_year ~ '^\d{4}-\d{2}$'),
  seq                   integer not null check (seq >= 1),
  partner_id            uuid not null,
  partner_snapshot      jsonb not null check (jsonb_typeof(partner_snapshot) = 'object'),
  source                text not null default 'manual' check (source in ('manual','aws_invoice')),
  currency              text not null default 'NPR' check (currency in ('NPR','USD')),
  billing_type          text not null check (billing_type in ('monthly','annual','one_time')),
  billing_frequency     text not null check (billing_frequency in ('monthly','annual','one_time')),
  service_description   text not null check (char_length(btrim(service_description)) between 1 and 500),
  quantity              integer not null check (quantity between 1 and 1000000),
  unit_price            numeric(16,2) not null check (unit_price >= 0),
  discount_type         text not null check (discount_type in ('percentage','flat')),
  discount_rate         numeric(16,2) not null check (discount_rate >= 0),
  subtotal              numeric(16,2) not null check (subtotal >= 0),
  discount              numeric(16,2) not null check (discount >= 0),
  vat_rate              numeric(5,4),
  vat_amount            numeric(16,2) not null check (vat_amount >= 0),
  total                 numeric(16,2) not null check (total >= 0),
  billing_start_date    date,
  billing_due_date      date,
  payment_status        text not null default 'pending' check (payment_status in ('pending','paid','overdue')),
  notes                 text check (notes is null or char_length(notes) <= 2000),
  issued_on             date not null,
  idempotency_key       text not null unique check (char_length(idempotency_key) between 8 and 100),
  version               integer not null default 1 check (version >= 1),
  created_by_profile_id uuid,
  created_by_email      text not null,
  created_at            timestamptz not null default now(),
  updated_by_email      text,
  updated_at            timestamptz not null default now(),
  constraint pb_number_matches_seq check (bill_number = 'DPB-' || fiscal_year || '-' || case when seq < 10000 then lpad(seq::text, 4, '0') else seq::text end),
  constraint pb_seq_unique unique (fiscal_year, seq),
  constraint pb_percentage_max check (discount_type <> 'percentage' or discount_rate <= 100),
  constraint pb_discount_not_above_subtotal check (discount <= subtotal),
  constraint pb_due_after_start check (billing_due_date is null or billing_start_date is null or billing_due_date >= billing_start_date),
  -- Manual bills use the CMS formula (13% VAT after discount). AWS invoice bills carry AWS's own tax.
  constraint pb_manual_amounts check (
    source <> 'manual' or (
      vat_rate = 0.13 and currency = 'NPR'
      and abs(subtotal - round(quantity * unit_price, 2)) <= 0.01
      and abs(vat_amount - (subtotal - discount) * 0.13) <= 0.011
      and abs(total - (subtotal - discount + vat_amount)) <= 0.021)),
  constraint pb_aws_amounts check (
    source <> 'aws_invoice' or (vat_rate is null and discount = 0 and abs(total - (subtotal + vat_amount)) <= 0.021))
);

create index if not exists pb_partner_idx on crm_billing.partner_bills (partner_id, created_at desc);
create index if not exists pb_status_idx on crm_billing.partner_bills (payment_status) where payment_status <> 'paid';

-- Identity columns never change after insert.
create or replace function crm_billing.tg_bill_identity_immutable()
returns trigger language plpgsql as $$
begin
  if new.id <> old.id or new.bill_number <> old.bill_number or new.fiscal_year <> old.fiscal_year
     or new.seq <> old.seq or new.partner_id <> old.partner_id or new.idempotency_key <> old.idempotency_key
     or new.created_at <> old.created_at or new.created_by_email <> old.created_by_email then
    raise exception 'Bill identity columns cannot be changed' using errcode = 'check_violation';
  end if;
  return new;
end $$;

drop trigger if exists trg_bill_identity_immutable on crm_billing.partner_bills;
create trigger trg_bill_identity_immutable
  before update on crm_billing.partner_bills
  for each row execute function crm_billing.tg_bill_identity_immutable();

-- Bills are never deleted (numbers must stay gap-free). Corrections are edits or status changes.
create or replace function crm_billing.tg_bill_no_delete()
returns trigger language plpgsql as $$
begin
  raise exception 'Bills cannot be deleted' using errcode = 'insufficient_privilege';
end $$;

drop trigger if exists trg_bill_no_delete on crm_billing.partner_bills;
create trigger trg_bill_no_delete
  before delete on crm_billing.partner_bills
  for each row execute function crm_billing.tg_bill_no_delete();
drop trigger if exists trg_bill_no_truncate on crm_billing.partner_bills;
create trigger trg_bill_no_truncate
  before truncate on crm_billing.partner_bills
  for each statement execute function crm_billing.tg_bill_no_delete();

-- ---------------------------------------------------------------------------
-- Audit log (append-only)
-- ---------------------------------------------------------------------------
create table if not exists crm_billing.billing_audit_log (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  actor_profile_id uuid,
  actor_email      text not null,
  actor_dept       text,
  actor_org_role   text,
  action           text not null check (action in ('bill.create','bill.update','bill.status')),
  bill_id          uuid not null,
  partner_id       uuid not null,
  bill_number      text not null,
  before           jsonb,
  after            jsonb,
  request_id       text
);

create index if not exists bal_bill_idx on crm_billing.billing_audit_log (bill_id, created_at desc);
create index if not exists bal_partner_idx on crm_billing.billing_audit_log (partner_id, created_at desc);

create or replace function crm_billing.tg_audit_append_only()
returns trigger language plpgsql as $$
begin
  raise exception 'The billing audit log is append-only' using errcode = 'insufficient_privilege';
end $$;

drop trigger if exists trg_billing_audit_append_only on crm_billing.billing_audit_log;
create trigger trg_billing_audit_append_only
  before update or delete on crm_billing.billing_audit_log
  for each row execute function crm_billing.tg_audit_append_only();
drop trigger if exists trg_billing_audit_no_truncate on crm_billing.billing_audit_log;
create trigger trg_billing_audit_no_truncate
  before truncate on crm_billing.billing_audit_log
  for each statement execute function crm_billing.tg_audit_append_only();

-- ---------------------------------------------------------------------------
-- Lockdown: same as crm_fields. No browser role can reach this schema.
-- ---------------------------------------------------------------------------
alter table crm_billing.bill_number_counters enable row level security;
alter table crm_billing.partner_bills        enable row level security;
alter table crm_billing.billing_audit_log    enable row level security;

revoke all on schema crm_billing from public, anon, authenticated;
revoke all on all tables in schema crm_billing from public, anon, authenticated;
revoke all on all functions in schema crm_billing from public, anon, authenticated;
alter default privileges in schema crm_billing revoke all on tables from public, anon, authenticated;
alter default privileges in schema crm_billing revoke all on functions from public, anon, authenticated;

revoke update, delete, truncate on crm_billing.billing_audit_log from service_role;
revoke delete, truncate on crm_billing.partner_bills from service_role;
