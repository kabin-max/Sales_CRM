/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  readonly VITE_ALLOWED_EMAIL_DOMAIN?: string;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_USE_SUPABASE_BACKEND?: string;
  readonly VITE_APP_TIMEZONE?: string;
  readonly VITE_DEFAULT_USD_TO_NPR?: string;
  /** Dev-only quick login. Ignored in production builds. */
  readonly VITE_DEV_QUICK_LOGIN?: string;
  /** "true" on the deployed TEST site only: password login for the seeded test people. */
  readonly VITE_ENABLE_TEST_LOGIN?: string;
  /** Dedicated CRM Supabase project (partner custom fields). NOT the shared CMS project. */
  readonly VITE_CRM_SUPABASE_URL?: string;
  readonly VITE_CRM_SUPABASE_PUBLISHABLE_KEY?: string;
  /** 'true' to show the partner custom fields feature. */
  readonly VITE_FEATURE_PARTNER_CUSTOM_FIELDS?: string;
  /** "true" once the hrms Edge Function and migration 027 are deployed to the shared project. */
  readonly VITE_FEATURE_HRMS?: string;
  /** Optional in dev: "true" syncs live Supabase careers/applications into /__crm_hrms for dummy/local testing. */
  readonly VITE_HRMS_USE_LIVE?: string;
  /** Optional in dev: "true" bypasses /__crm_hrms and calls the deployed Edge Function directly (requires Google Sign-In). */
  readonly VITE_HRMS_FORCE_EDGE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
