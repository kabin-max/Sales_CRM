/**
 * Partner custom fields — business logic.
 *
 * The core decides; the repository stores. Every mutation is turned into one
 * ChangeSet (rows + audit entries + optimistic-version expectations) that the
 * repository must apply atomically. The same core runs in the Edge Function
 * (Postgres repo), the Vite dev middleware (JSON-file repo) and tests / local
 * mode (memory repo), so behaviour is identical everywhere.
 */
import {
  CustomFieldError,
  SYSTEM_ACTOR,
  type AccessLevel,
  type AccessRow,
  type Actor,
  type AuditAction,
  type AuditRow,
  type CurrencyCode,
  type FieldBundle,
  type FieldRow,
  type FieldType,
  type FieldValue,
  type FieldView,
  type OptionRow,
  type ValidationRules,
  type ValueRow,
} from './types.ts';
import {
  canEditDefinition,
  effectiveAccess,
  isValidPrincipal,
  permissionCodes,
  resolveCustomFieldPermissions,
  type CustomFieldPermission,
  type CustomFieldPermissionSet,
} from './policy.ts';
import {
  API_KEY_RE,
  DEFAULT_TIME_ZONE,
  HELP_TEXT_MAX,
  LABEL_MAX,
  MAX_OPTIONS,
  OPTION_LABEL_MAX,
  bad,
  checkRules,
  columnsToValue,
  emptyValueFor,
  formatValue,
  isCurrencyCode,
  isEmptyValue,
  isFieldType,
  isNumericType,
  isPicklistType,
  normalizeRules,
  parseValue,
  suggestApiKey,
  valueToColumns,
} from './validators.ts';
import { planTypeChange } from './typeChange.ts';

// ---- Repository contract ------------------------------------------------------

export interface VersionExpectation {
  kind: 'field' | 'value';
  id: string;
  version: number;
}

export interface ChangeSet {
  expect: VersionExpectation[];
  upsertFields: FieldRow[];
  upsertOptions: OptionRow[];
  deleteOptionIds: string[];
  upsertValues: ValueRow[];
  replaceAccess: { field_id: string; rows: AccessRow[] }[];
  hardDeleteFieldIds: string[];
  audit: AuditRow[];
}

export interface BundleFilter {
  partnerIds?: string[];
  fieldIds?: string[];
  /** default 'active': only fields that are not deleted */
  deleted?: 'active' | 'deleted' | 'any';
}

export interface CustomFieldRepo {
  loadBundles(filter: BundleFilter): Promise<FieldBundle[]>;
  listAudit(filter: { partnerId?: string; fieldId?: string; limit?: number }): Promise<AuditRow[]>;
  countRecentAudit(actorEmail: string, action: AuditAction, sinceIso: string): Promise<number>;
  /** Must apply everything atomically and throw CustomFieldError(409, 'VERSION_CONFLICT') on a stale expectation. */
  commit(changes: ChangeSet): Promise<void>;
}

export function emptyChangeSet(): ChangeSet {
  return { expect: [], upsertFields: [], upsertOptions: [], deleteOptionIds: [], upsertValues: [], replaceAccess: [], hardDeleteFieldIds: [], audit: [] };
}

// ---- Inputs -------------------------------------------------------------------

export interface OptionInput {
  id?: string;
  label: string;
  is_active?: boolean;
  is_default?: boolean;
}

export interface CreateFieldInput {
  partner_id: string;
  label: string;
  api_key?: string;
  field_type: FieldType;
  help_text?: string | null;
  is_required?: boolean;
  default_value?: unknown;
  validation?: ValidationRules;
  currency_code?: CurrencyCode | null;
  options?: OptionInput[];
  /** Initial value. For picklists give option label(s); ids do not exist yet. */
  value?: unknown;
}

export interface UpdateFieldInput {
  expected_version: number;
  label?: string;
  help_text?: string | null;
  api_key?: string;
  field_type?: FieldType;
  is_required?: boolean;
  default_value?: unknown;
  validation?: ValidationRules;
  currency_code?: CurrencyCode | null;
  sort_order?: number;
  /** Full desired option list. Options left out are removed. */
  options?: OptionInput[];
  /** removedOptionId → replacement option id (existing) or label (new option in `options`). */
  option_replacements?: Record<string, string>;
}

export interface UpdatePreview {
  field: FieldView;
  value_before: FieldValue;
  value_after: FieldValue;
  notes: string[];
}

export interface Limits {
  maxActiveFieldsPerPartner: number;
  maxCreatesPerMinute: number;
  deleteRetentionDays: number;
  orphanRetentionDays: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxActiveFieldsPerPartner: 50,
  maxCreatesPerMinute: 15,
  deleteRetentionDays: 15,
  orphanRetentionDays: 30,
};

export interface CoreContext {
  actor: Actor;
  repo: CustomFieldRepo;
  now?: () => Date;
  newId?: () => string;
  requestId?: string | null;
  timeZone?: string;
  limits?: Partial<Limits>;
  /** true = exists, false = does not exist, null = unknown (lookup unavailable). */
  partnerExists?: (partnerId: string) => Promise<boolean | null>;
}

export interface ExportRow {
  partner_id: string;
  field_label: string;
  api_key: string;
  field_type: FieldType;
  value: string;
  currency_code: string;
  status: 'active' | 'inactive';
  required: boolean;
  updated_by: string;
  updated_at: string;
}

