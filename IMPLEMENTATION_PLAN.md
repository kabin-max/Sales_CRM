# Digo Sales CRM — Product & Full-Stack Implementation Plan

> [!IMPORTANT]
> **Core Mission**: Ensure 100% of client relationships, deal context, and daily sales activities remain company-owned assets—even when salespeople leave—while giving reps a fast, Monday.com-style workspace they will actually enjoy updating every day.

### Locked Architectural Decisions
Based on your selections and existing `All_Digo` infrastructure:
- **Hosting & Database**: **Dedicated new Supabase project** + **React 19 / TypeScript / Vite SPA** deployed to **AWS S3 & CloudFront** via GitHub Actions (matching `Digo-CMS`).
- **Authentication & Onboarding**: **Google OAuth only** with an **invite-only allowlist** (the very first user to sign in becomes `admin`; all subsequent users must match a pending Admin email invite, supporting both Google Workspace and `@gmail.com`).
- **Domain Model & Currency**: **`1 Client -> Multiple Deals`** (supports repeat business, renewals, and upsells under one unified client history) with **`NPR` + `USD` currency support** normalized to NPR for unified reporting.
- **Targets & Duplicate Protection**: **Monthly revenue + daily activity targets**; cross-rep duplicate phone/email entries are **blocked at the database level**, showing reps only `"Already registered — owned by [Rep Name]"` without leaking private notes or deal values.

---

## 1. Recommended Tech Stack & Cost Rationale

For a small team, the golden rule is **zero servers to babysit** and **strict security enforced in the database** rather than a custom middleware layer that has to be maintained.

| Layer | Choice | Why It Fits Your Team & Existing Stack |
| :--- | :--- | :--- |
| **Frontend Framework** | **React 19 + TypeScript 5 + Vite** | Matches your `Digo-CMS` deployment model, builds in ~2 seconds, and adds strict TypeScript safety for deal math, role gates, and audit types. |
| **UI & Styling** | **Tailwind CSS + shadcn/ui (Radix) + Lucide Icons** | Gives crisp Monday.com-style status pills, slide-over client drawers, command palette (`Ctrl+K`), and accessible modals without bloated CSS bundles. |
| **Board & Tables** | **`@tanstack/react-table` v8 + `@dnd-kit/core`** | TanStack Table handles Monday-style inline cell editing, sticky columns, multi-filtering, and sorting; `dnd-kit` powers smooth Kanban drag-and-drop. |
| **State & Caching** | **`@tanstack/react-query` v5** | Already proven in `Digo-Partner-Portal`; enables instant optimistic UI updates when dragging deals across Kanban stages. |
| **Forms & Validation** | **React Hook Form + Zod** | Shared client/deal validation, Nepal/international phone normalization, and conditional rules (e.g., requiring a `lost_reason` when marking a deal `Lost`). |
| **Charts & Exports** | **Recharts + SheetJS (`xlsx` lazy-loaded)** | Lightweight SVG charts for pipeline/forecast dashboards; code-split `.xlsx` / `.csv` generator loaded strictly for `admin` users. |
| **Auth, DB & API** | **Supabase (PostgreSQL 15 + Auth + RLS + Edge Functions)** | Native Google OAuth, Row-Level Security (RLS) physically isolating each salesperson's rows, Postgres triggers for tamper-proof audit logs, and zero backend hosting cost. |
| **Hosting & Backups** | **AWS S3 + CloudFront + GitHub Actions** | Identical CI/CD pattern to `Digo-CMS`, plus a scheduled nightly GitHub Action running `pg_dump` into a private encrypted S3 backup bucket. |

### Estimated Monthly Infrastructure Cost (Small Team: 3–15 Users)
- **MVP Launch Tier**: **~$1–$3 / month total** (Supabase Free Tier covers 500 MB Postgres DB—enough for ~150,000+ client/deal/activity records—plus pennies for S3 + CloudFront + nightly S3 `pg_dump` backups).
- **Scale / Production Tier**: **~$27 / month total** when upgrading to Supabase Pro ($25/mo) for native Point-in-Time Recovery (PITR) and 8 GB storage, plus ~$2/mo on AWS.

---

## 2. Data Model (Tables, Fields & Relationships)

### Entity-Relationship Diagram

