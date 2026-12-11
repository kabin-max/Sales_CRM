/**
 * Partner custom fields — Postgres repository (Edge Function only, Deno).
 * Connects with SUPABASE_DB_URL (injected by Supabase), so the crm_fields
 * schema never needs to be exposed through the Data API.
 */
import postgres from 'postgres';
import { CustomFieldError, type AccessRow, type AuditAction, type AuditRow, type FieldBundle, type FieldRow, type OptionRow, type ValueRow } from '../_shared/types.ts';
import type { BundleFilter, ChangeSet, CustomFieldRepo } from '../_shared/core.ts';

type Sql = ReturnType<typeof postgres>;

const iso = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : String(v));

function toField(r: Record<string, unknown>): FieldRow {
  return {
    id: String(r.id),
    partner_id: String(r.partner_id),
    api_key: String(r.api_key),
    label: String(r.label),
    help_text: (r.help_text as string | null) ?? null,
    field_type: r.field_type as FieldRow['field_type'],
    is_required: Boolean(r.is_required),
    default_value: (r.default_value as FieldRow['default_value']) ?? null,
    validation: (r.validation as FieldRow['validation']) ?? {},
    currency_code: (r.currency_code as FieldRow['currency_code']) ?? null,
    sort_order: Number(r.sort_order),
    is_active: Boolean(r.is_active),
    deleted_at: iso(r.deleted_at),
    deleted_by_email: (r.deleted_by_email as string | null) ?? null,
    delete_reason: (r.delete_reason as FieldRow['delete_reason']) ?? null,
    purge_after: iso(r.purge_after),
    orphaned_at: iso(r.orphaned_at),
    version: Number(r.version),
    created_by_profile_id: (r.created_by_profile_id as string | null) ?? null,
    created_by_email: String(r.created_by_email),
    created_at: iso(r.created_at)!,
    updated_by_email: (r.updated_by_email as string | null) ?? null,
    updated_at: iso(r.updated_at)!,
  };
}

function toOption(r: Record<string, unknown>): OptionRow {
  return {
    id: String(r.id),
    field_id: String(r.field_id),
    label: String(r.label),
    sort_order: Number(r.sort_order),
    is_active: Boolean(r.is_active),
    is_default: Boolean(r.is_default),
    created_at: iso(r.created_at)!,
  };
}

function toValue(r: Record<string, unknown>): ValueRow {
  return {
    field_id: String(r.field_id),
    partner_id: String(r.partner_id),
    value_text: (r.value_text as string | null) ?? null,
    value_number: r.value_number === null || r.value_number === undefined ? null : Number(r.value_number),
    value_date: (r.value_date as string | null) ?? null,
    value_bool: r.value_bool === null || r.value_bool === undefined ? null : Boolean(r.value_bool),
    value_option_ids: (r.value_option_ids as string[] | null) ?? null,
    is_compliant: Boolean(r.is_compliant),
    version: Number(r.version),
    updated_by_email: (r.updated_by_email as string | null) ?? null,
    updated_at: iso(r.updated_at)!,
  };
}

function toAudit(r: Record<string, unknown>): AuditRow {
  return {
    id: String(r.id),
    created_at: iso(r.created_at)!,
    actor_profile_id: (r.actor_profile_id as string | null) ?? null,
    actor_email: String(r.actor_email),
    actor_dept: (r.actor_dept as string | null) ?? null,
    actor_org_role: (r.actor_org_role as string | null) ?? null,
    action: r.action as AuditAction,
    partner_id: (r.partner_id as string | null) ?? null,
    field_id: (r.field_id as string | null) ?? null,
    field_api_key: (r.field_api_key as string | null) ?? null,
    before: r.before ?? null,
    after: r.after ?? null,
    request_id: (r.request_id as string | null) ?? null,
  };
}

export class PostgresCustomFieldRepo implements CustomFieldRepo {
  constructor(private readonly sql: Sql) {}

  static connect(dbUrl: string): PostgresCustomFieldRepo {
    // prepare:false keeps this compatible with the Supabase transaction pooler.
    return new PostgresCustomFieldRepo(postgres(dbUrl, { prepare: false, max: 3, idle_timeout: 20 }));
  }

