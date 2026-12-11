/**
 * Supabase Edge Function: partner-custom-fields (DEDICATED CRM project only).
 * Deployed with verify_jwt = false: callers authenticate with a Google access
 * token in `x-google-access-token`, verified inside the handler.
 * All logic lives in ../_shared (runtime-neutral, unit-tested with Vitest).
 */
import { createHandler, readHandlerEnv } from '../_shared/handler.ts';
import { PostgresCustomFieldRepo } from './postgresRepo.ts';

const env = readHandlerEnv((k) => Deno.env.get(k));
const dbUrl = Deno.env.get('SUPABASE_DB_URL');
if (!dbUrl) throw new Error('SUPABASE_DB_URL is not set.');

let repo: PostgresCustomFieldRepo | null = null;
const handler = createHandler(env, {
  repo: () => (repo ??= PostgresCustomFieldRepo.connect(dbUrl)),
});

Deno.serve(handler);
