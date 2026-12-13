-- Partner billing, part 2: "Send to partner's portal" and AWS account → partner links.
-- CRM project only (schema crm_billing). The shared Digo project is not touched here.
-- Rollback: rollback/20261212000002_partner_billing_portal_down.sql

-- Bills: when and how the bill reached the partner's portal; which AWS account it covers.
alter table crm_billing.partner_bills
  add column if not exists portal_bill_id       uuid,
  add column if not exists portal_sent_at       timestamptz,
  add column if not exists portal_sent_by_email text,
  add column if not exists portal_pdf_url       text,
  add column if not exists portal_email_sent    boolean,
  add column if not exists aws_account_id       text check (aws_account_id is null or aws_account_id ~ '^[0-9]{12}$');

-- A bill is sent at most once, and a portal row belongs to one CRM bill.
create unique index if not exists pb_portal_bill_uidx on crm_billing.partner_bills (portal_bill_id) where portal_bill_id is not null;

-- Once sent, the portal fields can no longer change (the partner already has that copy).
create or replace function crm_billing.tg_portal_send_once()
returns trigger language plpgsql as $$
begin
  if old.portal_bill_id is not null and (
       new.portal_bill_id is distinct from old.portal_bill_id
    or new.portal_sent_at is distinct from old.portal_sent_at
    or new.portal_pdf_url is distinct from old.portal_pdf_url) then
    raise exception 'This bill was already sent to the partner portal' using errcode = 'check_violation';
  end if;
  if new.aws_account_id is distinct from old.aws_account_id then
    raise exception 'The AWS account of a bill cannot change' using errcode = 'check_violation';
  end if;
  return new;
end $$;

drop trigger if exists trg_portal_send_once on crm_billing.partner_bills;
create trigger trg_portal_send_once
  before update on crm_billing.partner_bills
  for each row execute function crm_billing.tg_portal_send_once();

-- Which partner each AWS account belongs to. One partner per account.
create table if not exists crm_billing.aws_account_links (
  aws_account_id   text primary key check (aws_account_id ~ '^[0-9]{12}$'),
  partner_id       uuid not null,            -- soft reference to shared partner_profiles.id
  label            text check (label is null or char_length(label) <= 120),
  created_by_email text not null,
  created_at       timestamptz not null default now()
);
create index if not exists aal_partner_idx on crm_billing.aws_account_links (partner_id);

-- Audit: link/unlink rows have no bill.
alter table crm_billing.billing_audit_log alter column bill_id drop not null;
alter table crm_billing.billing_audit_log alter column bill_number drop not null;
alter table crm_billing.billing_audit_log add column if not exists aws_account_id text;
alter table crm_billing.billing_audit_log drop constraint if exists billing_audit_log_action_check;
alter table crm_billing.billing_audit_log add constraint billing_audit_log_action_check
  check (action in ('bill.create','bill.update','bill.status','bill.send_to_portal','aws_account.link','aws_account.unlink'));
alter table crm_billing.billing_audit_log drop constraint if exists billing_audit_log_target_check;
alter table crm_billing.billing_audit_log add constraint billing_audit_log_target_check
  check ((action like 'bill.%' and bill_id is not null and bill_number is not null)
      or (action like 'aws_account.%' and aws_account_id is not null));

-- Lockdown, same as the rest of crm_billing.
alter table crm_billing.aws_account_links enable row level security;
revoke all on crm_billing.aws_account_links from public, anon, authenticated;
