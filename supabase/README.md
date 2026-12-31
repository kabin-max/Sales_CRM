# Digo Sales CRM — Supabase Database Setup

Apply migrations in order inside your dedicated Supabase project SQL Editor or via the Supabase CLI:

1. `migrations/001_initial_schema.sql` — Enums, tables, partial unique duplicate indexes, and generated `deal_value_npr` math.
2. `migrations/002_triggers_and_audit.sql` — Nepal/international phone normalizer, automatic `deal_stage_history`, immutable `audit_logs`, and `REVOKE DELETE`.
3. `migrations/003_rls_and_rpcs.sql` — Row-Level Security (`is_active_user()`, `is_admin()`), first-user Admin bootstrap, invite allowlist, safe duplicate checker RPC, and atomic offboarding portfolio transfer RPC.
4. `migrations/004_rls_verification_tests.sql` — Built-in normalization assertions.

## Connecting Google OAuth
1. In **Google Cloud Console -> APIs & Services -> Credentials**, create an OAuth 2.0 Web Client ID.
2. Add Authorized Redirect URI: `https://<your-project-ref>.supabase.co/auth/v1/callback`.
3. Paste Client ID and Secret into **Supabase Dashboard -> Authentication -> Providers -> Google**.
4. Copy `Project URL` and `anon public` key into `.env` (`VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`).
5. Sign in with your Admin Google account first — User #1 is automatically promoted to `admin`.

---

# HRMS — recruitment (migration 027 + `hrms` Edge Function)

The HRMS lives in the **shared Digo project** (the one `VITE_SUPABASE_URL` points at),
because job openings *are* the `public.careers` rows Digo-CMS edits and the website
reads, and applications *are* the `public.career_applications` rows the website writes.
There is no second candidate database and nothing to synchronize.

## What runs where

| Piece | Location | Notes |
|---|---|---|
| Schema, triggers, RLS | `migrations/027_hrms_recruitment.sql` | Idempotent; backfills existing careers/applications. |
| Business rules | `functions/_shared/hrms/*` | Runtime-neutral core, also used by the Vite dev server and Vitest. |
| API | `functions/hrms` | Deno Edge Function: Postgres (`SUPABASE_DB_URL`), private `hr-private` bucket, Resend. |
| UI | `src/pages/hr/recruitment/*`, `src/pages/public/*` | `/hr/recruitment/...`, public `/apply`, `/apply/:jobId`, `/offer/:token`. |

Security model: every `hr_*` table has RLS forced on and **no grants to `anon` or
`authenticated`**; only the function (service connection) reads or writes them. The
website keeps exactly its previous rights (read active careers, insert applications);
an intake trigger forces every workflow column on anonymous inserts, and a transition
trigger enforces the status graph for every writer, including Digo-CMS. CVs, offer
letters and signed copies are in the private `hr-private` bucket and are only ever
served through 5-minute signed URLs after a role check. Internal fields (salary band,
hiring manager, screening, rejection reasons, evaluations) are never selectable by the
website and are never available as email template variables.

## Deploy (in this order)

```bash
# 1. Database (shared project)
supabase db push            # or run 027_hrms_recruitment.sql in the SQL editor

# 2. Secrets for the function (EMAIL_WEBHOOK_URL=<url> can replace RESEND_API_KEY)
supabase secrets set \
  HRMS_ENABLED=true \
  GOOGLE_CLIENT_ID=<same client id the CRM uses> \
  ALLOWED_EMAIL_DOMAINS=digosolution.com \
  CORS_ALLOWED_ORIGINS=https://crm.digosolution.com \
  PUBLIC_CORS_ORIGINS=https://digosolution.com,https://www.digosolution.com,https://crm.digosolution.com \
  RESEND_API_KEY=<key> \
  HR_EMAIL_FROM="Digo Solution Careers <careers@digosolution.com>" \
  HRMS_CRON_SECRET=$(openssl rand -hex 32)
# SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY and SUPABASE_DB_URL are provided by the platform.

# 3. Function (it does its own Google sign-in check, like partner-billing)
supabase functions deploy hrms --no-verify-jwt

# 4. Frontend: build with VITE_FEATURE_HRMS=true and deploy as usual.
```

Until step 4 the CRM keeps the previous `/hr/applications` page. **Do steps 1–4
together**: after 027 the legacy stage dropdown on that page can no longer change the
status column (it is derived from the new pipeline), so the new UI must be live.

`HRMS_ENABLED=false` is a kill switch: the function answers 503 to everything.

### Scheduled work (every minute)

