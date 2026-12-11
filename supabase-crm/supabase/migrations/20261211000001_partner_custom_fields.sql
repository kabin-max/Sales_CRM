-- =============================================================================
-- Partner custom fields — DEDICATED CRM Supabase project ONLY.
--
-- NEVER run this against the shared Digo CMS / Partner Portal project.
-- Use: npm run crm-db:push  (guards the linked project ref first).
--
-- partner_id is a soft reference to partner_profiles.id in the shared project;
-- there is deliberately no foreign key (different database).
-- The schema is NOT exposed through the Data API. Only the Edge Function,
-- connecting with SUPABASE_DB_URL, reads or writes it.
-- =============================================================================

create extension if not exists pgcrypto;

create schema if not exists crm_fields;

-- ---------------------------------------------------------------------------
-- Definitions
-- ---------------------------------------------------------------------------
create table if not exists crm_fields.partner_custom_fields (
  id                    uuid primary key default gen_random_uuid(),
  partner_id            uuid not null,
  api_key               text not null check (api_key ~ '^[a-z][a-z0-9_]{0,39}$'),
  label                 text not null check (char_length(label) between 1 and 80),
  help_text             text check (help_text is null or char_length(help_text) <= 500),
  field_type            text not null check (field_type in (
                          'text','long_text','number','currency','percent','date',
                          'checkbox','picklist','multi_picklist','email','phone','url')),
  is_required           boolean not null default false,
  default_value         jsonb,
  validation            jsonb not null default '{}'::jsonb check (jsonb_typeof(validation) = 'object'),
  currency_code         text check (currency_code in ('NPR','USD')),
  sort_order            integer not null default 0 check (sort_order >= 0),
  is_active             boolean not null default true,
  deleted_at            timestamptz,
  deleted_by_email      text,
  delete_reason         text check (delete_reason in ('user','partner_deleted')),
  purge_after           timestamptz,
  orphaned_at           timestamptz,
  version               integer not null default 1 check (version >= 1),
  created_by_profile_id uuid,
  created_by_email      text not null,
  created_at            timestamptz not null default now(),
  updated_by_email      text,
  updated_at            timestamptz not null default now(),
  constraint pcf_checkbox_not_required check (not (field_type = 'checkbox' and is_required)),
  constraint pcf_currency_has_code check ((field_type = 'currency') = (currency_code is not null)),
  constraint pcf_delete_consistent check ((deleted_at is null) = (purge_after is null)
                                          and (deleted_at is null) = (delete_reason is null))
);

create unique index if not exists pcf_partner_api_key_live_uidx
  on crm_fields.partner_custom_fields (partner_id, lower(api_key))
  where deleted_at is null;
create index if not exists pcf_partner_live_idx
  on crm_fields.partner_custom_fields (partner_id, sort_order)
  where deleted_at is null;
create index if not exists pcf_purge_idx
  on crm_fields.partner_custom_fields (purge_after)
  where deleted_at is not null;

-- ---------------------------------------------------------------------------
-- Picklist options
-- ---------------------------------------------------------------------------
create table if not exists crm_fields.partner_custom_field_options (
  id          uuid primary key default gen_random_uuid(),
  field_id    uuid not null references crm_fields.partner_custom_fields(id) on delete cascade,
  label       text not null check (char_length(label) between 1 and 120),
  sort_order  integer not null default 0,
  is_active   boolean not null default true,
  is_default  boolean not null default false,
  created_at  timestamptz not null default now(),
  constraint pcfo_default_is_active check (not is_default or is_active)
);
create unique index if not exists pcfo_field_label_uidx
  on crm_fields.partner_custom_field_options (field_id, lower(label));

-- ---------------------------------------------------------------------------
-- Values: exactly one row per field, typed columns
-- ---------------------------------------------------------------------------
create table if not exists crm_fields.partner_custom_field_values (
  field_id          uuid primary key references crm_fields.partner_custom_fields(id) on delete cascade,
  partner_id        uuid not null,
  value_text        text check (value_text is null or char_length(value_text) <= 32000),
  value_number      numeric(20,6),
  value_date        date,
  value_bool        boolean,
  value_option_ids  uuid[],
  is_compliant      boolean not null default true,
  version           integer not null default 1 check (version >= 1),
  updated_by_email  text,
  updated_at        timestamptz not null default now()
);
create index if not exists pcfv_partner_idx on crm_fields.partner_custom_field_values (partner_id);
create index if not exists pcfv_option_ids_gin on crm_fields.partner_custom_field_values using gin (value_option_ids);

