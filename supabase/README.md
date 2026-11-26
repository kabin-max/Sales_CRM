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
