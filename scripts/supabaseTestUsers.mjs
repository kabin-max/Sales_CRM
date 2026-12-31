#!/usr/bin/env node
/**
 * Seeds test people (1 team lead + 2 employees per department) into Supabase Auth + profiles.
 *
 *   node scripts/supabaseTestUsers.mjs seed                        preview only
 *   node scripts/supabaseTestUsers.mjs seed --apply <project-ref>  write
 *   node scripts/supabaseTestUsers.mjs reset-password [--apply <project-ref>]
 *   node scripts/supabaseTestUsers.mjs cleanup [--apply <project-ref>]
 *
 * The project ref must match VITE_SUPABASE_URL. Admin accounts are never created.
 * Password: SEED_TEST_PASSWORD, or a random one printed once after seeding.
 * The auth trigger (migration 011) creates each profile from the user metadata.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const SEED_PREFIX = 'digo-dev-seed:';
// Same people as scripts/devTestUsers.mjs, except that leads sign in as <department>@.
// Leads come first in each department.
const USERS = [
  ['a', 'sales', 'team_lead', 'Aarav Test', 'Sales Team Lead'],
  ['b', 'sales', 'employee', 'Bina Test', 'Sales Executive'],
  ['c', 'sales', 'employee', 'Chetan Test', 'Sales Executive'],
  ['d', 'marketing', 'team_lead', 'Deepa Test', 'Marketing Team Lead'],
  ['e', 'marketing', 'employee', 'Elina Test', 'Content Specialist'],
  ['f', 'marketing', 'employee', 'Farhan Test', 'Growth Specialist'],
  ['g', 'hr', 'team_lead', 'Gita Test', 'HR Team Lead'],
  ['h', 'hr', 'employee', 'Hari Test', 'HR Officer'],
  ['i', 'hr', 'employee', 'Ishwor Test', 'Recruiter'],
  ['j', 'finance', 'team_lead', 'Jeevan Test', 'Finance Team Lead'],
  ['k', 'finance', 'employee', 'Kriti Test', 'Accountant'],
  ['l', 'finance', 'employee', 'Laxmi Test', 'Billing Officer'],
  ['m', 'support', 'team_lead', 'Milan Test', 'Support Team Lead'],
  ['n', 'support', 'employee', 'Nisha Test', 'Support Specialist'],
  ['o', 'support', 'employee', 'Om Test', 'Support Specialist'],
].map(([letter, department, orgRole, name, title]) => ({
  department, orgRole, name, title,
  email: `${orgRole === 'team_lead' ? department : letter}@digosolution.com`,
  seedId: `${SEED_PREFIX}${letter}`,
}));

function readEnv() {
  const file = resolve(dirname(fileURLToPath(import.meta.url)), '..', '.env');
  const out = {};
  if (existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
  return { ...out, ...process.env };
}

const must = ({ data, error }, what) => {
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
};

const [command, flag, confirmedRef] = process.argv.slice(2);
if (!['seed', 'reset-password', 'cleanup'].includes(command) || (flag && flag !== '--apply')) {
  console.error('Usage: node scripts/supabaseTestUsers.mjs <seed|reset-password|cleanup> [--apply <project-ref>]');
  process.exit(1);
}
const env = readEnv();
const url = env.VITE_SUPABASE_URL ?? '';
const ref = url.match(/^https:\/\/([a-z0-9]{20})\.supabase\.co/)?.[1];
if (!ref || !env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
const apply = flag === '--apply';
if (apply && confirmedRef !== ref) throw new Error(`Refusing: .env targets ${ref}; pass "--apply ${ref}" to confirm.`);

const db = createClient(url, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

async function authUsersByEmail() {
  const found = new Map();
  for (let page = 1; ; page++) {
    const { users } = must(await db.auth.admin.listUsers({ page, perPage: 200 }), 'List auth users');
    users.forEach((u) => found.set((u.email ?? '').toLowerCase(), u));
    if (users.length < 200) return found;
  }
}
const isSeeded = (authUser, user) => authUser?.user_metadata?.dev_seed_id === user.seedId;

async function seed() {
  const existing = await authUsersByEmail();
  const profiles = must(await db.from('profiles').select('id,email,department_code,org_role,manager_id,status'), 'Read profiles');
  const seedEmails = new Set(USERS.map((u) => u.email));

  // All checks run before the first write.
  for (const user of USERS) {
    const account = existing.get(user.email);
    if (account && !isSeeded(account, user)) throw new Error(`Refusing: ${user.email} is a real account.`);
    if (!account && profiles.some((p) => p.email?.toLowerCase() === user.email)) {
      throw new Error(`Refusing: ${user.email} already has a profile.`);
    }
  }
  // The DB allows one active lead per department and demotes the previous one.
  const realLead = profiles.find((p) => p.org_role === 'team_lead' && !seedEmails.has(p.email?.toLowerCase()));
  if (realLead) throw new Error(`Refusing: seeding would demote the real ${realLead.department_code} lead ${realLead.email}.`);

  const todo = USERS.filter((u) => !existing.has(u.email));
  console.table(USERS.map((u) => ({ email: u.email, name: u.name, department: u.department, role: u.orgRole, action: todo.includes(u) ? 'create' : 'exists' })));
  if (!apply) return console.log(`Preview only; nothing written. Target: ${ref}. To write: --apply ${ref}`);

  const password = env.SEED_TEST_PASSWORD || randomBytes(15).toString('base64url');
  // Printed first so it is not lost if a later step fails.
  if (todo.length) console.log(`Password for the ${todo.length} new users: ${password}`);
  for (const user of todo) {
    must(await db.auth.admin.createUser({
      email: user.email,
      password,
      email_confirm: true, // no confirmation email is sent
      user_metadata: {
        full_name: user.name,
        department_code: user.department,
        // Leads are promoted below: inserting one directly makes the migration 011 trigger
        // set departments.team_lead_id before the profile row exists (foreign key error).
        org_role: 'employee',
        job_title: user.title,
        provisioned_by_admin: true,
        dev_seed_id: user.seedId,
      },
    }), `Create ${user.email}`);
    console.log(`created ${user.email}`);
  }

  const readSeeded = async () =>
    must(await db.from('profiles').select('id,email,department_code,org_role,manager_id,status').in('email', [...seedEmails]), 'Read seeded profiles');
  let rows = await readSeeded();
  const find = (email) => rows.find((r) => r.email === email);

  for (const lead of USERS.filter((u) => u.orgRole === 'team_lead')) {
    const row = find(lead.email);
    if (!row) throw new Error(`No profile was created for ${lead.email}.`);
    if (row.org_role !== 'team_lead') {
      must(await db.from('profiles').update({ org_role: 'team_lead' }).eq('id', row.id), `Promote ${lead.email}`);
      // The trigger points everyone in the department at the new lead; undo that for real people.
      for (const p of profiles.filter((p) => p.department_code === lead.department && !seedEmails.has(p.email?.toLowerCase()))) {
        must(await db.from('profiles').update({ manager_id: p.manager_id }).eq('id', p.id), `Restore manager of ${p.email}`);
      }
    }
    const team = USERS.filter((u) => u.department === lead.department && u !== lead).map((u) => u.email);
    must(await db.from('profiles').update({ manager_id: row.id }).in('email', team), `Set manager for ${lead.department}`);
  }

  rows = await readSeeded();
  for (const user of USERS) {
    const row = find(user.email);
    const lead = USERS.find((u) => u.department === user.department && u.orgRole === 'team_lead');
    const managerOk = user === lead || row?.manager_id === find(lead.email)?.id;
    if (!row || row.department_code !== user.department || row.org_role !== user.orgRole || row.status !== 'active' || !managerOk) {
      throw new Error(`Verification failed for ${user.email}: ${JSON.stringify(row ?? null)}`);
    }
  }
  console.log(`Verified ${rows.length} test profiles in ${ref}.`);
}

/** Gives every seeded test account the password in SEED_TEST_PASSWORD. Real accounts are never touched. */
async function resetPassword() {
  const existing = await authUsersByEmail();
  const targets = USERS.filter((u) => isSeeded(existing.get(u.email), u));
  console.table(targets.map((u) => ({ email: u.email, name: u.name, department: u.department, role: u.orgRole })));
  if (!apply) return console.log(`Preview only; no password changed. Target: ${ref}. To write: --apply ${ref}`);
  const password = env.SEED_TEST_PASSWORD ?? '';
  if (password.length < 12) throw new Error('Set SEED_TEST_PASSWORD to at least 12 characters.');
  for (const user of targets) {
    must(await db.auth.admin.updateUserById(existing.get(user.email).id, { password }), `Reset ${user.email}`);
    console.log(`password reset for ${user.email}`);
  }
}

async function cleanup() {
  const existing = await authUsersByEmail();
  const targets = USERS.filter((u) => isSeeded(existing.get(u.email), u));
  console.log(`${targets.length} seeded users in ${ref}: ${targets.map((u) => u.email).join(', ') || 'none'}`);
  if (!apply) return console.log('Preview only; nothing deleted.');
  for (const user of targets.reverse()) {
    const { id } = existing.get(user.email);
    // Fails safely if the person owns CRM records (foreign keys are RESTRICT).
    must(await db.from('profiles').delete().eq('id', id), `Delete profile ${user.email}`);
    must(await db.auth.admin.deleteUser(id), `Delete auth user ${user.email}`);
    console.log(`deleted ${user.email}`);
  }
}

await { seed, 'reset-password': resetPassword, cleanup }[command]();
