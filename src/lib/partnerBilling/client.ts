/**
 * Partner billing — browser client.
 *
 * Transport, chosen once per call:
 *  - production: the `partner-billing` Edge Function in the DEDICATED CRM project
 *    (VITE_CRM_SUPABASE_URL + VITE_CRM_SUPABASE_PUBLISHABLE_KEY), Google access
 *    token in `x-google-access-token`;
 *  - dev server: Vite middleware /__crm_partner_billing (same router/core);
 *  - tests: the same core in-process over a memory repo.
 * Only "Send to partner's portal" reaches partners, and only through the server
 * (the browser never writes to the shared Digo database itself).
 */
import { loadSavedGoogleSession } from '@/lib/googleAuth';
import type { Profile } from '@/types/crm';
import { BillingCore } from '../../../supabase-crm/supabase/functions/_shared/billing/core.ts';
import { MemoryBillingRepo } from '../../../supabase-crm/supabase/functions/_shared/billing/memoryRepo.ts';
import { routeBilling } from '../../../supabase-crm/supabase/functions/_shared/billing/router.ts';
import type { BillingPermissionSet } from '../../../supabase-crm/supabase/functions/_shared/billing/policy.ts';
import type { PortalPublisher } from '../../../supabase-crm/supabase/functions/_shared/billing/portalPublisher.ts';
import type {
  AwsAccountLink,
  BillRow,
  BillingAuditRow,
  BillingType,
  DiscountType,
  PartnerSnapshot,
  PaymentStatus,
} from '../../../supabase-crm/supabase/functions/_shared/billing/types.ts';
import { normalizeDept, normalizeOrgRole } from '../../../supabase-crm/supabase/functions/_shared/policy.ts';
import type { Actor } from '../../../supabase-crm/supabase/functions/_shared/types.ts';

export type { AwsAccountLink, BillRow, BillingAuditRow, BillingPermissionSet, PaymentStatus };

export const PARTNER_BILLS_UPDATED_EVENT = 'crm-partner-bills-updated';

export type BillingTransport = 'function' | 'dev' | 'memory' | 'unavailable';

export class BillingClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'BillingClientError';
  }

  /** Per-field messages from a 422 VALIDATION error. */
  get fieldErrors(): Record<string, string> {
    return ((this.details?.fields as Record<string, string>) ?? {}) as Record<string, string>;
  }
}

let memoryRepo: MemoryBillingRepo | null = null;
let transportOverride: BillingTransport | null = null;
let clockOverride: (() => Date) | null = null;
let memoryPortal: PortalPublisher | null = null;

/** Tests only. `portal` stands in for the shared project when sending to partner portals. */
export function __setBillingTransportForTests(
  t: BillingTransport | null,
  repo?: MemoryBillingRepo,
  now?: () => Date,
  portal?: PortalPublisher | null,
): void {
  transportOverride = t;
  memoryRepo = repo ?? null;
  clockOverride = now ?? null;
  memoryPortal = portal ?? null;
}

export function billingTransport(): BillingTransport {
  if (transportOverride) return transportOverride;
  const env = import.meta.env;
  if (env.MODE === 'test') return 'memory';
  if (env.DEV) return 'dev';
  if (env.VITE_CRM_SUPABASE_URL && env.VITE_CRM_SUPABASE_PUBLISHABLE_KEY) return 'function';
  return 'unavailable';
}

type ProfileLike = Pick<Profile, 'id' | 'email' | 'role' | 'department_code' | 'org_role' | 'status'>;

