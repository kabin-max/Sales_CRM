import { afterEach, describe, expect, it, vi } from 'vitest';
import { __setBillingTransportForTests, BillingClientError, createBillingClient } from '@/lib/partnerBilling/client';

describe('billing client when the sign-in is no longer valid', () => {
  afterEach(() => {
    __setBillingTransportForTests(null);
    vi.unstubAllGlobals();
  });

  it('turns the dev server 401 into a plain "sign in again" message', async () => {
    __setBillingTransportForTests('dev');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ error: 'Authorization: Bearer <google_token> is required.', code: 'UNAUTHORIZED' }),
      { status: 401, headers: { 'content-type': 'application/json' } },
    )));
    const err = await createBillingClient(null).me().catch((e) => e);
    expect(err).toBeInstanceOf(BillingClientError);
    expect(err).toMatchObject({ status: 401, code: 'SESSION_EXPIRED' });
    expect(err.message).toBe('Your sign-in has expired. Sign out, then sign in again to work with bills.');
  });
});