export interface PartnerSummary {
  partner_id: string;
  field_count: number;
  missing_required: number;
  /** Visible labels and values, lower-cased, for client-side search. */
  search_text: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 86_400_000;

function defaultId(): string {
  return globalThis.crypto.randomUUID();
}

function clone<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

function forbidden(message = 'You do not have permission to do that.'): CustomFieldError {
  return new CustomFieldError(403, 'FORBIDDEN', message);
}

function notFound(message = 'That field does not exist or was deleted.'): CustomFieldError {
  return new CustomFieldError(404, 'NOT_FOUND', message);
}

function conflict(code: string, message: string, details?: Record<string, unknown>): CustomFieldError {
  return new CustomFieldError(409, code, message, details);
}

function cleanLabel(raw: unknown, field = 'label'): string {
  const label = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  if (!label) throw bad('Enter a field name.', field);
  if (label.length > LABEL_MAX) throw bad(`Field name must be ${LABEL_MAX} characters or fewer.`, field);
  return label;
}

function cleanHelp(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw bad('Help text must be text.', 'help_text');
  const v = raw.trim();
  if (v.length > HELP_TEXT_MAX) throw bad(`Help text must be ${HELP_TEXT_MAX} characters or fewer.`, 'help_text');
  return v || null;
}

/** Keeps only the rules that still apply to a (new) type. */
function rulesFor(type: FieldType, rules: ValidationRules): ValidationRules {
  const out: ValidationRules = {};
  for (const [k, v] of Object.entries(rules)) {
    try {
      Object.assign(out, normalizeRules(type, { [k]: v }));
    } catch {
      /* not applicable to this type */
    }
  }
  try {
    return normalizeRules(type, out);
  } catch {
    return {};
  }
}

export class CustomFieldCore {
  readonly actor: Actor;
  readonly perms: CustomFieldPermissionSet;
  private readonly repo: CustomFieldRepo;
  private readonly now: () => Date;
  private readonly newId: () => string;
  private readonly requestId: string | null;
  private readonly tz: string;
  private readonly limits: Limits;
  private readonly partnerExists: (id: string) => Promise<boolean | null>;

  constructor(ctx: CoreContext) {
    this.actor = ctx.actor;
    this.perms = resolveCustomFieldPermissions(ctx.actor);
    this.repo = ctx.repo;
    this.now = ctx.now ?? (() => new Date());
    this.newId = ctx.newId ?? defaultId;
    this.requestId = ctx.requestId ?? null;
    this.tz = ctx.timeZone ?? DEFAULT_TIME_ZONE;
    this.limits = { ...DEFAULT_LIMITS, ...(ctx.limits ?? {}) };
    this.partnerExists = ctx.partnerExists ?? (async () => null);
  }

  // ---- helpers ----------------------------------------------------------------

  private iso(offsetMs = 0): string {
    return new Date(this.now().getTime() + offsetMs).toISOString();
  }

  private requireActive(): void {
    if (this.actor.status !== 'active') throw forbidden('Your account is not active.');
  }

  private level(bundle: FieldBundle): AccessLevel {
    return effectiveAccess(this.actor, this.perms, bundle.access);
  }

  private audit(action: AuditAction, field: FieldRow | null, before: unknown, after: unknown): AuditRow {
    return {
      id: this.newId(),
      created_at: this.iso(),
      actor_profile_id: this.actor.profile_id,
      actor_email: this.actor.email,
      actor_dept: this.actor.department_code,
      actor_org_role: this.actor.org_role,
      action,
      partner_id: field?.partner_id ?? null,
      field_id: field?.id ?? null,
      field_api_key: field?.api_key ?? null,
      before: before === undefined ? null : clone(before),
      after: after === undefined ? null : clone(after),
      request_id: this.requestId,
    };
  }

  private async loadOne(fieldId: string, deleted: BundleFilter['deleted'] = 'active'): Promise<FieldBundle> {
    if (!UUID_RE.test(fieldId)) throw notFound();
    const [bundle] = await this.repo.loadBundles({ fieldIds: [fieldId], deleted });
    if (!bundle) throw notFound();
    return bundle;
  }

  /** Loads a visible, non-deleted field; hidden fields look like missing ones. */
  private async loadVisible(fieldId: string): Promise<FieldBundle> {
    const bundle = await this.loadOne(fieldId);
    if (this.level(bundle) === 'hidden') throw notFound();
    return bundle;
  }

  private async assertPartner(partnerId: string): Promise<void> {
    if (typeof partnerId !== 'string' || !UUID_RE.test(partnerId)) throw bad('Choose a partner.', 'partner_id');
    const exists = await this.partnerExists(partnerId);
    if (exists === false) throw new CustomFieldError(404, 'PARTNER_NOT_FOUND', 'That partner no longer exists.');
  }

  private async assertCapacity(partnerId: string, adding = 1): Promise<FieldBundle[]> {
    const existing = await this.repo.loadBundles({ partnerIds: [partnerId], deleted: 'active' });
    const active = existing.filter((b) => b.field.is_active).length;
    if (active + adding > this.limits.maxActiveFieldsPerPartner) {
      throw conflict('FIELD_LIMIT', `A partner can have at most ${this.limits.maxActiveFieldsPerPartner} active custom fields. Deactivate or delete one first.`);
    }
    return existing;
  }

  private async assertCreateRate(): Promise<void> {
    const since = this.iso(-60_000);
    const recent = await this.repo.countRecentAudit(this.actor.email, 'field.create', since);
    if (recent >= this.limits.maxCreatesPerMinute) {
      throw new CustomFieldError(429, 'RATE_LIMITED', 'Too many fields created in the last minute. Wait a moment and try again.');
    }
  }

  private keyTaken(existing: FieldBundle[], apiKey: string, exceptId?: string): boolean {
    return existing.some((b) => b.field.id !== exceptId && b.field.api_key.toLowerCase() === apiKey.toLowerCase());
  }

  private cleanApiKey(raw: unknown): string {
    const key = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (!API_KEY_RE.test(key)) {
      throw bad('API key must start with a letter and use only lowercase letters, numbers and underscores (max 40).', 'api_key');
    }
    return key;
  }

