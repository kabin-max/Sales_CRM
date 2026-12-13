-- Rollback of 0001 (DEDICATED CRM project ONLY). Destroys all custom field data.
-- Back up first:  pg_dump "$CRM_DB_URL" -n crm_fields -f crm_fields_backup.sql
drop schema if exists crm_fields cascade;
