-- Rollback of 20261212000001 (DEDICATED CRM project ONLY). Destroys all CRM partner bills.
-- Back up first:  pg_dump "$CRM_DB_URL" -n crm_billing -f crm_billing_backup.sql
-- Nothing in the shared Digo CMS project is touched by the migration or by this rollback.
drop schema if exists crm_billing cascade;
