import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { createCrmSessionHandler } from '../_shared/crmSession.ts';
import { lookupActor, verifyGoogleAccessToken, type IdentityConfig } from '../_shared/hrms/identity.ts';
import { HrError } from '../_shared/hrms/types.ts';

const get = (name: string) => Deno.env.get(name)?.trim() ?? '';
const list = (name: string) => get(name).split(',').map((v) => v.trim()).filter(Boolean);

const identity: IdentityConfig = {
  googleClientId: get('GOOGLE_CLIENT_ID'),
  allowedDomains: list('ALLOWED_EMAIL_DOMAINS').map((d) => d.toLowerCase().replace(/^@+/, '')),
  sharedSupabaseUrl: get('SUPABASE_URL'),
  sharedSupabaseAnonKey: get('SUPABASE_ANON_KEY'),
};
const admin = createClient(get('SUPABASE_URL'), get('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(
  createCrmSessionHandler({
    allowedOrigins: list('CORS_ALLOWED_ORIGINS').map((o) => o.replace(/\/+$/, '')),
    verifyEmail: (token) => {
      if (identity.allowedDomains.length === 0) {
        throw new HrError(500, 'MISCONFIGURED', 'Sign-in is not configured on the server.');
      }
      return verifyGoogleAccessToken(token, identity);
    },
    lookup: (email) => lookupActor(email, identity),
    createCode: async (email) => {
      const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
      if (error || !data.user || !data.properties) throw new Error(error?.message ?? 'No sign-in code was returned.');
      return { userId: data.user.id, tokenHash: data.properties.hashed_token };
    },
  }),
);