```mermaid
erDiagram
    PROFILES ||--o{ USER_INVITATIONS : "invites"
    PROFILES ||--o{ CLIENTS : "owns"
    PROFILES ||--o{ DEALS : "owns"
    PROFILES ||--o{ ACTIVITIES : "logs"
    PROFILES ||--o{ DAILY_PROGRESS_LOGS : "submits"
    PROFILES ||--o{ SALES_TARGETS : "assigned"
    PROFILES ||--o{ OWNERSHIP_TRANSFERS : "transfers_from_to"
    CLIENTS ||--o{ DEALS : "has_deals"
    CLIENTS ||--o{ ACTIVITIES : "timeline"
    DEALS ||--o{ ACTIVITIES : "deal_activities"
    DEALS ||--o{ DEAL_STAGE_HISTORY : "stage_transitions"

    PROFILES {
        uuid id PK
        text email UK
        text full_name
        user_role role "admin | sales"
        user_status status "active | deactivated"
        timestamptz deactivated_at
    }
    USER_INVITATIONS {
        uuid id PK
        text email UK
        user_role role
        invite_status status "pending | accepted | revoked"
        uuid invited_by FK
        timestamptz expires_at
    }
    CLIENTS {
        uuid id PK
        uuid owner_id FK
        text contact_name
        text company_name
        text phone
        text phone_normalized "partial UK (not deleted)"
        text email
        text email_normalized "partial UK (not deleted)"
        text source
        text_array tags
        timestamptz last_contacted_at
        boolean is_deleted
    }
    DEALS {
        uuid id PK
        uuid client_id FK
        uuid owner_id FK
        text title
        deal_stage stage "new | contacted | negotiation | won | lost"
        float8 position "Kanban sort order"
        currency_code currency "NPR | USD"
        numeric deal_value
        numeric exchange_rate_to_npr
        numeric deal_value_npr "generated stored"
        date expected_close_date
        date next_followup_date
        text lost_reason
        boolean is_deleted
    }
    DEAL_STAGE_HISTORY {
        uuid id PK
        uuid deal_id FK
        deal_stage from_stage
        deal_stage to_stage
        uuid changed_by FK
        bigint duration_seconds
        timestamptz changed_at
    }
    ACTIVITIES {
        uuid id PK
        uuid client_id FK
        uuid deal_id FK
        uuid user_id FK
        activity_type type "call | meeting | email | follow_up | note"
        text outcome
        text summary
        timestamptz occurred_at
        boolean is_task
        timestamptz due_at
        timestamptz completed_at
        boolean is_deleted
    }
    DAILY_PROGRESS_LOGS {
        uuid id PK
        uuid user_id FK
        date log_date "UK (user_id, log_date)"
        int calls_count
        int meetings_count
        int followups_completed
        int deals_updated
        text summary_note
        text blockers
    }
    SALES_TARGETS {
        uuid id PK
        uuid user_id FK
        date period_month "UK (user_id, period_month)"
        numeric revenue_target_npr
        int deals_won_target
        int daily_calls_target
        int daily_meetings_target
    }
    OWNERSHIP_TRANSFERS {
        uuid id PK
        uuid from_user_id FK
        uuid to_user_id FK
        uuid transferred_by FK
        int clients_count
        int deals_count
        jsonb affected_record_ids
        text reason
        timestamptz created_at
    }
    AUDIT_LOGS {
        bigint id PK
        text table_name
        uuid record_id
        audit_action action "INSERT | UPDATE | SOFT_DELETE | RESTORE | REASSIGN | EXPORT"
        uuid actor_id FK
        jsonb old_data
        jsonb new_data
        text_array changed_fields
        timestamptz created_at
    }
```

### Detailed Table Specifications & Key Design Decisions

1. **`profiles` & `user_invitations` (Identity & Role Lifecycle)**
   - Foreign keys from `clients`, `deals`, and `activities` to `profiles(id)` use **`ON DELETE RESTRICT`**. Users are *never* deleted—only marked `status = 'deactivated'`, preserving 100% of historical attribution.
   - `user_invitations` stores pre-approved emails (`lower(trim(email))`) and intended role (`admin` or `sales`).

2. **`clients` (Normalized Duplicate Prevention + Tagging)**
   - **Fields**: `id`, `owner_id`, `contact_name` (required), `company_name`, `phone`, `phone_normalized`, `email`, `email_normalized`, `address`, `source` (`referral`, `cold_call`, `website`, `linkedin`, `event`, `walk_in`, `other`), `tags` (`text[]` with `GIN` index), `notes`, `last_contacted_at`, `is_deleted`, `deleted_at`, `deleted_by`, `created_by`, `created_at`, `updated_at`.
   - **Phone & Email Normalization Trigger**:
     - `email_normalized` = `lower(trim(email))`
     - `phone_normalized` = strips spaces/dashes/parentheses and normalizes Nepal `+977` / leading `0` prefixes (so `+977 984-1234567` and `9841234567` normalize to the exact same canonical string).
   - **Partial Unique Indexes**:
     - `UNIQUE (email_normalized) WHERE email_normalized IS NOT NULL AND is_deleted = false`
     - `UNIQUE (phone_normalized) WHERE phone_normalized IS NOT NULL AND is_deleted = false`
   - Require at least one contact method: `CHECK (phone_normalized IS NOT NULL OR email_normalized IS NOT NULL)`.

