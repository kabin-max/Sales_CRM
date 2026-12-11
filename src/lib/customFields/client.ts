/**
 * Partner custom fields — browser client.
 *
 * Transport, chosen once per call:
 *  - production: Supabase Edge Function in the DEDICATED CRM project
 *    (VITE_CRM_SUPABASE_URL + VITE_CRM_SUPABASE_PUBLISHABLE_KEY), Google
 *    access token in `x-google-access-token`;
 *  - dev server: Vite middleware /__crm_custom_fields (same router/core);
 *  - tests: the same core in-process over a memory repo (no enforcement
 *    boundary — test/demo only).
 * Never talks to the shared Digo CMS database.
 */
import { loadSavedGoogleSession } from '@/lib/googleAuth';
import type { Profile } from '@/types/crm';
import { CustomFieldCore, type CreateFieldInput, type ExportRow, type PartnerSummary, type UpdateFieldInput, type UpdatePreview } from '../../../supabase-crm/supabase/functions/_shared/core.ts';
import { MemoryCustomFieldRepo } from '../../../supabase-crm/supabase/functions/_shared/memoryRepo.ts';
import { routeCustomFields } from '../../../supabase-crm/supabase/functions/_shared/router.ts';
import { normalizeDept, normalizeOrgRole, type CustomFieldPermission, type CustomFieldPermissionSet } from '../../../supabase-crm/supabase/functions/_shared/policy.ts';
import type { AccessLevel, Actor, AuditRow, FieldValue, FieldView } from '../../../supabase-crm/supabase/functions/_shared/types.ts';

export const CUSTOM_FIELDS_UPDATED_EVENT = 'crm-custom-fields-updated';

export type CustomFieldTransport = 'function' | 'dev' | 'memory' | 'unavailable';

export class CustomFieldClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'CustomFieldClientError';
  }
}

let memoryRepo: MemoryCustomFieldRepo | null = null;
let transportOverride: CustomFieldTransport | null = null;

/** Tests only. */
export function __setCustomFieldTransportForTests(t: CustomFieldTransport | null, repo?: MemoryCustomFieldRepo): void {
  transportOverride = t;
  memoryRepo = repo ?? null;
}

export function customFieldTransport(): CustomFieldTransport {
  if (transportOverride) return transportOverride;
  const env = import.meta.env;
  if (env.MODE === 'test') return 'memory';
  if (env.DEV) return 'dev';
  if (env.VITE_CRM_SUPABASE_URL && env.VITE_CRM_SUPABASE_PUBLISHABLE_KEY) return 'function';
  return 'unavailable';
}

export function isPartnerCustomFieldsEnabled(): boolean {
  if (transportOverride) return transportOverride !== 'unavailable';
  return import.meta.env.VITE_FEATURE_PARTNER_CUSTOM_FIELDS === 'true' && customFieldTransport() !== 'unavailable';
}

function profileToActor(profile: Pick<Profile, 'id' | 'email' | 'role' | 'department_code' | 'org_role' | 'status'>): Actor {
  const dept = normalizeDept(profile.department_code ?? profile.role);
  return {
    profile_id: profile.id ?? null,
    email: String(profile.email || '').toLowerCase(),
    department_code: dept,
    org_role: normalizeOrgRole(dept, profile.org_role ?? null),
    status: profile.status ?? 'active',
  };
}

function authHeaders(): Record<string, string> {
  const session = loadSavedGoogleSession();
  const headers: Record<string, string> = {};
  if (session?.accessToken) headers['x-google-access-token'] = session.accessToken;
  else if (session?.devToken) headers['x-digo-dev-token'] = session.devToken;
  return headers;
}

type Query = Record<string, string | boolean | undefined>;

function qs(query?: Query): string {
  if (!query) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
}