  private buildOptions(fieldId: string, type: FieldType, inputs: OptionInput[] | undefined, existing: OptionRow[] = []): OptionRow[] {
    if (!isPicklistType(type)) return [];
    const list = Array.isArray(inputs) ? inputs : [];
    if (list.length === 0) throw bad('Add at least one option.', 'options');
    if (list.length > MAX_OPTIONS) throw bad(`A picklist can have at most ${MAX_OPTIONS} options.`, 'options');
    const seen = new Set<string>();
    const rows: OptionRow[] = list.map((o, i) => {
      const label = typeof o?.label === 'string' ? o.label.trim().replace(/\s+/g, ' ') : '';
      if (!label) throw bad('Options cannot be blank.', 'options');
      if (label.length > OPTION_LABEL_MAX) throw bad(`Options must be ${OPTION_LABEL_MAX} characters or fewer.`, 'options');
      const k = label.toLowerCase();
      if (seen.has(k)) throw bad(`"${label}" is listed twice.`, 'options');
      seen.add(k);
      const prior = o.id ? existing.find((e) => e.id === o.id) : undefined;
      if (o.id && !prior) throw bad('An option does not belong to this field.', 'options');
      return {
        id: prior?.id ?? this.newId(),
        field_id: fieldId,
        label,
        sort_order: i,
        is_active: o.is_active !== false,
        is_default: o.is_default === true,
        created_at: prior?.created_at ?? this.iso(),
      };
    });
    if (!rows.some((r) => r.is_active)) throw bad('Keep at least one option active.', 'options');
    const defaults = rows.filter((r) => r.is_default);
    if (type === 'picklist' && defaults.length > 1) throw bad('A picklist can have only one default option.', 'options');
    if (defaults.some((d) => !d.is_active)) throw bad('The default option must be active.', 'options');
    return rows;
  }

  private defaultFor(field: FieldRow, options: OptionRow[]): FieldValue {
    if (field.field_type === 'picklist') return options.find((o) => o.is_default && o.is_active)?.id ?? null;
    if (field.field_type === 'multi_picklist') return options.filter((o) => o.is_default && o.is_active).map((o) => o.id);
    if (field.field_type === 'checkbox') return field.default_value === true;
    return field.default_value ?? emptyValueFor(field.field_type);
  }

  private parseDefault(field: FieldRow, raw: unknown): FieldValue {
    if (isPicklistType(field.field_type)) return null; // picklist defaults live on options
    if (field.field_type === 'checkbox') return raw === true || raw === 'true';
    const v = parseValue({ ...field, label: 'Default value' }, [], raw);
    if (isEmptyValue(field.field_type, v)) return null;
    const msg = checkRules({ ...field, label: 'Default value' }, v, this.now(), this.tz);
    if (msg) throw bad(msg, 'default_value');
    return v;
  }

  private valueRow(field: FieldRow, value: FieldValue, version: number): ValueRow {
    return {
      field_id: field.id,
      partner_id: field.partner_id,
      ...valueToColumns(field.field_type, value),
      is_compliant: checkRules(field, value, this.now(), this.tz) === null,
      version,
      updated_by_email: this.actor.email,
      updated_at: this.iso(),
    };
  }

  view(bundle: FieldBundle, level = this.level(bundle)): FieldView {
    const { field, options, value } = bundle;
    const v = columnsToValue(field.field_type, value);
    return {
      id: field.id,
      partner_id: field.partner_id,
      api_key: field.api_key,
      label: field.label,
      help_text: field.help_text,
      field_type: field.field_type,
      is_required: field.is_required,
      default_value: field.default_value,
      validation: field.validation,
      currency_code: field.currency_code,
      sort_order: field.sort_order,
      is_active: field.is_active,
      version: field.version,
      value: v,
      value_version: value?.version ?? 0,
      value_updated_at: value?.updated_at ?? null,
      value_updated_by: value?.updated_by_email ?? null,
      options: [...options]
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((o) => ({ id: o.id, label: o.label, sort_order: o.sort_order, is_active: o.is_active, is_default: o.is_default })),
      access_level: level === 'edit' ? 'edit' : 'read',
      missing_required: field.is_active && field.is_required && isEmptyValue(field.field_type, v),
      non_compliant: checkRules(field, v, this.now(), this.tz) !== null,
      created_by_email: field.created_by_email,
      created_at: field.created_at,
      updated_at: field.updated_at,
      ...(this.perms.manage ? { access_rules: bundle.access.map((a) => ({ principal: a.principal, level: a.level })) } : {}),
      ...(field.deleted_at
        ? { deleted_at: field.deleted_at, purge_after: field.purge_after, delete_reason: field.delete_reason }
        : {}),
    };
  }

  private sortBundles(bundles: FieldBundle[]): FieldBundle[] {
    return [...bundles].sort(
      (a, b) => a.field.sort_order - b.field.sort_order || a.field.created_at.localeCompare(b.field.created_at),
    );
  }

  // ---- reads ----------------------------------------------------------------------

  me(): { email: string; permissions: CustomFieldPermission[]; set: CustomFieldPermissionSet } {
    return { email: this.actor.email, permissions: permissionCodes(this.perms), set: { ...this.perms } };
  }

  async listFields(partnerId: string, opts: { includeInactive?: boolean } = {}): Promise<FieldView[]> {
    this.requireActive();
    if (!UUID_RE.test(partnerId)) throw bad('Choose a partner.', 'partner_id');
    const bundles = await this.repo.loadBundles({ partnerIds: [partnerId], deleted: 'active' });
    return this.sortBundles(bundles)
      .filter((b) => opts.includeInactive || b.field.is_active)
      .map((b) => ({ b, level: this.level(b) }))
      .filter(({ level }) => level !== 'hidden')
      .map(({ b, level }) => this.view(b, level));
  }

  async summary(partnerIds: string[]): Promise<PartnerSummary[]> {
    this.requireActive();
    const ids = (partnerIds || []).filter((id) => UUID_RE.test(id));
    if (ids.length === 0) return [];
    const bundles = await this.repo.loadBundles({ partnerIds: ids, deleted: 'active' });
    const out = new Map<string, PartnerSummary>(ids.map((id) => [id, { partner_id: id, field_count: 0, missing_required: 0, search_text: '' }]));
    for (const b of bundles) {
      if (!b.field.is_active || this.level(b) === 'hidden') continue;
      const s = out.get(b.field.partner_id);
      if (!s) continue;
      const view = this.view(b);
      s.field_count += 1;
      if (view.missing_required) s.missing_required += 1;
      s.search_text += ` ${b.field.label} ${formatValue(b.field, b.options, view.value)}`.toLowerCase();
    }
    return [...out.values()].map((s) => ({ ...s, search_text: s.search_text.trim() }));
  }