3. **`deals` & `deal_stage_history` (Monday.com Pipeline + Multi-Currency Math)**
   - **Stages** (`deal_stage` enum with forecast weights):
     - `new` (10% weight) · `contacted` (25% weight) · `negotiation` (60% weight) · `won` (100% weight) · `lost` (0% weight, requires `lost_reason`).
   - **Multi-Currency Normalization**: Stores original `currency` (`'NPR' | 'USD'`), `deal_value`, and `exchange_rate_to_npr` (defaults to `1.0` for NPR; pre-filled from Admin settings e.g. `135.50` for USD, editable per deal). A Postgres generated column `deal_value_npr = ROUND(deal_value * exchange_rate_to_npr, 2)` powers instant, accurate forecasting and leaderboards across both currencies.
   - **Fractional Ordering (`position`)**: `float8` index lets Kanban drag-and-drop reorder a card between two cards (`(prev + next) / 2`) updating only **1 row** instead of re-indexing an entire column.
   - **Automatic Stage History**: A Postgres `AFTER INSERT OR UPDATE OF stage ON deals` trigger inserts into `deal_stage_history` automatically, computing `duration_seconds` spent in the prior stage.

4. **`activities` & `daily_progress_logs` (Zero Double-Entry Daily Tracking)**
   - Logging a call, meeting, email, or follow-up on a Client or Deal writes to `activities` and automatically updates `clients.last_contacted_at`.
   - When a rep opens **Daily Progress Check-In**, the system **auto-aggregates today's real counts** from `activities` and `deal_stage_history` (`calls_count`, `meetings_count`, `followups_completed`, `deals_updated`), so the rep only writes a 2-sentence `summary_note` and optional `blockers` to submit their daily log.

5. **`ownership_transfers` & `audit_logs` (Data Protection Core)**
   - `audit_logs` is populated by a `SECURITY DEFINER` Postgres trigger on every business table. `UPDATE` and `DELETE` on `audit_logs` are blocked by a `BEFORE UPDATE OR DELETE` trigger raising an exception—even an Admin cannot rewrite audit history via the app.

---

## 3. Screen / Page List & User Flows by Role

### Page & Component Inventory

| Route | Screen Name | Access | Purpose & Key Monday.com UX Elements |
| :--- | :--- | :--- | :--- |
| `/login` | **Sign In** | Public | Single "Continue with Google" CTA; displays clear error banner if email is uninvited or account is deactivated. |
| `/dashboard` | **Role Home Dashboard** | Both (Role-Aware) | **Sales**: Today's KPIs, target progress bars (Revenue & Calls), overdue follow-ups, quick-log CTA. **Admin**: Company pipeline funnel, weighted revenue forecast (NPR), Won vs. Lost trend, team check-in status, monthly leaderboard. |
| `/pipeline` | **Deals Pipeline Board** | Both (RLS-Scoped) | **Monday.com Core Screen**: Toggle between **Kanban View** (drag-and-drop stage columns with column sum headers) and **Monday Table View** (grouped by stage, color status cells, owner avatar pill, inline follow-up/close date pickers, deal value in NPR/USD, summary footer bar). |
| `/clients` | **Clients Directory** | Both (RLS-Scoped) | Searchable/filterable table (by tag, source, owner [Admin], last contacted date); live duplicate detector on "Add Client"; Admin bulk-select checkbox bar for ownership reassignment. |
| `/clients/:id` | **Client 360 Drawer / Page** | Both (RLS-Scoped) | Slide-over drawer from Pipeline/Clients OR full page: contact profile, tags, linked Deals list, quick action bar (`Log Call`, `Log Meeting`, `Schedule Follow-up`, `Add Note`), and chronological **Contact History Timeline**. |
| `/tasks` | **Today's Tasks & Follow-ups** | Both (RLS-Scoped) | Split into **Overdue** (red), **Due Today** (amber), and **Upcoming 7 Days**; 1-click "Complete & Log Outcome" modal that prompts to schedule the *next* follow-up date. |
| `/daily-progress` | **Daily Progress Tracker** | Both (Role-Aware) | **Sales**: Today's auto-tallied activity scorecard + End-of-Day Check-In form + personal history. **Admin**: Team Daily/Weekly Matrix showing every rep's calls, meetings, deals moved, check-in streak, and missed check-in flags. |
| `/admin/team` | **Team, Invites & Targets** | Admin Only | Invite users by email + role, view active/deactivated users, set monthly NPR revenue & daily call targets, **Deactivate & Transfer Portfolio Wizard**. |
| `/admin/audit-security` | **Audit Log, Trash & Exports** | Admin Only | Filterable `audit_logs` diff viewer (who changed what & when), **Soft-Deleted Trash Bin** (1-click restore), **Bulk Excel/CSV Export Center**, and backup health status. |

