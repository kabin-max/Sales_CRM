import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const rawUrl = import.meta.env.VITE_SUPABASE_URL?.trim() || '';
const rawAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() || '';

const isTestEnv =
  import.meta.env.MODE === 'test' ||
  (typeof process !== 'undefined' && Boolean(process.env?.VITEST));

/**
 * Dummy Data Mode Flag:
 * When enabled (true), the entire CRM uses realistic in-memory & local mock/seed data
 * across all views (Pipeline, Clients, Leads, Quotes, Tasks, Handoffs, Admin).
 */
export const USE_DUMMY_DATA = true;

export const isSupabaseConfigured =
  !USE_DUMMY_DATA &&
  !isTestEnv &&
  Boolean(rawUrl) &&
  Boolean(rawAnonKey) &&
  rawUrl.startsWith('https://') &&
  !rawUrl.includes('your-crm-project.supabase.co') &&
  rawAnonKey !== 'your-public-anon-key';

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(rawUrl, rawAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;