Closes openings past their deadline, sends the acknowledgement for applications the
website inserted directly, sends next-day interview reminders, and expires offers.
Run once in the SQL editor, with the real values (keep the secret out of git):

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('hrms-scheduled', '* * * * *', $$
  select net.http_post(
    url     := 'https://<project-ref>.supabase.co/functions/v1/hrms/internal/run-scheduled',
    headers := jsonb_build_object('content-type','application/json','x-cron-secret','<HRMS_CRON_SECRET>'),
    body    := '{}'::jsonb);
$$);
```

## Careers website integration contract

Any of these works; all land in the same rows the HR portal reads:

1. **Link** each opening's Apply button to `https://crm.digosolution.com/apply/<careers.id>`
   (full form with CV upload, questions, consent, acknowledgement email). Easiest.
2. **Call the API** from the website:
   - `GET  <SUPABASE_URL>/functions/v1/hrms/public/jobs` → open positions (public fields only).
   - `POST <SUPABASE_URL>/functions/v1/hrms/public/apply` with JSON
     `{career_id, full_name, email, phone, address, education, experience, skills,
     cover_letter, consent: true, linkedin_url?, portfolio_url?, answers?: {questionId: text},
     cv: {name, type, data: <base64>}}` (PDF/DOC/DOCX ≤ 5 MB, checked by content).
     Headers: `apikey: <anon key>`. Responses: `201 {application_code}`, `409 DUPLICATE_APPLICATION`,
     `410 JOB_CLOSED`, `422` with `details.fields`, `429` when rate-limited.
3. **Keep the current direct insert** into `career_applications` (anon key). The trigger
   validates the opening, blocks duplicates, assigns the code/candidate/recruiter and
   sets status *Applied*; the scheduled run sends the acknowledgement and notifies HR.
   The CV then stays at the website's `cv_url` (not the private bucket), so options 1–2
   are preferred.

Digo-CMS keeps working unchanged: publishing/unpublishing a career toggles `is_active`,
which the trigger maps to the opening's status; its applicant list still reads
`career_applications` (the legacy `status` column is kept in step). Deleting an
application that already has interviews is refused (records are retained for audit).

## Onboarding (migration 028)

Accepted offer → HR starts onboarding → the new hire gets a personal link
(`/onboarding/<token>`, 30 days, stored hashed) to enter personal, identity and bank
details and upload the configured documents → HR reviews each document (rejecting with
a note emails a fresh link) → HR verifies → **Complete** marks the application *Hired*
and files **one** row in `email_provisioning_requests` (the existing new-hire path,
Admin → Email Requests). When the administrator provisions the account, the scheduled
run links the new `profiles` row back (manager, joining date, job title — only where
empty) and emails the new hire. An existing account with the requested company email is
linked instead of requesting a second one.

Citizenship/PAN/bank details are in `hr_sensitive_info` (masked in every response; an HR
administrator can reveal them with a stated reason, recorded in the append-only
`hr_sensitive_access_log`). Identity documents are marked *sensitive* in Settings →
Onboarding documents and only HR administrators can open them (each opening is logged).
Deploy 028 with 027 (`supabase db push`); no new secrets.

In local dev the company-account request stays in the dev HR store: create the employee
in the dev Team page with the requested company email and run
`POST /__crm_hrms/internal/run-scheduled` to link it.

## Core Enterprise Modules (migration 029)

- **Centralized Employee Directory (`/hr/directory`, `/hr/directory/:id`)**: 11-tab
  profile (`hr_employee_records` 1:1 with `public.profiles`), org chart
  (`CEO -> Dept Head -> Manager -> Team Leader -> Employee`), documents, trainings,
  and activity history.
- **Portal Attendance (`/me/attendance`, `/hr/attendance`)**: Employees check in/out on
  the portal (Office / Remote / Field, Nepal Time UTC+05:45). Attendance is never
  fabricated; manual entry requires HR Admin + audit reason (`hr_attendance_audit_log`,
  append-only). Corrections follow Employee → Reporting Manager → HR verification.
- **Overtime stipends (requested on `/me/attendance`; reviewed on `/team` and `/hr/payroll`, migration 035)**:
  time beyond `hr_attendance_settings.stipend_after_hours` (default 6) on days checked in as
  Office, calculated from attendance. Employees request a finished month → Team Lead → HR
  administrator. Payroll pays overtime **only** from approved requests (the next payslip
  includes them); it no longer pays hours over `standard_hours` automatically. Apply 035
  before redeploying the `hrms` function: payroll reads the new table. With no team lead
  left to review, HR decides. Someone who left still gets an approved stipend, on a payslip
  with only that on it.