### Key User Flows

#### Flow A: First-User Bootstrap & Invite-Only Google Sign-In
```mermaid
flowchart TD
    A["User clicks Continue with Google"] --> B["Supabase Google OAuth callback"]
    B --> C{"Is profiles table empty?"}
    C -- "Yes (First User Ever)" --> D["Create profile: role = admin, status = active"]
    D --> E["Redirect to /dashboard (Admin Onboarding)"]
    C -- "No" --> F{"Does profile already exist?"}
    F -- "Yes" --> G{"Is status == active?"}
    G -- "Yes" --> H["Redirect to role /dashboard"]
    G -- "No (Deactivated)" --> I["Sign out + Show Account Deactivated screen"]
    F -- "No (New User)" --> J{"Matching pending row in user_invitations?"}
    J -- "Yes" --> K["Create profile with invited role + Mark invite accepted"]
    K --> H
    J -- "No" --> L["Reject via Auth Hook / Sign out + Show Invite Required message"]
```

#### Flow B: Sales Rep Daily Workflow & Duplicate-Safe Client Creation
1. **Morning (`/dashboard` -> `/tasks`)**: Sales rep signs in with Google, sees **Today's Tasks** (e.g., 6 follow-ups due today, 1 overdue) and monthly target gauge (`NPR 4,50,000 / 10,00,000`).
2. **Adding a New Lead (`/clients` or `+ Quick Add`)**:
   - Rep types phone `9841-234567` or email `ceo@company.com`.
   - On blur (debounced 300ms), frontend calls `rpc('check_duplicate_client', { p_email, p_phone })`.
   - **If owned by same rep**: Links directly to their existing Client 360 drawer so they can add a new Deal instead of duplicating the client.
   - **If owned by another rep**: Blocks save and shows: *"This client is already registered in Digo CRM and assigned to **Sita Sharma**. Contact Admin if reassignment is needed."* (Zero private notes, deal values, or history exposed).
3. **Working the Pipeline (`/pipeline`)**:
   - Rep drags a deal card from `Contacted` -> `Negotiation` (or changes the colored Status cell in Monday Table View).
   - Stage change is auto-recorded in `deal_stage_history` and prompts for an updated `next_followup_date`.
4. **End-of-Day Check-In (`/daily-progress` at 5:30 PM)**:
   - System pre-fills: `14 Calls · 2 Meetings · 5 Follow-ups Done · 3 Deals Updated`.
   - Rep adds summary note + any blocker and clicks **Submit Daily Log**.

#### Flow C: Admin Offboarding When a Salesperson Leaves (Zero Data Loss)
1. Admin opens `/admin/team` -> clicks **Deactivate / Offboard** on departing salesperson *Ramesh*.
2. **Step 1 (Revoke Access Immediately)**: System sets `profiles.status = 'deactivated'` and invalidates Ramesh's active Supabase session immediately (Ramesh can no longer view or edit a single row).
3. **Step 2 (Portfolio Reassignment Wizard)**: Modal displays Ramesh's exact holdings (e.g., `84 Clients`, `19 Open Deals worth NPR 24,50,000`, `11 Pending Follow-ups`). Admin selects target salesperson(s) (either assign all to *Sita*, or split selected clients) and enters reason `"Resignation - Nov 2026"`.
4. **Step 3 (Atomic Transfer)**: `rpc('transfer_user_portfolio')` updates `owner_id` across selected `clients`, open `deals`, and uncompleted `activities`, writing a permanent batch record in `ownership_transfers` + `audit_logs`.

---

## 4. Phased Roadmap & Estimated Effort

Assumes **1 Full-Stack Developer** (assisted by AI coding tools). Total end-to-end delivery: **~4.5 to 6 weeks (22–28 developer-days)**.