  async exportRows(partnerIds: string[] | 'all', opts: { includeInactive?: boolean } = {}): Promise<ExportRow[]> {
    this.requireActive();
    const filter: BundleFilter = { deleted: 'active' };
    if (partnerIds !== 'all') filter.partnerIds = partnerIds.filter((id) => UUID_RE.test(id));
    if (filter.partnerIds && filter.partnerIds.length === 0) return [];
    const bundles = await this.repo.loadBundles(filter);
    return bundles
      .filter((b) => (opts.includeInactive || b.field.is_active) && this.level(b) !== 'hidden')
      .sort((a, b) => a.field.partner_id.localeCompare(b.field.partner_id) || a.field.sort_order - b.field.sort_order)
      .map((b) => {
        const v = columnsToValue(b.field.field_type, b.value);
        return {
          partner_id: b.field.partner_id,
          field_label: b.field.label,
          api_key: b.field.api_key,
          field_type: b.field.field_type,
          value: formatValue(b.field, b.options, v),
          currency_code: b.field.currency_code ?? '',
          status: b.field.is_active ? 'active' : 'inactive',
          required: b.field.is_required,
          updated_by: b.value?.updated_by_email ?? '',
          updated_at: b.value?.updated_at ?? '',
        } satisfies ExportRow;
      });
  }

  /** Admin/Finance overview: every visible field (definitions + values) across partners. */
  async listAll(opts: { includeInactive?: boolean } = {}): Promise<FieldView[]> {
    this.requireActive();
    const bundles = await this.repo.loadBundles({ deleted: 'active' });
    return this.sortBundles(bundles)
      .filter((b) => opts.includeInactive || b.field.is_active)
      .map((b) => ({ b, level: this.level(b) }))
      .filter(({ level }) => level !== 'hidden')
      .map(({ b, level }) => this.view(b, level));
  }

  async listTrash(partnerId?: string): Promise<FieldView[]> {
    if (!this.perms.manage) throw forbidden();
    const bundles = await this.repo.loadBundles({ deleted: 'deleted', ...(partnerId ? { partnerIds: [partnerId] } : {}) });
    const now = this.iso();
    return bundles
      .filter((b) => b.field.delete_reason !== 'partner_deleted' && (b.field.purge_after ?? '') > now)
      .sort((a, b) => (b.field.deleted_at ?? '').localeCompare(a.field.deleted_at ?? ''))
      .map((b) => this.view(b, 'read'));
  }

  async listOrphans(): Promise<FieldView[]> {
    if (!this.perms.manage) throw forbidden();
    const bundles = await this.repo.loadBundles({ deleted: 'deleted' });
    return bundles.filter((b) => b.field.delete_reason === 'partner_deleted').map((b) => this.view(b, 'read'));
  }

  async listAudit(filter: { partnerId?: string; fieldId?: string; limit?: number }): Promise<AuditRow[]> {
    this.requireActive();
    if (!this.perms.manage && !this.perms.view) throw forbidden();
    const rows = await this.repo.listAudit({ ...filter, limit: Math.min(filter.limit ?? 200, 1000) });
    if (this.perms.manage) return rows;
    // Non-managers only see history of fields currently visible to them.
    const ids = [...new Set(rows.map((r) => r.field_id).filter((id): id is string => !!id))];
    const bundles = ids.length ? await this.repo.loadBundles({ fieldIds: ids, deleted: 'active' }) : [];
    const visible = new Set(bundles.filter((b) => this.level(b) !== 'hidden').map((b) => b.field.id));
    return rows.filter((r) => r.field_id && visible.has(r.field_id));
  }

  // ---- create / clone ---------------------------------------------------------------

  async createField(input: CreateFieldInput): Promise<FieldView> {
    this.requireActive();
    if (!this.perms.create) throw forbidden('Only Finance and admins can create custom fields.');
    if (!input || typeof input !== 'object') throw bad('Missing field details.');
    await this.assertPartner(input.partner_id);
    await this.assertCreateRate();
    const existing = await this.assertCapacity(input.partner_id);

    const label = cleanLabel(input.label);
    if (!isFieldType(input.field_type)) throw bad('Choose a field type.', 'field_type');
    const type = input.field_type;

    let apiKey: string;
    if (input.api_key !== undefined && input.api_key !== null && String(input.api_key).trim() !== '') {
      apiKey = this.cleanApiKey(input.api_key);
      if (this.keyTaken(existing, apiKey)) {
        throw conflict('API_KEY_TAKEN', `This partner already has a field with the API key "${apiKey}".`, { field: 'api_key' });
      }
    } else {
      const base = suggestApiKey(label);
      apiKey = base;
      for (let n = 2; this.keyTaken(existing, apiKey); n++) apiKey = `${base.slice(0, 36)}_${n}`;
    }

    const isRequired = input.is_required === true;
    if (type === 'checkbox' && isRequired) throw bad('A checkbox always has a value, so it cannot be required.', 'is_required');
    let currency: CurrencyCode | null = null;
    if (type === 'currency') {
      currency = input.currency_code ?? 'NPR';
      if (!isCurrencyCode(currency)) throw bad('Choose NPR or USD.', 'currency_code');
    }

    const id = this.newId();
    const now = this.iso();
    const field: FieldRow = {
      id,
      partner_id: input.partner_id,
      api_key: apiKey,
      label,
      help_text: cleanHelp(input.help_text),
      field_type: type,
      is_required: isRequired,
      default_value: null,
      validation: normalizeRules(type, input.validation),
      currency_code: currency,
      sort_order: existing.reduce((m, b) => Math.max(m, b.field.sort_order + 1), 0),
      is_active: true,
      deleted_at: null,
      deleted_by_email: null,
      delete_reason: null,
      purge_after: null,
      orphaned_at: null,
      version: 1,
      created_by_profile_id: this.actor.profile_id,
      created_by_email: this.actor.email,
      created_at: now,
      updated_by_email: this.actor.email,
      updated_at: now,
    };
    const options = this.buildOptions(id, type, input.options);
    field.default_value = this.parseDefault(field, input.default_value);

    // Initial value: picklists are given by label; fall back to the default.
    let rawValue: unknown = input.value;
    if (isPicklistType(type) && rawValue !== undefined && rawValue !== null && rawValue !== '') {
      const byLabel = (l: unknown) => {
        const match = options.find((o) => o.label.toLowerCase() === String(l).trim().toLowerCase());
        if (!match) throw bad(`"${String(l)}" is not one of the options.`, 'value');
        if (!match.is_active) throw bad(`"${match.label}" is inactive.`, 'value');
        return match.id;
      };
      rawValue = type === 'picklist' ? byLabel(rawValue) : (Array.isArray(rawValue) ? rawValue : [rawValue]).map(byLabel);
    }
    let value = parseValue(field, options, rawValue);
    if (isEmptyValue(type, value) && !(type === 'checkbox' && rawValue !== undefined && rawValue !== null)) {
      value = this.defaultFor(field, options);
    }
    if (isRequired && isEmptyValue(type, value)) {
      throw bad(`${label} is required, so give it a value or a default.`, 'value');
    }
    const ruleError = checkRules(field, value, this.now(), this.tz);
    if (ruleError) throw bad(ruleError, 'value');

    const cs = emptyChangeSet();
    cs.upsertFields.push(field);
    cs.upsertOptions.push(...options);
    cs.upsertValues.push(this.valueRow(field, value, 1));
    const bundle: FieldBundle = { field, options, value: cs.upsertValues[0], access: [] };
    cs.audit.push(this.audit('field.create', field, null, { field, options, value }));
    await this.repo.commit(cs);
    return this.view(bundle);
  }