  async loadBundles(filter: BundleFilter): Promise<FieldBundle[]> {
    const sql = this.sql;
    const deleted = filter.deleted ?? 'active';
    const fields = await sql`
      select * from crm_fields.partner_custom_fields
       where true
         ${filter.partnerIds ? sql`and partner_id = any(${filter.partnerIds}::uuid[])` : sql``}
         ${filter.fieldIds ? sql`and id = any(${filter.fieldIds}::uuid[])` : sql``}
         ${deleted === 'active' ? sql`and deleted_at is null` : deleted === 'deleted' ? sql`and deleted_at is not null` : sql``}
       order by partner_id, sort_order, created_at`;
    if (fields.length === 0) return [];
    const ids = fields.map((f) => String(f.id));
    const [options, values, access] = await Promise.all([
      sql`select * from crm_fields.partner_custom_field_options where field_id = any(${ids}::uuid[]) order by sort_order`,
      sql`select field_id, partner_id, value_text, value_number::text as value_number, value_date::text as value_date,
                 value_bool, value_option_ids::text[] as value_option_ids, is_compliant, version, updated_by_email, updated_at
            from crm_fields.partner_custom_field_values where field_id = any(${ids}::uuid[])`,
      sql`select * from crm_fields.partner_custom_field_access where field_id = any(${ids}::uuid[])`,
    ]);
    return fields.map((f) => {
      const id = String(f.id);
      const v = values.find((x) => String(x.field_id) === id);
      return {
        field: toField(f),
        options: options.filter((o) => String(o.field_id) === id).map(toOption),
        value: v ? toValue(v) : null,
        access: access.filter((a) => String(a.field_id) === id).map((a) => ({ field_id: id, principal: String(a.principal), level: a.level }) as AccessRow),
      };
    });
  }

  async listAudit(filter: { partnerId?: string; fieldId?: string; limit?: number }): Promise<AuditRow[]> {
    const sql = this.sql;
    const rows = await sql`
      select * from crm_fields.custom_field_audit_log
       where true
         ${filter.partnerId ? sql`and partner_id = ${filter.partnerId}::uuid` : sql``}
         ${filter.fieldId ? sql`and field_id = ${filter.fieldId}::uuid` : sql``}
       order by created_at desc
       limit ${filter.limit ?? 200}`;
    return rows.map(toAudit);
  }

  async countRecentAudit(actorEmail: string, action: AuditAction, sinceIso: string): Promise<number> {
    const [row] = await this.sql`
      select count(*)::int as n from crm_fields.custom_field_audit_log
       where lower(actor_email) = lower(${actorEmail}) and action = ${action} and created_at >= ${sinceIso}::timestamptz`;
    return Number(row?.n ?? 0);
  }

