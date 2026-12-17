# Digo Sales CRM — Dev Test Users & Quick Login

Development-only test accounts for quickly exercising the CRM as a Team Lead or Employee in every department.

## What this does

- Seeds 15 local test users into `.local-crm-db.json`.
- Covers all 5 assignable departments: Sales, Marketing, HR, Finance, Support.
- Creates 1 Team Lead + 2 Employees per department.
- Uses single-letter usernames and matching `@digosolution.com` emails.
- Uses one shared password: `DevTest!2026`.
- Adds a development-only quick-login panel to `/login`.
- Uses the existing app authentication/profile pipeline, so department redirects and role permissions are the same as normal login.

## Quick start

```powershell
cd D:\Users\Dell\Downloads\Office\Digo\All_Digo\Sales_CRM
npm run dev:seed-users
npm run dev
```

Open `http://localhost:5173/login` and use either:

1. **Development quick login** — click any user to sign in.
2. **Email + password** — enter an email from the table below and the shared password.

Shared password:

```text
DevTest!2026
```

## Credentials

| Letter | Email | Department | Role |
|---|---|---|---|
| a | `a@digosolution.com` | Sales | Team Lead |
| b | `b@digosolution.com` | Sales | Employee |
| c | `c@digosolution.com` | Sales | Employee |
| d | `d@digosolution.com` | Digital Marketing | Team Lead |
| e | `e@digosolution.com` | Digital Marketing | Employee |
| f | `f@digosolution.com` | Digital Marketing | Employee |
| g | `g@digosolution.com` | Human Resources | Team Lead |
| h | `h@digosolution.com` | Human Resources | Employee |
| i | `i@digosolution.com` | Human Resources | Employee |
| j | `j@digosolution.com` | Finance | Team Lead |
| k | `k@digosolution.com` | Finance | Employee |
| l | `l@digosolution.com` | Finance | Employee |
| m | `m@digosolution.com` | Support | Team Lead |
| n | `n@digosolution.com` | Support | Employee |
| o | `o@digosolution.com` | Support | Employee |
| p | `p@digosolution.com` | Admin | Admin (local only) |

## Cleanup

Remove only the seeded users:

```powershell
npm run dev:cleanup-users
```

Real users, including the admin account, are not removed or modified.

## Important

This is for **local development and testing only**. It does not use Supabase Auth and does not add a production backdoor. Production builds replace the quick-login implementation with a no-op module.

Full details: [`docs/DEV_TEST_USERS_AND_QUICK_LOGIN.md`](docs/DEV_TEST_USERS_AND_QUICK_LOGIN.md).