function profileToActor(profile: ProfileLike): Actor {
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

function qs(query?: Record<string, string | undefined>): string {
  if (!query) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

async function request<T>(
  profile: ProfileLike | null,
  method: string,
  path: string,
  body?: unknown,
  query?: Record<string, string | undefined>,
  retried = false,
): Promise<T> {
  const transport = billingTransport();
  if (transport === 'unavailable') {
    throw new BillingClientError(503, 'FEATURE_DISABLED', 'Partner billing is not set up for this environment yet.');
  }

  if (transport === 'memory') {
    if (!profile) throw new BillingClientError(401, 'UNAUTHORIZED', 'Sign in again to continue.');
    memoryRepo ??= new MemoryBillingRepo();
    const core = new BillingCore({
      actor: profileToActor(profile),
      repo: memoryRepo,
      now: clockOverride ?? undefined,
      portal: memoryPortal,
    });
    let res: { status: number; body: unknown };
    try {
      res = await routeBilling(core, { method, path, query: new URLSearchParams(qs(query).slice(1)), body: body ?? null });
    } catch (err) {
      const e = err as { status?: number; code?: string; message?: string; details?: Record<string, unknown> };
      throw new BillingClientError(e.status ?? 500, e.code ?? 'ERROR', e.message ?? 'Request failed.', e.details);
    }
    return JSON.parse(JSON.stringify(res.body)) as T;
  }

  const base = transport === 'function'
    ? `${String(import.meta.env.VITE_CRM_SUPABASE_URL).replace(/\/+$/, '')}/functions/v1/partner-billing`
    : '/__crm_partner_billing';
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
    throw new BillingClientError(0, 'NETWORK', 'Could not reach the server. Check your connection and try again.');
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
  if (resp.status === 401) {
    // Expired Google token that could not be renewed, or a dev quick-login token from an
    // earlier dev-server run (they are signed with a per-run secret and last 15 minutes).
    throw new BillingClientError(401, 'SESSION_EXPIRED', 'Your sign-in has expired. Sign out, then sign in again to work with bills.');
  }
  if (!resp.ok) {
    throw new BillingClientError(resp.status, json.code ?? 'ERROR', json.error ?? `Request failed (${resp.status}).`, json.details);
  }
  return json as T;
}

function changed(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(PARTNER_BILLS_UPDATED_EVENT));
}

export interface BillFormInput {
  billing_type: BillingType;
  service_description: string;
  quantity: number;
  unit_price: number;
  discount_type: DiscountType;
  discount_rate: number;
  billing_start_date: string;
  billing_due_date: string;
  notes: string;
}

export interface CreateBillInput extends BillFormInput {
  partner_id: string;
  partner: PartnerSnapshot;
  payment_status?: PaymentStatus;
  idempotency_key: string;
  confirm_duplicate?: boolean;
}

export interface CreateAwsBillInput {
  partner_id: string;
  partner: PartnerSnapshot;
  idempotency_key: string;
  confirm_duplicate?: boolean;
  aws: {
    invoice_number: string;
    billing_period: string;
    subtotal: number;
    tax: number;
    grand_total: number;
    credits_removed: number;
    discounts_removed: number;
    /** The linked AWS account this bill covers (12 digits), if any. */
    aws_account_id?: string | null;
  };
}

export interface BillingMe {
  email: string;
  permissions: BillingPermissionSet;
  /** false when this server is not set up to send bills to partner portals. */
  portal_send_enabled: boolean;
}

export interface SendToPortalResult {
  bill: BillRow;
  email_sent: boolean;
  recovered: boolean;
}

/** PDF bytes to base64, in chunks (large PDFs overflow String.fromCharCode(...all)). */
export async function pdfToBase64(pdf: Blob | Uint8Array | ArrayBuffer): Promise<string> {
  const bytes =
    pdf instanceof Uint8Array ? pdf : pdf instanceof ArrayBuffer ? new Uint8Array(pdf) : new Uint8Array(await pdf.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export type CreatedBill = BillRow & { replayed: boolean };

/** A fresh key per form submission; reused on retry so the server returns the same bill. */
export function newIdempotencyKey(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

export function createBillingClient(profile: ProfileLike | null) {
  const call = <T>(method: string, path: string, body?: unknown, query?: Record<string, string | undefined>) =>
    request<T>(profile, method, path, body, query);
  const mutate = async <T>(method: string, path: string, body?: unknown) => {
    const out = await call<T>(method, path, body);
    changed();
    return out;
  };
  return {
    me: () => call<BillingMe>('GET', '/me'),
    list: (partnerId?: string) => call<BillRow[]>('GET', '/bills', undefined, { partner_id: partnerId }),
    get: (id: string) => call<BillRow>('GET', `/bills/${id}`),
    create: (input: CreateBillInput) => mutate<CreatedBill>('POST', '/bills', { ...input, source: 'manual' }),
    createFromAwsInvoice: (input: CreateAwsBillInput) => mutate<CreatedBill>('POST', '/bills', { ...input, source: 'aws_invoice' }),
    update: (id: string, patch: Partial<BillFormInput>, expectedVersion: number) =>
      mutate<BillRow>('PATCH', `/bills/${id}`, { ...patch, expected_version: expectedVersion }),
    setStatus: (id: string, status: PaymentStatus, expectedVersion: number) =>
      mutate<BillRow>('POST', `/bills/${id}/status`, { payment_status: status, expected_version: expectedVersion }),
    sendToPortal: async (id: string, pdf: Blob | Uint8Array | ArrayBuffer, expectedVersion: number) =>
      mutate<SendToPortalResult>('POST', `/bills/${id}/send-to-portal`, {
        expected_version: expectedVersion,
        pdf_base64: await pdfToBase64(pdf),
      }),
    awsAccounts: () => call<AwsAccountLink[]>('GET', '/aws-accounts'),
    linkAwsAccount: (input: { aws_account_id: string; partner_id: string; label?: string | null }) =>
      mutate<AwsAccountLink>('POST', '/aws-accounts', input),
    unlinkAwsAccount: (awsAccountId: string) => mutate<{ removed: boolean }>('DELETE', `/aws-accounts/${awsAccountId}`),
    audit: (filter: { billId?: string; partnerId?: string }) =>
      call<BillingAuditRow[]>('GET', '/audit', undefined, { bill_id: filter.billId, partner_id: filter.partnerId }),
  };
}

export type BillingClient = ReturnType<typeof createBillingClient>;
