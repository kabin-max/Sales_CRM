/**
 * Whether the HRMS backend is reachable in this build, without loading the
 * client. Production needs the `hrms` Edge Function deployed to the shared
 * project and VITE_FEATURE_HRMS=true; until then the legacy applications page
 * stays in use. In `npm run dev`, the /__crm_hrms dev middleware is used (which
 * supports both Dev Quick Login and Google Sign-In, and syncs live Supabase
 * jobs/applications when VITE_HRMS_USE_LIVE=true) unless
 * VITE_HRMS_FORCE_EDGE=true is set.
 */
export type HrTransport = 'function' | 'dev' | 'memory' | 'unavailable';

export function defaultHrTransport(): HrTransport {
  const env = import.meta.env;
  if (env.MODE === 'test') return 'memory';
  if (env.DEV) {
    if (env.VITE_HRMS_FORCE_EDGE === 'true' && env.VITE_FEATURE_HRMS === 'true' && env.VITE_SUPABASE_URL) {
      return 'function';
    }
    return 'dev';
  }
  if (env.VITE_FEATURE_HRMS === 'true' && env.VITE_SUPABASE_URL) return 'function';
  return 'unavailable';
}

export function hrmsAvailable(): boolean {
  return defaultHrTransport() !== 'unavailable';
}

/** Where "job applications" links should go in this build. */
export function hrApplicationsPath(careerId?: string): string {
  if (hrmsAvailable()) return careerId ? `/hr/recruitment/applications?job=${encodeURIComponent(careerId)}` : '/hr/recruitment/applications';
  return careerId ? `/hr/applications/${careerId}` : '/hr/applications';
}
