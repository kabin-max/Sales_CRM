/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  readonly VITE_ALLOWED_EMAIL_DOMAIN?: string;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_USE_SUPABASE_BACKEND?: string;
  readonly VITE_APP_TIMEZONE?: string;
  readonly VITE_DEFAULT_USD_TO_NPR?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