| Phase | Scope & Deliverables | Est. Effort | Outcome |
| :--- | :--- | :--- | :--- |
| **Phase 1: Core MVP (Auth, Clients & Pipeline)** | - Dedicated Supabase setup, schema migrations, RLS policies, & Google OAuth allowlist hook<br>- First-user Admin bootstrap + Team Invite screen<br>- Clients CRUD with normalized phone/email duplicate blocker, tags, search, & Client 360 timeline<br>- Monday.com Pipeline (Kanban drag-and-drop + Table view) with NPR/USD support & automatic stage history<br>- Core append-only `audit_logs` & soft-delete enforcement | **10–12 days**<br>*(Weeks 1–2.5)* | **Live usable CRM**: Team can log in today, enter all clients/deals safely, and stop using personal spreadsheets/WhatsApp. |
| **Phase 2: Daily Progress, Tasks & Dashboards** | - Follow-up task reminders & `/tasks` ("Overdue / Due Today / Upcoming") workflow<br>- Daily Progress Check-In (auto-tallied from `activities`) + Admin Team Daily/Weekly Activity Matrix<br>- Sales Target management (`sales_targets`)<br>- Admin Dashboard (funnel, weighted NPR forecast, Won/Lost, leaderboard) & Sales Dashboard | **6–8 days**<br>*(Weeks 3–4)* | **Full Accountability**: Daily rep tracking, follow-up discipline, and real-time management visibility. |
| **Phase 3: Offboarding, Exports, Trash & Backups** | - 1-click **Offboard & Portfolio Reassignment Wizard** (`ownership_transfers`)<br>- Admin Audit Log Explorer (before/after JSON diff) & Soft-Deleted Trash Restore UI<br>- Admin-only Excel (`.xlsx` multi-sheet) & CSV export (logged in `audit_logs`)<br>- Automated nightly GitHub Actions `pg_dump` -> encrypted AWS S3 bucket + Production S3/CloudFront CI/CD | **5–6 days**<br>*(Week 5)* | **Enterprise Data Protection**: Bulletproof against turnover, accidental edits, or cloud outages. |
| **Phase 4: Post-MVP Polish (Optional Later)** | - Admin CSV/Excel bulk lead importer (with duplicate preview)<br>- Automated 5:00 PM email/Slack reminder if a rep hasn't submitted their daily log<br>- Multiple contacts per client (`client_contacts`) & customizable pipeline stages | **4–5 days**<br>*(Later / As Needed)* | Quality-of-life automation once daily habits are established. |

---

## 5. API / Backend Structure & Permission Rules

Because we use **Supabase**, there is no separate Express/NestJS server to deploy or patch:
- **Standard CRUD & Filtering**: Direct typed `supabase-js` PostgREST queries protected by PostgreSQL **Row-Level Security (RLS)**.
- **Privileged / Cross-Boundary Operations**: PostgreSQL **`SECURITY DEFINER` RPC functions** (atomic transactions inside the DB) for operations that safely cross RLS boundaries without exposing raw tables:
  1. `rpc('check_duplicate_client', { p_email, p_phone, p_exclude_client_id })` -> returns `{ is_duplicate, match_field, owner_name, is_mine, client_id }` (safe metadata only).
  2. `rpc('transfer_user_portfolio', { p_from_user, p_to_user, p_client_ids, p_reason })` -> Admin-only atomic reassignment of clients + open deals + open tasks.
  3. `rpc('deactivate_user_and_revoke', { p_user_id, p_transfer_to_user_id })` -> Admin-only status flip + session revocation + optional immediate transfer.
  4. `rpc('restore_soft_deleted_record', { p_table_name, p_record_id })` -> Admin-only restore from Trash.
  5. `rpc('log_admin_export', { p_export_type, p_row_count, p_filters })` -> Records bulk Excel/CSV export in `audit_logs` before download.
- **Supabase Auth Hook (Postgres Function)**: `public.hook_restrict_signup_by_invite` wired to Supabase Auth *Before User Created* hook—blocks uninvited Google accounts before an `auth.users` record is even created (unless `profiles` count is `0`).

### Role Permission Matrix (Enforced at PostgreSQL RLS + Privilege Level)