async function request<T>(
  profile: Parameters<typeof profileToActor>[0] | null,
  method: string,
  path: string,
  body?: unknown,
  query?: Query,
  retried = false,
): Promise<T> {
  const transport = customFieldTransport();
  if (transport === 'unavailable') {
    throw new CustomFieldClientError(503, 'FEATURE_DISABLED', 'Custom fields are not set up for this environment.');
  }

  if (transport === 'memory') {
    if (!profile) throw new CustomFieldClientError(401, 'UNAUTHORIZED', 'Sign in again to continue.');
    memoryRepo ??= new MemoryCustomFieldRepo();
    const core = new CustomFieldCore({ actor: profileToActor(profile), repo: memoryRepo });
    const res = await routeCustomFields(core, { method, path, query: new URLSearchParams(qs(query).slice(1)), body: body ?? null });
    if (res.status >= 400) {
      const b = res.body as { error?: string; code?: string; details?: Record<string, unknown> };
      throw new CustomFieldClientError(res.status, b.code ?? 'ERROR', b.error ?? 'Request failed.', b.details);
    }
    return JSON.parse(JSON.stringify(res.body)) as T;
  }

  const base = transport === 'function'
    ? `${String(import.meta.env.VITE_CRM_SUPABASE_URL).replace(/\/+$/, '')}/functions/v1/partner-custom-fields`
    : '/__crm_custom_fields';
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...authHeaders() };
  if (transport === 'function') headers.apikey = String(import.meta.env.VITE_CRM_SUPABASE_PUBLISHABLE_KEY);

  let resp: Response;
  try {
    resp = await fetch(`${base}${path}${qs(query)}`, {
      method,
      headers,
      body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new CustomFieldClientError(0, 'NETWORK', 'Could not reach the server. Check your connection and try again.');
  }
  const json = (await resp.json().catch(() => ({}))) as { error?: string; code?: string; details?: Record<string, unknown> };

  if (resp.status === 401 && !retried) {
    try {
      const { reacquireGoogleToken } = await import('@/lib/googleAuth');
      if (await reacquireGoogleToken()) return request<T>(profile, method, path, body, query, true);
    } catch {
      /* fall through */
    }
  }
  if (!resp.ok) {
    throw new CustomFieldClientError(resp.status, json.code ?? 'ERROR', json.error ?? `Request failed (${resp.status}).`, json.details);
  }
  return json as T;
}

function changed(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(CUSTOM_FIELDS_UPDATED_EVENT));
}

export type AccessRule = { principal: string; level: AccessLevel };
export type { CreateFieldInput, ExportRow, FieldValue, FieldView, PartnerSummary, UpdateFieldInput, UpdatePreview, AuditRow };

/** Bound to the signed-in profile (used only by the in-process test transport). */
export function createCustomFieldClient(profile: Parameters<typeof profileToActor>[0] | null) {
  const call = <T>(method: string, path: string, body?: unknown, query?: Query) => request<T>(profile, method, path, body, query);
  const mutate = async <T>(method: string, path: string, body?: unknown, query?: Query) => {
    const out = await call<T>(method, path, body, query);
    changed();
    return out;
  };
  return {
    me: () => call<{ email: string; permissions: CustomFieldPermission[]; set: CustomFieldPermissionSet }>('GET', '/me'),
    listFields: (partnerId: string, includeInactive = false) =>
      call<FieldView[]>('GET', '/fields', undefined, { partner_id: partnerId, include_inactive: includeInactive || undefined }),
    listAll: (includeInactive = false) => call<FieldView[]>('GET', '/fields/all', undefined, { include_inactive: includeInactive || undefined }),
    summary: (partnerIds: string[]) => call<PartnerSummary[]>('POST', '/fields/summary', { partner_ids: partnerIds }),
    create: (input: CreateFieldInput) => mutate<FieldView>('POST', '/fields', input),
    update: (id: string, patch: UpdateFieldInput) => mutate<UpdatePreview>('PATCH', `/fields/${id}`, patch),
    preview: (id: string, patch: UpdateFieldInput) => call<UpdatePreview>('PATCH', `/fields/${id}`, patch, { dry_run: true }),
    setValue: (id: string, value: FieldValue, expectedVersion: number) =>
      mutate<FieldView>('PUT', `/fields/${id}/value`, { value, expected_version: expectedVersion }),
    setActive: (id: string, active: boolean, expectedVersion?: number) =>
      mutate<FieldView>('POST', `/fields/${id}/${active ? 'activate' : 'deactivate'}`, { expected_version: expectedVersion }),
    clone: (id: string, targetPartnerId: string, apiKey?: string) =>
      mutate<FieldView>('POST', `/fields/${id}/clone`, { target_partner_id: targetPartnerId, api_key: apiKey }),
    remove: (id: string) => mutate<{ purge_after: string }>('DELETE', `/fields/${id}`, {}),
    restore: (id: string, apiKey?: string) => mutate<FieldView>('POST', `/fields/${id}/restore`, { api_key: apiKey }),
    erase: (id: string, confirmApiKey: string) => mutate<{ erased: true }>('DELETE', `/fields/${id}`, { confirm_api_key: confirmApiKey }, { erase: true }),
    trash: (partnerId?: string) => call<FieldView[]>('GET', '/trash', undefined, { partner_id: partnerId }),
    orphans: () => call<FieldView[]>('GET', '/orphans'),
    reassign: (id: string, partnerId: string, apiKey?: string) =>
      mutate<FieldView>('POST', `/orphans/${id}/reassign`, { partner_id: partnerId, api_key: apiKey }),
    setAccess: (id: string, rules: AccessRule[]) => mutate<FieldView>('PUT', `/fields/${id}/access`, { rules }),
    audit: (filter: { partnerId?: string; fieldId?: string }) =>
      call<AuditRow[]>('GET', '/audit', undefined, { partner_id: filter.partnerId, field_id: filter.fieldId }),
    exportRows: (partnerIds: string[] | 'all', includeInactive = false) =>
      call<ExportRow[]>('POST', '/export', { partner_ids: partnerIds, include_inactive: includeInactive }),
  };
}

export type CustomFieldClient = ReturnType<typeof createCustomFieldClient>;