-- ---------------------------------------------------------------------------
-- Field-level security overrides
-- ---------------------------------------------------------------------------
create table if not exists crm_fields.partner_custom_field_access (
  field_id   uuid not null references crm_fields.partner_custom_fields(id) on delete cascade,
  principal  text not null check (principal ~ '^(dept:(admin|marketing|hr|sales|finance|support)(:(admin|team_lead|employee))?|org_role:(admin|team_lead|employee))$'),
  level      text not null check (level in ('hidden','read','edit')),
  primary key (field_id, principal)
);

-- ---------------------------------------------------------------------------
-- Append-only audit log (no FK: survives purge/erase)
-- ---------------------------------------------------------------------------
create table if not exists crm_fields.custom_field_audit_log (
  id                uuid primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  actor_profile_id  uuid,
  actor_email       text not null,
  actor_dept        text,
  actor_org_role    text,
  action            text not null check (action in (
                      'field.create','field.update','field.type_change','field.deactivate','field.activate',
                      'field.delete','field.restore','field.erase','field.purge','field.clone',
                      'field.orphaned','field.reassign','value.set','fls.update')),
  partner_id        uuid,
  field_id          uuid,
  field_api_key     text,
  before            jsonb,
  after             jsonb,
  request_id        text
);
create index if not exists cfal_partner_idx on crm_fields.custom_field_audit_log (partner_id, created_at desc);
create index if not exists cfal_field_idx on crm_fields.custom_field_audit_log (field_id, created_at desc);
create index if not exists cfal_actor_action_idx on crm_fields.custom_field_audit_log (actor_email, action, created_at desc);

create or replace function crm_fields.tg_audit_append_only()
returns trigger language plpgsql as $$
begin
  raise exception 'custom_field_audit_log is append-only (% blocked)', tg_op
    using errcode = 'insufficient_privilege';
end;
$$;

drop trigger if exists trg_audit_append_only on crm_fields.custom_field_audit_log;
create trigger trg_audit_append_only
  before update or delete on crm_fields.custom_field_audit_log
  for each row execute function crm_fields.tg_audit_append_only();
-- TRUNCATE bypasses row triggers; block it too.
drop trigger if exists trg_audit_no_truncate on crm_fields.custom_field_audit_log;
create trigger trg_audit_no_truncate
  before truncate on crm_fields.custom_field_audit_log
  for each statement execute function crm_fields.tg_audit_append_only();

-- ---------------------------------------------------------------------------
-- Integrity triggers (defence in depth; the core validates first)
-- ---------------------------------------------------------------------------

-- A value row may only use the column that matches its field type, must carry
-- the field's partner_id, and may only reference that field's options.
create or replace function crm_fields.tg_value_integrity()
returns trigger language plpgsql as $$
declare
  f crm_fields.partner_custom_fields%rowtype;
  bad_options integer;