  async commit(cs: ChangeSet): Promise<void> {
    try {
      await this.sql.begin(async (tx) => {
        for (const e of cs.expect) {
          const rows = e.kind === 'field'
            ? await tx`select version from crm_fields.partner_custom_fields where id = ${e.id}::uuid for update`
            : await tx`select version from crm_fields.partner_custom_field_values where field_id = ${e.id}::uuid for update`;
          const current = rows.length ? Number(rows[0].version) : e.kind === 'value' ? 0 : -1;
          if (current !== e.version) {
            throw new CustomFieldError(409, 'VERSION_CONFLICT', 'Someone else changed this field. Reload to see the latest.');
          }
        }
        if (cs.hardDeleteFieldIds.length) {
          await tx`delete from crm_fields.partner_custom_fields where id = any(${cs.hardDeleteFieldIds}::uuid[])`;
        }
        for (const f of cs.upsertFields) {
          await tx`
            insert into crm_fields.partner_custom_fields (
              id, partner_id, api_key, label, help_text, field_type, is_required, default_value, validation,
              currency_code, sort_order, is_active, deleted_at, deleted_by_email, delete_reason, purge_after,
              orphaned_at, version, created_by_profile_id, created_by_email, created_at, updated_by_email, updated_at)
            values (
              ${f.id}::uuid, ${f.partner_id}::uuid, ${f.api_key}, ${f.label}, ${f.help_text}, ${f.field_type}, ${f.is_required},
              ${f.default_value === null ? null : tx.json(f.default_value as never)}, ${tx.json(f.validation as never)},
              ${f.currency_code}, ${f.sort_order}, ${f.is_active}, ${f.deleted_at}, ${f.deleted_by_email}, ${f.delete_reason},
              ${f.purge_after}, ${f.orphaned_at}, ${f.version}, ${f.created_by_profile_id}, ${f.created_by_email},
              ${f.created_at}, ${f.updated_by_email}, ${f.updated_at})
            on conflict (id) do update set
              partner_id = excluded.partner_id, api_key = excluded.api_key, label = excluded.label,
              help_text = excluded.help_text, field_type = excluded.field_type, is_required = excluded.is_required,
              default_value = excluded.default_value, validation = excluded.validation,
              currency_code = excluded.currency_code, sort_order = excluded.sort_order, is_active = excluded.is_active,
              deleted_at = excluded.deleted_at, deleted_by_email = excluded.deleted_by_email,
              delete_reason = excluded.delete_reason, purge_after = excluded.purge_after,
              orphaned_at = excluded.orphaned_at, version = excluded.version,
              updated_by_email = excluded.updated_by_email, updated_at = excluded.updated_at`;
        }
        if (cs.deleteOptionIds.length) {
          await tx`delete from crm_fields.partner_custom_field_options where id = any(${cs.deleteOptionIds}::uuid[])`;
        }
        for (const o of cs.upsertOptions) {
          await tx`
            insert into crm_fields.partner_custom_field_options (id, field_id, label, sort_order, is_active, is_default, created_at)
            values (${o.id}::uuid, ${o.field_id}::uuid, ${o.label}, ${o.sort_order}, ${o.is_active}, ${o.is_default}, ${o.created_at})
            on conflict (id) do update set
              label = excluded.label, sort_order = excluded.sort_order,
              is_active = excluded.is_active, is_default = excluded.is_default`;
        }
        for (const v of cs.upsertValues) {
          await tx`
            insert into crm_fields.partner_custom_field_values (
              field_id, partner_id, value_text, value_number, value_date, value_bool, value_option_ids,
              is_compliant, version, updated_by_email, updated_at)
            values (
              ${v.field_id}::uuid, ${v.partner_id}::uuid, ${v.value_text}, ${v.value_number}, ${v.value_date}::date,
              ${v.value_bool}, ${v.value_option_ids}::uuid[], ${v.is_compliant}, ${v.version}, ${v.updated_by_email}, ${v.updated_at})
            on conflict (field_id) do update set
              partner_id = excluded.partner_id, value_text = excluded.value_text, value_number = excluded.value_number,
              value_date = excluded.value_date, value_bool = excluded.value_bool,
              value_option_ids = excluded.value_option_ids, is_compliant = excluded.is_compliant,
              version = excluded.version, updated_by_email = excluded.updated_by_email, updated_at = excluded.updated_at`;
        }
        for (const { field_id, rows } of cs.replaceAccess) {
          await tx`delete from crm_fields.partner_custom_field_access where field_id = ${field_id}::uuid`;
          for (const a of rows) {
            await tx`insert into crm_fields.partner_custom_field_access (field_id, principal, level)
                     values (${a.field_id}::uuid, ${a.principal}, ${a.level})`;
          }
        }
        for (const a of cs.audit) {
          await tx`
            insert into crm_fields.custom_field_audit_log (
              id, created_at, actor_profile_id, actor_email, actor_dept, actor_org_role, action,
              partner_id, field_id, field_api_key, before, after, request_id)
            values (
              ${a.id}::uuid, ${a.created_at}, ${a.actor_profile_id}, ${a.actor_email}, ${a.actor_dept}, ${a.actor_org_role},
              ${a.action}, ${a.partner_id}, ${a.field_id}, ${a.field_api_key},
              ${a.before === null ? null : tx.json(a.before as never)}, ${a.after === null ? null : tx.json(a.after as never)},
              ${a.request_id})`;
        }
      });
    } catch (err) {
      if (err instanceof CustomFieldError) throw err;
      const e = err as { code?: string; constraint_name?: string; message?: string };
      if (e.code === '23505' && String(e.constraint_name ?? '').includes('api_key')) {
        throw new CustomFieldError(409, 'API_KEY_TAKEN', 'This partner already has a field with that API key.');
      }
      if (e.code === '23505' && String(e.constraint_name ?? '').includes('label')) {
        throw new CustomFieldError(400, 'VALIDATION_FAILED', 'Two options have the same name.');
      }
      if (e.code === '40001' || e.code === '40P01') {
        throw new CustomFieldError(409, 'VERSION_CONFLICT', 'Someone else changed this field at the same time. Try again.');
      }
      throw err;
    }
  }
}
