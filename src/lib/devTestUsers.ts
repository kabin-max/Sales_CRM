import type { DepartmentCode, OrgRole } from '@/types/crm';

export interface DevTestUser {
  letter: string;
  email: string;
  fullName: string;
  departmentCode: DepartmentCode;
  orgRole: OrgRole;
  jobTitle: string;
}

// DEV_TEST_PASSWORD removed — the shared password is no longer exported from
// client code. Verification happens server-side via POST /__dev_login.
// See README.md for cleanup instructions (npm run dev:cleanup-users).

const u = (
  letter: string,
  departmentCode: DevTestUser['departmentCode'],
  orgRole: DevTestUser['orgRole'],
  fullName: string,
  jobTitle: string
): DevTestUser => ({
  letter,
  email: `${letter}@digosolution.com`,
  fullName,
  departmentCode,
  orgRole,
  jobTitle,
});

/** Local-development fixtures only. Never imported by production auth logic. */
export const DEV_TEST_USERS: readonly DevTestUser[] = [
  u('a', 'sales', 'team_lead', 'Aarav Test', 'Sales Team Lead'),
  u('b', 'sales', 'employee', 'Bina Test', 'Sales Executive'),
  u('c', 'sales', 'employee', 'Chetan Test', 'Sales Executive'),
  u('d', 'marketing', 'team_lead', 'Deepa Test', 'Marketing Team Lead'),
  u('e', 'marketing', 'employee', 'Elina Test', 'Content Specialist'),
  u('f', 'marketing', 'employee', 'Farhan Test', 'Growth Specialist'),
  u('g', 'hr', 'team_lead', 'Gita Test', 'HR Team Lead'),
  u('h', 'hr', 'employee', 'Hari Test', 'HR Officer'),
  u('i', 'hr', 'employee', 'Ishwor Test', 'Recruiter'),
  u('j', 'finance', 'team_lead', 'Jeevan Test', 'Finance Team Lead'),
  u('k', 'finance', 'employee', 'Kriti Test', 'Accountant'),
  u('l', 'finance', 'employee', 'Laxmi Test', 'Billing Officer'),
  u('m', 'support', 'team_lead', 'Milan Test', 'Support Team Lead'),
  u('n', 'support', 'employee', 'Nisha Test', 'Support Specialist'),
  u('o', 'support', 'employee', 'Om Test', 'Support Specialist'),
  // Local-only admin so the admin portal can be tested without Google sign-in.
  u('p', 'admin', 'admin', 'Prakash Admin Test', 'Administrator'),
];

export const DEV_TEST_DEPARTMENTS = [
  { code: 'sales', name: 'Sales' },
  { code: 'marketing', name: 'Digital Marketing' },
  { code: 'hr', name: 'Human Resources' },
  { code: 'finance', name: 'Finance' },
  { code: 'support', name: 'Support' },
  { code: 'admin', name: 'Admin' },
] as const;