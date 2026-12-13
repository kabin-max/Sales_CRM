# Partner custom fields: dedicated CRM Supabase project

> **Never link this folder to the shared Digo project** (the one Digo CMS and the Partner Portal use).
> Nothing here may run against that database. The npm scripts below check the linked project before acting.

Finance creates fields on a single partner. The definitions, values, access rules and audit log live **only** in this project. The shared Digo database is only **read**, through two paths:

| Read | How | Why |
|---|---|---|
| Employee profile | Existing RPC `lookup_login_profile` (migration 024) with the shared anon key | To know who is calling (department, role, status) |
| Partner exists | `GET partner_profiles?select=id` | To validate partner IDs and run the orphan reconcile. **Disabled until the read credential is approved** (see below) |

## Layout

```
supabase-crm/
  supabase/config.toml                 CLI config (verify_jwt = false for the function)
  supabase/migrations/                 schema crm_fields + daily purge
  supabase/functions/_shared/          runtime-neutral core (also used by the Vite dev server and Vitest)
  supabase/functions/partner-custom-fields/   Edge Function entry + Postgres repository
  supabase/tests/rls_lockdown.test.sql pgTAP checks
  rollback/                            down scripts, newest first
```

## First-time setup

1. Create (or confirm) the dedicated project. Put its ref in `.env` as `CRM_SUPABASE_PROJECT_REF=...`.
2. Link: `npx supabase link --workdir supabase-crm --project-ref <CRM ref>`.
3. Check: `npm run crm-db:check` (fails if the link points anywhere else, including the shared project).
4. Apply the schema: `npm run crm-db:push`.
5. In the dashboard, under API settings, make sure **`crm_fields` is not an exposed schema**.
6. Set the function secrets:
   ```
   npx supabase secrets set --workdir supabase-crm \
     PARTNER_FIELDS_ENABLED=true \
     GOOGLE_CLIENT_ID=<same as VITE_GOOGLE_CLIENT_ID> \
     ALLOWED_EMAIL_DOMAINS=digosolution.com \
     SHARED_SUPABASE_URL=<shared project URL> \
     SHARED_SUPABASE_ANON_KEY=<shared anon key> \
     CORS_ALLOWED_ORIGINS=<CloudFront URL>,http://localhost:5173 \
     CRON_SECRET=<random 32+ chars> \
     APP_TIMEZONE=Asia/Kathmandu
   ```
   `SUPABASE_DB_URL` is injected by Supabase. Do **not** set `SHARED_SUPABASE_PARTNER_READ_KEY` until the open question below is decided.
7. Deploy the function: `npm run crm-fn:deploy`.
8. Frontend build variables (GitHub secrets and variables): `VITE_CRM_SUPABASE_URL`, `VITE_CRM_SUPABASE_PUBLISHABLE_KEY` and `VITE_FEATURE_PARTNER_CUSTOM_FIELDS=true`.

## Local development

`npm run dev` serves the same API at `/__crm_custom_fields` (see `server/customFieldsDevPlugin.ts`) and stores data in `.local-crm-custom-fields.json`, which is git-ignored. Turn the UI on with `VITE_FEATURE_PARTNER_CUSTOM_FIELDS=true` in `.env`. No CRM project is needed for local work.

## Retention

- **Deleted by a user:** restorable for 15 days, then removed by the `crm-purge-partner-fields` cron job (03:15 UTC daily).
- **Partner deleted in the CMS (orphan reconcile):** kept for 30 days. An admin can move the field to another partner.
- **Erase:** admins only. It is immediate, and the user must type the API key to confirm.
- **Audit log:** append-only and kept after purge or erase.

## Orphan reconcile (pending decision)

The function exposes `POST /internal/reconcile-orphans`, protected by `x-cron-secret`. It needs `SHARED_SUPABASE_PARTNER_READ_KEY`. If that key is missing, or the partner list can't be read completely, the job aborts and changes nothing. Once a credential is approved, schedule it in this project:

```sql
create extension if not exists pg_net;
select cron.schedule('crm-reconcile-partner-fields', '30 3 * * *', $$
  select net.http_post(
    url := 'https://<CRM ref>.supabase.co/functions/v1/partner-custom-fields/internal/reconcile-orphans',
    headers := jsonb_build_object('x-cron-secret', '<CRON_SECRET>', 'content-type', 'application/json'),
    body := '{}'::jsonb)
$$);
```

## Rollback

1. **Instant:** set `PARTNER_FIELDS_ENABLED=false` with `supabase secrets set`. Every call then returns 503. Then build with `VITE_FEATURE_PARTNER_CUSTOM_FIELDS=false` to hide the UI.
2. **Data:** back up first with `pg_dump "$CRM_DB_URL" -n crm_fields -f crm_fields_backup.sql`. Then run `rollback/20261211000002_purge_cron_down.sql`, then `rollback/20261211000001_partner_custom_fields_down.sql`.

None of these steps touch the shared Digo database.

---

# Partner billing (same dedicated CRM project)

Bills created in **Invoices & Billing** are stored here, in schema `crm_billing`. The Digo CMS table
`partner_billing` is only ever read by the CRM (shown as "From Digo CMS, read-only"). The CRM never
emails partners about bills.

## Files

- `supabase/migrations/20261212000001_partner_billing.sql`: tables `partner_bills`, `bill_number_counters` and `billing_audit_log`, plus lockdown
- `supabase/functions/partner-billing/`: Edge Function entry point and Postgres repository
- `supabase/functions/_shared/billing/`: the rules (shared with the dev server and the tests)
  - `calc.ts`: the CMS formula
  - `fiscalYear.ts`: bill numbers
  - `policy.ts`: access
  - `core.ts`: duplicate checks, locks and versioning
- `supabase/tests/billing_lockdown.test.sql`: pgTAP checks
- `rollback/20261212000001_partner_billing_down.sql`

## Setup

1. Apply the migration with `npm run crm-db:push`. This checks the linked project ref first.
2. Set the function secrets. These are the same as for custom fields, plus `PARTNER_BILLING_ENABLED=true`:
   `GOOGLE_CLIENT_ID`, `ALLOWED_EMAIL_DOMAINS`, `CORS_ALLOWED_ORIGINS`, `SHARED_SUPABASE_URL`,
   `SHARED_SUPABASE_ANON_KEY`, and `SHARED_SUPABASE_PARTNER_READ_KEY` (optional, pending decision; read-only use).
3. Deploy with `npm run crm-fn:deploy-billing`.
4. The frontend uses the existing `VITE_CRM_SUPABASE_URL` and `VITE_CRM_SUPABASE_PUBLISHABLE_KEY`.

In local dev the API is `/__crm_partner_billing`, with bills stored in `.local-crm-partner-bills.json` (git-ignored).

## Rules

- Bill numbers look like `DPB-2083-84-0001`: the Nepal fiscal year, then a sequence that restarts on Shrawan 1.
  Numbers are taken inside the insert transaction, are unique, and have no gaps.
- Bills are never deleted. Paid bills cannot be edited until their status changes.

## Rollback

1. Turn the feature off: set `PARTNER_BILLING_ENABLED=false`. The page then shows only the Digo CMS bills.
2. Remove the data:
   `pg_dump "$CRM_DB_URL" -n crm_billing -f crm_billing_backup.sql`, then run the down script.
   This deletes CRM bills only. Nothing in the shared Digo project is affected.
