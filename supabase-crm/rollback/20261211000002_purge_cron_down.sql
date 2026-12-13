-- Rollback of 0002 (DEDICATED CRM project ONLY).
select cron.unschedule(jobid) from cron.job where jobname in ('crm-purge-partner-fields', 'crm-reconcile-partner-fields');
drop function if exists crm_fields.purge_expired_fields();