| Resource / Action | Admin (`active`) | Sales (`active`) | Deactivated / Uninvited |
| :--- | :---: | :---: | :---: |
| **View Clients, Deals & Activities** | All (incl. soft-deleted via Trash filter) | **Own only** (`owner_id = auth.uid() AND is_deleted = false`) | Denied (0 rows) |
| **Create Client / Deal / Activity** | Allowed (assignable to any active user) | Allowed (`owner_id` forced to `auth.uid()`) | Denied |
| **Check Duplicate Phone/Email** | Full match + link to Client | RPC returns **only** `{ exists: true, owner_name }` | Denied |
| **Edit Client / Deal / Stage** | All records | **Own non-deleted records only** (`owner_id` immutable by Sales!) | Denied |
| **Reassign `owner_id` (Client/Deal)** | Allowed (single, bulk, or offboard wizard) | **Denied** (RLS `WITH CHECK` prevents changing `owner_id`) | Denied |
| **Soft Delete (`is_deleted = true`)** | Allowed + **Restore** from Trash | Allowed on own mistaken entries (logged in `audit_logs`, Admin can restore) | Denied |
| **Hard `DELETE` SQL Operation** | **Denied** (`REVOKE DELETE` for app roles) | **Denied** (`REVOKE DELETE` for app roles) | Denied |
| **Daily Progress & Targets** | View all reps + Set `sales_targets` | Submit/view own daily logs + View own targets | Denied |
| **View `audit_logs`** | Read-only (`SELECT` all) | **Denied** | Denied |
| **Modify / Delete `audit_logs`** | **Denied** (DB trigger blocks mutation) | **Denied** | Denied |
| **Bulk Excel / CSV Export** | **Allowed** (auto-logged in `audit_logs`) | **Denied** (UI hidden + API row-capped & RLS-scoped) | Denied |

> [!TIP]
> **Preventing Silent Sabotage by Departing Salespeople**: In RLS `UPDATE` policies for `sales`, a `BEFORE UPDATE` trigger prevents `sales` from changing `clients.owner_id` or `deals.owner_id`, and snapshots the full pre-edit row into `audit_logs.old_data`. Even if a salesperson tries to blank out phone numbers or notes before resigning, Admin sees a highlighted alert in `/admin/audit-security` and restores the previous values in 1 click.

---

## 6. Security, Backup & Deployment Plan

### Security Architecture
1. **Passwordless Google OAuth + MFA Inheritance**: No passwords stored or phished; enforcing 2FA on your Google Workspace accounts automatically protects CRM logins.
2. **Immediate Session Kill-Switch**: Every RLS policy calls helper `public.is_active_user()` (`EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND status = 'active')`). The exact millisecond Admin clicks **Deactivate**, all API queries from that salesperson's open browser tabs or mobile phones return `0 rows`—without waiting for their 1-hour JWT to expire.
3. **Anti-Scraping / Row Limit Guard**: Configure Supabase PostgREST `max_rows = 200` so a rogue logged-in script cannot dump thousands of records in a single unpaginated call; all standard list views use server-side pagination (25–50 rows/page).
4. **Strict Environment Separation**: Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` exist in the browser bundle. `SUPABASE_DB_URL` / `SERVICE_ROLE_KEY` live exclusively in GitHub Actions Secrets for backups and migrations.

### 3-2-1 Backup & Disaster Recovery Plan
Because losing client data again is unacceptable, we do **not** rely on a single cloud provider:
1. **Automated Nightly Encrypted Off-Provider Backup (Cost: ~$0.05/mo, works even on Supabase Free Tier)**:
   - A scheduled GitHub Actions workflow (`.github/workflows/backup-db.yml`, cron `0 20 * * *` UTC = 1:45 AM NPT) runs `pg_dump --format=custom` against your Supabase Postgres connection string, compresses + AES-256 encrypts the dump, and uploads `crm-backup-YYYY-MM-DD.dump.enc` to a **private versioned AWS S3 bucket** (`s3://digo-crm-backups-private/`) with S3 Object Lock / 90-day lifecycle retention.
   - If the backup job ever fails, GitHub automatically emails the Admin.
2. **Supabase Native Daily Backups + PITR (When on Supabase Pro)**: Provides 1-click Point-in-Time Recovery to any second within the last 7 days.
3. **Admin On-Demand Full Workbook Snapshot**: From `/admin/audit-security`, Admin can download a timestamped `.xlsx` archive (`Clients`, `Deals`, `Activities`, `Stage History`, `Targets`) to local/Google Drive storage anytime.