  async cloneField(fieldId: string, targetPartnerId: string, apiKey?: string): Promise<FieldView> {
    this.requireActive();
    if (!this.perms.create) throw forbidden();
    const source = await this.loadVisible(fieldId);
    await this.assertPartner(targetPartnerId);
    await this.assertCreateRate();
    const existing = await this.assertCapacity(targetPartnerId);
    const key = apiKey ? this.cleanApiKey(apiKey) : source.field.api_key;
    if (this.keyTaken(existing, key)) {
      throw conflict('API_KEY_TAKEN', `That partner already has a field with the API key "${key}". Choose another key.`, { field: 'api_key' });
    }
    const id = this.newId();
    const now = this.iso();
    const field: FieldRow = {
      ...clone(source.field),
      id,
      partner_id: targetPartnerId,
      api_key: key,
      is_active: true,
      sort_order: existing.reduce((m, b) => Math.max(m, b.field.sort_order + 1), 0),
      version: 1,
      created_by_profile_id: this.actor.profile_id,
      created_by_email: this.actor.email,
      created_at: now,
      updated_by_email: this.actor.email,
      updated_at: now,
      deleted_at: null,
      deleted_by_email: null,
      delete_reason: null,
      purge_after: null,
      orphaned_at: null,
    };
    const idMap = new Map<string, string>();
    const options = source.options.map((o) => {
      const nid = this.newId();
      idMap.set(o.id, nid);
      return { ...o, id: nid, field_id: id, created_at: now };
    });
    const value = this.defaultFor(field, options);
    const cs = emptyChangeSet();
    cs.upsertFields.push(field);
    cs.upsertOptions.push(...options);
    cs.upsertValues.push(this.valueRow(field, value, 1));
    cs.replaceAccess.push({ field_id: id, rows: source.access.map((a) => ({ ...a, field_id: id })) });
    cs.audit.push(this.audit('field.clone', field, { source_field_id: source.field.id, source_partner_id: source.field.partner_id }, { field, options }));
    await this.repo.commit(cs);
    return this.view({ field, options, value: cs.upsertValues[0], access: cs.replaceAccess[0].rows });
  }

  // ---- values ---------------------------------------------------------------------

  async setValue(fieldId: string, raw: unknown, expectedValueVersion: number): Promise<FieldView> {
    this.requireActive();
    const bundle = await this.loadVisible(fieldId);
    const { field, options } = bundle;
    if (this.level(bundle) !== 'edit') throw forbidden('You can view this field but not change it.');
    if (!field.is_active) throw conflict('FIELD_INACTIVE', 'This field is inactive. Reactivate it to change its value.');
    const currentVersion = bundle.value?.version ?? 0;
    if (expectedValueVersion !== currentVersion) {
      throw conflict('VERSION_CONFLICT', 'Someone else changed this value. Reload to see the latest.');
    }
    const before = columnsToValue(field.field_type, bundle.value);
    const value = parseValue(field, options, raw);

    // Inactive options: may be kept, may not be newly chosen.
    const prior = new Set(Array.isArray(before) ? before : typeof before === 'string' && isPicklistType(field.field_type) ? [before] : []);
    const chosen = Array.isArray(value) ? value : field.field_type === 'picklist' && typeof value === 'string' ? [value] : [];
    for (const id of chosen) {
      const opt = options.find((o) => o.id === id);
      if (opt && !opt.is_active && !prior.has(id)) throw bad(`"${opt.label}" is inactive and cannot be chosen.`, 'value');
    }
    if (field.is_required && isEmptyValue(field.field_type, value)) throw bad(`${field.label} is required.`, 'value');
    const ruleError = checkRules(field, value, this.now(), this.tz);
    if (ruleError) throw bad(ruleError, 'value');

    const row = this.valueRow(field, value, currentVersion + 1);
    const cs = emptyChangeSet();
    cs.expect.push({ kind: 'value', id: field.id, version: currentVersion });
    cs.upsertValues.push(row);
    cs.audit.push(this.audit('value.set', field, { value: before }, { value }));
    await this.repo.commit(cs);
    return this.view({ ...bundle, value: row });
  }

  // ---- definition edits -------------------------------------------------------------

