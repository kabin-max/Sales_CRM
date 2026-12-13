/**
 * Partner billing — HTTP routes over BillingCore (shared by the Edge Function,
 * the dev middleware and the in-process test transport).
 *
 *   GET   /me                      permissions of the caller
 *   GET   /bills?partner_id=       bills (all partners when omitted)
 *   GET   /bills/:id
 *   POST  /bills                   create (201), or the same bill again (200) on a retry
 *   PATCH /bills/:id               edit
 *   POST  /bills/:id/status        change payment status
 *   POST  /bills/:id/send-to-portal  send to the partner's Partner Portal (once)
 *   GET   /aws-accounts            AWS account → partner links
 *   POST  /aws-accounts            link an AWS account to a partner
 *   DELETE /aws-accounts/:account  unlink
 *   GET   /audit?bill_id=&partner_id=
 */
import type { BillingCore } from './core.ts';
import { BillingError } from './types.ts';
import { CustomFieldError } from '../types.ts';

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

const ID = '([A-Za-z0-9_-]{1,64})';

export async function routeBilling(core: BillingCore, req: RouteRequest): Promise<RouteResponse> {
  const method = req.method.toUpperCase();
  const path = req.path.replace(/\/+$/, '') || '/';
  const q = (k: string) => req.query.get(k) || undefined;
  let m: RegExpExecArray | null;

  if (method === 'GET' && path === '/me') return { status: 200, body: core.me() };
  if (method === 'GET' && path === '/bills') return { status: 200, body: await core.list(q('partner_id')) };
  if (method === 'POST' && path === '/bills') {
    const out = await core.create(req.body);
    return { status: out.created ? 201 : 200, body: { ...out.bill, replayed: !out.created } };
  }
  if ((m = new RegExp(`^/bills/${ID}$`).exec(path))) {
    if (method === 'GET') return { status: 200, body: await core.get(m[1]) };
    if (method === 'PATCH') return { status: 200, body: await core.update(m[1], req.body) };
  }
  if (method === 'POST' && (m = new RegExp(`^/bills/${ID}/status$`).exec(path))) {
    return { status: 200, body: await core.setStatus(m[1], req.body) };
  }
  if (method === 'POST' && (m = new RegExp(`^/bills/${ID}/send-to-portal$`).exec(path))) {
    return { status: 200, body: await core.sendToPortal(m[1], req.body) };
  }
  if (path === '/aws-accounts') {
    if (method === 'GET') return { status: 200, body: await core.listAwsAccounts() };
    if (method === 'POST') return { status: 201, body: await core.linkAwsAccount(req.body) };
  }
  if (method === 'DELETE' && (m = /^\/aws-accounts\/(\d{12})$/.exec(path))) {
    return { status: 200, body: await core.unlinkAwsAccount(m[1]) };
  }
  if (method === 'GET' && path === '/audit') {
    return { status: 200, body: await core.listAudit({ billId: q('bill_id'), partnerId: q('partner_id') }) };
  }
  throw new BillingError(404, 'NO_ROUTE', 'Unknown endpoint.');
}

export function billingErrorResponse(err: unknown): RouteResponse {
  if (err instanceof BillingError || err instanceof CustomFieldError) {
    // Identity errors (shared identity module) use CustomFieldError; their messages are generic.
    return { status: err.status, body: { error: err.message, code: err.code, ...(err.details ? { details: err.details } : {}) } };
  }
  console.error('[partner-billing] unexpected error', err);
  return { status: 500, body: { error: 'Something went wrong while saving the bill. Try again.', code: 'INTERNAL' } };
}