### Deployment Plan (Matching `Digo-CMS`)
- **Frontend Hosting**: Private **AWS S3 bucket** fronted by **AWS CloudFront** (Origin Access Control, HTTPS via ACM certificate, e.g., `crm.digosolution.com`, SPA fallback `403/404 -> /index.html` with `200 OK`).
- **Cache Strategy**: `assets/*` cached immutably (`max-age=31536000`); `index.html` served with `no-cache, no-store, must-revalidate` so new deployments take effect immediately without stale bundle issues.
- **CI/CD Pipeline (`.github/workflows/deploy.yml`)**: On push to `main`: `npm ci` -> `tsc --noEmit` (typecheck) -> `vitest run` -> `npm run build` -> `aws s3 sync dist/ s3://$S3_BUCKET --delete`.
- **Database Migrations**: Version-controlled SQL files under `Sales_CRM/supabase/migrations/` applied via `supabase db push` so schema and RLS changes are 100% reproducible.

---

## 7. Risks, Assumptions & Open Questions

### Key Risks & Mitigations
| Risk | Impact | Practical Mitigation Built Into This Plan |
| :--- | :--- | :--- |
| **Salespeople find logging "too slow" and stop updating daily** | High | Auto-compute daily activity counts from 1-click client/deal actions; keep "Add Client" to 3 required fields (`Name`, `Phone or Email`, `Source`); provide inline Monday-style table editing. |
| **Departing rep sabotages or deletes their client list before giving notice** | Critical | `DELETE` SQL permission revoked; every edit/soft-delete stores full `old_data` JSON in immutable `audit_logs`; Admin has 1-click restore + instant session kill-switch. |
| **Phone formatting variations bypass duplicate check** (`+977-9841...` vs `9841...`) | Medium | Database trigger normalizes phones to canonical digits before indexing and querying `check_duplicate_client`. |
| **Historical revenue numbers shift when USD/NPR exchange rate changes** | Medium | Lock `exchange_rate_to_npr` snapshot on each deal at creation/close time rather than recalculating closed deals with future exchange rates. |

### Assumptions Made
- Team size is under ~50 concurrent users (well within single Postgres instance & static SPA limits).
- Deals follow the 5 core stages (`New`, `Contacted`, `Negotiation`, `Won`, `Lost`) in MVP.
- All users have a Google account (either `@digosolution.com` Workspace or `@gmail.com`) that Admin will invite by email.
- Dates, "Today's Tasks", and daily check-in cutoffs default to **Nepal Standard Time (`Asia/Kathmandu`, UTC+05:45)**.

### Minor Open Questions (Can Be Answered Now or Defaults Used)
1. **Custom Domain**: Which subdomain will host the app (e.g., `crm.digosolution.com`) so we can note the exact Google OAuth Redirect URI?
2. **Default USD Exchange Rate**: Should Admin set a single "Current USD -> NPR Rate" in Admin Settings (e.g., `135.00`) that pre-fills whenever a rep selects `USD`, or fetch a daily reference rate automatically? *(Default assumption: Admin-configurable rate in Settings, editable per deal).*
3. **Pipeline Stages**: Are the 5 stages (`New`, `Contacted`, `Negotiation`, `Won`, `Lost`) exact for your sales process, or would you like a `Proposal / Demo` stage between `Contacted` and `Negotiation`?
4. **Soft-Delete Permission for Sales**: Would you prefer Sales reps **cannot soft-delete Clients at all** (only Admin can archive/delete a client, while Sales can only mark a deal `Lost`), for even tighter anti-sabotage protection? *(Recommended upgrade: restrict Client soft-delete to Admin only!)*

---

## 8. Step-by-Step Task Breakdown

Follow these 8 milestones sequentially inside `D:\Users\Dell\Downloads\Office\Digo\All_Digo\Sales_CRM`:

### Milestone 1: Project Scaffolding & Design System (Day 1)
- [ ] **1.1** Initialize Vite + React + TypeScript project in `Sales_CRM`, configure Tailwind CSS, `shadcn/ui`, Lucide icons, path aliases (`@/*`), and ESLint/TypeScript strict mode.
- [ ] **1.2** Set up core dependencies: `@supabase/supabase-js`, `@tanstack/react-query`, `@tanstack/react-table`, `@dnd-kit/core`, `@dnd-kit/sortable`, `react-hook-form`, `zod`, `recharts`, `date-fns`.
- [ ] **1.3** Build responsive app shell: collapsible sidebar (matching Digo aesthetic), top global search bar (`Ctrl+K`), timezone-aware header (`Asia/Kathmandu`), and role-based route guards (`AdminRoute`, `ProtectedRoute`).