  async updateField(fieldId: string, patch: UpdateFieldInput, opts: { dryRun?: boolean } = {}): Promise<UpdatePreview> {
    this.requireActive();
    const bundle = await this.loadVisible(fieldId);
    const { field } = bundle;
    if (!canEditDefinition(this.actor, this.perms, field)) {
      throw forbidden('Only the person who created this field, a Finance team lead or an admin can change it.');
    }
    if (patch?.expected_version !== field.version) {
      throw conflict('VERSION_CONFLICT', 'Someone else changed this field. Reload to see the latest.');
    }
    const notes: string[] = [];
    const before = columnsToValue(field.field_type, bundle.value);
    const hasValue = !isEmptyValue(field.field_type, before) && !(field.field_type === 'checkbox' && before === false);
    const next: FieldRow = clone(field);

    if (patch.label !== undefined) next.label = cleanLabel(patch.label);
    if (patch.help_text !== undefined) next.help_text = cleanHelp(patch.help_text);
    if (patch.sort_order !== undefined) {
      if (!Number.isInteger(patch.sort_order) || patch.sort_order < 0) throw bad('Order must be a whole number.', 'sort_order');
      next.sort_order = patch.sort_order;
    }

    // API key
    if (patch.api_key !== undefined && patch.api_key !== field.api_key) {
      if (!this.perms.manage) throw forbidden('Only a Finance team lead or an admin can change an API key.');
      next.api_key = this.cleanApiKey(patch.api_key);
      const siblings = await this.repo.loadBundles({ partnerIds: [field.partner_id], deleted: 'active' });
      if (this.keyTaken(siblings, next.api_key, field.id)) {
        throw conflict('API_KEY_TAKEN', `This partner already has a field with the API key "${next.api_key}".`, { field: 'api_key' });
      }
      notes.push('Exports and integrations that use the old API key will need updating.');
    }

    // Type
    const targetType = patch.field_type ?? field.field_type;
    if (!isFieldType(targetType)) throw bad('Choose a field type.', 'field_type');
    const typeChanged = targetType !== field.field_type;
    next.field_type = targetType;
    next.validation = patch.validation !== undefined
      ? normalizeRules(targetType, patch.validation)
      : typeChanged ? rulesFor(targetType, field.validation) : field.validation;

    let value: FieldValue = before;
    let createOptionFromValue: string | undefined;
    if (typeChanged) {
      if (hasValue && !this.perms.manage) throw forbidden('Only a Finance team lead or an admin can change the type of a field that has a value.');
      const plan = planTypeChange(field, bundle.options, before, targetType, next.validation);
      if (!plan.ok) throw conflict('TYPE_CHANGE_BLOCKED', plan.reason);
      value = plan.value;
      createOptionFromValue = plan.createOptionFromValue;
      if (plan.note) notes.push(plan.note);
    } else if (isNumericType(targetType) && typeof before === 'number') {
      const reparsed = parseValue(next, [], before) as number;
      if (reparsed !== before) notes.push(`The value is rounded from ${before} to ${reparsed}.`);
      value = reparsed;
    }

    // Currency
    if (targetType === 'currency') {
      const code = patch.currency_code !== undefined ? patch.currency_code : field.currency_code ?? 'NPR';
      if (!isCurrencyCode(code)) throw bad('Choose NPR or USD.', 'currency_code');
      if (field.field_type === 'currency' && code !== field.currency_code && hasValue) {
        throw conflict('CURRENCY_LOCKED', 'Clear the value before changing the currency, so the amount is not misread.');
      }
      next.currency_code = code;
    } else {
      next.currency_code = null;
    }

    // Required
    if (patch.is_required !== undefined) next.is_required = patch.is_required === true;
    if (next.field_type === 'checkbox' && next.is_required) throw bad('A checkbox always has a value, so it cannot be required.', 'is_required');

    // Options
    const cs = emptyChangeSet();
    let options: OptionRow[] = bundle.options;
    if (isPicklistType(targetType)) {
      let desired: OptionInput[] | undefined = patch.options;
      if (desired === undefined) {
        desired = isPicklistType(field.field_type)
          ? bundle.options.sort((a, b) => a.sort_order - b.sort_order).map((o) => ({ id: o.id, label: o.label, is_active: o.is_active, is_default: o.is_default }))
          : [];
      }
      if (createOptionFromValue && !desired.some((o) => o.label.trim().toLowerCase() === createOptionFromValue!.toLowerCase())) {
        desired = [...desired, { label: createOptionFromValue }];
      }
      const keep = isPicklistType(field.field_type) ? bundle.options : [];
      options = this.buildOptions(field.id, targetType, desired, keep);
      if (createOptionFromValue) {
        value = options.find((o) => o.label.toLowerCase() === createOptionFromValue!.toLowerCase())!.id;
      }
      // Removed options that the value uses need a replacement.
      const removed = keep.filter((o) => !options.some((n) => n.id === o.id));
      const replacements = patch.option_replacements ?? {};
      const selected = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
      let selection = [...selected];
      for (const r of removed) {
        if (!selection.includes(r.id)) continue;
        const target = replacements[r.id];
        const replacement = target ? options.find((o) => o.id === target || o.label.toLowerCase() === target.toLowerCase()) : undefined;
        if (!replacement) {
          throw conflict('OPTION_IN_USE', `"${r.label}" is used by the saved value. Deactivate it instead, or choose a replacement.`, { option_id: r.id });
        }
        if (!replacement.is_active) throw bad('The replacement option must be active.', 'option_replacements');
        selection = selection.map((id) => (id === r.id ? replacement.id : id));
        notes.push(`The saved value changes from "${r.label}" to "${replacement.label}".`);
      }
      selection = [...new Set(selection)];
      if (targetType === 'picklist') value = selection[0] ?? null;
      else value = selection;
      cs.deleteOptionIds.push(...removed.map((o) => o.id));
    } else {
      if (patch.options !== undefined && patch.options.length > 0) throw bad(`${targetType} fields do not have options.`, 'options');
      cs.deleteOptionIds.push(...bundle.options.map((o) => o.id));
      options = [];
    }

    // Default
    if (patch.default_value !== undefined) next.default_value = this.parseDefault(next, patch.default_value);
    else if (typeChanged) next.default_value = isPicklistType(targetType) ? null : targetType === 'checkbox' ? false : null;
    else if (next.default_value !== null && !isPicklistType(targetType)) {
      const msg = checkRules({ ...next, label: 'Default value' }, next.default_value, this.now(), this.tz);
      if (msg) throw bad(msg, 'default_value');
    }

    if (next.is_required && !field.is_required && isEmptyValue(next.field_type, value)) {
      notes.push('The field is now required but has no value. It will show "Missing required value" until someone fills it in.');
    }
    if (checkRules(next, value, this.now(), this.tz) !== null) {
      notes.push('The saved value no longer meets the validation rules. It stays as it is, and must comply the next time it is changed.');
    }

    next.version = field.version + 1;
    next.updated_by_email = this.actor.email;
    next.updated_at = this.iso();
    const valueVersion = bundle.value?.version ?? 0;
    const valueChanged = JSON.stringify(value) !== JSON.stringify(before) || typeChanged;
    const valueRow = valueChanged ? this.valueRow(next, value, valueVersion + 1) : bundle.value
      ? { ...bundle.value, is_compliant: checkRules(next, value, this.now(), this.tz) === null }
      : this.valueRow(next, value, 1);
    const preview: UpdatePreview = {
      field: this.view({ field: next, options, value: valueRow, access: bundle.access }),
      value_before: before,
      value_after: value,
      notes,
    };
    if (opts.dryRun) return preview;

    cs.expect.push({ kind: 'field', id: field.id, version: field.version });
    if (valueChanged && bundle.value) cs.expect.push({ kind: 'value', id: field.id, version: valueVersion });
    cs.upsertFields.push(next);
    cs.upsertOptions.push(...options);
    cs.upsertValues.push(valueRow);
    cs.audit.push(
      this.audit(typeChanged ? 'field.type_change' : 'field.update', next, { field, options: bundle.options, value: before }, { field: next, options, value }),
    );
    await this.repo.commit(cs);
    return preview;
  }

