#!/usr/bin/env node
/**
 * Development-only seed for local quick-login users.
 * Target: .local-crm-db.json (used by `npm run dev` when Supabase backend is off).
 * Never touches Supabase or production data.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pbkdf2Sync, randomBytes } from 'node:crypto';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DB_PATH = path.join(ROOT, '.local-crm-db.json');
const SEED_PREFIX = 'digo-dev-seed:';
const PASSWORD = 'DevTest!2026';
const PBKDF2_ITERATIONS = 210_000;

const USERS = [
  { letter: 'a', department: 'sales', name: 'Aarav Test', orgRole: 'team_lead', title: 'Sales Team Lead' },
  { letter: 'b', department: 'sales', name: 'Bina Test', orgRole: 'employee', title: 'Sales Executive' },
  { letter: 'c', department: 'sales', name: 'Chetan Test', orgRole: 'employee', title: 'Sales Executive' },
  { letter: 'd', department: 'marketing', name: 'Deepa Test', orgRole: 'team_lead', title: 'Marketing Team Lead' },
  { letter: 'e', department: 'marketing', name: 'Elina Test', orgRole: 'employee', title: 'Content Specialist' },
  { letter: 'f', department: 'marketing', name: 'Farhan Test', orgRole: 'employee', title: 'Growth Specialist' },
  { letter: 'g', department: 'hr', name: 'Gita Test', orgRole: 'team_lead', title: 'HR Team Lead' },
  { letter: 'h', department: 'hr', name: 'Hari Test', orgRole: 'employee', title: 'HR Officer' },
  { letter: 'i', department: 'hr', name: 'Ishwor Test', orgRole: 'employee', title: 'Recruiter' },
  { letter: 'j', department: 'finance', name: 'Jeevan Test', orgRole: 'team_lead', title: 'Finance Team Lead' },
  { letter: 'k', department: 'finance', name: 'Kriti Test', orgRole: 'employee', title: 'Accountant' },
  { letter: 'l', department: 'finance', name: 'Laxmi Test', orgRole: 'employee', title: 'Billing Officer' },
  { letter: 'm', department: 'support', name: 'Milan Test', orgRole: 'team_lead', title: 'Support Team Lead' },
  { letter: 'n', department: 'support', name: 'Nisha Test', orgRole: 'employee', title: 'Support Specialist' },
  { letter: 'o', department: 'support', name: 'Om Test', orgRole: 'employee', title: 'Support Specialist' },
  // Local-only admin so the admin portal can be tested without Google sign-in.
  { letter: 'p', department: 'admin', name: 'Prakash Admin Test', orgRole: 'admin', title: 'Administrator' },
].map((user) => ({
  ...user,
  email: `${user.letter}@digosolution.com`,
  seedId: `${SEED_PREFIX}${user.letter}`,
  id: `dev-seed-${user.letter}`,
}));

const DEPARTMENT_LABELS = {
  sales: 'Sales',
  marketing: 'Digital Marketing',
  hr: 'Human Resources',
  finance: 'Finance',
  support: 'Support',
  admin: 'Admin',
};

function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = pbkdf2Sync(password, Buffer.from(salt, 'hex'), PBKDF2_ITERATIONS, 32, 'sha256').toString('hex');
  return `pbkdf2-sha256$${PBKDF2_ITERATIONS}$${salt}$${hash}`;
}

function emptyDb() {
  const nowIso = new Date().toISOString();
  return {
    settings: {
      id: 1,
      company_name: 'Digo Solution',
      default_usd_to_npr: 135.5,
      timezone: 'Asia/Kathmandu',
      updated_at: nowIso,
    },
    profiles: [],
    invitations: [],
    clients: [],
    activities: [],
    dailyLogs: [],
    targets: [],
    departmentTargets: [],
    transfers: [],
    auditLogs: [],
    products: [],
    priceSettings: {
      id: 1,
      distributor_discount_pct: 8,
      remittance_fx_pct: 15,
      minimum_margin_pct: 10,
      discount_limit_pct: 10,
      auto_send_ceiling_npr: 500000,
      validity_days_default: 15,
      validity_days_aws: 7,
      nrb_selling_rate: 135.5,
      quote_terms_text: '',
      effective_from: nowIso.slice(0, 10),
      updated_at: nowIso,
      updated_by: '',
    },
    quotations: [],
    quotationItems: [],
    quoteEvents: [],
    leads: [],
    handoffTasks: [],
    employeeDocuments: [],
    employeeContracts: [],
    employeeTargets: [],
    emailProvisioningRequests: [],
    leaveTypes: [],
    leaveBalances: [],
    leaveRequests: [],
    internalRequests: [],
    workspaceLeaveRequests: [],
    workspaceInternalRequests: [],
  };
}

function loadDb() {
  if (!fs.existsSync(DB_PATH)) return emptyDb();
  const parsed = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.profiles)) {
    throw new Error(`Invalid local DB at ${DB_PATH}: expected a "profiles" array.`);
  }
  return parsed;
}

function saveDb(db) {
  fs.writeFileSync(DB_PATH, `${JSON.stringify(db, null, 2)}\n`, 'utf8');
}

function assertNoRealUserCollision(db) {
  for (const user of USERS) {
    const existing = db.profiles.find(
      (profile) => String(profile.email ?? '').trim().toLowerCase() === user.email
    );
    if (existing && existing.dev_seed_id !== user.seedId) {
      throw new Error(
        `Refusing to overwrite real user ${user.email}. Rename that account or change seed usernames.`
      );
    }
  }
}

function makeSeededProfile(user, nowIso) {
  const lead = USERS.find(
    (candidate) => candidate.department === user.department && candidate.orgRole === 'team_lead'
  );
  return {
    id: user.id,
    email: user.email,
    full_name: user.name,
    fullName: user.name,
    avatar_url: null,
    role: user.department,
    org_role: user.orgRole,
    department_id: user.department,
    department_code: user.department,
    job_title: user.title,
    manager_id: user.orgRole === 'employee' ? lead?.id ?? null : null,
    phone: null,
    joined_on: nowIso.slice(0, 10),
    status: 'active',
    deactivated_at: null,
    deactivated_by: null,
    dev_seed_id: user.seedId,
    dev_test_password_hash: hashPassword(PASSWORD),
    created_at: nowIso,
    updated_at: nowIso,
  };
}
function seed() {
  const db = loadDb();
  assertNoRealUserCollision(db);
  const nowIso = new Date().toISOString();

  for (const user of USERS) {
    const next = makeSeededProfile(user, nowIso);
    const index = db.profiles.findIndex(
      (profile) => profile.dev_seed_id === user.seedId || profile.id === user.id
    );
    if (index >= 0) {
      next.created_at = db.profiles[index].created_at ?? nowIso;
      db.profiles[index] = { ...db.profiles[index], ...next };
    } else {
      db.profiles.push(next);
    }
  }

  saveDb(db);
  printCredentials();
  console.log(`\nSeeded ${USERS.length} users into ${DB_PATH}`);
  console.log('Existing real users (including admin) were not modified.');
}

function cleanup() {
  if (!fs.existsSync(DB_PATH)) {
    console.log('No local CRM DB found; nothing to clean up.');
    return;
  }
  const db = loadDb();
  const seeded = db.profiles.filter(
    (profile) =>
      (typeof profile.dev_seed_id === 'string' && profile.dev_seed_id.startsWith(SEED_PREFIX)) ||
      USERS.some(
        (user) =>
          user.id === profile.id &&
          user.email === String(profile.email ?? '').trim().toLowerCase()
      )
  );
  const removedIds = new Set(seeded.map((profile) => String(profile.id)));
  const removedEmails = new Set(seeded.map((profile) => String(profile.email ?? '').toLowerCase()));

  db.profiles = db.profiles.filter((profile) => !removedIds.has(String(profile.id)));
  if (Array.isArray(db.auditLogs)) {
    db.auditLogs = db.auditLogs.filter(
      (log) => !(log.table_name === 'profiles' && removedIds.has(String(log.record_id)))
    );
  }
  if (Array.isArray(db.transfers)) {
    db.transfers = db.transfers.filter(
      (transfer) =>
        !removedIds.has(String(transfer.from_user_id)) &&
        !removedIds.has(String(transfer.to_user_id)) &&
        !removedIds.has(String(transfer.transferred_by))
    );
  }
  saveDb(db);

  console.log(`Removed ${seeded.length} seeded test users.`);
  for (const user of USERS) {
    if (removedEmails.has(user.email)) console.log(`  - ${user.email}`);
  }
  console.log('Real users (including admin) were left untouched.');
}

function printCredentials() {
  console.log(`\nDevelopment test credentials (password for every user: ${PASSWORD})\n`);
  console.log('Letter | Email                  | Department         | Role       | Password');
  console.log('-------+------------------------+--------------------+------------+-----------');
  for (const user of USERS) {
    console.log(
      `${user.letter.padEnd(6)} | ${user.email.padEnd(22)} | ${DEPARTMENT_LABELS[user.department].padEnd(18)} | ${user.orgRole.padEnd(10)} | ${PASSWORD}`
    );
  }
}

const command = process.argv[2];
if (command === 'seed') seed();
else if (command === 'cleanup') cleanup();
else {
  console.error('Usage: node scripts/devTestUsers.mjs <seed|cleanup>');
  process.exit(1);
}