### Milestone 2: Supabase Schema, Triggers & RLS Security (Days 2–3)
- [ ] **2.1** Create dedicated Supabase project; initialize `supabase/migrations/001_initial_schema.sql` with enums, `profiles`, `user_invitations`, `clients`, `deals`, `deal_stage_history`, `activities`, `daily_progress_logs`, `sales_targets`, `ownership_transfers`, and `audit_logs`.
- [ ] **2.2** Add phone/email normalization trigger, partial unique indexes on `clients`, `deal_value_npr` generated column, automatic `deal_stage_history` trigger, and `clients.last_contacted_at` trigger.
- [ ] **2.3** Create generic `SECURITY DEFINER` append-only audit trigger on all tables + `REVOKE DELETE` from `authenticated`/`anon` roles + block `UPDATE/DELETE` on `audit_logs`.
- [ ] **2.4** Write RLS policies (`is_active_user()`, `is_admin()`, owner isolation on `clients`/`deals`/`activities`) and write SQL verification tests proving Sales Rep A cannot read/reassign Sales Rep B's rows or mutate `audit_logs`.

### Milestone 3: Google OAuth & Invite-Only Onboarding (Days 4–5)
- [ ] **3.1** Configure Google Cloud OAuth 2.0 Client + Supabase Google Provider; implement first-user-becomes-Admin atomic bootstrap + invite-only signup check.
- [ ] **3.2** Build `/login` ("Continue with Google" + clear uninvited/deactivated feedback states) and `/admin/team` (invite email + role, revoke pending invite, view team status).

### Milestone 4: Client Management & Duplicate Protection (Days 6–8)
- [ ] **4.1** Implement `check_duplicate_client` `SECURITY DEFINER` RPC and wire live debounced email/phone check into the **Add / Edit Client Modal**.
- [ ] **4.2** Build `/clients` table (search, source filter, tag chips filter, Admin owner filter, pagination).
- [ ] **4.3** Build **Client 360 Slide-Over Drawer & Page** (`/clients/:id`): editable client details, linked deals list, quick-log buttons (`Call`, `Meeting`, `Email`, `Note`, `Follow-up`), and chronological Contact History Timeline.

### Milestone 5: Monday.com Sales Pipeline (Days 9–12)
- [ ] **5.1** Build `/pipeline` **Monday Table View**: grouped by stage, colored status dropdown cell, owner avatar badge, NPR/USD formatted deal value, inline follow-up & expected close date cells, and group total footers.
- [ ] **5.2** Build `/pipeline` **Kanban Board View** with `@dnd-kit`: drag-and-drop cards across stages, optimistic updates, fractional `position` persistence, and `Lost Reason` modal when dropping into `Lost`.
- [ ] **5.3** Build Deal Detail Drawer showing full `deal_stage_history` timeline (who moved stage, when, and time spent per stage).

### Milestone 6: Tasks, Daily Progress & Targets (Days 13–16)
- [ ] **6.1** Build `/tasks` ("Today's Tasks"): Overdue, Today, and Upcoming buckets with 1-click completion + "Schedule next follow-up" chaining.
- [ ] **6.2** Build `/daily-progress` for Sales (auto-aggregated daily call/meeting/deal counters + End-of-Day summary submission) and Admin (Team Daily & Weekly Activity Matrix highlighting missing logs).
- [ ] **6.3** Add Monthly Revenue & Daily Activity quota configuration in `/admin/team` (`sales_targets`).

### Milestone 7: Dashboards, Offboarding, Audit & Exports (Days 17–21)
- [ ] **7.1** Build **Sales Dashboard** (my pipeline, target progress bars, today's follow-ups) and **Admin Dashboard** (pipeline value by stage, weighted NPR forecast, Won/Lost breakdown, activity per rep, leaderboard).
- [ ] **7.2** Implement `transfer_user_portfolio` RPC and build the **Offboard / Reassign Wizard** (single client, bulk selection in `/clients`, and full departing-rep portfolio transfer).
- [ ] **7.3** Build `/admin/audit-security`: searchable `audit_logs` diff viewer, Soft-Deleted Trash & Restore tab, and Admin-only `.xlsx` / `.csv` Export Center (with export audit logging).

### Milestone 8: Automated Backups, QA & Production Launch (Days 22–24)
- [ ] **8.1** Create `.github/workflows/deploy.yml` (typecheck, build, sync to AWS S3 with `no-cache` on `index.html`) and `.github/workflows/backup-db.yml` (nightly encrypted `pg_dump` to private S3 backup bucket).
- [ ] **8.2** Run end-to-end role security verification (Admin, Sales A, Sales B, Deactivated Rep, Uninvited Gmail), seed initial stages, onboard Admin as User #1, and invite the sales team.
