/**
 * Supabase Edge Function: partner-billing (DEDICATED CRM project only).
 * Deployed with verify_jwt = false: callers authenticate with a Google access
 * token in `x-google-access-token`, verified inside the handler.
 * All logic lives in ../_shared/billing (runtime-neutral, unit-tested with Vitest).
 * It writes to the shared Digo project only for "Send to partner's portal"
 * (see _shared/billing/portalPublisher.ts), and only when
 * PARTNER_PORTAL_SEND_ENABLED=true and SHARED_SUPABASE_PORTAL_WRITE_KEY are set.
 */
import { createBillingHandler, readBillingHandlerEnv } from '../_shared/billing/handler.ts';
import { PostgresBillingRepo } from './postgresRepo.ts';

const env = readBillingHandlerEnv((k) => Deno.env.get(k));
const dbUrl = Deno.env.get('SUPABASE_DB_URL');
if (!dbUrl) throw new Error('SUPABASE_DB_URL is not set.');

let repo: PostgresBillingRepo | null = null;
const handler = createBillingHandler(env, {
  repo: () => (repo ??= PostgresBillingRepo.connect(dbUrl)),
});

Deno.serve(handler);