- **Working time per department (migration 037, team lead on `/team`)**: office hours and the
  overtime limit, from the day it is saved; earlier days keep theirs. Departments without
  one use `hr_attendance_settings`. Apply it before redeploying the `hrms` function.
- **Incentive requests (migration 036)**: shared table `public.incentive_requests`, changed
  only through `crm_request_incentive` / `crm_review_incentive`. Apply it before deploying
  the matching web app.
- **Leave Management (`/me/leave`, `/hr/leave`)**: Server-backed on `public.leave_types`,
  `leave_balances`, and `leave_requests`. Approved leave syncs to attendance without
  double-counting absence in payroll.
- **Payroll (`/hr/payroll`, `/me/payslips`)**: Monthly payroll in NPR with configurable
  Nepal tax slabs and SSF rates in `hr_payroll_config` (must be validated before paying).
  HR sets each salary structure once and edits it when it changes; there is no monthly HR
  step. Under **Pay Salaries**, Finance sees every employee for the month with pay calculated
  live from the salary, attendance and approved overtime, and the Finance Team Lead pays the
  selected ones. That creates the PDF payslips (`payslips/` in `hr-private`) and emails.
  A month is paid at the salary in force on its last day.
- **Salary setup for new employees (migration 041)**: HR has 7 days from the joining date to complete
  the bank details, bank document and salary. **Salary Structures** lists what is missing; the
  scheduled job reminds HR when setup opens, two days before the deadline, and once when it is
  late (administrators too). 041 makes a bank document required in onboarding. The first salary
  starts from the accepted offer and the joining date.
- **Month exceptions (migration 040)**: `hr_salary_adjustments` keeps HR's one-off change for a
  month and Finance's hold. Apply 040 before redeploying `hrms`. The older run endpoints
  (`/payroll/runs` generate, verify, approve) still work, but the app no longer uses them;
  payslips prepared that way are paid from the same screen.
- **Salary payments (migration 038)**: every Finance member (and HR administrators) can open the
  employees' full bank details, PAN and SSF number; each opening is written to
  `hr_sensitive_access_log`. Citizenship details stay with HR administrators. **Payment History**
  lists each month and records its Social Security Fund deposit. The month becomes `paid` when
  nobody is left unpaid. The payslip shows the bank (last four digits), SSF and tax split.
  Apply 038 before redeploying `hrms`.
- **Security fixes (migration 039)**: closes the internal handover helpers to API callers and removes
  offer / onboarding link tokens from saved emails. Redeploy `hrms` first, so no new links are saved,
  then apply 039.
- **Performance (`/hr/performance`; employees see their review on `/overview`)**: Goals & KPIs, review cycles
  (self → manager → HR → management approval), and confidential PIPs.
- **HR Analytics (`/hr/analytics`)**: Cross-module workforce, recruitment, attendance,
  leave, payroll, and performance metrics.

Deploy 029 after 027 and 028 (`supabase db push`); redeploy `hrms` Edge Function.

## Verifying

```bash
npx vitest run src/lib/__tests__/hrmsRecruitment.test.ts src/lib/__tests__/hrmsOnboarding.test.ts src/lib/__tests__/hrmsEnterpriseE2E.test.ts
```

## CRM records in the database (migration 042)

With `VITE_USE_SUPABASE_BACKEND=true`, leads, notes, follow-ups, clients, quotations, products,
Finance / Support handoffs, targets and workspace requests are read from and saved to the database
(`src/lib/crmRemote.ts`). The browser keeps only the employee directory and data without a table.
Every action is one `crm_apply_changes` call: all of it is saved, or none, and row security decides.

Do these in order; the app cannot sign in to the database until 1 and 2 are done:

1. Apply `042_crm_database_storage.sql` (after 041), then `043_faster_row_security.sql` (same access rules, much faster reads).
2. `supabase functions deploy crm-session --no-verify-jwt`. It uses the secrets `GOOGLE_CLIENT_ID`,
   `ALLOWED_EMAIL_DOMAINS` and `CORS_ALLOWED_ORIGINS` (add `http://localhost:5173` or your dev address
   to test locally). It swaps a checked Google sign-in for a database session.
3. Build with `VITE_USE_SUPABASE_BACKEND=true`. For production, set the GitHub Actions variable of
   that name and run the deploy workflow.
4. Anyone whose browser has older records sees a notice with **Upload to database**. An Administrator
   can upload records of any owner. The browser's copy is removed only when all of them are saved.
   Price settings are not uploaded: an Administrator checks them once after the move.
