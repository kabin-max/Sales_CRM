/**
 * Partner custom fields — shared types.
 *
 * This folder (supabase-crm/supabase/functions/_shared) is runtime-neutral: it is imported by
 * the Supabase Edge Function (Deno), the Vite dev middleware (Node) and the
 * browser/Vitest (via src/lib/customFields). Keep it free of DOM, Node and Deno APIs
 * and use explicit `.ts` extensions on relative imports (Deno requires them).
 *
 * Storage lives ONLY in the dedicated CRM Supabase project, never in the shared
 * Digo CMS database. `partner_id` is a soft reference to partner_profiles.id.
 */

export const FIELD_TYPES = [
  'text',
  'long_text',
  'number',
  'currency',
  'percent',
  'date',
  'checkbox',
  'picklist',
  'multi_picklist',
  'email',
  'phone',
  'url',
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const CURRENCY_CODES = ['NPR', 'USD'] as const;
export type CurrencyCode = (typeof CURRENCY_CODES)[number];

export type AccessLevel = 'hidden' | 'read' | 'edit';
export type OrgRole = 'admin' | 'team_lead' | 'employee';

/** Value as the API sees it, by field type. */
export type FieldValue =
  | string // text, long_text, email, phone, url, date (YYYY-MM-DD), picklist (option id)
  | number // number, currency, percent
  | boolean // checkbox
  | string[] // multi_picklist (option ids)
  | null;

export interface ValidationRules {
  min_length?: number;
  max_length?: number;
  regex?: string;
  regex_message?: string;
  min?: number;
  max?: number;
  decimals?: number;
  /** ISO date (YYYY-MM-DD) or relative: today, today+30d, today-7d */
  min_date?: string;
  max_date?: string;
  min_selected?: number;
  max_selected?: number;
}

export type DeleteReason = 'user' | 'partner_deleted';

export interface FieldRow {
  id: string;
  partner_id: string;
  api_key: string;
  label: string;
  help_text: string | null;
  field_type: FieldType;
  is_required: boolean;
  /** Not used for picklists: their default is the option flagged is_default. */
  default_value: FieldValue;
  validation: ValidationRules;
  currency_code: CurrencyCode | null;
  sort_order: number;
  is_active: boolean;
  deleted_at: string | null;
  deleted_by_email: string | null;
  delete_reason: DeleteReason | null;
  purge_after: string | null;
  orphaned_at: string | null;
  version: number;
  created_by_profile_id: string | null;
  created_by_email: string;
  created_at: string;
  updated_by_email: string | null;
  updated_at: string;
}

export interface OptionRow {
  id: string;
  field_id: string;
  label: string;
  sort_order: number;
  is_active: boolean;
  is_default: boolean;
  created_at: string;
}

export interface ValueRow {
  field_id: string;
  partner_id: string;
  value_text: string | null;
  value_number: number | null;
  value_date: string | null;
  value_bool: boolean | null;
  value_option_ids: string[] | null;
  is_compliant: boolean;
  version: number;
  updated_by_email: string | null;
  updated_at: string;
}

export interface AccessRow {
  field_id: string;
  /** dept:<code> | dept:<code>:<org_role> | org_role:<role> */
  principal: string;
  level: AccessLevel;
}

export const AUDIT_ACTIONS = [
  'field.create',
  'field.update',
  'field.type_change',
  'field.deactivate',
  'field.activate',
  'field.delete',
  'field.restore',
  'field.erase',
  'field.purge',
  'field.clone',
  'field.orphaned',
  'field.reassign',
  'value.set',
  'fls.update',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface AuditRow {
  id: string;
  created_at: string;
  actor_profile_id: string | null;
  actor_email: string;
  actor_dept: string | null;
  actor_org_role: string | null;
  action: AuditAction;
  partner_id: string | null;
  field_id: string | null;
  field_api_key: string | null;
  before: unknown;
  after: unknown;
  request_id: string | null;
}

/** Everything stored for one field. */
export interface FieldBundle {
  field: FieldRow;
  options: OptionRow[];
  value: ValueRow | null;
  access: AccessRow[];
}

/** Who is calling. Resolved server-side from a verified Google token + profile lookup. */
export interface Actor {
  profile_id: string | null;
  email: string;
  department_code: string;
  org_role: OrgRole;
  status: string;
}

/** Internal jobs (purge, reconcile) run as this actor. */
export const SYSTEM_ACTOR: Actor = {
  profile_id: null,
  email: 'system@crm-custom-fields',
  department_code: 'admin',
  org_role: 'admin',
  status: 'active',
};

export class CustomFieldError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'CustomFieldError';
  }
}

// ---- API view models -------------------------------------------------------

export interface OptionView {
  id: string;
  label: string;
  sort_order: number;
  is_active: boolean;
  is_default: boolean;
}

export interface FieldView {
  id: string;
  partner_id: string;
  api_key: string;
  label: string;
  help_text: string | null;
  field_type: FieldType;
  is_required: boolean;
  default_value: FieldValue;
  validation: ValidationRules;
  currency_code: CurrencyCode | null;
  sort_order: number;
  is_active: boolean;
  version: number;
  value: FieldValue;
  value_version: number;
  value_updated_at: string | null;
  value_updated_by: string | null;
  options: OptionView[];
  /** Effective field-level access for the caller. */
  access_level: Exclude<AccessLevel, 'hidden'>;
  missing_required: boolean;
  non_compliant: boolean;
  created_by_email: string;
  created_at: string;
  updated_at: string;
  /** Field-level security overrides; only returned to managers. */
  access_rules?: { principal: string; level: AccessLevel }[];
  /** Only set on trash/orphan listings. */
  deleted_at?: string | null;
  purge_after?: string | null;
  delete_reason?: DeleteReason | null;
}