begin
  select * into f from crm_fields.partner_custom_fields where id = new.field_id;
  if not found then
    raise exception 'custom field % does not exist', new.field_id;
  end if;
  if new.partner_id <> f.partner_id then
    raise exception 'value partner_id must match its field';
  end if;

  if f.field_type in ('text','long_text','email','phone','url') then
    if new.value_number is not null or new.value_date is not null or new.value_bool is not null or new.value_option_ids is not null then
      raise exception 'value for % field % must use value_text only', f.field_type, f.id;
    end if;
    if f.field_type <> 'long_text' and new.value_text is not null and char_length(new.value_text) > 1020 then
      raise exception 'value too long for % field', f.field_type;
    end if;
  elsif f.field_type in ('number','currency','percent') then
    if new.value_text is not null or new.value_date is not null or new.value_bool is not null or new.value_option_ids is not null then
      raise exception 'value for % field % must use value_number only', f.field_type, f.id;
    end if;
  elsif f.field_type = 'date' then
    if new.value_text is not null or new.value_number is not null or new.value_bool is not null or new.value_option_ids is not null then
      raise exception 'value for date field % must use value_date only', f.id;
    end if;
  elsif f.field_type = 'checkbox' then
    if new.value_text is not null or new.value_number is not null or new.value_date is not null or new.value_option_ids is not null
       or new.value_bool is null then
      raise exception 'value for checkbox field % must use value_bool only', f.id;
    end if;
  elsif f.field_type in ('picklist','multi_picklist') then
    if new.value_text is not null or new.value_number is not null or new.value_date is not null or new.value_bool is not null then
      raise exception 'value for % field % must use value_option_ids only', f.field_type, f.id;
    end if;
    if f.field_type = 'picklist' and coalesce(array_length(new.value_option_ids, 1), 0) > 1 then
      raise exception 'picklist field % can hold one option', f.id;
    end if;
    if new.value_option_ids is not null then
      select count(*) into bad_options
        from unnest(new.value_option_ids) as oid
       where not exists (
         select 1 from crm_fields.partner_custom_field_options o where o.id = oid and o.field_id = f.id
       );
      if bad_options > 0 then
        raise exception 'value references options that do not belong to field %', f.id;
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_value_integrity on crm_fields.partner_custom_field_values;
create constraint trigger trg_value_integrity
  after insert or update on crm_fields.partner_custom_field_values
  deferrable initially deferred
  for each row execute function crm_fields.tg_value_integrity();

-- Picklists must keep at least one active option (checked at commit).
create or replace function crm_fields.assert_min_one_active_option(fid uuid)
returns void language plpgsql as $$
declare
  ftype text;
begin
  select field_type into ftype from crm_fields.partner_custom_fields where id = fid;
  -- Field gone (cascade delete / erase): nothing to check.
  if ftype in ('picklist','multi_picklist') and not exists (
    select 1 from crm_fields.partner_custom_field_options where field_id = fid and is_active
  ) then
    raise exception 'picklist field % must keep at least one active option', fid;
  end if;
end;
$$;

create or replace function crm_fields.tg_option_min_one_active()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    perform crm_fields.assert_min_one_active_option(old.field_id);
  else
    perform crm_fields.assert_min_one_active_option(new.field_id);
  end if;
  return null;
end;
$$;

create or replace function crm_fields.tg_field_min_one_active()
returns trigger language plpgsql as $$
begin
  perform crm_fields.assert_min_one_active_option(new.id);
  return null;
end;
$$;

drop trigger if exists trg_min_one_active_option on crm_fields.partner_custom_field_options;
create constraint trigger trg_min_one_active_option
  after insert or update or delete on crm_fields.partner_custom_field_options
  deferrable initially deferred
  for each row execute function crm_fields.tg_option_min_one_active();

drop trigger if exists trg_field_min_one_active_option on crm_fields.partner_custom_fields;
create constraint trigger trg_field_min_one_active_option
  after insert or update of field_type on crm_fields.partner_custom_fields
  deferrable initially deferred
  for each row execute function crm_fields.tg_field_min_one_active();

-- ---------------------------------------------------------------------------
-- Lockdown: nothing is reachable with the anon / publishable key.
-- ---------------------------------------------------------------------------
alter table crm_fields.partner_custom_fields        enable row level security;
alter table crm_fields.partner_custom_field_options enable row level security;
alter table crm_fields.partner_custom_field_values  enable row level security;
alter table crm_fields.partner_custom_field_access  enable row level security;
alter table crm_fields.custom_field_audit_log       enable row level security;
-- (No policies on purpose: RLS denies every row to non-owner roles.)

revoke all on schema crm_fields from public, anon, authenticated;
revoke all on all tables in schema crm_fields from public, anon, authenticated;
revoke all on all functions in schema crm_fields from public, anon, authenticated;
alter default privileges in schema crm_fields revoke all on tables from public, anon, authenticated;
alter default privileges in schema crm_fields revoke all on functions from public, anon, authenticated;

-- The audit log can only be appended: the append-only triggers above block
-- UPDATE/DELETE/TRUNCATE for every role, including the function's connection.
revoke update, delete, truncate on crm_fields.custom_field_audit_log from service_role;
