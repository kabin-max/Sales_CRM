/**
 * Partner custom fields — in-memory repository.
 *
 * Used by tests, the browser's local (no backend) mode and the Vite dev
 * middleware (which persists `state` into .local-crm-db.json). Commits are
 * atomic: everything is validated first, then applied, then `onCommit` runs.
 */
import { CustomFieldError, type AccessRow, type AuditAction, type AuditRow, type FieldBundle, type FieldRow, type OptionRow, type ValueRow } from './types.ts';
import type { BundleFilter, ChangeSet, CustomFieldRepo } from './core.ts';

export interface CustomFieldState {
  fields: FieldRow[];
  options: OptionRow[];
  values: ValueRow[];
  access: AccessRow[];
  audit: AuditRow[];
}

export function emptyCustomFieldState(): CustomFieldState {
  return { fields: [], options: [], values: [], access: [], audit: [] };
}

const AUDIT_CAP = 5000;

function copy<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

export class MemoryCustomFieldRepo implements CustomFieldRepo {
  constructor(
    public state: CustomFieldState = emptyCustomFieldState(),
    private readonly onCommit?: (state: CustomFieldState) => void | Promise<void>,
  ) {
    this.state = { ...emptyCustomFieldState(), ...state };
  }

  async loadBundles(filter: BundleFilter): Promise<FieldBundle[]> {
    const deleted = filter.deleted ?? 'active';
    const fields = this.state.fields.filter((f) => {
      if (filter.partnerIds && !filter.partnerIds.includes(f.partner_id)) return false;
      if (filter.fieldIds && !filter.fieldIds.includes(f.id)) return false;
      if (deleted === 'active' && f.deleted_at) return false;
      if (deleted === 'deleted' && !f.deleted_at) return false;
      return true;
    });
    return copy(
      fields.map((field) => ({
        field,
        options: this.state.options.filter((o) => o.field_id === field.id),
        value: this.state.values.find((v) => v.field_id === field.id) ?? null,
        access: this.state.access.filter((a) => a.field_id === field.id),
      })),
    );
  }

  async listAudit(filter: { partnerId?: string; fieldId?: string; limit?: number }): Promise<AuditRow[]> {
    return copy(
      this.state.audit
        .filter((a) => (!filter.partnerId || a.partner_id === filter.partnerId) && (!filter.fieldId || a.field_id === filter.fieldId))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, filter.limit ?? 200),
    );
  }

  async countRecentAudit(actorEmail: string, action: AuditAction, sinceIso: string): Promise<number> {
    const email = actorEmail.toLowerCase();
    return this.state.audit.filter((a) => a.action === action && a.actor_email.toLowerCase() === email && a.created_at >= sinceIso).length;
  }

  async commit(cs: ChangeSet): Promise<void> {
    for (const e of cs.expect) {
      const current = e.kind === 'field'
        ? this.state.fields.find((f) => f.id === e.id)?.version
        : this.state.values.find((v) => v.field_id === e.id)?.version ?? 0;
      if (current !== e.version) throw new CustomFieldError(409, 'VERSION_CONFLICT', 'Someone else changed this field. Reload to see the latest.');
    }
    const next: CustomFieldState = copy(this.state);
    const upsert = <T>(list: T[], row: T, key: (r: T) => string) => {
      const i = list.findIndex((r) => key(r) === key(row));
      if (i >= 0) list[i] = copy(row);
      else list.push(copy(row));
    };
    for (const f of cs.upsertFields) upsert(next.fields, f, (r) => r.id);
    // Partial unique index: (partner_id, lower(api_key)) among non-deleted fields.
    const seen = new Set<string>();
    for (const f of next.fields) {
      if (f.deleted_at) continue;
      const k = `${f.partner_id}|${f.api_key.toLowerCase()}`;
      if (seen.has(k)) throw new CustomFieldError(409, 'API_KEY_TAKEN', `This partner already has a field with the API key "${f.api_key}".`);
      seen.add(k);
    }
    next.options = next.options.filter((o) => !cs.deleteOptionIds.includes(o.id));
    for (const o of cs.upsertOptions) upsert(next.options, o, (r) => r.id);
    for (const v of cs.upsertValues) upsert(next.values, v, (r) => r.field_id);
    for (const { field_id, rows } of cs.replaceAccess) {
      next.access = next.access.filter((a) => a.field_id !== field_id).concat(copy(rows));
    }
    if (cs.hardDeleteFieldIds.length) {
      const ids = new Set(cs.hardDeleteFieldIds);
      next.fields = next.fields.filter((f) => !ids.has(f.id));
      next.options = next.options.filter((o) => !ids.has(o.field_id));
      next.values = next.values.filter((v) => !ids.has(v.field_id));
      next.access = next.access.filter((a) => !ids.has(a.field_id));
    }
    next.audit = next.audit.concat(copy(cs.audit)).slice(-AUDIT_CAP);
    this.state = next;
    await this.onCommit?.(this.state);
  }
}