  async setActive(fieldId: string, active: boolean, expectedVersion?: number): Promise<FieldView> {
    this.requireActive();
    const bundle = await this.loadVisible(fieldId);
    const { field } = bundle;
    if (!canEditDefinition(this.actor, this.perms, field)) throw forbidden();
    if (expectedVersion !== undefined && expectedVersion !== field.version) {
      throw conflict('VERSION_CONFLICT', 'Someone else changed this field. Reload to see the latest.');
    }
    if (field.is_active === active) return this.view(bundle);
    if (active) await this.assertCapacity(field.partner_id);
    const next: FieldRow = { ...field, is_active: active, version: field.version + 1, updated_by_email: this.actor.email, updated_at: this.iso() };
    const cs = emptyChangeSet();
    cs.expect.push({ kind: 'field', id: field.id, version: field.version });
    cs.upsertFields.push(next);
    cs.audit.push(this.audit(active ? 'field.activate' : 'field.deactivate', next, { is_active: field.is_active }, { is_active: active }));
    await this.repo.commit(cs);
    return this.view({ ...bundle, field: next });
  }

  async setAccess(fieldId: string, rows: { principal: string; level: AccessLevel }[]): Promise<FieldView> {
    this.requireActive();
    if (!this.perms.manage) throw forbidden('Only a Finance team lead or an admin can change who can see a field.');
    const bundle = await this.loadOne(fieldId);
    if (!Array.isArray(rows) || rows.length > 50) throw bad('Give up to 50 access rules.', 'access');
    const map = new Map<string, AccessLevel>();
    for (const r of rows) {
      if (!r || typeof r.principal !== 'string' || !isValidPrincipal(r.principal)) throw bad('Unknown department or role in access rules.', 'access');
      if (!['hidden', 'read', 'edit'].includes(r.level)) throw bad('Access must be hidden, read or edit.', 'access');
      map.set(r.principal, r.level);
    }
    const access: AccessRow[] = [...map.entries()].map(([principal, level]) => ({ field_id: fieldId, principal, level }));
    const next: FieldRow = { ...bundle.field, version: bundle.field.version + 1, updated_by_email: this.actor.email, updated_at: this.iso() };
    const cs = emptyChangeSet();
    cs.expect.push({ kind: 'field', id: fieldId, version: bundle.field.version });
    cs.upsertFields.push(next);
    cs.replaceAccess.push({ field_id: fieldId, rows: access });
    cs.audit.push(this.audit('fls.update', next, bundle.access, access));
    await this.repo.commit(cs);
    return this.view({ ...bundle, field: next, access }, 'edit');
  }

  // ---- delete / restore / erase -----------------------------------------------------

  async softDelete(fieldId: string): Promise<{ purge_after: string }> {
    this.requireActive();
    const bundle = await this.loadVisible(fieldId);
    const { field } = bundle;
    if (!canEditDefinition(this.actor, this.perms, field)) throw forbidden();
    const next: FieldRow = {
      ...field,
      deleted_at: this.iso(),
      deleted_by_email: this.actor.email,
      delete_reason: 'user',
      purge_after: this.iso(this.limits.deleteRetentionDays * DAY_MS),
      version: field.version + 1,
      updated_by_email: this.actor.email,
      updated_at: this.iso(),
    };
    const cs = emptyChangeSet();
    cs.expect.push({ kind: 'field', id: field.id, version: field.version });
    cs.upsertFields.push(next);
    cs.audit.push(this.audit('field.delete', next, { field, options: bundle.options, value: bundle.value }, { purge_after: next.purge_after }));
    await this.repo.commit(cs);
    return { purge_after: next.purge_after! };
  }

