#!/usr/bin/env node
/**
 * Refuses to continue unless supabase-crm is linked to the DEDICATED CRM project.
 * Protects the shared Digo CMS database from accidental `db push` / deploys.
 *
 * Expected ref comes from CRM_SUPABASE_PROJECT_REF (env) and must NOT equal the
 * shared project ref (SHARED_SUPABASE_PROJECT_REF, or parsed from VITE_SUPABASE_URL).
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fail = (msg) => {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
};

function readEnvFile(file) {
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return out;
}

const fileEnv = readEnvFile(resolve(root, '.env'));
const env = { ...fileEnv, ...process.env };
const refFromUrl = (url) => (url || '').match(/^https:\/\/([a-z0-9]{20})\.supabase\.co/)?.[1] ?? '';

const expected = (env.CRM_SUPABASE_PROJECT_REF || refFromUrl(env.VITE_CRM_SUPABASE_URL)).trim();
const shared = (env.SHARED_SUPABASE_PROJECT_REF || refFromUrl(env.VITE_SUPABASE_URL)).trim();

if (!expected) fail('Set CRM_SUPABASE_PROJECT_REF (or VITE_CRM_SUPABASE_URL) to the dedicated CRM project ref.');
if (shared && expected === shared) fail(`CRM_SUPABASE_PROJECT_REF (${expected}) is the SHARED Digo project. Refusing.`);

const linkedFile = resolve(root, 'supabase-crm/supabase/.temp/project-ref');
if (!existsSync(linkedFile)) {
  fail('supabase-crm is not linked. Run: npx supabase link --workdir supabase-crm --project-ref <CRM ref>');
}
const linked = readFileSync(linkedFile, 'utf8').trim();
if (shared && linked === shared) fail(`supabase-crm is linked to the SHARED Digo project (${linked}). Refusing.`);
if (linked !== expected) fail(`supabase-crm is linked to ${linked}, expected ${expected}. Refusing.`);
console.log(`✓ supabase-crm is linked to the dedicated CRM project (${linked}).`);
