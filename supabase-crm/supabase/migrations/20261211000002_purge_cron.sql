-- =============================================================================
-- Partner custom fields — daily purge of soft-deleted fields (DEDICATED CRM project ONLY).
-- Fields deleted by a user are restorable for 15 days; fields orphaned because
-- their partner was deleted in the CMS for 30 days. After purge_after they are
-- hard-deleted here (options, value and access go with them via ON DELETE CASCADE).
-- =============================================================================

create extension if not exists pg_cron;

create or replace function crm_fields.purge_expired_fields()
returns integer
language plpgsql
security definer
set search_path = crm_fields, pg_temp
as $$
declare
  purged integer;
begin
  with expired as (
    select f.*
      from crm_fields.partner_custom_fields f
     where f.deleted_at is not null
       and f.purge_after <= now()
     for update
  ), logged as (
    insert into crm_fields.custom_field_audit_log
      (actor_email, actor_dept, actor_org_role, action, partner_id, field_id, field_api_key, before, after)
    select 'system@crm-custom-fields', 'admin', 'admin', 'field.purge', e.partner_id, e.id, e.api_key,
           jsonb_build_object(
             'field', to_jsonb(e),
             'options', (select coalesce(jsonb_agg(to_jsonb(o)), '[]'::jsonb)
                           from crm_fields.partner_custom_field_options o where o.field_id = e.id),
             'value', (select to_jsonb(v) from crm_fields.partner_custom_field_values v where v.field_id = e.id)
           ),
           null
      from expired e
    returning field_id
  )
  delete from crm_fields.partner_custom_fields f
   using logged l
   where f.id = l.field_id;
  get diagnostics purged = row_count;
  return purged;
end;
$$;

revoke all on function crm_fields.purge_expired_fields() from public, anon, authenticated;

-- 03:15 UTC daily (09:00 Asia/Kathmandu).
select cron.unschedule(jobid) from cron.job where jobname = 'crm-purge-partner-fields';
select cron.schedule('crm-purge-partner-fields', '15 3 * * *', $$select crm_fields.purge_expired_fields()$$);

-- The nightly orphan reconcile (fields whose partner was deleted in the CMS) needs
-- read access to partner_profiles in the shared project and is scheduled separately
-- once that access is approved. See supabase-crm/README.md, "Orphan reconcile".
