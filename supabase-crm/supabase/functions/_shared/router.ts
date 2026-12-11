/**
 * Partner custom fields — HTTP routing, shared by the Edge Function and the
 * Vite dev middleware so both expose exactly the same API.
 * Paths are relative to the function root, e.g. "/fields/<id>/value".
 */
import { CustomFieldError } from './types.ts';
import type { CustomFieldCore } from './core.ts';

export interface RouteRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
}

export interface RouteResponse {
  status: number;
  body: unknown;
}

const ID = '([0-9a-fA-F-]{36})';

function obj(body: unknown): Record<string, unknown> {
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

function int(v: unknown, name: string): number {
  if (typeof v !== 'number' || !Number.isInteger(v)) {
    throw new CustomFieldError(400, 'VALIDATION_FAILED', `${name} is required.`, { field: name });
  }
  return v;
}

const flag = (q: URLSearchParams, k: string) => q.get(k) === 'true' || q.get(k) === '1';

export async function routeCustomFields(core: CustomFieldCore, req: RouteRequest): Promise<RouteResponse> {
  const method = req.method.toUpperCase();
  const path = req.path.replace(/\/+$/, '') || '/';
  const q = req.query;
  const b = obj(req.body);
  let m: RegExpMatchArray | null;

  try {
    if (method === 'GET' && path === '/me') return { status: 200, body: core.me() };

    if (method === 'GET' && path === '/fields') {
      return { status: 200, body: await core.listFields(q.get('partner_id') ?? '', { includeInactive: flag(q, 'include_inactive') }) };
    }
    if (method === 'GET' && path === '/fields/all') {
      return { status: 200, body: await core.listAll({ includeInactive: flag(q, 'include_inactive') }) };
    }
    if (method === 'POST' && path === '/fields/summary') {
      const ids = Array.isArray(b.partner_ids) ? (b.partner_ids as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 2000) : [];
      return { status: 200, body: await core.summary(ids) };
    }
    if (method === 'POST' && path === '/fields') {
      // deno-lint-ignore no-explicit-any
      return { status: 201, body: await core.createField(b as any) };
    }
    if ((m = path.match(new RegExp(`^/fields/${ID}$`)))) {
      const id = m[1];
      if (method === 'PATCH') {
        // deno-lint-ignore no-explicit-any
        return { status: 200, body: await core.updateField(id, b as any, { dryRun: flag(q, 'dry_run') }) };
      }
      if (method === 'DELETE') {
        if (flag(q, 'erase')) {
          await core.erase(id, String(b.confirm_api_key ?? ''));
          return { status: 200, body: { erased: true } };
        }
        return { status: 200, body: await core.softDelete(id) };
      }
    }
    if ((m = path.match(new RegExp(`^/fields/${ID}/(value|deactivate|activate|clone|restore|access)$`)))) {
      const [, id, action] = m;
      if (method === 'PUT' && action === 'value') {
        return { status: 200, body: await core.setValue(id, b.value, int(b.expected_version, 'expected_version')) };
      }
      if (method === 'POST' && (action === 'deactivate' || action === 'activate')) {
        const v = b.expected_version === undefined ? undefined : int(b.expected_version, 'expected_version');
        return { status: 200, body: await core.setActive(id, action === 'activate', v) };
      }
      if (method === 'POST' && action === 'clone') {
        return {
          status: 201,
          body: await core.cloneField(id, String(b.target_partner_id ?? ''), typeof b.api_key === 'string' && b.api_key ? b.api_key : undefined),
        };
      }
      if (method === 'POST' && action === 'restore') {
        return { status: 200, body: await core.restore(id, typeof b.api_key === 'string' && b.api_key ? b.api_key : undefined) };
      }
      if (method === 'PUT' && action === 'access') {
        // deno-lint-ignore no-explicit-any
        return { status: 200, body: await core.setAccess(id, (Array.isArray(b.rules) ? b.rules : []) as any) };
      }
    }
    if (method === 'GET' && path === '/trash') {
      return { status: 200, body: await core.listTrash(q.get('partner_id') || undefined) };
    }
    if (method === 'GET' && path === '/orphans') return { status: 200, body: await core.listOrphans() };
    if ((m = path.match(new RegExp(`^/orphans/${ID}/reassign$`))) && method === 'POST') {
      return {
        status: 200,
        body: await core.reassignOrphan(m[1], String(b.partner_id ?? ''), typeof b.api_key === 'string' && b.api_key ? b.api_key : undefined),
      };
    }
    if (method === 'GET' && path === '/audit') {
      return {
        status: 200,
        body: await core.listAudit({
          partnerId: q.get('partner_id') || undefined,
          fieldId: q.get('field_id') || undefined,
          limit: Number(q.get('limit')) || undefined,
        }),
      };
    }
    if (method === 'POST' && path === '/export') {
      const ids = b.partner_ids === 'all'
        ? 'all'
        : Array.isArray(b.partner_ids) ? (b.partner_ids as unknown[]).filter((x): x is string => typeof x === 'string') : [];
      return { status: 200, body: await core.exportRows(ids, { includeInactive: b.include_inactive === true }) };
    }
    return { status: 404, body: { error: 'Unknown endpoint.', code: 'NO_ROUTE' } };
  } catch (err) {
    return errorResponse(err);
  }
}

export function errorResponse(err: unknown): RouteResponse {
  if (err instanceof CustomFieldError) {
    return { status: err.status, body: { error: err.message, code: err.code, ...(err.details ? { details: err.details } : {}) } };
  }
  // Never leak internals.
  console.error('[partner-custom-fields] unexpected error', err);
  return { status: 500, body: { error: 'Something went wrong while saving custom fields. Try again.', code: 'INTERNAL' } };
}
