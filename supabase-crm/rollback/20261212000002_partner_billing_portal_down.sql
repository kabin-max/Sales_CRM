-- Rollback for 20261212000002_partner_billing_portal.sql (CRM project only).
-- Bills already sent stay in the partners' portals: this does not touch the shared project.
-- The audit log is append-only; rows written with the new actions are kept, so the old
-- action/not-null constraints are NOT restored if such rows exist.
drop trigger if exists trg_portal_send_once on crm_billing.partner_bills;
drop function if exists crm_billing.tg_portal_send_once();
drop index if exists crm_billing.pb_portal_bill_uidx;
drop table if exists crm_billing.aws_account_links;
alter table crm_billing.partner_bills
  drop column if exists portal_bill_id,
  drop column if exists portal_sent_at,
  drop column if exists portal_sent_by_email,
  drop column if exists portal_pdf_url,
  drop column if exists portal_email_sent,
  drop column if exists aws_account_id;