  async restore(fieldId: string, newApiKey?: string): Promise<FieldView> {
    this.requireActive();
    if (!this.perms.manage) throw forbidden('Only a Finance team lead or an admin can restore fields.');
    const bundle = await this.loadOne(fieldId, 'deleted');
    const { field } = bundle;
    if (field.delete_reason === 'partner_deleted') {
      throw conflict('PARTNER_DELETED', 'This field belonged to a partner that was deleted. An admin can move it to another partner instead.');
    }
    if (!field.purge_after || field.purge_after <= this.iso()) throw notFound('This field was permanently deleted.');
    const siblings = await this.assertCapacity(field.partner_id);
    const key = newApiKey ? this.cleanApiKey(newApiKey) : field.api_key;
    if (this.keyTaken(siblings, key, field.id)) {
      throw conflict('API_KEY_TAKEN', `The API key "${key}" is now used by another field. Choose a new key to restore this one.`, { field: 'api_key' });
    }
    const next: FieldRow = {
      ...field,
      api_key: key,
      deleted_at: null,
      deleted_by_email: null,
      delete_reason: null,
      purge_after: null,
      version: field.version + 1,
      updated_by_email: this.actor.email,
      updated_at: this.iso(),
    };
    const cs = emptyChangeSet();
    cs.expect.push({ kind: 'field', id: field.id, version: field.version });
    cs.upsertFields.push(next);
    cs.audit.push(this.audit('field.restore', next, { deleted_at: field.deleted_at, api_key: field.api_key }, { api_key: key }));
    await this.repo.commit(cs);
    return this.view({ ...bundle, field: next });
  }

  async erase(fieldId: string, confirmApiKey: string): Promise<void> {
    this.requireActive();
    if (!this.perms.erase) throw forbidden('Only admins can permanently erase a field.');
    const bundle = await this.loadOne(fieldId, 'any');
    if (String(confirmApiKey ?? '').trim().toLowerCase() !== bundle.field.api_key) {
      throw bad(`Type the API key "${bundle.field.api_key}" to confirm.`, 'confirm_api_key');
    }
    const cs = emptyChangeSet();
    cs.hardDeleteFieldIds.push(fieldId);
    cs.audit.push(this.audit('field.erase', bundle.field, { field: bundle.field, options: bundle.options, value: bundle.value, access: bundle.access }, null));
    await this.repo.commit(cs);
  }

  async reassignOrphan(fieldId: string, partnerId: string, newApiKey?: string): Promise<FieldView> {
    this.requireActive();
    if (!this.perms.erase) throw forbidden('Only admins can move a field to another partner.');
    const bundle = await this.loadOne(fieldId, 'deleted');
    if (bundle.field.delete_reason !== 'partner_deleted') throw conflict('NOT_ORPHANED', 'Only fields whose partner was deleted can be moved.');
    await this.assertPartner(partnerId);
    if ((await this.partnerExists(partnerId)) !== true) {
      throw new CustomFieldError(503, 'PARTNER_LOOKUP_UNAVAILABLE', 'Partner lookup is unavailable, so the new partner cannot be confirmed. Try again later.');
    }
    const siblings = await this.assertCapacity(partnerId);
    const key = newApiKey ? this.cleanApiKey(newApiKey) : bundle.field.api_key;
    if (this.keyTaken(siblings, key)) throw conflict('API_KEY_TAKEN', `That partner already uses the API key "${key}".`, { field: 'api_key' });
    const next: FieldRow = {
      ...bundle.field,
      partner_id: partnerId,
      api_key: key,
      deleted_at: null,
      deleted_by_email: null,
      delete_reason: null,
      purge_after: null,
      orphaned_at: null,
      version: bundle.field.version + 1,
      updated_by_email: this.actor.email,
      updated_at: this.iso(),
    };
    const cs = emptyChangeSet();
    cs.expect.push({ kind: 'field', id: fieldId, version: bundle.field.version });
    cs.upsertFields.push(next);
    if (bundle.value) cs.upsertValues.push({ ...bundle.value, partner_id: partnerId });
    cs.audit.push(this.audit('field.reassign', next, { partner_id: bundle.field.partner_id }, { partner_id: partnerId }));
    await this.repo.commit(cs);
    return this.view({ ...bundle, field: next, value: bundle.value ? { ...bundle.value, partner_id: partnerId } : null });
  }

  // ---- system jobs ---------------------------------------------------------------------

  private requireSystem(): void {
    if (this.actor.email !== SYSTEM_ACTOR.email) throw forbidden('System job.');
  }

  /** Hard-deletes soft-deleted fields whose restore window has passed. */
  async purgeExpired(): Promise<{ purged: number }> {
    this.requireSystem();
    const now = this.iso();
    const expired = (await this.repo.loadBundles({ deleted: 'deleted' })).filter((b) => b.field.purge_after && b.field.purge_after <= now);
    if (expired.length === 0) return { purged: 0 };
    const cs = emptyChangeSet();
    for (const b of expired) {
      cs.hardDeleteFieldIds.push(b.field.id);
      cs.audit.push(this.audit('field.purge', b.field, { field: b.field, options: b.options, value: b.value }, null));
    }
    await this.repo.commit(cs);
    return { purged: expired.length };
  }

  /**
   * Soft-deletes fields whose partner no longer exists in the CMS.
   * `existingPartnerIds` must be the complete current list; an empty list aborts
   * (a failed or empty read must never orphan everything).
   */
  async reconcileOrphans(existingPartnerIds: string[]): Promise<{ orphaned: number; aborted: boolean }> {
    this.requireSystem();
    if (!Array.isArray(existingPartnerIds) || existingPartnerIds.length === 0) return { orphaned: 0, aborted: true };
    const known = new Set(existingPartnerIds);
    const missing = (await this.repo.loadBundles({ deleted: 'active' })).filter((b) => !known.has(b.field.partner_id));
    if (missing.length === 0) return { orphaned: 0, aborted: false };
    const cs = emptyChangeSet();
    for (const b of missing) {
      const next: FieldRow = {
        ...b.field,
        deleted_at: this.iso(),
        deleted_by_email: this.actor.email,
        delete_reason: 'partner_deleted',
        orphaned_at: this.iso(),
        purge_after: this.iso(this.limits.orphanRetentionDays * DAY_MS),
        version: b.field.version + 1,
        updated_at: this.iso(),
      };
      cs.expect.push({ kind: 'field', id: b.field.id, version: b.field.version });
      cs.upsertFields.push(next);
      cs.audit.push(this.audit('field.orphaned', next, null, { purge_after: next.purge_after }));
    }
    await this.repo.commit(cs);
    return { orphaned: missing.length, aborted: false };
  }
}
